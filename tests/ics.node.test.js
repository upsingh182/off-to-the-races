// PR5 .ics builder tests, test-first. Run from the repo root: node --test tests/ics.node.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const I = require(path.join(__dirname, "..", "prototype", "ics.js"));
const NOW = new Date(Date.UTC(2026, 11, 9, 17, 30, 5));
const FOOT = "Times are suggestions, not part of the organizer's schedules. Check the organizer's site before you go.";

// RFC 5545 text escaping, written independently of prototype/ics.js: the backslash first, then the semicolon and the comma.
const icsEscape = (v) => v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
test("icsEscape: backslash first (control for the expected values below)", () => {
  assert.equal(icsEscape("a\\b,c;d"), "a\\\\b\\,c\\;d");
  assert.equal(icsEscape("a\\b"), "a\\\\b", "a lone backslash must be doubled");
});

function mk(over, pickup, start, date) {
  const race = Object.assign({
    id: "harriers-pioneer-8k-2027", name: "Harriers Pioneer 8K", date: date || "2027-01-10", city: "Central Saanich", province: "BC", location: "Saanich Fairground",
    pickup: Object.assign({ type: "race-morning", at_start: true, venue: null, race_day_time: null, early: [] }, pickup || {}),
    distances: [{ key: "8K", label: "8K", km: 8, start_time: start === undefined ? "11:30 AM" : start }],
  }, over || {});
  return { race, distance: race.distances[0], plan: { raceId: race.id, mode: "drive" }, now: NOW };
}
const build = (a) => I.buildIcs(a);
const unfold = (s) => s.replace(/\r\n /g, "");
const lines = (s) => unfold(s).split("\r\n");
const events = (s) => (unfold(s).match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || []);
const prop = (ev, name) => { const l = ev.split("\r\n").find((x) => x.startsWith(name)); return l === undefined ? undefined : l.slice(name.length); };
const BEFORE = { type: "before", venue: "Harriers Pioneer 8K race expo", early: [{ date: "2027-01-08", time: "3–7 PM" }] };

test("ics exports", () => {
  assert.equal(typeof I.buildIcs, "function");
  assert.equal(typeof I.icsFilename, "function");
});
test("envelope: CRLF, header, footer", () => {
  const s = build(mk());
  assert.ok(s.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(s.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(s) && !/\r[^\n]/.test(s), "bare LF or CR");
  const l = lines(s);
  assert.ok(l.some((x) => x.startsWith("PRODID:")));
  assert.ok(l.includes("CALSCALE:GREGORIAN"));
  assert.ok(l.includes("PRODID:-//Off to the Races//Race plan//EN"), "PRODID is the fixed product string, no personal text");
});
test("folding: every physical line <= 75 octets, continuation starts with one space", () => {
  const long = mk({ name: "A very long race name ".repeat(10) });
  const s = build(long);
  for (const ln of s.split("\r\n")) assert.ok(Buffer.byteLength(ln, "utf8") <= 75, ln);
  assert.ok(/\r\n [^ ]/.test(s) || /\r\n  /.test(s));
});
test("folding never splits a multi-byte character", () => {
  const a = mk({ name: "Café ☕ Run 🏃 " .repeat(12) });
  const s = build(a);
  assert.ok(!s.includes("�"));
  const raw = Buffer.from(s, "utf8").toString("utf8");
  assert.equal(raw, s);
  for (const ln of s.split("\r\n")) assert.ok(Buffer.byteLength(ln, "utf8") <= 75);
  assert.ok(unfold(s).includes("Café ☕ Run 🏃"));
  // each physical line must itself be valid UTF-8 (no half characters)
  for (const ln of s.split("\r\n")) assert.equal(Buffer.from(ln, "utf8").toString("utf8"), ln);
});
test("race-morning event (January, UTC-7)", () => {
  const evs = events(build(mk()));
  assert.equal(evs.length, 1);
  const e = evs[0];
  assert.ok(prop(e, "SUMMARY:").includes("Harriers Pioneer 8K"));
  assert.equal(prop(e, "SUMMARY:"), "Harriers Pioneer 8K race morning");
  assert.equal(prop(e, "DTSTART:"), "20270110T174000Z");
  assert.equal(prop(e, "DTEND:"), "20270110T183000Z");
  assert.equal(prop(e, "LOCATION:"), "Saanich Fairground\\, Central Saanich\\, BC");
  assert.equal(prop(e, "DTSTAMP:"), "20261209T173005Z");
});
test("summer offset: parked 8:10 AM is 15:10Z", () => {
  const e = events(build(mk({}, {}, "9:00 AM", "2027-07-04")))[0];
  assert.equal(prop(e, "DTSTART:"), "20270704T151000Z");
});
test("no clock change: 2027 spring and fall dates keep UTC-7", () => {
  for (const d of ["2027-03-13", "2027-03-14", "2027-11-06", "2027-11-07"])
    assert.equal(prop(events(build(mk({}, {}, "12:00 PM", d)))[0], "DTEND:"), d.replace(/-/g, "") + "T190000Z", d);
});
test("description lists timeline rows and ends with the footnote", () => {
  const d = prop(events(build(mk()))[0], "DESCRIPTION:");
  for (const t of ["Parked", "Pick up your bib", "Washroom break", "Warm up", "Line up", "Race starts", "10:40 AM", "11:30 AM"]) assert.ok(d.includes(t), t);
  assert.ok(d.includes("\\n"));
  assert.ok(d.endsWith(icsEscape(FOOT)), d);
});
test("UID stable, deterministic and free of user data", () => {
  const a = prop(events(build(mk()))[0], "UID:");
  const b = prop(events(build(mk()))[0], "UID:");
  assert.equal(a, b);
  assert.ok(a.endsWith("@off-to-the-races"));
  assert.ok(!/SENTINEL|\d{2}:\d{2}/.test(a));
});
test("UIDs are unique across the two events", () => {
  const evs = events(build(mk({}, BEFORE)));
  assert.notEqual(prop(evs[0], "UID:"), prop(evs[1], "UID:"));
});
test("DTSTAMP comes from now", () => {
  const a = mk(); a.now = new Date(Date.UTC(2030, 0, 2, 3, 4, 5));
  assert.equal(prop(events(build(a))[0], "DTSTAMP:"), "20300102T030405Z");
});
test("pickup event only when before with early[0]", () => {
  for (const type of ["race-morning", "either", "not-announced", "unknown"]) {
    assert.equal(events(build(mk({}, { type, early: BEFORE.early }))).length, 1, type);
  }
  assert.equal(events(build(mk({}, { type: "before", early: [] }))).length, 1);
  assert.equal(events(build(mk({}, BEFORE))).length, 2);
});
test("pickup event fields", () => {
  const e = events(build(mk({}, BEFORE)))[1];
  assert.equal(prop(e, "SUMMARY:"), "Pick up your bib: Harriers Pioneer 8K");
  assert.equal(prop(e, "DTSTART:"), "20270108T220000Z");
  assert.equal(prop(e, "DTEND:"), "20270109T020000Z");
  assert.equal(prop(e, "LOCATION:"), "Harriers Pioneer 8K race expo");
});
test("pickup event without venue has no LOCATION", () => {
  const e = events(build(mk({}, Object.assign({}, BEFORE, { venue: null }))))[1];
  assert.equal(prop(e, "LOCATION:"), undefined);
});
const RANGES = [
  ["5–8 PM", "20270109T000000Z", "20270109T030000Z"],
  ["9 AM–12 PM", "20270108T160000Z", "20270108T190000Z"],
  ["3:00–7:00 PM", "20270108T220000Z", "20270109T020000Z"],
  ["10 AM–2 PM", "20270108T170000Z", "20270108T210000Z"],
];
for (const [t, s, e] of RANGES) {
  test(`pickup range ${t}`, () => {
    const ev = events(build(mk({}, { type: "before", early: [{ date: "2027-01-08", time: t }] })))[1];
    assert.equal(prop(ev, "DTSTART:"), s);
    assert.equal(prop(ev, "DTEND:"), e);
  });
}
for (const t of ["TBA", "all day", "", null]) {
  test(`pickup unparseable ${JSON.stringify(t)} is all-day`, () => {
    const ev = events(build(mk({}, { type: "before", early: [{ date: "2027-01-08", time: t }] })))[1];
    assert.equal(prop(ev, "DTSTART;VALUE=DATE:"), "20270108");
    assert.equal(prop(ev, "DTEND;VALUE=DATE:"), "20270109");
    assert.equal(prop(ev, "DTSTART:"), undefined);
  });
}
test("all-day pickup at month end rolls to next month", () => {
  const ev = events(build(mk({}, { type: "before", early: [{ date: "2027-01-31", time: "TBA" }] })))[1];
  assert.equal(prop(ev, "DTEND;VALUE=DATE:"), "20270201");
});
test("start not announced throws an Error without race data", () => {
  for (const st of [null, "", "TBA"]) {
    assert.throws(() => build(mk({ name: "Secret Name Run" }, {}, st)), (err) => err instanceof Error && !/Secret Name Run|Saanich|harriers/i.test(err.message));
  }
});
test("escaping: backslash, semicolon, comma, newline", () => {
  const e = events(build(mk({ name: "A\\B;C,D\nE", location: "Loc;1,2" })))[0];
  assert.equal(prop(e, "SUMMARY:"), "A\\\\B\\;C\\,D\\nE race morning");
  assert.ok(prop(e, "LOCATION:").startsWith("Loc\\;1\\,2"));
});
test("hostile name cannot inject lines or events", () => {
  const evil = "Run\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:evil";
  for (const pk of [{}, BEFORE]) {
    const s = build(mk({ name: evil }, pk));
    // count real lines: escaped text inside a SUMMARY value ("\\nBEGIN:VEVENT") is harmless data, not a new component
    assert.equal(lines(s).filter((x) => x === "BEGIN:VEVENT").length, pk === BEFORE ? 2 : 1);
    assert.ok(!lines(s).includes("SUMMARY:evil"));
    assert.ok(!lines(s).includes("END:VEVENT\r") && lines(s).filter((x) => x === "END:VEVENT").length === (pk === BEFORE ? 2 : 1));
  }
});
test("hostile venue cannot inject", () => {
  const s = build(mk({}, Object.assign({}, BEFORE, { venue: "V\r\nBEGIN:VEVENT\r\nSUMMARY:evil" })));
  assert.equal(events(s).length, 2);
  assert.ok(!lines(s).includes("SUMMARY:evil"));
});
test("control characters are stripped", () => {
  const s = build(mk({ name: "Run\u0000\u0007\u001b[31mX\u007f" }));
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s.replace(/\r\n/g, "")));
  assert.ok(unfold(s).includes("Run"));
});
test("emoji and accents survive", () => {
  const s = build(mk({ name: "Café Run 🏃", location: "Café Lané" }));
  assert.ok(unfold(s).includes("Café Run 🏃 race morning"));
  assert.ok(unfold(s).includes("Café Lané"));
});
test("R90/privacy: extras never appear and do not change output", () => {
  const base = mk({}, BEFORE);
  const extra = mk({}, BEFORE);
  Object.assign(extra.plan, { startAddress: "SENTINEL-ADDRESS", tripMinutes: 47, leaveAt: "9:41 AM", polyline: "abc", lat: 48.4284, lng: -123.3656, leaveMin: 581, customStops: ["Friend"] });
  extra.distance = Object.assign({}, extra.distance, { tripMin: 47 });
  const a = build(base), b = build(extra);
  assert.deepEqual(a, b);
  for (const bad of ["SENTINEL", "9:41", "48.4284", "123.3656", "Friend", "polyline"]) assert.ok(!b.includes(bad), bad);
});
test("R90/privacy: no Leave, trip, attendee, organizer, geo, url, alarm", () => {
  const s = build(mk({}, BEFORE));
  assert.ok(!/Leave|leave|\btrip\b|Trip/.test(s));
  for (const p of ["ATTENDEE", "ORGANIZER", "GEO", "URL", "VALARM", "CONTACT", "ATTACH"]) assert.ok(!lines(s).some((l) => l.startsWith(p)), p);
});
test("icsFilename: slug", () => {
  assert.equal(I.icsFilename({ name: "Harriers Pioneer 8K" }), "harriers-pioneer-8k-race-morning.ics");
});
test("icsFilename: hostile names sanitised", () => {
  for (const n of ["../../x", "\"><script>", "A".repeat(500), "Café Run", "", "   ", "a/b\\c", "x\u0000y"]) {
    const f = I.icsFilename({ name: n });
    assert.match(f, /^[a-z0-9-]+\.ics$/, n);
    assert.ok(f.length <= 64, f);
    assert.ok(!f.includes(".."));
  }
});

// Per-distance pickup and travel mode (quality re-review majors)
const vmLib = require("node:vm"), fsLib = require("node:fs"), pathLib = require("node:path");
function realRaces() {
  const ctx = { window: {} };
  vmLib.createContext(ctx);
  vmLib.runInContext(fsLib.readFileSync(pathLib.join(__dirname, "..", "prototype", "data", "races.2027.js"), "utf8"), ctx);
  return ctx.window.OTR_RACES || (ctx.window.OTR && ctx.window.OTR.RACES) || ctx.RACES;
}
test("ics: bib pickup follows the chosen distance, not the race", () => {
  const races = realRaces();
  const lines = (r, d, mode) => I.buildIcs({ race: r, distance: d, plan: { mode: mode || "drive" }, now: new Date(0) });
  let checked = 0;
  for (const r of races) {
    for (const d of r.distances || []) {
      if (d.pickup && r.pickup && JSON.stringify(d.pickup) !== JSON.stringify(r.pickup) && d.pickup.type === "before" && d.pickup.venue) {
        assert.ok(lines(r, d).includes(icsEscape(d.pickup.venue)), r.id + " " + d.key);
        checked++;
      }
    }
  }
  assert.ok(checked >= 1, "expected at least one race whose distance pickup differs from the race pickup");
});
test("ics: walk and bike plans do not say Parked", () => {
  const races = realRaces();
  const r = races.find((x) => x.distances.some((d) => d.start_time && /\d/.test(d.start_time)));
  const d = r.distances.find((x) => x.start_time && /\d/.test(x.start_time));
  assert.ok(!I.buildIcs({ race: r, distance: d, plan: { mode: "walk" }, now: new Date(0) }).includes("Parked"));
  assert.ok(I.buildIcs({ race: r, distance: d, plan: { mode: "drive" }, now: new Date(0) }).includes("Parked"));
});

// ---------- L8: the calendar file with a picked café ----------
test("L8: with a picked café the description carries the Google Maps trip link (place ID only); the café's name is nowhere in the file", () => {
  const a = Object.assign(mk(), { placeId: "EXAMPLE_ID_1" });
  const s = build(a);
  const desc = prop(events(s)[0], "DESCRIPTION:");
  assert.ok(desc.includes(I.MAPS_LINE), "the owner's line is there");
  const url = /https:\/\/www\.google\.com\/maps\/dir\/\?[^\s\\]*/.exec(desc.replace(/\\,/g, ",").replace(/\;/g, ";"));
  assert.ok(url, "a Google Maps link is in the description");
  const u = new URL(url[0]);
  assert.equal(u.searchParams.get("waypoint_place_ids"), "EXAMPLE_ID_1");
  assert.equal(u.searchParams.get("waypoints"), "Saanich Fairground, Central Saanich, BC");
  // the café's name, address and hours (a fixture place named Example Open Cafe) are not in any property of the file
  const all = unfold(s);
  assert.ok(!/Example Open Cafe|Example Plaza|Unit 1/.test(all));
  assert.ok(!/origin=|saddr=|Zzyzx/.test(all), "no starting point, no origin");
  assert.ok(!/^(SUMMARY|LOCATION):.*(EXAMPLE_ID|Google Maps)/m.test(all), "title and location stay as before");
});

test("L8 control: without a picked café the file is exactly what it was, and the 'no Example' check can fail", () => {
  const before = build(mk());
  assert.ok(!/google\.com\/maps|waypoint/.test(unfold(before)));
  assert.equal(build(Object.assign(mk(), { placeId: undefined })), before);
  assert.equal(build(Object.assign(mk(), { placeId: "A|B_xxxxxx" })), before, "a bad ID changes nothing");
  assert.equal(build(Object.assign(mk(), { placeId: "EXAMPLE_ID_1", plan: { raceId: "harriers-pioneer-8k-2027", mode: "transit" } })), build(Object.assign(mk(), { plan: { raceId: "harriers-pioneer-8k-2027", mode: "transit" } })), "transit: no café link");
  const leaky = unfold(build(Object.assign(mk(), { placeId: "EXAMPLE_ID_1" }))) + "\r\nX-NAME:Example Open Cafe";
  assert.ok(/Example Open Cafe/.test(leaky), "control did not catch the planted name");
});

test("L8/R44: the file stays well formed with the link: CRLF, folded at 75 octets, one fixed property list, one description", () => {
  const s = build(Object.assign(mk(), { placeId: "EXAMPLE_ID_1" }));
  for (const ln of s.split("\r\n")) assert.ok(Buffer.byteLength(ln, "utf8") <= 75, ln);
  assert.ok(!/[^\r]\n/.test(s) && !/\r[^\n]/.test(s));
  const ev = events(s)[0];
  assert.equal(ev.split("\r\n").filter((l) => l.startsWith("DESCRIPTION:")).length, 1);
  assert.deepEqual(ev.split("\r\n").filter((l) => /^[A-Z-]+[:;]/.test(l)).map((l) => l.split(/[:;]/)[0]), ["BEGIN", "UID", "DTSTAMP", "DTSTART", "DTEND", "SUMMARY", "LOCATION", "DESCRIPTION", "END"]);
});
