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
