"""Synthetic tests for prototype/build-data.py (the step that writes the public data file).

build-data.py writes next to itself (data/), so each test copies the script into a temp folder
with its own data/ subfolder and runs the copy there. The real prototype/data/ is never touched.
All races below are fictional (example.org links). Run from the repo root:
    python3 -m unittest tests.test_build_data -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import hashlib
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "prototype", "build-data.py")

PUBLIC_RACE_KEYS = {
    "id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
    "registration_platform", "official_site", "registration_url", "distances", "source_checked", "faq",
}
PUBLIC_DISTANCE_KEYS = {"km", "name", "day", "start_time", "price", "status"}
SECRET_FAQ_TEXT = "Synthetic listing prose that must never reach the public file"


def sha256(path):
    if not os.path.exists(path):
        return None
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def synthetic_races():
    return [
        {
            "id": "example-river-run-2027", "name": "Example River Run 2027", "date_start": "2027-04-04", "date_end": None,
            "location": "Riverside Park, Exampleville, BC, Canada",
            "venue": "Riverside Park",
            "address": "LOCATION Riverside Park 1 Example Way, Exampleville, BC, Canada",
            "organizer": "Example Running Club", "surface": "Road", "registration_platform": "example.org",
            "official_site": "https://example.org/river", "registration_url": "https://example.org/river/register",
            "maps_url": "https://example.org/maps/river",
            "source": "synthetic",
            "source_checked": "2026-11-01",
            "distances": [
                {"registration_opens": "January 5", "km": 10.0, "name": "10K", "day": "Sun, Apr 4", "start_time": "8:00 AM", "price": "$66.71", "status": "Open"},
                {"registration_opens": None, "km": 5.0, "name": "5K", "day": "Sun, Apr 4", "start_time": None, "price": "CA$29.01", "status": "Open"},
                {"registration_opens": None, "km": 1.0, "name": "1K", "day": "Sun, Apr 4", "start_time": "9:30 AM", "price": None, "status": None},
            ],
            "faq": [{"q": "How early should I arrive?", "a": SECRET_FAQ_TEXT}],
        },
        {
            "id": "example-hill-climb-2027", "name": "Example Hill Climb 2027", "date_start": "2027-03-07", "date_end": "2027-03-08",
            "location": "Exampleton, B.C.", "venue": None, "address": "2 Summit Road, Exampleton, BC",
            "organizer": "Example Trails", "surface": "Trail", "registration_platform": None,
            "official_site": "https://example.org/hill", "registration_url": None, "maps_url": None, "source": "synthetic",
            "source_checked": None,
            "distances": [{"registration_opens": None, "km": 25.0, "name": "25K", "day": "Sat, Mar 7", "start_time": "7:00 AM", "price": "CAD $95", "status": "Open"}],
            "faq": [{"q": "Is there gear check?", "a": SECRET_FAQ_TEXT}],
        },
    ]


class BuildDataTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-build-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        self.races_json = os.path.join(self.tmp, "races.json")
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(synthetic_races(), f)
        self.public_out = os.path.join(self.tmp, "data", "races.public.js")

    def run_build(self, ids):
        ids_path = os.path.join(self.tmp, "ids.json")
        with open(ids_path, "w", encoding="utf-8") as f:
            json.dump(ids, f)
        return subprocess.run([sys.executable, self.script, self.races_json, "--public", ids_path],
                              cwd=self.tmp, capture_output=True, text=True, timeout=60)

    def load_public(self):
        with open(self.public_out, encoding="utf-8") as f:
            raw = f.read()
        body = raw.split("window.OTR_PUBLIC_RACES = ", 1)[1].strip()
        return raw, json.loads(body[:-1] if body.endswith(";") else body)

    # ---------- unknown id ----------
    def test_unknown_id_exits_non_zero_with_clear_message(self):
        r = self.run_build(["example-river-run-2027", "no-such-race-2027"])
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        msg = r.stdout + r.stderr
        self.assertIn("no-such-race-2027", msg)
        self.assertNotIn("Traceback", msg, "should be a clear message, not a stack trace")

    def test_unknown_id_writes_nothing(self):
        self.run_build(["no-such-race-2027"])
        self.assertFalse(os.path.exists(self.public_out))

    # ---------- public output ----------
    def test_public_build_succeeds(self):
        r = self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        _, races = self.load_public()
        self.assertEqual(sorted(x["id"] for x in races), ["example-hill-climb-2027", "example-river-run-2027"])

    def test_faq_emptied_and_prose_absent(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        raw, races = self.load_public()
        self.assertEqual([x["faq"] for x in races], [[], []])
        self.assertNotIn(SECRET_FAQ_TEXT, raw)

    def test_keys_allowlisted(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        _, races = self.load_public()
        for x in races:
            self.assertLessEqual(set(x), PUBLIC_RACE_KEYS, x["id"])
            for d in x["distances"]:
                self.assertLessEqual(set(d), PUBLIC_DISTANCE_KEYS, x["id"])

    def test_prices_cad(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        _, races = self.load_public()
        prices = {(x["id"], d["km"]): d["price"] for x in races for d in x["distances"]}
        self.assertEqual(prices[("example-river-run-2027", 10.0)], "CAD $66.71")
        self.assertEqual(prices[("example-river-run-2027", 5.0)], "CAD $29.01")
        self.assertIsNone(prices[("example-river-run-2027", 1.0)])
        self.assertEqual(prices[("example-hill-climb-2027", 25.0)], "CAD $95")
        for p in prices.values():
            if p is not None:
                self.assertRegex(p, r"^CAD \$\d")

    def test_province_normalised(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        _, races = self.load_public()
        by = {x["id"]: x for x in races}
        self.assertEqual(by["example-river-run-2027"]["location"], "Riverside Park, Exampleville, BC")
        self.assertEqual(by["example-hill-climb-2027"]["location"], "Exampleton, BC")
        self.assertEqual(by["example-hill-climb-2027"]["address"], "2 Summit Road, Exampleton, BC")

    def test_location_label_removed(self):
        self.run_build(["example-river-run-2027"])
        _, races = self.load_public()
        self.assertEqual(races[0]["address"], "Riverside Park 1 Example Way, Exampleville, BC")

    def test_start_times_and_dates_pass_through(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        _, races = self.load_public()
        by = {x["id"]: x for x in races}
        self.assertEqual([d["start_time"] for d in by["example-river-run-2027"]["distances"]], ["8:00 AM", None, "9:30 AM"])
        self.assertEqual((by["example-hill-climb-2027"]["date_start"], by["example-hill-climb-2027"]["date_end"]), ("2027-03-07", "2027-03-08"))

    def test_sorted_by_date(self):
        self.run_build(["example-river-run-2027", "example-hill-climb-2027"])
        _, races = self.load_public()
        self.assertEqual([x["date_start"] for x in races], ["2027-03-07", "2027-04-04"])

    def test_real_data_folder_untouched(self):
        real = os.path.join(ROOT, "prototype", "data", "races.public.js")
        before = sha256(real)
        self.run_build(["example-river-run-2027"])
        self.assertEqual(sha256(real), before)

if __name__ == "__main__":
    unittest.main()
