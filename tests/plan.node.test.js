// PR4: race planner (prototype/lib/plan.js), from the approved boards Plan, PlanResult, PlanActive, PlanTransit.
// Written before the module exists. Expected strings are copied from the boards; times are worked out by hand
// (all offsets are minutes before the race start).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const core = require(path.join(__dirname, "..", "prototype", "lib", "core.js"));
const plan = require(path.join(__dirname, "..", "prototype", "lib", "plan.js"));

const EARLY = [{ date: "2027-01-08", time: "3–7 PM" }];
const P = {
  rm: { type: "race-morning", at_start: true, venue: null, race_day_time: "9:30–11:00 AM", early: [] },
  na: { type: "not-announced", at_start: true, venue: null, race_day_time: null, early: [] },
  before: { type: "before", at_start: false, venue: "Harriers Pioneer 8K race expo", race_day_time: null, early: EARLY },
  either: { type: "either", at_start: true, venue: "Harriers Pioneer 8K race expo", race_day_time: "9:30–11:00 AM", early: EARLY },
  unknown: { type: "unknown", at_start: false, venue: null, race_day_time: null, early: [] },
};
function race(pickup) {
  const p = pickup || P.rm;
  return {
    id: "test-race-2027", name: "Test Race", date: "2027-01-10", city: "Central Saanich", province: "BC",
    location: "Saanich Fairground", surface: "Road", registration_url: "https://example.org/register",
    bag_check: null, transport: "On-site parking available", pickup: p,
    distances: [{ key: "8K", label: "8K", short: "8K", km: 8, start_time: "11:30 AM", price: "$40", status: "Open", pickup: p }],
  };
}
const CAFE = { name: "Marigold Cafe", hours: "Open Sundays 8:00 AM–4:00 PM." };
function build(over) {
  return plan.buildPlan(Object.assign({ race: race(), distanceKey: "8K", mode: "drive", tripMinutes: 35, stop: null }, over));
}
const row = (res, title) => res.rows.find((r) => r.title === title);
const subText = (r) => r.sub.join(" ");
const mins = (t) => core.parseClock(t);

test("drive with a stop (board PlanResult)", () => {
  const res = build({ stop: CAFE, stopAfterMinutes: 15 });
  assert.equal(res.leaveTime, "9:15 AM");
  assert.equal(res.leaveHeadline, "Leave at 9:15 AM");
  assert.equal(res.arriveLine, "Park by 10:40 AM. Race starts 11:30 AM.");
  assert.equal(res.summaryLine, "35 min drive, 10 min for traffic and closures, 30 min stop at Marigold Cafe, 10 min to park.");
  const [leave, cafe, head, arrive, parked] = res.rows;
  assert.equal(leave.time, "9:15 AM"); assert.equal(leave.title, "Leave"); assert.equal(leave.mapsMode, "drive");
  assert.match(subText(leave), /35 min drive, 10 min for traffic and closures, 30 min stop, 10 min to park\./);
  assert.equal(cafe.time, "9:30 AM"); assert.equal(cafe.title, "Marigold Cafe");
  assert.deepEqual(cafe.sub, ["30 min. Cafés near the start get busy on race morning.", "Open Sundays 8:00 AM–4:00 PM."]);
  assert.equal(head.time, "10:00 AM"); assert.equal(head.title, "Head to the start");
  assert.match(subText(head), /Rest of the drive, with 10 min for traffic and closures\./);
  assert.equal(arrive.time, "10:30 AM"); assert.equal(arrive.title, "Arrive and find a spot");
  assert.equal(parked.time, "10:40 AM"); assert.equal(parked.title, "Parked");
  assert.match(subText(parked), /50 min before the start\./);
});

test("drive without a stop leaves 30 min later", () => {
  const res = build({});
  assert.equal(res.leaveTime, "9:45 AM");
  assert.equal(res.arriveLine, "Park by 10:40 AM. Race starts 11:30 AM.");
  assert.equal(row(res, "Parked").time, "10:40 AM");
  assert.equal(row(res, "Marigold Cafe"), undefined);
});

test("stopAfterMinutes defaults to half the trip, rounded", () => {
  const a = build({ stop: CAFE });                       // round(35/2) = 18 (Math.round)
  assert.equal(row(a, "Marigold Cafe").time, core.fmtClock(mins("9:15 AM") + Math.round(35 / 2)));
  const b = build({ stop: CAFE, stopAfterMinutes: 10 });
  assert.equal(row(b, "Marigold Cafe").time, "9:25 AM");
});

test("bike (board PlanActive)", () => {
  const res = build({ mode: "bike", tripMinutes: 40 });
  assert.equal(res.leaveTime, "9:50 AM");
  assert.equal(res.leaveHeadline, "Leave at 9:50 AM");
  assert.equal(res.arriveLine, "Bike locked up by 10:40 AM. Race starts 11:30 AM.");
  assert.equal(res.summaryLine, "40 min ride, 10 min spare. No café stop; with one, you leave 30 min earlier.");
  assert.equal(res.rows[0].time, "9:50 AM"); assert.equal(res.rows[0].mapsMode, "bike");
  assert.match(subText(res.rows[0]), /40 min ride, with 10 min spare\. Uses bike lanes where Google Maps has them\./);
  assert.equal(res.rows[1].time, "10:40 AM"); assert.equal(res.rows[1].title, "Lock up your bike");
  assert.match(subText(res.rows[1]), /Bike parking: check the organizer's site\. 50 min before the start\./);
});

test("bike with a stop leaves 30 min earlier", () => {
  const res = build({ mode: "bike", tripMinutes: 40, stop: CAFE });
  assert.equal(res.leaveTime, "9:20 AM");
  assert.match(res.summaryLine, /30 min stop at Marigold Cafe/);
  assert.ok(row(res, "Marigold Cafe"));
});

test("walk (board PlanActive)", () => {
  const res = build({ mode: "walk", tripMinutes: 110 });
  assert.equal(res.leaveTime, "8:40 AM");
  assert.equal(res.arriveLine, "At the start area by 10:40 AM. Race starts 11:30 AM.");
  assert.equal(res.summaryLine, "1 hr 50 min walk, 10 min spare. No café stop; with one, you leave 30 min earlier.");
  assert.equal(res.rows[0].mapsMode, "walk");
  assert.match(subText(res.rows[0]), /1 hr 50 min walk, with 10 min spare\. That's a long walk before a race\./);
  assert.equal(res.rows[1].time, "10:40 AM"); assert.equal(res.rows[1].title, "At the start area");
  assert.match(subText(res.rows[1]), /50 min before the start\./);
});

test("long-walk sentence only from 60 min", () => {
  assert.doesNotMatch(subText(build({ mode: "walk", tripMinutes: 59 }).rows[0]), /long walk/);
  const sixty = build({ mode: "walk", tripMinutes: 60 });
  assert.match(subText(sixty.rows[0]), /^1 hr walk, with 10 min spare\. That's a long walk before a race\./);
  assert.doesNotMatch(subText(build({ mode: "bike", tripMinutes: 90 }).rows[0]), /long walk/);
});

test("duration wording: 40 min, 1 hr 50 min, 1 hr", () => {
  assert.match(build({ mode: "walk", tripMinutes: 40 }).summaryLine, /^40 min walk, /);
  assert.match(build({ mode: "walk", tripMinutes: 110 }).summaryLine, /^1 hr 50 min walk, /);
  assert.match(build({ mode: "walk", tripMinutes: 60 }).summaryLine, /^1 hr walk, /);
});

test("transit rows carry the agencies on the bus row only, when given (F4)", () => {
  const tr = { walkToStop: 6, busMinutes: 25, walkToStart: 2, line: "95", fromStop: "Stop A", toStop: "Stop B", departAt: "2027-01-10T18:05:00.000Z", arriveAt: "2027-01-10T18:30:00.000Z" };
  const ag = [{ name: "Example Transit", uri: "https://transit.example.test/" }];
  const withAg = build({ mode: "transit", tripMinutes: 40, transit: Object.assign({ agencies: ag }, tr) });
  assert.deepEqual(withAg.rows.filter((r) => r.agencies).map((r) => r.title), ["Bus 95 leaves Stop A"]);
  assert.deepEqual(withAg.rows.find((r) => r.agencies).agencies, ag);
  assert.ok(build({ mode: "transit", tripMinutes: 40, transit: Object.assign({ agencies: [] }, tr) }).rows.every((r) => !r.agencies));
  assert.ok(build({ mode: "transit", tripMinutes: 40, transit: tr }).rows.every((r) => !r.agencies));
});

test("transit (board PlanTransit): leave = start - 50 - trip - 10; stop is ignored", () => {
  const res = build({ mode: "transit", tripMinutes: 60 });
  assert.equal(res.leaveTime, "9:30 AM");
  assert.equal(res.leaveHeadline, "Leave at 9:30 AM");
  assert.equal(res.arriveLine, "At the start area by 10:40 AM. Race starts 11:30 AM.");
  assert.equal(res.rows[0].mapsMode, "transit");
  assert.equal(row(res, "At the start area").time, "10:40 AM");
  const withStop = build({ mode: "transit", tripMinutes: 60, stop: CAFE, stopAfterMinutes: 20 });
  assert.deepEqual(withStop, res);
  assert.equal(row(withStop, "Marigold Cafe"), undefined);
});

test("tail rows: not-announced pickup (board), washroom, warm up, line up, race starts", () => {
  const res = build({ race: race(P.na) });
  const pk = row(res, "Pick up your bib");
  assert.equal(pk.time, "—");
  assert.deepEqual(pk.sub, ["At the start area on race day.", "Pickup time not announced yet. Check back closer to race day."]);
  const w = row(res, "Washroom break");
  assert.equal(w.time, "10:50 AM");
  assert.equal(subText(w), "Washroom lines get long as the start gets close. We allow 15 min.");
  assert.deepEqual([row(res, "Warm up").time, row(res, "Line up").time, row(res, "Race starts").time], ["11:05 AM", "11:20 AM", "11:30 AM"]);
  assert.equal(subText(row(res, "Warm up")), "15 min of easy running.");
  assert.equal(subText(row(res, "Line up")), "10 min before the start.");
  assert.equal(subText(row(res, "Race starts")), "8K · Road");
  assert.equal(res.beforeRaceDay, null);
});

test("race-morning pickup is 5 min before the washroom break; no before-race-day line", () => {
  const res = build({});
  assert.equal(row(res, "Pick up your bib").time, "10:45 AM");
  assert.equal(row(res, "Pick up your bib").sub[0], "At the start area on race day.");
  assert.equal(row(res, "Washroom break").time, "10:50 AM");
  assert.equal(res.beforeRaceDay, null);
});

test("pickup 'before': no race-day pickup row, washroom at start-45 with 20 min", () => {
  const res = build({ race: race(P.before) });
  assert.equal(row(res, "Pick up your bib"), undefined);
  assert.equal(row(res, "Washroom break").time, "10:45 AM");
  assert.equal(subText(row(res, "Washroom break")), "Washroom lines get long as the start gets close. We allow 20 min.");
  assert.equal(res.beforeRaceDay, "Pick up your bib · Fri, Jan 8, 2027, 3–7 PM · Harriers Pioneer 8K race expo");
});

test("pickup 'either': race-day row adds the early option; before-race-day line present", () => {
  const res = build({ race: race(P.either) });
  const pk = row(res, "Pick up your bib");
  assert.equal(pk.time, "10:45 AM");
  assert.ok(pk.sub.includes("Or pick up early: Fri, Jan 8, 2027, 3–7 PM."));
  assert.equal(row(res, "Washroom break").time, "10:50 AM");
  assert.equal(res.beforeRaceDay, "Pick up your bib · Fri, Jan 8, 2027, 3–7 PM · Harriers Pioneer 8K race expo");
});

test("pickup 'unknown': no pickup row, no before-race-day line", () => {
  const res = build({ race: race(P.unknown) });
  assert.equal(row(res, "Pick up your bib"), undefined);
  assert.equal(res.beforeRaceDay, null);
});

test("rows are in chronological order (rows with a time), every mode and pickup type", () => {
  for (const mode of ["drive", "bike", "walk", "transit"]) {
    for (const pk of Object.values(P)) {
      for (const stop of [null, CAFE]) {
        const res = build({ mode, race: race(pk), stop, tripMinutes: 45 });
        const times = res.rows.filter((r) => r.time !== "—").map((r) => mins(r.time));
        assert.ok(times.every((t) => t !== null), mode + " has a bad time");
        assert.deepEqual(times, times.slice().sort((a, b) => a - b), mode + "/" + pk.type);
        assert.equal(res.rows[res.rows.length - 1].title, "Race starts");
      }
    }
  }
});

test("mapsMode is set on the Leave row only where the board has a directions link", () => {
  for (const mode of ["drive", "bike", "walk", "transit"]) assert.equal(build({ mode }).rows[0].mapsMode, mode);
  const res = build({ stop: CAFE });
  assert.ok(res.rows.every((r) => r.mapsMode === null || ["drive", "bike", "walk", "transit"].includes(r.mapsMode)));
  assert.equal(row(res, "Warm up").mapsMode, null);
  assert.equal(row(res, "Race starts").mapsMode, null);
});

test("trip time accepts whole minutes 1 to 600 only", () => {
  assert.equal(build({ tripMinutes: 1 }).leaveTime, core.fmtClock(690 - 50 - 1 - 20));
  assert.equal(build({ mode: "walk", tripMinutes: 600 }).leaveTime, core.fmtClock(690 - 50 - 600 - 10));
  for (const bad of [0, -5, 601, 1.5, NaN, Infinity, "35", null, undefined]) {
    assert.throws(() => build({ tripMinutes: bad }), RangeError, String(bad));
  }
});

test("deterministic: same input, same output", () => {
  const a = build({ stop: CAFE, stopAfterMinutes: 15 });
  const b = build({ stop: CAFE, stopAfterMinutes: 15 });
  assert.deepEqual(a, b);
});

test("privacy: the starting address never appears in the result; no shareUrl key", () => {
  const from = "Secret Test Origin, Saanichton";
  for (const mode of ["drive", "bike", "walk", "transit"]) {
    const res = build({ mode, from, stop: CAFE });
    assert.ok(!JSON.stringify(res).includes("Secret"), mode);
    assert.ok(!JSON.stringify(res).includes("1234"), mode);
    assert.ok(!("shareUrl" in res), mode);
  }
});

test("mapsUrl: driving with and without a stop", () => {
  const u = new URL(plan.mapsUrl({ mode: "drive", from: "Test Origin Alpha, Victoria", destination: "Saanich Fairground, Central Saanich" }));
  assert.equal(u.protocol, "https:");
  assert.equal(u.host, "www.google.com");
  assert.equal(u.pathname, "/maps/dir/");
  assert.equal(u.searchParams.get("api"), "1");
  assert.equal(u.searchParams.get("origin"), "Test Origin Alpha, Victoria");
  assert.equal(u.searchParams.get("destination"), "Saanich Fairground, Central Saanich");
  assert.equal(u.searchParams.get("travelmode"), "driving");
  assert.equal(u.searchParams.get("waypoints"), null);
  const w = new URL(plan.mapsUrl({ mode: "drive", from: "A", destination: "B", stop: { lat: 48.6, lng: -123.4 } }));
  assert.equal(w.searchParams.get("waypoints"), "48.6,-123.4");
});

test("mapsUrl: travel modes", () => {
  const map = { drive: "driving", bike: "bicycling", walk: "walking", transit: "transit" };
  for (const m of Object.keys(map)) {
    assert.equal(new URL(plan.mapsUrl({ mode: m, from: "A", destination: "B" })).searchParams.get("travelmode"), map[m]);
  }
});

test("mapsUrl: values are URL-encoded and cannot change the host or add parameters", () => {
  const evil = "x&travelmode=walking#frag?y=1 é/../";
  const s = plan.mapsUrl({ mode: "drive", from: evil, destination: "https://evil.example/&api=2" });
  assert.ok(s.startsWith("https://www.google.com/maps/dir/?api=1&"));
  assert.ok(!/[ #]/.test(s.slice("https://www.google.com/maps/dir/?".length)));
  const u = new URL(s);
  assert.equal(u.host, "www.google.com");
  assert.equal(u.hash, "");
  assert.equal(u.searchParams.get("origin"), evil);
  assert.equal(u.searchParams.get("destination"), "https://evil.example/&api=2");
  assert.equal(u.searchParams.get("travelmode"), "driving");
  assert.equal(u.searchParams.getAll("api").length, 1);
});

test("validTripInput: digits only, 1 to 600", () => {
  assert.equal(plan.validTripInput("15"), 15);
  assert.equal(plan.validTripInput(" 45 "), 45);
  assert.equal(plan.validTripInput("1"), 1);
  assert.equal(plan.validTripInput("600"), 600);
  for (const bad of ["", "   ", "0", "601", "-5", "1.5", "1 hr", "45 min", "1e2", "0x10", "abc", "٣٥", null, undefined, 45]) {
    assert.equal(plan.validTripInput(bad), null, JSON.stringify(bad));
  }
});

// Held items built to the boards (PlanTransit, PlanActive weather). Data inputs are optional until U approves a source.
test("transit bus rows match the PlanTransit board", () => {
  const r = race();
  const res = plan.buildPlan({ race: r, distanceKey: "8K", mode: "transit", tripMinutes: 60,
    transit: { walkToStop: 6, busMinutes: 47, walkToStart: 7, line: "75", fromStop: "Saanichton Exchange", toStop: "Saanich Fairground" } });
  assert.equal(res.leaveHeadline, "Leave at 9:30 AM");
  assert.equal(res.summaryLine, "6 min walk, 10 min spare at your stop, 47 min bus, 7 min walk. No stop (not offered with transit).");
  const rows = res.rows.map((x) => x.time + " " + x.title);
  assert.deepEqual(rows.slice(0, 5), ["9:30 AM Leave", "9:36 AM At your stop", "9:46 AM Bus 75 leaves Saanichton Exchange",
    "10:33 AM Get off near Saanich Fairground", "10:40 AM At the start area"]);
  assert.deepEqual(res.rows[2].sub, ["From the published Sunday schedule.", "Sunday service runs less often. Check the time in your transit app the night before."]);
});
test("transit times follow each race's start time (no hardcoded 11:30)", () => {
  const r = race(); r.distances = [{ key: "10K", label: "10K", short: "10K", km: 10, start_time: "8:30 AM", price: "$40", status: "Open", pickup: r.pickup }];
  const res = plan.buildPlan({ race: r, distanceKey: "10K", mode: "transit", tripMinutes: 60,
    transit: { walkToStop: 6, busMinutes: 47, walkToStart: 7, line: "75", fromStop: "A", toStop: "B" } });
  assert.equal(res.leaveHeadline, "Leave at 6:30 AM");
});
test("weather block text matches the board; none without a forecast", () => {
  const r = race();
  assert.equal(plan.weatherBlock(r, r.distances[0], null), null);
  const wb = plan.weatherBlock(r, r.distances[0], { temp: 7, cond: "Rain likely", pop: 80, wind: 25, windDir: "southwest", updated: "Sat, Jan 9, 6:00 PM", tips: ["Windy."] });
  assert.equal(wb.atStart, "At the 11:30 AM start");
  assert.equal(wb.headline, "7°C · Rain likely");
  assert.equal(wb.detail, "80% chance of rain · wind 25 km/h from the southwest");
  assert.equal(wb.updatedNote, "Forecast updated Sat, Jan 9, 6:00 PM.");
  assert.equal(wb.tipsNote, "Tips are our own general suggestions, not medical advice."); // U's F10 line 1 (obligation E3)
  assert.equal(wb.source, "Weather forecast. Data Source: Environment and Climate Change Canada."); // U's F10 line 2
});

// ---------- PR4 held items: forecast gaps, café closed at the stop time, transit opening date, hours line ----------
test("weather block leaves out a rain chance or wind that the service did not give; tips may be titled", () => {
  const r = race();
  const wb = plan.weatherBlock(r, r.distances[0], { temp: 8, cond: "Chance of showers", pop: null, wind: 30, windDir: "southeast", updated: "Wed, Dec 9, 10:00 AM", tips: [{ title: "Windy.", text: "Wind can slow you." }] });
  assert.equal(wb.detail, "wind 30 km/h from the southeast");
  assert.deepEqual(wb.tips, [{ title: "Windy.", text: "Wind can slow you." }]);
  const wb2 = plan.weatherBlock(r, r.distances[0], { temp: 8, cond: "Cloudy", pop: 60, wind: null, windDir: null, updated: "x", tips: [] });
  assert.equal(wb2.detail, "60% chance of rain");
  assert.equal(plan.weatherBlock(r, r.distances[0], { temp: 8, cond: "Cloudy", pop: null, wind: null, windDir: null, updated: "x", tips: [] }).detail, "");
});
test("the plan says when the café stop happens (minutes after midnight)", () => {
  assert.equal(build({ stop: CAFE, stopAfterMinutes: 15 }).stopAt, 9 * 60 + 30);
  assert.equal(build({}).stopAt, null);
  assert.equal(build({ mode: "bike", tripMinutes: 40, stop: CAFE }).stopAt, mins(row(build({ mode: "bike", tripMinutes: 40, stop: CAFE }), "Marigold Cafe").time));
});
test("café closed at your stop time: the board's sentence", () => {
  assert.equal(plan.closedAtStop("Harvest Rd.", 600, 570), "Harvest Rd. opens at 10:00 AM, 30 min after you'd stop. Pick another stop and click Finalize my plan again.");
});
test("transit opening date: 100 days before the race, as the board writes it", () => {
  assert.equal(plan.transitOpens("2027-04-18"), "2027-01-08");
  assert.equal(plan.transitText("2027-04-18"), "Transit times open on Jan 8, 2027. Pick Drive, Bike or Walk for now, or come back then.");
});
test("hours line on the café row follows the race weekday", () => {
  assert.equal(plan.openLine("Sun 8:00 AM–4:00 PM", "2027-01-10"), "Open Sundays 8:00 AM–4:00 PM.");
  assert.equal(plan.openLine("Sat 8:00 AM–4:00 PM", "2027-01-09"), "Open Saturdays 8:00 AM–4:00 PM.");
  assert.equal(plan.openLine(null, "2027-01-10"), null);
});
test("transit rows come from the Google answer (board PlanTransit)", () => {
  const res = build({ mode: "transit", tripMinutes: 60, transit: { walkToStop: 6, busMinutes: 47, walkToStart: 7, line: "75", fromStop: "Saanichton Exchange", toStop: "Saanich Fairground" } });
  assert.equal(res.leaveTime, "9:30 AM");
  assert.equal(row(res, "Bus 75 leaves Saanichton Exchange").time, "9:46 AM");
  assert.equal(row(res, "Get off near Saanich Fairground").time, "10:33 AM");
  assert.equal(res.summaryLine, "6 min walk, 10 min spare at your stop, 47 min bus, 7 min walk. No stop (not offered with transit).");
});

// ---------- S3: a picked Google café is an anonymous stop in our own rows and sentences ----------
const ANON = { anon: true, name: "", title: "Stop (30 min)" };
test("S3: an anonymous stop adds the same 30 minutes, with our own title and no name in any row or sentence (drive, bike, walk)", () => {
  for (const mode of ["drive", "bike", "walk"]) {
    const named = build({ mode, stop: Object.assign({}, CAFE, { name: "Example Open Cafe" }) });
    const anon = build({ mode, stop: Object.assign({}, ANON, { name: "Example Open Cafe" }) }); // even if the name were passed, it is never used
    assert.equal(anon.leaveTime, named.leaveTime, mode + ": the same 30 minutes");
    const all = JSON.stringify(anon.rows) + anon.summaryLine + anon.leaveHeadline + anon.arriveLine;
    assert.ok(!/Example Open Cafe/.test(all), mode + ": the name is in our own text");
    assert.ok(/30 min stop/.test(anon.summaryLine) && !/stop at/.test(anon.summaryLine), mode + ": " + anon.summaryLine);
    const stopRows = anon.rows.filter((r) => r.cafeStop === true);
    assert.equal(stopRows.length, 1, mode);
    assert.equal(stopRows[0].title, "Stop (30 min)");
  }
});

test("S3 control: the same check fails, by name, on a named stop (its name is in our row and in the sentence), and a plan with no stop has no stop row", () => {
  const named = build({ stop: { name: "Example Open Cafe" } });
  assert.ok(/Example Open Cafe/.test(JSON.stringify(named.rows) + named.summaryLine), "control did not catch the named stop");
  assert.equal(named.rows.filter((r) => r.cafeStop === true).length, 0);
  assert.equal(build({ stop: null }).rows.filter((r) => r.cafeStop === true).length, 0);
});
