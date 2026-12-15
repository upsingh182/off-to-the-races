// The browser client for the café endpoint (prototype/lib/cafes.js). Synthetic fixtures only ("Example ..."). No network: node --test tests/cafes_client.node.test.js
"use strict";
const test = require("node:test");
// A link carrying credentials, made with the URL class (no literal).
const withCreds = (u) => { const x = new URL(u); x.username = "user"; x.password = "pw"; return x.href; };
globalThis.fetch = async (u) => { throw new Error("blocked: unstubbed fetch to " + String(u)); }; // C26
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const cafes = require(path.join(ROOT, "prototype", "lib", "cafes.js"));
const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split("/")), "utf8");
const MAPS = "https://maps.google.com/?cid=22222";
let idN = 0;
const place = (name, extra) => Object.assign({ id: "EXAMPLE_ID_" + ++idN, name, mapsUri: MAPS, state: "unknown" }, extra || {});
const fakeFetch = (status, json, seen) => async (url, opts) => { if (seen) seen.push({ url, opts }); return { status, json: async () => json }; };

test("C10: the body holds the race id and distance key, plus the token only on the second step; nothing else can be added", () => {
  assert.deepEqual(JSON.parse(cafes.buildBody({ race: "harriers-pioneer-8k-2027", distance: "8K" })), { race: "harriers-pioneer-8k-2027", distance: "8K" });
  assert.deepEqual(JSON.parse(cafes.buildBody({ race: "r", distance: "8K", token: "tok", address: "Unit 1 Example Plaza", lat: 48.5, lng: -123.4, from: { lat: 1 } })), { race: "r", distance: "8K", token: "tok" });
  for (const bad of [null, {}, { race: "r" }, { race: 5, distance: "8K" }, { race: "r", distance: "8K", token: "" }, { race: "r", distance: "8K", token: "t".repeat(2049) }]) assert.equal(cafes.buildBody(bad), null);
});

test("C1: one request per call, a POST to /api/cafes with credentials omitted; no request is made until the function is called", async () => {
  const seen = [];
  assert.equal(seen.length, 0);
  const out = await cafes.requestCafes({ race: "r", distance: "8K" }, fakeFetch(200, { status: "check" }, seen));
  assert.deepEqual(out, { kind: "check" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/cafes");
  assert.equal(seen[0].opts.method, "POST");
  assert.equal(seen[0].opts.credentials, "omit");
  assert.equal(seen[0].opts.cache, "no-store");
});

test("C5: every place is kept in the server's order, closed and unknown ones included; count equals the response", () => {
  const list = [place("Example A", { state: "closed" }), place("Example B"), place("Example C", { state: "open" }), place("Example D", { state: "closed" })];
  const out = cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: list });
  assert.equal(out.kind, "ok");
  assert.deepEqual(out.places.map((p) => p.name), list.map((p) => p.name));
  assert.deepEqual(out.places.map((p) => p.state), ["closed", "unknown", "open", "closed"]);
});

test("S1: the client keeps each place's ID; a place with a missing or malformed ID is refused as a whole", () => {
  const out = cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example A", { id: "EXAMPLE_ID_ONE" }), place("Example B", { id: "EXAMPLE-id_two" })] });
  assert.deepEqual(out.places.map((p) => p.id), ["EXAMPLE_ID_ONE", "EXAMPLE-id_two"]);
  const un = { kind: "handoff", reason: "unavailable" };
  for (const bad of [undefined, null, "", "short", "x".repeat(201), "has space ID", "<b>id_xxxx", 12345678]) {
    assert.deepEqual(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example A"), place("Example Bad", { id: bad })] }), un, "id " + JSON.stringify(bad));
  }
});

test("C5 control: the order check fails, by name, on a reversed or shortened list", () => {
  const list = [place("Example A"), place("Example B")];
  const out = cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: list }).places.map((p) => p.name);
  assert.notDeepEqual(out.slice().reverse(), list.map((p) => p.name));
  assert.notDeepEqual(out.slice(1), list.map((p) => p.name));
});

test("an empty answer is a real answer (no cafés found), not an error", () => {
  assert.deepEqual(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [] }), { kind: "ok", places: [] });
});

test("hand-offs: every reason passes; an unknown reason, a bad status, wrong attribution or a bad shape is 'unavailable'", () => {
  for (const r of ["paused", "daily", "limit", "verify", "unavailable", "region"]) assert.deepEqual(cafes.readAnswer(200, { status: "handoff", reason: r }), { kind: "handoff", reason: r });
  const un = { kind: "handoff", reason: "unavailable" };
  assert.deepEqual(cafes.readAnswer(200, { status: "handoff", reason: "weird" }), un);
  assert.deepEqual(cafes.readAnswer(500, { status: "ok", attribution: "Google Maps", places: [] }), un);
  assert.deepEqual(cafes.readAnswer(200, { status: "ok", attribution: "Other", places: [] }), un);
  assert.deepEqual(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: "x" }), un);
  assert.deepEqual(cafes.readAnswer(200, null), un);
  assert.deepEqual(cafes.readAnswer(200, {}), un);
});

test("hostile text and links are refused as a whole, never repaired: markup, controls, too long, a link off Google, javascript:, credentials", () => {
  const un = { kind: "handoff", reason: "unavailable" };
  const bads = [place("Example <b>x</b>"), place("Example\u0000"), place("x".repeat(121)), place("Example", { mapsUri: "https://evil.example.test/" }), place("Example", { mapsUri: "javascript:alert(1)" }),
    place("Example", { mapsUri: withCreds("https://maps.google.com/") }), place("Example", { mapsUri: "http://maps.google.com/" }), place("Example", { state: "maybe" }),
    place("Example", { address: "Unit <Example> Plaza" }), place("Example", { hours: ["<i>x</i>"], hoursKind: "regular" }), place("Example", { hours: ["Sunday: 7"], hoursKind: "other" }),
    place("Example", { attributions: [{ name: "Example <Guide>" }] })];
  for (const b of bads) assert.deepEqual(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example Fine"), b] }), un, JSON.stringify(b));
  assert.equal(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: Array.from({ length: 21 }, (_, i) => place("Example " + i)) }).kind, "handoff");
});

test("names pass through unchanged (&, quotes, accents, backslash), because the page shows them as text", () => {
  const name = "Café \"A & B\" O'Neil \\ Bakery";
  assert.equal(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place(name)] }).places[0].name, name);
});

test("C17: provider attributions are kept; a link only when it is a plain https link", () => {
  const out = cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example", { attributions: [{ name: "Example Listings", uri: "https://listings.example.test/a" }, { name: "Example Guide", uri: "javascript:1" }] })] });
  assert.deepEqual(out.places[0].attributions, [{ name: "Example Listings", uri: "https://listings.example.test/a" }, { name: "Example Guide" }]);
});

test("C4/C7 and R1: current-hours labels state it flat; regular-hours labels say 'Usually'; 'Hours unknown' when there are none", () => {
  assert.equal(cafes.hoursLabel("open", "7:00 AM", "current"), "Open at 7:00 AM start (Google Maps hours)");
  assert.equal(cafes.hoursLabel("closed", "7:00 AM", "current"), "Closed at 7:00 AM start (Google Maps hours)");
  assert.equal(cafes.hoursLabel("open", "7:00 AM", "regular"), "Usually open at 7:00 AM start (Google Maps hours)");
  assert.equal(cafes.hoursLabel("closed", "7:00 AM", "regular"), "Usually closed at 7:00 AM start (Google Maps hours)");
  assert.equal(cafes.hoursLabel("unknown", "7:00 AM", null), "Hours unknown");
  assert.equal(cafes.hoursLabel("unknown", "7:00 AM", "regular"), "Hours unknown");
});

test("R1: a missing hours kind is read as the weaker claim ('Usually'), never as the flat one", () => {
  assert.equal(cafes.hoursLabel("open", "7:00 AM"), "Usually open at 7:00 AM start (Google Maps hours)");
  assert.equal(cafes.hoursLabel("closed", "7:00 AM", undefined), "Usually closed at 7:00 AM start (Google Maps hours)");
});

test("R1 control: the 'Usually' check passes the regular label and fails, by name, on the flat wording", () => {
  const says = (label) => /^Usually (open|closed) at [0-9:]+ [AP]M start \(Google Maps hours\)$/.test(label);
  assert.equal(says(cafes.hoursLabel("open", "7:00 AM", "regular")), true);
  assert.equal(says("Open at 7:00 AM start (Google Maps hours)"), false, "R1 control: the flat wording must fail the check");
  assert.equal(says("Closed at 7:00 AM start (Google Maps hours)"), false, "R1 control: the flat wording must fail the check");
});

test("R1: the client keeps which hours a label came from, and refuses a kind that is neither word", () => {
  const ok = cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example A", { state: "open", hoursKind: "regular" }), place("Example B", { state: "closed", hoursKind: "current", hours: ["Sunday: 7"] })] });
  assert.deepEqual(ok.places.map((p) => p.hoursKind), ["regular", "current"]);
  assert.equal(cafes.readAnswer(200, { status: "ok", attribution: "Google Maps", places: [place("Example A", { state: "open", hoursKind: "weekly" })] }).kind, "handoff");
});

test("R2: the credit words are constants, and 'Google Maps' is one of them in the plan page's text credit", () => {
  assert.equal(cafes.COPY.creditLead, "Places from ");
  assert.equal(cafes.COPY.creditSep, " \u00b7 ");
  assert.equal(cafes.COPY.creditAnd, " and ");
  const plan = read("prototype/views/plan.js");
  assert.ok(/COPY\.creditSep, h\("span", \{ class: "gmt", translate: "no" \}, "Google Maps"\), COPY\.creditAnd/.test(plan), "text credit holds Google Maps, not translated");
});

test("the box is offered only where the start is a place and the distance has a start time", () => {
  const dist = { key: "8K", start_time: "11:30 AM" };
  assert.equal(cafes.canSearch({ start_coords: { precision: "place" } }, dist), true);
  assert.equal(cafes.canSearch({ start_coords: { precision: "city" } }, dist), false);
  assert.equal(cafes.canSearch({}, dist), false);
  assert.equal(cafes.canSearch({ start_coords: { precision: "place" } }, { key: "8K", start_time: null }), false);
  assert.equal(cafes.canSearch({ start_coords: { precision: "place" } }, { key: "8K", start_time: "Not announced" }), false);
});

test("the fallback is a Google Maps search link holding only the start area's name; the characters are encoded", () => {
  const u = new URL(cafes.fallbackUrl("Example Park & Ride, Sample City"));
  assert.equal(u.origin, "https://www.google.com");
  assert.equal(u.searchParams.get("api"), "1");
  assert.equal(u.searchParams.get("query"), "coffee and breakfast near Example Park & Ride, Sample City, BC");
  assert.equal([...u.searchParams.keys()].length, 2);
});

test("the box title is one constant and equals the server's; it never says best or recommended", () => {
  const server = /export const BOX_TITLE = "([^"]+)"/.exec(read("functions/_lib/cafes-request.js"))[1];
  assert.equal(cafes.BOX_TITLE, server);
  assert.ok(!/best|recommend/i.test(cafes.BOX_TITLE));
});

test("C13 (static): the café client never touches storage, history, location, cookies or the calendar file; it never writes HTML", () => {
  const src = read("prototype/lib/cafes.js").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/localStorage|sessionStorage|indexedDB|history\.|location\.|document\.cookie|innerHTML|outerHTML|insertAdjacentHTML|document\.write|caches\b/.test(src));
});

test("C6 (static): no distance, haversine or walking-time code on café data", () => {
  const src = read("prototype/lib/cafes.js").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/haversine|distance\(|walking|Math\.(sin|cos|atan2|asin)|toRadians|\.sort\(|\.filter\(|\.slice\(0|\.splice\(/i.test(src.replace(/p\.hours\.slice\(\)/g, "")), "sort/filter/truncate/distance on café data");
});

test("C5 control (static): the sort/filter check fails, by name, on a planted sort", () => {
  assert.ok(/\.sort\(|\.filter\(/.test("places.sort((a, b) => a.name < b.name)"));
});

test("C13 (static): the share model, ICS builder and plan view never carry a Google café: cafeId stays null and no café field reaches the calendar", () => {
  const plan = read("prototype/views/plan.js");
  assert.ok(/cafeId: null/.test(plan));
  const ids = [...plan.matchAll(/cafeId:\s*([^\s,}]+)/g)].map((m) => m[1]);
  assert.ok(ids.length >= 1 && ids.every((v) => v === "null"), "cafeId must stay null: " + ids.join(","));
  for (const f of ["prototype/share.js", "prototype/share-model.js", "prototype/ics.js", "prototype/share-ui.js"]) assert.ok(!/OTR\.cafes|cafes\.js|googleMapsUri|mapsUri/.test(read(f)), f);
});

// ---------- S3, S4, L1: where the picked café's name can and cannot go (static, with a planted control) ----------
const lineHas = (src, call, bad) => src.split("\n").filter((l) => l.includes(call)).some((l) => bad.test(l));
const NAME_USE = /pick\.name|pk\.name|\.pick\b[^;]*\.name/;
function pickNameLeaks(plan) {
  const out = [];
  // the name must not be an input to the trip request, the share dialog, the Google Maps link builders or the timeline builder
  for (const call of ["entryBlock(", "mapsTripRunnerUrl(", "requestTrip(", "planInput = ", "buildPlan("]) if (lineHas(plan, call, NAME_USE)) out.push(call);
  return out;
}
test("S3/S4 (static): the picked café's name is never an input to the trip request, the share dialog, the link builders or the plan builder", () => {
  const plan = read("prototype/views/plan.js");
  assert.deepEqual(pickNameLeaks(plan), []);
  // the planner's stop for a pick is anonymous: a title of ours, never the name
  assert.ok(/anon: true, name: "", title: COPY\.stopTitle/.test(plan));
  // only the café panel and the Google-credited timeline panel read the name
  const uses = plan.split("\n").map((l, i) => [i + 1, l]).filter(([, l]) => /pk\.name|pick\.name|p\.name/.test(l) && !/^\s*\/\//.test(l));
  assert.ok(uses.length <= 6, "the name is read in too many places: " + uses.map((u) => u[0]).join(","));
});

test("S3/S4 control: the leak check fails, by name, on a planted line that hands the name to the share dialog or the request", () => {
  assert.deepEqual(pickNameLeaks("x.entryBlock(race, plan, { name: st.pick.name })"), ["entryBlock("]);
  assert.deepEqual(pickNameLeaks("await tripApi.requestTrip({ address: a, stopName: R.pick.name })"), ["requestTrip("]);
  assert.deepEqual(pickNameLeaks("window.OTR.share.mapsTripRunnerUrl({ placeId: pk.id, label: pk.name })"), ["mapsTripRunnerUrl("]);
  assert.deepEqual(pickNameLeaks("const planInput = () => ({ stop: { name: st.pick.name } })"), ["planInput = "]);
});

test("S4 (static): the share files and the calendar builder take a place ID, never a café name; the pick is a page variable, never saved", () => {
  for (const f of ["prototype/share.js", "prototype/share-model.js", "prototype/ics.js", "prototype/share-ui.js"]) {
    const src = read(f).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    assert.ok(!/\bst\.pick|R\.pick|pick\.(id|name)|cafeName|placeName|\.displayName/.test(src), f);
  }
  const plan = read("prototype/views/plan.js").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.ok(!/localStorage|sessionStorage|indexedDB|history\.(push|replace)State|document\.cookie|location\.(hash|search) *=|console\./.test(plan.replace(/localStorage\.getItem\("otr:theme"\)/g, "")), "storage, URL or console use in the plan view");
});
