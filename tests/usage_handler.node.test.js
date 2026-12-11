// Gate 11 launch prep, written test-first (Quality): the "Report a wrong fact" and usage-count Functions, and the
// one client module that may call fetch. Node built-ins only (node:test, node:assert, node:vm, node:fs, node:os,
// node:path, node:url); no install, no network, no Cloudflare (R8, R33, R37). Run from the repo root:
//   node --test tests/usage_handler.node.test.js
//
// How the handlers run: server/functions/ is copied into a temp folder next to a temp package.json {"type":"module"} (the
// repo itself never gets a manifest, B1), then imported. Each request goes through a Pages-like dispatcher: the
// method-specific export (onRequestPost, ...) if there is one, otherwise onRequest. The handler gets a context
// { request, env, params, data, waitUntil, next } where env holds only a fake D1 binding DB (no variables, S8).
//
// The fake request offers: method, url, headers (get, has, forEach, entries, keys, values, iteration), body (a
// ReadableStream), bodyUsed, text(), json(), arrayBuffer(), clone(). Every header read is logged by name, and reading
// request.cf is logged too, so S5 ("reads only Origin, Sec-Fetch-Site, Content-Type and Content-Length") is checked
// on behaviour, not only by the static scan in tests/test_launch_prep.py.
//
// The fake DB records every executed statement (sql, bound values). It cannot run SQL, so the cap arithmetic itself
// (n stops at the cap) is checked statically (capped WHERE clause) and live on a preview; here "capped" mode makes
// every write report 0 changes and every read report a huge count, and the response must not change (A8).
//
// Contract choices (where the Engineer's design and the Security requirements differ, the Security one is encoded):
//   - endpoints and bodies follow the design: POST /api/report {"race","choice"} and POST /api/event {"event"}
//   - the cap is invisible: 204 whether the count rose or not (Security A8; the design said 429)
//   - Origin must equal the request's own origin AND Sec-Fetch-Site must be same-origin (Security A5)
//   - no environment variable: env = { DB } only must work; no DB binding = kill switch, 503 (Security S8; the
//     design's USAGE_ENABLED variable is dropped)
//   - the client module is prototype/send.js (Security S2; the design said usage.js), global OTR_USAGE with
//     track(name) and report(raceId, choice) (design)
//   - every response carries the S4 headers, has an empty body, sets no cookie and no CORS header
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
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "https://races.example.test"; // synthetic host (.test is reserved); the real hostname is never in the repo
const S4 = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
};
const ALLOWED_HEADER_READS = new Set(["origin", "sec-fetch-site", "content-type", "content-length"]);
// Amended S2 (F11B-0): the client sends referrerPolicy "strict-origin" so the browser sends the real Origin. The
// browser then also sends a Referer (origin only); the Function never reads it (S5).
// Gate 11 round 3 (F11B-13, proposed R64): the allowlist holds only the 11 names this release can send. The two
// postal-search names come back with postal search and its own review; until then the server must refuse them.
const EVENTS = ["site_open", "race_open", "search_text_used", "filter_surface_used", "plan_shown", "calendar_download",
  "directions_open", "organiser_link_click", "registration_link_click", "report_opened", "plans_cleared"];
const NOT_SHIPPED_EVENTS = ["search_postal_used", "postal_no_match"];
const CHOICES = ["date", "start_time", "distance", "start_area", "registration_link", "organiser_link", "surface"];
const BODY_REJECT = [400, 413, 415];

// ---------- public race ids, read from the committed data file ----------
function publicIds() {
  const box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "prototype", "data", "races.public.js"), "utf8"), box);
  return box.window.OTR_PUBLIC_RACES.map((r) => r.id);
}
const IDS = publicIds();
const RACE = IDS[0];

// ---------- load the Functions from a temp copy ----------
let mods = null;
let loadError = null;
let tmpDir = null; // removed after the run (F11B-7)
test.after(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});
async function loadFunctions() {
  if (mods || loadError) return mods;
  try {
    const src = path.join(ROOT, "server", "functions");
    if (!fs.existsSync(src)) throw new Error("server/functions/ does not exist");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "otr-fn-"));
    tmpDir = tmp;
    fs.cpSync(src, path.join(tmp, "functions"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ type: "module" }));
    const imp = (rel) => import(pathToFileURL(path.join(tmp, "functions", rel)).href);
    mods = { report: await imp("api/report.js"), event: await imp("api/event.js"), spec: await imp("_lib/spec.js") };
  } catch (e) {
    loadError = e;
  }
  return mods;
}
async function need() {
  const m = await loadFunctions();
  if (!m) throw new Error("could not load server/functions/: " + (loadError && loadError.message));
  return m;
}

// ---------- fakes ----------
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

function fakeRequest({ method = "POST", url = ORIGIN + "/api/report", headers = {}, body = "" } = {}, log) {
  const bytes = Buffer.from(body, "utf8");
  let used = false;
  const take = () => {
    if (used) throw new TypeError("body already used");
    used = true;
    return bytes;
  };
  const req = {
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
      return fakeRequest({ method, url, headers, body }, log);
    },
    get cf() {
      log.push("*cf*");
      return { country: "ZZ", asn: 64496, city: "Exampleville" };
    },
    get referrer() {
      log.push("*referrer*");
      return ORIGIN + "/";
    },
  };
  return req;
}

class FakeDB {
  constructor(mode) {
    this.mode = mode || "ok"; // ok | capped | throw
    this.calls = [];
  }
  prepare(sql) {
    const db = this;
    const make = (binds) => ({
      sql,
      binds,
      bind: (...a) => make(a),
      run: async () => db.exec1(sql, binds, "run"),
      first: async () => db.exec1(sql, binds, "first"),
      all: async () => db.exec1(sql, binds, "all"),
      raw: async () => db.exec1(sql, binds, "raw"),
    });
    return make([]);
  }
  async batch(stmts) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  async exec(sql) {
    return this.exec1(sql, [], "exec");
  }
  exec1(sql, binds, how) {
    this.calls.push({ sql, binds, how });
    if (this.mode === "throw") throw new Error("D1_ERROR: synthetic failure");
    const big = this.mode === "capped" ? 1e9 : 0;
    const row = new Proxy({}, { get: (t, p) => (typeof p === "string" ? big : undefined) });
    if (how === "first") return row;
    if (how === "raw") return [[big]];
    return { success: true, results: how === "all" ? [row] : [], meta: { changes: this.mode === "capped" ? 0 : 1, rows_written: this.mode === "capped" ? 0 : 1 } };
  }
}

const METHOD_EXPORT = { GET: "onRequestGet", POST: "onRequestPost", PUT: "onRequestPut", DELETE: "onRequestDelete", OPTIONS: "onRequestOptions", HEAD: "onRequestHead", PATCH: "onRequestPatch" };

// Runs one request through a module the way Pages would. Returns { status, headers, body, log, db }.
async function call(mod, opts, env) {
  const log = [];
  const request = fakeRequest(opts, log);
  const db = env && "DB" in env ? env.DB : undefined;
  const ctx = { request, env: env || {}, params: {}, data: {}, waitUntil() {}, next() { throw new Error("next() must not be called"); }, functionPath: new URL(request.url).pathname };
  const h = mod[METHOD_EXPORT[request.method]] || mod.onRequest;
  assert.equal(typeof h, "function", "no handler for " + request.method + " (export onRequest for the 405 path)");
  const res = await h(ctx);
  assert.ok(res && typeof res.status === "number", "handler did not return a Response");
  const headers = {};
  res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  const body = await res.text();
  return { status: res.status, headers, body, log, db };
}

const json = (o) => JSON.stringify(o);
function base(kind, over) {
  const body = kind === "report" ? json({ race: RACE, choice: "date" }) : json({ event: "site_open" });
  return Object.assign(
    {
      method: "POST",
      url: ORIGIN + (kind === "report" ? "/api/report" : "/api/event"),
      headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) },
      body,
    },
    over || {},
  );
}
function withBody(kind, body, extraHeaders) {
  const b = base(kind, { body });
  b.headers = Object.assign({}, b.headers, { "Content-Length": String(Buffer.byteLength(body)) }, extraHeaders || {});
  return b;
}
function withHeaders(kind, change) {
  const b = base(kind);
  const h = Object.assign({}, b.headers);
  for (const [k, v] of Object.entries(change)) {
    if (v === null) delete h[k];
    else h[k] = v;
  }
  b.headers = h;
  return b;
}

function assertS4(r, label) {
  for (const [k, v] of Object.entries(S4)) assert.equal(r.headers[k], v, label + ": header " + k);
  assert.equal(r.headers["set-cookie"], undefined, label + ": Set-Cookie");
  assert.deepEqual(Object.keys(r.headers).filter((k) => k.startsWith("access-control-")), [], label + ": CORS headers");
}
function assertReads(r, label) {
  const bad = [...new Set(r.log)].filter((n) => !ALLOWED_HEADER_READS.has(n));
  assert.deepEqual(bad, [], label + ": read headers or fields outside Origin, Sec-Fetch-Site, Content-Type, Content-Length (S5)");
}
function writes(db) {
  return db.calls.filter((c) => /\b(insert|update|replace)\b/i.test(c.sql));
}

// ---------- the rejection table (S12 fuzz list plus the design's cases) ----------
const big = (kind) => {
  const core = kind === "report" ? json({ race: RACE, choice: "date" }) : json({ event: "site_open" });
  return core + " ".repeat(257 - Buffer.byteLength(core)); // valid JSON, 257 bytes
};
function rejectCases(kind) {
  const k1 = kind === "report" ? "race" : "event";
  const good = kind === "report" ? { race: RACE, choice: "date" } : { event: "site_open" };
  const C = [];
  const add = (name, opts, statuses) => C.push({ name: kind + ": " + name, opts, statuses });
  add("extra key", withBody(kind, json(Object.assign({}, good, { x: 1 }))), BODY_REJECT);
  add("extra key carrying a parameter", withBody(kind, json(Object.assign({}, good, kind === "report" ? { note: "free text" } : { race: RACE }))), BODY_REJECT);
  add("missing key", withBody(kind, kind === "report" ? json({ race: RACE }) : json({})), BODY_REJECT);
  add("unknown key instead of a known one", withBody(kind, kind === "report" ? json({ race: RACE, reason: "date" }) : json({ name: "site_open" })), BODY_REJECT);
  add("duplicate key", withBody(kind, kind === "report" ? '{"race":"' + RACE + '","choice":"date","choice":"surface"}' : '{"event":"site_open","event":"race_open"}'), BODY_REJECT);
  add("wrong type (number)", withBody(kind, json(Object.assign({}, good, { [k1]: 5 }))), BODY_REJECT);
  add("wrong type (null)", withBody(kind, json(Object.assign({}, good, { [k1]: null }))), BODY_REJECT);
  add("wrong type (array value)", withBody(kind, json(Object.assign({}, good, { [k1]: [good[k1]] }))), BODY_REJECT);
  add("array body", withBody(kind, json([good])), BODY_REJECT);
  add("null body", withBody(kind, "null"), BODY_REJECT);
  add("string body", withBody(kind, json("site_open")), BODY_REJECT);
  add("not JSON", withBody(kind, k1 + "=" + good[k1]), BODY_REJECT);
  add("empty body", withBody(kind, ""), BODY_REJECT);
  add("script in a field", withBody(kind, json(Object.assign({}, good, { [k1]: "<script>alert(1)</script>" }))), BODY_REJECT);
  add("HTML in a field", withBody(kind, json(Object.assign({}, good, { [k1]: '<img src=x onerror="alert(1)">' }))), BODY_REJECT);
  add("257 bytes", withBody(kind, big(kind)), BODY_REJECT);
  add("body larger than its Content-Length says", withBody(kind, big(kind), { "Content-Length": "40" }), BODY_REJECT);
  add("over-size body with no Content-Length", (() => { const b = withBody(kind, big(kind)); delete b.headers["Content-Length"]; return b; })(), BODY_REJECT);
  add("query string", base(kind, { url: ORIGIN + "/api/" + kind + "?x=1" }), BODY_REJECT);
  add("Content-Type text/plain", withHeaders(kind, { "Content-Type": "text/plain" }), BODY_REJECT);
  add("Content-Type form", withHeaders(kind, { "Content-Type": "application/x-www-form-urlencoded" }), BODY_REJECT);
  add("Content-Type missing", withHeaders(kind, { "Content-Type": null }), BODY_REJECT);
  add("Origin missing", withHeaders(kind, { Origin: null }), [403]);
  add("Origin foreign", withHeaders(kind, { Origin: "https://evil.example.test" }), [403]);
  add("Origin same host over http", withHeaders(kind, { Origin: "http://races.example.test" }), [403]);
  add("Origin sub-domain lookalike", withHeaders(kind, { Origin: "https://races.example.test.evil.example" }), [403]);
  add("Origin null", withHeaders(kind, { Origin: "null" }), [403]);
  add("Sec-Fetch-Site missing", withHeaders(kind, { "Sec-Fetch-Site": null }), [403]);
  add("Sec-Fetch-Site cross-site", withHeaders(kind, { "Sec-Fetch-Site": "cross-site" }), [403]);
  add("Sec-Fetch-Site same-site", withHeaders(kind, { "Sec-Fetch-Site": "same-site" }), [403]);
  add("Sec-Fetch-Site none", withHeaders(kind, { "Sec-Fetch-Site": "none" }), [403]);
  for (const m of ["GET", "OPTIONS", "PUT", "DELETE", "PATCH", "HEAD"]) add(m, base(kind, { method: m, body: "" }), [405]);
  if (kind === "report") {
    add("race id with capitals", withBody(kind, json({ race: RACE.toUpperCase(), choice: "date" })), BODY_REJECT);
    add("race id path climb", withBody(kind, json({ race: "../" + RACE, choice: "date" })), BODY_REJECT);
    add("race id 81 characters", withBody(kind, json({ race: "a".repeat(81), choice: "date" })), BODY_REJECT);
    add("well-formed race id that is not published", withBody(kind, json({ race: "synthetic-unpublished-race-2027", choice: "date" })), BODY_REJECT);
    add("unknown choice", withBody(kind, json({ race: RACE, choice: "price" })), BODY_REJECT);
    add("choice with different case", withBody(kind, json({ race: RACE, choice: "Date" })), BODY_REJECT);
  } else {
    add("unknown event", withBody(kind, json({ event: "page_scroll" })), BODY_REJECT);
    add("event with different case", withBody(kind, json({ event: "Site_Open" })), BODY_REJECT);
    add("event with a suffix", withBody(kind, json({ event: "site_open:" + RACE })), BODY_REJECT);
    // F11B-13 / R64: names for a feature that hasn't shipped are refused like any unknown name.
    for (const name of NOT_SHIPPED_EVENTS) add("postal-search event not in this release (" + name + ")", withBody(kind, json({ event: name })), BODY_REJECT);
  }
  return C;
}

// ---------- spec and client lists ----------
test("functions load (report.js, event.js, _lib/spec.js)", async () => {
  await need();
});

test("spec: the 11 event names this release can send, in order (R64)", async () => {
  const { spec } = await need();
  assert.deepEqual(spec.SPEC.events, EVENTS);
});

test("spec: the 7 report choices of the design, in order", async () => {
  const { spec } = await need();
  assert.deepEqual(spec.SPEC.choices, CHOICES);
});

test("client lists in config.js mirror the server spec (events, choices) and hiddenRaceIds is an empty array", async () => {
  const { spec } = await need();
  const box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "prototype", "config.js"), "utf8"), box);
  const C = box.window.OTR_CONFIG;
  assert.ok(C.usage && typeof C.usage === "object", "config.js has no usage block");
  assert.equal(typeof C.usage.enabled, "boolean", "usage.enabled must be a boolean (client kill switch)");
  assert.deepEqual([...C.usage.events], spec.SPEC.events);
  assert.deepEqual([...C.usage.choices].map((c) => (c && typeof c === "object" ? c.key : c)), spec.SPEC.choices);
  for (const c of C.usage.choices) if (c && typeof c === "object") assert.ok(typeof c.label === "string" && c.label.length > 0, "choice label");
  assert.ok(Array.isArray(C.hiddenRaceIds), "hiddenRaceIds must be an array");
  assert.equal(C.hiddenRaceIds.length, 0, "the committed hiddenRaceIds list is empty");
});

// ---------- accepted requests ----------
test("report: a valid report returns 204, empty body, S4 headers, one capped write of allowlisted values", async () => {
  const { report } = await need();
  const db = new FakeDB();
  const r = await call(report, base("report"), { DB: db });
  assert.equal(r.status, 204);
  assert.equal(r.body, "");
  assertS4(r, "valid report");
  assertReads(r, "valid report");
  assert.ok(writes(db).length >= 1, "no write executed");
  for (const c of db.calls) {
    for (const v of c.binds) {
      const ok = typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && (v === RACE || v === "date" || v === "report" || v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v));
      assert.ok(ok, "bound value outside the allowlist: " + JSON.stringify(v));
    }
  }
});

test("report: each of the 7 choices is accepted", async () => {
  const { report } = await need();
  for (const choice of CHOICES) {
    const r = await call(report, withBody("report", json({ race: RACE, choice })), { DB: new FakeDB() });
    assert.equal(r.status, 204, choice);
  }
});

test("report: every published race id is accepted (the compiled id list matches the data)", async () => {
  const { report } = await need();
  for (const race of IDS) {
    const r = await call(report, withBody("report", json({ race, choice: "date" })), { DB: new FakeDB() });
    assert.equal(r.status, 204, race);
  }
});

test("report: Content-Type with a charset parameter is accepted", async () => {
  const { report } = await need();
  const r = await call(report, withHeaders("report", { "Content-Type": "application/json; charset=utf-8" }), { DB: new FakeDB() });
  assert.equal(r.status, 204);
});

test("event: each of the 11 events returns 204 with an empty body and one write", async () => {
  const { event } = await need();
  for (const name of EVENTS) {
    const db = new FakeDB();
    const r = await call(event, withBody("event", json({ event: name })), { DB: db });
    assert.equal(r.status, 204, name);
    assert.equal(r.body, "", name);
    assertS4(r, name);
    assertReads(r, name);
    assert.ok(writes(db).length >= 1, name + ": no write");
    for (const c of db.calls) for (const v of c.binds) {
      const ok = typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && (v === name || v === "event" || v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v));
      assert.ok(ok, name + ": bound value outside the allowlist: " + JSON.stringify(v));
    }
  }
});

// ---------- rejected requests ----------
for (const kind of ["report", "event"]) {
  test(kind + ": every bad request gets a plain 400/403/405-class status, empty body, S4 headers and no DB call", async () => {
    const m = (await need())[kind];
    for (const c of rejectCases(kind)) {
      const db = new FakeDB();
      const r = await call(m, c.opts, { DB: db });
      assert.ok(c.statuses.includes(r.status), c.name + ": status " + r.status + ", want one of " + c.statuses.join("/"));
      assert.equal(r.body, "", c.name + ": body must be empty");
      assertS4(r, c.name);
      assertReads(r, c.name);
      assert.equal(db.calls.length, 0, c.name + ": DB was used");
    }
  });
}

// ---------- S5 on behaviour: never reads the IP, user agent, cf object or cookies ----------
test("handlers never read the IP, User-Agent, cookies, Referer or the cf object, even when present", async () => {
  const m = await need();
  const spy = { "CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": "203.0.113.7", "User-Agent": "SyntheticAgent/1.0", Cookie: "a=b", Referer: "https://races.example.test/zqxreferer" };
  for (const kind of ["report", "event"]) {
    const opts = base(kind);
    opts.headers = Object.assign({}, opts.headers, spy);
    const r = await call(m[kind], opts, { DB: new FakeDB() });
    assert.equal(r.status, 204, kind);
    assertReads(r, kind + " with IP and UA headers present");
    for (const v of Object.values(spy)) {
      assert.ok(!r.body.includes(v) && !Object.values(r.headers).some((h) => h.includes(v)), kind + ": echoed " + v);
    }
  }
});

test("nothing from the request is echoed in the response", async () => {
  const m = await need();
  const canary = "zqxcanary";
  for (const kind of ["report", "event"]) {
    for (const body of [json({ [kind === "report" ? "race" : "event"]: canary }), canary, json({ x: canary })]) {
      const r = await call(m[kind], withBody(kind, body), { DB: new FakeDB() });
      assert.ok(!r.body.includes(canary) && !Object.values(r.headers).some((h) => h.includes(canary)), kind + ": echoed input");
    }
  }
});

// ---------- caps (A6, A8, B3) ----------
test("cap reached: the response is identical to a counted one (204, same headers, empty body)", async () => {
  const m = await need();
  for (const kind of ["report", "event"]) {
    const ok = await call(m[kind], base(kind), { DB: new FakeDB("ok") });
    const capped = await call(m[kind], base(kind), { DB: new FakeDB("capped") });
    assert.equal(capped.status, 204, kind + ": a capped request must still answer 204 (A8)");
    assert.equal(capped.body, "");
    assert.deepEqual(capped.headers, ok.headers, kind + ": headers differ when capped, so the cap can be probed");
  }
});

test("SQL is fixed text with bound values only: the same statements for different inputs, no input inside the SQL", async () => {
  const { report, event } = await need();
  const sqlOf = async (mod, opts) => {
    const db = new FakeDB();
    await call(mod, opts, { DB: db });
    return db.calls.map((c) => c.sql);
  };
  const a = await sqlOf(report, withBody("report", json({ race: IDS[0], choice: "date" })));
  const b = await sqlOf(report, withBody("report", json({ race: IDS[IDS.length - 1], choice: "surface" })));
  assert.ok(a.length > 0);
  assert.deepEqual(a, b);
  for (const s of a.concat(b)) {
    assert.ok(!s.includes(IDS[0]) && !s.includes(IDS[IDS.length - 1]) && !/'date'|'surface'/.test(s), "input value inside SQL: " + s);
    if (/\b(insert|update)\b/i.test(s)) assert.match(s, /\bwhere\b[\s\S]*\bn\s*</i, "write without a cap: " + s);
  }
  const e1 = await sqlOf(event, withBody("event", json({ event: "site_open" })));
  const e2 = await sqlOf(event, withBody("event", json({ event: "plans_cleared" })));
  assert.ok(e1.length > 0);
  assert.deepEqual(e1, e2);
  for (const s of e1) assert.ok(!s.includes("site_open"), "input value inside SQL: " + s);
});

// ---------- kill switch and failures ----------
test("works with env = { DB } only: no environment variable is needed (S8)", async () => {
  const m = await need();
  for (const kind of ["report", "event"]) {
    const r = await call(m[kind], base(kind), { DB: new FakeDB() });
    assert.equal(r.status, 204, kind);
  }
});

test("kill switch: with no DB binding a valid request gets 503, empty body, S4 headers, and nothing throws", async () => {
  const m = await need();
  for (const kind of ["report", "event"]) {
    const r = await call(m[kind], base(kind), {});
    assert.equal(r.status, 503, kind);
    assert.equal(r.body, "", kind);
    assertS4(r, kind + " without DB");
  }
});

test("a failing DB gives 503 with an empty body and no error text", async () => {
  const m = await need();
  for (const kind of ["report", "event"]) {
    const r = await call(m[kind], base(kind), { DB: new FakeDB("throw") });
    assert.equal(r.status, 503, kind);
    assert.equal(r.body, "", kind);
    assertS4(r, kind + " DB failure");
    assert.ok(!Object.values(r.headers).some((h) => /D1_ERROR|synthetic failure/.test(h)), kind + ": error leaked in a header");
  }
});

// ---------- F11B-11: the no-binding 503 comes after every request check ----------
for (const kind of ["report", "event"]) {
  test(kind + ": with no DB binding every bad request gets the same 4xx as with one, never 503 (F11B-11)", async () => {
    const m = (await need())[kind];
    for (const c of rejectCases(kind)) {
      const withDb = await call(m, c.opts, { DB: new FakeDB() });
      const noDb = await call(m, c.opts, {});
      assert.equal(noDb.status, withDb.status, c.name + ": status " + noDb.status + " without a binding, " + withDb.status + " with one");
      assert.ok(c.statuses.includes(noDb.status), c.name + ": status " + noDb.status + ", want one of " + c.statuses.join("/"));
      assert.equal(noDb.body, "", c.name + ": body must be empty");
      assertS4(noDb, c.name + " without DB");
      assertReads(noDb, c.name + " without DB");
    }
  });
}

test("with no DB binding a valid request still gets 503 only after the Origin and Sec-Fetch-Site checks ran (F11B-11)", async () => {
  const m = await need();
  for (const kind of ["report", "event"]) {
    const r = await call(m[kind], base(kind), {});
    assert.equal(r.status, 503, kind);
    const seen = new Set(r.log);
    assert.ok(seen.has("origin") && seen.has("sec-fetch-site"), kind + ": the 503 came before the header checks");
  }
});

// ---------- bind order matches the SQL's columns (F11B-3; the SQL itself runs on SQLite in test_launch_prep.py) ----------
test("the bound values land in the right columns: kind, name, race from the request, cap last (10 / 5000)", async () => {
  const m = await need();
  const runs = [
    ["report", withBody("report", json({ race: RACE, choice: "surface" })), { kind: "report", name: "surface", race: RACE }, 10],
    ["event", withBody("event", json({ event: "plan_shown" })), { kind: "event", name: "plan_shown", race: "" }, 5000],
  ];
  for (const [kind, opts, want, cap] of runs) {
    const db = new FakeDB();
    const r = await call(m[kind], opts, { DB: db });
    assert.equal(r.status, 204, kind);
    const w = writes(db);
    assert.equal(w.length, 1, kind + ": exactly one write");
    const mm = /INSERT\s+INTO\s+counts\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*\([^)]*\)[^)]*|[^)]*)\)/i.exec(w[0].sql);
    assert.ok(mm, kind + ": the INSERT does not name its columns");
    const cols = mm[1].split(",").map((x) => x.trim());
    const vals = mm[2].split(/,(?![^(]*\))/).map((x) => x.trim());
    const slots = cols.filter((c, i) => vals[i] === "?");
    assert.equal(w[0].binds.length, slots.length + 1, kind + ": one bind per ? plus the cap");
    slots.forEach((c, i) => assert.equal(w[0].binds[i], want[c], kind + ": column " + c));
    assert.equal(w[0].binds[slots.length], cap, kind + ": cap");
  }
});

// ---------- the client module (prototype/send.js) ----------
function loadClient({ enabled = true, protocol = "https:", fetchImpl } = {}) {
  const calls = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    location: { protocol, origin: protocol === "file:" ? "null" : ORIGIN, href: protocol === "file:" ? "file:///x/index.html" : ORIGIN + "/" },
    navigator: {},
    fetch: (url, init) => {
      calls.push({ url, init });
      return fetchImpl ? fetchImpl(url, init) : Promise.resolve({ ok: true, status: 204 });
    },
    Promise,
    JSON,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "prototype", "config.js"), "utf8"), sandbox);
  assert.ok(sandbox.OTR_CONFIG.usage, "config.js has no usage block");
  sandbox.OTR_CONFIG.usage.enabled = enabled;
  const file = path.join(ROOT, "prototype", "send.js");
  assert.ok(fs.existsSync(file), "prototype/send.js missing");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox);
  assert.ok(sandbox.OTR_USAGE && typeof sandbox.OTR_USAGE.track === "function" && typeof sandbox.OTR_USAGE.report === "function", "send.js must define OTR_USAGE.track and OTR_USAGE.report");
  return { U: sandbox.OTR_USAGE, calls };
}
const flush = () => new Promise((r) => setTimeout(r, 10));
const FETCH_OPTS = { method: "POST", credentials: "omit", referrerPolicy: "strict-origin", cache: "no-store", mode: "same-origin" };

test("send.js: track(name) sends one POST to /api/event with the fixed options and a body of exactly the name", async () => {
  const { U, calls } = loadClient();
  U.track("race_open");
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/event");
  for (const [k, v] of Object.entries(FETCH_OPTS)) assert.equal(calls[0].init[k], v, k);
  assert.equal(calls[0].init.keepalive, true, "keepalive for events");
  assert.deepEqual(JSON.parse(calls[0].init.body), { event: "race_open" });
  const h = calls[0].init.headers || {};
  const ct = typeof h.get === "function" ? h.get("Content-Type") : h["Content-Type"] || h["content-type"];
  assert.match(String(ct), /^application\/json/);
});

test("send.js: track ignores extra arguments and unknown names", async () => {
  const { U, calls } = loadClient();
  U.track("race_open", { race: RACE, trip: 30 });
  U.track("page_scroll");
  U.track("Race_Open");
  U.track();
  await flush();
  assert.equal(calls.length, 1, "only the one allowlisted call may be sent");
  assert.deepEqual(JSON.parse(calls[0].init.body), { event: "race_open" });
});

test("send.js: report(race, choice) sends one POST to /api/report with exactly race and choice", async () => {
  const { U, calls } = loadClient();
  U.report(RACE, "start_time");
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/report");
  for (const [k, v] of Object.entries(FETCH_OPTS)) assert.equal(calls[0].init[k], v, k);
  assert.deepEqual(JSON.parse(calls[0].init.body), { race: RACE, choice: "start_time" });
  assert.deepEqual(Object.keys(JSON.parse(calls[0].init.body)), ["race", "choice"]);
});

test("send.js: report with an unknown choice or a malformed race id sends nothing", async () => {
  const { U, calls } = loadClient();
  U.report(RACE, "price");
  U.report("../" + RACE, "date");
  U.report("<b>x</b>", "date");
  U.report(RACE);
  await flush();
  assert.equal(calls.length, 0);
});

test("send.js: client kill switch (usage.enabled false) sends nothing", async () => {
  const { U, calls } = loadClient({ enabled: false });
  U.track("site_open");
  U.report(RACE, "date");
  await flush();
  assert.equal(calls.length, 0);
});

test("send.js: opened from disk (file:) it sends nothing", async () => {
  const { U, calls } = loadClient({ protocol: "file:" });
  U.track("site_open");
  U.report(RACE, "date");
  await flush();
  assert.equal(calls.length, 0);
});

test("send.js: a failed send is silent and never retried", async () => {
  const { U, calls } = loadClient({ fetchImpl: () => Promise.reject(new TypeError("network down")) });
  let threw = false;
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    U.track("site_open");
    U.report(RACE, "date");
  } catch (e) {
    threw = true;
  }
  await new Promise((r) => setTimeout(r, 100));
  process.off("unhandledRejection", onUnhandled);
  assert.equal(threw, false, "track/report threw");
  assert.equal(calls.length, 2, "a failed send was retried");
  assert.equal(unhandled.length, 0, "a failed send left an unhandled rejection");
});

// ---------- F11B-4 / R61: report() returns the real outcome ----------
// report(race, choice) returns a Promise that resolves true only when the server answered 204, and false for any
// other status, a network failure, or a call that sends nothing. It never rejects and never retries.
test("send.js: report() resolves true only on 204", async () => {
  const outcomes = [[204, true], [200, false], [202, false], [400, false], [403, false], [405, false], [413, false], [503, false]];
  for (const [status, want] of outcomes) {
    const { U, calls } = loadClient({ fetchImpl: () => Promise.resolve({ ok: status >= 200 && status < 300, status }) });
    const p = U.report(RACE, "date");
    assert.ok(p && typeof p.then === "function", "report() must return a Promise");
    assert.equal(await p, want, "status " + status);
    assert.equal(calls.length, 1, "status " + status + ": exactly one send, no retry");
  }
});

test("send.js: report() resolves false on a network failure, without throwing or retrying", async () => {
  const { U, calls } = loadClient({ fetchImpl: () => Promise.reject(new TypeError("network down")) });
  const p = U.report(RACE, "date");
  assert.ok(p && typeof p.then === "function", "report() must return a Promise");
  assert.equal(await p, false);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.length, 1, "a failed report was retried");
});

test("send.js: report() resolves false when fetch itself throws", async () => {
  const { U } = loadClient({ fetchImpl: () => { throw new TypeError("blocked"); } });
  const p = U.report(RACE, "date");
  assert.ok(p && typeof p.then === "function", "report() must return a Promise");
  assert.equal(await p, false);
});

test("send.js: report() that sends nothing (switch off, file:, bad input) resolves false", async () => {
  const cases = [
    [loadClient({ enabled: false }), [RACE, "date"], "usage.enabled false"],
    [loadClient({ protocol: "file:" }), [RACE, "date"], "file:"],
    [loadClient(), [RACE, "price"], "unknown choice"],
    [loadClient(), ["../" + RACE, "date"], "malformed race id"],
    [loadClient(), [RACE], "missing choice"],
  ];
  for (const [{ U, calls }, args, label] of cases) {
    const p = U.report(...args);
    assert.ok(p && typeof p.then === "function", label + ": report() must return a Promise");
    assert.equal(await p, false, label);
    assert.equal(calls.length, 0, label + ": nothing may be sent");
  }
});

// ---------- gate 11 round 3 (F11B-13 / R64, tech panel r2 finding 7) ----------
test("spec and config.js name neither postal-search event (R64)", async () => {
  const { spec } = await need();
  for (const n of NOT_SHIPPED_EVENTS) assert.ok(!spec.SPEC.events.includes(n), "spec.js still allows " + n);
  const box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "prototype", "config.js"), "utf8"), box);
  for (const n of NOT_SHIPPED_EVENTS) assert.ok(!box.window.OTR_CONFIG.usage.events.includes(n), "config.js still lists " + n);
});

test("event: the postal-search names are refused with a 4xx, an empty body and no DB call (R64)", async () => {
  const { event } = await need();
  for (const name of NOT_SHIPPED_EVENTS) {
    const db = new FakeDB();
    const r = await call(event, withBody("event", json({ event: name })), { DB: db });
    assert.ok(BODY_REJECT.includes(r.status), name + ": status " + r.status);
    assert.equal(r.body, "", name);
    assertS4(r, name);
    assert.equal(db.calls.length, 0, name + ": DB was used");
  }
});

test("config.js ships usage.enabled false until the D1 binding exists (tech panel r2 finding 7)", () => {
  const box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "prototype", "config.js"), "utf8"), box);
  assert.equal(box.window.OTR_CONFIG.usage.enabled, false);
});

test("send.js with the committed config, unchanged, sends nothing and report() resolves false", async () => {
  // Same sandbox as loadClient, but the committed config value is kept (no override).
  const calls = [];
  const sandbox = {
    location: { protocol: "https:", origin: ORIGIN, href: ORIGIN + "/" },
    navigator: {},
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve({ ok: true, status: 204 });
    },
    Promise,
    JSON,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "prototype", "config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "prototype", "send.js"), "utf8"), sandbox);
  for (const e of EVENTS) sandbox.OTR_USAGE.track(e);
  const ok = await sandbox.OTR_USAGE.report(RACE, "date");
  await flush();
  assert.equal(ok, false, "report() must not claim a send that didn't happen");
  assert.equal(calls.length, 0, "a request was sent with the committed config");
});
test("gap 8: the file-top fetch stub throws for any URL a test has not stubbed", async () => {
  await assert.rejects(() => FILE_TOP_FETCH(["https:", "", "unstubbed.invalid", "x"].join("/")), /blocked: unstubbed fetch/);
  await assert.rejects(() => FILE_TOP_FETCH({ url: ["https:", "", "unstubbed.invalid", "y"].join("/") }), /blocked: unstubbed fetch/);
});
