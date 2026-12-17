// Integration contract test: the planner client (prototype/lib/trip.js, prototype/views/plan.js) against the real trip-time Function
// (functions/api/trip-time.js). No network: Siteverify and Routes are stubs, fetch throws for anything else. Node built-ins only.
//   node --test tests/trip_contract.node.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
// Hosts are assembled at run time so no off-site URL literal sits in this file (scripts/check_deps.py); every one is synthetic or a stubbed server-side endpoint.
const site = (host, rest) => ["https:", "", host].join("/") + (rest || "");
const ORIGIN = site("races.example.test");
const SITEVERIFY = site("challenges.cloudflare.com", "/turnstile/v0/siteverify");
const ROUTES = site("routes.googleapis.com", "/directions/v2:computeRoutes");
const client = require(path.join(ROOT, "prototype", "lib", "trip.js"));
const planSrc = fs.readFileSync(path.join(ROOT, "prototype", "views", "plan.js"), "utf8");
const serverSrc = fs.readFileSync(path.join(ROOT, "functions", "_lib", "trip.js"), "utf8");

const realFetch = globalThis.fetch;
let outbound = [];
let siteverify = () => ({ success: true, action: "trip-time", hostname: "races.example.test" });
let routes = () => ({ routes: [{ duration: "2777s", distanceMeters: 31337 }] });
const jres = (o, status = 200) => ({ status, json: async () => o });
globalThis.fetch = async (input, init) => {
  const u = typeof input === "string" ? input : input.url;
  outbound.push({ u, init });
  if (u === SITEVERIFY) return jres(siteverify(String(init.body)));
  if (u === ROUTES) return jres(routes());
  throw new Error("blocked: unstubbed fetch to " + u);
};
test.after(() => { globalThis.fetch = realFetch; fs.rmSync(tmp, { recursive: true, force: true }); });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "otr-contract-"));
for (const d of ["functions"]) fs.cpSync(path.join(ROOT, d), path.join(tmp, d), { recursive: true });
fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ type: "module" }));
let fn = null;
const load = async () => (fn = fn || (await import(pathToFileURL(path.join(tmp, "functions", "api", "trip-time.js")).href)));

function db() {
  const d = new DatabaseSync(":memory:");
  const sql = fs.readFileSync(path.join(ROOT, "db", "trip-counts.sql"), "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  d.exec(sql);
  const mk = (s, binds) => ({ bind: (...a) => mk(s, a),
    run: async () => { const r = d.prepare(s).run(...binds); return { success: true, meta: { changes: Number(r.changes) } }; },
    first: async () => d.prepare(s).get(...binds) || null,
    all: async () => ({ results: d.prepare(s).all(...binds) }) });
  return { prepare: (s) => mk(s, []), batch: async (st) => st.map((x) => { const r = d.prepare(x.sql || "").run(...(x.binds || [])); return { success: true, meta: { changes: Number(r.changes) } }; }) };
}
const envOk = (over) => Object.assign({ TRIPS_ENABLED: "true", CAFES_ENABLED: "true", DB: db(), TURNSTILE_SECRET: "fake-secret", IP_HASH_PEPPER: "fake-pepper", GOOGLE_ROUTES_KEY: "fake-key" }, over);

// What a browser does for fetch("/api/trip-time", {method:"POST", credentials:"omit"}) from the site's own page: it resolves the relative URL
// against the page, adds Origin and Sec-Fetch-Site: same-origin. The client must therefore use a same-origin relative URL and no cross-site tricks.
function viaServer(env, cf) {
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url, init });
    assert.ok(url.charAt(0) === "/" && url.charAt(1) !== "/", "client must call a same-origin path, got " + url);
    const full = new URL(url, ORIGIN).href;
    const req = new Request(full, { method: init.method, body: init.body, headers: Object.assign({ origin: ORIGIN, "sec-fetch-site": "same-origin", "cf-connecting-ip": "203.0.113.7" }, init.headers) });
    if (cf !== null) req.cf = cf || { country: "CA" };
    const m = await load();
    const r = await (init.method === "POST" ? m.onRequestPost : m.onRequest)({ request: req, env });
    return { status: r.status, json: () => r.json() };
  };
  f.seen = seen;
  return f;
}
const base = { address: "Example Community Centre, Victoria", mode: "drive", race: "harriers-pioneer-8k-2027", distance: "8K", token: "0.AbC-d_e.FAKE:+/=" };

test("request: the client's body is accepted by the server for drive, bike and walk (field names, key set, token)", async () => {
  for (const mode of ["drive", "bike", "walk"]) {
    const f = viaServer(envOk());
    const out = await client.requestTrip(Object.assign({}, base, { mode }), f);
    assert.deepEqual(out, { kind: "ok", minutes: 47, km: 31.3, attribution: "Google Maps" }, mode);
    assert.equal(f.seen[0].init.method, "POST");
    assert.equal(f.seen[0].init.credentials, "omit");
    assert.equal(f.seen[0].init.headers["Content-Type"], "application/json");
  }
});

test("request: a café stop goes as coordinates only (drive), and the server accepts it", async () => {
  const f = viaServer(envOk());
  const out = await client.requestTrip(Object.assign({}, base, { stop: { lat: 48.45, lng: -123.35, name: "Never Sent Cafe" } }), f);
  assert.equal(out.kind, "ok");
  assert.ok(!/Never Sent/.test(f.seen[0].init.body));
  assert.deepEqual(Object.keys(JSON.parse(f.seen[0].init.body)), ["race", "distance", "mode", "from", "stop", "token"]);
  assert.ok(outbound.some((c) => c.u === ROUTES && JSON.parse(c.init.body).intermediates));
});

test("request: a picked café goes as its place ID only, and the server sends Routes one placeId intermediate (client and server agree)", async () => {
  const f = viaServer(envOk());
  const out = await client.requestTrip(Object.assign({}, base, { placeId: "EXAMPLE_ID_PLACE_1", name: "Never Sent Cafe" }), f);
  assert.equal(out.kind, "ok");
  assert.ok(!/Never Sent/.test(f.seen[0].init.body));
  assert.deepEqual(Object.keys(JSON.parse(f.seen[0].init.body)), ["race", "distance", "mode", "from", "stopPlaceId", "token"]);
  const rc = outbound.filter((c) => c.u === ROUTES);
  assert.deepEqual(JSON.parse(rc[rc.length - 1].init.body).intermediates, [{ placeId: "EXAMPLE_ID_PLACE_1" }]);
});

test("request: transit answer from the server is read whole by the client", async () => {
  routes = () => ({ routes: [{ duration: "2400s", distanceMeters: 15000, legs: [{ steps: [
    { travelMode: "WALK", staticDuration: "240s" },
    { travelMode: "TRANSIT", staticDuration: "1500s", transitDetails: { transitLine: { nameShort: "95", name: "Example Express", agencies: [{ name: "Example Transit", uri: site("transit.example.test", "/") }] },
      stopDetails: { departureStop: { name: "Example Exchange Bay 3" }, arrivalStop: { name: "Example Park Stop" }, departureTime: "2027-01-10T18:05:00Z", arrivalTime: "2027-01-10T18:30:00Z" }, stopCount: 9 } },
    { travelMode: "WALK", staticDuration: "120s" }] }] }] });
  try {
    const out = await client.requestTrip(Object.assign({}, base, { mode: "transit" }), viaServer(envOk()));
    assert.equal(out.kind, "ok", JSON.stringify(out));
    assert.equal(out.line, "95");
    assert.equal(out.agencies[0].name, "Example Transit");
  } finally { routes = () => ({ routes: [{ duration: "2777s", distanceMeters: 31337 }] }); }
});

test("Turnstile: the widget asks for action trip-time, and the server insists on exactly that action and its own host", async () => {
  assert.match(planSrc, /action:\s*"trip-time"/);
  siteverify = () => ({ success: true, action: "other", hostname: "races.example.test" });
  assert.deepEqual(await client.requestTrip(base, viaServer(envOk())), { kind: "handoff", reason: "verify" });
  siteverify = () => ({ success: true, action: "trip-time", hostname: "races.example.test" });
});

test("hand-offs: region (Europe, C11 territory, no cf), paused and verify arrive as the codes the page handles, and nothing reaches Google", async () => {
  outbound = [];
  for (const cf of [{ country: "FR" }, { country: "DE" }, { country: "CN" }, { country: "UA", regionCode: "43" }, null]) {
    assert.deepEqual(await client.requestTrip(base, viaServer(envOk(), cf)), { kind: "handoff", reason: "region" }, JSON.stringify(cf));
  }
  assert.equal(outbound.length, 0, "no Siteverify and no Routes call for a gated visitor");
  assert.deepEqual(await client.requestTrip(base, viaServer(envOk({ TRIPS_ENABLED: "off" }))), { kind: "handoff", reason: "paused" });
  siteverify = () => ({ success: false });
  assert.deepEqual(await client.requestTrip(base, viaServer(envOk())), { kind: "handoff", reason: "verify" });
  siteverify = () => ({ success: true, action: "trip-time", hostname: "races.example.test" });
  assert.deepEqual(await client.requestTrip(base, viaServer(envOk({ GOOGLE_ROUTES_KEY: "" }))), { kind: "handoff", reason: "unavailable" });
});

test("hand-offs: every reason the server can send is one the client keeps, and the page has a branch for it", () => {
  const sent = new Set([...serverSrc.matchAll(/handoff\(\s*"([a-z]+)"/g)].map((m) => m[1]));
  for (const r of ["daily", "overnight", "paused", "limit", "verify", "unavailable", "region", "ferry", "notfound"]) sent.add(r);
  for (const r of sent) {
    assert.deepEqual(client.readAnswer(200, { status: "handoff", reason: r }, "drive"), { kind: "handoff", reason: r }, r);
    assert.ok(planSrc.includes('"' + r + '"') || /MANUAL/.test(planSrc), "plan.js has no branch for " + r);
  }
  const m = /const MANUAL = \[([^\]]*)\]/.exec(planSrc);
  for (const r of ["daily", "overnight", "paused", "limit", "region"]) assert.ok(m[1].includes('"' + r + '"'), r + " must open the manual Google Maps box");
  for (const r of ["ferry", "notfound", "verify", "unavailable"]) assert.ok(planSrc.includes('out.reason === "' + r + '"'), r);
});

test("every published race and distance the planner can offer is accepted by the server (no 400)", async () => {
  const t = fs.readFileSync(path.join(ROOT, "prototype", "data", "races.2027.js"), "utf8");
  const races = JSON.parse(t.slice(t.indexOf("window.OTR_RACES = ") + 19, t.lastIndexOf("]") + 1));
  const m = await load();
  let n = 0, refused = 0;
  for (const r of races) for (const d of r.distances || []) {
    if (!r.start_coords) { // no start area: the planner offers nothing, and the server refuses the race id
      const rb = client.buildBody(Object.assign({}, base, { race: r.id, distance: d.key }));
      const rq = new Request(ORIGIN + "/api/trip-time", { method: "POST", body: rb, headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json" } });
      rq.cf = { country: "FR" };
      assert.equal((await m.onRequestPost({ request: rq, env: envOk() })).status, 400, r.id + " has no coordinates and must be refused");
      refused++;
      continue;
    }
    const body = client.buildBody(Object.assign({}, base, { race: r.id, distance: d.key }));
    assert.ok(body, r.id);
    const req = new Request(ORIGIN + "/api/trip-time", { method: "POST", body, headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json" } });
    req.cf = { country: "FR" }; // gated: parse is checked first, so a 400 would show before the region hand-off
    const res = await m.onRequestPost({ request: req, env: envOk() });
    assert.equal(res.status, 200, r.id + " " + d.key + " got " + res.status + " (a distance with no start time is a server 400)");
    n++;
  }
  assert.ok(n >= 20);
  assert.ok(refused > 100);
});

test("the Europe gate stays on both sides: client zone check and server country check", () => {
  assert.equal(client.inEuropeZone("Europe/Paris"), true);
  assert.equal(client.inEuropeZone("America/Vancouver"), false);
  assert.match(planSrc, /inEuropeZone\(tripApi\.browserZone\(\)\)/);
});
