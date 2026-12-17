// PR2: race page and home text, from the approved boards (canvas f91b64df, Race/DRace/Main/DMain/States).
// Expected strings are copied from the boards or worked out by hand from U's Dec 9 pickup decisions.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");

const core = require(path.join(__dirname, "..", "prototype", "lib", "core.js"));

function loadRaces() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "prototype", "data", "races.2027.js"), "utf8"), ctx);
  return JSON.parse(JSON.stringify(ctx.window.OTR_RACES));
}
const RACES = loadRaces();
const byName = (n) => RACES.find((r) => r.name === n);

function race(over) {
  const pickup = over.pickup || { type: "race-morning", at_start: true, venue: null, race_day_time: "9:30–11:00 AM", early: [] };
  return Object.assign({
    id: "test-race-2027", name: "Test Race", date: "2027-01-10", city: "Central Saanich", province: "BC",
    location: "Saanich Fairground", surface: "Road", registration_url: "https://example.org/register",
    bag_check: null, transport: "On-site parking available", pickup,
    distances: [{ key: "8K", label: "8K", short: "8K", km: 8, start_time: "11:30 AM", price: "$40", status: "Open", pickup }],
  }, over);
}

test("clock parse and format", () => {
  assert.equal(core.parseClock("11:30 AM"), 690);
  assert.equal(core.parseClock("12:05 AM"), 5);
  assert.equal(core.parseClock("12:00 PM"), 720);
  assert.equal(core.parseClock("bad"), null);
  assert.equal(core.fmtClock(555), "9:15 AM");
  assert.equal(core.fmtClock(0), "12:00 AM");
  assert.equal(core.fmtClock(780), "1:00 PM");
});

test("date formats (boards)", () => {
  assert.equal(core.fmtEyebrow("2027-01-10"), "SUNDAY · JANUARY 10, 2027");
  assert.equal(core.fmtMed("2027-01-10"), "Sun, Jan 10, 2027");
  assert.equal(core.fmtShort("2027-01-10"), "Sun, Jan 10");
  assert.equal(core.fmtMonthDay("2027-01-03"), "Jan 3");
  assert.equal(core.fmtFull("2027-01-10"), "Sunday, January 10, 2027");
  assert.equal(core.addDays("2027-01-10", -7), "2027-01-03");
  assert.equal(core.addDays("2027-03-01", -1), "2027-02-28");
});

test("Pacific time name follows daylight saving (second Sunday of March to first Sunday of November)", () => {
  // BC has kept UTC-7 all year since Mar 8, 2026 (no fall back); the province calls it Pacific Time.
  assert.equal(core.tzName("2027-01-10"), "Pacific Time");
  assert.equal(core.tzName("2027-03-13"), "Pacific Time");
  assert.equal(core.tzName("2027-11-07"), "Pacific Time");
  assert.equal(core.tzName("2026-01-10"), "Pacific Standard Time");
  assert.equal(core.tzName("2025-07-01"), "Pacific Daylight Time");
});

test("header line and details preview match the race board", () => {
  const r = race({});
  assert.equal(core.startLine(r), "Starts 11:30 AM Pacific Time at Saanich Fairground, Central Saanich");
  assert.equal(core.detailsPreview(r), "Sun, Jan 10 · 11:30 AM · Saanich Fairground · Road");
  assert.equal(core.startArea(r), "Saanich Fairground, Central Saanich");
  assert.equal(core.startTimeText(r), "11:30 AM Pacific Time");
});

test("start area does not repeat the city", () => {
  assert.equal(core.startArea(byName("Cobble Hill 10K")), "Cobble Hill");
});

test("several start times: header names the first start; details list each distance", () => {
  const r = byName("BMO Vancouver Marathon");
  assert.equal(core.startLine(r), "First start 7:00 AM Pacific Time at Queen Elizabeth Park, Vancouver");
  assert.equal(core.startTimeText(r), "Marathon 8:30 AM · Half marathon 7:00 AM · 8K 9:30 AM · Pacific Time");
});

test("terrain label: Mixed shows as Road + trail (canvas note n7)", () => {
  assert.equal(core.terrain("Mixed"), "Road + trail");
  assert.equal(core.terrain("Trail"), "Trail");
});

test("distances preview and rows", () => {
  assert.equal(core.distancesPreview(race({})), "8K · from $40 · Open for enrolment");
  assert.equal(core.distancesPreview(byName("BMO Vancouver Marathon")), "Marathon, Half marathon, 8K · from $210");
  assert.equal(core.distancesPreview(byName("Royal Victoria Marathon")), "Marathon, Half marathon, 8K, 5K · from $35 · Open for enrolment");
  assert.equal(core.distancesPreview(byName("Kusam Klimb")), "26K, 13K · Open for enrolment");
  const half = byName('"First Half" Half Marathon Vancouver').distances[0];
  assert.deepEqual(core.distanceRow(half), { label: "Half marathon", sub: "Price not announced yet", soldOut: true,
    soldNote: "Some races open a waitlist or allow bib transfers. Check the organizer's site" });
  assert.deepEqual(core.distanceRow(race({}).distances[0]), { label: "8K", sub: "$40", soldOut: false, soldNote: null });
  assert.equal(core.distanceRow({ label: "25K", price: null, status: "Open" }).sub, "Price not announced yet");
});

test("bib pickup wording: the four board states (Race board script)", () => {
  const before = { type: "before", at_start: false, venue: "Harriers Pioneer 8K race expo", race_day_time: null,
    early: [{ date: "2027-01-08", time: "3–7 PM" }] };
  const either = { type: "either", at_start: true, venue: "Harriers Pioneer 8K race expo", race_day_time: "9:30–11:00 AM",
    early: [{ date: "2027-01-08", time: "3–7 PM" }] };
  const na = { type: "not-announced", at_start: true, venue: null, race_day_time: null, early: [] };
  const rm = { type: "race-morning", at_start: true, venue: null, race_day_time: "9:30–11:00 AM", early: [] };
  const R = (p) => race({ pickup: p });
  assert.equal(core.bibWhere(before, "2027-01-10"), "Fri, Jan 8, 2027, 3–7 PM · Harriers Pioneer 8K race expo");
  assert.equal(core.bibWhere(either, "2027-01-10"), "At the start area on race day, or early: Fri, Jan 8, 2027, 3–7 PM · Harriers Pioneer 8K race expo");
  assert.equal(core.bibWhere(na, "2027-01-10"), "On race day at the start area · time not announced yet");
  assert.equal(core.bibWhere(rm, "2027-01-10"), "At the start area on race day");
  assert.equal(core.pickupTime(rm), "Race morning, 9:30–11:00 AM");
  assert.equal(core.pickupTime(either), "Race morning, 9:30–11:00 AM");
  assert.equal(core.pickupTime(before), null);
  assert.equal(core.pickupTime(na), null);
  // Previews on the board: parking on site, and bag check "Not announced yet" counts as one detail.
  assert.equal(core.checklistPreview(R(before)), "Bib pickup before race day · parking on site · 1 detail not announced yet");
  assert.equal(core.checklistPreview(R(either)), "Bib pickup on race day or before · parking on site · 1 detail not announced yet");
  assert.equal(core.checklistPreview(R(na)), "Bib pickup on race day · parking on site · 2 details not announced yet");
  assert.equal(core.checklistPreview(R(rm)), "Bib pickup on race day · parking on site · 1 detail not announced yet");
});

test("bib pickup wording from the sheet data", () => {
  const comox = byName("Comox Valley RV Half Marathon");
  assert.equal(core.bibWhere(comox.pickup, comox.date), "At Florence Filberg Centre, Rotary Hall on race day");
  const kusam = byName("Kusam Klimb");
  assert.equal(core.bibWhere(kusam.pickup, kusam.date), "At Registration Tent in the field on race day, or early: Fri, Jun 18, 2027, 5–8 PM");
  assert.equal(core.pickupTime(kusam.pickup), "Race morning, 5–7 AM");
  const trio = byName("TRiO Race Series - Up the Creek");
  assert.equal(core.bibWhere(trio.pickup, trio.date), "On race day at Hyde Creek Recreation Centre · time not announced yet");
  const rvm = byName("Royal Victoria Marathon");
  assert.match(core.bibWhere(rvm.pickup, rvm.date), /^Fri, Oct 8, 2027, 11:00 AM–6:00 PM or Sat, Oct 9, 2027, 9:00 AM–6:00 PM · Victoria Conference Centre, /);
  const sun = byName("Vancouver Sun Run");
  assert.match(core.bibWhere(sun.pickup, sun.date), /^Vancouver Sun Run Expo, .* · date and time not announced yet$/);
  const df = byName("Dirty Feet Kal Park 50");
  assert.equal(core.bibWhere(df.pickup, df.date), "Not announced yet");
  assert.equal(core.checklistPreview(sun), "Bib pickup not announced yet · 1 detail not announced yet");
});

test("out-of-town pickup comes from the race data, not from the app code (U, Dec 9)", () => {
  const rvm = byName("Royal Victoria Marathon");
  assert.match(core.bibWhere(rvm.pickup, rvm.date), /^Fri, Oct 8, 2027, 11:00 AM–6:00 PM or Sat, Oct 9, 2027/);
  assert.equal(core.pickupNote(rvm.pickup), "Out-of-town runners: race-morning pickup from 6:00 AM");
  const tc = byName("38th Annual TC10K");
  assert.equal(core.bibWhere(tc.pickup, tc.date), "Not announced yet (out-of-town runners: Legislative Building front lawn)");
  assert.equal(core.pickupNote(tc.pickup), null);
  assert.equal(core.pickupNote(byName("Harriers Pioneer 8K").pickup), null);
  // Other data, other words: nothing is fixed in the app.
  const p = { type: "before", at_start: false, venue: "Hall", race_day_time: null, early: [{ date: "2027-01-08", time: "3–7 PM" }],
    out_of_town: { from: "7:15 AM" } };
  assert.equal(core.pickupNote(p), "Out-of-town runners: race-morning pickup from 7:15 AM");
  const u = { type: "unknown", at_start: false, venue: null, race_day_time: null, early: [], out_of_town: { venue: "The Pier" } };
  assert.equal(core.bibWhere(u, "2027-01-10"), "Not announced yet (out-of-town runners: The Pier)");
});

test("organizer row: the name as a link, or the site's host when no name is known", () => {
  assert.deepEqual(core.organizerLink(byName("Harriers Pioneer 8K")), { text: "Vancouver Island Race Series", href: "https://www.islandseries.org/races/" });
  assert.deepEqual(core.organizerLink({ registration_url: "https://raceroster.com/events/1", organizer: { name: null, host: "raceroster.com" } }),
    { text: "raceroster.com", href: "https://raceroster.com/events/1" });
});

test("race with most details missing uses the States board message", () => {
  assert.equal(core.mostDetailsMissing(byName("Dirty Feet Kal Park 50")), true);
  assert.equal(core.mostDetailsMissing(byName("Harriers Pioneer 8K")), false);
  assert.equal(core.MOST_MISSING_TEXT, "The organizer hasn't announced bib pickup, bag check or transport yet. We'll add them when they're on the organizer's site.");
});

test("bag check and getting there", () => {
  assert.equal(core.bagCheck(race({})), null);
  assert.equal(core.bagCheck(byName("Royal Victoria Marathon")), "Available");
  assert.equal(core.gettingThere(race({})), "On-site parking available");
  assert.equal(core.gettingThere(byName("Dirty Feet Kal Park 50")), null);
});

test("weather section before the forecast opens (Race board; outlook held)", () => {
  const r = race({});
  assert.equal(core.forecastOpens(r), "2027-01-03");
  assert.equal(core.weatherPreview(r, "2026-12-09"), "Forecast opens Jan 3");
  assert.equal(core.forecastRow(r, "2026-12-09"), "Opens about a week before race day (from Jan 3). We'll show the forecast for the 11:30 AM start.");
  // Issue #64: once the window opens, the page must not promise a forecast it cannot show.
  const NOW = "No forecast on this page. It shows typical conditions only.";
  assert.equal(core.forecastRow(r, "2027-01-05"), NOW);
  assert.equal(core.forecastRow(r, "2027-01-03"), NOW);
  assert.equal(core.weatherPreview(r, "2027-01-05"), NOW);
});

test("home: upcoming list and search (Main board)", () => {
  const up = core.upcoming(RACES, "2026-12-09", 7);
  assert.deepEqual(up.slice(0, 2).map((x) => [x.name, x.meta]), [
    ["Harriers Pioneer 8K", "Sun, Jan 10, 2027 · Central Saanich · 8K"],
    ["Cobble Hill 10K", "Sun, Jan 24, 2027 · Cobble Hill · 10K"]]);
  assert.equal(up.length, 7);
  assert.equal(core.upcoming(RACES, "2027-10-11", 7).map((x) => x.name).join("|"), "Dirty Feet Trail Run #5|Edge to Edge Marathon|Rubber Ducky Race|Great Trek|Vancouver Island Trail Series - Qualicum Bay|Kal Park 9K|Perseverance Trail Run");
  const rvm = core.upcoming(RACES, "2027-10-01", 7).find((x) => x.name === "Royal Victoria Marathon");
  assert.equal(rvm.meta, "Sun, Oct 10, 2027 · Victoria · Marathon, Half, 8K, 5K");
  const hits = core.search(RACES, "  sun RUN ", "2026-12-09");
  assert.deepEqual(hits.map((x) => [x.name, x.meta]), [["Vancouver Sun Run", "Sun, Apr 18, 2027 · Vancouver"]]);
  assert.equal(core.search(RACES, "marathon", "2026-12-09").length, 4);
  assert.deepEqual(core.search(RACES, "", "2026-12-09"), []);
  assert.equal(core.searchStatus(1), "1 race found");
  assert.equal(core.searchStatus(3), "3 races found");
  assert.equal(core.searchStatus(0), "No BC race by that name. Check the spelling or try a shorter name.");
  // States board: a bold line, then a separate muted line.
  assert.equal(core.NO_RACE, "No BC race by that name.");
  assert.equal(core.NO_RACE_HINT, "Check the spelling or try a shorter name.");
});

test("report link opens the correction form with the race filled in", () => {
  const u = new URL(core.reportUrl(race({})));
  assert.equal(u.origin + u.pathname, "https://github.com/upsingh182/off-to-the-races/issues/new");
  assert.equal(u.searchParams.get("template"), "correction.yml");
  assert.equal(u.searchParams.get("title"), "Correction: Test Race (2027-01-10)");
});

test("race lookup by id only accepts listed ids", () => {
  assert.equal(core.findRace(RACES, "harriers-pioneer-8k-2027").name, "Harriers Pioneer 8K");
  assert.equal(core.findRace(RACES, "__proto__"), null);
  assert.equal(core.findRace(RACES, "nope"), null);
});

// Today's date follows the app's own Pacific rule, not the browser's time-zone data (older data still falls back to UTC-8).
test("todayPacific uses UTC-7 after Mar 8, 2026, whatever the browser's tz data says", () => {
  assert.equal(core.todayPacific(new Date("2026-12-10T07:30:00Z")), "2026-12-10"); // 12:30 AM Pacific Time
  assert.equal(core.todayPacific(new Date("2026-12-10T06:59:00Z")), "2026-12-09");
  assert.equal(core.todayPacific(new Date("2026-01-10T07:30:00Z")), "2026-01-09"); // before the change: UTC-8
});

test("registration line: checked statuses show the date; Pending shows the one placeholder constant", () => {
  assert.equal(core.registrationLine({ status: "Open", status_checked: "2026-12-16" }), "Registration: Open (checked Dec 16, 2026)");
  assert.equal(core.registrationLine({ status: "Sold out", status_checked: "2026-12-16" }), "Registration: Sold out (checked Dec 16, 2026)");
  assert.equal(core.registrationLine({ status: "Waitlist", status_checked: "2027-01-05" }), "Registration: Waitlist (checked Jan 5, 2027)");
  assert.equal(core.registrationLine({ status: "Closed", status_checked: "2027-01-05" }), "Registration: Closed (checked Jan 5, 2027)");
  assert.equal(core.registrationLine({ status: "Pending", status_checked: null }), "Registration: status pending");
  assert.equal(core.REGISTRATION_PENDING_LINE, "Registration: status pending");
  // A status with no usable checked date, or a word that is not a status, never shows as a fact.
  assert.equal(core.registrationLine({ status: "Open" }), core.REGISTRATION_PENDING_LINE);
  assert.equal(core.registrationLine({ status: "Upcoming", status_checked: "2026-12-16" }), core.REGISTRATION_PENDING_LINE);
});

test("mixed registration status: the race-level line makes no Open or Sold out claim", () => {
  const mk = (...st) => ({ distances: st.map((x, i) => ({ label: "D" + i, price: "$10", status: x })) });
  assert.equal(core.distancesPreview(mk("Open", "Pending", "Pending")), "D0, D1, D2 · from $10");
  assert.equal(core.distancesPreview(mk("Open", "Sold out")), "D0, D1 · from $10");
  assert.equal(core.distancesPreview(mk("Open", "Open")), "D0, D1 · from $10 · Open for enrolment");
  assert.equal(core.distancesPreview(mk("Sold out", "Sold out")), "D0, D1 · from $10 · Sold out");
  assert.ok(!/Open for enrolment/.test(core.distancesPreview(byName("Hornby Island"))));
});
