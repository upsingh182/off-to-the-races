// Every status and source label string lives here, so one check can scan them all.
// Never "verified", "safe" or "approved".
window.OTR_CONFIG = {
  status: {
    confirmed: { word: "Confirmed", shape: "●", help: "Two organiser sources agree." },
    unconfirmed: {
      word: "Unconfirmed",
      shape: "◐",
      help: "From a race listing, not yet matched to the organiser's own page.",
    },
    notFound: { word: "Not found", shape: "○", help: "We couldn't find this. Check the organiser's site." },
  },
  distanceStatuses: ["Open", "Limited spots", "Sold out"],
  notFoundLine: "Not found: check the organiser's site",
  sourceTags: {
    organiser: { word: "From the listing", shape: "▲" },
    defaultBuffer: { word: "Default buffer", shape: "■" },
    yourEntry: { word: "Your entry", shape: "◆" },
  },
  defaults: {
    arriveBeforeStartMin: 45,
    corralBeforeStartMin: 10,
    gearCheckMin: 15,
    firstRaceExtraMin: 15,
    tripMin: 30,
  },
  tipLabel: "General guidance: check your race's rules",
  disclaimer: "Not medical advice. Times come from race listings; always confirm on the organiser's site.",
  privacyLine:
    "No account. Your trip time and plan choices stay in this browser, and a saved plan is deleted the next time you " +
    "open the site after race day. We count a few actions, like opening a race page, as daily totals with nothing " +
    "that identifies you. Our host, Cloudflare, handles your IP address to deliver and protect the site; our code " +
    "never reads or stores it. Directions open in your own maps app; we never see your address. " +
    "If you report a wrong fact, we keep only a daily count for that race and reason.",
  // "Report a wrong fact" messages (fixed text; the page never shows a server reply).
  reportLabel: "Report a wrong fact",
  reportThanks: "Thanks. A person will check this against the organiser's site.",
  reportFailed: "Couldn't send. Reload the page to try again.",
  loadError: "We couldn't load the race list. Please try again later, or check the organiser's site.",
  // Races taken off the site on an organiser's request: add the race id here (one line). The list, search and race
  // page then treat it as not in the data, and a saved plan for it is deleted on the next load.
  hiddenRaceIds: [],
  // Usage counts and "Report a wrong fact" (prototype/send.js). The lists equal functions/_lib/spec.js; a test checks it.
  // Ships false until the D1 binding exists; flipped to true in one commit with the binding. false stops every send.
  usage: {
    enabled: false,
    events: [
      "site_open", "race_open", "search_text_used", "filter_surface_used", "plan_shown", "calendar_download",
      "directions_open", "organiser_link_click", "registration_link_click", "report_opened", "plans_cleared",
    ],
    choices: [
      { key: "date", label: "Date" },
      { key: "start_time", label: "Start time" },
      { key: "distance", label: "Distance" },
      { key: "start_area", label: "Start area" },
      { key: "registration_link", label: "Registration link" },
      { key: "organiser_link", label: "Organiser link" },
      { key: "surface", label: "Surface" },
    ],
  },
};
