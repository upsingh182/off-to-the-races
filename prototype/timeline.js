// Race-morning timeline: counts back from the start time. Pure functions, no DOM.
(function (root) {
  const MIN_PER_DAY = 1440;

  /** "7:00 AM" -> minutes after midnight, or null when unreadable. */
  function parseTime(s) {
    if (typeof s !== "string") return null;
    const m = s.trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp])\.?\s*[Mm]\.?$/);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 1 || h > 12 || min > 59) return null;
    const pm = m[3].toLowerCase() === "p";
    if (h === 12) h = 0;
    return (pm ? h + 12 : h) * 60 + min;
  }

  /** minutes -> { label: "6:05 AM", dayOffset: 0 | -1 } */
  function formatTime(total) {
    const dayOffset = Math.floor(total / MIN_PER_DAY);
    const m = ((total % MIN_PER_DAY) + MIN_PER_DAY) % MIN_PER_DAY;
    let h = Math.floor(m / 60);
    const min = m % 60;
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 === 0 ? 12 : h % 12;
    return { label: `${h}:${String(min).padStart(2, "0")} ${ampm}`, dayOffset };
  }

  /** Organiser-recommended arrival lead, read from listing text like "at least 45 minutes early". */
  function arrivalLeadFromText(text) {
    if (typeof text !== "string") return null;
    const m = text.match(/at least (\d{1,3}) ?(?:minutes|min)\b/i);
    if (!m) return null;
    const n = Number(m[1]);
    return n > 0 && n <= 240 ? n : null;
  }

  /**
   * Build the timeline rows, latest first is NOT used: rows are in time order.
   * opts: { startMin, startSource, tripMin, arriveLeadMin, arriveSource, hasGearCheck, firstRace, d (defaults) }
   */
  function buildTimeline(opts) {
    const d = opts.d;
    const start = opts.startMin;
    const rows = [];
    const firstExtra = opts.firstRace ? d.firstRaceExtraMin : 0;
    const arriveLead = opts.arriveLeadMin + firstExtra;
    const arrive = start - arriveLead;
    const leave = arrive - opts.tripMin;

    rows.push({ key: "leave", label: "Leave home", at: leave, source: "yourEntry", note: `Trip: ${opts.tripMin} min` });
    rows.push({
      key: "arrive",
      label: "Arrive at the start area",
      at: arrive,
      source: opts.arriveSource,
      note: `${opts.arriveLeadMin} min before the start` + (firstExtra ? ` + ${firstExtra} min (first race)` : ""),
    });
    if (opts.hasGearCheck) {
      rows.push({
        key: "gear",
        label: "Gear check done",
        at: start - Math.max(d.corralBeforeStartMin + d.gearCheckMin, 0),
        source: "defaultBuffer",
        note: `${d.gearCheckMin} min for gear check`,
      });
    }
    rows.push({
      key: "corral",
      label: "In your corral",
      at: start - d.corralBeforeStartMin,
      source: "defaultBuffer",
      note: `${d.corralBeforeStartMin} min before the start`,
    });
    rows.push({ key: "start", label: "Start", at: start, source: opts.startSource, note: "" });
    rows.sort((a, b) => a.at - b.at);
    return { rows, leave };
  }

  const api = { parseTime, formatTime, arrivalLeadFromText, buildTimeline };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.OTR_TIMELINE = api;
})(typeof window !== "undefined" ? window : globalThis);
