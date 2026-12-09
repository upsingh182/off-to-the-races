// PR4: the browser client for the trip-time endpoint (prototype/lib/trip.js), against the PR3 contract.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const trip = require(path.join(__dirname, "..", "prototype", "lib", "trip.js"));

const base = { address: "Test Start Point One", mode: "drive", race: "harriers-pioneer-8k-2027", distance: "8K", token: "tok" };
const fakeFetch = (status, json, seen) => async (url, opts) => { if (seen) seen.push({ url, opts }); return { status, json: async () => json }; };

test("body has exactly the contract keys, no escapes", () => {
  const b = JSON.parse(trip.buildBody(Object.assign({}, base, { stop: { lat: 48.5, lng: -123.4, name: "Cafe X" } })));
  assert.deepEqual(Object.keys(b), ["race", "distance", "mode", "from", "stop", "token"]);
  assert.deepEqual(b.stop, { lat: 48.5, lng: -123.4 }); // café name never goes to the server
  assert.equal(trip.buildBody(Object.assign({}, base, { address: 'A "quoted" \\ street' })).includes("\\"), false);
});
test("rejects bad input instead of sending it", () => {
  for (const bad of [{ address: "ab" }, { address: "x".repeat(201) }, { mode: "transit" }, { mode: "plane" }, { token: "" }, { token: "t".repeat(2049) },
    { stop: { lat: 10, lng: 10 } }]) assert.equal(trip.buildBody(Object.assign({}, base, bad)), null);
  assert.ok(trip.buildBody(Object.assign({}, base, { token: "t".repeat(2048) })) !== null);
});
test("body stays under 4096 bytes", () => {
  const b = trip.buildBody(Object.assign({}, base, { address: "é".repeat(200), token: "t".repeat(2048) }));
  assert.ok(new TextEncoder().encode(b).length <= 4096);
});
test("reads answers; anything odd is a hand-off, never a made-up time", () => {
  assert.deepEqual(trip.readAnswer(200, { status: "ok", minutes: 34, km: 21.4, attribution: "Google Maps" }), { kind: "ok", minutes: 34, km: 21.4, attribution: "Google Maps" });
  for (const r of ["daily", "overnight", "paused", "limit", "verify", "unavailable"]) assert.deepEqual(trip.readAnswer(200, { status: "handoff", reason: r }), { kind: "handoff", reason: r });
  for (const odd of [[200, { status: "ok", minutes: 0, km: 1, attribution: "Google Maps" }], [200, { status: "ok", minutes: 601, km: 1, attribution: "Google Maps" }],
    [200, { status: "ok", minutes: 3.5, km: 1, attribution: "Google Maps" }], [200, { status: "ok", minutes: 5, km: 1, attribution: "Other" }],
    [200, { status: "handoff", reason: "weird" }], [403, null], [413, {}], [200, null], [200, "x"]])
    assert.equal(trip.readAnswer(odd[0], odd[1]).kind === "ok", false);
  assert.equal(trip.readAnswer(200, { status: "handoff", reason: "weird" }).reason, "unavailable");
});
test("request uses the fixed privacy options and the one path", async () => {
  const seen = [];
  const out = await trip.requestTrip(base, fakeFetch(200, { status: "ok", minutes: 20, km: 5, attribution: "Google Maps" }, seen));
  assert.equal(out.kind, "ok");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/trip-time");
  assert.equal(seen[0].opts.method, "POST");
  assert.equal(seen[0].opts.credentials, "omit");
  assert.equal(seen[0].opts.referrerPolicy, "strict-origin");
  assert.equal(seen[0].opts.cache, "no-store");
});
test("network failure or bad input makes one hand-off and no retry", async () => {
  let calls = 0;
  const boom = async () => { calls++; throw new Error("offline"); };
  assert.deepEqual(await trip.requestTrip(base, boom), { kind: "handoff", reason: "unavailable" });
  assert.equal(calls, 1);
  assert.deepEqual(await trip.requestTrip(Object.assign({}, base, { address: "" }), boom), { kind: "handoff", reason: "unavailable" });
  assert.equal(calls, 1);
});

// security-pr4 m1: C1 controls, line/paragraph separators and lone surrogates never reach the body as \u escapes.
test("cleanAddress strips C1 controls, U+2028/U+2029 and lone surrogates", () => {
  const raw = "Test\u0085Start Point One\ud800Two\udc00";
  const t = trip.cleanAddress(raw);
  assert.equal(t, "Test Start Point One Two");
  const body = trip.buildBody({ ...base, address: raw });
  assert.ok(body && !body.includes("\\u"), "body has no backslash escapes");
});
test("cleanAddress keeps a valid surrogate pair (emoji) intact", () => {
  assert.equal(trip.cleanAddress("Start 🏃 Point"), "Start 🏃 Point");
});
