// LEG-2 F9 / obligations E1, E2: the ECCC credit keeps its exact words and links the licence.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const P = path.join(__dirname, "..", "prototype");
const core = require(path.join(P, "lib", "core.js"));
const weather = require(path.join(P, "lib", "weather.js"));
const plan = require(path.join(P, "lib", "plan.js"));

const CREDIT = "Data Source: Environment and Climate Change Canada.";
const LICENCE = "https://eccc-msc.github.io/open-data/licence/readme_en/";
// A stand-in for the page's element builder: records tag, attributes and children.
const h = (tag, attrs, ...kids) => ({ tag, attrs, kids });

test("the credit constant and licence URL are exact", () => {
  assert.equal(core.ECCC_CREDIT, CREDIT);
  assert.equal(core.ECCC_LICENCE_URL, LICENCE);
});

test("every credit string in the code carries the exact credit (E1)", () => {
  assert.ok(weather.sourceNote("VICTORIA INTL A").endsWith(CREDIT));
  const wb = plan.weatherBlock({ id: "x" }, { start_time: "9:00 AM" }, { temp: 5, cond: "Cloudy", pop: null, wind: null, windDir: null, updated: "Sat, Jan 9, 6:00 PM", tips: [] });
  assert.ok(wb.source.endsWith(CREDIT));
});

// LEG-3 point 5 (3): the test above checks two functions; this one reads every shipped script (app.js, lib/, views/, share files) and
// requires that each place that names the agency in code (not in a comment) uses the exact credit words.
test("every shipped script that names the agency in code uses the exact credit (E1)", () => {
  const files = [];
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); const st = fs.statSync(f);
    if (st.isDirectory()) { if (!/^(tests|data)$/.test(n)) walk(f); } else if (/\.js$/.test(n)) files.push(f); } };
  walk(P);
  assert.ok(files.length > 5, "scanned too few files");
  const bad = [];
  let credits = 0;
  for (const f of files) {
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(line) || !/Environment and Climate Change Canada/.test(line)) return;
      const code = line.replace(/\s\/\/.*$/, "");
      if (!/Environment and Climate Change Canada/.test(code)) return;
      credits++;
      if (!code.includes(CREDIT) && !code.includes("ECCC_CREDIT")) bad.push(path.relative(P, f) + ":" + (i + 1));
    });
  }
  assert.deepEqual(bad, []);
  assert.ok(credits >= 3, "expected the credit in weather.js, plan.js and core.js at least, found " + credits);
});

test("creditNodes turns exactly the credit into a licence link and keeps the rest as text (E2)", () => {
  const text = "Forecast updated Sat. Tips are general suggestions, not medical advice. " + CREDIT;
  const nodes = core.creditNodes(h, text);
  assert.equal(nodes[0], "Forecast updated Sat. Tips are general suggestions, not medical advice. ");
  assert.equal(nodes[1].tag, "a");
  assert.equal(nodes[1].attrs.href, LICENCE);
  assert.equal(nodes[1].attrs.rel, "noopener noreferrer");
  assert.equal(nodes[1].attrs.target, "_blank");
  assert.deepEqual(nodes[1].kids, [CREDIT]);
  assert.equal(nodes[2], "");
  // The words on the page do not change.
  assert.equal(nodes[0] + nodes[1].kids[0] + nodes[2], text);
});

test("the shared-plan weather note carries the exact credit and becomes a licence link (pr5 share-model)", () => {
  const model = require(path.join(P, "share-model.js"));
  const ctx = { window: {} };
  require("node:vm").runInNewContext(require("node:fs").readFileSync(path.join(P, "data", "races.2027.js"), "utf8"), ctx);
  const race = ctx.window.OTR_RACES.find((r) => r.id === "harriers-pioneer-8k-2027");
  const v = model.friendView(race, race.distances[0], { raceId: race.id, mode: "drive", distanceKey: race.distances[0].key }, { weather: { line: "8°C · Chance of showers" } });
  assert.ok(v.weather.note.endsWith(CREDIT), v.weather.note);
  const nodes = core.creditNodes(h, v.weather.note);
  assert.equal(nodes[1].attrs.href, LICENCE);
  assert.deepEqual(nodes[1].kids, [CREDIT]);
});

test("a string without the credit stays plain text", () => {
  assert.deepEqual(core.creditNodes(h, "Trip times from Google Maps."), ["Trip times from Google Maps."]);
});
