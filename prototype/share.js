// Off to the Races: the share link. Pure functions, no DOM, no network, no storage.
// Privacy by design: a link carries ONLY the race id, the travel mode and (if the runner ticks it) a cafe id,
// all in the URL hash, so nothing reaches a server. Everything else on a plan stays on the device (R90).
// Browser: window.OTR.share. Node: require().
(function (root) {
  "use strict";

  const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
  const MODES = ["drive", "transit", "bike", "walk"];
  const TRAVEL = { drive: "driving", transit: "transit", bike: "bicycling", walk: "walking" };
  const DIST_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/;
  const MAX_LINK = 2000;
  const core = typeof require === "function" && typeof module !== "undefined" ? require("./lib/core.js") : root.OTR.core;

  const isId = (v) => typeof v === "string" && ID_RE.test(v);
  const isMode = (v) => typeof v === "string" && MODES.indexOf(v) !== -1;
  const isDist = (v) => typeof v === "string" && DIST_RE.test(v);

  function checkOrigin(o) {
    if (typeof o !== "string") throw new TypeError("origin must be a string");
    if (/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(o)) return o;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(o)) return o;
    throw new TypeError("origin not allowed");
  }

  /** The only fields that ever enter a link: plan.raceId, plan.mode, plan.distanceKey (which distance, e.g. 10K) and plan.cafeId. Anything else is ignored. */
  function buildShareUrl(origin, plan) {
    const base = checkOrigin(origin);
    if (!plan || typeof plan !== "object") throw new TypeError("plan required");
    if (!isId(plan.raceId)) throw new TypeError("bad race id");
    if (!isMode(plan.mode)) throw new TypeError("bad mode");
    let url = base + "/#plan=v1&race=" + plan.raceId + "&mode=" + plan.mode;
    if (plan.distanceKey !== undefined && plan.distanceKey !== null) {
      if (!isDist(plan.distanceKey)) throw new TypeError("bad distance");
      url += "&d=" + plan.distanceKey;
    }
    if (plan.cafeId !== undefined && plan.cafeId !== null) {
      if (!isId(plan.cafeId)) throw new TypeError("bad cafe id");
      url += "&cafe=" + plan.cafeId;
    }
    return url;
  }

  const INVALID = { ok: false, reason: "invalid" };

  /** Read a link (full URL or hash). Unknown parameters are dropped; the result never echoes them. */
  function parseShareLink(input, races) {
    try {
      if (typeof input !== "string" || input.length === 0 || input.length > MAX_LINK) return INVALID;
      const h = input.indexOf("#");
      const body = h === -1 ? input : input.slice(h + 1);
      const seen = new Map();
      for (const pair of body.split("&")) {
        if (pair === "") continue;
        const eq = pair.indexOf("=");
        const rawKey = eq === -1 ? pair : pair.slice(0, eq);
        if (rawKey !== "plan" && rawKey !== "race" && rawKey !== "mode" && rawKey !== "cafe" && rawKey !== "d") continue; // unknown: dropped, never decoded
        if (seen.has(rawKey)) return INVALID;
        seen.set(rawKey, eq === -1 ? "" : decodeURIComponent(pair.slice(eq + 1)));
      }
      if (seen.get("plan") !== "v1") return INVALID;
      const raceId = seen.get("race"), mode = seen.get("mode");
      if (!isId(raceId) || !isMode(mode)) return INVALID;
      let cafeId = null;
      if (seen.has("cafe")) {
        if (!isId(seen.get("cafe"))) return INVALID;
        cafeId = seen.get("cafe");
      }
      let distanceKey = null;
      if (seen.has("d")) {
        if (!isDist(seen.get("d"))) return INVALID;
        distanceKey = seen.get("d");
      }
      const list = Array.isArray(races) ? races : [];
      if (!list.some((r) => r && r.id === raceId)) return { ok: false, reason: "removed" };
      return { ok: true, plan: { raceId: raceId, mode: mode, distanceKey: distanceKey, cafeId: cafeId } };
    } catch (e) {
      return INVALID;
    }
  }

  // The "|" is Google's separator between stops, so it never goes through from our text. Control characters go too.
  const clean = (t) => t.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029|]/g, " ").replace(/ {2,}/g, " ").trim();

  /** Google Maps directions link. No origin: Google uses wherever the friend opens it. Travel mode follows the plan. */
  function mapsDirectionsUrl(opts) {
    const o = opts || {};
    if (typeof o.destination !== "string" || clean(o.destination) === "") throw new TypeError("destination required");
    let url = "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(clean(o.destination));
    if (typeof o.cafe === "string" && clean(o.cafe) !== "" && o.mode !== "transit") url += "&waypoints=" + encodeURIComponent(clean(o.cafe));
    return url + "&travelmode=" + (Object.prototype.hasOwnProperty.call(TRAVEL, o.mode) ? TRAVEL[o.mode] : "driving");
  }

  // L1-L8 (Legal, Dec 15 round 2): a Google Maps trip link that holds a picked café as its PLACE ID only. The ID is the one Places value we may keep or pass on; the café's
  // name, address, hours and coordinates are never in it. "waypoints" must be there for the ID to count, so it holds our own start-area text (the race's, not Google's).
  // Built in the browser: no request, nothing stored. Same form as PLACE_ID in functions/_lib/cafes-request.js (a test keeps them equal).
  const PLACE_ID = /^[A-Za-z0-9_-]{8,200}$/;
  const MAX_MAPS_URL = 2048; // the limit Google's Maps URLs page states
  const MAX_ORIGIN = 200;
  const isPlaceId = (v) => typeof v === "string" && PLACE_ID.test(v);
  function tripUrl(opts, withOrigin) {
    const o = opts || {};
    if (typeof o.destination !== "string" || clean(o.destination) === "") throw new TypeError("destination required");
    if (typeof o.area !== "string" || clean(o.area) === "") throw new TypeError("area required");
    const q = [["api", "1"]];
    if (withOrigin && typeof o.origin === "string" && clean(o.origin) !== "") {
      const origin = clean(o.origin);
      if (origin.length > MAX_ORIGIN) return null;
      q.push(["origin", origin]);
    }
    q.push(["destination", clean(o.destination)]);
    q.push(["travelmode", Object.prototype.hasOwnProperty.call(TRAVEL, o.mode) ? TRAVEL[o.mode] : "driving"]);
    // Transit takes no stop (L5): the link then holds the trip without the café, never a silent half.
    if (o.mode !== "transit" && isPlaceId(o.placeId)) { q.push(["waypoints", clean(o.area)]); q.push(["waypoint_place_ids", o.placeId]); }
    const url = "https://www.google.com/maps/dir/?" + q.map((p) => encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1])).join("&");
    return url.length <= MAX_MAPS_URL ? url : null;
  }
  /** The link that is sent to someone else or saved in a calendar: NO origin, whatever is passed in (L3, L8). null when it would be over 2,048 characters. */
  function mapsTripShareUrl(opts) { return tripUrl(opts, false); }
  /** The link for the runner's own tap: may carry the runner's own starting point as origin (the privacy page says the links they tap carry it). */
  function mapsTripRunnerUrl(opts) { return tripUrl(opts, true); }

  /** Text for the phone's Send sheet. The caller adds the link; no times of any kind. */
  function shareText(race, plan) {
    const name = race && typeof race.name === "string" ? race.name : "Race plan";
    return { title: name, text: race && race.date ? name + ", " + core.fmtMed(race.date) : name };
  }

  const api = { buildShareUrl, parseShareLink, mapsDirectionsUrl, shareText, mapsTripShareUrl, mapsTripRunnerUrl, isPlaceId, PLACE_ID };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.share = api; }
})(typeof window !== "undefined" ? window : globalThis);
