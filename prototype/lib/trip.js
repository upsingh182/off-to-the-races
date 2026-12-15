// Off to the Races: browser client for the trip-time endpoint (PR3 contract, docs/trip-time-contract.md).
// Called only when the runner taps "Finalize my plan". The start address goes in this one request and nowhere else;
// the answer is held in memory by the caller (R90/R91: never saved, shared, or put on a non-Google map).
(function (root) {
  "use strict";

  const URL_PATH = "/api/trip-time";
  const MAX_BODY = 4096;
  // PR3 contract codes; text comes from the boards. "ferry" and "notfound" are for the States lines "drive needs a ferry" and "address not found":
  // the endpoint does not send them yet (contract, "Not in this endpoint"), so today they never arrive; the page is ready for them.
  const REASONS = ["daily", "overnight", "paused", "limit", "verify", "unavailable", "ferry", "notfound", "region"];

  // C10 (Legal LEG-2026-12-10-5): a second Europe signal kept on this device. The browser's time zone is read when the runner taps Finalize;
  // if it is a European zone the page shows the "region" box and sends nothing (no human check, no request). The zone is never sent or stored.
  // List = Legal's: Europe/*, the Atlantic and Arctic islands, Ceuta, and the French outermost regions. A few non-EEA Europe/* zones are gated too (errs safe).
  const EUROPE_ZONES = ["Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Azores", "Atlantic/Reykjavik", "Arctic/Longyearbyen", "Africa/Ceuta",
    "America/Guadeloupe", "America/Martinique", "America/Cayenne", "America/Marigot", "Indian/Reunion", "Indian/Mayotte"];
  const inEuropeZone = (zone) => typeof zone === "string" && (/^Europe\/[A-Za-z_\/+-]+$/.test(zone) || EUROPE_ZONES.indexOf(zone) >= 0);
  function browserZone() {
    try { return new Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; }
  }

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
  // The form of a place ID (S2): kept equal to PLACE_ID in functions/_lib/cafes-request.js by a test.
  const PLACE_ID = /^[A-Za-z0-9_-]{8,200}$/;
  const inBox = (p) => p && typeof p.lat === "number" && typeof p.lng === "number" && p.lat >= 48 && p.lat <= 60 && p.lng >= -139.1 && p.lng <= -114;

  function buildBody(o) {
    const addr = cleanAddress(o.address);
    if (!addr) return null;
    if (["drive", "bike", "walk", "transit"].indexOf(o.mode) < 0) return null;
    if (o.mode === "transit" && (o.stop || o.placeId)) return null; // contract: a café stop with transit is a 400, so none is sent
    if (o.stop && o.placeId) return null; // a picked café and a typed stop are mutually exclusive (S8)
    if (typeof o.token !== "string" || o.token.length < 1 || o.token.length > 2048) return null;
    const body = { race: o.race, distance: o.distance, mode: o.mode, from: { address: addr } };
    if (o.stop) {
      if (!inBox(o.stop)) return null;
      body.stop = { lat: o.stop.lat, lng: o.stop.lng };
    }
    if (o.placeId) {
      if (typeof o.placeId !== "string" || !PLACE_ID.test(o.placeId)) return null;
      body.stopPlaceId = o.placeId; // the place ID only: no name, address or coordinates of the café
    }
    body.token = o.token;
    const text = JSON.stringify(body);
    return new TextEncoder().encode(text).length <= MAX_BODY ? text : null;
  }

  // Text from Google (line and stop names): plain text only, 1 to 80 characters. Anything else is refused, not repaired.
  // eslint-disable-next-line no-control-regex
  const plainText = (v) => typeof v === "string" && v.length >= 1 && v.length <= 80 && !/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v) && v === v.replace(/\s+/g, " ").trim();
  const whole = (v, lo) => Number.isInteger(v) && v >= lo && v <= 600;
  const utcIso = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) && Number.isFinite(Date.parse(v));

  // Transit agency attribution from Google (LEG-2 F4, LEG-3 C6, LEG-4 C8): every agency sent is kept (a sanity bound of 10 stands in
  // for "all"), each with its name as Google wrote it (whitespace tidied, nothing else changed) and, only when it is a plain https
  // link, a link. A name is never cut or stripped: a name with "<", ">" or a control character, or over 80 characters, or a list of
  // more than 10, is malformed and the whole answer becomes the hand-off. A name that is missing, not text or blank has nothing to
  // show and is skipped; a bad link is dropped and the name stays.
  // eslint-disable-next-line no-control-regex
  const REFUSED_CHARS = /[<>\u0000-\u0008\u000e-\u001f\u007f-\u009f]/;
  const MAX_AGENCIES = 10, MAX_AGENCY_NAME = 80;
  // eslint-disable-next-line no-control-regex
  const httpsLink = (v) => typeof v === "string" && v.length <= 200 && /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._~!$&()*+,;=:@%/?-]*)?$/.test(v);
  // Returns the list, or null when it is malformed (the caller hands off).
  function readAgencies(list) {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list) || list.length > MAX_AGENCIES) return null;
    const out = [];
    for (const a of list) {
      if (!a || typeof a !== "object" || typeof a.name !== "string") continue;
      if (REFUSED_CHARS.test(a.name)) return null;          // present but refused: hand-off, never skipped (C6(c))
      const name = a.name.replace(/\s+/g, " ").trim();
      if (!name) continue;                                    // blank: nothing to show
      if (Array.from(name).length > MAX_AGENCY_NAME) return null;
      out.push(httpsLink(a.uri) ? { name, uri: a.uri } : { name });
    }
    return out;
  }

  // Reads the endpoint's answer. Anything unexpected becomes a hand-off, never an invented time.
  // mode "transit" also needs the walk, bus, walk fields (contract section "200, transit").
  function readAnswer(status, json, mode) {
    const bad = { kind: "handoff", reason: "unavailable" };
    if (status !== 200 || !json || typeof json !== "object") return bad;
    if (json.status === "ok" && whole(json.minutes, 1)
      && typeof json.km === "number" && Number.isFinite(json.km) && json.km >= 0 && json.km <= 5000 && json.attribution === "Google Maps") {
      if (mode !== "transit") return { kind: "ok", minutes: json.minutes, km: json.km, attribution: "Google Maps" };
      if (whole(json.walkToStop, 0) && whole(json.busMinutes, 0) && whole(json.walkToStart, 0)
        && plainText(json.line) && plainText(json.fromStop) && plainText(json.toStop)
        && utcIso(json.departAt) && utcIso(json.arriveAt) && Date.parse(json.arriveAt) > Date.parse(json.departAt)) {
        const agencies = readAgencies(json.agencies);
        if (agencies === null) return bad;
        return { kind: "ok", minutes: json.minutes, km: json.km, attribution: "Google Maps", walkToStop: json.walkToStop, busMinutes: json.busMinutes,
          walkToStart: json.walkToStart, line: json.line, fromStop: json.fromStop, toStop: json.toStop, departAt: json.departAt, arriveAt: json.arriveAt,
          agencies: agencies };
      }
      return bad;
    }
    if (json.status === "handoff") return { kind: "handoff", reason: REASONS.indexOf(json.reason) >= 0 ? json.reason : "unavailable" };
    return bad;
  }

  async function requestTrip(o, fetchFn) {
    const body = buildBody(o);
    if (!body) return { kind: "handoff", reason: "unavailable" };
    try {
      const res = await (fetchFn || root.fetch)(URL_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body,
        credentials: "omit", referrerPolicy: "strict-origin", cache: "no-store" });
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      return readAnswer(res.status, json, o.mode);
    } catch (e) {
      return { kind: "handoff", reason: "unavailable" };
    }
  }

  const api = { buildBody, readAnswer, readAgencies, MAX_AGENCIES, MAX_AGENCY_NAME, requestTrip, cleanAddress, inEuropeZone, browserZone, EUROPE_ZONES, inBox, URL_PATH, MAX_BODY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.trip = api; }
})(typeof window !== "undefined" ? window : this);
