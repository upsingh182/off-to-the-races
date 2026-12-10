// LEG-2 F15 / obligations E7: weather requests send no `no-cache` headers (ECCC usage policy best practice).
// Every request here goes to a stub; nothing leaves the machine.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const P = path.join(__dirname, "..", "prototype");
const weather = require(path.join(P, "lib", "weather.js"));
const sample = (n) => JSON.parse(fs.readFileSync(path.join(P, "tests", n), "utf8"));
const BBOX = sample("eccc.bbox.harriers.jan.json");
const ST118 = sample("eccc.station118.jan.json");
const CITY = sample("eccc.citypage.victoria.dec9.json");

function recorder(answers) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts });
    const body = answers(url);
    return { ok: true, status: 200, json: async () => body };
  };
  f.calls = calls;
  return f;
}
const normalsAnswer = (url) => (new URL(url).searchParams.get("NORMAL_ID") === "90" || new URL(url).searchParams.get("bbox") ? BBOX : ST118);

function assertNoNoCache(calls) {
  assert.ok(calls.length > 0, "no request was made, so nothing was checked");
  for (const c of calls) {
    const o = c.opts || {};
    const headers = o.headers || {};
    for (const k of Object.keys(headers)) {
      assert.ok(!/^(cache-control|pragma)$/i.test(k), "header " + k + " must not be sent");
      assert.ok(!/no-cache/i.test(String(headers[k])), "header " + k + " says no-cache");
    }
    // The fetch `cache` option can also add no-cache request headers in a browser: it must stay unset.
    assert.equal(o.cache, undefined, "fetch option cache must not be set");
  }
}

test("climate-normals requests carry no no-cache header or cache option (E7)", async () => {
  weather._clear();
  const f = recorder(normalsAnswer);
  await weather.load({ id: "harriers-pioneer-8k-2027", date: "2027-01-10", start_coords: { lat: 48.59, lng: -123.42 } }, f);
  assertNoNoCache(f.calls);
});

test("city-forecast requests carry no no-cache header or cache option (E7)", async () => {
  weather._clear();
  const f = recorder(() => CITY);
  await weather.forecastFor({ id: "x", date: "2026-12-13", start_coords: { lat: 48.58, lng: -123.44 } }, 11 * 60 + 30, f);
  assertNoNoCache(f.calls);
});

test("the weather module's source never names no-cache, Cache-Control or Pragma (E7)", () => {
  const src = fs.readFileSync(path.join(P, "lib", "weather.js"), "utf8");
  assert.ok(!/no-cache|cache-control|pragma/i.test(src));
});

test("the requests stay anonymous and GET-only (E7 companion)", async () => {
  weather._clear();
  const f = recorder(normalsAnswer);
  await weather.load({ id: "harriers-pioneer-8k-2027", date: "2027-01-10", start_coords: { lat: 48.59, lng: -123.42 } }, f);
  for (const c of f.calls) {
    assert.equal(c.opts.credentials, "omit");
    assert.equal(c.opts.referrerPolicy, "no-referrer");
    assert.equal(c.opts.method, undefined);
    assert.equal(new URL(c.url).origin, "https://api.weather.gc.ca");
  }
});
