// PR4 held item 2: the race-day forecast from Environment and Climate Change Canada (extends prototype/lib/weather.js).
// Written before the code. Saved answer: a real city forecast (Victoria Hartland) issued Wed Dec 9 2026 10:00 AM Pacific:
// day periods Wed Dec 9 to Tue Dec 15; hourly entries to Thu Dec 10 10:00 AM Pacific. Values below are read off that file by hand.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const P = path.join(__dirname, "..", "prototype");
const weather = require(path.join(P, "lib", "weather.js"));
const SAMPLE = JSON.parse(fs.readFileSync(path.join(P, "tests", "eccc.citypage.victoria.dec9.json"), "utf8"));
const FEAT = SAMPLE.features[0];
const clone = (x) => JSON.parse(JSON.stringify(x));
const START = 11 * 60 + 30; // 11:30 AM

test("race day inside the window: the day period's high, wording and a rain chance read from the text", () => {
  const r = weather.readForecast(FEAT, "2026-12-13", START); // Sunday
  assert.equal(r.kind, "ok");
  assert.deepEqual({ temp: r.f.temp, cond: r.f.cond, pop: r.f.pop, wind: r.f.wind, windDir: r.f.windDir, updated: r.f.updated },
    { temp: 8, cond: "Chance of showers", pop: 60, wind: null, windDir: null, updated: "Wed, Dec 9, 11:00 AM" });
});
test("a day with a wind forecast: speed and the direction in words", () => {
  const r = weather.readForecast(FEAT, "2026-12-11", START); // Friday: no winds listed
  assert.equal(r.f.wind, null);
  const t = weather.readForecast(FEAT, "2026-12-10", 12 * 60 + 30); // Thursday, after the hourly window: day period
  assert.deepEqual({ temp: t.f.temp, cond: t.f.cond, wind: t.f.wind, windDir: t.f.windDir }, { temp: 11, cond: "Showers", wind: 30, windDir: "southeast" });
});
test("when the start hour has an hourly entry, that hour is used", () => {
  const r = weather.readForecast(FEAT, "2026-12-10", 9 * 60); // 9:00 AM Pacific Time (UTC-7) = 16:00Z: Showers, 10, 100, 30 SE
  assert.deepEqual({ temp: r.f.temp, cond: r.f.cond, pop: r.f.pop, wind: r.f.wind, windDir: r.f.windDir }, { temp: 10, cond: "Showers", pop: 100, wind: 30, windDir: "southeast" });
});
test("first and last day of the window are inside; the day after is not, and says when it opens", () => {
  assert.equal(weather.readForecast(FEAT, "2026-12-09", START).kind, "ok");
  assert.equal(weather.readForecast(FEAT, "2026-12-15", START).kind, "ok"); // Tuesday
  const out = weather.readForecast(FEAT, "2026-12-16", START);
  assert.deepEqual(out, { kind: "outside", opensOn: "2026-12-10" }); // 6 days of forecast: a Dec 16 race shows from Dec 10
  assert.equal(weather.readForecast(FEAT, "2027-01-10", START).kind, "outside");
  assert.equal(weather.readForecast(FEAT, "2026-12-08", START).kind, "bad"); // the past is not a forecast
});
test("the day number is range-checked; unreadable answers are bad, never made up", () => {
  const mutate = (fn) => { const f = clone(FEAT); fn(f.properties.forecastGroup.forecasts); return f; };
  const sunday = (fc) => fc.find((x) => x.period.value.en === "Sunday");
  assert.equal(weather.readForecast(mutate((fc) => { sunday(fc).temperatures.temperature[0].value.en = 99; }), "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(mutate((fc) => { sunday(fc).temperatures.temperature[0].value.en = "8"; }), "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(mutate((fc) => { sunday(fc).abbreviatedForecast.textSummary.en = "<b>x</b>" + "y".repeat(80); }), "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(mutate((fc) => { sunday(fc).abbreviatedForecast.textSummary.en = ""; }), "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(mutate((fc) => { sunday(fc).cloudPrecip.en = "Cloudy with 600 percent chance of showers."; }), "2026-12-13", START).f.pop, null);
  assert.equal(weather.readForecast({}, "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(null, "2026-12-13", START).kind, "bad");
  assert.equal(weather.readForecast(mutate((fc) => { fc.length = 0; }), "2026-12-13", START).kind, "bad");
  const odd = clone(FEAT); odd.properties.forecastGroup.forecasts[0].period.value.en = "Someday";
  assert.equal(weather.readForecast(odd, "2026-12-13", START).kind, "bad");
});
test("wind: speed 0 to 200 and a known direction, otherwise left out", () => {
  const f = clone(FEAT);
  const thu = f.properties.forecastGroup.forecasts.find((x) => x.period.value.en === "Thursday");
  thu.winds.periods[0].speed.value.en = 500;
  assert.equal(weather.readForecast(f, "2026-12-10", 12 * 60 + 30).f.wind, null);
  thu.winds.periods[0].speed.value.en = 30; thu.winds.periods[0].direction.en = "VR";
  const r = weather.readForecast(f, "2026-12-10", 12 * 60 + 30);
  assert.equal(r.f.wind, null); assert.equal(r.f.windDir, null);
});
test("compass names", () => {
  assert.deepEqual(["N", "NE", "E", "SE", "S", "SW", "W", "NW", "SSW", "WNW"].map(weather.windName),
    ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest", "south-southwest", "west-northwest"]);
  assert.equal(weather.windName("VR"), null);
  assert.equal(weather.windName("<b>"), null);
});
test("Pacific time stamp (UTC-7 all year since Mar 8, 2026): Wed, Dec 9, 11:00 AM", () => {
  assert.equal(weather.pacificStamp("2026-12-09T18:00:00Z"), "Wed, Dec 9, 11:00 AM");
  assert.equal(weather.pacificStamp("2027-01-09T02:00:00Z"), "Fri, Jan 8, 7:00 PM");
  assert.equal(weather.pacificStamp("2027-07-01T19:30:00Z"), "Thu, Jul 1, 12:30 PM");
  assert.equal(weather.pacificStamp("nonsense"), null);
  assert.equal(weather.pacificClock("2027-01-10T18:05:00.000Z"), "11:05 AM");
});
test("tips: only the board's three, each from the numbers", () => {
  const T = (o) => weather.tips(Object.assign({ temp: 7, pop: 80, wind: 25 }, o)).map((t) => t.title);
  assert.deepEqual(T({}), ["Rainy start.", "Windy.", "Cool and wet."]); // the board's example
  assert.deepEqual(T({ pop: 10, wind: 5, temp: 20 }), []);
  assert.deepEqual(T({ pop: null, wind: null }), []);
  assert.deepEqual(T({ pop: 80, wind: 5, temp: 20 }), ["Rainy start."]);
  const all = weather.tips({ temp: 7, pop: 80, wind: 25 });
  assert.equal(all[0].text, "Wear a light rain jacket or a garbage bag until the start, and bring a dry layer for after.");
  assert.equal(all[1].text, "Wind can slow you on open stretches. A cap keeps rain out of your eyes.");
  assert.equal(all[2].text, "Wind and rain feel colder than 7°C. Stay covered until the start.");
});
test("nearest city, widening box, one request per box (kept in memory)", async () => {
  weather._clear();
  const calls = [];
  const near = clone(FEAT), far = clone(FEAT);
  far.geometry.coordinates = [-123.2, 48.7]; far.properties.name = { en: "Far" };
  const f = async (url) => { calls.push(url); const u = new URL(url); return { ok: true, status: 200, json: async () => ({ features: calls.length === 1 ? [] : [far, near] }) }; };
  const r = await weather.forecastFor({ id: "x", date: "2026-12-13", start_coords: { lat: 48.58, lng: -123.44 } }, START, f);
  assert.equal(r.kind, "ok");
  assert.equal(calls.length, 2); // first box empty, second box has two cities
  for (const c of calls) { const u = new URL(c); assert.equal(u.origin + u.pathname, "https://api.weather.gc.ca/collections/citypageweather-realtime/items"); assert.deepEqual([...u.searchParams.keys()].sort(), ["bbox", "f", "limit"]); }
  await weather.forecastFor({ id: "x", date: "2026-12-14", start_coords: { lat: 48.58, lng: -123.44 } }, START, f);
  assert.equal(calls.length, 2);
});
test("failure rejects (the page then says unavailable)", async () => {
  weather._clear();
  await assert.rejects(weather.forecastFor({ id: "x", date: "2026-12-13", start_coords: { lat: 48.58, lng: -123.44 } }, START, async () => { throw new TypeError("offline"); }));
  weather._clear();
  await assert.rejects(weather.forecastFor({ id: "x", date: "2026-12-13", start_coords: { lat: 48.58, lng: -123.44 } }, START, async () => ({ ok: true, status: 200, json: async () => ({ features: [] }) })));
});
