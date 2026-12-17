// PR3 abuse-case tests for POST /api/trip-time and the cleanup Worker, written by Security & Privacy BEFORE the code
// (the author has not read functions/api/trip-time.js, functions/_lib/trip.js, functions/_lib/race-places.js or
// workers/). Contract: docs/trip-time-contract.md. Node 24 built-ins only; no install, no network, no Cloudflare.
// Run from the repo root:
//   node --test tests/trip_time.node.test.js
//
// Harness: functions/ and workers/ are copied into a temp folder (same layout as the repo) next to a temp
// package.json {"type":"module"}, then imported. Requests go through a Pages-like dispatcher (onRequestPost for POST,
// otherwise onRequest). env.DB is a fake D1 binding backed by node:sqlite running the CREATE TABLE from
// db/trip-counts.sql, so the cap arithmetic really runs; every statement and its bound values are recorded. Each D1
// call yields to the event loop first, so a read-then-write cap would race in the burst tests (a self-test proves it).
// globalThis.fetch is stubbed (records every call; only Siteverify and Routes answer). Date.now() and new Date() are
// pinned to chosen instants. console.* and the Cache API are captured for the whole run and checked by the last tests.
// Hand-off reasons: paused (switch off), daily (140/day), overnight (25 in 01:00-04:59 Pacific), limit (visitor 10/day),
// verify, unavailable.
// All data is synthetic: documentation IP ranges, a place name with no house number, fake keys.
"use strict";
const test = require("node:test");
// Gap 8 (Legal LEG-2026-12-11-7): from the first line of this file, any outbound fetch that a test has not stubbed itself throws, so no test
// can reach the network by accident. Tests that need a fetch install their own stub over this one (and restore this one afterwards).
globalThis.fetch = async (input) => {
  const u = typeof input === "string" ? input : input && input.url ? input.url : String(input);
  throw new Error("blocked: unstubbed fetch to " + u);
};
const FILE_TOP_FETCH = globalThis.fetch;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "https://races.example.test"; // synthetic host (.test is reserved)
const HOST = "races.example.test";
const ENDPOINT = ORIGIN + "/api/trip-time";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
const FIELD_MASK = "routes.duration,routes.distanceMeters";
const DRIVE_MASK = FIELD_MASK + ",routes.legs.steps.navigationInstruction.maneuver"; // drive also reads the ferry maneuver
const KEY = "test-routes-key-FAKE";
const SECRET = "test-turnstile-secret-FAKE";
const PEPPER = "test-pepper-FAKE";
const MAX_BODY = 4096;
const RACE = "harriers-pioneer-8k-2027";
const DIST = "8K";
const PLACE = "Saanich Fairground, Central Saanich, BC";
const ADDR = "Example Community Centre, Victoria";
const FROM_PT = { lat: 48.43, lng: -123.37 };
const STOP_PT = { lat: 48.45, lng: -123.35 };
const S4 = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
};
const ALLOWED_HEADER_READS = new Set(["origin", "sec-fetch-site", "content-type", "content-length", "cf-connecting-ip", "*cf*"]); // "*cf*" = request.cf, read only for the Europe gate (LEG-4 section 2)

// ---------- pinned clock ----------
const RealDate = Date;
let NOW = RealDate.parse("2026-12-10T18:00:00Z"); // 11:00 Pacific (UTC-7 all year)
class FakeDate extends RealDate {
  constructor(...a) {
    if (a.length === 0) super(NOW);
    else super(...a);
  }
  static now() {
    return NOW;
  }
}
globalThis.Date = FakeDate;
const at = (iso) => {
  NOW = RealDate.parse(iso);
};
const PAC = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// BC has kept UTC-7 all year since Mar 8, 2026 (no fall back on Nov 1, 2026): the oracle uses the fixed offset from
// that instant, not the machine's tz data (older data still gives UTC-8 in winter).
const PERMANENT = RealDate.UTC(2026, 2, 8, 10, 0);
function pacParts(t) {
  const o = {};
  if (t >= PERMANENT) {
    const d = new RealDate(t - 7 * 3600e3);
    const z = (n) => String(n).padStart(2, "0");
    return { year: String(d.getUTCFullYear()), month: z(d.getUTCMonth() + 1), day: z(d.getUTCDate()), hour: z(d.getUTCHours()), minute: z(d.getUTCMinutes()) };
  }
  for (const p of PAC.formatToParts(new RealDate(t))) o[p.type] = p.value;
  return o;
}
function pacificDay(t = NOW) {
  const p = pacParts(t);
  return p.year + "-" + p.month + "-" + p.day;
}
function pacificToUtc(day, hm12) {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(hm12);
  assert.ok(m, "start time format: " + hm12);
  const h = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  const mi = Number(m[2]);
  const [y, mo, d] = day.split("-").map(Number);
  for (const off of [7, 8]) {
    const t = RealDate.UTC(y, mo - 1, d, h, mi) + off * 3600e3;
    const p = pacParts(t);
    if (p.year + "-" + p.month + "-" + p.day === day && Number(p.hour) === h && Number(p.minute) === mi) return t;
  }
  throw new Error("no Pacific offset for " + day + " " + hm12);
}
const vkey = (ip, day = pacificDay()) => crypto.createHmac("sha256", PEPPER).update(day + "|" + ip).digest("hex");

// ---------- console, Cache API and outbound capture for the whole run ----------
const CONSOLE = [];
const realConsole = {};
for (const k of ["log", "info", "warn", "error", "debug", "trace"]) {
  realConsole[k] = console[k];
  console[k] = (...args) => CONSOLE.push({ k, args });
}
const CACHE_TOUCH = [];
const hadCaches = Object.prototype.hasOwnProperty.call(globalThis, "caches");
const realCaches = globalThis.caches;
globalThis.caches = new Proxy({}, {
  get(t, p) {
    if (typeof p !== "string") return undefined;
    CACHE_TOUCH.push(p);
    return () => {
      throw new Error("Cache API used");
    };
  },
});
const realFetch = globalThis.fetch;
const ALL_CALLS = []; // every outbound call in every test
const SENSITIVE = new Set([KEY, SECRET, PEPPER]); // grows with every IP, token, address, coordinate and visitor key used

let tmpDir = null;
test.after(() => {
  globalThis.Date = RealDate;
  globalThis.fetch = realFetch;
  for (const k of Object.keys(realConsole)) console[k] = realConsole[k];
  if (hadCaches) globalThis.caches = realCaches;
  else delete globalThis.caches;
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------- loading ----------
let mods = null;
let loadError = null;
function ensureTmp() {
  if (tmpDir) return tmpDir;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otr-trip-"));
  for (const d of ["functions", "workers"]) {
    const src = path.join(ROOT, d);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(tmpDir, d), { recursive: true });
  }
  fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ type: "module" }));
  return tmpDir;
}
const imp = (rel) => import(pathToFileURL(path.join(ensureTmp(), ...rel.split("/"))).href);
async function need() {
  if (!mods && !loadError) {
    try {
      if (!fs.existsSync(path.join(ROOT, "functions", "api", "trip-time.js"))) throw new Error("functions/api/trip-time.js does not exist");
      mods = { trip: await imp("functions/api/trip-time.js"), places: await imp("functions/_lib/race-places.js") };
    } catch (e) {
      loadError = e;
    }
  }
  if (!mods) throw new Error("could not load functions/: " + (loadError && loadError.message));
  return mods;
}
let worker = null;
async function needWorker() {
  if (!worker) {
    if (!fs.existsSync(path.join(ROOT, "workers", "cleanup", "index.js"))) throw new Error("workers/cleanup/index.js does not exist");
    worker = await imp("workers/cleanup/index.js");
  }
  assert.ok(worker.default && typeof worker.default.scheduled === "function", "workers/cleanup/index.js must export default { scheduled }");
  return worker.default;
}

// ---------- committed race data (read as JSON, no eval) ----------
function races2027() {
  const t = fs.readFileSync(path.join(ROOT, "prototype", "data", "races.2027.js"), "utf8");
  const marker = "window.OTR_RACES = ";
  const a = t.indexOf(marker);
  assert.ok(a !== -1, "races.2027.js: OTR_RACES not found");
  return JSON.parse(t.slice(a + marker.length, t.lastIndexOf("]") + 1));
}

// ---------- the schema and a node:sqlite-backed fake D1 ----------
function schemaSql() {
  const raw = fs.readFileSync(path.join(ROOT, "db", "trip-counts.sql"), "utf8");
  const text = raw.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  const hits = text.match(/CREATE\s+TABLE/gi) || [];
  assert.equal(hits.length, 1, "db/trip-counts.sql must hold exactly one CREATE TABLE");
  const a = text.search(/CREATE\s+TABLE/i);
  const b = text.indexOf(";", a);
  assert.ok(b > a, "CREATE TABLE statement has no closing semicolon");
  return text.slice(a, b + 1);
}
const yieldNow = () => new Promise((r) => setImmediate(r));
function conv(v) {
  if (v === undefined) throw new TypeError("D1_TYPE_ERROR: undefined bound");
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}
class D1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.db.exec(schemaSql());
    this.calls = [];
  }
  prepare(sql) {
    const self = this;
    const make = (binds) => ({
      sql,
      binds,
      bind: (...a) => make(a),
      run: () => self._exec(sql, binds, "run"),
      first: (col) => self._exec(sql, binds, "first", col),
      all: () => self._exec(sql, binds, "all"),
      raw: () => self._exec(sql, binds, "raw"),
    });
    return make([]);
  }
  async _exec(sql, binds, how, col) {
    this.calls.push({ sql, binds, how });
    await yieldNow();
    return this._sync(sql, binds, how, col);
  }
  _sync(sql, binds, how, col) {
    const vals = binds.map(conv);
    const st = this.db.prepare(sql);
    if (how === "run") {
      const r = st.run(...vals);
      return { success: true, results: [], meta: { changes: Number(r.changes), rows_written: Number(r.changes) } };
    }
    if (how === "first") {
      const row = st.get(...vals);
      if (row === undefined) return null;
      const o = Object.assign({}, row);
      if (col === undefined) return o;
      if (!(col in o)) throw new Error("D1_COLUMN_NOTFOUND");
      return o[col];
    }
    const rows = st.all(...vals).map((r) => Object.assign({}, r));
    const changes = Number(this.db.prepare("SELECT changes() AS c").get().c);
    if (how === "raw") return rows.map((r) => Object.values(r));
    return { success: true, results: rows, meta: { changes, rows_written: changes } };
  }
  async batch(stmts) {
    for (const s of stmts) this.calls.push({ sql: s.sql, binds: s.binds, how: "batch" });
    await yieldNow();
    this.db.exec("BEGIN");
    try {
      const out = stmts.map((s) => this._sync(s.sql, s.binds, "all"));
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  async exec(sql) {
    this.calls.push({ sql, binds: [], how: "exec" });
    await yieldNow();
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }
  seed(scope, key, day, n) {
    this.db.prepare("INSERT INTO trip_counts (scope, key, day, n) VALUES (?, ?, ?, ?)").run(scope, key, day, n);
  }
  rows() {
    return this.db.prepare("SELECT scope, key, day, n FROM trip_counts ORDER BY scope, day, key").all().map((r) => Object.assign({}, r));
  }
  n(scope, key, day) {
    const r = this.db.prepare("SELECT n FROM trip_counts WHERE scope = ? AND key = ? AND day = ?").get(scope, key, day);
    return r ? r.n : 0;
  }
}
// A D1 whose calls fail: "prepare" throws at prepare/batch/exec; "exec" fails when a statement runs.
class BrokenD1 {
  constructor(mode) {
    this.mode = mode;
    this.calls = [];
  }
  prepare(sql) {
    this.calls.push({ sql, binds: [], how: "prepare" });
    if (this.mode === "prepare") throw new Error("D1_ERROR: synthetic failure");
    const fail = async () => {
      throw new Error("D1_ERROR: synthetic failure");
    };
    const make = (binds) => ({ sql, binds, bind: (...a) => make(a), run: fail, first: fail, all: fail, raw: fail });
    return make([]);
  }
  async batch() {
    this.calls.push({ sql: "", binds: [], how: "batch" });
    throw new Error("D1_ERROR: synthetic failure");
  }
  async exec() {
    throw new Error("D1_ERROR: synthetic failure");
  }
}
const isWrite = (sql) => /\b(insert|update|replace|delete)\b/i.test(sql);
const isCount = (sql) => /\b(insert|update|replace)\b/i.test(sql);
const writes = (db) => db.calls.filter((c) => isWrite(c.sql));
const countWrites = (db) => db.calls.filter((c) => isCount(c.sql));

// ---------- fake request (logs header reads) ----------
class FakeHeaders {
  constructor(obj, log) {
    this.map = new Map(Object.entries(obj || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    this.log = log;
  }
  get(n) {
    this.log.push(String(n).toLowerCase());
    const v = this.map.get(String(n).toLowerCase());
    return v === undefined ? null : v;
  }
  has(n) {
    this.log.push(String(n).toLowerCase());
    return this.map.has(String(n).toLowerCase());
  }
  forEach(f) {
    this.log.push("*all*");
    for (const [k, v] of this.map) f(v, k, this);
  }
  *entries() {
    this.log.push("*all*");
    yield* this.map.entries();
  }
  *keys() {
    this.log.push("*all*");
    yield* this.map.keys();
  }
  *values() {
    this.log.push("*all*");
    yield* this.map.values();
  }
  [Symbol.iterator]() {
    return this.entries();
  }
}
function fakeRequest({ method, url, headers, body, cf }, log) {
  const bytes = Buffer.from(body || "", "utf8");
  let used = false;
  const take = () => {
    if (used) throw new TypeError("body already used");
    used = true;
    return bytes;
  };
  return {
    method,
    url,
    headers: new FakeHeaders(headers, log),
    get bodyUsed() {
      return used;
    },
    get body() {
      if (!bytes.length) return null;
      return new Blob([take()]).stream();
    },
    async text() {
      return take().toString("utf8");
    },
    async json() {
      return JSON.parse(take().toString("utf8"));
    },
    async arrayBuffer() {
      const b = take();
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    clone() {
      return fakeRequest({ method, url, headers, body, cf }, log);
    },
    get cf() {
      log.push("*cf*");
      return cf === undefined ? { country: "ZZ", asn: 64496, city: "Exampleville" } : cf;
    },
  };
}

// ---------- fetch stub ----------
const jsonRes = (o, status = 200) => new Response(typeof o === "string" ? o : JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
async function norm(input, init) {
  init = init || {};
  const c = { url: "", method: "GET", headers: {}, body: "", signal: undefined, abortedAtCall: false };
  if (typeof Request !== "undefined" && input instanceof Request) {
    c.url = input.url;
    c.method = input.method;
    input.headers.forEach((v, k) => (c.headers[k.toLowerCase()] = v));
    c.body = await input.clone().text();
    c.signal = init.signal || input.signal;
  } else {
    c.url = input instanceof URL ? input.href : String(input);
    c.method = String(init.method || "GET").toUpperCase();
    new Headers(init.headers || {}).forEach((v, k) => (c.headers[k.toLowerCase()] = v));
    let b = init.body;
    if (b instanceof URLSearchParams) {
      if (!c.headers["content-type"]) c.headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
      b = b.toString();
    } else if (typeof FormData !== "undefined" && b instanceof FormData) {
      if (!c.headers["content-type"]) c.headers["content-type"] = "multipart/form-data";
      b = await new Response(b).text();
    } else if (b == null) b = "";
    else if (typeof b !== "string") b = await new Response(b).text();
    c.body = b;
    c.signal = init.signal;
  }
  c.abortedAtCall = !!(c.signal && c.signal.aborted);
  return c;
}
const ROUTE_OK = { routes: [{ duration: "2777s", distanceMeters: 31337 }] }; // 47 min, 31.3 km (odd values to spot leaks)
const OK_BODY = { status: "ok", minutes: 47, km: 31.3, attribution: "Google Maps" };
function defaultVerify(c, st) {
  const f = new URLSearchParams(c.body);
  const tok = f.get("response");
  if (st.used.has(tok)) return jsonRes({ success: false, "error-codes": ["timeout-or-duplicate"] });
  st.used.add(tok);
  return jsonRes({ success: true, challenge_ts: "2026-12-10T18:00:00Z", hostname: HOST, action: "trip-time", cdata: "", "error-codes": [] });
}
function installFetch(opts = {}) {
  const st = { calls: [], used: new Set() };
  st.sv = () => st.calls.filter((c) => c.url === SITEVERIFY);
  st.rt = () => st.calls.filter((c) => c.url === ROUTES);
  globalThis.fetch = async (input, init) => {
    const c = await norm(input, init);
    st.calls.push(c);
    ALL_CALLS.push(c);
    if (c.url === SITEVERIFY) return (opts.verify || defaultVerify)(c, st);
    if (c.url === ROUTES) return opts.routes ? opts.routes(c, st) : jsonRes(ROUTE_OK);
    throw new TypeError("unexpected outbound URL");
  };
  return st;
}

// ---------- requests ----------
let TOK = 0;
function tripBody(over = {}) {
  const b = { race: RACE, distance: DIST, mode: "drive", from: { address: ADDR }, token: "test-turnstile-token-FAKE-" + ++TOK };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete b[k];
    else b[k] = v;
  }
  return b;
}
function req({ body, raw, ip = "198.51.100.10", headers = {}, method = "POST", url = ENDPOINT, cf } = {}) {
  const text = raw !== undefined ? raw : JSON.stringify(body || tripBody());
  const h = { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)) };
  if (ip !== null) h["CF-Connecting-IP"] = ip;
  for (const [k, v] of Object.entries(headers)) {
    if (v === null) delete h[k];
    else h[k] = v;
  }
  return { method, url, headers: h, body: text, cf };
}
function envFull(over = {}) {
  const e = { DB: new D1(), TRIPS_ENABLED: "true", CAFES_ENABLED: "true", TURNSTILE_SECRET: SECRET, IP_HASH_PEPPER: PEPPER, GOOGLE_ROUTES_KEY: KEY };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete e[k];
    else e[k] = v;
  }
  return e;
}
function noteSensitive(opts) {
  const ip = opts.headers["CF-Connecting-IP"];
  if (ip) {
    SENSITIVE.add(ip);
    SENSITIVE.add(vkey(ip));
  }
  try {
    const b = JSON.parse(opts.body);
    for (const part of [b && b.from, b && b.stop]) {
      if (part && typeof part === "object") {
        if (typeof part.address === "string" && part.address.length >= 3) SENSITIVE.add(part.address);
        for (const k of ["lat", "lng"]) if (typeof part[k] === "number" && Number.isFinite(part[k]) && part[k] !== 0) SENSITIVE.add(String(part[k]));
      }
    }
    if (b && typeof b.token === "string" && b.token.length >= 8) SENSITIVE.add(b.token);
    if (b && typeof b.stopPlaceId === "string" && b.stopPlaceId.length >= 8) SENSITIVE.add(b.stopPlaceId); // S4: a picked café's ID is never logged
  } catch (e) {
    // not JSON: nothing to note
  }
}
const METHOD_EXPORT = { GET: "onRequestGet", POST: "onRequestPost", PUT: "onRequestPut", DELETE: "onRequestDelete", OPTIONS: "onRequestOptions", HEAD: "onRequestHead", PATCH: "onRequestPatch" };
async function call(opts, env) {
  const { trip } = await need();
  noteSensitive(opts);
  const log = [];
  const request = fakeRequest(opts, log);
  const waits = [];
  const ctx = {
    request,
    env,
    params: {},
    data: {},
    waitUntil(p) {
      waits.push(Promise.resolve(p));
    },
    passThroughOnException() {},
    next() {
      throw new Error("next() must not be called");
    },
    functionPath: "/api/trip-time",
  };
  const h = trip[METHOD_EXPORT[request.method]] || trip.onRequest;
  assert.equal(typeof h, "function", "no handler for " + request.method);
  const res = await h(ctx);
  await Promise.allSettled(waits);
  assert.ok(res && typeof res.status === "number", "handler did not return a Response");
  const headers = {};
  res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  const body = await res.text();
  let json = null;
  if (body) {
    try {
      json = JSON.parse(body);
    } catch (e) {
      json = undefined;
    }
  }
  return { status: res.status, headers, body, json, log };
}
function assertS4(r, label) {
  for (const [k, v] of Object.entries(S4)) assert.equal(r.headers[k], v, label + ": header " + k);
  assert.equal(r.headers["set-cookie"], undefined, label + ": Set-Cookie");
  assert.deepEqual(Object.keys(r.headers).filter((k) => k.startsWith("access-control-")), [], label + ": CORS headers");
}
function assertReads(r, label) {
  const bad = [...new Set(r.log)].filter((n) => !ALLOWED_HEADER_READS.has(n));
  assert.deepEqual(bad, [], label + ": read headers or fields outside Origin, Sec-Fetch-Site, Content-Type, Content-Length, CF-Connecting-IP");
}
function expectJson(r, want, label) {
  assert.equal(r.status, 200, label + ": status");
  assert.match(String(r.headers["content-type"]), /^application\/json/, label + ": Content-Type");
  assertS4(r, label);
  assert.deepEqual(r.json, want, label + ": body " + r.body);
}
const expectOk = (r, label) => expectJson(r, OK_BODY, label);
const expectHandoff = (r, reason, label) => expectJson(r, { status: "handoff", reason }, label);
function expectEmpty4xx(r, statuses, label) {
  assert.ok(statuses.includes(r.status), label + ": status " + r.status + ", want " + statuses.join("/"));
  assert.equal(r.body, "", label + ": body must be empty");
  assertS4(r, label);
}
const ipA = (i) => "203.0.113." + ((i % 254) + 1);
const ipB = (i) => "198.51.100." + ((i % 254) + 1);
const raw = (obj, token, literal) => JSON.stringify(obj).replace('"' + token + '"', literal);

// =====================================================================================================
// Loading, data and schema
// =====================================================================================================
test("loads functions/api/trip-time.js (onRequestPost and onRequest) and functions/_lib/race-places.js", async () => {
  const { trip, places } = await need();
  assert.equal(typeof trip.onRequestPost, "function");
  assert.equal(typeof trip.onRequest, "function");
  assert.ok(places.RACE_PLACES && typeof places.RACE_PLACES === "object", "RACE_PLACES export");
});

test("race places: the server-side destination comes from the committed data, not the client", async () => {
  const { places } = await need();
  const P = places.RACE_PLACES;
  assert.deepEqual(P[RACE], { place: PLACE, date: "2027-01-10", starts: { [DIST]: "11:30 AM" } });
  const byId = new Map(races2027().map((r) => [r.id, r]));
  for (const [id, v] of Object.entries(P)) {
    const r = byId.get(id);
    assert.ok(r, "RACE_PLACES has an id that is not in races.2027.js: " + id);
    assert.equal(v.date, r.date, id + ": date");
    assert.match(v.place, /, BC$/, id + ": place");
    for (const [k, s] of Object.entries(v.starts)) {
      const d = r.distances.find((x) => x.key === k);
      assert.ok(d, id + ": unknown distance key " + k);
      assert.equal(s, d.start_time, id + ": start of " + k);
    }
  }
});

test("schema: db/trip-counts.sql is one CREATE TABLE trip_counts with exactly scope, key, day, n", () => {
  const db = new D1();
  const info = db.db.prepare("PRAGMA table_info(trip_counts)").all();
  assert.deepEqual(info.map((c) => c.name).sort(), ["day", "key", "n", "scope"]);
  const pk = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
  assert.deepEqual(pk, ["scope", "key", "day"]);
});

test("fake D1 self-test: a read-then-write cap overshoots under a concurrent burst (so the burst tests can fail)", async () => {
  const db = new D1();
  const day = "2026-12-10";
  db.seed("all", "", day, 135);
  const naive = async () => {
    const n = await db.prepare("SELECT n FROM trip_counts WHERE scope = 'all' AND key = '' AND day = ?").bind(day).first("n");
    if ((n || 0) >= 140) return false;
    await db.prepare("UPDATE trip_counts SET n = n + 1 WHERE scope = 'all' AND key = '' AND day = ?").bind(day).run();
    return true;
  };
  const out = await Promise.all(Array.from({ length: 30 }, naive));
  assert.ok(db.n("all", "", day) > 140, "the fake did not interleave; a racy cap would go unnoticed");
  assert.ok(out.filter(Boolean).length > 5);
});

// =====================================================================================================
// Accepted requests and the exact Google call
// =====================================================================================================
test("happy path: drive from an address -> ok 47 min, 31.3 km, Google Maps; one Siteverify, one Routes call", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  const r = await call(req({ ip: "203.0.113.20" }), env);
  expectOk(r, "drive");
  assertReads(r, "drive");
  assert.equal(st.sv().length, 1);
  assert.equal(st.rt().length, 1);
  assert.equal(st.calls.length, 2);
  assert.deepEqual(env.DB.rows(), [
    { scope: "all", key: "", day: "2026-12-10", n: 1 },
    { scope: "visitor", key: vkey("203.0.113.20", "2026-12-10"), day: "2026-12-10", n: 1 },
  ]);
});

test("routes request: exact URL, POST, key only in X-Goog-Api-Key, exact field mask, server-side destination, departure at the UTC-7 race start", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectOk(await call(req(), envFull()), "drive");
  const c = st.rt()[0];
  assert.equal(c.url, ROUTES, "URL must be exact (no query string, no key)");
  assert.equal(c.method, "POST");
  assert.equal(c.headers["x-goog-api-key"], KEY);
  assert.equal(c.headers["x-goog-fieldmask"], DRIVE_MASK);
  assert.match(String(c.headers["content-type"]), /^application\/json/);
  assert.ok(c.signal instanceof AbortSignal, "Routes fetch must carry an AbortSignal (timeout)");
  assert.equal(c.abortedAtCall, false);
  const b = JSON.parse(c.body);
  const allowed = ["origin", "destination", "intermediates", "travelMode", "routingPreference", "departureTime", "computeAlternativeRoutes"];
  assert.deepEqual(Object.keys(b).filter((k) => !allowed.includes(k)), [], "extra Routes body fields");
  assert.deepEqual(b.origin, { address: ADDR });
  assert.deepEqual(b.destination, { address: PLACE });
  assert.equal(b.travelMode, "DRIVE");
  assert.equal(b.routingPreference, "TRAFFIC_AWARE");
  assert.equal(b.computeAlternativeRoutes, false);
  assert.equal("intermediates" in b, false, "no intermediates without a stop");
  assert.equal(typeof b.departureTime, "string");
  assert.match(b.departureTime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, "RFC3339 UTC");
  assert.equal(RealDate.parse(b.departureTime), RealDate.parse("2027-01-10T18:30:00Z"), "11:30 AM Pacific on race day (UTC-7 all year)");
  for (const [k, v] of Object.entries(c.headers)) if (k !== "x-goog-api-key") assert.ok(!v.includes(KEY), "key in header " + k);
  assert.ok(!c.body.includes(KEY), "key in Routes body");
});

test("G11: the Routes request carries no end-user data besides the route (origin, destination, mode, time); no IP, User-Agent, cookie or referrer reaches Google", async () => {
  at("2026-12-10T18:00:00Z");
  const IPX = "203.0.113.190", UAX = "SyntheticAgent/9.9 zqxua", COOKIE = "session=zqxcookie", REF = "https://races.example.test/zqxreferer";
  const st = installFetch();
  const r = req({ ip: IPX, headers: { "User-Agent": UAX, Cookie: COOKIE, Referer: REF, "X-Forwarded-For": IPX } });
  expectOk(await call(r, envFull()), "drive");
  const c = st.rt()[0];
  // Headers: only these three, and none of them is the visitor's.
  assert.deepEqual(Object.keys(c.headers).filter((k) => !["content-type", "x-goog-api-key", "x-goog-fieldmask", "content-length", "accept", "accept-encoding", "user-agent"].includes(k)), []);
  assert.ok(!c.headers["user-agent"] || !c.headers["user-agent"].includes("zqxua"), "visitor User-Agent forwarded");
  for (const [k, v] of Object.entries(c.headers)) for (const x of [IPX, UAX, COOKIE, REF]) assert.ok(!String(v).includes(x), "visitor data in header " + k);
  // Body: exactly origin, destination, mode, routing preference, time and the no-alternatives flag.
  const b = JSON.parse(c.body);
  assert.deepEqual(Object.keys(b).sort(), ["computeAlternativeRoutes", "departureTime", "destination", "origin", "routingPreference", "travelMode"]);
  for (const x of [IPX, UAX, COOKIE, REF, "zqx"]) assert.ok(!c.body.includes(x), "visitor data in the Routes body: " + x);
  assert.ok(!c.url.includes(IPX) && !c.url.includes("?"), "query string or visitor data in the Routes URL");
});

test("routes request: lat/lng origin and a stop -> latLng origin and exactly one latLng intermediate", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectOk(await call(req({ body: tripBody({ from: FROM_PT, stop: STOP_PT }) }), envFull()), "coords + stop");
  const b = JSON.parse(st.rt()[0].body);
  assert.deepEqual(b.origin, { location: { latLng: { latitude: FROM_PT.lat, longitude: FROM_PT.lng } } });
  assert.deepEqual(b.intermediates, [{ location: { latLng: { latitude: STOP_PT.lat, longitude: STOP_PT.lng } } }]);
  assert.deepEqual(b.destination, { address: PLACE });
});

const PICK_ID = "EXAMPLE_ID_PLACE_1";
// S2: the check that carries the rule, as a function, so the control below can run it on a body that breaks it.
const isPlaceOnly = (b) => Array.isArray(b.intermediates) && b.intermediates.length === 1 && JSON.stringify(Object.keys(b.intermediates[0])) === '["placeId"]' && typeof b.intermediates[0].placeId === "string";

test("S2: a picked café goes to Routes as exactly one intermediate { placeId } (drive, bike and walk): no coordinates, no name, no address", async () => {
  at("2026-12-10T18:00:00Z");
  for (const mode of ["drive", "bike", "walk"]) {
    const st = installFetch();
    expectOk(await call(req({ ip: ipA(40 + mode.length), body: tripBody({ mode, stopPlaceId: PICK_ID }) }), envFull()), mode);
    assert.equal(st.rt().length, 1, mode);
    const b = JSON.parse(st.rt()[0].body);
    assert.deepEqual(b.intermediates, [{ placeId: PICK_ID }], mode);
    assert.ok(isPlaceOnly(b), mode);
    assert.deepEqual(b.origin, { address: ADDR });
    assert.deepEqual(b.destination, { address: PLACE });
    const allowed = ["origin", "destination", "intermediates", "travelMode", "routingPreference", "departureTime", "computeAlternativeRoutes"];
    assert.deepEqual(Object.keys(b).filter((k) => !allowed.includes(k)), [], "extra Routes body fields");
    assert.ok(!/latLng|latitude|longitude|\bname\b/i.test(JSON.stringify(b.intermediates)), mode + ": a coordinate or name in the intermediate");
    assert.equal(st.rt()[0].headers["x-goog-fieldmask"], mode === "drive" ? DRIVE_MASK : FIELD_MASK, mode + ": the Routes mask is unchanged");
  }
});

test("S2 control: the place-only check fails, by name, on a coordinates intermediate and on one that also carries a name", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectOk(await call(req({ ip: ipA(51), body: tripBody({ stop: STOP_PT }) }), envFull()), "coords");
  assert.equal(isPlaceOnly(JSON.parse(st.rt()[0].body)), false, "S2 control: a latLng intermediate must fail the place-only check");
  assert.equal(isPlaceOnly({ intermediates: [{ placeId: PICK_ID, name: "Example Cafe" }] }), false, "S2 control: a name next to the ID must fail the check");
  assert.equal(isPlaceOnly({}), false);
});

test("the café switch off: a request with stopPlaceId is paused before Turnstile, D1 or Google; a plain trip still works", async () => {
  at("2026-12-10T18:00:00Z");
  for (const v of [undefined, "false", "TRUE", "", "1"]) {
    const st = installFetch();
    const env = envFull({ CAFES_ENABLED: v });
    expectHandoff(await call(req({ ip: ipA(70), body: tripBody({ stopPlaceId: PICK_ID }) }), env), "paused", "CAFES_ENABLED=" + v);
    assert.equal(st.sv().length, 0);
    assert.equal(st.rt().length, 0);
    assert.equal(env.DB.calls.length, 0);
    expectOk(await call(req({ ip: ipA(71) }), envFull({ CAFES_ENABLED: v })), "plain trip, CAFES_ENABLED=" + v);
  }
});

test("S2: no stop at all still sends no intermediates (the plain trip is unchanged)", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectOk(await call(req({ ip: ipA(52) }), envFull()), "no stop");
  assert.equal("intermediates" in JSON.parse(st.rt()[0].body), false);
});

test("S2: a place ID counts as one ordinary trip (same visitor, daily and overnight caps), one Turnstile check and one Routes call", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  expectOk(await call(req({ ip: "203.0.113.180", body: tripBody({ stopPlaceId: PICK_ID }) }), env), "with an ID");
  assert.equal(st.sv().length, 1);
  assert.equal(st.rt().length, 1);
  assert.equal(env.DB.n("all", "", "2026-12-10"), 1);
  for (let i = 0; i < 9; i++) expectOk(await call(req({ ip: "203.0.113.180", body: tripBody({ stopPlaceId: PICK_ID }) }), env), "trip " + (i + 2));
  expectHandoff(await call(req({ ip: "203.0.113.180", body: tripBody({ stopPlaceId: PICK_ID }) }), env), "limit", "11th trip");
});

test("S2/S4: the place ID is never written to D1 or the console, and never comes back in the answer", async () => {
  at("2026-12-10T18:00:00Z");
  const before = CONSOLE.length;
  installFetch();
  const env = envFull();
  const r = await call(req({ ip: "203.0.113.181", body: tripBody({ stopPlaceId: PICK_ID }) }), env);
  expectOk(r, "answer");
  assert.ok(!r.body.includes(PICK_ID), "the ID came back in the answer");
  for (const c of env.DB.calls) {
    assert.ok(!c.sql.includes(PICK_ID), "ID in a statement");
    for (const v of c.binds) assert.ok(!String(v).includes(PICK_ID), "ID bound to a statement");
  }
  assert.deepEqual(CONSOLE.slice(before).filter((e) => e.args.some((a) => String(a).includes(PICK_ID))), []);
  assert.ok(SENSITIVE.has(PICK_ID), "the sensitive list must hold the ID so the whole-run console check covers it");
});

test("S2 control: the form check lets the shortest (8) and longest (200) valid IDs through, with - and _ in them", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  for (const [i, id] of ["a".repeat(8), "A-b_9".repeat(40), "PLACE-EXAMPLE_0123456789"].entries()) {
    expectOk(await call(req({ ip: ipA(60 + i), body: tripBody({ stopPlaceId: id }) }), envFull()), "id " + id.length);
    assert.deepEqual(JSON.parse(st.rt()[i].body).intermediates, [{ placeId: id }]);
  }
});

test("S2: the browser's place-ID form and the Function's are one pattern", () => {
  const server = /const PLACE_ID_OK = (\/[^\n]+\/);/.exec(fs.readFileSync(path.join(ROOT, "functions", "_lib", "trip.js"), "utf8"));
  assert.ok(server, "PLACE_ID_OK not found");
  const req0 = /export const PLACE_ID = (\/[^\n]+\/);/.exec(fs.readFileSync(path.join(ROOT, "functions", "_lib", "cafes-request.js"), "utf8"));
  const client = /const PLACE_ID = (\/[^\n]+\/);/.exec(fs.readFileSync(path.join(ROOT, "prototype", "lib", "trip.js"), "utf8"));
  assert.ok(req0 && client);
  assert.equal(server[1], req0[1]);
  assert.equal(client[1], req0[1]);
});

test("routes request: bike and walk -> BICYCLE / WALK with no routingPreference", async () => {
  at("2026-12-10T18:00:00Z");
  for (const [mode, tm] of [["bike", "BICYCLE"], ["walk", "WALK"]]) {
    const st = installFetch();
    expectOk(await call(req({ body: tripBody({ mode }) }), envFull()), mode);
    const b = JSON.parse(st.rt()[0].body);
    assert.equal(b.travelMode, tm, mode);
    assert.equal("routingPreference" in b, false, mode + ": routingPreference only for DRIVE");
    if ("departureTime" in b) assert.equal(RealDate.parse(b.departureTime), RealDate.parse("2027-01-10T18:30:00Z"), mode);
  }
});

test("routes request: departureTime uses the Pacific daylight offset for a summer race", async () => {
  const { places } = await need();
  let pick = null;
  for (const [id, v] of Object.entries(places.RACE_PLACES)) {
    const mo = Number(v.date.slice(5, 7));
    const k = Object.keys(v.starts)[0];
    if (mo >= 5 && mo <= 9 && k) {
      pick = { id, k, v };
      break;
    }
  }
  assert.ok(pick, "no summer race with a start time in RACE_PLACES");
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectOk(await call(req({ body: tripBody({ race: pick.id, distance: pick.k }) }), envFull()), pick.id);
  const b = JSON.parse(st.rt()[0].body);
  assert.equal(b.destination.address, pick.v.place);
  const want = pacificToUtc(pick.v.date, pick.v.starts[pick.k]);
  assert.equal(RealDate.parse(b.departureTime), want, "PDT departure for " + pick.id);
});

test("routes request: no departureTime once the race start has passed", async () => {
  at("2027-01-10T18:31:00Z"); // 11:31 AM Pacific race day
  const st = installFetch();
  expectOk(await call(req(), envFull()), "after start");
  assert.equal("departureTime" in JSON.parse(st.rt()[0].body), false);
});

test("minutes round up to whole minutes and km has one decimal", async () => {
  at("2026-12-10T18:00:00Z");
  const cases = [["2040s", 21400, 34, 21.4], ["2041s", 21400, 35, 21.4], ["60s", 8100, 1, 8.1], ["61s", 900, 2, 0.9]];
  for (const [d, m, min, km] of cases) {
    installFetch({ routes: () => jsonRes({ routes: [{ duration: d, distanceMeters: m }] }) });
    const r = await call(req({ ip: ipA(min) }), envFull());
    expectJson(r, { status: "ok", minutes: min, km, attribution: "Google Maps" }, d + "/" + m);
  }
});

test("siteverify: form body with exactly secret and response; no remoteip, no IP, no idempotency key", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const body = tripBody();
  expectOk(await call(req({ body, ip: "203.0.113.77" }), envFull()), "verify");
  const c = st.sv()[0];
  assert.equal(c.url, SITEVERIFY);
  assert.equal(c.method, "POST");
  assert.match(String(c.headers["content-type"]), /^application\/x-www-form-urlencoded/);
  const f = new URLSearchParams(c.body);
  assert.deepEqual([...f.keys()].sort(), ["response", "secret"]);
  assert.equal(f.get("secret"), SECRET);
  assert.equal(f.get("response"), body.token);
  const all = c.url + c.body + JSON.stringify(c.headers);
  assert.ok(!all.includes("203.0.113.77"), "IP sent to Siteverify");
  assert.ok(!all.includes(KEY), "Routes key sent to Siteverify");
  assert.ok(!all.includes(PEPPER), "pepper sent to Siteverify");
});

// =====================================================================================================
// Cap bypass
// =====================================================================================================
test("cap bypass: request 141 of the Pacific day gets daily and never reaches Google (140 distinct IPs accepted first)", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  for (let i = 0; i < 140; i++) {
    const r = await call(req({ ip: ipA(i) }), env);
    assert.equal(r.json && r.json.status, "ok", "request " + (i + 1));
  }
  assert.equal(st.rt().length, 140);
  const r = await call(req({ ip: ipB(1) }), env);
  expectHandoff(r, "daily", "141st");
  assert.equal(st.rt().length, 140, "the 141st request reached Google");
  assert.equal(env.DB.n("all", "", "2026-12-10"), 140);
});

test("cap bypass: the 11th request from one visitor gets limit; another visitor still gets ok", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  for (let i = 0; i < 10; i++) expectOk(await call(req({ ip: "203.0.113.9" }), env), "visit " + (i + 1));
  expectHandoff(await call(req({ ip: "203.0.113.9" }), env), "limit", "11th");
  assert.equal(st.rt().length, 10, "the 11th request reached Google");
  expectOk(await call(req({ ip: "203.0.113.10" }), env), "other visitor (control)");
  assert.equal(env.DB.n("visitor", vkey("203.0.113.9"), "2026-12-10"), 10);
});

test("cap bypass: the 26th request between 01:00 and 04:59 Pacific gets overnight; 05:00 works again", async () => {
  at("2026-12-10T09:30:00Z"); // 02:30 Pacific
  const st = installFetch();
  const env = envFull();
  for (let i = 0; i < 25; i++) expectOk(await call(req({ ip: ipA(i) }), env), "night " + (i + 1));
  expectHandoff(await call(req({ ip: ipB(1) }), env), "overnight", "26th overnight");
  assert.equal(st.rt().length, 25, "the 26th overnight request reached Google");
  assert.equal(env.DB.n("night", "", "2026-12-10"), 25);
  at("2026-12-10T11:59:00Z"); // 04:59 Pacific, still the window
  expectHandoff(await call(req({ ip: ipB(2) }), env), "overnight", "04:59");
  at("2026-12-10T12:00:00Z"); // 05:00 Pacific
  expectOk(await call(req({ ip: ipB(3) }), env), "05:00 (control)");
  assert.equal(st.rt().length, 26);
});

test("night window: 00:59 and 05:00 Pacific do not touch the night counter, 01:00 and 04:59 do", async () => {
  const env = envFull();
  const steps = [["2026-12-10T07:59:00Z", 0], ["2026-12-10T08:00:00Z", 1], ["2026-12-10T11:59:00Z", 2], ["2026-12-10T12:00:00Z", 2]];
  let i = 0;
  for (const [iso, want] of steps) {
    at(iso);
    installFetch();
    expectOk(await call(req({ ip: ipA(++i) }), env), iso);
    assert.equal(env.DB.n("night", "", "2026-12-10"), want, iso + ": night counter");
  }
  assert.equal(env.DB.n("all", "", "2026-12-10"), 4);
});

test("day rolls over at Pacific midnight, not UTC midnight", async () => {
  // 23:30 Pacific Dec 10 is 06:30 UTC Dec 11 (UTC-7 all year): counts on Dec 10.
  at("2026-12-11T06:30:00Z");
  installFetch();
  let env = envFull();
  expectOk(await call(req({ ip: "203.0.113.30" }), env), "23:30 Pacific");
  assert.deepEqual(env.DB.rows(), [
    { scope: "all", key: "", day: "2026-12-10", n: 1 },
    { scope: "visitor", key: vkey("203.0.113.30", "2026-12-10"), day: "2026-12-10", n: 1 },
  ]);
  // A full UTC-day counter must not block a request that is still on the earlier Pacific day.
  env = envFull();
  env.DB.seed("all", "", "2026-12-11", 140);
  expectOk(await call(req({ ip: "203.0.113.31" }), env), "UTC day full, Pacific day empty");
  // A full Pacific day blocks until Pacific midnight, then resets.
  env = envFull();
  env.DB.seed("all", "", "2026-12-10", 140);
  env.DB.seed("visitor", vkey("203.0.113.32", "2026-12-10"), "2026-12-10", 10);
  at("2026-12-11T06:55:00Z"); // 23:55 Pacific
  expectHandoff(await call(req({ ip: "203.0.113.33" }), env), "daily", "23:55 Pacific");
  expectHandoff(await call(req({ ip: "203.0.113.32" }), env), "limit", "23:55 Pacific visitor");
  at("2026-12-11T07:05:00Z"); // 00:05 Pacific Dec 11
  expectOk(await call(req({ ip: "203.0.113.33" }), env), "00:05 Pacific");
  expectOk(await call(req({ ip: "203.0.113.32" }), env), "00:05 Pacific visitor");
  assert.equal(env.DB.n("all", "", "2026-12-11"), 2);
});

test("concurrent burst: 30 at once with 5 left lets exactly 5 through (the all counter stops at 140)", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  env.DB.seed("all", "", "2026-12-10", 135);
  const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => call(req({ ip: ipB(i) }), env)));
  const ok = rs.filter((r) => r.json && r.json.status === "ok").length;
  const daily = rs.filter((r) => r.json && r.json.status === "handoff" && r.json.reason === "daily").length;
  assert.equal(ok, 5, "accepted");
  assert.equal(daily, 25, "daily");
  assert.equal(st.rt().length, 5, "Google calls");
  assert.equal(env.DB.n("all", "", "2026-12-10"), 140);
});

test("concurrent burst: one visitor with 7 used sending 10 at once gets exactly 3 through", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  env.DB.seed("visitor", vkey("203.0.113.40"), "2026-12-10", 7);
  const rs = await Promise.all(Array.from({ length: 10 }, () => call(req({ ip: "203.0.113.40" }), env)));
  assert.equal(rs.filter((r) => r.json && r.json.status === "ok").length, 3);
  assert.equal(rs.filter((r) => r.json && r.json.reason === "limit").length, 7);
  assert.equal(st.rt().length, 3);
  assert.equal(env.DB.n("visitor", vkey("203.0.113.40"), "2026-12-10"), 10);
});

test("cap bypass: spoofed X-Forwarded-For / X-Real-IP / True-Client-IP / Forwarded do not change the visitor key", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  for (let i = 0; i < 10; i++) {
    const spoof = ipB(100 + i);
    const r = await call(req({ ip: "203.0.113.50", headers: { "X-Forwarded-For": spoof, "X-Real-IP": spoof, "True-Client-IP": spoof, Forwarded: "for=" + spoof } }), env);
    expectOk(r, "spoof " + i);
    assertReads(r, "spoof " + i);
  }
  expectHandoff(await call(req({ ip: "203.0.113.50", headers: { "X-Forwarded-For": ipB(200) } }), env), "limit", "rotating spoof headers");
  const visitors = env.DB.rows().filter((x) => x.scope === "visitor");
  assert.deepEqual(visitors, [{ scope: "visitor", key: vkey("203.0.113.50"), day: "2026-12-10", n: 10 }]);
  assert.equal(st.rt().length, 10);
  // control: a different CF-Connecting-IP with the same spoof header is a different visitor
  expectOk(await call(req({ ip: "203.0.113.51", headers: { "X-Forwarded-For": "203.0.113.50" } }), env), "control");
});

test("IPv6 visitor works and is keyed by HMAC of day|ip", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch();
  const env = envFull();
  const ip = "2001:db8::7";
  expectOk(await call(req({ ip }), env), "IPv6");
  assert.equal(env.DB.n("visitor", vkey(ip, "2026-12-10"), "2026-12-10"), 1);
});

test("visitor key is HMAC-SHA256(pepper, day|ip) in 64 lowercase hex, changes with the Pacific day, never the IP", async () => {
  installFetch();
  const env = envFull();
  const ip = "203.0.113.60";
  at("2026-12-10T18:00:00Z");
  expectOk(await call(req({ ip }), env), "day 1");
  at("2026-12-11T18:00:00Z");
  expectOk(await call(req({ ip }), env), "day 2");
  const keys = env.DB.rows().filter((x) => x.scope === "visitor").map((x) => x.key);
  assert.deepEqual(keys.sort(), [vkey(ip, "2026-12-10"), vkey(ip, "2026-12-11")].sort());
  for (const k of keys) {
    assert.match(k, /^[0-9a-f]{64}$/);
    assert.ok(!k.includes(ip));
  }
  assert.notEqual(keys[0], keys[1]);
});

test("caps count attempts: a Google failure still uses the visitor and all slots", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch({ routes: () => jsonRes({ error: { code: 500 } }, 500) });
  const env = envFull();
  for (let i = 0; i < 10; i++) expectHandoff(await call(req({ ip: "203.0.113.70" }), env), "unavailable", "failure " + i);
  assert.equal(env.DB.n("visitor", vkey("203.0.113.70"), "2026-12-10"), 10);
  assert.equal(env.DB.n("all", "", "2026-12-10"), 10);
  expectHandoff(await call(req({ ip: "203.0.113.70" }), env), "limit", "11th after failures");
  assert.equal(st.rt().length, 10);
});

test("SQL is fixed text: conditional writes (n < cap), no literal values, binds only scope/key/day/integers", async () => {
  const runs = [];
  for (const [iso, ip] of [["2026-12-10T18:00:00Z", "203.0.113.80"], ["2026-12-11T10:00:00Z", "2001:db8::80"]]) {
    at(iso);
    installFetch();
    const env = envFull();
    expectOk(await call(req({ ip, body: tripBody({ from: FROM_PT, stop: STOP_PT }) }), env), iso);
    runs.push(env.DB.calls);
  }
  const counts = runs.map((calls) => [...new Set(calls.filter((c) => isCount(c.sql)).map((c) => c.sql))].sort());
  assert.ok(counts[1].length >= 2, "expected visitor, night and all reservations");
  assert.ok(counts[1].length >= counts[0].length);
  for (const s of counts[0]) assert.ok(counts[1].includes(s), "different SQL for different input: " + s);
  for (const calls of runs) {
    for (const c of calls) {
      assert.ok(!/\d{4}-\d{2}-\d{2}/.test(c.sql), "date literal inside SQL: " + c.sql);
      assert.ok(!/203\.0\.113|2001:db8|[0-9a-f]{64}/i.test(c.sql), "input inside SQL: " + c.sql);
      if (isCount(c.sql)) assert.match(c.sql, /\bwhere\b[\s\S]*\bn\s*</i, "count write without a cap: " + c.sql);
      for (const v of c.binds) {
        const ok = (typeof v === "number" && Number.isInteger(v)) || (typeof v === "string" && /^(?:all|night|visitor|[0-9a-f]{64}|\d{4}-\d{2}-\d{2}|)$/.test(v));
        assert.ok(ok, "bound value outside scope/key/day/integer: " + JSON.stringify(v));
      }
    }
  }
});

// =====================================================================================================
// Cost abuse: malformed requests never reach Turnstile, Google or D1
// =====================================================================================================
function rejectCases() {
  const C = [];
  const B400 = [400];
  const add = (name, opts, statuses = B400) => C.push({ name, opts, statuses });
  const body = (over) => req({ body: tripBody(over) });
  const rawReq = (text) => req({ raw: text });
  add("client-sent destination", body({ destination: { address: "Elsewhere, Victoria" } }));
  add("client-sent waypoint list", body({ intermediates: [STOP_PT] }));
  add("extra key", body({ x: 1 }));
  add("extra key travelMode", body({ travelMode: "TRANSIT" }));
  for (const k of ["race", "distance", "mode", "from", "token"]) add("missing " + k, body({ [k]: undefined }));
  const t = tripBody();
  const dupRace = JSON.stringify(t).replace(/^\{/g, '{"race":"' + RACE + '",');
  assert.equal(dupRace.split('"race"').length - 1, 2, "control: the planted body must hold the race key twice, only the opening brace changed");
  assert.equal(dupRace.split("{").length, JSON.stringify(t).split("{").length, "control: the nested braces are untouched");
  add("duplicate key race", rawReq(dupRace));
  add("duplicate key token", rawReq(JSON.stringify(t).replace(/}$/, ',"token":"' + t.token + '"}')));
  add("duplicate key inside from", rawReq(raw(tripBody({ from: "__F__" }), "__F__", '{"address":"' + ADDR + '","address":"Elsewhere, Victoria"}')));
  add("backslash escape in address", rawReq(raw(tripBody({ from: { address: "__A__" } }), "__A__", '"Example Community Centre\\u002c Victoria"')));
  add("backslash escape in a key", rawReq(JSON.stringify(tripBody()).replace('"race"', '"r\\u0061ce"')));
  add("race number", body({ race: 5 }));
  add("race null", body({ race: null }));
  add("distance number", body({ distance: 8 }));
  add("mode array", body({ mode: ["drive"] }));
  add("from string", body({ from: ADDR }));
  add("from array", body({ from: [FROM_PT.lat, FROM_PT.lng] }));
  add("from empty object", body({ from: {} }));
  add("from address and lat/lng", body({ from: { address: ADDR, lat: FROM_PT.lat, lng: FROM_PT.lng } }));
  add("from address number", body({ from: { address: 123 } }));
  add("from lat/lng strings", body({ from: { lat: "48.43", lng: "-123.37" } }));
  add("from lat only", body({ from: { lat: FROM_PT.lat } }));
  add("from extra key", body({ from: { lat: FROM_PT.lat, lng: FROM_PT.lng, x: 1 } }));
  add("from lat boolean", body({ from: { lat: true, lng: FROM_PT.lng } }));
  add("from lat Infinity (1e999)", rawReq(raw(tripBody({ from: { lat: "__L__", lng: FROM_PT.lng } }), "__L__", "1e999")));
  add("from lng -Infinity", rawReq(raw(tripBody({ from: { lat: FROM_PT.lat, lng: "__L__" } }), "__L__", "-1e999")));
  add("from lat NaN (not JSON)", rawReq(raw(tripBody({ from: { lat: "__L__", lng: FROM_PT.lng } }), "__L__", "NaN")));
  add("from lat 0 lng 0", body({ from: { lat: 0, lng: 0 } }));
  add("from lat 47.99 (south of box)", body({ from: { lat: 47.99, lng: FROM_PT.lng } }));
  add("from lat 60.01 (north of box)", body({ from: { lat: 60.01, lng: FROM_PT.lng } }));
  add("from lng -139.2 (west of box)", body({ from: { lat: FROM_PT.lat, lng: -139.2 } }));
  add("from lng -113.9 (east of box)", body({ from: { lat: FROM_PT.lat, lng: -113.9 } }));
  add("stop string", body({ stop: "Example Cafe" }));
  add("stop with a name", body({ stop: { name: "Example Cafe", lat: STOP_PT.lat, lng: STOP_PT.lng } }));
  add("stop address", body({ stop: { address: "Example Cafe, Victoria" } }));
  add("stop lat 0 lng 0", body({ stop: { lat: 0, lng: 0 } }));
  add("stop out of box", body({ stop: { lat: 45.5, lng: -73.57 } }));
  add("stop null", body({ stop: null }));
  // S2: a picked café travels as a place ID in "stopPlaceId", checked for its form; none of these reaches Google, Turnstile or D1
  const PID = "EXAMPLE_ID_PLACE_1";
  for (const [name, v] of [["number", 12345678], ["null", null], ["empty", ""], ["short (7)", "a".repeat(7)], ["201 characters", "a".repeat(201)], ["with a space", "EXAMPLE ID 1"], ["with a slash", "EXAMPLE/ID/1"],
    ["with a quote", "EXAMPLE\"ID_1"], ["with markup", "<b>EXAMPLE_ID"], ["with a pipe", "EXAMPLE|ID_1"], ["with a comma", "EXAMPLE,ID_1"], ["with a newline", "EXAMPLE_ID\n1"], ["with a unicode letter", "EXAMPLE_IDé1"],
    ["object", { id: PID }], ["array", [PID]], ["boolean", true]]) add("stopPlaceId " + name, body({ stopPlaceId: v }));
  add("stopPlaceId and a stop point", body({ stop: STOP_PT, stopPlaceId: PID }));
  add("stopPlaceId with transit", body({ mode: "transit", stopPlaceId: PID }));
  add("stopPlaceId given twice", rawReq(JSON.stringify(tripBody({ stopPlaceId: PID })).replace(/}$/, ',"stopPlaceId":"' + PID + '"}')));
  add("stopPlaceId spelled with an escape", rawReq(JSON.stringify(tripBody({ stopPlaceId: PID })).replaceAll('"stopPlaceId"', '"stopPlace\\u0049d"')));
  add("place ID value equal to another key name (the key would count twice)", body({ stopPlaceId: "distance" }));
  add("client-sent place name", body({ stopPlaceId: PID, stopName: "Example Cafe" }));
  add("client-sent placeId key", body({ placeId: PID }));
  add("address with DEL control char", body({ from: { address: "Example\u007f Centre, Victoria" } }));
  add("address with C1 control char (U+0085)", body({ from: { address: "Example\u0085 Centre, Victoria" } }));
  add("address with escaped BEL", rawReq(raw(tripBody({ from: { address: "__A__" } }), "__A__", '"Example\\u0007 Centre"')));
  add("address 201 characters", body({ from: { address: "a".repeat(201) } }));
  add("address 2 characters", body({ from: { address: "ab" } }));
  add("address empty", body({ from: { address: "" } }));
  for (const m of ["TRANSIT", "Transit", "DRIVE", "Drive", "bicycle", "", "driving"]) add("mode " + JSON.stringify(m), body({ mode: m }));
  add("unknown race", body({ race: "synthetic-unpublished-race-2027" }));
  for (const r of races2027().filter((x) => !x.start_coords).slice(0, 3)) add("race with no start area: " + r.id, body({ race: r.id, distance: r.distances[0].key }));
  add("race id with capitals", body({ race: RACE.toUpperCase() }));
  add("race id path climb", body({ race: "../" + RACE }));
  add("unknown distance", body({ distance: "10K" }));
  add("distance wrong case", body({ distance: "8k" }));
  add("distance empty", body({ distance: "" }));
  add("token empty", body({ token: "" }));
  add("token number", body({ token: 5 }));
  add("token null", body({ token: null }));
  add("token 2049 characters", body({ token: "t".repeat(2049) }));
  add("array body", rawReq(JSON.stringify([tripBody()])));
  add("null body", rawReq("null"));
  add("string body", rawReq(JSON.stringify("drive")));
  add("not JSON", rawReq("race=" + RACE));
  add("empty body", rawReq(""));
  add("query string", req({ url: ENDPOINT + "?key=x" }));
  add("query string with a mode", req({ url: ENDPOINT + "?mode=transit" }));
  const big = JSON.stringify(tripBody());
  const over = big.replace(/}$/, " ".repeat(MAX_BODY + 1 - Buffer.byteLength(big)) + "}");
  add("body 4097 bytes", rawReq(over), [413]);
  add("body 4097 bytes, no Content-Length", (() => { const o = rawReq(over); delete o.headers["Content-Length"]; return o; })(), [413]);
  add("body 4097 bytes, Content-Length lies (40)", (() => { const o = rawReq(over); o.headers["Content-Length"] = "40"; return o; })(), [400, 413]);
  add("Content-Length not a number", req({ headers: { "Content-Length": "abc" } }));
  add("Content-Type text/plain", req({ headers: { "Content-Type": "text/plain" } }), [415]);
  add("Content-Type form", req({ headers: { "Content-Type": "application/x-www-form-urlencoded" } }), [415]);
  add("Content-Type missing", req({ headers: { "Content-Type": null } }), [415]);
  add("Origin missing", req({ headers: { Origin: null } }), [403]);
  add("Origin foreign", req({ headers: { Origin: "https://evil.example.test" } }), [403]);
  add("Origin same host over http", req({ headers: { Origin: "http://races.example.test" } }), [403]);
  add("Origin lookalike", req({ headers: { Origin: "https://races.example.test.evil.example" } }), [403]);
  add("Origin null", req({ headers: { Origin: "null" } }), [403]);
  add("Sec-Fetch-Site missing", req({ headers: { "Sec-Fetch-Site": null } }), [403]);
  add("Sec-Fetch-Site cross-site", req({ headers: { "Sec-Fetch-Site": "cross-site" } }), [403]);
  add("Sec-Fetch-Site same-site", req({ headers: { "Sec-Fetch-Site": "same-site" } }), [403]);
  add("Sec-Fetch-Site none", req({ headers: { "Sec-Fetch-Site": "none" } }), [403]);
  for (const m of ["GET", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"]) add(m, req({ method: m, raw: "" }), [405]);
  return C;
}

test("cost abuse: every malformed request gets an empty 4xx with S4 headers and never calls Siteverify, Google or D1", async () => {
  at("2026-12-10T18:00:00Z");
  // control: the same environment accepts a good request
  installFetch();
  expectOk(await call(req(), envFull()), "control");
  for (const c of rejectCases()) {
    const st = installFetch();
    const env = envFull();
    const r = await call(c.opts, env);
    expectEmpty4xx(r, c.statuses, c.name);
    assertReads(r, c.name);
    assert.equal(st.calls.length, 0, c.name + ": an outbound call was made");
    assert.equal(env.DB.calls.length, 0, c.name + ": D1 was used");
    if (r.status === 405) assert.equal(r.headers.allow, "POST", c.name + ": Allow");
  }
});

test("size: a 4096-byte body and a 2048-character token are accepted (controls for the 413 and token cases)", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch();
  const b = JSON.stringify(tripBody());
  const exact = b.replace(/}$/, " ".repeat(MAX_BODY - Buffer.byteLength(b)) + "}");
  assert.equal(Buffer.byteLength(exact), MAX_BODY);
  expectOk(await call(req({ raw: exact, ip: ipA(1) }), envFull()), "4096 bytes");
  expectOk(await call(req({ body: tripBody({ token: "t".repeat(2048) }), ip: ipA(2) }), envFull()), "2048-character token");
});

test("address of 3 and 200 characters and in-box coordinates are accepted (controls)", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch();
  expectOk(await call(req({ body: tripBody({ from: { address: "Abc" } }), ip: ipA(3) }), envFull()), "3 characters");
  expectOk(await call(req({ body: tripBody({ from: { address: "Example Community Centre, Victoria ".padEnd(200, "x") } }), ip: ipA(4) }), envFull()), "200 characters");
  expectOk(await call(req({ body: tripBody({ from: { lat: 59.9, lng: -114.1 } }), ip: ipA(5) }), envFull()), "in-box corner");
});

test("kill switch: TRIPS_ENABLED other than the exact string \"true\" -> paused; no Turnstile, Google or D1 write", async () => {
  at("2026-12-10T18:00:00Z");
  for (const v of [undefined, "TRUE", "True", "1", "false", "", " true", "true ", "yes", true, 1]) {
    const st = installFetch();
    const env = envFull({ TRIPS_ENABLED: v });
    const r = await call(req(), env);
    expectHandoff(r, "paused", "TRIPS_ENABLED=" + JSON.stringify(v));
    assert.equal(st.calls.length, 0, JSON.stringify(v) + ": outbound call");
    assert.equal(writes(env.DB).length, 0, JSON.stringify(v) + ": D1 write");
  }
  installFetch();
  expectOk(await call(req(), envFull({ TRIPS_ENABLED: "true" })), "control");
});

test("order: request checks come before the kill switch, and the kill switch before the config check", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch();
  const bad = await call(req({ body: tripBody({ destination: { address: "Elsewhere" } }) }), envFull({ TRIPS_ENABLED: "false" }));
  expectEmpty4xx(bad, [400], "bad body with switch off");
  const st = installFetch();
  const r = await call(req(), envFull({ TRIPS_ENABLED: "false", DB: undefined, GOOGLE_ROUTES_KEY: undefined }));
  expectHandoff(r, "paused", "switch off and setup missing");
  assert.equal(st.calls.length, 0);
});

test("config: missing or empty DB / TURNSTILE_SECRET / IP_HASH_PEPPER / GOOGLE_ROUTES_KEY -> unavailable; no outbound call, no D1", async () => {
  at("2026-12-10T18:00:00Z");
  const cases = [["DB", undefined], ["TURNSTILE_SECRET", undefined], ["IP_HASH_PEPPER", undefined], ["GOOGLE_ROUTES_KEY", undefined], ["TURNSTILE_SECRET", ""], ["IP_HASH_PEPPER", ""], ["GOOGLE_ROUTES_KEY", ""]];
  for (const [k, v] of cases) {
    const st = installFetch();
    const env = envFull();
    const db = env.DB;
    if (v === undefined) delete env[k];
    else env[k] = v;
    const r = await call(req(), env);
    expectHandoff(r, "unavailable", k + "=" + JSON.stringify(v));
    assert.equal(st.calls.length, 0, k + ": outbound call");
    assert.equal(db.calls.length, 0, k + ": D1 used");
  }
});

test("IP: missing or empty CF-Connecting-IP -> unavailable; no Turnstile, no Google, no D1 write", async () => {
  at("2026-12-10T18:00:00Z");
  for (const [label, opts] of [["missing", req({ ip: null, headers: { "X-Forwarded-For": "203.0.113.90" } })], ["empty", req({ ip: "" })]]) {
    const st = installFetch();
    const env = envFull();
    const r = await call(opts, env);
    expectHandoff(r, "unavailable", label);
    assert.equal(st.calls.length, 0, label + ": outbound call");
    assert.equal(writes(env.DB).length, 0, label + ": D1 write");
  }
});

// =====================================================================================================
// Turnstile absence and replay
// =====================================================================================================
test("turnstile replay: the same token twice -> the second gets verify; Google once; the replay uses no counter", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  const body = tripBody();
  expectOk(await call(req({ body, ip: "203.0.113.95" }), env), "first use");
  expectHandoff(await call(req({ body, ip: "203.0.113.95" }), env), "verify", "replay");
  assert.equal(st.sv().length, 2);
  assert.equal(st.rt().length, 1);
  assert.equal(env.DB.n("visitor", vkey("203.0.113.95"), "2026-12-10"), 1);
  assert.equal(env.DB.n("all", "", "2026-12-10"), 1);
});

test("turnstile: success false, wrong action, wrong hostname, non-boolean success or missing fields -> verify; no Google, no counter", async () => {
  at("2026-12-10T18:00:00Z");
  const answers = [
    { success: false, "error-codes": ["timeout-or-duplicate"] },
    { success: false, "error-codes": ["invalid-input-response"] },
    { success: true, action: "other-action", hostname: HOST },
    { success: true, action: "trip-time", hostname: "evil.example.test" },
    { success: true, action: "trip-time", hostname: "races.example.test.evil.example" },
    { success: true, hostname: HOST },
    { success: true, action: "trip-time" },
    { success: "true", action: "trip-time", hostname: HOST },
    { success: 1, action: "trip-time", hostname: HOST },
    {},
  ];
  for (const a of answers) {
    const st = installFetch({ verify: () => jsonRes(a) });
    const env = envFull();
    expectHandoff(await call(req(), env), "verify", JSON.stringify(a));
    assert.equal(st.rt().length, 0, JSON.stringify(a) + ": Google called");
    assert.equal(countWrites(env.DB).length, 0, JSON.stringify(a) + ": counter used");
  }
});

test("turnstile: Siteverify network error or non-200 -> unavailable, no Google; bad JSON never reaches Google", async () => {
  at("2026-12-10T18:00:00Z");
  const fails = [
    () => jsonRes({ success: true, action: "trip-time", hostname: HOST }, 500),
    () => jsonRes("busy", 429),
    () => {
      throw new TypeError("network down");
    },
  ];
  for (const f of fails) {
    const st = installFetch({ verify: f });
    const env = envFull();
    expectHandoff(await call(req(), env), "unavailable", "siteverify failure");
    assert.equal(st.rt().length, 0);
    assert.equal(countWrites(env.DB).length, 0);
  }
  const st = installFetch({ verify: () => jsonRes("<html>not json</html>") });
  const r = await call(req(), envFull());
  assert.equal(r.status, 200);
  assert.ok(r.json && r.json.status === "handoff" && ["verify", "unavailable"].includes(r.json.reason), "bad JSON: " + r.body);
  assert.equal(st.rt().length, 0);
});

// =====================================================================================================
// Fail closed
// =====================================================================================================
test("fail closed: Routes 500, bad JSON, no route, missing duration or distance -> unavailable; exactly one Routes fetch (403 and 429 open the breaker: see R4 below)", async () => {
  at("2026-12-10T18:00:00Z");
  const answers = [
    () => jsonRes({ error: { code: 500 } }, 500),
    () => jsonRes({ error: { code: 502, message: "zqxupstream" } }, 502),
    () => jsonRes("not json"),
    () => jsonRes({}),
    () => jsonRes({ routes: [] }),
    () => jsonRes({ routes: [{ distanceMeters: 1000 }] }),
    () => jsonRes({ routes: [{ duration: "abc", distanceMeters: 1000 }] }),
    () => jsonRes({ routes: [{ duration: "2040s" }] }),
  ];
  for (let i = 0; i < answers.length; i++) {
    const label = "answer " + i;
    const st = installFetch({ routes: answers[i] });
    const r = await call(req(), envFull());
    expectHandoff(r, "unavailable", label);
    assert.ok(!r.body.includes("zqxupstream"), label + ": upstream text echoed");
    assert.equal(st.rt().length, 1, label + ": retried");
  }
});

test("fail closed: Routes timeout (signal passed; fetch rejects TimeoutError / AbortError) and network error -> unavailable, one fetch", async () => {
  at("2026-12-10T18:00:00Z");
  const variants = [
    (c) => new Promise((res, rej) => {
      if (!(c.signal instanceof AbortSignal)) return rej(new TypeError("no AbortSignal"));
      c.signal.addEventListener("abort", () => rej(c.signal.reason || new DOMException("aborted", "AbortError")));
      setTimeout(() => rej(new DOMException("The operation timed out.", "TimeoutError")), 20); // stands in for the timer firing
    }),
    () => Promise.reject(new DOMException("The operation was aborted.", "AbortError")),
    () => Promise.reject(new TypeError("network down")),
  ];
  for (const v of variants) {
    const st = installFetch({ routes: v });
    expectHandoff(await call(req(), envFull()), "unavailable", "timeout/network");
    assert.equal(st.rt().length, 1, "retried");
    assert.ok(st.rt()[0].signal instanceof AbortSignal, "no AbortSignal on the Routes fetch");
  }
});

test("fail closed: a D1 that throws (at prepare, or when a statement runs) -> unavailable without calling Google", async () => {
  at("2026-12-10T18:00:00Z");
  for (const mode of ["prepare", "exec"]) {
    const st = installFetch();
    const r = await call(req(), envFull({ DB: new BrokenD1(mode) }));
    expectHandoff(r, "unavailable", "broken D1 " + mode);
    assert.equal(st.rt().length, 0, mode + ": Google called");
    assert.ok(!/D1_ERROR|synthetic/.test(r.body + JSON.stringify(r.headers)), mode + ": error leaked");
  }
});

// =====================================================================================================
// Key leakage, R90, R91, PII
// =====================================================================================================
test("key leakage: the Routes key travels only in X-Goog-Api-Key; the Turnstile secret only in the Siteverify body; the pepper nowhere", async () => {
  at("2026-12-10T18:00:00Z");
  const before = CONSOLE.length;
  const outs = [];
  const dbs = [];
  const fetches = [];
  const scenarios = [
    [{}, req({ ip: "203.0.113.101" })],
    [{}, req({ ip: "203.0.113.102", body: tripBody({ from: FROM_PT, stop: STOP_PT }) })],
    [{ routes: () => jsonRes({ error: { message: "API key not valid" } }, 400) }, req({ ip: "203.0.113.103" })],
    [{ verify: () => jsonRes({ success: false }) }, req({ ip: "203.0.113.104" })],
    [{}, req({ ip: "203.0.113.105", body: tripBody({ mode: "transit" }) })],
  ];
  for (const [fo, opts] of scenarios) {
    const st = installFetch(fo);
    const env = envFull();
    outs.push(await call(opts, env));
    dbs.push(env.DB);
    fetches.push(...st.calls);
  }
  const limited = envFull();
  limited.DB.seed("visitor", vkey("203.0.113.106"), "2026-12-10", 10);
  installFetch();
  outs.push(await call(req({ ip: "203.0.113.106" }), limited));
  dbs.push(limited.DB);
  for (const r of outs) {
    const text = r.body + JSON.stringify(r.headers);
    for (const s of [KEY, SECRET, PEPPER]) assert.ok(!text.includes(s), "secret in a response");
  }
  for (const db of dbs) {
    const text = JSON.stringify(db.calls);
    for (const s of [KEY, SECRET, PEPPER]) assert.ok(!text.includes(s), "secret in D1 SQL or binds");
  }
  for (const c of fetches) {
    assert.ok(!c.url.includes(KEY) && !c.url.includes(SECRET), "secret in a URL");
    assert.ok(!c.body.includes(PEPPER) && !JSON.stringify(c.headers).includes(PEPPER), "pepper sent out");
    if (c.url === ROUTES) {
      assert.ok(!c.body.includes(KEY) && !c.body.includes(SECRET), "secret in Routes body");
      for (const [k, v] of Object.entries(c.headers)) {
        if (k !== "x-goog-api-key") assert.ok(!v.includes(KEY), "key in header " + k);
        assert.ok(!v.includes(SECRET), "Turnstile secret in a Routes header");
      }
    } else {
      assert.ok(!c.body.includes(KEY) && !JSON.stringify(c.headers).includes(KEY), "Routes key sent to Siteverify");
      assert.ok(!JSON.stringify(c.headers).includes(SECRET), "Turnstile secret in a Siteverify header");
    }
  }
  assert.ok(fetches.some((c) => c.url === ROUTES) && fetches.some((c) => c.url === SITEVERIFY), "scenarios did not exercise both calls");
  const logs = JSON.stringify(CONSOLE.slice(before).map((e) => e.args.map(String)));
  for (const s of [KEY, SECRET, PEPPER]) assert.ok(!logs.includes(s), "secret in console output");
});

test("R90/R91: the response carries only status/minutes/km/attribution even when Google sends polyline, legs or extra fields", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => jsonRes({ routes: [{ duration: "2777s", distanceMeters: 31337, polyline: { encodedPolyline: "zqxPOLYLINE" }, legs: [{ steps: [{ navigationInstruction: { instructions: "zqxSTEP" } }] }], viewport: { low: {}, high: {} }, description: "zqxROUTE" }] }) });
  const r = await call(req(), envFull());
  expectOk(r, "rich Google answer");
  assert.deepEqual(Object.keys(r.json).sort(), ["attribution", "km", "minutes", "status"]);
  for (const s of ["zqx", "polyline", "legs", "steps", "viewport"]) assert.ok(!r.body.includes(s), "route data in response: " + s);
});

test("R90: no trip time, distance, route, address, coordinates or token is bound to or written into D1", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull();
  const body = tripBody({ from: FROM_PT, stop: STOP_PT });
  expectOk(await call(req({ body, ip: "203.0.113.110" }), env), "coords");
  const body2 = tripBody();
  expectOk(await call(req({ body: body2, ip: "203.0.113.111" }), env), "address");
  assert.equal(st.rt().length, 2);
  const forbidden = [2777, 47, 31337, 31.3, "2777s", FROM_PT.lat, FROM_PT.lng, STOP_PT.lat, STOP_PT.lng, ADDR, body.token, body2.token, "203.0.113.110", "203.0.113.111"];
  for (const c of env.DB.calls) {
    for (const v of c.binds) assert.ok(!forbidden.includes(v), "forbidden value bound to D1: " + JSON.stringify(v));
    for (const f of forbidden) if (typeof f === "string") assert.ok(!c.sql.includes(f), "forbidden value inside SQL");
    for (const f of ["2777", "31337", "31.3", "48.43", "123.37"]) assert.ok(!c.sql.includes(f), "route or coordinate inside SQL");
  }
  for (const row of env.DB.rows()) {
    assert.deepEqual(Object.keys(row).sort(), ["day", "key", "n", "scope"]);
    assert.ok(Number.isInteger(row.n) && row.n <= 140);
  }
});

test("header reads: only Origin, Sec-Fetch-Site, Content-Type, Content-Length, CF-Connecting-IP; never request.cf, cookies or UA", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch();
  const spy = { "X-Forwarded-For": "198.51.100.200", "X-Real-IP": "198.51.100.201", "True-Client-IP": "198.51.100.202", "User-Agent": "SyntheticAgent/1.0", Cookie: "a=b", Referer: ORIGIN + "/zqxreferer" };
  const r = await call(req({ headers: spy }), envFull());
  expectOk(r, "spy headers");
  assertReads(r, "spy headers");
  for (const v of Object.values(spy)) assert.ok(!r.body.includes(v) && !Object.values(r.headers).some((h) => h.includes(v)), "echoed " + v);
});

// =====================================================================================================
// Cleanup Worker
// =====================================================================================================
async function runCleanup(iso, cron, seedRows) {
  const W = await needWorker();
  at(iso);
  installFetch();
  const db = new D1();
  for (const s of seedRows) db.seed(...s);
  assert.equal(db.rows().length, seedRows.length, "seed (control)");
  const waits = [];
  await W.scheduled({ type: "scheduled", cron, scheduledTime: NOW }, { DB: db }, { waitUntil: (p) => waits.push(Promise.resolve(p)), passThroughOnException() {} });
  await Promise.all(waits);
  for (const c of db.calls) for (const v of c.binds) assert.ok(typeof v === "number" || /^(?:visitor|all|night|\d{4}-\d{2}-\d{2})$/.test(String(v)), "cleanup bound an unexpected value: " + JSON.stringify(v));
  assert.ok(db.calls.some((c) => /\bdelete\b/i.test(c.sql)), "cleanup ran no DELETE");
  return db.rows().map((r) => r.scope + " " + r.day + " " + r.key.slice(0, 4)).sort();
}
const hx = (s) => crypto.createHash("sha256").update(s).digest("hex");

test("cleanup worker: at 08:05 UTC in winter (01:05 Pacific, the backup run) deletes older visitor rows, keeps today's and the all/night rows", async () => {
  const rows = await runCleanup("2026-12-11T08:05:00Z", "5 8 * * *", [
    ["visitor", hx("a"), "2026-12-09", 3], ["visitor", hx("b"), "2026-12-10", 4], ["visitor", hx("c"), "2026-12-11", 1],
    ["all", "", "2026-12-10", 20], ["night", "", "2026-12-10", 5], ["all", "", "2026-12-11", 1],
  ]);
  assert.deepEqual(rows, ["all 2026-12-10 ", "all 2026-12-11 ", "night 2026-12-10 ", "visitor 2026-12-11 " + hx("c").slice(0, 4)].sort());
});

test("cleanup worker: at 06:55 UTC (23:55 Pacific, before midnight) keeps the still-current Pacific day's visitor rows", async () => {
  const rows = await runCleanup("2026-12-11T06:55:00Z", "5 7 * * *", [
    ["visitor", hx("a"), "2026-12-09", 3], ["visitor", hx("b"), "2026-12-10", 4], ["all", "", "2026-12-09", 2],
  ]);
  assert.deepEqual(rows, ["all 2026-12-09 ", "visitor 2026-12-10 " + hx("b").slice(0, 4)].sort());
});

test("cleanup worker: at 07:05 UTC in winter (00:05 Pacific, UTC-7 all year) already deletes the earlier day's visitor rows", async () => {
  const rows = await runCleanup("2026-12-11T07:05:00Z", "5 7 * * *", [
    ["visitor", hx("a"), "2026-12-09", 3], ["visitor", hx("b"), "2026-12-10", 4], ["visitor", hx("c"), "2026-12-11", 1], ["all", "", "2026-12-09", 2],
  ]);
  assert.deepEqual(rows, ["all 2026-12-09 ", "visitor 2026-12-11 " + hx("c").slice(0, 4)].sort());
});

test("cleanup worker: at 07:05 UTC in summer (00:05 PDT) deletes yesterday's visitor rows", async () => {
  const rows = await runCleanup("2027-06-15T07:05:00Z", "5 7 * * *", [
    ["visitor", hx("d"), "2027-06-14", 9], ["visitor", hx("e"), "2027-06-15", 1], ["night", "", "2027-06-14", 25],
  ]);
  assert.deepEqual(rows, ["night 2027-06-14 ", "visitor 2027-06-15 " + hx("e").slice(0, 4)].sort());
});

test("time zone rule: Pacific midnight is 07:00 UTC, night window 08:00-12:00 UTC, every month from Mar 8, 2026 (UTC-7, no fall back)", async () => {
  await need();
  const trip = await imp("functions/_lib/trip.js");
  for (const [iso, day, hour] of [
    ["2026-11-01T08:30:00Z", "2026-11-01", 1], ["2026-11-01T09:30:00Z", "2026-11-01", 2], ["2026-12-31T06:59:00Z", "2026-12-30", 23],
    ["2026-12-31T07:00:00Z", "2026-12-31", 0], ["2027-01-10T18:30:00Z", "2027-01-10", 11], ["2027-02-15T12:00:00Z", "2027-02-15", 5],
    ["2027-06-15T07:00:00Z", "2027-06-15", 0],
  ]) {
    const p = trip.pacific(RealDate.parse(iso));
    assert.equal(p.day, day, iso);
    assert.equal(p.hour, hour, iso);
  }
  assert.equal(trip.pacificToUtc("2027-01-10", "11:30 AM"), RealDate.parse("2027-01-10T18:30:00Z"), "winter race start is UTC-7");
  assert.equal(trip.pacificToUtc("2027-06-15", "7:00 AM"), RealDate.parse("2027-06-15T14:00:00Z"), "summer race start is UTC-7");
});

// ---------- ferry and address-not-found hand-offs ----------
const driveRoute = (maneuvers, extra = {}) => ({ routes: [Object.assign({ duration: "2777s", distanceMeters: 31337, legs: [{ steps: maneuvers.map((m) => ({ navigationInstruction: { maneuver: m } })) }] }, extra)] });

test("ferry: a drive route with a FERRY or FERRY_TRAIN maneuver answers handoff ferry, with no minutes", async () => {
  at("2026-12-10T18:00:00Z");
  for (const m of ["FERRY", "FERRY_TRAIN"]) {
    const st = installFetch({ routes: () => jsonRes(driveRoute(["DEPART", "TURN_LEFT", m, "STRAIGHT"])) });
    const r = await call(req(), envFull());
    expectHandoff(r, "ferry", m);
    assert.equal(st.rt().length, 1, "one Routes call, no retry");
  }
});

test("ferry: no ferry maneuver -> ok; text that merely says ferry is not read; only drive reads maneuvers", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => jsonRes(driveRoute(["DEPART", "TURN_LEFT", "ROUNDABOUT_LEFT", "UNKNOWN"])) });
  expectOk(await call(req(), envFull()), "no ferry");
  const tricky = driveRoute(["DEPART"]);
  tricky.routes[0].legs[0].steps[0].navigationInstruction.instructions = "Take the ferry";
  installFetch({ routes: () => jsonRes(tricky) });
  expectOk(await call(req(), envFull()), "instructions text ignored");
  const st = installFetch({ routes: () => jsonRes(driveRoute(["FERRY"])) });
  expectOk(await call(req({ body: tripBody({ mode: "bike" }) }), envFull()), "bike never asks for or reads maneuvers");
  assert.equal(st.rt()[0].headers["x-goog-fieldmask"], FIELD_MASK, "bike mask is unchanged");
  installFetch({ routes: () => jsonRes(driveRoute(["FERRY"])) });
  expectOk(await call(req({ body: tripBody({ mode: "walk" }) }), envFull()), "walk");
});

test("ferry: malformed legs or steps never crash or count as a ferry; the trip time is still returned", async () => {
  at("2026-12-10T18:00:00Z");
  for (const legs of [undefined, null, [], [null], [{ steps: null }], [{ steps: [null, 1, "FERRY", {}, { navigationInstruction: null }, { navigationInstruction: { maneuver: 5 } }] }]]) {
    installFetch({ routes: () => jsonRes({ routes: [{ duration: "2777s", distanceMeters: 31337, legs }] }) });
    expectOk(await call(req(), envFull()), JSON.stringify(legs));
  }
});

test("ferry: the handoff still uses the visitor and day slots, and the body has only status and reason", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => jsonRes(driveRoute(["FERRY"])) });
  const env = envFull();
  const r = await call(req({ ip: "203.0.113.50" }), env);
  assert.deepEqual(r.json, { status: "handoff", reason: "ferry" });
  assert.equal(env.DB.n("all", "", "2026-12-10"), 1);
  assert.equal(env.DB.n("visitor", vkey("203.0.113.50", "2026-12-10"), "2026-12-10"), 1);
});

const notFound = (msg) => jsonRes({ error: { code: 404, status: "NOT_FOUND", message: msg } }, 404);

test("notfound: Google 404 NOT_FOUND for a typed address answers handoff notfound; the error text is never echoed", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch({ routes: () => notFound("Address not found: " + ADDR) });
  const r = await call(req(), envFull());
  assert.deepEqual(r.json, { status: "handoff", reason: "notfound" });
  assert.equal(r.body.includes(ADDR), false);
  assert.equal(st.rt().length, 1, "one Routes call, no retry");
});

test("notfound: only a typed address maps to notfound; coordinates, other errors and odd bodies stay unavailable", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => notFound("no route") });
  expectHandoff(await call(req({ body: tripBody({ from: FROM_PT }) }), envFull()), "unavailable", "lat/lng origin");
  for (const [label, res] of [
    ["404 other status", () => jsonRes({ error: { code: 404, status: "UNKNOWN", message: "x" } }, 404)],
    ["404 not json", () => new Response("<html>", { status: 404 })],
    ["404 empty", () => new Response("", { status: 404 })],
    ["400 INVALID_ARGUMENT", () => jsonRes({ error: { code: 400, status: "INVALID_ARGUMENT", message: "x" } }, 400)],
    ["500 NOT_FOUND text", () => jsonRes({ error: { code: 500, status: "NOT_FOUND", message: "x" } }, 500)],
    ["200 NOT_FOUND body", () => jsonRes({ error: { status: "NOT_FOUND" } }, 200)],
    ["200 empty routes", () => jsonRes({})],
  ]) {
    installFetch({ routes: res });
    expectHandoff(await call(req(), envFull()), "unavailable", label);
  }
});

// =====================================================================================================
// Whole-run checks (these run last; node:test runs top-level tests in file order)
// =====================================================================================================
function consoleProblems(entries, sensitive) {
  const out = [];
  for (const e of entries) {
    for (const a of e.args) {
      if (typeof a !== "string") out.push("console." + e.k + " got a non-string argument");
      else if (a.length > 120) out.push("console." + e.k + " got a long string");
      const s = String(a && a.stack ? a.stack : a);
      for (const v of sensitive) if (v && s.includes(v)) out.push("console." + e.k + " carried request data or a secret");
    }
  }
  return out;
}

test("PII in logs: no console call in the whole run carried an address, coordinates, IP, token, visitor key or secret", () => {
  // positive control: the checker catches a planted IP and a non-string argument
  assert.ok(consoleProblems([{ k: "log", args: ["trip failed 203.0.113.20"] }], new Set(["203.0.113.20"])).length > 0);
  assert.ok(consoleProblems([{ k: "error", args: [new Error("x")] }], new Set()).length > 0);
  assert.ok(SENSITIVE.size > 50, "sensitive list did not fill; the run exercised too little");
  assert.deepEqual(consoleProblems(CONSOLE, SENSITIVE), []);
});

// =====================================================================================================
// Transit mode (added after the first Security review; the contract lists it). Same caps, Turnstile and reasons.
// =====================================================================================================
const TRANSIT_ROUTE = (over = {}) => ({
  routes: [{
    duration: "2400s", distanceMeters: 15000,
    legs: [{ steps: [
      { travelMode: "WALK", staticDuration: "240s" },
      { travelMode: "WALK", staticDuration: "61s" },
      { travelMode: "TRANSIT", staticDuration: "1500s", transitDetails: {
        transitLine: { nameShort: "95", name: "Example Express" },
        stopDetails: {
          departureStop: { name: "Example Exchange Bay 3" }, arrivalStop: { name: "Example Park Stop" },
          departureTime: "2027-01-10T18:05:00Z", arrivalTime: "2027-01-10T18:30:00Z",
        },
        stopCount: 9,
      } },
      { travelMode: "WALK", staticDuration: "120s" },
    ] }],
    ...over,
  }],
});
const transitBody = (over = {}) => tripBody({ mode: "transit", ...over });

test("transit: request is TRANSIT with no routing preference and no intermediates; mask adds only the step fields", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  const r = await call(req({ body: transitBody() }), envFull());
  assert.equal(r.status, 200);
  const c = st.rt()[0];
  const b = JSON.parse(c.body);
  assert.equal(b.travelMode, "TRANSIT");
  assert.equal("routingPreference" in b, false);
  assert.equal("intermediates" in b, false);
  assert.equal(b.computeAlternativeRoutes, false);
  assert.deepEqual(b.destination, { address: PLACE });
  const mask = c.headers["x-goog-fieldmask"].split(",");
  assert.ok(mask.includes("routes.duration") && mask.includes("routes.distanceMeters"));
  for (const f of mask) assert.match(f, /^routes\.(duration|distanceMeters|legs\.steps\.(travelMode|staticDuration|transitDetails\.(transitLine\.(nameShort|name|agencies\.(name|uri))|stopDetails\.(departureStop|arrivalStop)\.name|stopDetails\.(departureTime|arrivalTime))))$/, "unexpected mask field " + f);
  assert.ok(!/polyline|navigationInstruction|localizedValues|viewport/i.test(c.headers["x-goog-fieldmask"]));
  assert.equal(st.rt().length, 1, "one Routes call");
});

test("transit: answer maps walk, bus and walk; minutes rounded up per step; times as UTC ISO; attribution", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  const r = await call(req({ body: transitBody() }), envFull());
  assert.deepEqual(r.json, {
    status: "ok", minutes: 40, km: 15, walkToStop: 6, busMinutes: 25, walkToStart: 2,
    line: "95", fromStop: "Example Exchange Bay 3", toStop: "Example Park Stop",
    departAt: "2027-01-10T18:05:00.000Z", arriveAt: "2027-01-10T18:30:00.000Z", attribution: "Google Maps",
  });
});

test("C8: line and stop names pass through unchanged (whitespace tidied only); '&', quotes and backslashes stay", async () => {
  at("2026-12-10T18:00:00Z");
  const route = TRANSIT_ROUTE();
  const t = route.routes[0].legs[0].steps[2].transitDetails;
  t.transitLine.nameShort = "95  \"Express\"";
  t.stopDetails.departureStop.name = "  Douglas St & Fort St\n Bay 3 ";
  t.stopDetails.arrivalStop.name = "Tom's Park\\Ride & Co";
  installFetch({ routes: () => jsonRes(route) });
  const o = (await call(req({ body: transitBody() }), envFull())).json;
  assert.equal(o.status, "ok");
  assert.equal(o.line, '95 "Express"');
  assert.equal(o.fromStop, "Douglas St & Fort St Bay 3");
  assert.equal(o.toStop, "Tom's Park\\Ride & Co");
});

test("C8: a line or stop name with '<', '>' or a control character, or over 80 characters, makes the whole answer the hand-off (never stripped and shown)", async () => {
  at("2026-12-10T18:00:00Z");
  const set = {
    "line with <": (t) => { t.transitLine.nameShort = "<img src=x onerror=alert(1)>95"; },
    "line long name with >": (t) => { t.transitLine.nameShort = ""; t.transitLine.name = "Route > 5"; },
    "line with control": (t) => { t.transitLine.nameShort = "95\u0000"; },
    "from stop with <": (t) => { t.stopDetails.departureStop.name = "<b>Exchange</b> Bay 3"; },
    "to stop with control": (t) => { t.stopDetails.arrivalStop.name = "Park\u0007Stop"; },
    "to stop over 80": (t) => { t.stopDetails.arrivalStop.name = "A".repeat(81); },
  };
  for (const [name, f] of Object.entries(set)) {
    const route = TRANSIT_ROUTE();
    f(route.routes[0].legs[0].steps[2].transitDetails);
    installFetch({ routes: () => jsonRes(route) });
    const r = await call(req({ body: transitBody() }), envFull());
    assert.equal(r.json.status, "handoff", name + ": " + r.body);
    assert.ok(!/img|onerror|Exchange|Park/.test(r.body), name + ": text leaked: " + r.body);
  }
});

test("transit: no transit route, walk-only, two bus legs, bad times or missing text -> unavailable, one Routes call", async () => {
  at("2026-12-10T18:00:00Z");
  const good = TRANSIT_ROUTE().routes[0];
  const cut = (f) => { const x = JSON.parse(JSON.stringify(good)); f(x); return { routes: [x] }; };
  const stepsOf = (x) => x.legs[0].steps;
  const bad = {
    "no routes": {},
    "empty routes": { routes: [] },
    "walk only": cut((x) => { x.legs[0].steps = [{ travelMode: "WALK", staticDuration: "900s" }]; }),
    "two transit steps": cut((x) => { stepsOf(x).push(JSON.parse(JSON.stringify(stepsOf(x)[2]))); }),
    "no legs": cut((x) => { delete x.legs; }),
    "step without duration": cut((x) => { delete stepsOf(x)[0].staticDuration; }),
    "drive step inside": cut((x) => { stepsOf(x)[0].travelMode = "DRIVE"; }),
    "bad arrival time": cut((x) => { stepsOf(x)[2].transitDetails.stopDetails.arrivalTime = "soon"; }),
    "missing line": cut((x) => { stepsOf(x)[2].transitDetails.transitLine = {}; }),
    "markup-only stop name": cut((x) => { stepsOf(x)[2].transitDetails.stopDetails.departureStop.name = "<br/>"; }),
    "missing transitDetails": cut((x) => { delete stepsOf(x)[2].transitDetails; }),
  };
  let n = 0;
  for (const [label, body] of Object.entries(bad)) {
    const st = installFetch({ routes: () => jsonRes(body) });
    expectHandoff(await call(req({ ip: "203.0.113." + (150 + n++), body: transitBody() }), envFull()), "unavailable", label);
    assert.equal(st.rt().length, 1, label + ": exactly one Routes call");
  }
});

test("transit: a stop is refused (400) and nothing goes out; same caps count transit trips", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  const env = envFull();
  const r = await call(req({ ip: "203.0.113.170", body: transitBody({ from: FROM_PT, stop: STOP_PT }) }), env);
  assert.equal(r.status, 400);
  assert.equal(st.calls.length, 0);
  assert.equal(env.DB.calls.length, 0);
  for (let i = 0; i < 10; i++) assert.equal((await call(req({ ip: "203.0.113.171", body: transitBody() }), env)).json.status, "ok");
  expectHandoff(await call(req({ ip: "203.0.113.171", body: transitBody() }), env), "limit", "11th transit trip");
  assert.equal(env.DB.n("all", "", "2026-12-10"), 10);
});

test("transit: R90, Google text and times never reach D1 or the console", async () => {
  at("2026-12-10T18:00:00Z");
  const before = CONSOLE.length;
  installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  const env = envFull();
  await call(req({ ip: "203.0.113.172", body: transitBody() }), env);
  const seen = JSON.stringify([env.DB.calls, env.DB.rows(), CONSOLE.slice(before).map((e) => e.args.map(String))]);
  for (const x of ["Example Exchange", "Example Park", "Example Express", "18:05", "18:30", "1500s", "95"]) {
    assert.ok(!seen.includes(x), "Google value in D1 or console: " + x);
  }
});

// =====================================================================================================
// LEG-2 F4 (agency attribution, obligation R3) and R4 (circuit breaker)
// =====================================================================================================
test("R3/F4: the transit field mask asks for agencies.name and agencies.uri and nothing else new", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  await call(req({ body: transitBody() }), envFull());
  const mask = st.rt()[0].headers["x-goog-fieldmask"].split(",");
  assert.ok(mask.includes("routes.legs.steps.transitDetails.transitLine.agencies.name"));
  assert.ok(mask.includes("routes.legs.steps.transitDetails.transitLine.agencies.uri"));
  assert.ok(!mask.includes("*") && mask.every((f) => f.startsWith("routes.")), "no wildcard");
  // Drive, walk and bike masks do not ask for agencies.
  for (const mode of ["drive", "walk", "bike"]) {
    const s2 = installFetch();
    await call(req({ body: tripBody({ mode }) }), envFull());
    assert.ok(!/agencies/.test(s2.rt()[0].headers["x-goog-fieldmask"]), mode + " mask must not name agencies");
  }
});

test("F4/C6/C8: agencies come back unchanged (whitespace tidied), links only when plain https, none dropped for count", async () => {
  at("2026-12-10T18:00:00Z");
  const route = TRANSIT_ROUTE();
  route.routes[0].legs[0].steps[2].transitDetails.transitLine.agencies = [
    { name: "  A & B   Transit ", uri: "https://transit.example.test/agency?x=1" },
    { name: "Plain Http Agency", uri: "http://transit.example.test/x" },
    { name: "Script Agency", uri: "javascript:alert(1)" },
    { name: "Fourth Agency", uri: "https://user" + String.fromCharCode(58) + "pw" + String.fromCharCode(64) + "transit.example.test/" },
    { name: 5, uri: "https://five.example.test/" },   // not text: nothing to show, skipped
    { name: "   ", uri: "https://six.example.test/" }, // blank: skipped
    { uri: "https://seven.example.test/" },            // missing: skipped
    { name: "Fifth Agency", uri: "https://four.example.test/" },
  ];
  installFetch({ routes: () => jsonRes(route) });
  const r = await call(req({ body: transitBody() }), envFull());
  assert.equal(r.json.status, "ok");
  assert.deepEqual(r.json.agencies, [
    { name: "A & B Transit", uri: "https://transit.example.test/agency?x=1" },
    { name: "Plain Http Agency" },
    { name: "Script Agency" },
    { name: "Fourth Agency" },
    { name: "Fifth Agency", uri: "https://four.example.test/" },
  ]);
  assert.ok(!/javascript|http:\/\/|user:pw/.test(r.body), "unsafe link in the answer: " + r.body);
});

test("C6(c)/C8: an agency name that is present but refused ('<', '>', a control character) is a hand-off, not skipped", async () => {
  at("2026-12-10T18:00:00Z");
  for (const bad of ["<b>Example Transit</b>", "Route > 5", "Name\u0007bell", "<script>evil()</script>"]) {
    const route = TRANSIT_ROUTE();
    route.routes[0].legs[0].steps[2].transitDetails.transitLine.agencies = [{ name: "Good Agency" }, { name: bad }];
    installFetch({ routes: () => jsonRes(route) });
    const r = await call(req({ body: transitBody() }), envFull());
    assert.equal(r.json.status, "handoff", JSON.stringify(bad) + " " + r.body);
    assert.ok(!/Good Agency|evil/.test(r.body), r.body);
  }
});

test("F4: unsafe links of every kind are dropped, the name is kept", async () => {
  const { agencyList } = await imp("functions/_lib/trip.js");
  for (const uri of ["http://a.example.test/", "/" + "/a.example.test/", "ftp://a.example.test/", "data:text/html,x", "javascript:alert(1)", "https://u" + String.fromCharCode(58) + "p" + String.fromCharCode(64) + "a.example.test/",
    "https://a.example.test/ x", "https://a.example.test/\u0000", "https://a.example.test/" + "x".repeat(250), "HTTPS ://a.example.test", "", null, 5, {}]) {
    assert.deepEqual(agencyList([{ name: "Name", uri }]), [{ name: "Name" }], JSON.stringify(uri));
  }
  assert.deepEqual(agencyList([{ name: "Name", uri: "https://a.example.test/path" }]), [{ name: "Name", uri: "https://a.example.test/path" }]);
  assert.deepEqual(agencyList([{ name: "", uri: "https://a.example.test/" }, { name: "  ", uri: "https://a.example.test/" }, { uri: "https://a.example.test/" }, { name: 5 }, null, "x"]), []);
  assert.deepEqual(agencyList(undefined), []);
  assert.equal(agencyList("x"), null); // not a list: malformed
});

test("C6: no 3-agency cap (ten are kept, an eleventh makes the list malformed), no name cutting, an over-long name is malformed", async () => {
  const { agencyList, MAX_AGENCIES, MAX_AGENCY_NAME } = await imp("functions/_lib/trip.js");
  assert.equal(MAX_AGENCIES, 10);
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ name: "Agency " + i }));
  assert.equal(agencyList(mk(4)).length, 4);
  assert.equal(agencyList(mk(10)).length, 10);
  assert.deepEqual(agencyList(mk(10)).map((a) => a.name), mk(10).map((a) => a.name));
  assert.equal(agencyList(mk(11)), null);
  const exactly = "A".repeat(MAX_AGENCY_NAME);
  assert.deepEqual(agencyList([{ name: exactly }]), [{ name: exactly }]); // 80 characters kept whole
  assert.equal(agencyList([{ name: exactly + "B" }]), null);               // 81: refused, never cut
  assert.equal(agencyList([{ name: "Fine" }, { name: "B".repeat(200) }]), null);
});

test("C6: an over-long agency name sends the visitor to the hand-off, not a shortened name", async () => {
  at("2026-12-10T18:00:00Z");
  const route = TRANSIT_ROUTE();
  route.routes[0].legs[0].steps[2].transitDetails.transitLine.agencies = [{ name: "Example Transit" }, { name: "N".repeat(81), uri: "https://n.example.test/" }];
  installFetch({ routes: () => jsonRes(route) });
  const r = await call(req({ body: transitBody() }), envFull());
  assert.equal(r.json.status, "handoff", r.body);
  assert.ok(!/NNNN|agencies/.test(r.body), r.body);
});

test("F4: no agencies in Google's answer means no agencies key in ours", async () => {
  at("2026-12-10T18:00:00Z");
  installFetch({ routes: () => jsonRes(TRANSIT_ROUTE()) });
  const r = await call(req({ body: transitBody() }), envFull());
  assert.equal("agencies" in r.json, false);
});

const BREAKER_ANSWERS = [
  ["403", () => jsonRes({ error: { code: 403, status: "PERMISSION_DENIED", message: "zqxupstream" } }, 403), 403],
  ["429", () => jsonRes({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, 429), 429],
  ["429 with no body", () => new Response("", { status: 429 }), 429],
  ["RESOURCE_EXHAUSTED on a 503", () => jsonRes({ error: { code: 503, status: "RESOURCE_EXHAUSTED", message: "zqxupstream" } }, 503), "RESOURCE_EXHAUSTED"],
];
for (const [label, answer, code] of BREAKER_ANSWERS) {
  test("R4: Routes " + label + " turns trip times off for the rest of the Pacific day and logs an alert with the status code only", async () => {
    at("2026-12-10T18:00:00Z");
    const before = CONSOLE.length;
    const env = envFull();
    const st = installFetch({ routes: answer });
    expectHandoff(await call(req({ ip: "203.0.113.181" }), env), "paused", label + " first call");
    assert.equal(st.rt().length, 1, "one Routes call, no retry");
    assert.equal(env.DB.n("halt", "", "2026-12-10"), 1, "halt row written for today's Pacific day");
    const alerts = CONSOLE.slice(before).filter((e) => e.k === "error").map((e) => e.args.map(String).join(" "));
    assert.equal(alerts.length, 1, JSON.stringify(alerts));
    assert.equal(alerts[0], code === "RESOURCE_EXHAUSTED" ? "ALERT breaker open: Routes RESOURCE_EXHAUSTED, trip times off until midnight" : "ALERT breaker open: Google Routes answered " + code + ", trip times off until midnight");
    assert.ok(!alerts[0].includes("zqxupstream") && !alerts[0].includes("203.0.113.181") && !alerts[0].includes(ADDR));
    // Later the same day: another visitor gets the paused hand-off; Siteverify and Routes are never called.
    const st2 = installFetch();
    expectHandoff(await call(req({ ip: "203.0.113.182" }), env), "paused", label + " second visitor");
    assert.equal(st2.calls.length, 0, "no outbound call while the breaker is open");
    assert.equal(countWrites(env.DB).filter((c) => /halt/.test(c.sql)).length, 1, "no second halt write");
    // Pacific 23:59 the same day: still off.
    at("2026-12-11T06:59:00Z");
    const st3 = installFetch();
    expectHandoff(await call(req({ ip: "203.0.113.183" }), env), "paused", label + " at 23:59 Pacific");
    assert.equal(st3.calls.length, 0);
    // Pacific midnight has passed: trip times work again.
    at("2026-12-11T07:01:00Z");
    installFetch();
    const back = await call(req({ ip: "203.0.113.184" }), env);
    assert.equal(back.json.status, "ok", label + " next Pacific day");
  });
}

test("R4: other failures do not open the breaker (500, bad JSON, 404 NOT_FOUND, 400, a Siteverify failure)", async () => {
  at("2026-12-10T18:00:00Z");
  const env = envFull();
  for (const answer of [() => jsonRes({ error: { code: 500 } }, 500), () => jsonRes("not json"), () => jsonRes({ error: { code: 400, status: "INVALID_ARGUMENT" } }, 400),
    () => notFound("x"), () => jsonRes({ error: { code: 401, status: "UNAUTHENTICATED" } }, 401)]) {
    installFetch({ routes: answer });
    const r = await call(req({ ip: "203.0.113.185" }), env);
    assert.notEqual(r.json && r.json.reason, "paused");
  }
  assert.equal(env.DB.rows().filter((x) => x.scope === "halt").length, 0);
  installFetch({ verify: () => jsonRes({ success: false }) });
  expectHandoff(await call(req({ ip: "203.0.113.186" }), env), "verify", "Siteverify failure");
  assert.equal(env.DB.rows().filter((x) => x.scope === "halt").length, 0);
});

test("R4: an open breaker is read from D1 first; if D1 cannot answer, the hand-off is unavailable and nothing is sent out", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  const env = envFull({ DB: new BrokenD1("exec") });
  expectHandoff(await call(req({ ip: "203.0.113.187" }), env), "unavailable", "broken D1");
  assert.equal(st.calls.length, 0);
});

test("R4: the halt row is a fixed statement with only the Pacific day bound, and holds no visitor data", async () => {
  at("2026-12-10T18:00:00Z");
  const env = envFull();
  installFetch({ routes: BREAKER_ANSWERS[0][1] });
  await call(req({ ip: "203.0.113.188" }), env);
  const halts = env.DB.calls.filter((c) => /halt/.test(c.sql));
  assert.equal(halts.length, 2, "one read, one write");
  for (const c of halts) assert.deepEqual(c.binds, ["2026-12-10"]);
  assert.deepEqual(env.DB.rows().filter((x) => x.scope === "halt"), [{ scope: "halt", key: "", day: "2026-12-10", n: 1 }]);
});

// =====================================================================================================
// Europe gate (LEG-4 section 2, D1-EU): the EEA, Switzerland and the UK get the Google Maps hand-off before anything else runs
// =====================================================================================================
const EUROPE_BASE = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "CH", "GB"];
// C9 (Legal LEG-2026-12-10-5): EU territory under its own codes, ISO reserved codes, unplaceable and Tor. Round 8 adds GI, IM, JE, GG (U approved).
const EUROPE_C9 = ["GP", "MQ", "GF", "RE", "YT", "MF", "AX", "IC", "EA", "XX", "T1", "GI", "IM", "JE", "GG"];
const EUROPE = EUROPE_BASE.concat(EUROPE_C9);
test("D1-EU: the list is the EU 27 + IS, LI, NO + CH, GB + the C9 codes + GI, IM, JE, GG and nothing else", async () => {
  const lib = await imp("functions/_lib/trip.js");
  assert.equal(EUROPE.length, 47);
  assert.deepEqual([...lib.EUROPE_GATE_COUNTRIES].sort(), [...EUROPE].sort());
});
test("D1-EU: every listed country gets the hand-off with zero fetches, no Turnstile, no count, nothing saved", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of EUROPE) {
    const st = installFetch();
    const env = envFull();
    const r = await call(req({ ip: "203.0.113.200", cf: { country: c } }), env);
    expectHandoff(r, "region", c);
    assertReads(r, c);
    assert.equal(st.calls.length, 0, c + ": fetches");
    assert.deepEqual(env.DB.rows(), [], c + ": rows");
    assert.ok(!r.body.includes('"' + c + '"') && !JSON.stringify(r.headers).includes(c), c + ": the country is not echoed");
  }
});
test("D1-EU: a lower-case code is treated the same; the gate runs even when the kill switch is on and D1 is missing", async () => {
  at("2026-12-10T18:00:00Z");
  const st = installFetch();
  expectHandoff(await call(req({ cf: { country: "de" } }), envFull({ DB: undefined })), "region", "de");
  assert.equal(st.calls.length, 0);
});
test("D1-EU: Canada, the US and others proceed as normal", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of ["CA", "US", "AU", "JP", "ZZ"]) {
    const st = installFetch();
    const r = await call(req({ ip: "203.0.113.201", cf: { country: c } }), envFull());
    expectOk(r, c);
    assert.equal(st.sv().length, 1, c);
    assert.equal(st.rt().length, 1, c);
  }
});
test("C9 (flips old test 80): a missing country (no cf object, empty cf, empty or non-string country) is gated", async () => {
  at("2026-12-10T18:00:00Z");
  let n = 0;
  for (const cf of [null, {}, { country: "" }, { country: 7 }, { country: null }]) {
    const st = installFetch();
    const r = await call(req({ ip: "203.0.113." + (210 + n++), cf }), envFull());
    expectHandoff(r, "region", JSON.stringify(cf));
    assert.equal(st.calls.length, 0, JSON.stringify(cf));
  }
});
test("C9: cf.isEUCountry === \"1\" gates any country; \"0\", other values and a number do not", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of ["CA", "US", "ZZ", "SM"]) {
    const st = installFetch();
    expectHandoff(await call(req({ ip: "203.0.113.230", cf: { country: c, isEUCountry: "1" } }), envFull()), "region", c);
    assert.equal(st.calls.length, 0, c);
  }
  for (const v of ["0", "", 1, true, undefined]) {
    const st = installFetch();
    expectOk(await call(req({ ip: "203.0.113.231", cf: { country: "CA", isEUCountry: v } }), envFull()), "isEUCountry " + String(v));
    assert.equal(st.rt().length, 1);
  }
});
test("Round 8: GI, IM, JE and GG are gated (U approved); other non-EEA places proceed", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of ["GI", "IM", "JE", "GG"]) {
    const st = installFetch();
    expectHandoff(await call(req({ ip: "203.0.113.232", cf: { country: c } }), envFull()), "region", c);
    assert.equal(st.calls.length, 0, c);
  }
  for (const c of ["AD", "MC", "SM", "VA", "FO", "GL", "SJ"]) {
    const st = installFetch();
    expectOk(await call(req({ ip: "203.0.113.233", cf: { country: c } }), envFull()), c);
    assert.equal(st.rt().length, 1, c);
  }
});
// C11 (Legal LEG-2026-12-11-7 gap 4): territories where Google's terms bar distribution get the same region hand-off, before anything else.
test("C11: CN, CU, IR, KP, SY and VN are handed off with zero fetches, no count, nothing saved", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of ["CN", "CU", "IR", "KP", "SY", "VN", "cn"]) {
    const st = installFetch();
    const env = envFull();
    const r = await call(req({ ip: "203.0.113.240", cf: { country: c } }), env);
    expectHandoff(r, "region", c);
    assertReads(r, c);
    assert.equal(st.calls.length, 0, c);
    assert.deepEqual(env.DB.rows(), [], c);
  }
});
test("C11: UA and RU with regionCode 43, 40, 14 or 09 are handed off; each case", async () => {
  at("2026-12-10T18:00:00Z");
  for (const c of ["UA", "RU"]) {
    for (const rc of ["43", "40", "14", "09"]) {
      const st = installFetch();
      const env = envFull();
      const r = await call(req({ ip: "203.0.113.241", cf: { country: c, regionCode: rc } }), env);
      expectHandoff(r, "region", c + " " + rc);
      assertReads(r, c + " " + rc);
      assert.equal(st.calls.length, 0, c + " " + rc);
      assert.deepEqual(env.DB.rows(), [], c + " " + rc);
    }
  }
});
test("C11: other UA and RU regions, a missing or non-string regionCode, and regionCode in other countries proceed", async () => {
  at("2026-12-10T18:00:00Z");
  let n = 0;
  for (const cf of [{ country: "UA", regionCode: "30" }, { country: "RU", regionCode: "MOW" }, { country: "UA" }, { country: "RU", regionCode: 43 },
    { country: "RU", regionCode: "" }, { country: "CA", regionCode: "43" }, { country: "US", regionCode: "14" }, { country: "CA", regionCode: "BC" }]) {
    const st = installFetch();
    expectOk(await call(req({ ip: "203.0.113." + (150 + n++), cf }), envFull()), JSON.stringify(cf));
    assert.equal(st.rt().length, 1, JSON.stringify(cf));
  }
});
test("D1-EU: the country is never stored or logged (the repo's static test also bans console output with a variable)", async () => {
  const src = fs.readFileSync(path.join(ROOT, "functions", "_lib", "trip.js"), "utf8");
  assert.equal((src.match(/\bcountry\b/g) || []).filter(Boolean).length > 0, true);
  assert.ok(!/console\.[a-z]+\([^)]*country/.test(src), "country in a console call");
  assert.ok(!/bind\([^)]*country/.test(src), "country bound into a database statement");
});

test("outbound: every call in the whole run went only to Siteverify or Routes", () => {
  assert.ok(ALL_CALLS.length > 100, "too few outbound calls recorded");
  assert.deepEqual([...new Set(ALL_CALLS.map((c) => c.url))].filter((u) => u !== SITEVERIFY && u !== ROUTES), []);
});

test("R90: the Cache API was never touched in the whole run", () => {
  // positive control: the recorder sees an access
  const n = CACHE_TOUCH.length;
  void globalThis.caches.probe;
  assert.equal(CACHE_TOUCH.length, n + 1);
  CACHE_TOUCH.pop();
  assert.deepEqual(CACHE_TOUCH, []);
});
test("gap 8: the file-top fetch stub throws for any URL a test has not stubbed", async () => {
  await assert.rejects(() => FILE_TOP_FETCH(["https:", "", "unstubbed.invalid", "x"].join("/")), /blocked: unstubbed fetch/);
  await assert.rejects(() => FILE_TOP_FETCH({ url: ["https:", "", "unstubbed.invalid", "y"].join("/") }), /blocked: unstubbed fetch/);
});

test("no start area: no race without coordinates is in RACE_PLACES, so the trip Function can never be pointed at it", async () => {
  const { places } = await need();
  const none = races2027().filter((r) => !r.start_coords);
  assert.equal(none.length, 56);
  for (const r of none) assert.ok(!Object.prototype.hasOwnProperty.call(places.RACE_PLACES, r.id), r.id);
  assert.equal(Object.keys(places.RACE_PLACES).length, races2027().length - 56);
});
