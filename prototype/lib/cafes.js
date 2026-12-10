// Off to the Races: cafés near the race's start area, from OpenStreetMap (Overpass API). Loaded in the browser as
// window.OTR.cafes and in Node tests with require().
// Security conditions: Security R8 review R8-2026-12-09-OVERPASS. One question per plan page view (kept in memory per
// race id), a radius of at most 1 km around the race's start area, at most 20 places, 10 s timeout, at most one retry,
// no credentials, no referrer. The question holds only the start-area coordinates, never anything about the runner.
// Every record is checked before use (security-pr4 m5). Nothing is stored.
// Data © OpenStreetMap contributors (ODbL), shown wherever café data shows.
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const core = node ? require("./core.js") : root.OTR.core;
  const trip = node ? require("./trip.js") : root.OTR.trip;

  const ENDPOINT = "https://overpass-api.de/api/interpreter";
  const RADIUS_M = 1000;
  const CAP = 20;
  const TIMEOUT_MS = 10000;
  const MAX_SCAN = 60; // records looked at before the cap, so a hostile answer cannot make the page do endless work
  const KEEP_M = 1500; // a way's centre can sit a little outside the search circle
  const CREDIT = "© OpenStreetMap contributors";
  const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
  const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

  // ---------- the question ----------
  function buildQuery(lat, lng) {
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || !trip.inBox({ lat, lng })) throw new RangeError("start area outside BC");
    const at = "(around:" + RADIUS_M + "," + Number(lat.toFixed(3)) + "," + Number(lng.toFixed(3)) + ")";
    return "[out:json][timeout:10];(nwr[\"amenity\"=\"cafe\"]" + at + ";nwr[\"amenity\"=\"fast_food\"][\"cuisine\"~\"coffee_shop|breakfast|donut|bagel\"]" + at + ";);out center tags " + CAP + ";";
  }

  // ---------- opening_hours (the common forms; anything else is unknown) ----------
  const TIME = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;
  function readSpans(text) {
    const out = [];
    for (const part of text.split(",")) {
      const m = TIME.exec(part.trim());
      if (!m) return null;
      const h1 = +m[1], mi1 = +m[2], h2 = +m[3], mi2 = +m[4];
      if (h1 > 24 || h2 > 24 || mi1 > 59 || mi2 > 59 || (h1 === 24 && mi1) || (h2 === 24 && mi2)) return null;
      const s = h1 * 60 + mi1;
      let e = h2 * 60 + mi2;
      if (e === s) return null;
      if (e < s || (e === 0)) e += 1440; // closes after midnight ("18:00-00:00" is until midnight)
      out.push([s, e]);
    }
    return out.length ? out : null;
  }
  // "Mo-Fr,Su" -> day numbers (0 = Sunday); public-holiday words are dropped. null when it is not just weekdays.
  function readDays(text) {
    const days = new Set();
    let sawDay = false;
    for (const tok of text.split(",")) {
      const t = tok.trim();
      if (t === "PH") continue;
      const m = /^(Su|Mo|Tu|We|Th|Fr|Sa)(?:-(Su|Mo|Tu|We|Th|Fr|Sa))?$/.exec(t);
      if (!m) return null;
      sawDay = true;
      let a = DAYS.indexOf(m[1]);
      const b = m[2] ? DAYS.indexOf(m[2]) : a;
      for (let i = 0; i < 8; i++) { days.add(a); if (a === b) break; a = (a + 1) % 7; }
    }
    return sawDay ? days : "ph-only";
  }
  function hoursTable(raw) {
    if (typeof raw !== "string" || raw.length > 300) return null;
    const str = raw.trim().replace(/\s+/g, " ");
    if (!str) return null;
    if (/^24\/7$/i.test(str)) return [0, 1, 2, 3, 4, 5, 6].map(() => [[0, 1440]]);
    const table = [null, null, null, null, null, null, null];
    let any = false;
    for (const chunk of str.split(";")) {
      const c = chunk.trim();
      if (!c) continue;
      const add = [null, null, null, null, null, null, null];
      // A comma that follows a time and precedes a weekday starts another rule that adds to this one.
      for (const sub of c.split(/(?<=\d),\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)\b)/)) {
        const m = /^(?:([A-Za-z][A-Za-z,-]*)\s+)?(\d[\d:,\s-]*|off|closed)$/.exec(sub.trim());
        if (!m) return null;
        let days;
        if (m[1] === undefined) days = new Set([0, 1, 2, 3, 4, 5, 6]);
        else { days = readDays(m[1]); if (days === null) return null; if (days === "ph-only") continue; }
        const body = m[2];
        const sp = body === "off" || body === "closed" ? [] : readSpans(body.replace(/\s+/g, ""));
        if (sp === null) return null;
        for (const d of days) add[d] = (add[d] || []).concat(sp);
        any = true;
      }
      for (let d = 0; d < 7; d++) if (add[d]) table[d] = add[d];
    }
    return any ? table : null;
  }
  // Open spans for one calendar day: [[start, end], ...] in minutes after midnight, [] when closed, null when unknown.
  function parseHours(raw, iso) {
    const table = hoursTable(raw);
    if (!table) return null;
    const wd = new Date(iso + "T00:00:00Z").getUTCDay();
    const prev = table[(wd + 6) % 7] || [];
    const own = (table[wd] || []).map((s) => [s[0], Math.min(s[1], 1440)]);
    const spill = prev.filter((s) => s[1] > 1440).map((s) => [0, s[1] - 1440]);
    const all = spill.concat(own).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const s of all) {
      const last = merged[merged.length - 1];
      if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
      else merged.push([s[0], s[1]]);
    }
    return merged;
  }
  function formatHours(spans, iso) {
    const day = core.fmtFull(iso).slice(0, 3);
    return day + " " + spans.map((s) => core.fmtClock(s[0]) + "–" + core.fmtClock(s[1])).join(", ");
  }
  // open: true/false/null (unknown); opensAt: the next opening after this minute, or null.
  function openState(spans, minute) {
    if (!Array.isArray(spans)) return { open: null, opensAt: null };
    if (spans.some((s) => s[0] <= minute && minute < s[1])) return { open: true, opensAt: null };
    const next = spans.filter((s) => s[0] > minute).map((s) => s[0]).sort((a, b) => a - b)[0];
    return { open: false, opensAt: next === undefined ? null : next };
  }

  // ---------- records ----------
  // Plain text: markup and control characters become spaces, runs of spaces collapse.
  function plain(v, max) {
    if (typeof v !== "string" || v.length > 400) return null;
    // eslint-disable-next-line no-control-regex
    const t = v.replace(/<[^>]*>/g, " ").replace(/[<>\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
    return t.length >= 1 && t.length <= max ? t : null;
  }
  function validateElement(el) {
    if (!el || typeof el !== "object" || !el.tags || typeof el.tags !== "object" || Array.isArray(el.tags)) return null;
    const pt = el.type === "node" ? { lat: el.lat, lng: el.lon } : el.center && typeof el.center === "object" ? { lat: el.center.lat, lng: el.center.lon } : null;
    if (!pt || typeof pt.lat !== "number" || typeof pt.lng !== "number" || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng) || !trip.inBox(pt)) return null;
    const name = plain(el.tags.name, 80);
    if (!name) return null;
    const where = [plain(el.tags["addr:street"], 80), plain(el.tags["addr:city"], 80)].filter(Boolean).join(", ");
    const oh = el.tags.opening_hours;
    return { name, where, lat: pt.lat, lng: pt.lng, hoursRaw: typeof oh === "string" && oh.length <= 300 ? oh : null };
  }
  function km(a, b) {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(x));
  }

  // The list for a race date: checked records, closed-all-day places left out, known hours first (earliest opening,
  // then distance), places with unknown hours last, at most CAP.
  function prepare(json, race) {
    if (json && typeof json.remark === "string" && /error|timed out|out of memory/i.test(json.remark)) throw new Error("map service remark");
    const els = json && Array.isArray(json.elements) ? json.elements.slice(0, MAX_SCAN) : [];
    const c = race.start_coords;
    const seen = [];
    const list = [];
    for (const el of els) {
      const r = validateElement(el);
      if (!r) continue;
      const distanceM = Math.round(km(c, r) * 1000);
      if (distanceM > KEEP_M) continue;
      if (seen.some((s) => s.name.toLowerCase() === r.name.toLowerCase() && km(s, r) < 0.1)) continue;
      seen.push(r);
      const spans = r.hoursRaw === null ? null : parseHours(r.hoursRaw, race.date);
      if (spans && !spans.length) continue; // closed all day on the race date
      list.push({ name: r.name, where: r.where, lat: r.lat, lng: r.lng, distanceM, spans, hours: spans ? formatHours(spans, race.date) : null });
    }
    const key = (x) => (x.spans ? x.spans[0][0] : Infinity);
    list.sort((a, b) => (key(a) === key(b) ? 0 : key(a) < key(b) ? -1 : 1) || a.distanceM - b.distanceM || (a.name < b.name ? -1 : 1));
    return list.slice(0, CAP);
  }

  // ---------- network ----------
  const cache = new Map();
  function _clear() { cache.clear(); }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function once(query, fetchFn, timeoutMs) {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    const opts = { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(query),
      credentials: "omit", referrerPolicy: "no-referrer", mode: "cors", cache: "no-store" };
    if (ctl) opts.signal = ctl.signal;
    try {
      const res = await fetchFn(ENDPOINT, opts);
      if (!res || !res.ok) { const e = new Error("map service answered " + (res && res.status)); e.status = res && res.status; throw e; }
      return await res.json();
    } finally { if (timer) clearTimeout(timer); }
  }

  function load(race, fetchFn, o) {
    const opt = o || {};
    const c = race && race.start_coords;
    if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") return Promise.reject(new Error("no start area for this race"));
    if (cache.has(race.id)) return cache.get(race.id);
    const f = fetchFn || (typeof root.fetch === "function" ? root.fetch.bind(root) : null);
    if (!f) return Promise.reject(new Error("no network access"));
    const p = (async () => {
      const q = buildQuery(c.lat, c.lng);
      let json;
      try { json = await once(q, f, opt.timeoutMs || TIMEOUT_MS); } catch (e) {
        if (e && e.status === 429) throw e; // asked too often: do not ask again
        await wait(opt.retryDelayMs === undefined ? 1500 : opt.retryDelayMs);
        json = await once(q, f, opt.timeoutMs || TIMEOUT_MS); // the one retry
      }
      return prepare(json, race);
    })();
    cache.set(race.id, p);
    p.catch(() => { if (cache.get(race.id) === p) cache.delete(race.id); });
    return p;
  }

  const api = { buildQuery, parseHours, formatHours, openState, validateElement, prepare, load, _clear, RADIUS_M, CAP, TIMEOUT_MS, CREDIT, OSM_COPYRIGHT_URL, ENDPOINT };
  if (node) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.cafes = api; }
})(typeof window !== "undefined" ? window : this);
