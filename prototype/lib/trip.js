// Off to the Races: browser client for the trip-time endpoint (PR3 contract, docs/trip-time-contract.md).
// Called only when the runner taps "Finalize my plan". The start address goes in this one request and nowhere else;
// the answer is held in memory by the caller (R90/R91: never saved, shared, or put on a non-Google map).
(function (root) {
  "use strict";

  const URL_PATH = "/api/trip-time";
  const MAX_BODY = 4096;
  const REASONS = ["daily", "overnight", "paused", "limit", "verify", "unavailable"]; // PR3 contract codes; text comes from the boards

  // Address text for the request: 3 to 200 characters, no control characters, and nothing that JSON would escape.
  function cleanAddress(s) {
    if (typeof s !== "string") return null;
    // eslint-disable-next-line no-control-regex
    // C0/C1 controls, U+2028/U+2029, quotes, backslashes and lone surrogates (JSON would write those as \u escapes).
    const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029"\\]/g, " ")
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, (m, pre) => (pre === undefined ? " " : pre + " "))
      .replace(/\s+/g, " ").trim();
    return t.length >= 3 && t.length <= 200 ? t : null;
  }
  const inBox = (p) => p && typeof p.lat === "number" && typeof p.lng === "number" && p.lat >= 48 && p.lat <= 60 && p.lng >= -139.1 && p.lng <= -114;

  function buildBody(o) {
    const addr = cleanAddress(o.address);
    if (!addr) return null;
    if (["drive", "bike", "walk"].indexOf(o.mode) < 0) return null;
    if (typeof o.token !== "string" || o.token.length < 1 || o.token.length > 2048) return null;
    const body = { race: o.race, distance: o.distance, mode: o.mode, from: { address: addr } };
    if (o.stop) {
      if (!inBox(o.stop)) return null;
      body.stop = { lat: o.stop.lat, lng: o.stop.lng };
    }
    body.token = o.token;
    const text = JSON.stringify(body);
    return new TextEncoder().encode(text).length <= MAX_BODY ? text : null;
  }

  // Reads the endpoint's answer. Anything unexpected becomes a hand-off, never an invented time.
  function readAnswer(status, json) {
    if (status !== 200 || !json || typeof json !== "object") return { kind: "handoff", reason: "unavailable" };
    if (json.status === "ok" && Number.isInteger(json.minutes) && json.minutes >= 1 && json.minutes <= 600
      && typeof json.km === "number" && json.attribution === "Google Maps") {
      return { kind: "ok", minutes: json.minutes, km: json.km, attribution: "Google Maps" };
    }
    if (json.status === "handoff") return { kind: "handoff", reason: REASONS.indexOf(json.reason) >= 0 ? json.reason : "unavailable" };
    return { kind: "handoff", reason: "unavailable" };
  }

  async function requestTrip(o, fetchFn) {
    const body = buildBody(o);
    if (!body) return { kind: "handoff", reason: "unavailable" };
    try {
      const res = await (fetchFn || root.fetch)(URL_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body,
        credentials: "omit", referrerPolicy: "strict-origin", cache: "no-store" });
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      return readAnswer(res.status, json);
    } catch (e) {
      return { kind: "handoff", reason: "unavailable" };
    }
  }

  const api = { buildBody, readAnswer, requestTrip, cleanAddress, URL_PATH, MAX_BODY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.trip = api; }
})(typeof window !== "undefined" ? window : this);
