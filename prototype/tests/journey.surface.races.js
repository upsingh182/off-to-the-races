// Synthetic races for journey.surface.html (CEO decision Dec 6 2026: show each race's surface and filter by it).
// Fictional races, example.org links. Allowed surfaces: Road, Trail, Track, Mixed. build-data.py nulls anything else,
// but the app treats data text as untrusted, so values outside the list are here too and must show as no surface.
// Names hold no surface word, so a page check for "Surface" can't be fooled by the race name.
// Months: March 2027 (road, trail, null), April 2027 (trail, track, gravel, lower-case), May 2027 (mixed, missing, markup).
(function () {
  "use strict";
  const race = (id, name, date, surface) => {
    const r = {
      id,
      name,
      date_start: date,
      date_end: null,
      location: "Exampleville, BC",
      venue: "Example Park",
      address: null,
      organizer: "Example Running Club",
      registration_platform: null,
      official_site: "https://example.org/" + id,
      registration_url: null,
      distances: [{ km: 5, name: "5K", day: null, start_time: "9:00 AM", price: "CAD $30", status: "Open" }],
      source_checked: null,
      faq: [],
    };
    if (surface !== undefined) r.surface = surface;
    return r;
  };
  window.OTR_RACES = [
    race("surf-road-mar", "Fixture 01 March 5K", "2027-03-06", "Road"),
    race("surf-trail-mar", "Fixture 02 March 5K", "2027-03-13", "Trail"),
    race("surf-null-mar", "Fixture 03 March 5K", "2027-03-20", null),
    race("surf-trail-apr", "Fixture 04 April 5K", "2027-04-10", "Trail"),
    race("surf-track-apr", "Fixture 05 April 5K", "2027-04-17", "Track"),
    race("surf-gravel-apr", "Fixture 06 April 5K", "2027-04-24", "Gravel"), // not on the list: no surface
    race("surf-lower-apr", "Fixture 07 April 5K", "2027-04-25", "trail"), // exact match only: no surface
    race("surf-mixed-may", "Fixture 08 May 5K", "2027-05-01", "Mixed"),
    race("surf-missing-may", "Fixture 09 May 5K", "2027-05-08"), // no surface key at all
    race("surf-markup-may", "Fixture 10 May 5K", "2027-05-15", '<img src=x onerror="__x=1">Trail'), // markup: no surface
  ];
})();
