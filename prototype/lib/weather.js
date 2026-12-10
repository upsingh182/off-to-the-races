// Off to the Races: weather rows for the race page (and, later, the plan page). Loaded in the browser as
// window.OTR.weather and in Node tests with require().
//  - "Usually": the long-term monthly normals of the nearest Environment and Climate Change Canada station
//    (https://api.weather.gc.ca, OGC API, collection climate-normals). The only thing sent is the start area of the race
//    (a coarse box) and the month: nothing about the runner. Results are kept in memory only (no storage).
//  - "Sunrise": worked out on the device (lib/solar.js).
// The wording buckets (rain share, wind, wet, early/mid/late, temperature rule, station name) are suggestions that
// reproduce the Race board's example; they are listed as owner questions.
(function (root) {
  "use strict";
  const core = typeof module !== "undefined" && module.exports ? require("./core.js") : root.OTR.core;
  const solar = typeof module !== "undefined" && module.exports ? require("./solar.js") : root.OTR.solar;
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December"];
  const ORIGIN = "https://api.weather.gc.ca";
  const ITEMS = ORIGIN + "/collections/climate-normals/items";
  // Search ladder (degrees each side of the start area): about 28 km, 56 km, 111 km, 222 km north-south.
  const RADII = [0.25, 0.5, 1, 2];
  const MAX_CANDIDATES = 3;
  const TIMEOUT_MS = 10000;
  // ECCC normal ids used: 1 mean daily temperature, 5 mean daily maximum, 69 days with precipitation >= 0.2 mm,
  // 90 mean hourly wind speed (km/h).
  const ID = { MEAN: 1, MAX: 5, PRECIP_DAYS: 69, WIND: 90 };
  // Accepted value ranges per normal (°C, days, km/h); anything else is treated as missing.
  const RANGE = { 1: [-50, 50], 5: [-50, 50], 69: [0, 31], 90: [0, 150] };

  const monthNum = (iso) => Number(iso.slice(5, 7));
  const daysIn = (iso) => new Date(Date.UTC(Number(iso.slice(0, 4)), monthNum(iso), 0)).getUTCDate();

  function sunriseText(r) {
    const c = r && r.start_coords;
    if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") return null;
    const m = solar.sunriseLocalMinutes(c.lat, c.lng, r.date, core.pacificOffsetMinutes(r.date));
    return m === null ? null : core.fmtClock(m);
  }

  // ---------- wording ----------
  function monthPart(iso) {
    const d = Number(iso.slice(8, 10));
    return d <= 10 ? "early" : d <= 20 ? "mid" : "late";
  }
  const rainPhrase = (s) => (s < 0.15 ? "few" : s < 0.35 ? "about a quarter of" : s < 0.65 ? "about half of" : s < 0.85 ? "most" : "nearly all");
  const windPhrase = (kmh) => (kmh < 15 ? "light wind" : kmh < 25 ? "breezy" : "windy");
  const wetPhrase = (s) => (s >= 0.35 ? "often wet" : s >= 0.15 ? "sometimes wet" : "mostly dry");

  // "VICTORIA INT'L A" -> "Victoria Airport"; a few known abbreviations stay capitals.
  const KEEP_CAPS = new Set(["CDA", "UBC", "SFU", "RF", "BC", "CS"]);
  function stationName(raw) {
    // Plain text only, at most 60 characters (Security R8-2026-12-09-ECCC).
    // eslint-disable-next-line no-control-regex
    const clean = String(raw || "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f-\u009f<>]/g, " ").slice(0, 60);
    const words = clean.trim().split(/\s+/).filter((w) => !/^INT'?L$/i.test(w));
    return words.map((w, i) => {
      if (i === words.length - 1 && i > 0 && w === "A") return "Airport";
      if (KEEP_CAPS.has(w.toUpperCase())) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(" ");
  }

  function summarise(features, daysInMonth) {
    const v = {};
    let station = null;
    for (const f of features || []) {
      const p = f && f.properties;
      if (!p || typeof p.VALUE !== "number" || !Number.isFinite(p.VALUE)) continue;
      const r = RANGE[p.NORMAL_ID];
      if (r && (p.VALUE < r[0] || p.VALUE > r[1])) continue; // outside physical range: ignore
      v[p.NORMAL_ID] = p.VALUE;
      station = station || p.STATION_NAME;
    }
    const has = (k) => typeof v[k] === "number";
    // Daytime figure: halfway between the month's average temperature and its average daily high.
    const tempC = has(ID.MEAN) ? Math.round(has(ID.MAX) ? (v[ID.MEAN] + v[ID.MAX]) / 2 : v[ID.MEAN]) : null;
    return { tempC, rainShare: has(ID.PRECIP_DAYS) ? v[ID.PRECIP_DAYS] / daysInMonth : null,
      windKmh: has(ID.WIND) ? v[ID.WIND] : null, station };
  }

  function usuallyText(s, iso) {
    const when = monthPart(iso) + "-" + MONTHS[monthNum(iso) - 1];
    return [s.tempC === null ? null : s.tempC + "°C",
      s.rainShare === null ? null : "rain on " + rainPhrase(s.rainShare) + " " + when + " days",
      s.windKmh === null ? null : windPhrase(s.windKmh)].filter(Boolean).join(" · ");
  }
  function previewUsually(s, iso) {
    const t = s.tempC === null ? null : s.tempC + "°C";
    const wet = s.rainShare === null ? null : wetPhrase(s.rainShare);
    const what = [t, wet].filter(Boolean).join(" and ");
    return what ? "usually " + what + " in " + monthPart(iso) + " " + MONTHS[monthNum(iso) - 1] : "";
  }
  const sourceNote = (rawStation) => "\"Usually\" is the long-term average for the nearest weather station (" + stationName(rawStation)
    + "). Data Source: Environment and Climate Change Canada.";

  // ---------- Environment Canada client ----------
  const cache = new Map();
  function _clear() { cache.clear(); }

  function getJson(url, fetchFn) {
    const f = fetchFn || (typeof root.fetch === "function" ? root.fetch.bind(root) : null);
    if (!f) return Promise.reject(new Error("no network access"));
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    const opts = { credentials: "omit", referrerPolicy: "no-referrer", mode: "cors", headers: { Accept: "application/json" } };
    if (ctl) opts.signal = ctl.signal;
    return Promise.resolve(f(url, opts)).then((res) => {
      if (!res || !res.ok) throw new Error("weather service answered " + (res && res.status));
      return res.json();
    }).then((body) => {
      if (!body || !Array.isArray(body.features)) throw new Error("weather service answer not understood");
      return body.features;
    }).finally(() => { if (timer) clearTimeout(timer); });
  }
  function memo(key, make) {
    if (!cache.has(key)) cache.set(key, make().catch((e) => { cache.delete(key); throw e; }));
    return cache.get(key);
  }
  function km(lat1, lng1, lat2, lng2) {
    const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(a));
  }
  const q = (o) => Object.keys(o).map((k) => k + "=" + o[k]).join("&");

  // Nearest stations that report wind, widening the search box until there are some.
  async function candidates(lat, lng, month, fetchFn) {
    for (const r of RADII) {
      const bbox = [lng - r, lat - r, lng + r, lat + r].map((n) => n.toFixed(2)).join(",");
      const url = ITEMS + "?" + q({ f: "json", limit: 100, CURRENT_FLAG: "Y", NORMAL_ID: ID.WIND, MONTH: month, bbox });
      const feats = await memo("near:" + month + ":" + bbox, () => getJson(url, fetchFn));
      const list = feats.filter((x) => x && x.geometry && Array.isArray(x.geometry.coordinates) && x.properties)
        .map((x) => ({ id: x.properties.STN_ID, d: km(lat, lng, x.geometry.coordinates[1], x.geometry.coordinates[0]) }))
        .sort((a, b) => a.d - b.d);
      if (list.length) return list.slice(0, MAX_CANDIDATES);
    }
    return [];
  }

  // Resolves to {tempC, rainShare, windKmh, station} for the race's month, or rejects (the page then hides the row).
  async function load(race, fetchFn) {
    const c = race && race.start_coords;
    if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") throw new Error("no start area for this race");
    const month = monthNum(race.date), days = daysIn(race.date);
    for (const st of await candidates(c.lat, c.lng, month, fetchFn)) {
      const url = ITEMS + "?" + q({ f: "json", limit: 500, CURRENT_FLAG: "Y", STN_ID: st.id, MONTH: month });
      const s = summarise(await memo("stn:" + st.id + ":" + month, () => getJson(url, fetchFn)), days);
      if (s.tempC !== null && s.rainShare !== null) return s;
    }
    throw new Error("no weather station with normals near this race");
  }

  const api = { sunriseText, monthPart, rainPhrase, windPhrase, wetPhrase, stationName, summarise, usuallyText,
    previewUsually, sourceNote, load, _clear };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.weather = api; }
})(typeof window !== "undefined" ? window : this);
