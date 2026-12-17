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
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import build_races as br  # noqa: E402

SHEET = os.path.join(ROOT, "prototype", "data", "sheet.2026-12-08.js")
EXPECT = ["--expect-rows", "35", "--expect-races", "20"]
SHEET_NEW = os.path.join(ROOT, "prototype", "data", "sheet.2026-12-16.js")  # the committed races.2027.js is built from this one
EXPECT_NEW = ["--expect-rows", "180", "--expect-races", "80"]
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
        "location": "A Park", "Start Time": "9:00:00", "Race Type": "10K", "Surface": "Road",
        "Ticket Price": "$40.00", "Registration Website": "https://example.org/", "Status": "Open",
        "Verification": "Verified", "Last Refreshed": "2026-12-08", "venue": "TBD",
        "Kit Pickup Date": "TBD", "Kit Pickup Time": "TBD", "Gear Check": "TBD", "Transport & Parking": "TBD",
    }
    base.update(kw)
    return base


class TestPickupRules(unittest.TestCase):
    def p(self, **kw):
        return br.pickup(row(**kw))

    def test_race_morning_at_start(self):
        got = self.p(**{"venue": "Race Start Area (Bib pickup on-site)", "Kit Pickup Date": "2027-05-02",
                        "Kit Pickup Time": "7:00 AM - 8:30 AM"})
        self.assertEqual(got, {"type": "race-morning", "at_start": True, "venue": None,
                               "race_day_time": "7:00–8:30 AM", "early": []})

    def test_not_announced_time(self):
        got = self.p(**{"venue": "Race Start Area (Bib pickup on-site)", "Kit Pickup Date": "2027-05-02"})
        self.assertEqual(got["type"], "not-announced")
        self.assertTrue(got["at_start"])
        self.assertIsNone(got["race_day_time"])

    def test_before(self):
        got = self.p(**{"venue": "Expo Hall", "Kit Pickup Date": "2027-04-30 to 2027-05-01",
                        "Kit Pickup Time": "Fri 3:00-7:00 PM; Sat 10:00 AM-4:00 PM"})
        self.assertEqual(got, {"type": "before", "at_start": False, "venue": "Expo Hall", "race_day_time": None,
                               "early": [{"date": "2027-04-30", "time": "3–7 PM"},
                                         {"date": "2027-05-01", "time": "10:00 AM–4:00 PM"}]})

    def test_either(self):
        got = self.p(**{"venue": "Tent", "Kit Pickup Date": "2027-05-01 to 2027-05-02",
                        "Kit Pickup Time": "Sat 5:00-8:00 PM; Sun 6:00-7:30 AM"})
        self.assertEqual(got["type"], "either")
        self.assertEqual(got["race_day_time"], "6:00–7:30 AM")
        self.assertEqual(got["early"], [{"date": "2027-05-01", "time": "5–8 PM"}])

    def test_unknown_keeps_known_place(self):
        got = self.p(**{"venue": "Big Expo"})
        self.assertEqual(got, {"type": "unknown", "at_start": False, "venue": "Big Expo", "race_day_time": None, "early": []})

    def test_tbd_place_with_note_is_dropped_type_unknown(self):
        # Held for U (TC10K out-of-town spot): a TBD place keeps no venue; with no date the type is unknown.
        got = self.p(**{"venue": "TBD (Out-of-town: somewhere)"})
        self.assertIsNone(got["venue"])
        self.assertEqual(got["type"], "unknown")

    def test_pickup_after_race_day_stops_build(self):
        with self.assertRaises(br.BuildError):
            self.p(**{"Kit Pickup Date": "2027-05-03"})


class TestSheetBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = br.load_rows(SHEET)
        cls.races = br.build(cls.rows)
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
        self.assertEqual(r["location"], "Saanich Fairground")
        self.assertEqual(r["surface"], "Road")
        self.assertEqual(r["bag_check"], None)
        self.assertEqual(r["transport"], "On-site parking; arrive 45-90 min early")
        self.assertEqual(r["distances"], [{"key": "8K", "label": "8K", "short": "8K", "km": 8, "start_time": "11:30 AM",
                                           "price": "$40", "status": "Open", "pickup": r["pickup"]}])
        self.assertEqual(r["pickup"], {"type": "not-announced", "at_start": True, "venue": None,
                                       "race_day_time": None, "early": []})

    def test_comox_race_morning_with_time(self):
        p = self.by["Comox Valley RV Half Marathon"]["pickup"]
        self.assertEqual(p, {"type": "race-morning", "at_start": False, "venue": "Florence Filberg Centre, Rotary Hall",
                             "race_day_time": "9:00–10:30 AM", "early": []})
        self.assertEqual(self.by["Comox Valley RV Half Marathon"]["distances"][0]["status"], "Sold out")

    def test_trio_serial_date_is_race_day(self):
        r = self.by["TRiO Race Series - Up the Creek"]
        self.assertEqual(r["pickup"]["type"], "not-announced")
        self.assertEqual(r["pickup"]["venue"], "Hyde Creek Recreation Centre")
        self.assertEqual([d["label"] for d in r["distances"]], ["10K", "5K"])
        self.assertEqual([d["start_time"] for d in r["distances"]], ["8:30 AM", "8:40 AM"])

    def test_kusam_either(self):
        p = self.by["Kusam Klimb"]["pickup"]
        self.assertEqual(p, {"type": "either", "at_start": False, "venue": "Registration Tent in the field",
                             "race_day_time": "5–7 AM", "early": [{"date": "2027-06-18", "time": "5–8 PM"}]})

    def test_victoria_marathon_before_and_per_distance(self):
        r = self.by["Royal Victoria Marathon"]
        self.assertEqual([d["label"] for d in r["distances"]], ["Marathon", "Half marathon", "8K", "5K"])
        self.assertEqual(r["pickup"]["type"], "before")
        src = [x for x in self.rows if x["Race Name"] == "Royal Victoria Marathon" and x["Race Type"] == "FM"][0]
        self.assertEqual(r["pickup"]["venue"], src["venue"])  # the sheet's pickup place, passed through unchanged
        self.assertTrue(src["venue"].startswith("Victoria Conference Centre, "))
        self.assertEqual(r["pickup"]["early"], [{"date": "2027-10-08", "time": "11:00 AM–6:00 PM"},
                                                {"date": "2027-10-09", "time": "9:00 AM–6:00 PM"}])
        five = r["distances"][3]
        self.assertEqual(five["pickup"], {"type": "before", "at_start": False,
                                          "venue": "Willows Beach Park (or Victoria Conference Centre)",
                                          "race_day_time": None, "early": [{"date": "2027-10-09", "time": "7:30–8:30 AM"}]})
        self.assertEqual(r["bag_check"], "Yes")

    def test_sun_run_unknown_with_place(self):
        p = self.by["Vancouver Sun Run"]["pickup"]
        self.assertEqual(p["type"], "unknown")
        self.assertEqual(p["venue"], "Vancouver Sun Run Expo, 999 Canada Place (Hall A)")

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
            r = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_races.py"), SHEET_NEW, out] + EXPECT_NEW,
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            with open(out, encoding="utf-8") as fh:
                self.assertEqual(fh.read(), self.text)
            self.assertEqual(r.stdout.count("no start area: "), 56)

    def test_header_names_source_and_date(self):
        self.assertIn('window.OTR_RACES_SAVED_ON = "2026-12-14";', self.text)
        self.assertIn("Verified rows", self.text)

    def test_keys_allowlist(self):
        race_keys = {"id", "name", "date", "city", "province", "location", "surface", "registration_url",
                     "bag_check", "transport", "pickup", "distances", "organizer"}
        dist_keys = {"key", "label", "short", "km", "start_time", "price", "status", "status_checked", "pickup"}
        pick_keys = {"type", "at_start", "venue", "race_day_time", "early"}
        for r in self.races:
            self.assertEqual(set(r) - {"start_coords"}, race_keys, r["id"])
            self.assertLessEqual(pick_keys, set(r["pickup"]))
            self.assertLessEqual(set(r["pickup"]), pick_keys | {"out_of_town"})
            for d in r["distances"]:
                self.assertEqual(set(d) - {"registration_url"}, dist_keys, r["id"])
                self.assertLessEqual(pick_keys, set(d["pickup"]))
                self.assertLessEqual(set(d["pickup"]), pick_keys | {"out_of_town"})

    def test_inert_text(self):
        self.assertNotRegex(self.text, r"[<>]")
        self.assertNotRegex(self.text, r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}")
        self.assertNotRegex(self.text, r"\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}")
        self.assertNotIn("http://", self.text)
        self.assertNotIn("Missing", self.text)

    def test_pickup_types_allowed(self):
        types = {d["pickup"]["type"] for r in self.races for d in r["distances"]}
        self.assertLessEqual(types, {"race-morning", "not-announced", "before", "either", "unknown"})


class TestWeatherInputs(unittest.TestCase):
    """PR2 fixes: start coordinates (weather and sunrise) and organizer names come from documented files."""

    @classmethod
    def setUpClass(cls):
        cls.races, cls.text = load_public()
        cls.by = {r["name"]: r for r in cls.races}

    def test_every_race_has_coordinates_in_bc_and_the_osm_name(self):
        self.assertEqual(sum(1 for r in self.races if "start_coords" in r), 20)
        self.assertEqual(sum(1 for r in self.races if "start_coords" not in r), 56)
        for r in self.races:
            if "start_coords" not in r:
                continue
            c = r["start_coords"]
            with self.subTest(race=r["id"]):
                self.assertTrue(48.2 <= c["lat"] <= 60.0 and -139.1 <= c["lng"] <= -114.0, c)
                self.assertIn(c["precision"], ("place", "city"))
                self.assertIn("BC", c["osm"])

    def test_organizer_name_from_the_registration_host(self):
        self.assertEqual(self.by["Harriers Pioneer 8K"]["organizer"], {"name": "Vancouver Island Race Series", "host": "islandseries.org"})
        # No name known for a ticketing site: the page shows the host.
        o = [r for r in self.races if r["id"] == "trio-race-series-up-the-creek-2027"][0]["organizer"]
        self.assertEqual(o, {"name": None, "host": "raceroster.com"})

    def test_royal_victoria_note_and_tc10k_note_are_in_the_data(self):
        rvm = self.by["Royal Victoria Marathon"]
        self.assertEqual(rvm["pickup"]["type"], "before")
        self.assertEqual(rvm["pickup"]["out_of_town"], {"from": "6:00 AM"})
        tc = self.by["38th Annual TC10K"]
        self.assertEqual(tc["pickup"]["out_of_town"], {"venue": "Legislative Building front lawn"})

    def test_missing_coordinates_leave_start_coords_out(self):
        races = br.build([row()], coords={}, organizers={})
        self.assertEqual(len(races), 1)
        self.assertNotIn("start_coords", races[0])

    def test_coordinates_out_of_range_still_stop_the_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row()], coords={"test-race-2027": {"lat": 91, "lng": 0, "osm": "x", "precision": "place"}}, organizers={})

    def test_organizer_host_without_a_name_has_null_name(self):
        r = br.build([row(**{"Registration Website": "https://www.Example.org/x"})], coords={"test-race-2027": {
            "lat": 48.5, "lng": -123.4, "osm": "A, BC, Canada", "precision": "place"}}, organizers={})[0]
        self.assertEqual(r["organizer"], {"name": None, "host": "example.org"})
        self.assertEqual(r["start_coords"]["lat"], 48.5)


class TestFailClosed(unittest.TestCase):
    """Quality review of PR1 (M1a, M2, minor): input the build can't trust stops it; nothing is written."""

    def test_unmatched_day_segment_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.pickup(row(**{"venue": "Expo", "Kit Pickup Date": "2027-05-01", "Kit Pickup Time": "Sun 6:00 AM+"}))

    def test_out_of_town_race_morning_segment_becomes_a_note(self):
        # U, Dec 9: Royal Victoria Marathon keeps "before race day" and adds the out-of-town race-morning pickup.
        r = row(**{"Race Name": "Royal Victoria Marathon", "Race Date": "2027-10-10", "venue": "Hall",
                   "Kit Pickup Date": "2027-10-09", "Kit Pickup Time": "Sat 9:00 AM-6:00 PM; Sun 6:00 AM+ (out-of-town)"})
        got = br.pickup(r)
        self.assertEqual(got["type"], "before")
        self.assertEqual(got["out_of_town"], {"from": "6:00 AM"})
        self.assertEqual(got["early"], [{"date": "2027-10-09", "time": "9:00 AM–6:00 PM"}])

    def test_out_of_town_segment_on_another_weekday_still_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.pickup(row(**{"Race Date": "2027-10-10", "venue": "Hall", "Kit Pickup Date": "2027-10-09",
                             "Kit Pickup Time": "Mon 6:00 AM+ (out-of-town)"}))

    def test_out_of_town_place_becomes_a_note(self):
        # U, Dec 9: TC10K shows "Not announced yet (out-of-town runners: Legislative Building front lawn)".
        got = br.pickup(row(**{"venue": "TBD (Out-of-town: Legislative Building front lawn)"}))
        self.assertEqual(got["out_of_town"], {"venue": "Legislative Building front lawn"})
        self.assertEqual(got["type"], "unknown")
        self.assertIsNone(got["venue"])

    def test_no_out_of_town_key_when_the_sheet_has_none(self):
        self.assertNotIn("out_of_town", br.pickup(row(**{"venue": "Expo Hall"})))

    def test_pickup_more_than_14_days_early_stops_build(self):
        for v in ["40000", "2027-04-17"]:
            with self.assertRaises(br.BuildError, msg=v):
                br.pickup(row(**{"Kit Pickup Date": v}))
        self.assertEqual(br.pickup(row(**{"Kit Pickup Date": "2027-04-18"}))["type"], "before")

    def test_rows_must_have_exactly_the_expected_columns(self):
        missing = row()
        del missing["venue"]
        extra = row(Notes="x")
        for bad in (missing, extra):
            with self.assertRaises(br.BuildError):
                br.build([bad])

    def test_unparseable_start_time_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row(**{"Start Time": "8:30 AM"})])
        self.assertIsNone(br.build([row(**{"Start Time": "TBD"})])[0]["distances"][0]["start_time"])

    def test_duplicate_distance_stops_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row(), row(**{"Start Time": "9:30:00"})])

    def test_angle_brackets_stop_build(self):
        with self.assertRaises(br.BuildError):
            br.build([row(**{"Race Name": "Test <b>Race</b>"})])

    def test_count_guard_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "races.js")
            for args in (["--expect-rows", "34", "--expect-races", "20"], ["--expect-rows", "35", "--expect-races", "21"], []):
                r = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_races.py"), SHEET, out] + args,
                                   capture_output=True, text=True, timeout=60)
                self.assertEqual(r.returncode, 1, args)
                self.assertFalse(os.path.exists(out))


if __name__ == "__main__":
    unittest.main()


STATUSES = {"checked": "2026-12-16", "races": [
    {"name": "Test Race", "url": "https://example.org/register", "status": "Open"},
    {"name": "Other Race", "url": "https://example.org/other", "status": "Sold out"}]}


class TestRegistrationStatus(unittest.TestCase):
    """The sheet's own Status column is not used for display: status comes from the checked list, else Pending."""

    def test_norm_status_words(self):
        for a, b in (("open", "Open"), ("Sold Out", "Sold out"), ("waitlist", "Waitlist"), ("CLOSED", "Closed"), ("pending", "Pending")):
            self.assertEqual(br.norm_status(a), b)
        with self.assertRaises(br.BuildError):
            br.norm_status("Upcoming")

    def test_match_by_name_and_url(self):
        url = "https://example.org/register"
        self.assertEqual(br.match_status(STATUSES, "Test Race", url), ("Open", "2026-12-16"))
        self.assertEqual(br.match_status(STATUSES, "Test Race", "https://example.org/other"), ("Pending", None))
        self.assertEqual(br.match_status(STATUSES, "Nope", url), ("Pending", None))

    def test_ambiguous_match_is_pending(self):
        st = {"checked": "2026-12-16", "races": STATUSES["races"][:1] * 2}
        self.assertEqual(br.match_status(st, "Test Race", "https://example.org/register"), ("Pending", None))

    def test_sheet_status_is_ignored_when_a_status_list_is_given(self):
        r = br.build([row(**{"Status": "Upcoming", "Registration Website": "https://example.org/register"})], statuses=STATUSES)[0]
        self.assertEqual((r["distances"][0]["status"], r["distances"][0]["status_checked"]), ("Open", "2026-12-16"))
        r = br.build([row(**{"Status": "Open", "Registration Website": "https://example.org/zzz"})], statuses=STATUSES)[0]
        self.assertEqual((r["distances"][0]["status"], r["distances"][0]["status_checked"]), ("Pending", None))

    def test_pending_is_not_allowed_in_the_status_file(self):
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "s.json")
            with open(f, "w") as fh:
                json.dump({"checked": "2026-12-16", "races": [{"name": "A", "url": "https://example.org/a", "status": "Pending"}]}, fh)
            with self.assertRaises(br.BuildError):
                br.load_statuses(f)

    def test_committed_status_file_loads_and_every_entry_matches_one_race(self):
        st = br.load_statuses(os.path.join(ROOT, "scripts", "race_status.json"))
        races, _ = load_public()
        self.assertEqual(len(st["races"]), 34)
        for e in st["races"]:
            hits = [d for r in races if r["name"] == e["name"] for d in r["distances"] if d["status"] == e["status"]]
            # The two excluded races (Argus Kelowna, Squamish 50) keep their entries in the status file but are not built.
            self.assertTrue(hits or e["name"] in ("Argus Kelowna Apple Marathon", "Squamish 50"), e["name"])

    def test_public_counts(self):
        races, _ = load_public()
        per = {}
        for r in races:
            ds = {d["status"] for d in r["distances"]}
            per["Open" if "Open" in ds else "Sold out" if "Sold out" in ds else "Pending"] = per.get("Open" if "Open" in ds else "Sold out" if "Sold out" in ds else "Pending", 0) + 1
        self.assertEqual(per, {"Open": 31, "Sold out": 1, "Pending": 44})
        for r in races:
            for d in r["distances"]:
                self.assertIn(d["status"], ("Open", "Sold out", "Pending"))
                self.assertEqual(d["status_checked"], None if d["status"] == "Pending" else "2026-12-16")

    def test_distance_with_its_own_registration_page(self):
        rows = [row(**{"Race Type": "10K", "Registration Website": "https://example.org/a"}),
                row(**{"Race Type": "5K", "Registration Website": "https://example.org/b"}),
                row(**{"Race Type": "HM", "Registration Website": "https://example.org/b"})]
        r = br.build(rows)[0]
        self.assertEqual(r["registration_url"], "https://example.org/b")
        self.assertEqual({d["key"]: d.get("registration_url") for d in r["distances"]}, {"HM": None, "10K": "https://example.org/a", "5K": None})

    def test_distance_kinds_in_the_new_sheet(self):
        self.assertEqual(br.distance("4.5K")["key"], "4p5K")
        self.assertEqual(br.distance("4.5K")["label"], "4.5K")
        self.assertEqual(br.distance("7mi")["label"], "7 mi")
        self.assertEqual(br.distance("Relay")["key"], "Relay")

    def test_lenient_pickup_after_race_day_is_not_announced(self):
        r = br.build([row(**{"Kit Pickup Date": "2027-05-03", "Kit Pickup Time": "Fri 2:00 PM+"})])[0]
        self.assertEqual(r["pickup"]["type"], "unknown")
        self.assertTrue(any("Test Race" in w for w in br.WARNINGS))


class TestDayFractionTimes(unittest.TestCase):
    def test_exact_serial_case(self):
        self.assertEqual(br.day_fraction("0.2916666667"), "7:00 AM")
        self.assertEqual(br.norm_time_range("0.2916666667"), "7:00 AM")
        self.assertEqual(br.norm_start("0.2916666667"), "7:00 AM")

    def test_other_fractions_round_to_the_nearest_minute(self):
        self.assertEqual(br.day_fraction("0.5"), "12:00 PM")
        self.assertEqual(br.day_fraction("0"), "12:00 AM")
        self.assertEqual(br.day_fraction("0.5416666667"), "1:00 PM")
        self.assertEqual(br.day_fraction("0.3541666667"), "8:30 AM")

    def test_not_a_fraction_is_none_and_midnight_rollover_stops(self):
        for v in ("1", "1.5", "7:00 AM", "TBD", "", "0.2916666667x"):
            self.assertIsNone(br.day_fraction(v))
        with self.assertRaises(br.BuildError):
            br.day_fraction("0.99999999")

    def test_start_time_and_pickup_time_columns(self):
        r = br.build([row(**{"Start Time": "0.3541666667", "venue": "Hall", "Kit Pickup Date": "2027-05-02",
                             "Kit Pickup Time": "0.2916666667"})])[0]
        self.assertEqual(r["distances"][0]["start_time"], "8:30 AM")
        self.assertEqual(r["pickup"]["race_day_time"], "7:00 AM")

    def test_unparseable_start_still_stops(self):
        with self.assertRaises(br.BuildError):
            br.build([row(**{"Start Time": "1.5"})])

    def test_public_data_has_no_raw_fraction(self):
        races, text = load_public()
        self.assertNotRegex(text, r'"0\.[0-9]{4,}')
        buzz = [r for r in races if r["name"] == "Dirty Feet - Beat the Buzzer"][0]
        self.assertEqual(buzz["pickup"]["race_day_time"], "7:00 AM")


class TestExclusions(unittest.TestCase):
    IDS = ["squamish-50-2027", "argus-kelowna-apple-marathon-2027", "dirty-feet-trail-run-race-3-2027", "gruesome-twosome-2027"]

    def test_the_four_are_absent_and_76_remain(self):
        races, text = load_public()
        ids = {r["id"] for r in races}
        for i in self.IDS:
            self.assertNotIn(i, ids)
        self.assertEqual(len(races), 76)
        self.assertEqual(sum(1 for r in races if "start_coords" in r), 20)
        for w in ("Squamish 50", "Gruesome Twosome", "Argus Kelowna", "Race 3"):
            self.assertNotIn(w, text)

    def test_exclude_file_lists_the_four_with_reasons(self):
        with open(os.path.join(ROOT, "scripts", "race_exclude.json"), encoding="utf-8") as fh:
            data = json.load(fh)
        self.assertEqual([e["id"] for e in data], self.IDS)
        self.assertTrue(all(e["reason"] for e in data))

    def test_unknown_id_stops_the_build(self):
        races = br.build([row()])
        with self.assertRaises(br.BuildError):
            br.apply_exclusions(races, ["no-such-race-2027"])
        self.assertEqual(br.apply_exclusions(races, []), races)
        self.assertEqual(br.apply_exclusions(races, ["test-race-2027"]), [])

    def test_unknown_id_in_the_file_stops_the_script_and_writes_nothing(self):
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(os.path.join(t, "scripts"))
            for f in ("build_races.py", "race_coords.json", "race_organizers.json", "race_status.json"):
                shutil.copy(os.path.join(ROOT, "scripts", f), os.path.join(t, "scripts", f))
            with open(os.path.join(t, "scripts", "race_exclude.json"), "w") as fh:
                json.dump([{"id": "typo-race-2027", "reason": "x"}], fh)
            out = os.path.join(t, "o.js")
            r = subprocess.run([sys.executable, os.path.join(t, "scripts", "build_races.py"), SHEET_NEW, out] + EXPECT_NEW, capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 1)
            self.assertIn("matches no race", r.stdout)
            self.assertFalse(os.path.exists(out))

    def test_build_prints_excluded_ids(self):
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_races.py"), SHEET_NEW, os.path.join(d, "o.js")] + EXPECT_NEW, capture_output=True, text=True, timeout=60)
            for i in self.IDS:
                self.assertIn("excluded: " + i, r.stdout)
