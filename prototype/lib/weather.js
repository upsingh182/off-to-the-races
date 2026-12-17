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

  // ---------- race-day forecast (Environment Canada city forecast, collection citypageweather-realtime) ----------
  // Only the start area goes out (a coarse box). The nearest city's forecast is read for the race date; the race-day
  // period is used only when the date is inside the forecast window. Tip thresholds are suggestions (owner questions).
  const CITY_ITEMS = ORIGIN + "/collections/citypageweather-realtime/items";
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const COMPASS = { N: "north", NNE: "north-northeast", NE: "northeast", ENE: "east-northeast", E: "east", ESE: "east-southeast", SE: "southeast",
    SSE: "south-southeast", S: "south", SSW: "south-southwest", SW: "southwest", WSW: "west-southwest", W: "west", WNW: "west-northwest",
    NW: "northwest", NNW: "north-northwest" };
  const TIP_POP = 60, TIP_WIND = 25, TIP_COOL = 10;
  const windName = (abbr) => (typeof abbr === "string" && Object.prototype.hasOwnProperty.call(COMPASS, abbr) ? COMPASS[abbr] : null);
  const FULLNAMES = Object.keys(COMPASS).map((k) => COMPASS[k]);

  // Pacific wall-clock parts of an instant, or null. Uses the app's one Pacific rule (core.pacificOffsetMinutes), so the
  // forecast, sunrise and plan times all agree.
  function pacificParts(iso) {
    const t = typeof iso === "string" && /^\d{4}-\d{2}-\d{2}T/.test(iso) ? Date.parse(iso) : NaN;
    if (!Number.isFinite(t)) return null;
    let off = core.pacificOffsetMinutes(new Date(t).toISOString().slice(0, 10));
    off = core.pacificOffsetMinutes(new Date(t + off * 60000).toISOString().slice(0, 10));
    const local = new Date(t + off * 60000);
    return { date: local.toISOString().slice(0, 10), minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), weekday: WEEKDAYS[local.getUTCDay()].slice(0, 3) };
  }
  const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function pacificStamp(iso) {
    const p = pacificParts(iso);
    return p ? p.weekday + ", " + MON3[Number(p.date.slice(5, 7)) - 1] + " " + Number(p.date.slice(8, 10)) + ", " + core.fmtClock(p.minutes) : null;
  }
  const pacificClock = (iso) => { const p = pacificParts(iso); return p ? core.fmtClock(p.minutes) : null; };

  const num = (x, lo, hi) => (typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi ? x : null);
  const en = (o) => (o && typeof o === "object" ? o.en : undefined);
  function condText(v) {
    // eslint-disable-next-line no-control-regex
    return typeof v === "string" && v.length >= 1 && v.length <= 60 && !/[<>\u0000-\u001f\u007f-\u009f]/.test(v) ? v.trim() : null;
  }
  function tips(f) {
    const out = [];
    const pop = f.pop, wind = f.wind, t = f.temp;
    if (typeof pop === "number" && pop >= TIP_POP) out.push({ title: "Rainy start.", text: "Wear a light rain jacket or a garbage bag until the start, and bring a dry layer for after." });
    if (typeof wind === "number" && wind >= TIP_WIND) out.push({ title: "Windy.", text: "Wind can slow you on open stretches. A cap keeps rain out of your eyes." });
    if (typeof pop === "number" && pop >= TIP_POP && typeof t === "number" && t <= TIP_COOL) out.push({ title: "Cool and wet.", text: "Wind and rain feel colder than " + t + "°C. Stay covered until the start." });
    return out;
  }

  // -> {kind:"ok", f} | {kind:"outside", opensOn} | {kind:"bad"}
  function readForecast(feature, dateIso, startMin) {
    const bad = { kind: "bad" };
    try {
      const p = feature && feature.properties, fg = p && p.forecastGroup;
      if (!fg || !Array.isArray(fg.forecasts) || !fg.forecasts.length) return bad;
      const issued = en(fg.timestamp) || p.lastUpdated;
      const ip = pacificParts(issued);
      if (!ip) return bad;
      // Give every period its calendar day: the names run forward from the issue day ("Thursday", "Thursday night", ...).
      let day = ip.date, last = null;
      const byDay = {};
      for (const fc of fg.forecasts) {
        const m = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)( night)?$/.exec(String(en(fc && fc.period && fc.period.value)));
        if (!m) return bad;
        const want = WEEKDAYS.indexOf(m[1]);
        let k = 0;
        while (k < 7 && new Date(core.addDays(day, k) + "T00:00:00Z").getUTCDay() !== want) k++;
        if (k === 7) return bad;
        day = core.addDays(day, k); last = day;
        if (!m[2]) byDay[day] = fc;
      }
      if (dateIso < ip.date) return bad;
      if (dateIso > last) {
        const span = core.daysBetween(ip.date, last);
        const opens = core.addDays(dateIso, -span);
        return { kind: "outside", opensOn: opens };
      }
      const fc = byDay[dateIso];
      if (!fc) return bad;
      let temp = null, cond = null, pop = null, wind = null, windDir = null;
      const hour = (fg && p.hourlyForecastGroup && Array.isArray(p.hourlyForecastGroup.hourlyForecasts)) ? p.hourlyForecastGroup.hourlyForecasts.find((h) => {
        const hp = pacificParts(h && h.timestamp);
        return hp && hp.date === dateIso && Math.floor(hp.minutes / 60) === Math.floor(startMin / 60);
      }) : null;
      if (hour) {
        temp = num(en(hour.temperature && hour.temperature.value), -60, 50);
        cond = condText(en(hour.condition));
        pop = num(en(hour.lop && hour.lop.value), 0, 100);
        const w = hour.wind;
        wind = num(en(w && w.speed && w.speed.value), 0, 200);
        const full = w && w.direction && en(w.direction.windDirFull);
        windDir = typeof full === "string" && FULLNAMES.indexOf(full.toLowerCase()) >= 0 ? full.toLowerCase() : windName(en(w && w.direction && w.direction.value));
      }
      if (temp === null || cond === null) {
        const high = ((fc.temperatures && fc.temperatures.temperature) || []).find((t) => en(t.class) === "high");
        temp = num(en(high && high.value), -60, 50);
        cond = condText(en(fc.abbreviatedForecast && fc.abbreviatedForecast.textSummary));
        pop = num(en(fc.abbreviatedForecast && fc.abbreviatedForecast.pop && fc.abbreviatedForecast.pop.value), 0, 100);
        if (pop === null) {
          const m = /(\d{1,3}) percent chance/.exec(String(en(fc.cloudPrecip) || ""));
          pop = m ? num(Number(m[1]), 0, 100) : null;
        }
        const wp = fc.winds && Array.isArray(fc.winds.periods) ? fc.winds.periods[0] : null;
        wind = num(en(wp && wp.speed && wp.speed.value), 0, 200);
        windDir = windName(en(wp && wp.direction));
      }
      if (temp === null || cond === null) return bad;
      if (wind === null || windDir === null) { wind = null; windDir = null; }
      const f = { temp: Math.round(temp), cond, pop, wind: wind === null ? null : Math.round(wind), windDir, updated: pacificStamp(issued) };
      if (!f.updated) return bad;
      f.tips = tips(f);
      return { kind: "ok", f };
    } catch (e) { return bad; }
  }

  // Nearest city forecast to the start area, widening the box until there is one.
  async function forecastFor(race, startMin, fetchFn) {
    const c = race && race.start_coords;
    if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") throw new Error("no start area for this race");
    for (const r of RADII) {
      const bbox = [c.lng - r, c.lat - r, c.lng + r, c.lat + r].map((n) => n.toFixed(2)).join(",");
      const url = CITY_ITEMS + "?" + q({ f: "json", limit: 10, bbox });
      const feats = await memo("city:" + bbox, () => getJson(url, fetchFn));
      const list = feats.filter((x) => x && x.geometry && Array.isArray(x.geometry.coordinates) && x.properties && x.properties.forecastGroup)
        .map((x) => ({ x, d: km(c.lat, c.lng, x.geometry.coordinates[1], x.geometry.coordinates[0]) })).sort((a, b) => a.d - b.d);
      if (list.length) return readForecast(list[0].x, race.date, startMin);
    }
    throw new Error("no city forecast near this race");
  }

  const api = { sunriseText, monthPart, rainPhrase, windPhrase, wetPhrase, stationName, summarise, usuallyText,
    previewUsually, sourceNote, load, _clear, readForecast, forecastFor, tips, windName, pacificStamp, pacificClock };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.weather = api; }
})(typeof window !== "undefined" ? window : this);
