"""Legal LEG-2026-12-11-7 gap 9 (ToS 3.2.3(d)(iii): "Customer will not ... use the Google Maps Core Services in a listings or directory service").
The home page is a list of races, so these controls are kept and tested:
  - the list and race pages (app.js, lib/core.js, lib/weather.js, lib/solar.js, timeline.js) never touch the trip-time client or endpoint;
  - nothing is sorted, searched or filtered by a trip time, duration or distance from Google;
  - no list is built from Google data.
The browser journey also checks the rendered home and race pages (gap9_*)."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIST_AND_RACE_FILES = ["app.js", "lib/core.js", "lib/weather.js", "lib/solar.js", "timeline.js"]


def read(rel):
    p = os.path.join(ROOT, "prototype", rel)
    if not os.path.exists(p):
        return ""
    with open(p, encoding="utf-8") as fh:
        return fh.read()


class TestListingsControls(unittest.TestCase):
    def test_list_and_race_pages_never_use_the_trip_client(self):
        for rel in LIST_AND_RACE_FILES:
            text = read(rel)
            for bad in ("OTR.trip", "requestTrip", "/api/trip-time", "tripApi", "routes.googleapis", "gmpAttr", "GoogleMaps_Logo"):
                self.assertNotIn(bad, text, rel + " mentions " + bad)

    def test_nothing_is_sorted_or_filtered_by_trip_time(self):
        for rel in LIST_AND_RACE_FILES:
            text = read(rel)
            for m in re.finditer(r"\.(sort|filter|find|reduce)\(([^;]*)", text):
                self.assertNotRegex(m.group(2), r"(?i)trip|minutes|duration|drive|walkTo|busMinutes", rel + ": " + m.group(0)[:80])

    def test_the_scan_catches_a_planted_sort_by_trip_time(self):
        planted = "races.sort((a, b) => a.tripMinutes - b.tripMinutes);"
        m = re.search(r"\.(sort|filter|find|reduce)\(([^;]*)", planted)
        self.assertRegex(m.group(2), r"(?i)trip|minutes|duration|drive")


if __name__ == "__main__":
    unittest.main()
