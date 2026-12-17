// Off to the Races: the calendar file (.ics), built in the browser. No network, no storage, no DOM.
// The file carries the race-morning timeline and, when pickup is before race day, a bib pickup event. It never
// carries a start address, a trip time or a departure time (R90). Browser: window.OTR.ics. Node: require().
(function (root) {
  "use strict";

  const isNode = typeof require === "function" && typeof module !== "undefined";
  const core = isNode ? require("./lib/core.js") : root.OTR.core;
  const view = isNode ? require("./share-model.js") : root.OTR.shareModel;

  // L8: the owner's words. One constant. The line is followed by a Google Maps link that holds the picked café's place ID and no origin (the café's name is never written).
  const MAPS_LINE = "Google Maps trip with a café stop:";
  const FOOTNOTE = "Times are suggestions, not part of the organizer's schedules. Check the organizer's site before you go.";

  // RFC 5545 TEXT: drop control characters, then escape backslash, semicolon, comma and line breaks.
  function esc(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0085\u2028\u2029]/g, "")
      .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n");
  }

  // Fold at 75 octets (continuation lines begin with one space), never inside a multi-byte character.
  function fold(line) {
    const out = [];
    let cur = "", bytes = 0, limit = 75;
    for (const ch of line) {
      const n = Buffer_len(ch);
      if (bytes + n > limit) { out.push(cur); cur = " "; bytes = 1; limit = 75; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join("\r\n");
  }
  function Buffer_len(ch) {
    const c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const compact = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
  function utc(iso, minOfDay) {
    // Pacific wall-clock to UTC with the app's own rule (core.pacificOffsetMinutes): BC keeps UTC-7 all year from 2026-03-08.
    const [y, m, d] = iso.split("-").map(Number);
    return compact(new Date(Date.UTC(y, m - 1, d, 0, minOfDay - core.pacificOffsetMinutes(iso))));
  }
  const stamp = compact;
  const day = (iso) => iso.replace(/-/g, "");

  // "3–7 PM", "9 AM–12 PM", "3:00–7:00 PM" -> { from, to } as minutes after midnight, or null.
  const RANGE = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*[–-]\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i;
  function parseRange(text) {
    const m = RANGE.exec(typeof text === "string" ? text.trim() : "");
    if (!m) return null;
    const clock = (h, mi, mer) => {
      h = Number(h); mi = Number(mi || 0);
      if (h < 1 || h > 12 || mi > 59) return null;
      return (h % 12) * 60 + mi + (mer.toUpperCase() === "PM" ? 720 : 0);
    };
    const to = clock(m[4], m[5], m[6]);
    let from = clock(m[1], m[2], m[3] || m[6]);
    if (from === null || to === null) return null;
    if (!m[3] && from >= to) from -= 720;
    return from >= 0 && from < to ? { from: from, to: to } : null;
  }

  function uid(race, kind) { return String(race.id).replace(/[^a-z0-9-]/g, "") + "-" + kind + "@off-to-the-races"; }

  function lineList(rows) {
    return rows.map((r) => r.time + " " + r.label + (r.note ? " (" + r.note + ")" : ""));
  }

  /** args = { race, distance, plan, now }. Throws a plain Error when the start time is not announced. */
  function buildIcs(args) {
    const race = args.race, distance = args.distance;
    const tl = view.friendTimeline(race, distance, args.plan && args.plan.mode);
    if (!tl.ok) throw new Error("start time not announced");
    const start = core.parseClock(distance.start_time);
    const now = args.now instanceof Date ? args.now : new Date();
    const where = [race.location, race.city, "BC"].filter((x) => typeof x === "string" && x).join(", ");
    const events = [];
    // L8: with a picked café, the description carries a Google Maps trip link (place ID only, no origin, no café name). Without one, nothing changes.
    const mapsLink = view.mapsTripLink(race, args.plan && args.plan.mode, args.placeId);
    const mapsLines = mapsLink ? "\n" + MAPS_LINE + " " + mapsLink : "";

    events.push([
      "BEGIN:VEVENT",
      "UID:" + uid(race, "race-morning"),
      "DTSTAMP:" + stamp(now),
      "DTSTART:" + utc(race.date, start - 50),
      "DTEND:" + utc(race.date, start),
      "SUMMARY:" + esc(race.name + " race morning"),
      "LOCATION:" + esc(where),
      "DESCRIPTION:" + esc(lineList(tl.rows).join("\n") + mapsLines + "\n" + FOOTNOTE),
      "END:VEVENT",
    ]);

    const p = view.pickupOf(race, distance);
    const early = p && p.type === "before" && Array.isArray(p.early) ? p.early[0] : null;
    if (early && typeof early.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(early.date)) {
      const ev = ["BEGIN:VEVENT", "UID:" + uid(race, "bib-pickup"), "DTSTAMP:" + stamp(now)];
      const r = parseRange(early.time);
      if (r) {
        ev.push("DTSTART:" + utc(early.date, r.from), "DTEND:" + utc(early.date, r.to));
      } else {
        ev.push("DTSTART;VALUE=DATE:" + day(early.date), "DTEND;VALUE=DATE:" + day(core.addDays(early.date, 1)));
      }
      ev.push("SUMMARY:" + esc("Pick up your bib: " + race.name));
      if (p.venue) ev.push("LOCATION:" + esc(p.venue));
      ev.push("DESCRIPTION:" + esc((!r && typeof early.time === "string" && early.time ? "Pickup time: " + early.time + "\n" : "") + FOOTNOTE), "END:VEVENT");
      events.push(ev);
    }

    const all = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Off to the Races//Race plan//EN", "CALSCALE:GREGORIAN"]
      .concat(...events, ["END:VCALENDAR"]);
    return all.map(fold).join("\r\n") + "\r\n";
  }

  function icsFilename(race) {
    let slug = String((race && race.name) || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
    if (!slug) slug = "race";
    return slug + "-race-morning.ics";
  }

  const api = { MAPS_LINE, buildIcs, icsFilename };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.ics = api; }
})(typeof window !== "undefined" ? window : globalThis);
