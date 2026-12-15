// Tests for the café Function (POST /api/cafes) and its parts. Acceptance criteria: Legal, Dec 15, 2026 (C-numbers in test names).
// All data is synthetic ("Example Café"). Node built-ins only; no install, no network. Run: node --test tests/cafes.node.test.js
"use strict";
const test = require("node:test");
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
const MASK = "places.displayName,places.formattedAddress,places.googleMapsUri,places.regularOpeningHours,places.currentOpeningHours,places.attributions";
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
  assert.equal(q.BOX_TITLE, "Coffee & breakfast near the start");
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
const MAPS = "https://maps.google.com/?cid=1111111111";
const mk = (name, extra) => Object.assign({ displayName: { text: name, languageCode: "en" }, googleMapsUri: MAPS, formattedAddress: "1 Example Street" }, extra || {});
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
    { provider: "Example Net", providerUri: "https://user:pw@listings.example.test/" },
  ] })] }, DATE, START)[0];
  assert.deepEqual(p.attributions, [{ name: "Example Listings", uri: "https://listings.example.test/a" }, { name: "Example Guide" }, { name: "Example Net" }]);
});

test("text: names pass through unchanged ('&', quotes, accents, backslash); '<', '>', control characters and over-long text refuse the whole answer", async () => {
  const a = await answer();
  const name = "Café \"A & B\" O'Neil \\ Bakery";
  assert.equal(a.readPlaces({ places: [mk(name)] }, DATE, START)[0].name, name);
  assert.equal(a.readPlaces({ places: [mk("a   b\t c")] }, DATE, START)[0].name, "a b c");
  for (const bad of ["Example <b>Cafe</b>", "Example\u0000Cafe", "Example‮Cafe".replace("‮", "\u0085"), "x".repeat(a.MAX_NAME + 1)]) {
    assert.equal(a.readPlaces({ places: [mk(bad)] }, DATE, START), null, JSON.stringify(bad));
  }
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { formattedAddress: "1 <Example> Street" })] }, DATE, START), null);
  assert.equal(a.readPlaces({ places: [mk("Example Cafe", { regularOpeningHours: Object.assign(reg([0, 6, 30, 0, 17, 0]), { weekdayDescriptions: ["<i>Sunday</i>"] }) })] }, DATE, START), null);
});

test("links: a place link must be https on Google's own hosts; anything else refuses the answer", async () => {
  const a = await answer();
  for (const bad of ["http://maps.google.com/?cid=1", "https://evil.example.test/?cid=1", "https://maps.google.com.evil.example.test/", "javascript:alert(1)", "https://user:pw@maps.google.com/", undefined, 5]) {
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
    const src = read(f).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/haversine|distanceMeters|walking|Math\.(sin|cos|atan2|asin)|toRadians/i.test(src), f);
  }
});
