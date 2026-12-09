// Off to the Races: wording for the edge states (paused, capped, not announced, errors, empty).
// Every string is the owner's wording from the approved States board (canvas f91b64df). Pure functions: no DOM,
// no network, no storage. Nothing the caller passes in (addresses, reasons, labels) is ever echoed back, except
// the plain facts of a stop and a date that the planner computed itself.
(function (root) {
  "use strict";

  const core = typeof require === "function" && typeof module !== "undefined" ? require("./lib/core.js") : root.OTR.core;

  const GENERIC = "We couldn't get trip times just now. Check your connection and try again.";
  const PAUSED_HINT = "Check your trip in Google Maps for race morning, then pick the time it shows.";
  const RESUME = { "12:00 AM": true, "5:00 AM": true };

  const noResults = () => ({ title: "No BC race by that name.", hint: "Check the spelling or try a shorter name." });
  const soldOut = () => ({ badge: "Sold out", hint: "Some races open a waitlist or allow bib transfers.", linkText: "Check the organizer's site" });
  const detailsMissing = () => ({
    text: "The organizer hasn't announced bib pickup, bag check or transport yet. We'll add them when they're on the organizer's site.",
    linkText: "See the organizer's latest updates ›" });
  const missingAnswers = () => ({ error: "Add a starting point so we can work out your trip.", hint: "Pick the trip time Google Maps shows so we can build your plan." });
  const raceRemoved = () => "This race is no longer listed. Check the organizer's site for news.";
  const noCafes = () => "Please enter your own stop in the custom text box or skip stops to build your plan.";
  const startNotAnnounced = () => ({ text: "This race hasn't announced its start time, so we can't build a timeline yet.", linkText: "Check the organizer's site ›" });
  const forecastUnavailable = () => "The forecast isn't available right now. Try again later.";
  const forecastNotOpen = (o) => ("Forecast opens " + o.date + ". " + (o.climate || "")).trim();
  const dotLabel = (paused) => (paused ? "Play my running dot" : "Pause my running dot");
  const cafeClosed = (o) => o.name + " opens at " + o.opens + ", " + o.minutesAfter + " min after you'd stop. Pick another stop and click Finalize my plan again.";

  const NAMED = {
    "visitor-limit": "You've used today's 10 trip plans on this internet connection. If you share Wi-Fi or a phone network, others' plans count too. They're back at 12:00 AM Pacific Time. You can still pick a trip time from Google Maps or Apple Maps.",
    "human-check": "We couldn't check that you're human. Reload the page and try again.",
    "ferry": "This drive uses a ferry. Ferry waits aren't in our time, so check BC Ferries sailings.",
    "address-not-found": "We couldn't find that starting point. Try a street address, neighbourhood or postal code.",
  };

  /**
   * Adapter for the trip-time result { status: "ok" | "paused" | "capped" | "error", minutes?, reason?, resumeAt? }.
   * Anything unexpected fails closed to the generic error. The reason text is only looked up, never echoed.
   */
  function tripStatus(result) {
    const generic = { role: "alert", error: GENERIC };
    if (!result || typeof result !== "object" || Array.isArray(result)) return generic;
    const paused = (at) => ({ strong: "Automatic trip times are paused.", text: " Come back at " + at + " Pacific Time.", hint: PAUSED_HINT });
    switch (result.status) {
      case "ok":
        return Number.isFinite(result.minutes) && result.minutes >= 1 && result.minutes <= 720 ? { ok: true, minutes: result.minutes } : generic;
      case "capped":
        return paused("12:00 AM");
      case "paused":
        return paused(typeof result.resumeAt === "string" && RESUME[result.resumeAt] === true ? result.resumeAt : "12:00 AM");
      case "error":
        return typeof result.reason === "string" && Object.prototype.hasOwnProperty.call(NAMED, result.reason)
          ? { role: "alert", error: NAMED[result.reason] } : generic;
      default:
        return generic;
    }
  }

  /** Transit times open 100 days before the race. Null when they are already open. */
  function transitTooFar(raceISO, todayISO) {
    if (core.daysBetween(todayISO, raceISO) <= 100) return null;
    return { strong: "Transit times open on " + core.fmtMed(core.addDays(raceISO, -100)).slice(5) + ".", text: "Pick Drive, Bike or Walk for now, or come back then." };
  }

  const api = { noResults, soldOut, detailsMissing, missingAnswers, tripStatus, transitTooFar, cafeClosed, forecastNotOpen,
    forecastUnavailable, raceRemoved, noCafes, startNotAnnounced, dotLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.states = api; }
})(typeof window !== "undefined" ? window : globalThis);
