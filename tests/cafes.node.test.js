// PR4 held item 1: cafés near the start from OpenStreetMap Overpass (prototype/lib/cafes.js).
// Written before the module exists. Expected values are worked out by hand. The sample answer is synthetic (the live
// service refused this machine on Dec 9, 2026), same shape as a real Overpass answer, coordinates rounded to 2 decimals.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const P = path.join(__dirname, "..", "prototype");
const cafes = require(path.join(P, "lib", "cafes.js"));
const SAMPLE = JSON.parse(fs.readFileSync(path.join(P, "tests", "overpass.sample.harriers.json"), "utf8"));
const RACE = { id: "test-race-2027", date: "2027-01-10", start_coords: { lat: 48.58, lng: -123.44 } }; // Sunday
const SUN = "2027-01-10", MON = "2027-01-11", SAT = "2027-01-09";
const spans = (s, d) => cafes.parseHours(s, d || SUN);

// ---------- opening_hours parser ----------
test("parses the common forms for a Sunday (minutes after midnight)", () => {
  assert.deepEqual(spans("Mo-Su 05:00-23:00"), [[300, 1380]]);
  assert.deepEqual(spans("Mo-Fr 07:00-16:00; Sa,Su 08:00-16:00"), [[480, 960]]);
  assert.deepEqual(spans("Su 10:00-17:00"), [[600, 1020]]);
  assert.deepEqual(spans("Mo-Sa 08:00-18:00; Su 09:00-12:00,13:00-16:00"), [[540, 720], [780, 960]]);
  assert.deepEqual(spans("Mo,Tu,We,Th,Fr,Sa,Su 09:30-17:30"), [[570, 1050]]);
  assert.deepEqual(spans("Sa-Mo 08:00-12:00"), [[480, 720]]); // wraps over Sunday
  assert.deepEqual(spans("8:00-17:00"), [[480, 1020]]); // no day selector: every day
  assert.deepEqual(spans("Mo-Su 07:00-24:00"), [[420, 1440]]);
});
test("24/7 is open all day; off and closed days give no spans", () => {
  assert.deepEqual(spans("24/7"), [[0, 1440]]);
  assert.deepEqual(spans("Mo-Fr 07:00-15:00"), []); // not listed for Sunday: closed
  assert.deepEqual(spans("Mo-Su 08:00-17:00; Su off"), []);
  assert.deepEqual(spans("Mo-Su 08:00-17:00; Su closed"), []);
  assert.deepEqual(spans("off"), []);
});
test("later rules replace earlier rules for the same day; commas between rules add", () => {
  assert.deepEqual(spans("Mo-Su 08:00-17:00; Su 10:00-14:00"), [[600, 840]]);
  assert.deepEqual(spans("Mo-Fr 08:00-17:00, Su 10:00-14:00"), [[600, 840]]);
  assert.deepEqual(spans("Su 08:00-10:00, Su 12:00-14:00"), [[480, 600], [720, 840]]);
});
test("a closing time after midnight carries into the next morning", () => {
  assert.deepEqual(spans("Sa 20:00-02:00", SUN), [[0, 120]]); // Saturday night spills into Sunday
  assert.deepEqual(spans("Sa 20:00-02:00", SAT), [[1200, 1440]]);
  assert.deepEqual(spans("Mo-Su 18:00-00:00"), [[1080, 1440]]);
});
test("public-holiday rules are skipped; the weekday rule still counts", () => {
  assert.deepEqual(spans("Mo-Su 08:00-17:00; PH off"), [[480, 1020]]);
  assert.deepEqual(spans("Mo-Su,PH 08:00-17:00"), [[480, 1020]]);
});
test("anything it cannot read is unknown (null), never guessed", () => {
  for (const s of ["Mo-Su sunrise-sunset", "Mo-Fr 08:00-17:00 \"by appointment\"", "Jan-Mar Mo-Su 08:00-17:00", "Mo-Su 08:00+", "week 1-5 Mo 08:00-12:00",
    "Mo-Su open", "SH off", "Mo-Su 08:00-17:00 || \"call\"", "", "   ", "Mo-Su 25:00-26:00", "Mo-Su 08:60-17:00", "x".repeat(400), "Mo-Su 08:00-08:00", "PH off", 42, null, undefined])
    assert.equal(spans(s), null, String(s));
});
test("Monday differs from Sunday for the same string", () => {
  assert.deepEqual(spans("Mo-Fr 07:00-15:00", MON), [[420, 900]]);
  assert.deepEqual(spans("Mo-Fr 07:00-15:00", SUN), []);
});

// ---------- display and open-at-time ----------
test("hours text follows the Plan board: Sun 5:00 AM–11:00 PM", () => {
  assert.equal(cafes.formatHours([[300, 1380]], SUN), "Sun 5:00 AM–11:00 PM");
  assert.equal(cafes.formatHours([[540, 720], [780, 960]], SUN), "Sun 9:00 AM–12:00 PM, 1:00 PM–4:00 PM");
  assert.equal(cafes.formatHours([[0, 1440]], SUN), "Sun 12:00 AM–12:00 AM");
  assert.equal(cafes.formatHours([[480, 960]], MON), "Mon 8:00 AM–4:00 PM");
});
test("open at a time, or when it opens", () => {
  assert.deepEqual(cafes.openState([[600, 1020]], 570), { open: false, opensAt: 600 }); // States board: opens 10:00, 30 min after
  assert.deepEqual(cafes.openState([[600, 1020]], 600), { open: true, opensAt: null });
  assert.deepEqual(cafes.openState([[600, 1020]], 1019), { open: true, opensAt: null });
  assert.deepEqual(cafes.openState([[600, 1020]], 1020), { open: false, opensAt: null }); // closed already: nothing later
  assert.deepEqual(cafes.openState([[540, 720], [780, 960]], 730), { open: false, opensAt: 780 });
  assert.deepEqual(cafes.openState(null, 600), { open: null, opensAt: null }); // unknown hours
});

// ---------- record validation ----------
const node = (tags, over) => Object.assign({ type: "node", id: 1, lat: 48.58, lon: -123.44, tags: Object.assign({ amenity: "cafe", name: "Okay Cafe" }, tags) }, over);
test("accepts a good record and keeps only plain text", () => {
  const r = cafes.validateElement(node({ "addr:street": "Sample Road", "addr:city": "Saanichton", opening_hours: "Mo-Su 08:00-17:00" }));
  assert.deepEqual({ name: r.name, where: r.where, lat: r.lat, lng: r.lng, hoursRaw: r.hoursRaw }, { name: "Okay Cafe", where: "Sample Road, Saanichton", lat: 48.58, lng: -123.44, hoursRaw: "Mo-Su 08:00-17:00" });
  const w = cafes.validateElement({ type: "way", id: 2, center: { lat: 48.59, lon: -123.43 }, tags: { amenity: "cafe", name: "Way Cafe", "addr:city": "Brentwood Bay" } });
  assert.deepEqual({ name: w.name, where: w.where, lat: w.lat, lng: w.lng, hoursRaw: w.hoursRaw }, { name: "Way Cafe", where: "Brentwood Bay", lat: 48.59, lng: -123.43, hoursRaw: null });
});
test("strips markup and control characters; rejects bad names", () => {
  assert.equal(cafes.validateElement(node({ name: "<img src=x onerror=alert(1)>Evil  Cafe" })).name, "Evil Cafe");
  assert.equal(cafes.validateElement(node({ name: "Tab\tAnd\u0000Null‮RLO" })).name, "Tab And Null RLO");
  assert.equal(cafes.validateElement(node({ name: "a".repeat(80) })).name.length, 80);
  for (const bad of ["", "   ", "<b></b>", "a".repeat(81), 12, null, ["x"], { a: 1 }, undefined])
    assert.equal(cafes.validateElement(node({ name: bad })), null, JSON.stringify(bad));
  assert.equal(cafes.validateElement(node({ name: undefined })), null);
});
test("rejects records outside BC, with bad numbers or with no tags", () => {
  for (const over of [{ lat: 40.7, lon: -74 }, { lat: NaN }, { lat: "48.5" }, { lon: Infinity }, { lat: 61 }, { lon: -100 }, { lat: undefined }])
    assert.equal(cafes.validateElement(node({}, over)), null, JSON.stringify(over));
  assert.equal(cafes.validateElement({ type: "node", lat: 48.58, lon: -123.44 }), null);
  assert.equal(cafes.validateElement({ type: "node", lat: 48.58, lon: -123.44, tags: [] }), null);
  assert.equal(cafes.validateElement({ type: "way", tags: { amenity: "cafe", name: "No Centre" } }), null);
  assert.equal(cafes.validateElement(null), null);
  assert.equal(cafes.validateElement("x"), null);
});
test("opening_hours is optional; an oversized or non-text value is ignored", () => {
  assert.equal(cafes.validateElement(node({ opening_hours: "x".repeat(400) })).hoursRaw, null);
  assert.equal(cafes.validateElement(node({ opening_hours: 5 })).hoursRaw, null);
  assert.equal(cafes.validateElement(node({ "addr:street": "<script>", "addr:city": "Ok City" })).where, "Ok City");
});

// ---------- the Overpass question ----------
test("query names only the start-area coordinates, a radius of at most 1 km and a cap of 20", () => {
  const q = cafes.buildQuery(48.58, -123.44);
  assert.match(q, /^\[out:json\]\[timeout:10\];/);
  assert.match(q, /\(around:1000,48\.58,-123\.44\)/);
  assert.match(q, /out center tags 20;$/);
  const nums = (q.match(/-?\d+\.\d+/g) || []);
  assert.deepEqual([...new Set(nums)].sort(), ["-123.44", "48.58"]);
  assert.ok(cafes.RADIUS_M <= 1000 && cafes.CAP === 20 && cafes.TIMEOUT_MS === 10000);
  assert.throws(() => cafes.buildQuery(NaN, -123.44));
  assert.throws(() => cafes.buildQuery(48.58, "-123.44; out"));
  assert.throws(() => cafes.buildQuery(10, 10)); // outside BC
});

// ---------- the list ----------
test("list: known hours first by opening time then distance, unknown last, closed all day left out", () => {
  const list = cafes.prepare(SAMPLE, RACE);
  assert.deepEqual(list.map((c) => c.name), ["Sample Drive-Thru Coffee", "Sample Bean Cafe", "Sample Village Cafe", "Sample Late Opener", "Sample Odd Hours Cafe", "Sample No Hours Cafe"]);
  assert.deepEqual(list.map((c) => c.hours), ["Sun 5:00 AM–11:00 PM", "Sun 8:00 AM–4:00 PM", "Sun 9:00 AM–4:00 PM", "Sun 10:00 AM–5:00 PM", null, null]);
  assert.equal(list[0].where, "Sample Cross Road, Saanichton");
  assert.equal(list[2].where, "Brentwood Bay");
  assert.ok(list.every((c) => typeof c.distanceM === "number" && c.distanceM <= 1500));
  assert.deepEqual(list[0].spans, [[300, 1380]]);
  assert.equal(list[4].spans, null);
});
test("list: the same opening time is ordered by distance, and the list is capped at 20", () => {
  const els = [];
  for (let i = 0; i < 30; i++) els.push({ type: "node", id: i, lat: 48.58 + (i % 3) * 0.002, lon: -123.44, tags: { amenity: "cafe", name: "Cafe " + i, opening_hours: "Mo-Su 08:00-16:00" } });
  const list = cafes.prepare({ elements: els }, RACE);
  assert.equal(list.length, 20);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].distanceM <= list[i].distanceM);
});
test("list: hostile or odd answers become an empty list, not an error", () => {
  assert.deepEqual(cafes.prepare({ elements: [] }, RACE), []);
  assert.deepEqual(cafes.prepare({ elements: "x" }, RACE), []);
  assert.deepEqual(cafes.prepare(null, RACE), []);
  assert.throws(() => cafes.prepare({ elements: [], remark: "runtime error: Query timed out in \"query\" at line 1" }, RACE), /remark|service/);
});
test("list: the same place mapped twice appears once", () => {
  const a = node({ name: "Twin Cafe", opening_hours: "Mo-Su 08:00-16:00" });
  const b = { type: "way", id: 9, center: { lat: 48.58, lon: -123.44 }, tags: { amenity: "cafe", name: "Twin Cafe", opening_hours: "Mo-Su 08:00-16:00" } };
  assert.equal(cafes.prepare({ elements: [a, b] }, RACE).length, 1);
});

// ---------- the request ----------
const ok = (json) => ({ ok: true, status: 200, json: async () => json });
test("request: POST, no credentials, no referrer, one origin, coordinates only; cached per race", async () => {
  cafes._clear();
  const seen = [];
  const f = async (url, opts) => { seen.push({ url, opts }); return ok(SAMPLE); };
  const list = await cafes.load(RACE, f);
  assert.equal(list.length, 6);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://overpass-api.de/api/interpreter");
  assert.equal(seen[0].opts.method, "POST");
  assert.equal(seen[0].opts.credentials, "omit");
  assert.equal(seen[0].opts.referrerPolicy, "no-referrer");
  assert.ok(seen[0].opts.signal);
  assert.equal(seen[0].opts.headers["Content-Type"], "application/x-www-form-urlencoded");
  const body = decodeURIComponent(seen[0].opts.body.replace(/\+/g, " "));
  assert.match(body, /^data=\[out:json\]/);
  assert.match(body, /around:1000,48\.58,-123\.44/);
  await cafes.load(RACE, f);
  assert.equal(seen.length, 1, "second page view of the same race must not ask again");
  await cafes.load(Object.assign({}, RACE, { id: "other-race" }), f);
  assert.equal(seen.length, 2);
});
test("request: one retry on a network failure, then it gives up (and asks again next time)", async () => {
  cafes._clear();
  let n = 0;
  const f = async () => { n++; throw new TypeError("offline"); };
  await assert.rejects(cafes.load(RACE, f, { retryDelayMs: 0 }));
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(cafes.load(RACE, f, { retryDelayMs: 0 }));
  assert.equal(n, 2, "a failure is not cached");
});
test("request: a server error is retried once; too-many-requests is not retried", async () => {
  cafes._clear();
  let n = 0;
  await cafes.load(RACE, async () => { n++; return n === 1 ? { ok: false, status: 504, json: async () => ({}) } : ok(SAMPLE); }, { retryDelayMs: 0 });
  assert.equal(n, 2);
  cafes._clear(); n = 0;
  await assert.rejects(cafes.load(RACE, async () => { n++; return { ok: false, status: 429, json: async () => ({}) }; }, { retryDelayMs: 0 }));
  assert.equal(n, 1);
});
test("request: times out after 10 s (abort signal) and the page is not stuck", async () => {
  cafes._clear();
  let aborted = false;
  const f = (url, opts) => new Promise((res, rej) => { opts.signal.addEventListener("abort", () => { aborted = true; rej(new Error("aborted")); }); });
  await assert.rejects(cafes.load(RACE, f, { retryDelayMs: 0, timeoutMs: 20 }));
  assert.ok(aborted);
});
test("request: a race with no start coordinates never calls the network", async () => {
  cafes._clear();
  let n = 0;
  await assert.rejects(cafes.load({ id: "x", date: SUN }, async () => { n++; return ok(SAMPLE); }));
  assert.equal(n, 0);
});
test("attribution link text and address are fixed", () => {
  assert.equal(cafes.OSM_COPYRIGHT_URL, "https://www.openstreetmap.org/copyright");
  assert.equal(cafes.CREDIT, "© OpenStreetMap contributors");
});
