// PR2 fixes: race-page weather rows (Usually, Sunrise, source note, preview). Expected values are worked out by hand:
// sunrise values from an independent method (the sunrise equation on Julian dates, not the NOAA formulas the code uses),
// Usually text from the saved Environment Canada sample responses in prototype/tests/eccc.*.json (real responses, Jan).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const P = path.join(__dirname, "..", "prototype");
const core = require(path.join(P, "lib", "core.js"));
const solar = require(path.join(P, "lib", "solar.js"));
const weather = require(path.join(P, "lib", "weather.js"));
const sample = (n) => JSON.parse(fs.readFileSync(path.join(P, "tests", n), "utf8"));
const BBOX = sample("eccc.bbox.harriers.jan.json");
const ST118 = sample("eccc.station118.jan.json");

const VICTORIA = { lat: 48.43, lng: -123.37 };
const near = (minutes, h, m, tol) => assert.ok(Math.abs(minutes - (h * 60 + m)) <= (tol === undefined ? 1 : tol), minutes + " vs " + (h * 60 + m));

test("sunrise: Victoria, Jan 10 2027 is about 9:02 AM Pacific Time (UTC-7 all year)", () => {
  near(solar.sunriseLocalMinutes(VICTORIA.lat, VICTORIA.lng, "2027-01-10", core.pacificOffsetMinutes("2027-01-10")), 9, 2);
});
test("sunrise: summer, daylight time (Victoria Jun 21 about 5:12 AM)", () => {
  near(solar.sunriseLocalMinutes(VICTORIA.lat, VICTORIA.lng, "2027-06-21", core.pacificOffsetMinutes("2027-06-21")), 5, 12);
});
test("sunrise: no clock change in March 2027 (Vancouver, UTC-7 both days)", () => {
  near(solar.sunriseLocalMinutes(49.28, -123.12, "2027-03-13", core.pacificOffsetMinutes("2027-03-13")), 7, 29);
  near(solar.sunriseLocalMinutes(49.28, -123.12, "2027-03-14", core.pacificOffsetMinutes("2027-03-14")), 7, 26, 2);
});
test("sunrise: no clock change in November 2027 (Victoria, UTC-7 both days)", () => {
  near(solar.sunriseLocalMinutes(VICTORIA.lat, VICTORIA.lng, "2027-11-06", core.pacificOffsetMinutes("2027-11-06")), 8, 8);
  near(solar.sunriseLocalMinutes(VICTORIA.lat, VICTORIA.lng, "2027-11-07", core.pacificOffsetMinutes("2027-11-07")), 8, 10);
});
test("sunrise text is formatted like the board: H:MM AM", () => {
  const r = { date: "2027-01-10", start_coords: VICTORIA };
  assert.match(weather.sunriseText(r), /^9:0[1-3] AM$/);
  assert.equal(weather.sunriseText({ date: "2027-01-10" }), null);
});
test("Pacific offset follows daylight saving", () => {
  assert.equal(core.pacificOffsetMinutes("2027-01-10"), -420);
  assert.equal(core.pacificOffsetMinutes("2026-03-07"), -480);
  assert.equal(core.pacificOffsetMinutes("2026-03-08"), -420);
  assert.equal(core.pacificOffsetMinutes("2026-11-02"), -420);
  assert.equal(core.pacificOffsetMinutes("2027-07-01"), -420);
});

test("month part: early 1-10, mid 11-20, late 21 on", () => {
  assert.equal(weather.monthPart("2027-01-10"), "early");
  assert.equal(weather.monthPart("2027-01-11"), "mid");
  assert.equal(weather.monthPart("2027-01-20"), "mid");
  assert.equal(weather.monthPart("2027-01-21"), "late");
  assert.equal(weather.monthPart("2027-06-19"), "mid");
});

test("wording buckets (suggested thresholds, owner question)", () => {
  assert.equal(weather.rainPhrase(18.63 / 31), "about half of");
  assert.equal(weather.rainPhrase(0.1), "few");
  assert.equal(weather.rainPhrase(0.2), "about a quarter of");
  assert.equal(weather.rainPhrase(0.5), "about half of");
  assert.equal(weather.rainPhrase(0.7), "most");
  assert.equal(weather.rainPhrase(0.9), "nearly all");
  assert.equal(weather.windPhrase(9.43), "light wind");
  assert.equal(weather.windPhrase(18), "breezy");
  assert.equal(weather.windPhrase(30), "windy");
  assert.equal(weather.wetPhrase(0.6), "often wet");
  assert.equal(weather.wetPhrase(0.2), "sometimes wet");
  assert.equal(weather.wetPhrase(0.05), "mostly dry");
});

test("station names are shown the way the board writes them", () => {
  assert.equal(weather.stationName("VICTORIA INT'L A"), "Victoria Airport");
  assert.equal(weather.stationName("CAMPBELL RIVER A"), "Campbell River Airport");
  assert.equal(weather.stationName("SAANICHTON CDA"), "Saanichton CDA");
  assert.equal(weather.stationName("SALTSPRING ST MARY'S L"), "Saltspring St Mary's L");
});

test("summary from the saved Victoria Airport January sample", () => {
  const s = weather.summarise(ST118.features, 31);
  assert.equal(s.tempC, 6);          // (mean 4.55 + mean daily max 7.59) / 2 = 6.07
  assert.equal(s.rainShare.toFixed(3), (18.63 / 31).toFixed(3));
  assert.equal(s.windKmh, 9.43);
  assert.equal(s.station, "VICTORIA INT'L A");
});

test("Usually row, preview and source note match the Race board for the Harriers race", () => {
  const r = { date: "2027-01-10", start_coords: { lat: 48.59, lng: -123.42 } };
  const s = weather.summarise(ST118.features, 31);
  assert.equal(weather.usuallyText(s, r.date), "6°C · rain on about half of early-January days · light wind");
  assert.equal(weather.previewUsually(s, r.date), "usually 6°C and often wet in early January");
  assert.equal(core.weatherPreview({ date: "2027-01-10" }, "2026-12-09") + " · " + weather.previewUsually(s, r.date),
    "Forecast opens Jan 3 · usually 6°C and often wet in early January");
  assert.equal(weather.sourceNote("VICTORIA INT'L A"),
    "\"Usually\" is the long-term average for the nearest weather station (Victoria Airport). Data Source: Environment and Climate Change Canada.");
});

test("Usually row leaves out a part the station does not report", () => {
  const s = { tempC: 6, rainShare: 0.5, windKmh: null, station: "X A" };
  assert.equal(weather.usuallyText(s, "2027-01-10"), "6°C · rain on about half of early-January days");
});

function stub(responses) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body };
  };
  f.calls = calls;
  return f;
}
const empty = { body: { type: "FeatureCollection", features: [] } };
const HARRIERS = { id: "harriers-pioneer-8k-2027", date: "2027-01-10", start_coords: { lat: 48.59, lng: -123.42 } };

test("load: finds the nearest station with wind, then reads its month; asks only about the start area", async () => {
  weather._clear();
  const f = stub([{ body: BBOX }, { body: ST118 }]);
  const s = await weather.load(HARRIERS, f);
  assert.equal(s.station, "VICTORIA INT'L A");
  assert.equal(s.tempC, 6);
  assert.equal(f.calls.length, 2);
  const u1 = new URL(f.calls[0].url), u2 = new URL(f.calls[1].url);
  assert.equal(u1.origin, "https://api.weather.gc.ca");
  assert.equal(u1.pathname, "/collections/climate-normals/items");
  assert.equal(u1.searchParams.get("MONTH"), "1");
  assert.equal(u1.searchParams.get("NORMAL_ID"), "90");
  const [w, so, e, n] = u1.searchParams.get("bbox").split(",").map(Number);
  assert.ok(w < -123.42 && e > -123.42 && so < 48.59 && n > 48.59);
  assert.equal(u2.searchParams.get("STN_ID"), "118");
  assert.equal(u2.searchParams.get("MONTH"), "1");
  for (const c of f.calls) {
    assert.equal(c.opts.credentials, "omit");
    assert.equal(c.opts.referrerPolicy, "no-referrer");
    assert.ok(!/hatley|harriers|race/i.test(c.url), "nothing about the runner or the race name is sent: " + c.url);
  }
});

test("load: results are kept in memory only, so a second look makes no new request", async () => {
  weather._clear();
  const f = stub([{ body: BBOX }, { body: ST118 }]);
  const a = await weather.load(HARRIERS, f);
  const b = await weather.load(HARRIERS, f);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(a, b);
  assert.equal(typeof globalThis.localStorage, "undefined");
});

test("load: widens the search area when no station is close", async () => {
  weather._clear();
  const f = stub([empty, empty, { body: BBOX }, { body: ST118 }]);
  const s = await weather.load(HARRIERS, f);
  assert.equal(s.station, "VICTORIA INT'L A");
  const widths = f.calls.slice(0, 3).map((c) => { const b = new URL(c.url).searchParams.get("bbox").split(",").map(Number); return b[2] - b[0]; });
  assert.ok(widths[0] < widths[1] && widths[1] < widths[2], widths.join(","));
});

test("load: no station at all, a network error, a bad answer and a missing coordinate all reject", async () => {
  weather._clear();
  await assert.rejects(weather.load(HARRIERS, stub([empty, empty, empty, empty])));
  weather._clear();
  await assert.rejects(weather.load(HARRIERS, stub([new Error("offline")])));
  weather._clear();
  await assert.rejects(weather.load(HARRIERS, stub([{ ok: false, status: 503, body: {} }])));
  weather._clear();
  await assert.rejects(weather.load(HARRIERS, stub([{ body: { nope: 1 } }])));
  weather._clear();
  await assert.rejects(weather.load({ date: "2027-01-10" }, stub([])));
});

test("load: a station with no temperature normal is skipped for the next nearest", async () => {
  weather._clear();
  const bare = JSON.parse(JSON.stringify(ST118));
  bare.features = bare.features.filter((x) => x.properties.NORMAL_ID === 90);
  const f = stub([{ body: BBOX }, { body: bare }]);
  await assert.rejects(weather.load(HARRIERS, f));
});

// Security R8-2026-12-09-ECCC hardening: values outside physical ranges are ignored; station names are capped plain text.
test("summarise ignores out-of-range normals", () => {
  const f = (id, v) => ({ properties: { NORMAL_ID: id, VALUE: v, STATION_NAME: "TEST A" } });
  const s = weather.summarise([f(1, 999), f(5, -120), f(69, 45), f(90, 5000)], 31);
  assert.equal(s.tempC, null);
  assert.equal(s.rainShare, null);
  assert.equal(s.windKmh, null);
  const ok = weather.summarise([f(1, 4), f(5, 8), f(69, 15), f(90, 12)], 31);
  assert.equal(ok.tempC, 6);
  assert.equal(ok.windKmh, 12);
});
test("stationName strips controls and markup and caps the length", () => {
  const n = weather.stationName("<b>VICTORIA</b>\u0007 " + "X".repeat(200) + " A");
  assert.ok(!/[<>\u0000-\u001f]/.test(n));
  assert.ok(n.length <= 60, "length " + n.length);
});
