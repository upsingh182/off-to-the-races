// node:test version of the timeline cases, for CI. Run from the repo root:
//   node --test tests/
// Expected values are worked out by hand from the requirements, not copied from program output.
// The browser page (prototype/tests/timeline.cases.js) needs a DOM, so its case table is
// duplicated here. Keep the two in step: same names, same expected values.
// Minutes after midnight: 7:00 AM = 420.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const T = require(path.join(__dirname, "..", "prototype", "timeline.js"));

// Defaults as stated in the requirements (written here, not read from config.js).
const D = { arriveBeforeStartMin: 45, corralBeforeStartMin: 10, gearCheckMin: 15, firstRaceExtraMin: 15, tripMin: 30 };

function rows(opts) {
  return T.buildTimeline(
    Object.assign({ d: D, startSource: "organiser", arriveSource: "defaultBuffer", arriveLeadMin: 45, tripMin: 30 }, opts),
  );
}
function keyAt(tl) {
  return tl.rows.map((r) => r.key + "@" + r.at);
}

const cases = [
  // parseTime accepts
  ["parseTime '7:00 AM' = 420", () => T.parseTime("7:00 AM"), 420],
  ["parseTime '12:00 PM' (noon) = 720", () => T.parseTime("12:00 PM"), 720],
  ["parseTime '12:30 AM' = 30", () => T.parseTime("12:30 AM"), 30],
  ["parseTime '9:05 pm' = 1265", () => T.parseTime("9:05 pm"), 1265],
  ["parseTime '7:00 a.m.' = 420", () => T.parseTime("7:00 a.m."), 420],
  ["parseTime '11:59 PM' = 1439", () => T.parseTime("11:59 PM"), 1439],
  ["parseTime '12:00 AM' = 0 (valid to parse)", () => T.parseTime("12:00 AM"), 0],
  ["parseTime ' 7:00 AM ' trims", () => T.parseTime(" 7:00 AM "), 420],
  // parseTime rejects
  ["parseTime '13:00 PM' null", () => T.parseTime("13:00 PM"), null],
  ["parseTime '7:60 AM' null", () => T.parseTime("7:60 AM"), null],
  ["parseTime '0:30 AM' null", () => T.parseTime("0:30 AM"), null],
  ["parseTime '' null", () => T.parseTime(""), null],
  ["parseTime '7 AM' null", () => T.parseTime("7 AM"), null],
  ["parseTime null null", () => T.parseTime(null), null],
  ["parseTime undefined null", () => T.parseTime(undefined), null],
  ["parseTime number 420 null", () => T.parseTime(420), null],

  // formatTime
  ["formatTime 345 = 5:45 AM day 0", () => T.formatTime(345), { label: "5:45 AM", dayOffset: 0 }],
  ["formatTime 0 = 12:00 AM day 0", () => T.formatTime(0), { label: "12:00 AM", dayOffset: 0 }],
  ["formatTime 720 = 12:00 PM day 0", () => T.formatTime(720), { label: "12:00 PM", dayOffset: 0 }],
  ["formatTime -45 = 11:15 PM previous day", () => T.formatTime(-45), { label: "11:15 PM", dayOffset: -1 }],
  ["formatTime -1 = 11:59 PM previous day", () => T.formatTime(-1), { label: "11:59 PM", dayOffset: -1 }],

  // arrivalLeadFromText
  ["lead 'at least 60 minutes early' = 60", () => T.arrivalLeadFromText("Please arrive at least 60 minutes early."), 60],
  ["lead 'At least 90 min' = 90", () => T.arrivalLeadFromText("At least 90 min before the gun"), 90],
  ["lead 240 allowed", () => T.arrivalLeadFromText("at least 240 minutes"), 240],
  ["lead 241 rejected", () => T.arrivalLeadFromText("at least 241 minutes"), null],
  ["lead 0 rejected", () => T.arrivalLeadFromText("at least 0 minutes"), null],
  ["lead 1 allowed", () => T.arrivalLeadFromText("at least 1 minutes"), 1],
  ["lead no phrase null", () => T.arrivalLeadFromText("Arrive early and have fun"), null],
  ["lead null input null", () => T.arrivalLeadFromText(null), null],

  // buildTimeline
  ["default: leave = 7:00 - 45 - 30 = 345", () => rows({ startMin: 420 }).leave, 345],
  ["default rows in time order, no gear", () => keyAt(rows({ startMin: 420 })), ["leave@345", "arrive@375", "corral@410", "start@420"]],
  [
    "gear check row = start - 25 = 395",
    () => keyAt(rows({ startMin: 420, hasGearCheck: true })),
    ["leave@345", "arrive@375", "gear@395", "corral@410", "start@420"],
  ],
  ["organiser lead 60: leave = 420-60-30 = 330", () => rows({ startMin: 420, arriveLeadMin: 60 }).leave, 330],
  ["first race adds 15: leave = 420-60-30 = 330", () => rows({ startMin: 420, firstRace: true }).leave, 330],
  ["first race rows", () => keyAt(rows({ startMin: 420, firstRace: true })), ["leave@330", "arrive@360", "corral@410", "start@420"]],
  [
    "first race + organiser 60: leave = 420-75-30 = 315",
    () => rows({ startMin: 420, firstRace: true, arriveLeadMin: T.arrivalLeadFromText("Be there at least 60 minutes early") }).leave,
    315,
  ],
  ["zero trip: leave equals arrive", () => rows({ startMin: 420, tripMin: 0 }).leave, 375],
  ["90 min trip: leave = 420-45-90 = 285", () => rows({ startMin: 420, tripMin: 90 }).leave, 285],
  ["midnight crossing: leave = 30-45-30 = -45", () => rows({ startMin: 30 }).leave, -45],
  ["midnight crossing: leave shows 11:15 PM previous day", () => T.formatTime(rows({ startMin: 30 }).leave), { label: "11:15 PM", dayOffset: -1 }],
  ["midnight crossing: rows in time order", () => keyAt(rows({ startMin: 30 })), ["leave@-45", "arrive@-15", "corral@20", "start@30"]],
  ["midnight crossing: arrive 11:45 PM previous day", () => T.formatTime(rows({ startMin: 30 }).rows[1].at), { label: "11:45 PM", dayOffset: -1 }],
  ["midnight crossing: corral 12:20 AM same day", () => T.formatTime(rows({ startMin: 30 }).rows[2].at), { label: "12:20 AM", dayOffset: 0 }],
  [
    "short lead 20: gear row sorts before arrive",
    () => keyAt(rows({ startMin: 420, arriveLeadMin: 20, hasGearCheck: true })),
    ["leave@370", "gear@395", "arrive@400", "corral@410", "start@420"],
  ],
  ["start row keeps start source", () => { const tl = rows({ startMin: 420, startSource: "yourEntry" }); return tl.rows[tl.rows.length - 1].source; }, "yourEntry"],
  ["rows ascending by 'at'", () => { const tl = rows({ startMin: 420, startSource: "yourEntry" }); return tl.rows.every((r, i) => i === 0 || tl.rows[i - 1].at <= r.at); }, true],
  [
    "first-race note mentions extra minutes",
    () => rows({ startMin: 420, firstRace: true }).rows.find((r) => r.key === "arrive").note.indexOf("15") >= 0,
    true,
  ],
  ["end to end: '7:00 AM' text -> leave label 5:45 AM", () => T.formatTime(rows({ startMin: T.parseTime("7:00 AM") }).leave).label, "5:45 AM"],
  ["end to end: '12:30 AM' -> leave 11:15 PM, -1", () => T.formatTime(rows({ startMin: T.parseTime("12:30 AM") }).leave), { label: "11:15 PM", dayOffset: -1 }],
];

test("timeline module exports the four functions", () => {
  for (const f of ["parseTime", "formatTime", "arrivalLeadFromText", "buildTimeline"]) assert.equal(typeof T[f], "function", f);
});

test("case table is complete (49 cases, same as the browser page)", () => {
  assert.equal(cases.length, 49);
});

for (const [name, actual, expected] of cases) {
  test(name, () => {
    assert.deepStrictEqual(actual(), expected);
  });
}
