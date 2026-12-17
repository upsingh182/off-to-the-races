// Off to the Races: text and date logic shared by the pages (no DOM, no network, no storage).
// Wording comes from the approved boards (canvas f91b64df). Loaded in the browser as window.OTR.core and in
// Node tests with require().
(function (root) {
  "use strict";

  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December"];
  const REPO = "https://github.com/upsingh182/off-to-the-races";

  // ---------- clock and dates (all dates are YYYY-MM-DD calendar days in Pacific time) ----------
  function parseClock(s) {
    const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(typeof s === "string" ? s : "");
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h < 1 || h > 12 || mi > 59) return null;
    return (h % 12) * 60 + mi + (m[3] === "PM" ? 720 : 0);
  }
  function fmtClock(min) {
    const m = ((Math.round(min) % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60), mi = m % 60;
    return ((h % 12) || 12) + ":" + String(mi).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
  }
  function parts(iso) {
    const [y, mo, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y, mo - 1, d));
    return { y, mo: mo - 1, d, wd: t.getUTCDay() };
  }
  function addDays(iso, n) {
    const p = parts(iso);
    return new Date(Date.UTC(p.y, p.mo, p.d + n)).toISOString().slice(0, 10);
  }
  function daysBetween(a, b) {
    const pa = parts(a), pb = parts(b);
    return Math.round((Date.UTC(pb.y, pb.mo, pb.d) - Date.UTC(pa.y, pa.mo, pa.d)) / 86400000);
  }
  const fmtEyebrow = (iso) => { const p = parts(iso); return (DAYS[p.wd] + " · " + MONTHS[p.mo] + " " + p.d + ", " + p.y).toUpperCase(); };
  const fmtFull = (iso) => { const p = parts(iso); return DAYS[p.wd] + ", " + MONTHS[p.mo] + " " + p.d + ", " + p.y; };
  const fmtMed = (iso) => { const p = parts(iso); return DAYS[p.wd].slice(0, 3) + ", " + MONTHS[p.mo].slice(0, 3) + " " + p.d + ", " + p.y; };
  const fmtShort = (iso) => { const p = parts(iso); return DAYS[p.wd].slice(0, 3) + ", " + MONTHS[p.mo].slice(0, 3) + " " + p.d; };
  const fmtMonthDay = (iso) => { const p = parts(iso); return MONTHS[p.mo].slice(0, 3) + " " + p.d; };

  // nth Sunday of a month (n = 1 or 2), as YYYY-MM-DD.
  function nthSunday(y, mo, n) {
    const first = new Date(Date.UTC(y, mo, 1)).getUTCDay();
    return new Date(Date.UTC(y, mo, 1 + ((7 - first) % 7) + 7 * (n - 1))).toISOString().slice(0, 10);
  }
  // Daylight time from the second Sunday of March to the first Sunday of November (by calendar day).
  function isDaylight(iso) {
    const y = Number(iso.slice(0, 4));
    return iso >= nthSunday(y, 2, 2) && iso < nthSunday(y, 10, 1);
  }
  // BC has kept UTC-7 all year since Mar 8, 2026 (clocks did not fall back on Nov 1, 2026); the province calls it
  // Pacific Time. Before that date the old daylight-saving rule applies. One rule for the whole app.
  const PERMANENT_FROM = "2026-03-08";
  const pacificOffsetMinutes = (iso) => (iso >= PERMANENT_FROM || isDaylight(iso) ? -420 : -480);
  const tzName = (iso) => (iso >= PERMANENT_FROM ? "Pacific Time" : isDaylight(iso) ? "Pacific Daylight Time" : "Pacific Standard Time");

  // ---------- race facts ----------
  function findRace(races, id) {
    if (typeof id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return null;
    return (races || []).find((r) => r.id === id) || null;
  }
  function startArea(r) {
    if (!r.location) return r.city;
    return r.location === r.city ? r.city : r.location + ", " + r.city;
  }
  function starts(r) {
    return r.distances.filter((d) => parseClock(d.start_time) !== null);
  }
  function firstStart(r) {
    const s = starts(r).map((d) => parseClock(d.start_time));
    return s.length ? Math.min.apply(null, s) : null;
  }
  function sameStart(r) {
    const s = new Set(starts(r).map((d) => d.start_time));
    return s.size <= 1 && starts(r).length === r.distances.length;
  }
  function startLine(r) {
    const f = firstStart(r);
    if (f === null) return "Start time not announced yet · " + startArea(r);
    return (sameStart(r) ? "Starts " : "First start ") + fmtClock(f) + " " + tzName(r.date) + " at " + startArea(r);
  }
  function startTimeText(r) {
    if (firstStart(r) === null) return null;
    if (sameStart(r)) return fmtClock(firstStart(r)) + " " + tzName(r.date);
    return r.distances.map((d) => d.label + " " + (d.start_time || "not announced yet")).join(" · ") + " · " + tzName(r.date);
  }
  const terrain = (s) => (s === "Mixed" ? "Road + trail" : s);
  function detailsPreview(r) {
    const f = firstStart(r);
    return [fmtShort(r.date), f === null ? null : fmtClock(f), r.location || r.city, terrain(r.surface)].filter(Boolean).join(" · ");
  }

  function priceValue(p) { return p ? Number(p.replace("$", "")) : null; }
  function distancesPreview(r) {
    const prices = r.distances.map((d) => priceValue(d.price)).filter((v) => v !== null);
    const min = prices.length ? Math.min.apply(null, prices) : null;
    // Only when every distance agrees: a race with mixed statuses (say Open and Pending) makes no claim here; each distance row carries its own line.
    const open = r.distances.every((d) => d.status === "Open");
    const allSold = r.distances.every((d) => d.status === "Sold out");
    const minText = min === null ? null : "from $" + (Number.isInteger(min) ? min : min.toFixed(2));
    return [r.distances.map((d) => d.label).join(", "), minText, open ? "Open for enrolment" : allSold ? "Sold out" : null]
      .filter(Boolean).join(" · ");
  }
  // Registration status line (Legal S8). U's placeholder wording for a race whose status is not known yet: change it here only.
  const REGISTRATION_PENDING_LINE = "Registration: status pending";
  const CHECKED_STATUSES = ["Open", "Sold out", "Waitlist", "Closed"];
  function registrationLine(d) {
    if (d && CHECKED_STATUSES.indexOf(d.status) >= 0 && typeof d.status_checked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.status_checked)) {
      const p = parts(d.status_checked);
      return "Registration: " + d.status + " (checked " + MONTHS[p.mo].slice(0, 3) + " " + p.d + ", " + p.y + ")";
    }
    return REGISTRATION_PENDING_LINE;
  }
  function distanceRow(d) {
    const soldOut = d.status === "Sold out";
    return { label: d.label, sub: d.price || "Price not announced yet", soldOut,
      soldNote: soldOut ? "Some races open a waitlist or allow bib transfers. Check the organizer's site" : null };
  }

  // ---------- bib pickup (U, Dec 9; Race board script) ----------
  function windows(early) {
    return early.map((w) => fmtMed(w.date) + (w.time ? ", " + w.time : " · time not announced yet")).join(" or ");
  }
  function bibWhere(p) {
    const at = p.at_start ? "the start area" : p.venue;
    switch (p.type) {
      case "race-morning":
        return at ? "At " + at + " on race day" : "On race day";
      case "not-announced":
        return "On race day" + (at ? " at " + at : "") + " · time not announced yet";
      case "before":
        return windows(p.early) + (p.venue ? " · " + p.venue : "");
      case "either":
        return (at ? "At " + at + " on race day" : "On race day") + ", or early: " + windows(p.early)
          + (p.at_start && p.venue ? " · " + p.venue : "");
      default:
        if (p.venue) return p.venue + " · date and time not announced yet";
        return p.out_of_town && p.out_of_town.venue ? "Not announced yet (out-of-town runners: " + p.out_of_town.venue + ")" : "Not announced yet";
    }
  }
  // U, Dec 9: a note shown under the Bib pickup answer, built from the race data (pickup.out_of_town.from).
  function pickupNote(p) {
    return p && p.out_of_town && p.out_of_town.from ? "Out-of-town runners: race-morning pickup from " + p.out_of_town.from : null;
  }
  function pickupTime(p) {
    return (p.type === "race-morning" || p.type === "either") && p.race_day_time ? "Race morning, " + p.race_day_time : null;
  }
  const BIB_PHRASE = { "race-morning": "Bib pickup on race day", "not-announced": "Bib pickup on race day",
    before: "Bib pickup before race day", either: "Bib pickup on race day or before", unknown: "Bib pickup not announced yet" };
  function bagCheck(r) { return r.bag_check ? (/^yes$/i.test(r.bag_check) ? "Available" : r.bag_check) : null; }
  function gettingThere(r) { return r.transport || null; }
  function missingCount(r) {
    const p = r.pickup;
    const timeUnknown = p.type === "not-announced" || (p.type === "unknown" && !!p.venue)
      || ((p.type === "before" || p.type === "either") && p.early.some((w) => !w.time));
    return (bagCheck(r) ? 0 : 1) + (gettingThere(r) ? 0 : 1) + (timeUnknown ? 1 : 0);
  }
  function checklistPreview(r) {
    const n = missingCount(r);
    const parking = /^on-site parking/i.test(r.transport || "") ? "parking on site" : null;
    return [BIB_PHRASE[r.pickup.type] || BIB_PHRASE.unknown, parking,
      n ? n + (n === 1 ? " detail" : " details") + " not announced yet" : null].filter(Boolean).join(" · ");
  }
  function mostDetailsMissing(r) {
    return !bagCheck(r) && !gettingThere(r) && r.pickup.type === "unknown" && !r.pickup.venue;
  }
  const MOST_MISSING_TEXT = "The organizer hasn't announced bib pickup, bag check or transport yet. We'll add them when they're on the organizer's site.";

  // ---------- weather (the ECCC outlook is held: until it is wired, only the board's "not open"/"unavailable" states) ----------
  // No forecast source is wired in yet (issue #64): once the window opens, say plainly that the page shows typical conditions only.
  const NO_FORECAST = "No forecast on this page. It shows typical conditions only.";
  const forecastOpens = (r) => addDays(r.date, -7);
  function weatherPreview(r, today) {
    return today < forecastOpens(r) ? "Forecast opens " + fmtMonthDay(forecastOpens(r)) : NO_FORECAST;
  }
  function forecastRow(r, today) {
    const f = firstStart(r);
    if (today < forecastOpens(r)) {
      return "Opens about a week before race day (from " + fmtMonthDay(forecastOpens(r)) + ")."
        + (f === null ? "" : " We'll show the forecast for the " + fmtClock(f) + " start.");
    }
    return NO_FORECAST;
  }

  // ---------- home ----------
  function meta(r, withDist) {
    const m = fmtMed(r.date) + " · " + r.city;
    return withDist ? m + " · " + r.distances.map((d) => d.short).join(", ") : m;
  }
  function upcoming(races, today, n) {
    return (races || []).filter((r) => r.date >= today).slice(0, n).map((r) => ({ id: r.id, name: r.name, meta: meta(r, true) }));
  }
  function search(races, q, today) {
    const s = String(q || "").trim().toLowerCase();
    if (!s) return [];
    return (races || []).filter((r) => r.date >= today && r.name.toLowerCase().includes(s)).slice(0, 4)
      .map((r) => ({ id: r.id, name: r.name, meta: meta(r, false) }));
  }
  const NO_RACE = "No BC race by that name.";
  const NO_RACE_HINT = "Check the spelling or try a shorter name.";
  function searchStatus(n) {
    return n ? n + (n === 1 ? " race found" : " races found") : NO_RACE + " " + NO_RACE_HINT;
  }
  // Organizer row: the organizer's name as a link (data: race.organizer.name); with no name, the site's host.
  function organizerLink(r) {
    const o = r.organizer || {};
    return { text: o.name || o.host || "", href: r.registration_url };
  }
  function reportUrl(r) {
    return REPO + "/issues/new?template=correction.yml&title=" + encodeURIComponent("Correction: " + r.name + " (" + r.date + ")");
  }

  // Today's calendar day in Pacific time.
  // Uses the app's own Pacific rule (pacificOffsetMinutes), not the browser's time-zone data, which may be out of date.
  function todayPacific(now) {
    const t = (now || new Date()).getTime();
    let off = pacificOffsetMinutes(new Date(t).toISOString().slice(0, 10));
    off = pacificOffsetMinutes(new Date(t + off * 60000).toISOString().slice(0, 10));
    return new Date(t + off * 60000).toISOString().slice(0, 10);
  }

  // Environment and Climate Change Canada licence, section 3: credit the source and, where possible, link the licence (LEG-2 F9).
  // The credit keeps its exact words; the link is the credit text itself, so the text of a line never changes.
  const ECCC_CREDIT = "Data Source: Environment and Climate Change Canada.";
  const ECCC_LICENCE_URL = "https://eccc-msc.github.io/open-data/licence/readme_en/";
  // text -> nodes: the credit inside text becomes a link to the licence. h is the page's element builder (lib/dom.js).
  function creditNodes(h, text) {
    const i = String(text).indexOf(ECCC_CREDIT);
    if (i < 0) return [text];
    return [text.slice(0, i), h("a", { class: "lic", href: ECCC_LICENCE_URL, target: "_blank", rel: "noopener noreferrer", "aria-label": ECCC_CREDIT + " (opens the licence in a new tab)" }, ECCC_CREDIT), text.slice(i + ECCC_CREDIT.length)];
  }

  // Site credit for the start-area coordinates (OpenStreetMap, ODbL; LEG-4 F8 part 4). U's exact words; "OpenStreetMap contributors" links to the copyright page.
  const OSM_CREDIT_PREFIX = "Race start areas \u00a9 ", OSM_CREDIT_LINK = "OpenStreetMap contributors";
  const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
  const osmCreditNodes = (h) => [OSM_CREDIT_PREFIX, h("a", { class: "osm", href: OSM_COPYRIGHT_URL, target: "_blank", rel: "noopener noreferrer" }, OSM_CREDIT_LINK)];

  const api = { REGISTRATION_PENDING_LINE, registrationLine, ECCC_CREDIT, ECCC_LICENCE_URL, creditNodes, osmCreditNodes, OSM_COPYRIGHT_URL, parseClock, fmtClock, addDays, daysBetween, fmtEyebrow, fmtFull, fmtMed, fmtShort, fmtMonthDay, isDaylight, pacificOffsetMinutes,
    tzName, findRace, startArea, firstStart, startLine, startTimeText, terrain, detailsPreview, distancesPreview, distanceRow,
    bibWhere, pickupNote, pickupTime, bagCheck, gettingThere, checklistPreview, mostDetailsMissing, MOST_MISSING_TEXT, forecastOpens,
    weatherPreview, forecastRow, upcoming, search, searchStatus, NO_RACE, NO_RACE_HINT, organizerLink, reportUrl, todayPacific, REPO };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.core = api; }
})(typeof window !== "undefined" ? window : this);
