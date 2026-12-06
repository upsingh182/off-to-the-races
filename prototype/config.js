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
    "No account. Your trip time and choices stay in this browser. Directions open in your own maps app; we never see your address.",
};
