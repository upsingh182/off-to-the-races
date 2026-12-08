// node:test runner for the shared timeline case table, for CI. Run from the repo root:
//   node --test tests/timeline.node.test.js
// The cases live in ONE file, prototype/tests/timeline.cases.js, also used by the browser page.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const T = require(path.join(__dirname, "..", "prototype", "timeline.js"));
const { timelineCases } = require(path.join(__dirname, "..", "prototype", "tests", "timeline.cases.js"));
const cases = timelineCases(T);

test("timeline module exports the four functions", () => {
  for (const f of ["parseTime", "formatTime", "arrivalLeadFromText", "buildTimeline"]) assert.equal(typeof T[f], "function", f);
});

test("case table is complete (49 cases)", () => {
  assert.equal(cases.length, 49);
});

for (const [name, actual, expected] of cases) {
  test(name, () => {
    assert.deepStrictEqual(actual(), expected);
  });
}
