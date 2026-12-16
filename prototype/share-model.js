// Off to the Races: view models for the shared plan (friend's view) and the Share or save dialog.
// Pure functions: no DOM, no network, no storage. One model feeds the phone and desktop boards, so the wording matches
// 1:1 (boards Share, DShare, DShared; canvas f91b64df). Every time and fact is computed per race from race data: the
// timeline rows come from the planner's own logic (lib/plan.js), never from a copy of it. A friend's view has no leave
// time and no trip time; only the race, distance, mode and an optional cafe come in (R90).
(function (root) {
  "use strict";

  const isNode = typeof require === "function" && typeof module !== "undefined";
  const core = isNode ? require("./lib/core.js") : root.OTR.core;
  const planLib = isNode ? require("./lib/plan.js") : root.OTR.plan;
  const share = isNode ? require("./share.js") : root.OTR.share;

  const MODE_WORDS = { drive: "by car", transit: "by transit", bike: "by bike", walk: "on foot" };
  const ARRIVE = ["Parked", "Lock up your bike", "At the start area"];
  const NOTE_START = ["Pickup time not announced yet.", "Or pick up early:"];
  const FORECAST_DOWN = "The forecast isn't available right now. Try again later.";

  const pacificZoneName = (iso) => core.tzName(iso);
  const longDate = (iso) => core.fmtMed(iso);
  const pickupEarlyText = (w) => core.fmtMed(w.date) + (w.time ? ", " + w.time : "");
  const modeWord = (m) => MODE_WORDS[m] || MODE_WORDS.drive;
  const pickupOf = (race, distance) => {
    const p = (distance && distance.pickup) || (race && race.pickup);
    return p && typeof p === "object" ? p : { type: "unknown", early: [] };
  };
  const place = (race) => race.location || race.city;
  const destination = (race) => core.startArea(race) + ", BC";
  // The owner's words (Legal L7): what the friend gets when a picked café goes along as a Google Maps link. Each placeholder lives here once.
  const MAPS_ITEM = "Includes a Google Maps link with your café stop; your starting point isn't included.";
  const MAPS_TEXT_LINE = "Google Maps trip with a café stop:";
  const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) ? u : null);

  /** L1-L5: the Google Maps trip link for a share or a calendar file. Holds the picked café's place ID and nothing else from Places, and never an origin. null with no valid ID or on transit. */
  function mapsTripLink(race, mode, placeId) {
    if (!race || mode === "transit" || !share.isPlaceId(placeId)) return null;
    return share.mapsTripShareUrl({ destination: destination(race), area: destination(race), placeId: placeId, mode: mode });
  }

  /** Race-morning rows for a friend: the planner's rows from "arrive" on, so no leave time and no trip time. */
  function friendTimeline(race, distance, mode) {
    if (!distance || core.parseClock(distance.start_time) === null) return { ok: false, reason: "start-not-announced" };
    // The trip length only moves the leave and cafe rows, which are dropped below. It is never shown or returned.
    const built = planLib.buildPlan({ race: race, distanceKey: distance.key, mode: mode || "drive", tripMinutes: 1, stop: null });
    const at = built.rows.findIndex((r) => ARRIVE.indexOf(r.title) !== -1);
    const rows = built.rows.slice(at).map((r) => {
      const row = { time: r.time, label: r.title };
      const note = r.sub.find((x) => NOTE_START.some((n) => x.indexOf(n) === 0));
      if (note) row.note = note;
      if (note && note.indexOf("Pickup time not announced") === 0) row.tone = "warn";
      if (r.title === "Parked" || r.title === "Lock up your bike" || r.title === "At the start area") row.label = r.title;
      return row;
    });
    return { ok: true, rows: rows, parkedBy: built.rows[at].time };
  }

  function beforeRaceDay(race, distance) {
    const p = pickupOf(race, distance);
    if (p.type !== "before" || !Array.isArray(p.early) || !p.early[0]) return null;
    return { heading: "Before race day", text: "Pick up your bib · " + pickupEarlyText(p.early[0]) + (p.venue ? " · " + p.venue : "") };
  }

  function weatherBlock(opts) {
    const w = { heading: "Race-day weather" };
    if (opts.weather && typeof opts.weather.line === "string") {
      w.body = opts.weather.line;
      // U's two lines (LEG-4 F10): the tips line stands alone, then the credit (exact words, so the licence link attaches, F9).
      w.updatedNote = "Live forecast for the start.";
      w.tipsNote = "Tips are our own general suggestions, not medical advice.";
      w.note = "Weather forecast. Data Source: Environment and Climate Change Canada.";
    } else if (opts.forecastOpens && opts.forecastOpens.date) {
      w.error = ("Forecast opens " + opts.forecastOpens.date + ". " + (opts.forecastOpens.climate || "")).trim();
    } else {
      w.error = FORECAST_DOWN;
    }
    return w;
  }

  /** A cafe is only ever looked up by id in the curated list, never taken from text a runner typed. */
  function cafeById(races, raceId, cafeId) {
    const list = races && Array.isArray(races[raceId]) ? races[raceId] : [];
    const c = cafeId ? list.find((x) => x && x.id === cafeId) : null;
    return c && typeof c.name === "string" ? c : null;
  }

  /** What the friend sees. plan = { raceId, mode, distanceKey?, cafeId? }; opts = { weather, forecastOpens, cafe }. */
  function friendView(race, distance, plan, opts) {
    const o = opts || {};
    const pl = plan || {};
    if (!race) return { error: "This race is no longer listed. Check the organizer's site for news." };
    const tl = friendTimeline(race, distance, pl.mode);
    if (!tl.ok) {
      return { error: "This race hasn't announced its start time, so we can't build a timeline yet.",
        linkText: "Check the organizer's site ›", linkHref: safeUrl(race.registration_url) };
    }
    const cafe = pl.cafeId && o.cafe && typeof o.cafe.name === "string" ? o.cafe : null;
    const where = place(race);
    const waypoint = cafe ? (typeof cafe.lat === "number" && typeof cafe.lng === "number" ? cafe.lat + "," + cafe.lng : cafe.name) : undefined;
    const href = share.mapsDirectionsUrl({ destination: destination(race), cafe: waypoint, mode: pl.mode });
    return {
      eyebrow: "SHARED RACE PLAN",
      heading: race.name,
      distanceLine: race.distances.length > 1 ? distance.label + " · " + distance.start_time : null,
      subtitle: [longDate(race.date), "starts " + distance.start_time + " " + pacificZoneName(race.date), where, modeWord(pl.mode)].join(" · "),
      rows: tl.rows,
      beforeRaceDay: beforeRaceDay(race, distance),
      weather: weatherBlock(o),
      primary: {
        label: "Directions in Google Maps",
        caption: cafe ? "Via " + cafe.name + ", then to " + where + ". Opens in Google Maps from wherever you are."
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
    const tl = friendTimeline(race, distance, pl.mode);
    if (!tl.ok) return { title: "Share or save", error: "This race hasn't announced its start time, so we can't build a timeline yet." };
    const p = pickupOf(race, distance);
    const hasBib = tl.rows.some((r) => r.label === "Pick up your bib");
    const cafe = pl.cafeId && o.cafe && typeof o.cafe.name === "string" && o.cafe.name ? o.cafe : null;
    const withCafe = !!(cafe && o.includeCafe === true);
    const mapsUrl = mapsTripLink(race, pl.mode, o.placeId);
    const parked = tl.parkedBy.replace(/ (AM|PM)$/, "");
    const model = {
      title: "Share or save",
      heading: "What your friend gets",
      items: [
        { kind: "yes", text: race.name + ", " + longDate(race.date) + ", " + modeWord(pl.mode) },
        { kind: "yes", text: "Your race-day timeline: parked by " + parked + ", " + (hasBib ? "bib pickup, " : "") + "washroom break, warm-up, line-up, start" },
        { kind: "yes", text: "Directions in Google Maps to the race" },
        { kind: "no", text: "Stops you type yourself are never included" },
        { kind: "yes", text: "Race-day weather and tips, kept up to date" },
        { kind: "yes", text: "An option to plan their own trip from where they are" },
        { kind: "no", text: "Never your starting address" },
        { kind: "no", text: "Not your leave time (it depends on where you start). Google Maps gives them live directions instead." },
      ],
      actions: [{ id: "send", label: "Send" }, { id: "copy", label: "Copy link" }, { id: "pdf", label: "PDF" }, { id: "calendar", label: "Calendar" }],
      lastLine: "Your leave time stays on this page. On race morning, tap \"Directions in Google Maps\" for a live trip time.",
      messages: { copied: "Link Copied", pdf: "PDF downloaded", calendar: "Calendar file downloaded", copyFailed: "Copying didn't work. Your link is below." },
      fallback: { heading: "Your link", text: "Press Ctrl+C or Cmd+C to copy." },
      url: share.buildShareUrl(o.origin, { raceId: pl.raceId, mode: pl.mode, distanceKey: distance.key, cafeId: withCafe ? pl.cafeId : undefined }),
    };
    if (mapsUrl) {
      model.items.splice(3, 0, { kind: "yes", text: MAPS_ITEM }); // right after "Directions in Google Maps to the race"
      model.mapsUrl = mapsUrl;
      model.mapsText = MAPS_TEXT_LINE;
    }
    if (p.type === "before") model.pickupNote = "Your calendar file also includes your bib pickup time.";
    if (cafe) model.cafeCheckbox = { label: "Include " + cafe.name + " in your friend's directions", checked: withCafe };
    return model;
  }

  const api = { MAPS_ITEM, MAPS_TEXT_LINE, mapsTripLink, pacificZoneName, longDate, pickupEarlyText, friendTimeline, beforeRaceDay, pickupOf, cafeById, friendView, shareDialog };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.shareModel = api; }
})(typeof window !== "undefined" ? window : globalThis);
