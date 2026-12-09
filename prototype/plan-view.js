// Off to the Races: view models for the shared plan (friend's view) and the Share or save dialog.
// Pure functions: no DOM, no network, no storage. One model feeds the phone and desktop boards, so the wording
// matches 1:1 (boards Share, DShare, DShared; canvas f91b64df). A friend's view never has a leave time or a trip
// time: only the race, the mode and an optional cafe come in (R90).
(function (root) {
  "use strict";

  const isNode = typeof require === "function" && typeof module !== "undefined";
  const core = isNode ? require("./lib/core.js") : root.OTR.core;
  const share = isNode ? require("./share.js") : root.OTR.share;

  const MODE_WORDS = { drive: "by car", transit: "by transit", bike: "by bike", walk: "on foot" };
  const NOT_ANNOUNCED_NOTE = "Pickup time not announced yet. Check back closer to race day.";
  const FORECAST_DOWN = "The forecast isn't available right now. Try again later.";

  const pacificZoneName = (iso) => core.tzName(iso);
  const longDate = (iso) => core.fmtMed(iso);
  const pickupEarlyText = (w) => core.fmtMed(w.date) + (w.time ? ", " + w.time : "");
  const modeWord = (m) => MODE_WORDS[m] || MODE_WORDS.drive;
  const pickupOf = (race) => (race && race.pickup && typeof race.pickup === "object" ? race.pickup : { type: "unknown", early: [] });
  const hasBibRow = (race) => pickupOf(race).type !== "before";
  const place = (race) => race.location || race.city || race.name;

  function safeUrl(u) { return typeof u === "string" && /^https:\/\//.test(u) ? u : null; }

  /** Race-morning rows for a friend, counted back from the start. Needs no trip data. */
  function friendTimeline(race, distance) {
    const start = core.parseClock(distance && distance.start_time);
    if (start === null) return { ok: false, reason: "start-not-announced" };
    const p = pickupOf(race);
    const bib = hasBibRow(race);
    const at = (off) => core.fmtClock(start + off);
    const rows = [{ time: at(-50), label: "Parked" }];
    if (bib) {
      const row = { time: at(-45), label: "Pick up your bib" };
      if (p.type === "not-announced" || p.type === "unknown" || (p.type !== "race-morning" && p.type !== "either")) {
        row.time = "—"; row.note = NOT_ANNOUNCED_NOTE; row.tone = "warn";
      } else if (p.type === "either" && Array.isArray(p.early) && p.early[0]) {
        row.note = "Or pick up early: " + pickupEarlyText(p.early[0]) + ".";
      }
      rows.push(row);
    }
    rows.push({ time: at(bib ? -40 : -45), label: "Washroom break" });
    rows.push({ time: at(-25), label: "Warm up" });
    rows.push({ time: at(-10), label: "Line up" });
    rows.push({ time: at(0), label: "Race starts" });
    return { ok: true, rows: rows };
  }

  function beforeRaceDay(race) {
    const p = pickupOf(race);
    if (p.type !== "before") return null;
    let text = "Pick up your bib";
    if (Array.isArray(p.early) && p.early[0]) text += " · " + pickupEarlyText(p.early[0]);
    if (p.venue) text += " · " + p.venue;
    return { heading: "Before race day", text: text };
  }

  function destination(race) {
    return [race.location, race.city, "BC"].filter((x) => typeof x === "string" && x).join(", ");
  }

  function weatherBlock(opts) {
    const w = { heading: "Race-day weather" };
    if (opts.weather && typeof opts.weather.line === "string") {
      w.body = opts.weather.line;
      w.note = "Live forecast for the start. Tips are general suggestions, not medical advice. Data Source: Environment and Climate Change Canada.";
    } else if (opts.forecastOpens && opts.forecastOpens.date) {
      w.error = "Forecast opens " + opts.forecastOpens.date + ". " + (opts.forecastOpens.climate || "");
      w.error = w.error.trim();
    } else {
      w.error = FORECAST_DOWN;
    }
    return w;
  }

  /** What the friend sees. plan = { raceId, mode, cafeId? }; opts = { weather, forecastOpens, cafe: { name, address? } }. */
  function friendView(race, distance, plan, opts) {
    const o = opts || {};
    const pl = plan || {};
    if (!race) return { error: "This race is no longer listed. Check the organizer's site for news." };
    const tl = friendTimeline(race, distance);
    if (!tl.ok) {
      return { error: "This race hasn't announced its start time, so we can't build a timeline yet.",
        linkText: "Check the organizer's site ›", linkHref: safeUrl(race.registration_url) };
    }
    const cafeName = pl.cafeId && o.cafe && typeof o.cafe.name === "string" && o.cafe.name ? o.cafe.name : null;
    const where = place(race);
    const href = share.mapsDirectionsUrl({
      destination: destination(race),
      cafe: cafeName ? [cafeName, o.cafe.address].filter((x) => typeof x === "string" && x).join(", ") : undefined,
    });
    return {
      eyebrow: "SHARED RACE PLAN",
      heading: race.name,
      subtitle: [longDate(race.date), "starts " + distance.start_time + " " + pacificZoneName(race.date), where, modeWord(pl.mode)].join(" · "),
      rows: tl.rows,
      beforeRaceDay: beforeRaceDay(race),
      weather: weatherBlock(o),
      primary: {
        label: "Directions in Google Maps",
        caption: cafeName
          ? "Via " + cafeName + ", then to " + where + ". Opens in Google Maps from wherever you are."
          : "To " + where + ", from wherever you open it",
        href: href,
      },
      secondary: { label: "Plan my own trip", caption: "Type your starting point to get your own leave time" },
      footnote: "Times are suggestions, not part of the organizer's schedules. Check the organizer's site before you go. This plan doesn't show anyone's address.",
      banner: {
        lines: ["A friend shared their race plan for " + race.name + ".", "This plan doesn't show anyone's address."],
        linkText: "Plan my own trip ›",
      },
    };
  }

  /** The Share or save dialog (phone sheet and desktop dialog). opts = { origin, cafe: { name }, includeCafe }. */
  function shareDialog(race, distance, plan, opts) {
    const o = opts || {};
    const pl = plan || {};
    const bib = hasBibRow(race);
    const cafeName = pl.cafeId && o.cafe && typeof o.cafe.name === "string" && o.cafe.name ? o.cafe.name : null;
    const withCafe = !!(cafeName && o.includeCafe === true);
    const model = {
      title: "Share or save",
      heading: "What your friend gets",
      items: [
        { kind: "yes", text: race.name + ", " + longDate(race.date) + ", " + modeWord(pl.mode) },
        { kind: "yes", text: "Your race-day timeline: parked by 10:40, " + (bib ? "bib pickup, " : "") + "washroom break, warm-up, line-up, start" },
        { kind: "yes", text: "Directions in Google Maps to the race" },
        { kind: "no", text: "Stops you type yourself are never included" },
        { kind: "yes", text: "Race-day weather and tips, kept up to date" },
        { kind: "yes", text: "An option to plan their own trip from where they are" },
        { kind: "no", text: "Never your starting address" },
        { kind: "no", text: "Not your leave time (it depends on where you start). Google Maps gives them live directions instead." },
      ],
      actions: [{ id: "send", label: "Send" }, { id: "copy", label: "Copy link" }, { id: "pdf", label: "PDF" }, { id: "calendar", label: "Calendar" }],
      lastLine: "Your leave time stays on this page. On race morning, tap \"Directions in Google Maps\" for a live trip time.",
      fallback: { heading: "Your link", text: "Press Ctrl+C or Cmd+C to copy." },
      url: share.buildShareUrl(o.origin, { raceId: pl.raceId, mode: pl.mode, cafeId: withCafe ? pl.cafeId : undefined }),
    };
    if (pickupOf(race).type === "before") model.pickupNote = "Your calendar file also includes your bib pickup time.";
    if (cafeName) model.cafeCheckbox = { label: "Include " + cafeName + " in your friend's directions", checked: withCafe };
    return model;
  }

  const api = { pacificZoneName, longDate, pickupEarlyText, friendTimeline, beforeRaceDay, friendView, shareDialog };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.planView = api; }
})(typeof window !== "undefined" ? window : globalThis);
