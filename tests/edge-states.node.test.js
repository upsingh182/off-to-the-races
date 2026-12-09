// PR5 edge-state copy tests, test-first. Run from the repo root: node --test tests/edge-states.node.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const E = require(path.join(__dirname, "..", "prototype", "edge-states.js"));
const GENERIC = "We couldn't get trip times just now. Check your connection and try again.";
const PAUSED_HINT = "Check your trip in Google Maps for race morning, then pick the time it shows.";

test("edge-states exports the functions", () => {
  for (const f of ["noResults", "soldOut", "detailsMissing", "missingAnswers", "tripStatus", "transitTooFar", "cafeClosed", "forecastNotOpen", "forecastUnavailable", "raceRemoved", "noCafes", "startNotAnnounced", "dotLabel"]) assert.equal(typeof E[f], "function", f);
});
test("static copy, verbatim", () => {
  assert.deepEqual(E.noResults(), { title: "No BC race by that name.", hint: "Check the spelling or try a shorter name." });
  assert.deepEqual(E.soldOut("8K"), { badge: "Sold out", hint: "Some races open a waitlist or allow bib transfers.", linkText: "Check the organizer's site" });
  assert.deepEqual(E.detailsMissing(), { text: "The organizer hasn't announced bib pickup, bag check or transport yet. We'll add them when they're on the organizer's site.", linkText: "See the organizer's latest updates ›" });
  assert.deepEqual(E.missingAnswers(), { error: "Add a starting point so we can work out your trip.", hint: "Pick the trip time Google Maps shows so we can build your plan." });
  assert.equal(E.raceRemoved(), "This race is no longer listed. Check the organizer's site for news.");
  assert.equal(E.noCafes(), "Please enter your own stop in the custom text box or skip stops to build your plan.");
  assert.deepEqual(E.startNotAnnounced(), { text: "This race hasn't announced its start time, so we can't build a timeline yet.", linkText: "Check the organizer's site ›" });
  assert.equal(E.forecastUnavailable(), "The forecast isn't available right now. Try again later.");
  assert.equal(E.forecastNotOpen({ date: "Jan 3", climate: "Usually 6°C and often wet in early January." }), "Forecast opens Jan 3. Usually 6°C and often wet in early January.");
  assert.equal(E.dotLabel(false), "Pause my running dot");
  assert.equal(E.dotLabel(true), "Play my running dot");
});
test("soldOut: does not echo its label argument", () => {
  assert.ok(!JSON.stringify(E.soldOut("<img src=x>")).includes("<img"));
});
test("cafeClosed", () => {
  assert.equal(E.cafeClosed({ name: "Example Cafe", opens: "10:00 AM", minutesAfter: 30 }), "Example Cafe opens at 10:00 AM, 30 min after you'd stop. Pick another stop and click Finalize my plan again.");
});

// tripStatus
test("tripStatus: capped", () => {
  assert.deepEqual(E.tripStatus({ status: "capped" }, {}), { strong: "Automatic trip times are paused.", text: " Come back at 12:00 AM Pacific Time.", hint: PAUSED_HINT });
});
test("tripStatus: paused with and without resumeAt", () => {
  assert.deepEqual(E.tripStatus({ status: "paused", resumeAt: "5:00 AM" }, {}), { strong: "Automatic trip times are paused.", text: " Come back at 5:00 AM Pacific Time.", hint: PAUSED_HINT });
  assert.equal(E.tripStatus({ status: "paused" }, {}).text, " Come back at 12:00 AM Pacific Time.");
});
test("tripStatus: visitor-limit", () => {
  const r = E.tripStatus({ status: "error", reason: "visitor-limit" }, {});
  assert.equal(r.role, "alert");
  assert.equal(r.error, "You've used today's 10 trip plans on this internet connection. If you share Wi-Fi or a phone network, others' plans count too. They're back at 12:00 AM Pacific Time. You can still pick a trip time from Google Maps or Apple Maps.");
});
test("tripStatus: named error reasons", () => {
  assert.equal(E.tripStatus({ status: "error", reason: "human-check" }, {}).error, "We couldn't check that you're human. Reload the page and try again.");
  assert.equal(E.tripStatus({ status: "error", reason: "ferry" }, {}).error, "This drive uses a ferry. Ferry waits aren't in our time, so check BC Ferries sailings.");
  assert.equal(E.tripStatus({ status: "error", reason: "address-not-found" }, {}).error, "We couldn't find that starting point. Try a street address, neighbourhood or postal code.");
});
test("tripStatus: other reasons fail closed to generic error", () => {
  for (const r of [{ status: "error" }, { status: "error", reason: "other" }, { status: "error", reason: "<img src=x>" }, { status: "error", reason: "SENTINEL-ADDRESS" }, { status: "error", reason: { a: 1 } }]) {
    const out = E.tripStatus(r, { address: "SENTINEL-ADDRESS" });
    assert.equal(out.error, GENERIC);
    assert.ok(!JSON.stringify(out).includes("SENTINEL") && !JSON.stringify(out).includes("<img"));
  }
});
test("tripStatus: garbage fails closed", () => {
  for (const r of [undefined, null, "ok", 5, [], {}, { status: "weird" }, { status: undefined }, { status: "OK", minutes: 30 }, { status: "error", minutes: 30 }, { status: "paused-ish", minutes: 30 }]) {
    assert.equal(E.tripStatus(r, {}).error, GENERIC, JSON.stringify(r));
  }
});
test("tripStatus: ok with valid minutes", () => {
  assert.deepEqual(E.tripStatus({ status: "ok", minutes: 47 }, {}), { ok: true, minutes: 47 });
  assert.deepEqual(E.tripStatus({ status: "ok", minutes: 1 }, {}), { ok: true, minutes: 1 });
  assert.deepEqual(E.tripStatus({ status: "ok", minutes: 720 }, {}), { ok: true, minutes: 720 });
});
test("tripStatus: ok with invalid minutes is the generic error", () => {
  for (const m of [0, -5, 721, NaN, Infinity, "47", null, undefined, {}]) assert.equal(E.tripStatus({ status: "ok", minutes: m }, {}).error, GENERIC, String(m));
});
test("tripStatus: never throws on hostile ctx", () => {
  for (const ctx of [undefined, null, 5, "x"]) assert.doesNotThrow(() => E.tripStatus({ status: "capped" }, ctx));
});

// transitTooFar
test("transitTooFar: null within 100 days", () => {
  assert.equal(E.transitTooFar("2027-04-18", "2027-01-08"), null);
  assert.equal(E.transitTooFar("2027-04-18", "2027-03-01"), null);
  assert.equal(E.transitTooFar("2027-04-18", "2027-04-18"), null);
});
test("transitTooFar: opens Jan 8, 2027 for Apr 18 race", () => {
  const want = { strong: "Transit times open on Jan 8, 2027.", text: "Pick Drive, Bike or Walk for now, or come back then." };
  assert.deepEqual(E.transitTooFar("2027-04-18", "2027-01-07"), want);
  assert.deepEqual(E.transitTooFar("2027-04-18", "2026-12-09"), want);
});
test("transitTooFar: month-end and leap boundaries", () => {
  assert.equal(E.transitTooFar("2027-03-11", "2026-12-01"), null);
  assert.equal(E.transitTooFar("2027-03-12", "2026-12-01").strong, "Transit times open on Dec 2, 2026.");
  assert.equal(E.transitTooFar("2028-03-10", "2027-11-01").strong, "Transit times open on Dec 1, 2027.");
  assert.equal(E.transitTooFar("2028-03-10", "2027-12-01"), null);
  assert.equal(E.transitTooFar("2028-03-01", "2027-11-01").strong, "Transit times open on Nov 22, 2027.");
  assert.equal(E.transitTooFar("2028-06-08", "2028-01-01").strong, "Transit times open on Feb 29, 2028.");
});

// global hygiene
test("copy hygiene: Canadian spelling (the full province name is blocked by the commit hook, so copy says BC)", () => {
  const all = JSON.stringify([
    E.noResults(), E.soldOut("x"), E.detailsMissing(), E.missingAnswers(), E.raceRemoved(), E.noCafes(), E.startNotAnnounced(), E.forecastUnavailable(),
    E.tripStatus({ status: "capped" }), E.tripStatus({ status: "error", reason: "ferry" }), E.tripStatus({ status: "error", reason: "address-not-found" }),
    E.tripStatus({ status: "error", reason: "visitor-limit" }), E.tripStatus({ status: "error", reason: "human-check" }), E.tripStatus(null),
    E.transitTooFar("2027-04-18", "2026-12-09"), E.dotLabel(true), E.dotLabel(false),
  ]);
  assert.ok(!/organiser|neighborhood|Neighborhood/.test(all));
});
