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
  for (const bad of [{ address: "ab" }, { address: "x".repeat(201) }, { mode: "plane" }, { mode: "transit", stop: { lat: 48.5, lng: -123.4 } }, { token: "" }, { token: "t".repeat(2049) },
    { stop: { lat: 10, lng: 10 } }]) assert.equal(trip.buildBody(Object.assign({}, base, bad)), null);
  assert.ok(trip.buildBody(Object.assign({}, base, { token: "t".repeat(2048) })) !== null);
});
test("body stays under 4096 bytes", () => {
  const b = trip.buildBody(Object.assign({}, base, { address: "é".repeat(200), token: "t".repeat(2048) }));
  assert.ok(new TextEncoder().encode(b).length <= 4096);
});
test("reads answers; anything odd is a hand-off, never a made-up time", () => {
  assert.deepEqual(trip.readAnswer(200, { status: "ok", minutes: 34, km: 21.4, attribution: "Google Maps" }), { kind: "ok", minutes: 34, km: 21.4, attribution: "Google Maps" });
  for (const r of ["daily", "overnight", "paused", "limit", "verify", "unavailable", "ferry", "notfound", "region"]) assert.deepEqual(trip.readAnswer(200, { status: "handoff", reason: r }), { kind: "handoff", reason: r });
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

// ---------- transit (contract section "200, transit") ----------
const TRANSIT = { status: "ok", minutes: 40, km: 15, walkToStop: 6, busMinutes: 25, walkToStart: 2, line: "95", fromStop: "Example Exchange Bay 3",
  toStop: "Example Park Stop", departAt: "2027-01-10T18:05:00.000Z", arriveAt: "2027-01-10T18:30:00.000Z", attribution: "Google Maps" };
test("transit body: mode transit goes, with no stop; a stop with transit is never sent", () => {
  const b = JSON.parse(trip.buildBody(Object.assign({}, base, { mode: "transit" })));
  assert.equal(b.mode, "transit");
  assert.equal("stop" in b, false);
  assert.equal(trip.buildBody(Object.assign({}, base, { mode: "transit", stop: { lat: 48.5, lng: -123.4 } })), null);
});
test("transit answer: all fields read and checked", () => {
  const out = trip.readAnswer(200, TRANSIT, "transit");
  assert.deepEqual(out, { kind: "ok", minutes: 40, km: 15, attribution: "Google Maps", walkToStop: 6, busMinutes: 25, walkToStart: 2, line: "95",
    fromStop: "Example Exchange Bay 3", toStop: "Example Park Stop", departAt: "2027-01-10T18:05:00.000Z", arriveAt: "2027-01-10T18:30:00.000Z", agencies: [] });
  assert.equal(trip.readAnswer(200, Object.assign({}, TRANSIT, { walkToStop: 0 }), "transit").kind, "ok"); // 0 minutes is allowed
});
// LEG-2 F4: transit agency attribution. Names are plain text (anything with markup is dropped, not repaired); a link only when it is plain https.
test("transit agencies: names (as Google wrote them) and https links are kept (F4, C6, C8)", () => {
  const ag = [{ name: "Example Transit", uri: "https://transit.example.test/agency" }, { name: "Plain Http", uri: "http://transit.example.test/x" },
    { name: "  A & B   Transit ", uri: "https://transit.example.test/" }, { name: "Script Link", uri: "javascript:alert(1)" }, { name: "Fourth Kept?", uri: "https://four.example.test/" }, { name: "Fifth", uri: "https://five.example.test/" }];
  const out = trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: ag }), "transit");
  assert.equal(out.kind, "ok");
  assert.deepEqual(out.agencies, [{ name: "Example Transit", uri: "https://transit.example.test/agency" }, { name: "Plain Http" }, { name: "A & B Transit", uri: "https://transit.example.test/" }, { name: "Script Link" },
    { name: "Fourth Kept?", uri: "https://four.example.test/" }, { name: "Fifth", uri: "https://five.example.test/" }]); // all are kept; "&" stays, spaces are tidied
  assert.deepEqual(trip.readAgencies([ag[0], ag[1], ag[3]]), [{ name: "Example Transit", uri: "https://transit.example.test/agency" }, { name: "Plain Http" }, { name: "Script Link" }]); // a script link loses the link, keeps the name
  for (const bad of [null, [null, 5, "x", { name: 5 }, { name: "" }, { name: "   " }, {}]]) {
    assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: bad }), "transit").agencies, [], JSON.stringify(bad));
  }
  for (const bad of ["x", 5, {}]) assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: bad }), "transit"), { kind: "handoff", reason: "unavailable" }, JSON.stringify(bad));
  for (const uri of ["//x.example.test/", "https://u:p" + String.fromCharCode(64) + "x.example.test/", "https://x.example.test/ y", "https://x.example.test/" + "a".repeat(220), "ftp://x.example.test/", "HTTPS://x.example.test/"]) {
    assert.deepEqual(trip.readAgencies([{ name: "N", uri }]), [{ name: "N" }], uri);
  }
});
test("C6(c)/C8: an agency name with '<', '>' or a control character is a hand-off, not skipped", () => {
  const handoff = { kind: "handoff", reason: "unavailable" };
  for (const bad of ["<b>Markup</b>", "Route > 5", "Bell\u0007", "Nul\u0000"]) {
    assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: [{ name: "Good Agency" }, { name: bad }] }), "transit"), handoff, JSON.stringify(bad));
  }
});

test("C8: line and stop names with '&', quotes and backslashes arrive intact; '<' or '>' is a hand-off", () => {
  const t = Object.assign({}, TRANSIT, { line: '95 "Express" & Co', fromStop: "Douglas St & Fort St", toStop: "Tom's Park\\Ride" });
  const out = trip.readAnswer(200, t, "transit");
  assert.equal(out.kind, "ok");
  assert.deepEqual([out.line, out.fromStop, out.toStop], ['95 "Express" & Co', "Douglas St & Fort St", "Tom's Park\\Ride"]);
  for (const k of ["line", "fromStop", "toStop"]) assert.equal(trip.readAnswer(200, Object.assign({}, TRANSIT, { [k]: "Bay <3" }), "transit").kind, "handoff", k);
});

test("C6: ten agencies are kept; an eleventh, or a name over 80 characters, sends the whole answer to the hand-off (never cut)", () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ name: "Agency " + i }));
  assert.equal(trip.MAX_AGENCIES, 10);
  assert.equal(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: mk(10) }), "transit").agencies.length, 10);
  const handoff = { kind: "handoff", reason: "unavailable" };
  assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: mk(11) }), "transit"), handoff);
  const exact = "A".repeat(80);
  assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: [{ name: exact }] }), "transit").agencies, [{ name: exact }]);
  assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, { agencies: [{ name: exact + "B" }] }), "transit"), handoff);
});

test("agencies are not read for a drive answer", () => {
  assert.equal("agencies" in trip.readAnswer(200, { status: "ok", minutes: 34, km: 21.4, attribution: "Google Maps", agencies: [{ name: "X" }] }), false);
});
test("transit answer: any bad field is a hand-off", () => {
  const cases = [{ walkToStop: -1 }, { walkToStop: 601 }, { busMinutes: 2.5 }, { walkToStart: "2" }, { walkToStart: undefined }, { line: "" }, { line: "x".repeat(81) },
    { line: "<b>95</b>" }, { fromStop: "Stop\u0000" }, { toStop: "A  B" }, { toStop: 5 }, { departAt: "tomorrow" }, { arriveAt: "2027-01-10T18:30:00+01:00" },
    { arriveAt: "2027-01-10T18:00:00.000Z" }, { departAt: undefined }, { attribution: "Other" }, { minutes: 0 }, { km: "15" }];
  for (const c of cases) assert.deepEqual(trip.readAnswer(200, Object.assign({}, TRANSIT, c), "transit"), { kind: "handoff", reason: "unavailable" }, JSON.stringify(c));
  assert.equal(trip.readAnswer(200, { status: "ok", minutes: 40, km: 15, attribution: "Google Maps" }, "transit").kind, "handoff"); // plain answer to a transit question
});
test("transit request keeps the fixed options and reads the bus fields", async () => {
  const seen = [];
  const out = await trip.requestTrip(Object.assign({}, base, { mode: "transit" }), fakeFetch(200, TRANSIT, seen));
  assert.equal(out.kind, "ok"); assert.equal(out.line, "95");
  assert.equal(JSON.parse(seen[0].opts.body).mode, "transit");
});
test("C10: the time-zone list (Legal LEG-2026-12-10-5): Europe/* and the listed islands and territories gate; others do not", () => {
  for (const z of ["Europe/Paris", "Europe/London", "Europe/Kyiv", "Europe/Isle_of_Man", "Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Azores", "Atlantic/Reykjavik", "Arctic/Longyearbyen", "Africa/Ceuta",
    "America/Guadeloupe", "America/Martinique", "America/Cayenne", "America/Marigot", "Indian/Reunion", "Indian/Mayotte"]) assert.equal(trip.inEuropeZone(z), true, z);
  for (const z of ["America/Vancouver", "America/Toronto", "Asia/Tokyo", "Africa/Cairo", "Atlantic/Bermuda", "Europe", "Europe/", "europe/paris", "", null, undefined, 5, "XEurope/Paris"]) assert.equal(trip.inEuropeZone(z), false, String(z));
  assert.equal(trip.EUROPE_ZONES.length, 12);
});
test("C10: the zone is read from the browser and is never put in the request body", () => {
  assert.equal(typeof trip.browserZone(), "string");
  const b = trip.buildBody({ address: "Zzyzx Test Origin", mode: "drive", race: "r", distance: "d", token: "t" });
  assert.ok(!/zone|Europe|America|time/i.test(b || ""));
});

test("S2: a picked café goes as its place ID only (key stopPlaceId); no name, address or coordinates; the body still holds the contract keys", () => {
  const b = JSON.parse(trip.buildBody(Object.assign({}, base, { placeId: "EXAMPLE_ID_PLACE_1", name: "Example Cafe", stop: null })));
  assert.deepEqual(Object.keys(b), ["race", "distance", "mode", "from", "stopPlaceId", "token"]);
  assert.equal(b.stopPlaceId, "EXAMPLE_ID_PLACE_1");
  assert.ok(!/Example Cafe|latitude|lat\b|lng\b/.test(JSON.stringify(b)));
});

test("S2 and S8: a picked café and a typed stop are mutually exclusive, transit takes no stop, and a bad ID form is never sent", () => {
  const withBoth = Object.assign({}, base, { placeId: "EXAMPLE_ID_PLACE_1", stop: { lat: 48.5, lng: -123.4 } });
  assert.equal(trip.buildBody(withBoth), null);
  assert.equal(trip.buildBody(Object.assign({}, base, { mode: "transit", placeId: "EXAMPLE_ID_PLACE_1" })), null);
  for (const bad of ["short", "x".repeat(201), "has space ID", "<b>EXAMPLE_ID", "EXAMPLE/ID/PLACE", 12345678, {}, ["EXAMPLE_ID_1"]]) assert.equal(trip.buildBody(Object.assign({}, base, { placeId: bad })), null, JSON.stringify(bad));
  // control: with only one of the two, the same input is built
  assert.notEqual(trip.buildBody(Object.assign({}, base, { placeId: "EXAMPLE_ID_PLACE_1" })), null);
  assert.notEqual(trip.buildBody(Object.assign({}, base, { stop: { lat: 48.5, lng: -123.4 } })), null);
  for (const empty of [null, undefined, ""]) assert.equal("stopPlaceId" in JSON.parse(trip.buildBody(Object.assign({}, base, { placeId: empty }))), false);
});
