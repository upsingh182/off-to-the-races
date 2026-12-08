// Synthetic public data for journey.stale.html (issue #47, fact age). Fictional races, example.org links.
// Contract under test: each race may carry checked_on ("YYYY-MM-DD", the day its facts were last checked). A missing or
// malformed checked_on falls back to window.OTR_PUBLIC_SAVED_ON. A race is stale when the viewer's local today is more
// than 14 days after that date (day 14 fresh, day 15 stale).
// window.OTR_PUBLIC_SAVED_ON is 2026-11-03 here. ?savedon=none leaves it unset; ?savedon=bad sets "Nov 3 2026" (not
// YYYY-MM-DD); ?savedon=badday sets "2026-02-30" (YYYY-MM-DD shape, not a real day).
// Every race is on 2028-06-10, after every ?now= the journey uses, so no saved plan is ever purged by these loads.
(function () {
  "use strict";
  const race = (id, checked, site) => {
    const r = {
      id,
      name: "Fact Age " + id,
      date_start: "2028-06-10",
      date_end: null,
      source_checked: null,
      registration_platform: null,
      official_site: site === undefined ? "https://example.org/" + id : site,
      registration_url: null,
      location: "Exampleville, BC",
      venue: "Example Park",
      address: null,
      organizer: "Example Running Club",
      surface: "Road",
      distances: [{ km: 5, name: "5K", day: "Sat, Jun 10", start_time: "9:00 AM", price: "CAD $30", status: "Open" }],
      faq: [],
    };
    if (checked !== NO_KEY) r.checked_on = checked;
    return r;
  };
  const NO_KEY = {};
  const races = [
    // Boundaries (each line: checked_on, last fresh day = +14, first stale day = +15).
    race("age-boundary", "2026-12-01"), // fresh 2026-12-15, stale 2026-12-16
    race("age-month", "2026-11-24"), // fresh 2026-12-08, stale 2026-12-09 (Nov has 30 days)
    race("age-year", "2026-12-25"), // fresh 2027-01-08, stale 2027-01-09
    race("age-leap", "2028-02-20"), // fresh 2028-03-05, stale 2028-03-06 (2028 is a leap year)
    race("age-dst", "2026-10-25"), // fresh 2026-11-08, stale 2026-11-09 (day-14/15 boundary across Nov 1; BC has no clock change)
    race("age-sep", "2026-09-05"), // stale on 2026-12-15; shown as "Sep 5, 2026"
    race("age-future", "2027-01-10"), // after today: fresh
    race("age-dst-spring", "2027-03-01"), // fresh 2027-03-15, stale 2027-03-16 (day-14/15 boundary in March; BC has no clock change, tests/README.md 4e)
    // No per-race date: fall back to the saved-on date 2026-11-03 (fresh 2026-11-17, stale 2026-11-18).
    race("age-no-key", NO_KEY),
    race("age-null", null),
    // Link variants, all checked 2026-11-01 (stale on 2026-12-15).
    race("link-https", "2026-11-01", "https://example.org/organiser?a=1&b=2"),
    race("link-http", "2026-11-01", "http://example.org/organiser"),
    race("link-none", "2026-11-01", null),
    race("link-creds", "2026-11-01", "https://user:pw@example.org/organiser"),
    race("link-js", "2026-11-01", "javascript:alert(1)"),
    race("link-relative", "2026-11-01", "/organiser"),
    race("link-number", "2026-11-01", 42),
  ];
  // Malformed per-race dates. Each "means" a fresh day (or an impossible one) but must be treated as absent, so the
  // race falls back to 2026-11-03 and is stale on 2026-12-15 with "Nov 3, 2026".
  const BAD = [
    "2026-02-30", "2026-13-01", "2026-00-10", "2026-12-32", "Dec 10, 2026", "2026-12-1", "2026-12-10T00:00:00Z",
    " 2026-12-10", "2026-12-10 ", "2026/12/10", "", "<b>2026-12-10</b>", "<img src=x onerror=window.__x=1>",
    20261210, true, ["2026-12-10"], { d: "2026-12-10" }, "２０２６-12-10", "+02026-12-10", "2026-12-10\n",
  ];
  BAD.forEach((v, i) => races.push(race("bad-" + (i + 1), v)));
  // Round 3 (CEO decision Dec 7 2026): the listing's source_checked never counts as "checked". src-only has no checked_on
  // and a recent source_checked: the saved-on date 2026-11-03 is used (stale on 2026-12-15). src-and-checked has
  // checked_on 2026-12-01 and an old source_checked: fresh on 2026-12-15, stale from 2026-12-16 with "Dec 1, 2026".
  races.push(Object.assign(race("src-only", NO_KEY), { source_checked: "2026-12-10" }));
  races.push(Object.assign(race("src-and-checked", "2026-12-01"), { source_checked: "2026-09-01" }));
  window.OTR_PUBLIC_RACES = races;
  window.OTR_STALE_BAD_VALUES = BAD; // read by journey.cases.js to name each malformed value in failures
  // Round 2 (one validator for the saved-on date): ?savedon=badmonth sets "2026-13-01", ?savedon=notleap sets
  // "2027-02-29" (YYYY-MM-DD shape, not real days).
  const m = /[?&]savedon=(none|bad|badday|badmonth|notleap)(?:&|$)/.exec(window.location.search);
  if (!m) window.OTR_PUBLIC_SAVED_ON = "2026-11-03";
  else if (m[1] === "bad") window.OTR_PUBLIC_SAVED_ON = "Nov 3 2026";
  else if (m[1] === "badday") window.OTR_PUBLIC_SAVED_ON = "2026-02-30";
  else if (m[1] === "badmonth") window.OTR_PUBLIC_SAVED_ON = "2026-13-01";
  else if (m[1] === "notleap") window.OTR_PUBLIC_SAVED_ON = "2027-02-29";
  // ?private=1: the same races also loaded as private data (window.OTR_RACES), as when a local data/races.js is present.
  // The saved-on date belongs to the public file only, so it must not be used for any race in this mode.
  if (/[?&]private=1(?:&|$)/.test(window.location.search)) window.OTR_RACES = races;
})();
