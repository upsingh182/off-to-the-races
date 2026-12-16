// PR5 plan-view tests (friend timeline, friend view, share dialog), test-first.
// Run from the repo root: node --test tests/plan-view.node.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const V = require(path.join(__dirname, "..", "prototype", "share-model.js"));
const S = require(path.join(__dirname, "..", "prototype", "share.js"));

function race(pickup, start) {
  return {
    id: "harriers-pioneer-8k-2027", name: "Harriers Pioneer 8K", date: "2027-01-10", city: "Central Saanich", province: "BC",
    location: "Saanich Fairground",
    pickup: Object.assign({ type: "race-morning", at_start: true, venue: null, race_day_time: null, early: [] }, pickup || {}),
    distances: [{ key: "8K", label: "8K", km: 8, start_time: start === undefined ? "11:30 AM" : start }],
  };
}
const dist = (r) => r.distances[0];
const EARLY = [{ date: "2027-01-08", time: "3–7 PM" }];
const rows = (r, d) => V.friendTimeline(r, d || dist(r));
const FORBIDDEN_LEAVE = /Leave home|leave time|trip time|tripMin/i;

test("plan-view exports the functions", () => {
  for (const f of ["pacificZoneName", "longDate", "pickupEarlyText", "friendTimeline", "beforeRaceDay", "friendView", "shareDialog"]) assert.equal(typeof V[f], "function", f);
});

test("pacificZoneName: BC keeps UTC-7 all year from 2026-03-08, so 2027 dates are plain Pacific Time", () => {
  for (const d of ["2027-01-10", "2027-03-13", "2027-03-14", "2027-07-01", "2027-11-06", "2027-11-07"]) assert.equal(V.pacificZoneName(d), "Pacific Time", d);
});
test("longDate and pickupEarlyText", () => {
  assert.equal(V.longDate("2027-01-10"), "Sun, Jan 10, 2027");
  assert.equal(V.longDate("2027-07-01"), "Thu, Jul 1, 2027");
  assert.equal(V.pickupEarlyText({ date: "2027-01-08", time: "3–7 PM" }), "Fri, Jan 8, 2027, 3–7 PM");
});

// friendTimeline
test("friendTimeline: race-morning rows", () => {
  const r = rows(race());
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => [x.time, x.label]), [
    ["10:40 AM", "Parked"], ["10:45 AM", "Pick up your bib"], ["10:50 AM", "Washroom break"],
    ["11:05 AM", "Warm up"], ["11:20 AM", "Line up"], ["11:30 AM", "Race starts"],
  ]);
});
test("friendTimeline: not-announced bib row", () => {
  const r = rows(race({ type: "not-announced" }));
  assert.deepEqual(r.rows.map((x) => x.label), ["Parked", "Pick up your bib", "Washroom break", "Warm up", "Line up", "Race starts"]);
  const bib = r.rows[1];
  assert.equal(bib.time, "—");
  assert.equal(bib.note, "Pickup time not announced yet. Check back closer to race day.");
  assert.equal(bib.tone, "warn");
});
test("friendTimeline: unknown pickup has no bib row (same as the planner page)", () => {
  assert.deepEqual(rows(race({ type: "unknown" })).rows.map((x) => x.label), ["Parked", "Washroom break", "Warm up", "Line up", "Race starts"]);
});
test("friendTimeline: either has early-pickup note", () => {
  const r = rows(race({ type: "either", early: EARLY }));
  const bib = r.rows.find((x) => x.label === "Pick up your bib");
  assert.equal(bib.time, "10:45 AM");
  assert.equal(bib.note, "Or pick up early: Fri, Jan 8, 2027, 3–7 PM.");
});
test("friendTimeline: before has no bib row", () => {
  const r = rows(race({ type: "before", early: EARLY }));
  assert.deepEqual(r.rows.map((x) => [x.time, x.label]), [
    ["10:40 AM", "Parked"], ["10:45 AM", "Washroom break"], ["11:05 AM", "Warm up"], ["11:20 AM", "Line up"], ["11:30 AM", "Race starts"],
  ]);
});
for (const bad of [null, "", "TBA", "soon", "25:99 PM"]) {
  test(`friendTimeline: start ${JSON.stringify(bad)} is not announced`, () => {
    assert.deepEqual(rows(race({}, bad)), { ok: false, reason: "start-not-announced" });
  });
}
test("friendTimeline: 7:00 AM start parks at 6:10 AM", () => {
  const r = rows(race({}, "7:00 AM"));
  assert.equal(r.rows[0].time, "6:10 AM");
  assert.equal(r.rows[r.rows.length - 1].time, "7:00 AM");
});
test("friendTimeline: 12:30 AM start does not throw and rows stay in order", () => {
  let r;
  assert.doesNotThrow(() => { r = rows(race({}, "12:30 AM")); });
  assert.equal(r.ok, true);
  assert.equal(r.rows[r.rows.length - 1].label, "Race starts");
  assert.equal(r.rows[0].label, "Parked");
  assert.equal(r.rows.length, 6);
});
test("friendTimeline: no leave or trip data anywhere, extra tripMin ignored", () => {
  for (const type of ["race-morning", "not-announced", "either", "before", "unknown"]) {
    const rc = race({ type, early: EARLY });
    const a = V.friendTimeline(rc, dist(rc));
    const b = V.friendTimeline(rc, Object.assign({}, dist(rc), { tripMin: 47 }));
    assert.deepEqual(a, b);
    assert.ok(!FORBIDDEN_LEAVE.test(JSON.stringify(a)), type);
  }
});
test("friendTimeline: rows carry only time, label, note, tone", () => {
  for (const x of rows(race({ type: "either", early: EARLY })).rows) {
    for (const k of Object.keys(x)) assert.ok(["time", "label", "note", "tone"].includes(k), k);
  }
});

// beforeRaceDay
test("beforeRaceDay: null unless before", () => {
  for (const type of ["race-morning", "either", "not-announced", "unknown"]) assert.equal(V.beforeRaceDay(race({ type, early: EARLY })), null);
});
test("beforeRaceDay: before with venue", () => {
  assert.deepEqual(V.beforeRaceDay(race({ type: "before", early: EARLY, venue: "Harriers Pioneer 8K race expo" })), {
    heading: "Before race day", text: "Pick up your bib · Fri, Jan 8, 2027, 3–7 PM · Harriers Pioneer 8K race expo",
  });
});
test("beforeRaceDay: before without venue omits trailing part", () => {
  assert.deepEqual(V.beforeRaceDay(race({ type: "before", early: EARLY, venue: null })), {
    heading: "Before race day", text: "Pick up your bib · Fri, Jan 8, 2027, 3–7 PM",
  });
});

// friendView
const WEATHER = { line: "7°C · rain likely · bring a light rain jacket" };
const EXTRA = { startAddress: "SENTINEL-ADDRESS", tripMinutes: 47, leaveAt: "9:41 AM", leaveMin: 581, polyline: "abcPOLY", customStops: ["My friend's house"], lat: 48.4284, lng: -123.3656 };
const view = (rc, plan, opts) => V.friendView(rc, dist(rc), Object.assign({ raceId: rc ? rc.id : "x", mode: "drive" }, plan), opts === undefined ? { weather: WEATHER } : opts);

test("friendView: eyebrow, heading, subtitle", () => {
  const v = view(race());
  assert.equal(String(v.eyebrow).toUpperCase(), "SHARED RACE PLAN");
  assert.equal(v.heading, "Harriers Pioneer 8K");
  assert.equal(v.subtitle, "Sun, Jan 10, 2027 · starts 11:30 AM Pacific Time · Saanich Fairground · by car");
});
test("friendView: mode words", () => {
  const words = { drive: "by car", transit: "by transit", bike: "by bike", walk: "on foot" };
  for (const [m, w] of Object.entries(words)) assert.ok(view(race(), { mode: m }).subtitle.endsWith(` · ${w}`), m);
});
test("friendView: subtitle says Pacific Time in summer too", () => {
  const rc = race(); rc.date = "2027-07-04";
  assert.ok(view(rc).subtitle.includes("Pacific Time"));
});
test("friendView: rows and beforeRaceDay", () => {
  const v = view(race({ type: "before", early: EARLY, venue: "Expo" }));
  assert.deepEqual(v.rows, rows(race({ type: "before", early: EARLY, venue: "Expo" })).rows);
  assert.equal(v.beforeRaceDay.heading, "Before race day");
  assert.equal(view(race()).beforeRaceDay, null);
});
test("friendView: weather", () => {
  const v = view(race());
  assert.equal(v.weather.heading, "Race-day weather");
  assert.equal(v.weather.body, WEATHER.line);
  assert.equal(v.weather.updatedNote, "Live forecast for the start.");
  assert.equal(v.weather.tipsNote, "Tips are our own general suggestions, not medical advice."); // U's F10 line 1 (obligation E3)
  assert.equal(v.weather.note, "Weather forecast. Data Source: Environment and Climate Change Canada."); // U's F10 line 2
});
test("friendView: weather unavailable", () => {
  for (const opts of [{ weather: null }, {}]) assert.equal(view(race(), {}, opts).weather.error, "The forecast isn't available right now. Try again later.");
});
test("friendView: forecast not open yet", () => {
  const v = view(race(), {}, { weather: null, forecastOpens: { date: "Jan 3", climate: "Usually 6°C and often wet in early January." } });
  assert.equal(v.weather.error || v.weather.body, "Forecast opens Jan 3. Usually 6°C and often wet in early January.");
});
test("friendView: primary button and caption", () => {
  const v = view(race());
  assert.equal(v.primary.label, "Directions in Google Maps");
  assert.equal(v.primary.caption, "To Saanich Fairground, from wherever you open it");
  assert.equal(v.primary.href, S.mapsDirectionsUrl({ destination: "Saanich Fairground, Central Saanich, BC" }));
  assert.ok(!v.primary.href.includes("origin"));
});
test("friendView: cafe caption and waypoint", () => {
  const v = view(race(), { cafeId: "marigold-cafe" }, { weather: WEATHER, cafe: { name: "Marigold Cafe" } });
  assert.equal(v.primary.caption, "Via Marigold Cafe, then to Saanich Fairground. Opens in Google Maps from wherever you are.");
  assert.ok(new URL(v.primary.href).searchParams.get("waypoints").includes("Marigold Cafe"));
});
test("friendView: secondary button and footnote", () => {
  const v = view(race());
  assert.equal(v.secondary.label, "Plan my own trip");
  assert.equal(v.secondary.caption, "Type your starting point to get your own leave time");
  assert.equal(v.footnote, "Times are suggestions, not part of the organizer's schedules. Check the organizer's site before you go. This plan doesn't show anyone's address.");
});
test("friendView: removed race", () => {
  assert.deepEqual(V.friendView(null, null, { raceId: "gone", mode: "drive" }, {}), { error: "This race is no longer listed. Check the organizer's site for news." });
});
test("friendView: start not announced", () => {
  const rc = race({}, null);
  const v = V.friendView(rc, dist(rc), { raceId: rc.id, mode: "drive" }, {});
  assert.equal(v.error, "This race hasn't announced its start time, so we can't build a timeline yet.");
  assert.ok(JSON.stringify(v).includes("Check the organizer's site ›"));
});
test("friendView: friend-open banner", () => {
  const b = view(race()).banner;
  const s = JSON.stringify(b);
  assert.ok(s.includes("A friend shared their race plan for Harriers Pioneer 8K."));
  assert.ok(s.includes("This plan doesn't show anyone's address."));
  assert.ok(s.includes("Plan my own trip ›"));
});
test("friendView: no leave or trip data and no extra plan fields", () => {
  for (const type of ["race-morning", "before", "either", "not-announced"]) {
    const s = JSON.stringify(view(race({ type, early: EARLY }), EXTRA, { weather: WEATHER, tripMin: 47 }));
    const stripped = s.split("Type your starting point to get your own leave time").join("");
    assert.ok(!/Leave home/i.test(stripped), type);
    assert.ok(!/leave time/i.test(stripped), type);
    for (const bad of ["SENTINEL", "9:41", "581", "POLY", "friend's house", "48.4284", "123.3656", "tripMin", "tripMinutes"]) assert.ok(!stripped.includes(bad), `${type} leaked ${bad}`);
    assert.ok(!/\b47\b/.test(stripped));
  }
});
test("friendView: same model regardless of extra plan fields", () => {
  assert.deepEqual(view(race(), EXTRA), view(race(), {}));
});
test("friendView: copy hygiene", () => {
  const s = JSON.stringify(view(race()));
  assert.ok(!/organiser|neighborhood/.test(s));
});

// shareDialog
const dlg = (rc, plan, opts) => V.shareDialog(rc, dist(rc), Object.assign({ raceId: rc.id, mode: "drive" }, plan), Object.assign({ origin: "https://example.test" }, opts));
const texts = (m) => m.items.map((i) => i.text);
test("shareDialog: title, heading, items in order (race-morning)", () => {
  const m = dlg(race());
  assert.equal(m.title, "Share or save");
  assert.equal(m.heading, "What your friend gets");
  assert.deepEqual(m.items.map((i) => [i.kind, i.text]), [
    ["yes", "Harriers Pioneer 8K, Sun, Jan 10, 2027, by car"],
    ["yes", "Your race-day timeline: parked by 10:40, bib pickup, washroom break, warm-up, line-up, start"],
    ["yes", "Directions in Google Maps to the race"],
    ["no", "Stops you type yourself are never included"],
    ["yes", "Race-day weather and tips, kept up to date"],
    ["yes", "An option to plan their own trip from where they are"],
    ["no", "Never your starting address"],
    ["no", "Not your leave time (it depends on where you start). Google Maps gives them live directions instead."],
  ]);
});
test("shareDialog: timeline summary for either and not-announced matches race-morning", () => {
  for (const type of ["either", "not-announced"]) assert.equal(texts(dlg(race({ type, early: EARLY })))[1], "Your race-day timeline: parked by 10:40, bib pickup, washroom break, warm-up, line-up, start");
});
test("shareDialog: timeline summary for before", () => {
  assert.equal(texts(dlg(race({ type: "before", early: EARLY })))[1], "Your race-day timeline: parked by 10:40, washroom break, warm-up, line-up, start");
});
test("shareDialog: first line follows the mode", () => {
  assert.equal(texts(dlg(race(), { mode: "walk" }))[0], "Harriers Pioneer 8K, Sun, Jan 10, 2027, on foot");
});
test("shareDialog: actions and notes", () => {
  const m = dlg(race());
  assert.deepEqual(m.actions.map((a) => a.label || a), ["Send", "Copy link", "PDF", "Calendar"]);
  assert.equal(m.pickupNote, undefined);
  assert.equal(dlg(race({ type: "before", early: EARLY })).pickupNote, "Your calendar file also includes your bib pickup time.");
  assert.equal(m.lastLine, "Your leave time stays on this page. On race morning, tap \"Directions in Google Maps\" for a live trip time.");
});
test("shareDialog: clipboard fallback", () => {
  const m = dlg(race());
  assert.equal(m.fallback.heading, "Your link");
  assert.equal(m.fallback.text, "Press Ctrl+C or Cmd+C to copy.");
});
test("shareDialog: cafe checkbox absent without a picked cafe", () => {
  assert.equal(dlg(race()).cafeCheckbox || null, null);
});
test("shareDialog: cafe checkbox unchecked by default and URL omits cafe", () => {
  const m = dlg(race(), { cafeId: "marigold-cafe" }, { cafe: { name: "Marigold Cafe" } });
  assert.equal(m.cafeCheckbox.label, "Include Marigold Cafe in your friend's directions");
  assert.equal(m.cafeCheckbox.checked, false);
  assert.ok(!m.url.includes("cafe"));
});
test("shareDialog: cafe checkbox ON adds cafeId; round trips", () => {
  const m = dlg(race(), { cafeId: "marigold-cafe" }, { cafe: { name: "Marigold Cafe" }, includeCafe: true });
  assert.equal(m.cafeCheckbox.checked, true);
  assert.ok(m.url.includes("&cafe=marigold-cafe"));
  assert.deepEqual(S.parseShareLink(m.url, [{ id: "harriers-pioneer-8k-2027" }]), { ok: true, plan: { raceId: "harriers-pioneer-8k-2027", mode: "drive", distanceKey: "8K", cafeId: "marigold-cafe" } });
});
test("shareDialog: URL round trip without cafe and no extra data", () => {
  const m = dlg(race(), EXTRA);
  assert.equal(m.url, "https://example.test/#plan=v1&race=harriers-pioneer-8k-2027&mode=drive&d=8K");
  const s = JSON.stringify(m);
  for (const bad of ["SENTINEL", "9:41", "POLY", "friend's house", "48.4284"]) assert.ok(!s.includes(bad), bad);
});
test("shareDialog: no trip minutes or leave time values", () => {
  const s = JSON.stringify(dlg(race(), EXTRA));
  assert.ok(!/\b47\b/.test(s));
  assert.ok(!/Leave home/.test(s));
});

// Per-race logic (owner answer 4): nothing is hardcoded to one race. Uses the real 2027 race data.
const vm = require("node:vm"), fs = require("node:fs");
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "prototype", "data", "races.2027.js"), "utf8"), ctx);
const REAL = ctx.window.OTR_RACES;
const byPickup = (t) => REAL.find((r) => r.pickup.type === t);
test("per race: every real race builds a friend timeline that ends at its own start time", () => {
  for (const r of REAL) for (const d of r.distances) {
    const t = V.friendTimeline(r, d);
    if (d.start_time) { assert.equal(t.ok, true, r.id); assert.equal(t.rows[t.rows.length - 1].time, d.start_time, r.id + " " + d.key); }
    else assert.equal(t.ok, false, r.id);
  }
});
test("per race: the dialog's parked-by time follows each race's start time (not 10:40)", () => {
  const seen = new Set();
  for (const r of REAL) for (const d of r.distances) {
    if (!d.start_time) continue;
    const m = V.shareDialog(r, d, { raceId: r.id, mode: "drive" }, { origin: "https://example.test" });
    const t = m.items[1].text.match(/parked by (\d{1,2}:\d\d),/)[1];
    seen.add(t);
    assert.equal(t, V.friendTimeline(r, d).rows[0].time.replace(/ (AM|PM)$/, ""), r.id);
  }
  assert.ok(seen.size > 1, "more than one parked-by time across the real races");
});
test("per race: three pickup types (before, either, not-announced) from real data", () => {
  for (const t of ["before", "either", "not-announced"]) {
    const r = byPickup(t); assert.ok(r, t);
    const d = r.distances.find((x) => x.start_time);
    const v = V.friendView(r, d, { raceId: r.id, mode: "drive", distanceKey: d.key }, {});
    assert.equal(!!v.beforeRaceDay, t === "before", t);
    assert.equal(v.rows.some((x) => x.label === "Pick up your bib"), t !== "before", t);
  }
});
test("per race: a multi-distance race shows 'distance · start time'; a single-distance race does not", () => {
  const multi = REAL.find((r) => r.distances.length > 1 && r.distances.every((d) => d.start_time));
  const single = REAL.find((r) => r.distances.length === 1 && r.distances[0].start_time);
  const d = multi.distances[multi.distances.length - 1];
  assert.equal(V.friendView(multi, d, { raceId: multi.id, mode: "drive", distanceKey: d.key }, {}).distanceLine, d.label + " · " + d.start_time);
  assert.equal(V.friendView(single, single.distances[0], { raceId: single.id, mode: "drive" }, {}).distanceLine, null);
});
test("share dialog: 7:00 AM start says parked by 6:10", () => {
  const rc = race({}, "7:00 AM");
  assert.ok(dlg(rc).items[1].text.includes("parked by 6:10,"));
});
test("cafe lookup: by curated id only", () => {
  const list = { "r-1": [{ id: "marigold-cafe", name: "Marigold Cafe" }] };
  assert.equal(V.cafeById(list, "r-1", "marigold-cafe").name, "Marigold Cafe");
  for (const bad of ["Marigold Cafe", "other", null, undefined, "__proto__"]) assert.equal(V.cafeById(list, "r-1", bad), null);
  assert.equal(V.cafeById(list, "r-2", "marigold-cafe"), null);
  assert.equal(V.cafeById(null, "r-1", "x"), null);
});
test("friend view: cafe waypoint uses the cafe's coordinates when it has them", () => {
  const v = view(race(), { cafeId: "c" }, { weather: WEATHER, cafe: { name: "Marigold Cafe", lat: 48.5, lng: -123.4 } });
  assert.equal(new URL(v.primary.href).searchParams.get("waypoints"), "48.5,-123.4");
});
test("friend view: travel mode follows the plan", () => {
  assert.equal(new URL(view(race(), { mode: "walk" }).primary.href).searchParams.get("travelmode"), "walking");
});

// ---------- L1-L9: the Share or save dialog and the Google Maps trip link for a picked café ----------
const PICKED = "EXAMPLE_ID_1";
const pickDlg = (r, extra) => V.shareDialog(r, dist(r), { raceId: r.id, mode: "drive", distanceKey: "8K", cafeId: null }, Object.assign({ origin: "https://example.test" }, extra || {}));

test("L7: with a picked café the dialog says what the friend gets (the owner's words, one constant) and holds the link; without one nothing changes", () => {
  const r = race();
  const plain = pickDlg(r);
  const picked = pickDlg(r, { placeId: PICKED });
  assert.equal(plain.mapsUrl, undefined);
  assert.ok(!plain.items.some((i) => /Google Maps link with your café/.test(i.text)));
  assert.equal(picked.items.length, plain.items.length + 1);
  assert.equal(picked.items[3].text, V.MAPS_ITEM);
  assert.equal(V.MAPS_ITEM, "Includes a Google Maps link with your café stop; your starting point isn't included.");
  assert.equal(picked.items[3].kind, "yes");
  assert.equal(picked.mapsText, V.MAPS_TEXT_LINE);
  assert.deepEqual(picked.items.filter((_, i) => i !== 3), plain.items, "every other line is unchanged");
});

test("L1/L3/L7: the dialog's link holds the place ID, our start-area text and no origin; our own share link is unchanged (cafeId null)", () => {
  const r = race();
  const picked = pickDlg(r, { placeId: PICKED, origin: "https://example.test", startingPoint: "Zzyzx Rd", from: "Zzyzx Rd" });
  const u = new URL(picked.mapsUrl);
  assert.equal(u.searchParams.get("waypoint_place_ids"), PICKED);
  assert.equal(u.searchParams.get("waypoints"), "Saanich Fairground, Central Saanich, BC");
  assert.equal(u.searchParams.get("destination"), "Saanich Fairground, Central Saanich, BC");
  assert.ok(!/origin=|saddr=|Zzyzx/.test(picked.mapsUrl));
  assert.equal(picked.url, pickDlg(r).url, "our own link is the same with or without a picked café");
  assert.ok(!/cafe|place|waypoint|EXAMPLE_ID/i.test(new URL(picked.url).hash));
});

test("L5: transit has no café link and no promise of one", () => {
  const r = race();
  const m = V.shareDialog(r, dist(r), { raceId: r.id, mode: "transit", distanceKey: "8K", cafeId: null }, { origin: "https://example.test", placeId: PICKED });
  assert.equal(m.mapsUrl, undefined);
  assert.ok(!m.items.some((i) => /café stop/.test(i.text)));
  assert.equal(V.mapsTripLink(r, "transit", PICKED), null);
});

test("L1: a bad ID makes no link and no line; the café name is never an input", () => {
  const r = race();
  for (const bad of [undefined, null, "", "short", "A|B_xxxxxx", "Example Open Cafe"]) {
    assert.equal(V.mapsTripLink(r, "drive", bad), null, JSON.stringify(bad));
    assert.equal(pickDlg(r, { placeId: bad }).mapsUrl, undefined);
  }
  assert.equal(V.shareDialog.length <= 4, true);
});

test("L3 control: the friend's page still has no origin and no café wording; the picked café never reaches it", () => {
  const r = race();
  const m = V.friendView(r, dist(r), { raceId: r.id, mode: "drive", cafeId: null }, { placeId: PICKED });
  assert.ok(!/origin=|waypoint_place_ids|EXAMPLE_ID/.test(JSON.stringify(m)));
});
