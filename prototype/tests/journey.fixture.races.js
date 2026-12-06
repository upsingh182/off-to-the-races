// Synthetic race for the journey test's fixture page. Fictional race, example.org links.
// The name holds a comma and a semicolon so the .ics escaping can be checked.
// Distances: 0 = 10K at 7:00 AM, 1 = Midnight 5K at 12:30 AM, 2 = 3K Walk with no start time.
window.OTR_RACES = [
  {
    id: "fixture-run-2027",
    name: "Fixture Run, Phase 1; Test 2027",
    date_start: "2027-03-07",
    date_end: null,
    location: "Exampleville, BC",
    venue: "Example Park",
    address: null,
    organizer: "Example Running Club",
    surface: "Road",
    registration_platform: "example.org",
    official_site: "https://example.org/fixture-run",
    registration_url: "https://example.org/fixture-run/register",
    distances: [
      { km: 10, name: "10K", day: "Sun, Mar 7", start_time: "7:00 AM", price: "CAD $40", status: "Open" },
      { km: 5, name: "Midnight 5K", day: "Sun, Mar 7", start_time: "12:30 AM", price: "CAD $30", status: "Open" },
      // No listed start time: used by the first-race tips check (tips show even with no start and no trip).
      { km: 3, name: "3K Walk", day: "Sun, Mar 7", start_time: null, price: "CAD $20", status: "Open" },
    ],
    source_checked: null,
    faq: [],
  },
];
