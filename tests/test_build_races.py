"""PR1: race data rebuilt from U's sheet (D11), with bib pickup columns.

Expected values are worked out by hand from the sheet rows in data/sheet/ and U's Dec 9 pickup decisions:
  race-morning  = pickup only on race day, time known
  not-announced = pickup on race day, time not announced (place stays as given, or the start area)
  before        = pickup only on days before race day
  either        = pickup on race day and on earlier days
  unknown       = no pickup date in the sheet
"""
import csv
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import build_races as br  # noqa: E402

SHEET = os.path.join(ROOT, "data", "sheet", "race-directory-2026-12-08.csv")
OUT = os.path.join(ROOT, "prototype", "data", "races.2027.js")


def load_public():
    with open(OUT, encoding="utf-8") as fh:
        text = fh.read()
    m = re.search(r"window\.OTR_RACES = (\[.*\]);\s*$", text, re.S)
    assert m, "races.2027.js must end with window.OTR_RACES = [...];"
    return json.loads(m.group(1)), text


class TestTimeText(unittest.TestCase):
    def test_same_meridiem_on_the_hour(self):
        self.assertEqual(br.norm_time_range("5:00-8:00 PM"), "5–8 PM")

    def test_same_meridiem_with_minutes(self):
        self.assertEqual(br.norm_time_range("9:00 AM - 10:30 AM"), "9:00–10:30 AM")
        self.assertEqual(br.norm_time_range("7:30 AM-8:30 AM"), "7:30–8:30 AM")

    def test_crossing_noon(self):
        self.assertEqual(br.norm_time_range("11:00 AM-6:00 PM"), "11:00 AM–6:00 PM")

    def test_open_ended_kept_readable(self):
        self.assertEqual(br.norm_time_range("6:00 AM+ (out-of-town)"), "6:00 AM+ (out-of-town)")

    def test_start_time(self):
        self.assertEqual(br.norm_start("11:30:00"), "11:30 AM")
        self.assertEqual(br.norm_start("8:15:00"), "8:15 AM")
        self.assertEqual(br.norm_start("13:05:00"), "1:05 PM")
        self.assertEqual(br.norm_start("12:00:00"), "12:00 PM")
        self.assertIsNone(br.norm_start("TBD"))
        self.assertIsNone(br.norm_start("25:00:00"))


class TestCells(unittest.TestCase):
    def test_sheet_serial_date(self):
        self.assertEqual(br.parse_dates("46480"), ["2027-04-03"])

    def test_date_range(self):
        self.assertEqual(br.parse_dates("2027-06-18 to 2027-06-19"), ["2027-06-18", "2027-06-19"])

    def test_tbd_date(self):
        self.assertEqual(br.parse_dates("TBD"), [])
        self.assertEqual(br.parse_dates(""), [])

    def test_bad_date_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.parse_dates("2027-02-30")

    def test_price(self):
        self.assertEqual(br.norm_price("$40.00"), "$40")
        self.assertEqual(br.norm_price("$55.94"), "$55.94")
        self.assertIsNone(br.norm_price(""))

    def test_status(self):
        self.assertEqual(br.norm_status("Sold Out"), "Sold out")
        self.assertEqual(br.norm_status("Open"), "Open")

    def test_link_https_only(self):
        self.assertEqual(br.clean_link("https://www.islandseries.org/races/"), "https://www.islandseries.org/races/")
        for bad in ["http://example.org/", "javascript:alert(1)", "https://user:pw@example.org/", " https://x.org/", "https://x.org/<a>"]:
            with self.assertRaises(br.BuildError, msg=bad):
                br.clean_link(bad)

    def test_distance_kinds(self):
        self.assertEqual(br.distance("FM"), {"key": "FM", "label": "Marathon", "short": "Marathon", "km": 42.2})
        self.assertEqual(br.distance("HM"), {"key": "HM", "label": "Half marathon", "short": "Half", "km": 21.1})
        self.assertEqual(br.distance("8K"), {"key": "8K", "label": "8K", "short": "8K", "km": 8})
        self.assertEqual(br.distance("Ultra"), {"key": "Ultra", "label": "Ultra", "short": "Ultra", "km": None})
        with self.assertRaises(br.BuildError):
            br.distance("Fun run")


def row(**kw):
    base = {
        "Race Name": "Test Race", "Race Date": "2027-05-02", "City": "Victoria", "Province": "BC",
        "Start Location": "A Park", "Start Time": "9:00:00", "Race Type": "10K", "Surface": "Road",
        "Ticket Price": "$40.00", "Registration Website": "https://example.org/", "Status": "Open",
        "Verification": "Verified", "Last Refreshed": "2026-12-08", "Kit Pickup Location": "TBD",
        "Kit Pickup Date": "TBD", "Kit Pickup Time": "TBD", "Gear Check": "TBD", "Transport & Parking": "TBD",
    }
    base.update(kw)
    return base


class TestPickupRules(unittest.TestCase):
    def p(self, **kw):
        return br.pickup(row(**kw))

    def test_race_morning_at_start(self):
        got = self.p(**{"Kit Pickup Location": "Race Start Area (Bib pickup on-site)", "Kit Pickup Date": "2027-05-02",
                        "Kit Pickup Time": "7:00 AM - 8:30 AM"})
        self.assertEqual(got, {"type": "race-morning", "at_start": True, "place": None,
                               "race_day_time": "7:00–8:30 AM", "early": []})

    def test_not_announced_time(self):
        got = self.p(**{"Kit Pickup Location": "Race Start Area (Bib pickup on-site)", "Kit Pickup Date": "2027-05-02"})
        self.assertEqual(got["type"], "not-announced")
        self.assertTrue(got["at_start"])
        self.assertIsNone(got["race_day_time"])

    def test_before(self):
        got = self.p(**{"Kit Pickup Location": "Expo Hall", "Kit Pickup Date": "2027-04-30 to 2027-05-01",
                        "Kit Pickup Time": "Fri 3:00-7:00 PM; Sat 10:00 AM-4:00 PM"})
        self.assertEqual(got, {"type": "before", "at_start": False, "place": "Expo Hall", "race_day_time": None,
                               "early": [{"date": "2027-04-30", "time": "3–7 PM"},
                                         {"date": "2027-05-01", "time": "10:00 AM–4:00 PM"}]})

    def test_either(self):
        got = self.p(**{"Kit Pickup Location": "Tent", "Kit Pickup Date": "2027-05-01 to 2027-05-02",
                        "Kit Pickup Time": "Sat 5:00-8:00 PM; Sun 6:00-7:30 AM"})
        self.assertEqual(got["type"], "either")
        self.assertEqual(got["race_day_time"], "6:00–7:30 AM")
        self.assertEqual(got["early"], [{"date": "2027-05-01", "time": "5–8 PM"}])

    def test_unknown_keeps_known_place(self):
        got = self.p(**{"Kit Pickup Location": "Big Expo"})
        self.assertEqual(got, {"type": "unknown", "at_start": False, "place": "Big Expo", "race_day_time": None, "early": []})

    def test_tbd_place_with_note_is_not_announced(self):
        got = self.p(**{"Kit Pickup Location": "TBD (Out-of-town: somewhere)"})
        self.assertIsNone(got["place"])

    def test_pickup_after_race_day_stops_build(self):
        with self.assertRaises(br.BuildError):
            self.p(**{"Kit Pickup Date": "2027-05-03"})


class TestSheetBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(SHEET, encoding="utf-8", newline="") as fh:
            cls.races = br.build(list(csv.DictReader(fh)))
        cls.by = {r["name"]: r for r in cls.races}

    def test_twenty_races_from_35_verified_rows(self):
        self.assertEqual(len(self.races), 20)
        self.assertEqual(sum(len(r["distances"]) for r in self.races), 35)

    def test_ids_unique_slugs(self):
        ids = [r["id"] for r in self.races]
        self.assertEqual(len(ids), len(set(ids)))
        for i in ids:
            self.assertRegex(i, r"^[a-z0-9]+(-[a-z0-9]+)*$")
        self.assertEqual(self.by["Harriers Pioneer 8K"]["id"], "harriers-pioneer-8k-2027")

    def test_sorted_by_date(self):
        dates = [r["date"] for r in self.races]
        self.assertEqual(dates, sorted(dates))
        self.assertEqual(self.races[0]["name"], "Harriers Pioneer 8K")

    def test_harriers(self):
        r = self.by["Harriers Pioneer 8K"]
        self.assertEqual(r["date"], "2027-01-10")
        self.assertEqual(r["city"], "Central Saanich")
        self.assertEqual(r["start_area"], "Saanich Fairground")
        self.assertEqual(r["surface"], "Road")
        self.assertEqual(r["bag_check"], None)
        self.assertEqual(r["transport"], "On-site parking; arrive 45-90 min early")
        self.assertEqual(r["distances"], [{"key": "8K", "label": "8K", "short": "8K", "km": 8, "start_time": "11:30 AM",
                                           "price": "$40", "status": "Open", "pickup": r["pickup"]}])
        self.assertEqual(r["pickup"], {"type": "not-announced", "at_start": True, "place": None,
                                       "race_day_time": None, "early": []})

    def test_comox_race_morning_with_time(self):
        p = self.by["Comox Valley RV Half Marathon"]["pickup"]
        self.assertEqual(p, {"type": "race-morning", "at_start": False, "place": "Florence Filberg Centre, Rotary Hall",
                             "race_day_time": "9:00–10:30 AM", "early": []})
        self.assertEqual(self.by["Comox Valley RV Half Marathon"]["distances"][0]["status"], "Sold out")

    def test_trio_serial_date_is_race_day(self):
        r = self.by["TRiO Race Series - Up the Creek"]
        self.assertEqual(r["pickup"]["type"], "not-announced")
        self.assertEqual(r["pickup"]["place"], "Hyde Creek Recreation Centre")
        self.assertEqual([d["label"] for d in r["distances"]], ["10K", "5K"])
        self.assertEqual([d["start_time"] for d in r["distances"]], ["8:30 AM", "8:40 AM"])

    def test_kusam_either(self):
        p = self.by["Kusam Klimb"]["pickup"]
        self.assertEqual(p, {"type": "either", "at_start": False, "place": "Registration Tent in the field",
                             "race_day_time": "5–7 AM", "early": [{"date": "2027-06-18", "time": "5–8 PM"}]})

    def test_victoria_marathon_before_and_per_distance(self):
        r = self.by["Royal Victoria Marathon"]
        self.assertEqual([d["label"] for d in r["distances"]], ["Marathon", "Half marathon", "8K", "5K"])
        self.assertEqual(r["pickup"]["type"], "before")
        self.assertEqual(r["pickup"]["place"], "Victoria Conference Centre, 720 Douglas St")
        self.assertEqual(r["pickup"]["early"], [{"date": "2027-10-08", "time": "11:00 AM–6:00 PM"},
                                                {"date": "2027-10-09", "time": "9:00 AM–6:00 PM"}])
        five = r["distances"][3]
        self.assertEqual(five["pickup"], {"type": "before", "at_start": False,
                                          "place": "Willows Beach Park (or Victoria Conference Centre)",
                                          "race_day_time": None, "early": [{"date": "2027-10-09", "time": "7:30–8:30 AM"}]})
        self.assertEqual(r["bag_check"], "Yes")

    def test_sun_run_unknown_with_place(self):
        p = self.by["Vancouver Sun Run"]["pickup"]
        self.assertEqual(p["type"], "unknown")
        self.assertEqual(p["place"], "Vancouver Sun Run Expo, 999 Canada Place (Hall A)")

    def test_bmo_prices_and_order(self):
        d = self.by["BMO Vancouver Marathon"]["distances"]
        self.assertEqual([(x["label"], x["price"], x["start_time"]) for x in d],
                         [("Marathon", "$210", "8:30 AM"), ("Half marathon", None, "7:00 AM"), ("8K", None, "9:30 AM")])

    def test_ultra_listed_first(self):
        d = self.by["Dirty Feet Kal Park 50"]["distances"]
        self.assertEqual([x["label"] for x in d], ["Ultra", "25K", "8K"])

    def test_non_verified_rows_are_dropped(self):
        rows = [row(), row(**{"Race Name": "Unchecked", "Verification": "Missing Info"})]
        self.assertEqual([r["name"] for r in br.build(rows)], ["Test Race"])

    def test_conflicting_race_level_fields_stop_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row(), row(**{"Race Type": "5K", "City": "Elsewhere"})])

    def test_unknown_surface_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row(Surface="Lava")])


class TestPublicFile(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.races, cls.text = load_public()

    def test_committed_file_matches_a_fresh_build(self):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "races.js")
            r = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_races.py"), SHEET, out],
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            with open(out, encoding="utf-8") as fh:
                self.assertEqual(fh.read(), self.text)

    def test_header_names_source_and_date(self):
        self.assertIn('window.OTR_RACES_SAVED_ON = "2026-12-08";', self.text)
        self.assertIn("Verified rows", self.text)

    def test_keys_allowlist(self):
        race_keys = {"id", "name", "date", "city", "province", "start_area", "surface", "registration_url",
                     "bag_check", "transport", "pickup", "distances"}
        dist_keys = {"key", "label", "short", "km", "start_time", "price", "status", "pickup"}
        pick_keys = {"type", "at_start", "place", "race_day_time", "early"}
        for r in self.races:
            self.assertEqual(set(r), race_keys, r["id"])
            self.assertEqual(set(r["pickup"]), pick_keys)
            for d in r["distances"]:
                self.assertEqual(set(d), dist_keys, r["id"])
                self.assertEqual(set(d["pickup"]), pick_keys)

    def test_inert_text(self):
        self.assertNotRegex(self.text, r"[<>]")
        self.assertNotRegex(self.text, r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}")
        self.assertNotRegex(self.text, r"\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}")
        self.assertNotIn("http://", self.text)
        self.assertNotIn("Missing", self.text)

    def test_pickup_types_allowed(self):
        types = {d["pickup"]["type"] for r in self.races for d in r["distances"]}
        self.assertLessEqual(types, {"race-morning", "not-announced", "before", "either", "unknown"})
        self.assertEqual(types, {"race-morning", "not-announced", "before", "either", "unknown"})


if __name__ == "__main__":
    unittest.main()
