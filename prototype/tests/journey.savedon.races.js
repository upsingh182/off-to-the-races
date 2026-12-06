// Synthetic public data for journey.savedon.html (F7 coupling). Fictional races, example.org links.
// window.OTR_PUBLIC_SAVED_ON follows the contract of data/races.public.js: a top-level "YYYY-MM-DD" set by the build.
// ?savedon=none leaves it unset; ?savedon=bad sets a value that is not YYYY-MM-DD.
(function () {
  "use strict";
  const race = (id, name, checked) => ({
    id,
    name,
    date_start: "2027-04-10",
    date_end: null,
    source_checked: checked,
    registration_platform: null,
    official_site: "https://example.org/" + id,
    registration_url: null,
    location: "Exampleville, BC",
    venue: "Example Park",
    address: null,
    organizer: "Example Running Club",
    surface: "Road",
    distances: [{ km: 5, name: "5K", day: "Sat, Apr 10", start_time: "9:00 AM", price: "CAD $30", status: "Open" }],
    faq: [],
  });
  window.OTR_PUBLIC_RACES = [race("savedon-no-check-2027", "Saved-on No Check Run", null), race("savedon-checked-2027", "Saved-on Checked Run", "2026-10-01")];
  const m = /[?&]savedon=(none|bad)(?:&|$)/.exec(window.location.search);
  if (!m) window.OTR_PUBLIC_SAVED_ON = "2026-11-20";
  else if (m[1] === "bad") window.OTR_PUBLIC_SAVED_ON = "Dec 5 2026";
})();
