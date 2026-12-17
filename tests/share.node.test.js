// PR5 share module tests, written test-first. Run from the repo root: node --test tests/share.node.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const S = require(path.join(__dirname, "..", "prototype", "share.js"));
const ORIGIN = "https://example.test";
const RACES = [{ id: "harriers-pioneer-8k-2027" }, { id: "other-race-2027" }];
const BASE = "harriers-pioneer-8k-2027";

test("share module exports the four functions", () => {
  for (const f of ["buildShareUrl", "parseShareLink", "mapsDirectionsUrl", "shareText"]) assert.equal(typeof S[f], "function", f);
});

test("buildShareUrl: exact shape without cafe", () => {
  assert.equal(S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive" }), `${ORIGIN}/#plan=v1&race=${BASE}&mode=drive`);
});
test("buildShareUrl: exact shape with cafe", () => {
  assert.equal(S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "transit", cafeId: "marigold-cafe" }), `${ORIGIN}/#plan=v1&race=${BASE}&mode=transit&cafe=marigold-cafe`);
});
for (const mode of ["drive", "transit", "bike", "walk"]) {
  test(`buildShareUrl: accepts mode ${mode}`, () => {
    assert.match(S.buildShareUrl(ORIGIN, { raceId: BASE, mode }), new RegExp(`&mode=${mode}$`));
  });
}
test("buildShareUrl: accepts localhost and 127.0.0.1 http origins", () => {
  assert.ok(S.buildShareUrl("http://localhost:8080", { raceId: BASE, mode: "drive" }).startsWith("http://localhost:8080/#plan=v1"));
  assert.ok(S.buildShareUrl("http://127.0.0.1:8080", { raceId: BASE, mode: "drive" }).startsWith("http://127.0.0.1:8080/#plan=v1"));
});
test("buildShareUrl: the plan lives in the hash only (no query string, nothing reaches a server)", () => {
  const u = S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "bike", cafeId: "a-b" });
  assert.ok(!u.includes("?"));
  assert.equal(new URL(u).search, "");
  assert.ok(new URL(u).hash.startsWith("#plan=v1"));
});
test("buildShareUrl: extra plan fields never appear", () => {
  const plan = {
    raceId: BASE, mode: "drive", origin: "SENTINEL-ADDRESS", startAddress: "SENTINEL-ADDRESS", address: "SENTINEL-ADDRESS",
    tripMinutes: 47, leaveAt: "9:41 AM", leaveMin: 581, polyline: "abcPOLYxyz",
    customStops: ["My friend's house"], lat: 48.4284, lng: -123.3656,
  };
  const u = S.buildShareUrl(ORIGIN, plan);
  const dec = decodeURIComponent(u);
  for (const bad of ["SENTINEL", "123", "47", "9:41", "9%3A41", "581", "POLY", "friend", "48.42", "123.36", "lat", "lng", "stops", "leave", "minutes", "origin", "address", "polyline"]) {
    if (bad === "123" || bad === "47") continue; // numeric substrings can occur in ids; checked via param names below
    assert.ok(!u.includes(bad) && !dec.includes(bad), `leaked ${bad}`);
  }
  const keys = [...new URLSearchParams(new URL(u).hash.slice(1)).keys()];
  assert.deepEqual(keys, ["plan", "race", "mode"]);
});
test("buildShareUrl: extra fields do not change the output", () => {
  const a = S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive" });
  const b = S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", tripMinutes: 47, startAddress: "SENTINEL-ADDRESS", lat: 1, lng: 2 });
  assert.equal(a, b);
});
test("buildShareUrl: cafe emitted only when given", () => {
  assert.ok(!S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive" }).includes("cafe"));
  assert.ok(!S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", cafeId: undefined }).includes("cafe"));
  assert.ok(!S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", cafeId: null }).includes("cafe"));
});
for (const bad of ["", "Bad Id", "UPPER", "-lead", "a/b", "a&b=c", "a#b", "<script>", "x".repeat(81), "../x", "a%20b", null, undefined, 5, {}]) {
  test(`buildShareUrl: throws on raceId ${JSON.stringify(bad)}`, () => {
    assert.throws(() => S.buildShareUrl(ORIGIN, { raceId: bad, mode: "drive" }));
  });
}
test("buildShareUrl: raceId of 80 chars is allowed, 81 is not", () => {
  assert.doesNotThrow(() => S.buildShareUrl(ORIGIN, { raceId: "a".repeat(80), mode: "drive" }));
});
for (const bad of ["", "car", "DRIVE", "drive ", "ferry", null, undefined, 1]) {
  test(`buildShareUrl: throws on mode ${JSON.stringify(bad)}`, () => {
    assert.throws(() => S.buildShareUrl(ORIGIN, { raceId: BASE, mode: bad }));
  });
}
for (const bad of ["Bad Cafe", "-x", "a&b", "<b>", "y".repeat(81), 7, {}]) {
  test(`buildShareUrl: throws on cafeId ${JSON.stringify(bad)}`, () => {
    assert.throws(() => S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", cafeId: bad }));
  });
}
for (const bad of ["", "http://example.test", "ftp://example.test", "javascript:alert(1)", "//example.test", "example.test", "http://localhost.evil.test", "http://127.0.0.1.evil.test", null, undefined, 3]) {
  test(`buildShareUrl: throws on origin ${JSON.stringify(bad)}`, () => {
    assert.throws(() => S.buildShareUrl(bad, { raceId: BASE, mode: "drive" }));
  });
}
test("buildShareUrl: throws on missing plan", () => {
  assert.throws(() => S.buildShareUrl(ORIGIN));
  assert.throws(() => S.buildShareUrl(ORIGIN, null));
});

// parseShareLink
test("parseShareLink: full URL ok", () => {
  assert.deepEqual(S.parseShareLink(`${ORIGIN}/#plan=v1&race=${BASE}&mode=drive`, RACES), { ok: true, plan: { raceId: BASE, mode: "drive", distanceKey: null, cafeId: null } });
});
test("parseShareLink: hash with and without #", () => {
  const want = { ok: true, plan: { raceId: BASE, mode: "walk", distanceKey: null, cafeId: "marigold-cafe" } };
  assert.deepEqual(S.parseShareLink(`#plan=v1&race=${BASE}&mode=walk&cafe=marigold-cafe`, RACES), want);
  assert.deepEqual(S.parseShareLink(`plan=v1&race=${BASE}&mode=walk&cafe=marigold-cafe`, RACES), want);
});
test("parseShareLink: round trip through buildShareUrl", () => {
  for (const mode of ["drive", "transit", "bike", "walk"]) {
    const r = S.parseShareLink(S.buildShareUrl(ORIGIN, { raceId: BASE, mode, cafeId: "c-1" }), RACES);
    assert.deepEqual(r, { ok: true, plan: { raceId: BASE, mode, distanceKey: null, cafeId: "c-1" } });
  }
});
test("parseShareLink: plan has exactly the keys raceId, mode, cafeId", () => {
  const r = S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive`, RACES);
  assert.deepEqual(Object.keys(r.plan).sort(), ["cafeId", "distanceKey", "mode", "raceId"]);
});
test("parseShareLink: unknown params are dropped everywhere", () => {
  const r = S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive&from=SENTINEL-ADDRESS&leave=9:41&minutes=47&lat=48.4&stops=friend`, RACES);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.plan).sort(), ["cafeId", "distanceKey", "mode", "raceId"]);
  const s = JSON.stringify(r);
  for (const bad of ["SENTINEL", "9:41", "47", "48.4", "friend", "from", "leave", "minutes", "stops"]) assert.ok(!s.includes(bad), bad);
});
test("parseShareLink: removed race", () => {
  assert.deepEqual(S.parseShareLink(`#plan=v1&race=gone-race-2027&mode=drive`, RACES), { ok: false, reason: "removed" });
});
test("parseShareLink: removed race still carries no extra data", () => {
  const r = S.parseShareLink(`#plan=v1&race=gone-race-2027&mode=drive&from=SENTINEL-ADDRESS`, RACES);
  assert.ok(!JSON.stringify(r).includes("SENTINEL"));
});
const INVALID = {
  "unknown version": `#plan=v2&race=${BASE}&mode=drive`,
  "missing version": `#race=${BASE}&mode=drive`,
  "missing race": `#plan=v1&mode=drive`,
  "missing mode": `#plan=v1&race=${BASE}`,
  "bad mode": `#plan=v1&race=${BASE}&mode=car`,
  "uppercase mode": `#plan=v1&race=${BASE}&mode=DRIVE`,
  "bad id chars": `#plan=v1&race=Bad%20Id&mode=drive`,
  "bad id slash": `#plan=v1&race=a/b&mode=drive`,
  "bad cafe chars": `#plan=v1&race=${BASE}&mode=drive&cafe=%3Cb%3E`,
  "multiple plan=": `#plan=v1&plan=v1&race=${BASE}&mode=drive`,
  "multiple race=": `#plan=v1&race=${BASE}&race=other-race-2027&mode=drive`,
  "multiple mode=": `#plan=v1&race=${BASE}&mode=drive&mode=walk`,
  "empty string": "",
  "just hash": "#",
  "too long": `#plan=v1&race=${BASE}&mode=drive&x=${"a".repeat(2000)}`,
  "script": "#plan=v1&race=<script>alert(1)</script>&mode=drive",
  "nul": "#plan=v1&race=%00&mode=drive",
};
for (const [name, link] of Object.entries(INVALID)) {
  test(`parseShareLink: invalid (${name})`, () => {
    assert.deepEqual(S.parseShareLink(link, RACES), { ok: false, reason: "invalid" });
  });
}
test("parseShareLink: link of exactly 2000 chars is not rejected for length", () => {
  const head = `#plan=v1&race=${BASE}&mode=drive&x=`;
  const r = S.parseShareLink(head + "a".repeat(2000 - head.length), RACES);
  assert.equal(r.ok, true);
});
test("parseShareLink: never throws on hostile input", () => {
  const hostile = [null, undefined, 5, true, {}, [], ["#plan=v1"], { toString() { throw new Error("x"); } }, "<script>", "%00", "%", "%E0%A4%A", "x".repeat(100000),
    "__proto__", "#__proto__=x&constructor=y&plan=v1", "#plan=v1&__proto__=x&race=" + BASE + "&mode=drive", "constructor", "#plan=v1&race=constructor&mode=drive", "#plan=v1&race=__proto__&mode=drive"];
  for (const h of hostile) {
    let r;
    assert.doesNotThrow(() => { r = S.parseShareLink(h, RACES); });
    assert.equal(typeof r.ok, "boolean");
    if (!r.ok) assert.ok(["removed", "invalid"].includes(r.reason));
  }
});
test("parseShareLink: hostile races argument never throws", () => {
  for (const races of [null, undefined, {}, "x", [null], [{}], [{ id: 5 }]]) {
    assert.doesNotThrow(() => S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive`, races));
  }
});
test("parseShareLink: __proto__ param does not pollute", () => {
  S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive&__proto__=x`, RACES);
  assert.equal({}.x, undefined);
});

// mapsDirectionsUrl
test("mapsDirectionsUrl: basic destination, no origin", () => {
  const u = S.mapsDirectionsUrl({ destination: "Saanich Fairground, Central Saanich, BC" });
  assert.ok(u.startsWith("https://www.google.com/maps/dir/?api=1&destination="));
  assert.ok(u.endsWith("&travelmode=driving"));
  assert.equal(new URL(u).searchParams.get("destination"), "Saanich Fairground, Central Saanich, BC");
  assert.ok(!/origin/.test(u));
  assert.ok(!u.includes(" ") && !u.includes(",") );
});
test("mapsDirectionsUrl: with cafe adds waypoints", () => {
  const u = new URL(S.mapsDirectionsUrl({ destination: "Saanich Fairground, Central Saanich, BC", cafe: "Marigold Cafe, Exampleton, BC" }));
  assert.equal(u.origin + u.pathname, "https://www.google.com/maps/dir/");
  assert.equal(u.searchParams.get("api"), "1");
  assert.equal(u.searchParams.get("destination"), "Saanich Fairground, Central Saanich, BC");
  assert.equal(u.searchParams.get("waypoints"), "Marigold Cafe, Exampleton, BC");
  assert.equal(u.searchParams.get("travelmode"), "driving");
  assert.equal(u.searchParams.has("origin"), false);
});
test("mapsDirectionsUrl: hostile destination stays inside destination", () => {
  const u = new URL(S.mapsDirectionsUrl({ destination: "x&origin=x#" }));
  assert.equal(u.searchParams.get("destination"), "x&origin=x#");
  assert.equal(u.searchParams.has("origin"), false);
  assert.equal(u.hash, "");
});
test("mapsDirectionsUrl: hostile cafe stays inside waypoints", () => {
  const u = new URL(S.mapsDirectionsUrl({ destination: "A", cafe: "c&origin=evil#frag" }));
  assert.equal(u.searchParams.get("waypoints"), "c&origin=evil#frag");
  assert.equal(u.searchParams.has("origin"), false);
});
test("mapsDirectionsUrl: no waypoints param without cafe", () => {
  assert.ok(!S.mapsDirectionsUrl({ destination: "A" }).includes("waypoints"));
});
for (const bad of [undefined, null, "", "   ", 5, {}, []]) {
  test(`mapsDirectionsUrl: throws on destination ${JSON.stringify(bad)}`, () => {
    assert.throws(() => S.mapsDirectionsUrl({ destination: bad }));
  });
}
test("mapsDirectionsUrl: throws with no argument", () => {
  assert.throws(() => S.mapsDirectionsUrl());
});

// shareText
const RACE = { id: BASE, name: "Harriers Pioneer 8K", date: "2027-01-10", location: "Saanich Fairground", city: "Central Saanich" };
test("shareText: title and text", () => {
  const r = S.shareText(RACE, { raceId: BASE, mode: "drive" });
  assert.equal(r.title, "Harriers Pioneer 8K");
  assert.ok(r.text.includes("Harriers Pioneer 8K"));
  assert.ok(r.text.includes("Sun, Jan 10, 2027"));
});
test("shareText: no URL and no times", () => {
  const r = S.shareText(RACE, { raceId: BASE, mode: "drive", tripMinutes: 47, leaveAt: "9:41 AM" });
  assert.ok(!/https?:|#plan/.test(r.text));
  assert.ok(!/\d:\d\d/.test(JSON.stringify(r)));
  assert.ok(!r.text.includes("47"));
});
test("shareText: exact text (race name and date only)", () => {
  assert.equal(S.shareText(RACE, { raceId: BASE, mode: "drive" }).text, "Harriers Pioneer 8K, Sun, Jan 10, 2027");
});

// distance key (owner answer: the link carries which distance, so the friend sees the right start time)
test("buildShareUrl: distance key goes after mode and before cafe", () => {
  assert.equal(S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", distanceKey: "10K", cafeId: "c-1" }), `${ORIGIN}/#plan=v1&race=${BASE}&mode=drive&d=10K&cafe=c-1`);
});
test("buildShareUrl: throws on a bad distance key", () => {
  for (const bad of ["", "a b", "<b>", "x".repeat(21), 5, {}]) assert.throws(() => S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", distanceKey: bad }), String(bad));
});
test("parseShareLink: reads the distance key and round trips", () => {
  const u = S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "bike", distanceKey: "HM" });
  assert.deepEqual(S.parseShareLink(u, RACES), { ok: true, plan: { raceId: BASE, mode: "bike", distanceKey: "HM", cafeId: null } });
});
test("parseShareLink: bad or repeated distance key is invalid", () => {
  for (const q of ["d=%3Cb%3E", "d=a&d=b", "d="]) assert.deepEqual(S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive&${q}`, RACES), { ok: false, reason: "invalid" }, q);
});
test("parseShareLink: a malformed value in an unknown param does not make the link invalid", () => {
  assert.equal(S.parseShareLink(`#plan=v1&race=${BASE}&mode=drive&x=%E0%A4%A`, RACES).ok, true);
});
test("mapsDirectionsUrl: travel mode follows the plan, and the stop separator never gets through", () => {
  for (const [m, t] of [["drive", "driving"], ["bike", "bicycling"], ["walk", "walking"], ["transit", "transit"], [undefined, "driving"]]) {
    assert.equal(new URL(S.mapsDirectionsUrl({ destination: "A", mode: m })).searchParams.get("travelmode"), t);
  }
  const u = new URL(S.mapsDirectionsUrl({ destination: "A|B", cafe: "Cafe|Other\nPlace" }));
  assert.equal(u.searchParams.get("destination"), "A B");
  assert.equal(u.searchParams.get("waypoints"), "Cafe Other Place");
  assert.equal(new URL(S.mapsDirectionsUrl({ destination: "A", cafe: "C", mode: "transit" })).searchParams.has("waypoints"), false);
});
test("shareText: no race does not throw", () => {
  assert.doesNotThrow(() => S.shareText(null, {}));
});

// ---------- L1-L5, L8: the Google Maps trip link (a picked café as its place ID only) ----------
const AREA = "Saanich Fairground, Central Saanich, BC";
const PID = "EXAMPLE_ID_1";
const trip = (over) => Object.assign({ destination: AREA, area: AREA, placeId: PID, mode: "drive" }, over || {});
const paramsOf = (u) => [...new URL(u).searchParams.entries()];

test("L1/L2: the link's only Places value is waypoint_place_ids=<ID>; waypoints is our own start-area text; destination, mode and api are ours", () => {
  const u = new URL(S.mapsTripShareUrl(trip()));
  assert.equal(u.origin + u.pathname, "https://www.google.com/maps/dir/");
  assert.deepEqual(paramsOf(u.href), [["api", "1"], ["destination", AREA], ["travelmode", "driving"], ["waypoints", AREA], ["waypoint_place_ids", PID]]);
});

test("L1: a café named Example Open Cafe at an Example address with hours: none of it can get into the link, only the ID", () => {
  const place = { id: PID, name: "Example Open Cafe", address: "Unit 1 Example Plaza", hours: ["Sunday: 6:30 AM – 5:00 PM"], lat: 48.5, lng: -123.4 };
  // The builder takes the ID and nothing else: extra fields on the options are ignored, never copied.
  const u = S.mapsTripShareUrl(Object.assign(trip(), { name: place.name, address: place.address, hours: place.hours, lat: place.lat, lng: place.lng, placeName: place.name }));
  assert.ok(u.includes(PID));
  assert.ok(!/Example|Plaza|Sunday|6%3A30|48\.5|-123\.4/.test(u), u);
});

test("L1 control: the no-Places-text check fails, by name, on a link that carries the café's name", () => {
  const leaky = "https://www.google.com/maps/dir/?api=1&destination=A&waypoints=" + encodeURIComponent("Example Open Cafe") + "&waypoint_place_ids=" + PID;
  assert.ok(/Example/.test(leaky), "control did not catch the café name");
  assert.ok(!/Example/.test(S.mapsTripShareUrl(trip())));
});

test("L3: the shared link has no origin, whatever is passed: not origin=, not saddr=, nothing of a starting point like 'Zzyzx Rd'", () => {
  const u = S.mapsTripShareUrl(Object.assign(trip(), { origin: "Zzyzx Rd", from: "Zzyzx Rd", saddr: "Zzyzx Rd", start: "Zzyzx Rd" }));
  assert.ok(!/origin=|saddr=|Zzyzx/i.test(u), u);
  assert.equal(new URL(u).searchParams.has("origin"), false);
});

test("L3 control: the runner's own link CAN carry origin, so the no-origin check above really tests something", () => {
  const u = S.mapsTripRunnerUrl(Object.assign(trip(), { origin: "Zzyzx Rd" }));
  assert.equal(new URL(u).searchParams.get("origin"), "Zzyzx Rd");
  assert.ok(/origin=/.test(u));
  assert.ok(!/origin=/.test(S.mapsTripShareUrl(Object.assign(trip(), { origin: "Zzyzx Rd" }))));
});

test("L3: the runner's link with no starting point has no origin either; a hostile origin stays inside its own value", () => {
  assert.equal(new URL(S.mapsTripRunnerUrl(trip())).searchParams.has("origin"), false);
  const u = new URL(S.mapsTripRunnerUrl(trip({ origin: "x&waypoint_place_ids=EVIL_ID_0000&destination=Elsewhere#frag|y" })));
  assert.equal(u.searchParams.getAll("waypoint_place_ids").join(), PID);
  assert.equal(u.searchParams.getAll("destination").length, 1);
  assert.equal(u.hash, "");
  assert.ok(!u.searchParams.get("origin").includes("|"));
});

test("L5: transit keeps no café: no waypoints and no ID in the link; it is still a trip to the race", () => {
  const u = new URL(S.mapsTripShareUrl(trip({ mode: "transit" })));
  assert.equal(u.searchParams.has("waypoints"), false);
  assert.equal(u.searchParams.has("waypoint_place_ids"), false);
  assert.equal(u.searchParams.get("travelmode"), "transit");
  assert.equal(u.searchParams.get("destination"), AREA);
});

test("L2: travel mode follows the plan; a link is never longer than 2,048 characters (an oversize one is refused, not cut)", () => {
  for (const [m, t] of [["drive", "driving"], ["bike", "bicycling"], ["walk", "walking"]]) assert.equal(new URL(S.mapsTripShareUrl(trip({ mode: m }))).searchParams.get("travelmode"), t);
  assert.ok(S.mapsTripShareUrl(trip()).length <= 2048);
  assert.equal(S.mapsTripShareUrl(trip({ destination: "A".repeat(2100), area: "A" })), null);
  assert.equal(S.mapsTripRunnerUrl(trip({ origin: "O".repeat(201) })), null, "an origin over 200 characters is refused");
});

test("L1: a bad place ID is never put in the link (the link then has no café, as for transit); the pipe separator never gets through", () => {
  for (const bad of [undefined, null, "", "short", "has space ID", "A|B_xxxxxx", "<b>EXAMPLE_ID", "x".repeat(201), 12345678, ["EXAMPLE_ID_1"]]) {
    const u = new URL(S.mapsTripShareUrl(trip({ placeId: bad })));
    assert.equal(u.searchParams.has("waypoint_place_ids"), false, JSON.stringify(bad));
    assert.equal(u.searchParams.has("waypoints"), false, JSON.stringify(bad));
  }
  assert.equal(S.isPlaceId(PID), true);
  assert.equal(S.isPlaceId("A|B_xxxxxx"), false);
  assert.ok(!new URL(S.mapsTripShareUrl(trip({ destination: "A|B", area: "C|D" }))).searchParams.get("waypoints").includes("|"));
});

test("L1/L2: destination and area are required (the link never guesses a place)", () => {
  assert.throws(() => S.mapsTripShareUrl(trip({ destination: "" })));
  assert.throws(() => S.mapsTripShareUrl(trip({ area: "" })));
  assert.throws(() => S.mapsTripShareUrl());
});

test("L7: our own share link is unchanged by a picked café: it never holds a café or a place ID", () => {
  const u = S.buildShareUrl(ORIGIN, { raceId: BASE, mode: "drive", distanceKey: "8K", cafeId: null });
  assert.equal(u, `${ORIGIN}/#plan=v1&race=${BASE}&mode=drive&d=8K`);
  assert.ok(!/cafe|place|waypoint/i.test(u));
});

test("the place-ID form in the share module is the same pattern as the request file's", () => {
  const req = /export const PLACE_ID = (\/[^\n]+\/);/.exec(require("node:fs").readFileSync(path.join(__dirname, "..", "functions", "_lib", "cafes-request.js"), "utf8"));
  assert.equal(String(S.PLACE_ID), req[1]);
});

test("L6 (static): the link builders make no request, read no storage and touch no page", () => {
  const src = require("node:fs").readFileSync(path.join(__dirname, "..", "prototype", "share.js"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  const banned = new RegExp(["\\bfe" + "tch\\b", "XML" + "HttpRequest", "send" + "Beacon", "Web" + "Socket", "localStorage", "sessionStorage", "indexedDB", "document\\.", "location\\.", "history\\."].join("|"));
  assert.ok(!banned.test(src));
  assert.ok(banned.test("x = fe" + "tch(u)") && banned.test("localStorage.setItem(a, b)"), "control: the check must catch a planted request and a planted storage write");
});
