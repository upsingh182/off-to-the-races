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

    # Legal Dec 15, 2026, C2 and C6: cafés exist only inside one race's plan page.
    CAFE_WORDS = ("OTR.cafes", "cafes.js", "/api/cafes", "cafeApi", "searchNearby", "places.googleapis", "googleMapsUri", "mapsUri", "cafebox", "Show caf")

    def test_list_and_race_pages_never_use_the_cafe_client(self):
        for rel in LIST_AND_RACE_FILES:
            text = read(rel)
            for bad in self.CAFE_WORDS:
                self.assertNotIn(bad, text, rel + " mentions " + bad)

    def test_nothing_is_sorted_filtered_or_ranked_by_cafes(self):
        for rel in LIST_AND_RACE_FILES:
            text = read(rel)
            for m in re.finditer(r"\.(sort|filter|find|reduce|map)\(([^;]*)", text):
                self.assertNotRegex(m.group(2), r"(?i)caf[eé]|coffee|bakery|breakfast", rel + ": " + m.group(0)[:80])

    def test_only_the_plan_view_loads_the_cafe_client(self):
        users = []
        for dirpath, _, names in os.walk(os.path.join(ROOT, "prototype")):
            if os.sep + "tests" in dirpath or os.sep + "data" in dirpath:
                continue
            for n in names:
                if n.endswith(".js") and n != "cafes.js":
                    with open(os.path.join(dirpath, n), encoding="utf-8") as fh:
                        if "OTR.cafes" in fh.read():
                            users.append(os.path.relpath(os.path.join(dirpath, n), os.path.join(ROOT, "prototype")))
        self.assertEqual(users, ["views/plan.js"])

    def test_the_cafe_scan_catches_plants(self):
        self.assertTrue(any(w in "const c = window.OTR.cafes;" for w in self.CAFE_WORDS))
        m = re.search(r"\.(sort|filter|find|reduce|map)\(([^;]*)", "races.sort((a, b) => a.cafeCount - b.cafeCount);")
        self.assertRegex(m.group(2), r"(?i)caf[eé]|coffee")


if __name__ == "__main__":
    unittest.main()
