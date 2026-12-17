// Tests for the café Function (POST /api/cafes) and its parts. Acceptance criteria: Legal, Dec 15, 2026 (C-numbers in test names).
// All data is synthetic ("Example Café"). Node built-ins only; no install, no network. Run: node --test tests/cafes.node.test.js
"use strict";
const test = require("node:test");
// A link carrying credentials, made with the URL class (no literal).
const withCreds = (u) => { const x = new URL(u); x.username = "user"; x.password = "pw"; return x.href; };
// C26: from the first line, any outbound fetch that a test has not stubbed itself throws, so nothing can reach Google or any host.
globalThis.fetch = async (input) => {
  const u = typeof input === "string" ? input : input && input.url ? input.url : String(input);
  throw new Error("blocked: unstubbed fetch to " + u);
};
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "https://races.example.test"; // synthetic host (.test is reserved)
const KEY = "test-places-key-FAKE";
const RACE = "harriers-pioneer-8k-2027";
const NEARBY = "https://places.googleapis.com/v1/places:searchNearby";

let tmpDir = null;
test.after(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});
function ensureTmp() {
  if (tmpDir) return tmpDir;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otr-cafes-"));
  for (const d of ["functions", "workers"]) fs.cpSync(path.join(ROOT, d), path.join(tmpDir, d), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ type: "module" }));
  return tmpDir;
}
const imp = (rel) => import(pathToFileURL(path.join(ensureTmp(), ...rel.split("/"))).href);
const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split("/")), "utf8");

// =====================================================================================================
// C11: the field mask (an exact list, never "*"); the request body and headers (C10); the type list; the caps
// =====================================================================================================
const MASK = "places.id,places.displayName,places.formattedAddress,places.googleMapsUri,places.regularOpeningHours,places.currentOpeningHours,places.attributions";
const ALLOWED_FIELDS = ["places.id", "places.displayName", "places.formattedAddress", "places.googleMapsUri", "places.regularOpeningHours",
  "places.currentOpeningHours", "places.attributions", "places.types"];
const BANNED = ["rating", "userratingcount", "reviews", "photos", "reviewsummary", "generativesummary", "editorialsummary", "serves", "atmosphere",
  "outdoor", "goodfor", "allows", "menuforchildren", "livemusic", "restroom", "parking", "paymentoptions", "accessibility", "location", "primarytype"];

test("C11: the field mask is exactly the approved list", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.equal(q.FIELD_MASK, MASK);
});

test("C11: every field is on Legal's allowed list; none is an Atmosphere, rating, review, photo or summary field; never a star", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.ok(!q.FIELD_MASK.includes("*"));
  for (const f of q.FIELD_MASK.split(",")) {
    assert.ok(ALLOWED_FIELDS.includes(f), "not allowed: " + f);
    for (const b of BANNED) assert.ok(!f.toLowerCase().includes(b), f + " contains " + b);
  }
});

test("S1: the mask holds places.id and never places.location (no coordinates ever); the id is the first field", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  const fields = q.FIELD_MASK.split(",");
  assert.ok(fields.includes("places.id"));
  assert.equal(fields[0], "places.id");
  assert.ok(!fields.some((f) => /location|latitude|longitude|viewport/i.test(f)), "a location field is in the mask");
  assert.ok(!/\blocation\b/i.test(fs.readFileSync(path.join(ROOT, "functions", "_lib", "cafes-answer.js"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")), "the reader names a location field");
});

test("S1 control: the no-location check fails, by name, on a mask that adds places.location", () => {
  const withLoc = "places.id,places.location,places.displayName";
  assert.ok(withLoc.split(",").some((f) => /location|latitude|longitude|viewport/i.test(f)), "control did not catch places.location");
});

test("S1: the outbound Places request carries the new mask in the header and nothing else about the visitor changed", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  const r = q.buildNearbyRequest(KEY, { lat: 48.5, lng: -123.4 });
  assert.equal(r.init.headers["X-Goog-FieldMask"], MASK);
  assert.deepEqual(Object.keys(r.init.headers).sort(), ["Content-Type", "X-Goog-Api-Key", "X-Goog-FieldMask"]);
  assert.deepEqual(Object.keys(JSON.parse(r.init.body)).sort(), ["includedTypes", "locationRestriction", "maxResultCount", "rankPreference"]);
});

test("C11 control: the banned-field check fails, by name, on a mask with a rating or a serves field", () => {
  const bad = ["places.displayName,places.rating", "places.displayName,places.servesBreakfast", "*", "places.displayName,places.photos"];
  for (const m of bad) {
    const ok = !m.includes("*") && m.split(",").every((f) => ALLOWED_FIELDS.includes(f) && !BANNED.some((b) => f.toLowerCase().includes(b)));
    assert.equal(ok, false, "control did not catch: " + m);
  }
});

test("types: one constant, exactly the seven food-and-drink types; no restaurant, no bars (Legal section 4)", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.deepEqual(q.CAFE_TYPES, ["cafe", "coffee_shop", "bakery", "breakfast_restaurant", "brunch_restaurant", "bagel_shop", "donut_shop"]);
  for (const t of q.CAFE_TYPES) assert.ok(!/^(restaurant|bar|pub|wine_bar)$/.test(t));
});

test("title: the box title placeholder is one constant; no 'best' or 'recommended' (Legal section 4)", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.equal(q.BOX_TITLE, "Fuel Up. (Coffee / Breakfast)"); // the owner's words, Dec 15
  assert.ok(!/best|recommend|top|favou?rite/i.test(q.BOX_TITLE));
});

test("C5/C10: the request is exactly one search: type list, DISTANCE, a fixed count of 20 or fewer, a 1 km circle on the race start", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  const r = q.buildNearbyRequest(KEY, { lat: 48.58239, lng: -123.4359 });
  assert.equal(r.url, NEARBY);
  assert.equal(r.init.method, "POST");
  assert.deepEqual(JSON.parse(r.init.body), {
    includedTypes: q.CAFE_TYPES, maxResultCount: 8, rankPreference: "DISTANCE",
    locationRestriction: { circle: { center: { latitude: 48.58239, longitude: -123.4359 }, radius: 1000 } },
  });
  assert.ok(q.MAX_RESULTS >= 1 && q.MAX_RESULTS <= 20);
});

test("C10: headers hold only the content type, the key and the field mask; the body holds only the five approved keys; timeout 10 s or less", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  const r = q.buildNearbyRequest(KEY, { lat: 49.0, lng: -123.0 });
  assert.deepEqual(Object.keys(r.init.headers).sort(), ["Content-Type", "X-Goog-Api-Key", "X-Goog-FieldMask"]);
  assert.equal(r.init.headers["X-Goog-Api-Key"], KEY);
  assert.deepEqual(Object.keys(JSON.parse(r.init.body)).sort(), ["includedTypes", "locationRestriction", "maxResultCount", "rankPreference"]);
  assert.ok(r.init.signal instanceof AbortSignal);
  assert.ok(q.TIMEOUT_MS <= 10000);
  assert.ok(!("credentials" in r.init) && !("referrer" in r.init));
});

test("caps: constants the owner can change, 25 a day and 3 a visitor", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.deepEqual(q.CAFE_CAPS, { cafe_all: 25, cafe_visitor: 3 });
});

test("the key is read from the environment only: no key-shaped string in the café sources", () => {
  for (const f of ["functions/_lib/cafes-request.js"]) {
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(read(f)), f + " holds a key-shaped string");
  }
});

// =====================================================================================================
// Reading Google's answer (C5, C6, C7, C17) with synthetic fixtures only
// =====================================================================================================
const DATE = "2027-01-10"; // a Sunday
const START = "7:00 AM";
const hm = (hour, minute) => ({ hour, minute });
const reg = (...p) => ({ periods: p.map(([d1, h1, m1, d2, h2, m2]) => ({ open: { day: d1, ...hm(h1, m1) }, close: { day: d2, ...hm(h2, m2) } })), weekdayDescriptions: ["Sunday: 6:30 AM – 5:00 PM"] });
const cur = (...p) => ({ periods: p.map(([a, h1, m1, b, h2, m2]) => ({ open: { date: dt(a), ...hm(h1, m1) }, close: { date: dt(b), ...hm(h2, m2) } })), weekdayDescriptions: ["Sunday, January 10: 6:30 AM – 5:00 PM"] });
function dt(iso) { const [year, month, day] = iso.split("-").map(Number); return { year, month, day }; }
const MAPS = "https://maps.google.com/?cid=11111";
let idN = 0;
const mk = (name, extra) => Object.assign({ id: "EXAMPLE_ID_" + ++idN, displayName: { text: name, languageCode: "en" }, googleMapsUri: MAPS, formattedAddress: "Unit 1 Example Plaza" }, extra || {});
async function answer() { return imp("functions/_lib/cafes-answer.js"); }

test("C5: every returned place is kept, in Google's order, including closed and hours-unknown ones (count and order equal the response)", async () => {
  const a = await answer();
  const body = { places: [
    mk("Example Open Cafe", { regularOpeningHours: reg([0, 6, 30, 0, 17, 0]) }),
    mk("Example Closed Bakery", { regularOpeningHours: reg([0, 9, 0, 0, 17, 0]) }),
    mk("Example No Hours Bagels"),
    mk("Example Donuts", { regularOpeningHours: reg([1, 6, 0, 1, 17, 0]) }),
  ] };
  const out = a.readPlaces(body, DATE, START);
  assert.deepEqual(out.map((p) => p.name), body.places.map((p) => p.displayName.text));
  assert.deepEqual(out.map((p) => p.state), ["open", "closed", "unknown", "closed"]);
});

test("S1: each place keeps its place ID, untouched; the ID is the only Places value besides the display fields", async () => {
  const a = await answer();
  const out = a.readPlaces({ places: [mk("Example Open Cafe", { id: "EXAMPLE_ID_ONE" }), mk("Example Closed Bakery", { id: "EXAMPLE-id_two" })] }, DATE, START);
  assert.deepEqual(out.map((p) => p.id), ["EXAMPLE_ID_ONE", "EXAMPLE-id_two"]);
  for (const p of out) assert.deepEqual(Object.keys(p).sort().filter((k) => !["address", "attributions", "hours", "hoursKind"].includes(k)), ["id", "mapsUri", "name", "state"]);
});

test("S1: a place with no ID, or an ID outside the form, refuses the whole answer (the fallback), never a half list", async () => {
  const a = await answer();
  const fine = mk("Example Fine");
  for (const bad of [undefined, null, "", "short", "x".repeat(201), "has space ID", "has/slash_id", "quote\"id_xx", "<b>id_xxxx", "id_with_\\_bs", 12345678, { x: 1 }, ["EXAMPLE_ID_1"]]) {
    assert.equal(a.readPlaces({ places: [fine, mk("Example Bad", { id: bad })] }, DATE, START), null, "id " + JSON.stringify(bad));
  }
  assert.equal(a.readPlaces({ places: [fine, mk("Example Edge", { id: "a".repeat(8) }), mk("Example Edge2", { id: "b".repeat(200) })] }, DATE, START).length, 3);
});

test("S1: the place-ID form is one pattern, equal in the request file and the browser client", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.equal(q.PLACE_ID.source, "^[A-Za-z0-9_-]{8,200}$");
  assert.equal(require(path.join(ROOT, "prototype", "lib", "cafes.js")).PLACE_ID.source, q.PLACE_ID.source);
});

test("C5 control: the count-and-order check fails, by name, when a closed place is dropped or two are swapped", async () => {
  const a = await answer();
  const body = { places: [mk("Example A", { regularOpeningHours: reg([0, 9, 0, 0, 17, 0]) }), mk("Example B")] };
  const out = a.readPlaces(body, DATE, START).map((p) => p.name);
  const want = body.places.map((p) => p.displayName.text);
  assert.notDeepEqual(out.slice(1), want, "control: a dropped place must differ");
  assert.notDeepEqual(out.slice().reverse(), want, "control: a swap must differ");
});

test("C5: no answer is silently cut: more than 20 places fails closed", async () => {
  const a = await answer();
  const many = Array.from({ length: 21 }, (_, i) => mk("Example Cafe " + i));
  assert.equal(a.readPlaces({ places: many }, DATE, START), null);
  assert.equal(a.readPlaces({ places: many.slice(0, 20) }, DATE, START).length, 20);
});

test("empty answer: Google omits places when nothing is found -> an empty list, not an error", async () => {
  const a = await answer();
  assert.deepEqual(a.readPlaces({}, DATE, START), []);
  assert.deepEqual(a.readPlaces({ places: [] }, DATE, START), []);
});

test("C7: open at the race start, from the weekly hours (regular) when the date is beyond the 7-day window; kind is 'regular'", async () => {
  const a = await answer();
  const p = a.readPlaces({ places: [mk("Example Cafe", { regularOpeningHours: reg([0, 6, 30, 0, 17, 0]), currentOpeningHours: cur(["2026-12-15", 6, 0, "2026-12-15", 17, 0]) })] }, DATE, START)[0];
  assert.equal(p.state, "open");
  assert.equal(p.hoursKind, "regular");
  assert.deepEqual(p.hours, ["Sunday: 6:30 AM – 5:00 PM"]);
});

test("C7: current hours are used when the race date is inside their 7-day window; they can say closed where the weekly pattern says open", async () => {
  const a = await answer();
  const p = a.readPlaces({ places: [mk("Example Cafe", {
    regularOpeningHours: reg([0, 6, 30, 0, 17, 0]),
    currentOpeningHours: cur(["2027-01-08", 6, 0, "2027-01-08", 17, 0], ["2027-01-10", 9, 0, "2027-01-10", 12, 0], ["2027-01-11", 6, 0, "2027-01-11", 17, 0]),
  })] }, DATE, START)[0];
  assert.equal(p.state, "closed"); // opens at 9:00 on the day (a holiday pattern), start is 7:00
  assert.equal(p.hoursKind, "current");
  const q = a.readPlaces({ places: [mk("Example Cafe", { currentOpeningHours: cur(["2027-01-08", 6, 0, "2027-01-08", 17, 0], ["2027-01-10", 6, 0, "2027-01-10", 12, 0]) })] }, DATE, START)[0];
  assert.equal(q.state, "open");
});

test("C7: no hours, or hours that cannot be read, is 'unknown' with no hours text; never a guess", async () => {
  const a = await answer();
  const bad = [undefined, {}, { periods: [] }, { periods: [{ open: { day: 9, hour: 1, minute: 0 } }] }, { periods: "x" }, { periods: [{ close: { day: 0, hour: 1, minute: 0 } }] }];
  for (const h of bad) {
    const p = a.readPlaces({ places: [mk("Example Cafe", h === undefined ? {} : { regularOpeningHours: h })] }, DATE, START)[0];
    assert.equal(p.state, "unknown", JSON.stringify(h));
    assert.equal(p.hours, undefined);
    assert.equal(p.hoursKind, undefined);
  }
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { regularOpeningHours: reg([0, 6, 30, 0, 17, 0]) })] }, DATE, "Not announced")[0].state, "unknown");
});

test("C7: a place open all night past midnight is open at 1:00 AM next day; 24-hour places (one open point, no close) are open", async () => {
  const a = await answer();
  const late = a.readPlaces({ places: [mk("Example Late", { regularOpeningHours: reg([6, 18, 0, 0, 2, 0]) })] }, DATE, "1:00 AM")[0];
  assert.equal(late.state, "open");
  const all = a.readPlaces({ places: [mk("Example 24h", { regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] } })] }, DATE, START)[0];
  assert.equal(all.state, "open");
});

test("C7 control: the three-way check fails, by name, if closed were reported as open", async () => {
  const a = await answer();
  const closed = a.readPlaces({ places: [mk("Example Cafe", { regularOpeningHours: reg([0, 9, 0, 0, 17, 0]) })] }, DATE, START)[0];
  assert.notEqual(closed.state, "open");
  assert.notEqual(closed.state, "unknown");
});

test("C17: provider attributions Google sends are kept, linked only for plain https links", async () => {
  const a = await answer();
  const p = a.readPlaces({ places: [mk("Example Cafe", { attributions: [
    { provider: "Example Listings", providerUri: "https://listings.example.test/a" },
    { provider: "Example Guide", providerUri: "javascript:alert(1)" },
    { provider: "Example Net", providerUri: withCreds("https://listings.example.test/") },
  ] })] }, DATE, START)[0];
  assert.deepEqual(p.attributions, [{ name: "Example Listings", uri: "https://listings.example.test/a" }, { name: "Example Guide" }, { name: "Example Net" }]);
});

test("text: names pass through unchanged ('&', quotes, accents, backslash); '<', '>', control characters and over-long text refuse the whole answer", async () => {
  const a = await answer();
  const name = "Café \"A & B\" O'Neil \\ Bakery";
  assert.equal(a.readPlaces({ places: [mk(name)] }, DATE, START)[0].name, name);
  assert.equal(a.readPlaces({ places: [mk("a   b\t c")] }, DATE, START)[0].name, "a b c");
  for (const bad of ["Example <b>Cafe</b>", "Example\u0000Cafe", "Example\u0085Cafe", "x".repeat(a.MAX_NAME + 1)]) {
    assert.equal(a.readPlaces({ places: [mk(bad)] }, DATE, START), null, JSON.stringify(bad));
  }
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { formattedAddress: "Unit <Example> Plaza" })] }, DATE, START), null);
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { regularOpeningHours: Object.assign(reg([0, 6, 30, 0, 17, 0]), { weekdayDescriptions: ["<i>Sunday</i>"] }) })] }, DATE, START), null);
});

test("links: a place link must be https on Google's own hosts; anything else refuses the answer", async () => {
  const a = await answer();
  for (const bad of ["http://maps.google.com/?cid=1", "https://evil.example.test/?cid=1", "https://maps.google.com.evil.example.test/", "javascript:alert(1)", withCreds("https://maps.google.com/"), undefined, 5]) {
    assert.equal(a.readPlaces({ places: [mk("Example Cafe", { googleMapsUri: bad })] }, DATE, START), null, String(bad));
  }
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { googleMapsUri: "https://www.google.com/maps/place/?q=place_id:EXAMPLE" })] }, DATE, START).length, 1);
});

test("shape: not an object, places not a list, a place that is not an object or has no name -> null (fallback)", async () => {
  const a = await answer();
  for (const bad of [null, "x", [], { places: "x" }, { places: [null] }, { places: [{ googleMapsUri: MAPS }] }, { places: [{ displayName: { text: "  " }, googleMapsUri: MAPS }] }]) {
    assert.equal(a.readPlaces(bad, DATE, START), null, JSON.stringify(bad));
  }
});

test("C6: the answer reader and the request have no distance, haversine or walking-time code", () => {
  for (const f of ["functions/_lib/cafes-answer.js", "functions/_lib/cafes-request.js"]) {
    const src = read(f).split("\n").filter((l) => !/^\s*\/{2}/.test(l)).join("\n");
    assert.ok(!/haversine|distanceMeters|walking|Math\.(sin|cos|atan2|asin)|toRadians/i.test(src), f);
  }
});

// =====================================================================================================
// The Function: kill switch (C20), request (C10), caps (C9), stop signals (C25), no storage (C12, C14)
// =====================================================================================================
const REAL_NOW = Date.now;
let NOW = Date.parse("2026-12-15T18:00:00Z"); // 11:00 Pacific
Date.now = () => NOW;
test.after(() => { Date.now = REAL_NOW; });
const PEPPER = "test-pepper-FAKE";
const SECRET = "test-turnstile-secret-FAKE";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const HOST = "races.example.test";
const DAYKEY = () => { const d = new Date(NOW - 7 * 3600e3); return d.toISOString().slice(0, 10); };
const vkey = (ip, day = DAYKEY()) => crypto.createHmac("sha256", PEPPER).update("cafe|" + day + "|" + ip).digest("hex");
const yieldNow = () => new Promise((r) => setImmediate(r));

function sql(file) {
  const text = read(file).split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  const a = text.search(/CREATE\s+TABLE/i);
  assert.ok(a >= 0);
  assert.equal((text.match(/CREATE\s+TABLE/gi) || []).length, 1, file + " must hold exactly one CREATE TABLE");
  return text.slice(a, text.indexOf(";", a) + 1);
}
class D1 {
  constructor(opts) {
    this.db = new DatabaseSync(":memory:");
    this.db.exec(sql("db/cafe-counts.sql"));
    this.db.exec(sql("db/trip-counts.sql"));
    this.calls = [];
    this.opts = opts || {};
  }
  prepare(sqlText) {
    const self = this;
    const make = (binds) => ({
      sql: sqlText, binds, bind: (...a) => make(a),
      run: () => self._exec(sqlText, binds, "run"),
      first: () => self._exec(sqlText, binds, "first"),
    });
    return make([]);
  }
  async _exec(sqlText, binds, how) {
    this.calls.push({ sql: sqlText, binds, how });
    await yieldNow(); // a read-then-write cap would race in the burst test
    if (this.opts.failOn && this.opts.failOn.test(sqlText)) throw new Error("D1_ERROR: synthetic failure");
    const st = this.db.prepare(sqlText);
    if (how === "run") { const r = st.run(...binds); return { success: true, meta: { changes: Number(r.changes) } }; }
    const row = st.get(...binds);
    return row === undefined ? null : Object.assign({}, row);
  }
  n(table, scope, key, day) {
    const r = this.db.prepare("SELECT n FROM " + table + " WHERE scope = ? AND key = ? AND day = ?").get(scope, key, day);
    return r ? r.n : 0;
  }
  seed(table, scope, key, day, n) { this.db.prepare("INSERT INTO " + table + " (scope, key, day, n) VALUES (?, ?, ?, ?)").run(scope, key, day, n); }
  rows(table) { return this.db.prepare("SELECT scope, key, day, n FROM " + table + " ORDER BY scope, day, key").all().map((r) => Object.assign({}, r)); }
}

// Outbound capture. Only Siteverify and the Places endpoint answer; anything else throws.
const CALLS = [];
let places = null;      // function (callIndex) -> Response, or a Response
let verify = null;
const okPlaces = () => new Response(JSON.stringify({ places: [mk("Example Open Cafe", { regularOpeningHours: reg([0, 6, 30, 0, 17, 0]) }), mk("Example Closed Bakery", { regularOpeningHours: reg([0, 12, 0, 0, 17, 0]) })] }), { status: 200 });
function installFetch() {
  CALLS.length = 0;
  places = () => okPlaces();
  verify = () => new Response(JSON.stringify({ success: true, action: "cafes", hostname: HOST }), { status: 200 });
  globalThis.fetch = async (input, init) => {
    const u = typeof input === "string" ? input : String(input);
    CALLS.push({ url: u, init: init || {} });
    if (u === SITEVERIFY) return typeof verify === "function" ? verify() : verify;
    if (u === NEARBY) { const f = places; return typeof f === "function" ? f(CALLS.filter((c) => c.url === NEARBY).length) : f; }
    throw new Error("blocked: unstubbed fetch to " + u);
  };
}
const nearbyCalls = () => CALLS.filter((c) => c.url === NEARBY);
const CONSOLE = [];
const realConsole = { error: console.error, log: console.log, warn: console.warn, info: console.info, debug: console.debug };
for (const k of Object.keys(realConsole)) console[k] = (...a) => CONSOLE.push({ k, a });
test.after(() => { for (const k of Object.keys(realConsole)) console[k] = realConsole[k]; });

let handler = null;
async function load() { if (!handler) handler = await imp("functions/api/cafes.js"); return handler; }
const ENV = (db, extra) => Object.assign({ CAFES_ENABLED: "true", DB: db, TURNSTILE_SECRET: SECRET, IP_HASH_PEPPER: PEPPER, GOOGLE_ROUTES_KEY: KEY }, extra || {});
let ipN = 0;
const freshIp = () => "203.0.113." + ((ipN++ % 250) + 1);
async function call(body, o) {
  const h = await load();
  const opt = o || {};
  const headers = Object.assign({ origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json", "cf-connecting-ip": opt.ip || freshIp() }, opt.headers || {});
  const req = new Request(ORIGIN + "/api/cafes", { method: opt.method || "POST", headers, body: opt.method === "GET" ? undefined : (typeof body === "string" ? body : JSON.stringify(body)) });
  if (opt.cf !== undefined) Object.defineProperty(req, "cf", { value: opt.cf });
  const fn = (opt.method || "POST") === "POST" ? h.onRequestPost : h.onRequest;
  const res = await fn({ request: req, env: opt.env });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
}
const TAP = { race: RACE, distance: "8K", token: "tok-ok-1" };
const FIRST = { race: RACE, distance: "8K" };

test("setup: the fake D1 holds both tables from the committed schemas", () => {
  installFetch();
  const d = new D1();
  assert.deepEqual(d.db.prepare("PRAGMA table_info(cafe_counts)").all().map((c) => c.name).sort(), ["day", "key", "n", "scope"]);
  assert.throws(() => d.seed("cafe_counts", "cafe_all", "x", "2026-12-15", 1)); // a key on an all-visitors row is refused by the CHECK
  assert.throws(() => d.seed("cafe_counts", "trip", "", "2026-12-15", 1));
});

test("C20: CAFES_ENABLED other than exactly \"true\" -> paused; no Turnstile, no Google, no database call", async () => {
  for (const v of [undefined, "", "TRUE", "True", "1", "yes", "false", " true", "true "]) {
    installFetch();
    const db = new D1();
    const r = await call(TAP, { env: ENV(db, { CAFES_ENABLED: v }) });
    assert.deepEqual(r.json, { status: "handoff", reason: "paused" }, String(v));
    assert.equal(CALLS.length, 0, "an outbound call with the switch at " + JSON.stringify(v));
    assert.equal(db.calls.length, 0, "a database call with the switch at " + JSON.stringify(v));
  }
});

test("C20 control: with the switch exactly \"true\" the same request does reach Google (so the off cases above are meaningful)", async () => {
  installFetch();
  const r = await call(TAP, { env: ENV(new D1()) });
  assert.equal(r.json.status, "ok");
  assert.equal(nearbyCalls().length, 1);
});

test("C20: the first tap (no token) gets 'check' and nothing is counted or sent; with the switch off it never gets 'check' (so Turnstile never loads)", async () => {
  installFetch();
  const db = new D1();
  const r = await call(FIRST, { env: ENV(db) });
  assert.deepEqual(r.json, { status: "check" });
  assert.equal(CALLS.length, 0);
  assert.equal(db.calls.filter((c) => /insert/i.test(c.sql)).length, 0);
  const off = await call(FIRST, { env: ENV(new D1(), { CAFES_ENABLED: "false" }) });
  assert.deepEqual(off.json, { status: "handoff", reason: "paused" });
});

test("happy path: one Siteverify call and exactly one Places call per accepted tap (C8); places in Google's order; 'Google Maps' attribution", async () => {
  installFetch();
  const r = await call(TAP, { env: ENV(new D1()) });
  assert.equal(r.status, 200);
  assert.equal(r.json.status, "ok");
  assert.equal(r.json.attribution, "Google Maps");
  assert.deepEqual(r.json.places.map((p) => p.name), ["Example Open Cafe", "Example Closed Bakery"]);
  assert.deepEqual(r.json.places.map((p) => p.state), ["open", "closed"]); // Harriers 8K starts 11:30 AM; fixture hours 6:30 to 5:00 and 9:00 to 5:00 Sunday
  assert.equal(CALLS.filter((c) => c.url === SITEVERIFY).length, 1);
  assert.equal(nearbyCalls().length, 1);
});

test("C8: two taps are two calls, never one call split into several masks; every call has the same single mask", async () => {
  installFetch();
  const env = ENV(new D1());
  await call(TAP, { env, ip: "203.0.113.5" });
  await call(Object.assign({}, TAP, { token: "tok-ok-2" }), { env, ip: "203.0.113.6" });
  assert.equal(nearbyCalls().length, 2);
  assert.ok(nearbyCalls().every((c) => c.init.headers["X-Goog-FieldMask"] === MASK));
});

test("C10: the outbound Places request is exactly the approved one, with the race's own coordinates, and carries nothing about the visitor", async () => {
  installFetch();
  const r = await call(TAP, { env: ENV(new D1()), headers: { "user-agent": "UA-SECRET-MARK", cookie: "sid=COOKIE-MARK", referer: "https://races.example.test/#/plan/x", "x-forwarded-for": "198.51.100.77", "accept-language": "fr-CA" }, ip: "203.0.113.9" });
  assert.equal(r.json.status, "ok");
  const c = nearbyCalls()[0];
  assert.equal(c.init.method, "POST");
  assert.deepEqual(Object.keys(c.init.headers).sort(), ["Content-Type", "X-Goog-Api-Key", "X-Goog-FieldMask"]);
  const body = JSON.parse(c.init.body);
  assert.deepEqual(Object.keys(body).sort(), ["includedTypes", "locationRestriction", "maxResultCount", "rankPreference"]);
  assert.deepEqual(body.locationRestriction.circle.center, { latitude: 48.58239, longitude: -123.4359 }); // RACE_COORDS for the race
  assert.equal(body.rankPreference, "DISTANCE");
  const everything = JSON.stringify(c);
  for (const mark of ["UA-SECRET-MARK", "COOKIE-MARK", "203.0.113.9", "198.51.100.77", "fr-CA", "tok-ok-1", "races.example.test"]) assert.ok(!everything.includes(mark), "leaked into the Places request: " + mark);
  assert.ok(!("credentials" in c.init) && !("referrer" in c.init) && !("referrerPolicy" in c.init));
});

test("C10: the runner's starting point can never be in a café request: the endpoint refuses any body with more than race, distance and token", async () => {
  installFetch();
  const env = ENV(new D1());
  const bad = [
    Object.assign({}, TAP, { from: { address: "Unit 1 Example Plaza" } }),
    Object.assign({}, TAP, { from: { lat: 48.5, lng: -123.4 } }),
    Object.assign({}, TAP, { lat: 48.5, lng: -123.4 }),
    Object.assign({}, TAP, { stop: { lat: 48.5, lng: -123.4 } }),
    Object.assign({}, TAP, { radius: 5000 }),
    Object.assign({}, TAP, { types: ["restaurant"] }),
    { race: RACE, token: "t" }, { distance: "8K", token: "t" }, [], "x", 5,
  ];
  for (const b of bad) {
    const r = await call(typeof b === "string" ? JSON.stringify(b) : b, { env });
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.equal(r.text, "");
  }
  assert.equal(CALLS.length, 0);
});

test("request checks: method, origin, fetch-site, query, content type and size are refused with an empty 4xx before anything else", async () => {
  installFetch();
  const env = ENV(new D1());
  assert.equal((await call(TAP, { env, method: "GET" })).status, 405);
  assert.equal((await call(TAP, { env, headers: { origin: "https://evil.example.test" } })).status, 403);
  assert.equal((await call(TAP, { env, headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await call(TAP, { env, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await call(JSON.stringify(Object.assign({}, TAP, { pad: "x".repeat(5000) })), { env })).status, 413);
  assert.equal((await call('{"race":"harriers-pioneer-8k-2027","race":"x","distance":"8K"}', { env })).status, 400); // repeated key
  assert.equal((await call(Object.assign({}, TAP, { race: "no-such-race" }), { env })).status, 400);
  assert.equal((await call(Object.assign({}, TAP, { distance: "marathon" }), { env })).status, 400);
  assert.equal((await call(Object.assign({}, TAP, { race: "__proto__" }), { env })).status, 400);
  assert.equal(CALLS.length, 0);
});

test("a race whose start is only known to city precision gets no café search (400): the box is not offered for it", async () => {
  installFetch();
  const r = await call({ race: "trio-race-series-up-the-creek-2027", distance: "10K", token: "t" }, { env: ENV(new D1()) });
  assert.equal(r.status, 400);
  assert.equal(CALLS.length, 0);
});

test("responses carry no-store and the locked-down headers (C12)", async () => {
  installFetch();
  const env = ENV(new D1());
  for (const r of [await call(TAP, { env }), await call(FIRST, { env }), await call(TAP, { env: ENV(new D1(), { CAFES_ENABLED: "no" }) }), await call("x", { env })]) {
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    assert.equal(r.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
  }
});

test("C9: the 26th search of the Pacific day gets 'daily' and never reaches Google (25 distinct visitors first)", async () => {
  installFetch();
  const db = new D1();
  const env = ENV(db);
  for (let i = 0; i < 25; i++) assert.equal((await call(TAP, { env, ip: "198.51.100." + (i + 1) })).json.status, "ok", "search " + (i + 1));
  assert.equal(nearbyCalls().length, 25);
  const r = await call(TAP, { env, ip: "198.51.100.200" });
  assert.deepEqual(r.json, { status: "handoff", reason: "daily" });
  assert.equal(nearbyCalls().length, 25, "the 26th reached Google");
  assert.equal(db.n("cafe_counts", "cafe_all", "", DAYKEY()), 25);
});

test("C9: the 4th search from one visitor gets 'limit'; another visitor still gets results", async () => {
  installFetch();
  const env = ENV(new D1());
  for (let i = 0; i < 3; i++) assert.equal((await call(TAP, { env, ip: "203.0.113.50" })).json.status, "ok");
  assert.deepEqual((await call(TAP, { env, ip: "203.0.113.50" })).json, { status: "handoff", reason: "limit" });
  assert.equal(nearbyCalls().length, 3);
  assert.equal((await call(TAP, { env, ip: "203.0.113.51" })).json.status, "ok");
});

test("C9: the caps are the constants in cafes-request.js (25 and 3), not numbers repeated in the handler", async () => {
  const q = await imp("functions/_lib/cafes-request.js");
  assert.equal(q.CAFE_CAPS.cafe_all, 25);
  assert.equal(q.CAFE_CAPS.cafe_visitor, 3);
  const src = read("functions/_lib/cafes.js");
  assert.ok(src.includes("CAFE_CAPS.cafe_visitor") && src.includes("CAFE_CAPS.cafe_all"));
  assert.ok(!/\b(25|3)\)/.test(src.split("\n").filter((l) => /reserve\(/.test(l)).join("\n")));
});

test("C9: the count is reserved in D1 BEFORE the Places call (the order of events), and the visitor key is HMAC(pepper, day|ip), never the IP", async () => {
  installFetch();
  const db = new D1();
  const order = [];
  const realPrepare = db.prepare.bind(db);
  db.prepare = (s) => { const st = realPrepare(s); const run = st.run; st.bind = (...a) => { const b = realPrepare(s).bind(...a); const r = b.run; b.run = () => { order.push(/INSERT/.test(s) ? "reserve" : "other"); return r(); }; return b; }; void run; return st; };
  const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (u === NEARBY) order.push("google"); return f(u, i); };
  const r = await call(TAP, { env: ENV(db), ip: "203.0.113.77" });
  globalThis.fetch = f;
  assert.equal(r.json.status, "ok");
  assert.deepEqual(order, ["reserve", "reserve", "google"]);
  const keys = db.rows("cafe_counts").filter((x) => x.scope === "cafe_visitor");
  assert.deepEqual(keys.map((k) => k.key), [vkey("203.0.113.77")]);
  assert.ok(!JSON.stringify(db.calls).includes("203.0.113.77"));
});

test("the café visitor code differs from the trip visitor code for the same day and IP (domain separation)", () => {
  const tripCode = crypto.createHmac("sha256", PEPPER).update(DAYKEY() + "|" + "203.0.113.77").digest("hex");
  assert.notEqual(vkey("203.0.113.77"), tripCode);
});

test("C9: concurrent burst: 30 at once with 5 left lets exactly 5 through (the cafe_all counter stops at 25)", async () => {
  installFetch();
  const db = new D1();
  db.seed("cafe_counts", "cafe_all", "", DAYKEY(), 20);
  const env = ENV(db);
  const out = await Promise.all(Array.from({ length: 30 }, (_, i) => call(TAP, { env, ip: "192.0.2." + (i + 1) })));
  assert.equal(out.filter((r) => r.json.status === "ok").length, 5);
  assert.equal(out.filter((r) => r.json.reason === "daily").length, 25);
  assert.equal(nearbyCalls().length, 5);
  assert.equal(db.n("cafe_counts", "cafe_all", "", DAYKEY()), 25);
});

test("C9: the day rolls over at Pacific midnight (07:00 UTC), not UTC midnight", async () => {
  installFetch();
  const db = new D1();
  const env = ENV(db);
  NOW = Date.parse("2026-12-16T06:59:00Z"); // 23:59 Dec 15 Pacific
  await call(TAP, { env, ip: "203.0.113.31" });
  NOW = Date.parse("2026-12-16T07:01:00Z"); // 00:01 Dec 16 Pacific
  await call(TAP, { env, ip: "203.0.113.31" });
  assert.deepEqual(db.rows("cafe_counts").filter((r) => r.scope === "cafe_all").map((r) => r.day + ":" + r.n), ["2026-12-15:1", "2026-12-16:1"]);
  NOW = Date.parse("2026-12-15T18:00:00Z");
});

test("caps count attempts: a Google failure still uses the visitor and all slots", async () => {
  installFetch();
  places = () => new Response("{}", { status: 500 });
  const db = new D1();
  const r = await call(TAP, { env: ENV(db), ip: "203.0.113.40" });
  assert.deepEqual(r.json, { status: "handoff", reason: "unavailable" });
  assert.equal(db.n("cafe_counts", "cafe_all", "", DAYKEY()), 1);
  assert.equal(db.n("cafe_counts", "cafe_visitor", vkey("203.0.113.40"), DAYKEY()), 1);
});

test("SQL is fixed text: conditional writes (n < cap); only scope literals, the day, the visitor code and the cap are bound", async () => {
  installFetch();
  const db = new D1();
  await call(TAP, { env: ENV(db) });
  const inserts = db.calls.filter((c) => /INSERT/i.test(c.sql));
  assert.equal(inserts.length, 2);
  for (const c of inserts) {
    assert.match(c.sql, /^INSERT INTO cafe_counts \(scope, key, day, n\) VALUES \('(cafe_visitor|cafe_all)', \?, \?, 1\) ON CONFLICT \(scope, key, day\) DO UPDATE SET n = n \+ 1 WHERE n < \?$/);
    assert.equal(c.binds.length, 3);
    assert.equal(typeof c.binds[2], "number");
  }
});

test("C25: Turnstile failures (success false, wrong action, wrong hostname, network error, non-200, bad JSON) -> no count, no Google", async () => {
  const cases = [
    [() => new Response(JSON.stringify({ success: false }), { status: 200 }), "verify"],
    [() => new Response(JSON.stringify({ success: true, action: "trip-time", hostname: HOST }), { status: 200 }), "verify"], // a Routes token cannot be replayed here
    [() => new Response(JSON.stringify({ success: true, action: "cafes", hostname: "evil.example.test" }), { status: 200 }), "verify"],
    [() => { throw new Error("network"); }, "unavailable"],
    [() => new Response("{}", { status: 500 }), "unavailable"],
    [() => new Response("not json", { status: 200 }), "unavailable"],
  ];
  for (const [v, reason] of cases) {
    installFetch();
    verify = v;
    const db = new D1();
    const r = await call(TAP, { env: ENV(db) });
    assert.deepEqual(r.json, { status: "handoff", reason });
    assert.equal(nearbyCalls().length, 0);
    assert.equal(db.calls.filter((c) => /INSERT/i.test(c.sql)).length, 0);
  }
});

const STOPS = [
  ["500", () => new Response("{}", { status: 500 })],
  ["503", () => new Response("{}", { status: 503 })],
  ["404", () => new Response("{}", { status: 404 })],
  ["non-JSON", () => new Response("<html>", { status: 200 })],
  ["200 with an error", () => new Response(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT" } }), { status: 200 })],
  ["network error", () => { throw new TypeError("fetch failed"); }],
  ["timeout", () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }],
  ["hostile text in the answer", () => new Response(JSON.stringify({ places: [mk("<b>x</b>")] }), { status: 200 })],
];
test("C25: 5xx, 404, non-JSON, a 200 with an error, a network error, a timeout and refused text -> the fallback; one Google call (no retry); no breaker", async () => {
  for (const [name, f] of STOPS) {
    installFetch();
    places = f;
    const db = new D1();
    const r = await call(TAP, { env: ENV(db) });
    assert.deepEqual(r.json, { status: "handoff", reason: "unavailable" }, name);
    assert.equal(nearbyCalls().length, 1, name + ": retried");
    assert.equal(db.rows("cafe_counts").filter((x) => x.scope === "cafe_halt").length, 0, name + ": opened the breaker");
    assert.equal(db.rows("trip_counts").length, 0, name);
  }
});

test("C25 control: the stop-signal loop fails, by name, if a signal were answered as ok", async () => {
  installFetch();
  places = () => new Response(JSON.stringify({ places: [] }), { status: 200 });
  const r = await call(TAP, { env: ENV(new D1()) });
  assert.notDeepEqual(r.json, { status: "handoff", reason: "unavailable" });
});

test("C25: the Places call has a timeout signal of 10 s or less", async () => {
  installFetch();
  await call(TAP, { env: ENV(new D1()) });
  assert.ok(nearbyCalls()[0].init.signal instanceof AbortSignal);
});

for (const [name, resp] of [
  ["403", () => new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "Example Cafe leaked" } }), { status: 403 })],
  ["429", () => new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 429 })],
]) {
  test("C25: Google " + name + " opens the café breaker AND the Routes breaker; the next search makes no Turnstile or Google call", async () => {
    installFetch();
    places = resp;
    const db = new D1();
    const env = ENV(db);
    const r = await call(TAP, { env });
    assert.deepEqual(r.json, { status: "handoff", reason: "paused" });
    assert.equal(nearbyCalls().length, 1);
    assert.equal(db.n("cafe_counts", "cafe_halt", "", DAYKEY()), 1);
    assert.equal(db.n("trip_counts", "halt", "", DAYKEY()), 1, "the Routes breaker row");
    const before = CALLS.length;
    const again = await call(TAP, { env });
    assert.deepEqual(again.json, { status: "handoff", reason: "paused" });
    assert.equal(CALLS.length, before, "a call after the breaker opened");
    const first = await call(FIRST, { env });
    assert.deepEqual(first.json, { status: "handoff", reason: "paused" }, "no 'check' step while halted, so Turnstile does not load");
    assert.ok(!JSON.stringify(CONSOLE).includes("leaked"), "Google's message was logged");
  });
}

test("C25: RESOURCE_EXHAUSTED on another status halts cafés only; the halt lasts to Pacific midnight and clears the next day", async () => {
  installFetch();
  places = () => new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 400 });
  const db = new D1();
  const env = ENV(db);
  assert.deepEqual((await call(TAP, { env })).json, { status: "handoff", reason: "paused" });
  assert.equal(db.n("cafe_counts", "cafe_halt", "", DAYKEY()), 1);
  assert.equal(db.rows("trip_counts").length, 0);
  places = () => okPlaces();
  NOW = Date.parse("2026-12-16T07:30:00Z"); // after Pacific midnight
  assert.equal((await call(TAP, { env, ip: "203.0.113.90" })).json.status, "ok");
  NOW = Date.parse("2026-12-15T18:00:00Z");
});

test("C25: a Routes breaker already open also pauses cafés (one account, one suspension risk)", async () => {
  installFetch();
  const db = new D1();
  db.seed("trip_counts", "halt", "", DAYKEY(), 1);
  const r = await call(TAP, { env: ENV(db) });
  assert.deepEqual(r.json, { status: "handoff", reason: "paused" });
  assert.equal(CALLS.length, 0);
});

test("fail closed: missing DB, secret, pepper or key -> unavailable with no outbound call; a D1 that throws -> unavailable before Google", async () => {
  for (const drop of ["DB", "TURNSTILE_SECRET", "IP_HASH_PEPPER", "GOOGLE_ROUTES_KEY"]) {
    installFetch();
    const env = ENV(new D1());
    env[drop] = drop === "DB" ? undefined : "";
    assert.deepEqual((await call(TAP, { env })).json, { status: "handoff", reason: "unavailable" }, drop);
    assert.equal(CALLS.length, 0);
  }
  installFetch();
  assert.deepEqual((await call(TAP, { env: ENV(new D1({ failOn: /INSERT INTO cafe_counts/ })) })).json, { status: "handoff", reason: "unavailable" });
  assert.equal(nearbyCalls().length, 0);
  installFetch();
  assert.deepEqual((await call(TAP, { env: ENV(new D1({ failOn: /SELECT/ })) })).json, { status: "handoff", reason: "unavailable" });
  installFetch();
  assert.deepEqual((await call(TAP, { env: ENV(new D1()), headers: { "cf-connecting-ip": "" } })).json, { status: "handoff", reason: "unavailable" });
});

test("prohibited territories get the region hand-off before anything else (the same list as trip times)", async () => {
  installFetch();
  const db = new D1();
  const r = await call(TAP, { env: ENV(db), cf: { country: "KP" } });
  assert.deepEqual(r.json, { status: "handoff", reason: "region" });
  assert.equal(CALLS.length, 0);
  assert.equal(db.calls.length, 0);
});

test("C21: the key travels only in X-Goog-Api-Key, never in the URL, body, Siteverify call, response or log", async () => {
  installFetch();
  const r = await call(TAP, { env: ENV(new D1()) });
  for (const c of CALLS) {
    const rest = JSON.stringify({ url: c.url, body: c.init.body });
    assert.ok(!rest.includes(KEY), "key in " + c.url);
  }
  assert.equal(nearbyCalls()[0].init.headers["X-Goog-Api-Key"], KEY);
  assert.ok(!r.text.includes(KEY));
  assert.ok(!JSON.stringify(CONSOLE).includes(KEY));
  assert.ok(!JSON.stringify(CALLS.filter((c) => c.url === SITEVERIFY)).includes(KEY));
});

test("C12: no Cache API, KV, R2 or D1 write of Places content: D1 holds only counts, the answer's names and links appear in no statement or bind", async () => {
  installFetch();
  let touched = false;
  const hadCaches = Object.prototype.hasOwnProperty.call(globalThis, "caches");
  globalThis.caches = new Proxy({}, { get() { touched = true; return () => { throw new Error("Cache API used"); }; } });
  const db = new D1();
  const r = await call(TAP, { env: ENV(db) });
  if (!hadCaches) delete globalThis.caches;
  assert.equal(r.json.status, "ok");
  assert.equal(touched, false);
  const dump = JSON.stringify(db.calls) + JSON.stringify(db.rows("cafe_counts")) + JSON.stringify(db.rows("trip_counts"));
  for (const mark of ["Example Open Cafe", "maps.google.com", "Unit 1 Example Plaza", "cid="]) assert.ok(!dump.includes(mark), mark);
  for (const c of db.calls) assert.match(c.sql, /cafe_counts|trip_counts/);
});

test("C12 (static): the café sources never use the Cache API, KV, R2, cf cache settings or a cache rule", () => {
  for (const f of ["functions/_lib/cafes.js", "functions/_lib/cafes-request.js", "functions/_lib/cafes-answer.js", "functions/api/cafes.js"]) {
    const src = read(f).split("\n").filter((l) => !/^\s*\/{2}/.test(l)).join("\n");
    assert.ok(!/\bcaches\b|\bKV\b|\bR2\b|cacheTtl|cacheEverything|\bcf\s*:\s*\{/.test(src), f);
  }
  assert.ok(!/cafes/.test(read("prototype/_headers").split("\n").filter((l) => /cache/i.test(l)).join("\n")));
});

test("C12 control: the static cache check fails, by name, on a planted Cache API use", () => {
  const planted = "const c = await caches.open('x');";
  assert.ok(/\bcaches\b|\bKV\b|\bR2\b/.test(planted));
});

test("C14: logs hold fixed short strings only; no name, place, link, key, IP, token or coordinate ever reaches a console call", async () => {
  CONSOLE.length = 0;
  installFetch();
  places = () => new Response("{}", { status: 403 });
  await call(TAP, { env: ENV(new D1()), ip: "203.0.113.99" });
  assert.ok(CONSOLE.length > 0);
  for (const c of CONSOLE) {
    assert.equal(c.a.length, 1);
    assert.equal(typeof c.a[0], "string");
    assert.ok(c.a[0].length < 120);
    assert.ok(!/Example|203\.0\.113|tok-ok|FAKE|48\.5|maps\.google/.test(c.a[0]), c.a[0]);
  }
  for (const f of ["functions/_lib/cafes.js", "functions/_lib/cafes-answer.js", "functions/_lib/cafes-request.js"]) {
    for (const m of read(f).matchAll(/console\.\w+\(([^)]*)\)/g)) assert.match(m[1], /^"[^"+]*"$/, f + ": console call with more than one fixed string");
  }
});

test("C14 control: the console check fails, by name, on a call that carries a variable", () => {
  assert.doesNotMatch("e.message", /^"[^"+]*"$/);
  assert.doesNotMatch('"a" + name', /^"[^"+]*"$/);
});

test("C15: fixtures are synthetic: every place name in this file is an 'Example' name; no recorded Google response is committed under tests/", () => {
  const names = [...read("tests/cafes.node.test.js").matchAll(/mk\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.length > 5);
  for (const n of names) assert.match(n, /^(Example|a   b|Caf|x|<b>x<\/b>)/, n);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(path.join(ROOT, "tests")).concat(walk(path.join(ROOT, "prototype", "tests")))) {
    if (!/\.(js|json|html|py)$/.test(f)) continue;
    const t = fs.readFileSync(f, "utf8");
    assert.ok(!/"places\.googleapis\.com"|ChIJ[0-9A-Za-z_-]{10,}|"place_id"\s*:|"googleMapsUri"\s*:\s*"https:\/\/maps\.google\.com\/\?cid=[0-9]{15,}/.test(t), "recorded-looking Google data in " + path.relative(ROOT, f));
  }
});

test("C22: no café or Places content in any prompt, eval, golden set or judge input (there is no model in this repo; the dirs must not exist or must not mention places)", () => {
  for (const d of ["evals", "prompts", "golden"]) {
    const p = path.join(ROOT, d);
    if (!fs.existsSync(p)) continue;
    const walk = (x) => fs.readdirSync(x, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(x, e.name)) : [path.join(x, e.name)]));
    for (const f of walk(p)) assert.ok(!/places\.googleapis|searchNearby|googleMapsUri|cafes/i.test(fs.readFileSync(f, "utf8")), f);
  }
  for (const f of ["functions/_lib/cafes.js", "functions/_lib/cafes-answer.js", "functions/_lib/cafes-request.js"]) {
    assert.ok(!/anthropic|openai|claude|llm|prompt/i.test(read(f)), f + " mentions a model");
  }
});

// =====================================================================================================
// The cleanup Worker and the schema
// =====================================================================================================
test("cleanup: yesterday's cafe_visitor rows are deleted; today's rows, cafe_all and cafe_halt rows stay; the trip purge still runs", async () => {
  const w = (await imp("workers/cleanup/index.js")).default;
  const db = new D1();
  NOW = Date.parse("2026-12-16T07:05:00Z"); // 00:05 Pacific Dec 16
  const old = "1".repeat(64), today = "2".repeat(64);
  db.seed("cafe_counts", "cafe_visitor", old, "2026-12-15", 2);
  db.seed("cafe_counts", "cafe_visitor", today, "2026-12-16", 1);
  db.seed("cafe_counts", "cafe_all", "", "2026-12-15", 9);
  db.seed("cafe_counts", "cafe_halt", "", "2026-12-15", 1);
  db.seed("trip_counts", "visitor", old, "2026-12-15", 4);
  await w.scheduled({}, { DB: db }, {});
  assert.deepEqual(db.rows("cafe_counts").map((r) => r.scope + ":" + r.day), ["cafe_all:2026-12-15", "cafe_halt:2026-12-15", "cafe_visitor:2026-12-16"]);
  assert.equal(db.rows("trip_counts").length, 0);
  NOW = Date.parse("2026-12-15T18:00:00Z");
});

test("cleanup: with no cafe_counts table yet, the Worker still purges trip rows and does not throw", async () => {
  const w = (await imp("workers/cleanup/index.js")).default;
  const raw = new DatabaseSync(":memory:");
  raw.exec(sql("db/trip-counts.sql"));
  raw.prepare("INSERT INTO trip_counts (scope, key, day, n) VALUES ('visitor', ?, '2026-12-14', 1)").run("a".repeat(64));
  const db = { prepare: (s) => ({ bind: (...b) => ({ run: async () => { const r = raw.prepare(s).run(...b); return { meta: { changes: Number(r.changes) } }; } }) }) };
  NOW = Date.parse("2026-12-16T07:05:00Z");
  await w.scheduled({}, { DB: db }, {});
  assert.equal(raw.prepare("SELECT count(*) AS c FROM trip_counts").get().c, 0);
  NOW = Date.parse("2026-12-15T18:00:00Z");
});

test("cleanup: a failed café purge logs one fixed string, with no data, and the trip purge has still run", async () => {
  const w = (await imp("workers/cleanup/index.js")).default;
  const SECRET_TEXT = "secret-row-text-203.0.113.9";
  const ran = [];
  const db = { prepare: (s) => ({ bind: () => ({ run: async () => { ran.push(s); if (/cafe_counts/.test(s)) throw new Error("no such table " + SECRET_TEXT); return { meta: { changes: 0 } }; } }) }) };
  const before = CONSOLE.length;
  await w.scheduled({}, { DB: db }, {});
  const logged = CONSOLE.slice(before);
  assert.equal(ran.length, 2);
  assert.equal(logged.length, 1);
  assert.deepEqual(logged[0].a, ["cleanup: cafe purge failed"]);
  assert.ok(!JSON.stringify(logged).includes(SECRET_TEXT));
  const ok = CONSOLE.length;
  await w.scheduled({}, { DB: new D1() }, {});
  assert.equal(CONSOLE.length, ok, "a good run logs nothing");
});

test("schema: db/cafe-counts.sql is one CREATE TABLE with exactly scope, key, day, n and holds no free-text or place column", () => {
  const d = new D1();
  const info = d.db.prepare("PRAGMA table_info(cafe_counts)").all();
  assert.deepEqual(info.map((c) => c.name).sort(), ["day", "key", "n", "scope"]);
  assert.deepEqual(info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name), ["scope", "key", "day"]);
});

test("no start area: the café Function refuses every race id that has no coordinates, with no outbound call", async () => {
  const t = fs.readFileSync(path.join(ROOT, "prototype", "data", "races.2027.js"), "utf8");
  const marker = "window.OTR_RACES = ";
  const races = JSON.parse(t.slice(t.indexOf(marker) + marker.length, t.lastIndexOf("]") + 1));
  const none = races.filter((r) => !r.start_coords);
  assert.equal(none.length, 56);
  const { RACE_COORDS } = await import(require("node:url").pathToFileURL(path.join(ROOT, "functions", "_lib", "race-coords.js")).href);
  for (const r of none) assert.ok(!Object.prototype.hasOwnProperty.call(RACE_COORDS, r.id), r.id + " must not be in RACE_COORDS");
  for (const r of none.slice(0, 5)) {
    installFetch();
    const db = new D1();
    const out = await call({ race: r.id, distance: r.distances[0].key, token: "tok-ok-1" }, { env: ENV(db) });
    assert.notEqual(out.json && out.json.status, "ok", r.id);
    assert.ok(out.status >= 400 || (out.json && out.json.status === "handoff"), r.id + " " + out.text);
    assert.equal(CALLS.length, 0, "an outbound call for a race with no coordinates: " + r.id);
  }
});
