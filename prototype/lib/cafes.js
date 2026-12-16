// Off to the Races: browser client for the café endpoint (Legal, Dec 15 2026: legal-places-cafes-refresh). Loaded in the browser as
// window.OTR.cafes and in Node tests with require().
//   C1   called only when the runner taps "Show cafés": never on load, never prefetched.
//   C10  the request holds a race id and a distance key (plus, on the second step, the human-check token). Never a coordinate, an address or
//        the runner's starting point: the server looks up the race's own start.
//   C13  the answer is held in memory by the caller: never saved, put in a URL, shared, added to the calendar file or printed.
//   C5   every place the server sends is returned, in order: nothing is filtered, sorted, cut or hidden here.
// Text from Google is shown as text only (textContent), never as HTML. The page checks it again here: a bad answer becomes the fallback.
(function (root) {
  "use strict";

  const URL_PATH = "/api/cafes";
  const MAX_BODY = 4096;
  // The owner decides the words (kept equal to BOX_TITLE in functions/_lib/cafes-request.js by a test). Never "best" or "recommended".
  const BOX_TITLE = "Fuel Up. (Coffee / Breakfast)";
  // Words the owner decides. Each placeholder lives here once and nowhere else (the page and the tests read it from this object).
  const COPY = {
    creditLead: "Places from ",   // R2: before the logo
    orderLine: "Listed nearest first, in Google Maps' order.", // board r6, credit line 1 (list panel only)
    loadingText: "Getting caf\u00e9s\u2026", // board r6 loading state (visible)
    ownLabel: "Or add your own stop",
    ownLabelUnavailable: "Add your own cafe to stop at", // U's spelling (Legal D; board r6 unavailable state)
    footOsm: "Start areas: ",     // board r6 sources footer
    footCafes: "Caf\u00e9s: ",
    creditAnd: " and ",           // R2: "Google Maps and {provider}"
    pickLabel: "Use as my stop",  // S7: on every place, closed ones too
    pickedLabel: "Your stop. Tap to remove.", // the same button once picked
    stopTitle: "Stop (30 min)",   // S3/S4: our own timeline row and what print shows; the café's name is never in it
    showLabel: "Show caf\u00e9s",  // C1: the idle button
    busyText: "Getting caf\u00e9s.", // C1: read out while it loads
    mapsLinkText: "Open this trip in Google Maps", // L4: text only, for the runner
  };
  const REASONS = ["paused", "daily", "limit", "verify", "unavailable", "region"];
  const STATES = ["open", "closed", "unknown"];
  const MAPS_HOSTS = ["maps.google.com", "www.google.com", "google.com", "maps.app.goo.gl", "goo.gl"];
  const MAX_PLACES = 20;
  // The form of a place ID (S2). Kept equal to PLACE_ID in functions/_lib/cafes-request.js by a test.
  const PLACE_ID = /^[A-Za-z0-9_-]{8,200}$/;

  // The race's start coordinates are place precision only when the data says so; a city centre is not a start (the server agrees).
  const canSearch = (race, distance) => !!(race && race.start_coords && race.start_coords.precision === "place" && distance && typeof distance.start_time === "string" &&
    /^(1[0-2]|[1-9]):[0-5][0-9] (AM|PM)$/.test(distance.start_time));

  function buildBody(o) {
    if (!o || typeof o.race !== "string" || typeof o.distance !== "string") return null;
    const body = { race: o.race, distance: o.distance };
    if (o.token !== undefined && o.token !== null) {
      if (typeof o.token !== "string" || o.token.length < 1 || o.token.length > 2048) return null;
      body.token = o.token;
    }
    const text = JSON.stringify(body);
    return new TextEncoder().encode(text).length <= MAX_BODY ? text : null;
  }

  // Google's text: plain text, as the server passed it on. Anything with markup characters or controls, or too long, is refused (not repaired).
  const REFUSED = /[<>\u0000-\u0008\u000e-\u001f\u007f-\u009f\u2028\u2029]/;
  const plainText = (v, max) => typeof v === "string" && v.length >= 1 && Array.from(v).length <= max && !REFUSED.test(v);
  const httpsLink = (v, hosts) => {
    if (typeof v !== "string" || v.length > 300 || !/^https:\/\//.test(v)) return false;
    let u;
    try { u = new URL(v); } catch (e) { return false; }
    return !u.username && !u.password && (!hosts || hosts.indexOf(u.hostname) >= 0);
  };

  function readPlace(p) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    if (typeof p.id !== "string" || !PLACE_ID.test(p.id)) return null;
    if (!plainText(p.name, 120) || !httpsLink(p.mapsUri, MAPS_HOSTS) || STATES.indexOf(p.state) < 0) return null;
    if (p.address !== undefined && !plainText(p.address, 160)) return null;
    let hours = null;
    if (p.hours !== undefined) {
      if (!Array.isArray(p.hours) || p.hours.length < 1 || p.hours.length > 7 || !p.hours.every((l) => plainText(l, 80))) return null;
      hours = p.hours.slice();
    }
    // Which hours the label came from (R1). Optional, but when it is there it must be one of the two words.
    if (p.hoursKind !== undefined && p.hoursKind !== "current" && p.hoursKind !== "regular") return null;
    if (p.hours !== undefined && p.hoursKind === undefined) return null;
    let attributions = [];
    if (p.attributions !== undefined) {
      if (!Array.isArray(p.attributions) || p.attributions.length > 5) return null;
      for (const a of p.attributions) {
        if (!a || !plainText(a.name, 80)) return null;
        attributions.push(httpsLink(a.uri, null) ? { name: a.name, uri: a.uri } : { name: a.name });
      }
    }
    return { id: p.id, name: p.name, mapsUri: p.mapsUri, address: p.address || null, state: p.state, hoursKind: p.hoursKind || null, hours, attributions };
  }

  // The server's answer. Anything unexpected becomes a hand-off, never an invented place.
  function readAnswer(status, json) {
    const bad = { kind: "handoff", reason: "unavailable" };
    if (status !== 200 || !json || typeof json !== "object") return bad;
    if (json.status === "check") return { kind: "check" };
    if (json.status === "handoff") return { kind: "handoff", reason: REASONS.indexOf(json.reason) >= 0 ? json.reason : "unavailable" };
    if (json.status === "ok" && json.attribution === "Google Maps" && Array.isArray(json.places) && json.places.length <= MAX_PLACES) {
      const out = [];
      for (const p of json.places) {
        const one = readPlace(p);
        if (!one) return bad;
        out.push(one);
      }
      return { kind: "ok", places: out };
    }
    return bad;
  }

  async function requestCafes(o, fetchFn) {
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

  // The fallback when cafés cannot be shown: a Google Maps search the runner opens themselves. Only the start area's name is in it.
  function fallbackUrl(startArea) {
    const q = "coffee and breakfast near " + String(startArea || "").replace(/\s+/g, " ").trim() + ", BC";
    return "https://www.google.com/maps/search/?" + new URLSearchParams({ api: "1", query: q }).toString();
  }

  // The label for a place at the race's own start time (Legal C4, C7, R1): ours, named for its source. Hours that come from the weekly pattern
  // (kind "regular", the usual case: a race is months away) say "Usually"; only today's-week hours (kind "current") state it flat.
  // A missing kind is read as the weaker claim.
  function hoursLabel(state, start, kind) {
    const usual = kind !== "current";
    if (state === "open") return (usual ? "Usually open at " : "Open at ") + start + " start (Google Maps hours)";
    if (state === "closed") return (usual ? "Usually closed at " : "Closed at ") + start + " start (Google Maps hours)";
    return "Hours unknown";
  }

  const api = { BOX_TITLE, COPY, PLACE_ID, URL_PATH, MAX_BODY, MAX_PLACES, canSearch, buildBody, readAnswer, requestCafes, fallbackUrl, hoursLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.cafes = api; }
})(typeof window !== "undefined" ? window : this);
