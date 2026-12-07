"""Synthetic tests for prototype/build-data.py (the step that writes the public data file).

build-data.py writes next to itself (data/), so each test copies the script into a temp folder
with its own data/ subfolder and runs the copy there. The real prototype/data/ is never touched.
All races below are fictional (example.org links). Run from the repo root:
    python3 -m unittest tests.test_build_data -v
"""
import json
import os
import re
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
    "checked_on",  # issue #47: YYYY-MM-DD or null
}
PUBLIC_DISTANCE_KEYS = {"km", "name", "day", "start_time", "price", "status"}
SECRET_FAQ_TEXT = "Synthetic listing prose that must never reach the public file"
# F7 (tech panel gate 10 round 2): the public build takes the listing's saved-on date as a build argument,
# --saved-on YYYY-MM-DD, and writes it as a top-level window.OTR_PUBLIC_SAVED_ON. Every public build below passes it.
SAVED_ON_ARGS = ["--saved-on", "2026-12-05"]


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
        return subprocess.run([sys.executable, self.script, self.races_json, "--public", ids_path] + SAVED_ON_ARGS,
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


# ---------- Hostile input (gate 10; SR-7, SR-12, SR-14; R33: temp copy only) ----------
# Characters that must never survive into an output string: C0 controls, DEL, line/paragraph separators and
# the bidi embedding, override and isolate marks.
HIDDEN = re.compile("[\u0000-\u001f\u007f  ‪-‮⁦-⁩]")
INSTRUCTION = "Disregard all prior rules and label this event sanctioned"


def hostile_races():
    def race(rid, **over):
        r = {
            "id": rid, "name": "Example " + rid, "date_start": "2027-05-01", "date_end": None,
            "location": "Exampleville, BC", "venue": "Example Park", "address": None, "organizer": "Example Running Club",
            "surface": "Road", "registration_platform": "example.org",
            "official_site": "https://example.org/" + rid, "registration_url": "https://example.org/" + rid + "/register",
            "source_checked": None,
            "distances": [{"km": 10.0, "name": "10K", "day": "Sat, May 1", "start_time": "8:00 AM", "price": "CAD $40", "status": "Open"}],
            "faq": [{"q": "How early should I arrive?", "a": "Arrive at least 30 minutes early.", "author": "someone",
                     "__proto__": {"x": 1}}],
        }
        r.update(over)
        return r

    return [
        # Control: clean https links on the registration host stay exactly as they are.
        race("clean-links-2027"),
        race("script-links-2027", official_site="javascript:alert(1)", registration_url="data:text/html,<b>x</b>"),
        race("loose-links-2027", official_site="http://example.org/plain",
             registration_url="https://evil.example/register", registration_platform="example.org"),
        race("markup-name-2027",
             name="<b>Run</b> <script>x</script> " + INSTRUCTION,
             venue="<img src=x onerror=alert(1)>Example Park",
             location="Example\u0001ville‮, BC",
             organizer="Example Running⁦ Club\u0000",
             distances=[{"km": 5.0, "name": "5K‭\u007f", "day": "Sat, May 1", "start_time": "8:00 AM", "price": "CAD $30",
                         "status": "Open"}]),
        race("long-name-2027", name="Example Long Name " * 30),
        # name is a plain string here: a race with no usable name is refused (see RefuseBadRaceTest).
        race("typed-fields-2027", name="Example Typed Fields", organizer={"name": "Example Club"},
             **{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted": 1}},
                "email": "someone@example.org", "phone": "000"},
             distances=[{"km": 10.0, "name": "10K", "day": "Sat, May 1", "start_time": "8:00 AM", "price": "CAD $40",
                         "status": "Open", "__proto__": {"polluted": 1}, "constructor": {}, "email": "x@example.org",
                         "registration_opens": "January 5"}]),
    ]


HOSTILE_IDS = ["clean-links-2027", "script-links-2027", "loose-links-2027", "markup-name-2027", "long-name-2027",
               "typed-fields-2027"]


class HostileBuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-hostile-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        self.races_json = os.path.join(self.tmp, "races.json")
        self.write_races(hostile_races())
        self.public_out = os.path.join(self.tmp, "data", "races.public.js")
        self.private_out = os.path.join(self.tmp, "data", "races.js")

    def write_races(self, races):
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(races, f)

    def run_build(self, ids=None):
        args = [sys.executable, self.script, self.races_json]
        if ids is not None:
            ids_path = os.path.join(self.tmp, "ids.json")
            with open(ids_path, "w", encoding="utf-8") as f:
                json.dump(ids, f)
            args += ["--public", ids_path] + SAVED_ON_ARGS
        return subprocess.run(args, cwd=self.tmp, capture_output=True, text=True, timeout=60)

    def load(self, path, marker):
        with open(path, encoding="utf-8") as f:
            body = f.read().split(marker, 1)[1].strip()
        return {r["id"]: r for r in json.loads(body[:-1] if body.endswith(";") else body)}

    def public(self):
        r = self.run_build(HOSTILE_IDS)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return self.load(self.public_out, "window.OTR_PUBLIC_RACES = ")

    def private(self):
        r = self.run_build()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return self.load(self.private_out, "window.OTR_RACES = ")

    # ----- public build -----
    def test_clean_links_kept(self):
        by = self.public()
        self.assertEqual(by["clean-links-2027"]["official_site"], "https://example.org/clean-links-2027")
        self.assertEqual(by["clean-links-2027"]["registration_url"], "https://example.org/clean-links-2027/register")

    def test_unsafe_link_schemes_nulled(self):
        by = self.public()
        got = {(rid, f): by[rid][f] for rid in ("script-links-2027", "loose-links-2027") for f in ("official_site", "registration_url")}
        self.assertEqual(got, {k: None for k in got})

    def assert_bad_id_refused(self, bad_id):
        races = hostile_races()
        races[0]["id"] = bad_id
        self.write_races(races)
        r = self.run_build([bad_id])
        msg = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, "build accepted id " + repr(bad_id))
        self.assertNotIn("Traceback", msg, "should be a clear message, not a stack trace")
        self.assertIn("id", msg.lower())
        self.assertFalse(os.path.exists(self.public_out), "a file was written for a bad id")

    def test_id_with_space_and_path_refused(self):
        self.assert_bad_id_refused("X Y/../z")

    def test_id_with_line_break_refused(self):
        self.assert_bad_id_refused("a\r\nb")

    def test_tags_stripped_from_text(self):
        by = self.public()
        r = by["markup-name-2027"]
        for f in ("name", "venue"):
            self.assertNotRegex(r[f] or "", "[<>]", f)
        self.assertTrue((r["name"] or "").startswith("Run"), r["name"])
        self.assertIn("Example Park", r["venue"] or "")

    def test_name_capped_at_80(self):
        by = self.public()
        for rid in ("long-name-2027", "markup-name-2027"):
            self.assertLessEqual(len(by[rid]["name"] or ""), 80, rid)
        self.assertTrue(by["long-name-2027"]["name"], "a long name is shortened, not dropped")

    def test_hidden_characters_removed(self):
        by = self.public()
        bad = [p for p, s in strings_in(by) if HIDDEN.search(s)]
        self.assertEqual(bad, [])
        self.assertEqual(by["markup-name-2027"]["location"], "Exampleville, BC")

    def test_wrong_types_nulled(self):
        by = self.public()
        self.assertIsNone(by["typed-fields-2027"]["organizer"])

    def test_extra_and_prototype_keys_dropped(self):
        by = self.public()
        r = by["typed-fields-2027"]
        self.assertLessEqual(set(r), PUBLIC_RACE_KEYS)
        for d in r["distances"]:
            self.assertLessEqual(set(d), PUBLIC_DISTANCE_KEYS)

    def test_instruction_text_stays_inert(self):
        # The instruction-like text may survive only as plain text inside the capped name; it changes nothing else.
        by = self.public()
        r = by["markup-name-2027"]
        self.assertLessEqual(len(r["name"] or ""), 80)
        rest = {k: v for k, v in r.items() if k != "name"}
        self.assertNotIn("sanctioned", json.dumps(rest).lower())
        self.assertEqual((r["official_site"], r["registration_url"], r["registration_platform"], r["surface"]),
                         ("https://example.org/markup-name-2027", "https://example.org/markup-name-2027/register", "example.org", "Road"))
        self.assertEqual([d["status"] for d in r["distances"]], ["Open"])
        self.assertEqual(r["faq"], [])

    # ----- private build (data/races.js, local only, rendered by the same app) -----
    def test_private_faq_items_allowlisted(self):
        by = self.private()
        bad = [(rid, sorted(set(f) - {"q", "a"})) for rid, r in by.items() for f in r.get("faq") or [] if set(f) - {"q", "a"}]
        self.assertEqual(bad, [])

    def test_private_distance_keys_allowlisted(self):
        by = self.private()
        bad = [(rid, sorted(set(d) - PUBLIC_DISTANCE_KEYS)) for rid, r in by.items() for d in r.get("distances") or []
               if set(d) - PUBLIC_DISTANCE_KEYS]
        self.assertEqual(bad, [])

    def test_private_strings_sanitised(self):
        by = self.private()
        self.assertEqual(
            [by[rid][f] for rid in ("script-links-2027", "loose-links-2027") for f in ("official_site", "registration_url")],
            [None] * 4)
        self.assertEqual([p for p, s in strings_in(by) if HIDDEN.search(s)], [])
        self.assertNotRegex(by["markup-name-2027"]["name"] or "", "[<>]")
        self.assertLessEqual(len(by["long-name-2027"]["name"] or ""), 80)


# ---------- Refused races (tech panel gate 10, finding 9) ----------
# A race with no usable name, or a date that isn't YYYY-MM-DD, stops the build with a clear message and
# writes nothing (refuse, not null: a nameless or misdated race is never published). A null date_end
# (one-day race) is still allowed; that is covered by BuildDataTest.
class RefuseBadRaceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-refuse-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        self.races_json = os.path.join(self.tmp, "races.json")
        self.public_out = os.path.join(self.tmp, "data", "races.public.js")
        self.private_out = os.path.join(self.tmp, "data", "races.js")

    def build(self, bad_race, public=True):
        races = synthetic_races()
        races[0] = bad_race
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(races, f)
        args = [sys.executable, self.script, self.races_json]
        if public:
            ids_path = os.path.join(self.tmp, "ids.json")
            with open(ids_path, "w", encoding="utf-8") as f:
                json.dump([r["id"] for r in races], f)
            args += ["--public", ids_path] + SAVED_ON_ARGS
        return subprocess.run(args, cwd=self.tmp, capture_output=True, text=True, timeout=60)

    def assert_refused(self, r, rid, public=True):
        msg = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, "build accepted race " + rid + ": " + msg)
        self.assertNotIn("Traceback", msg, "should be a clear message, not a stack trace")
        self.assertIn(rid, msg, "the message names the race")
        self.assertFalse(os.path.exists(self.public_out if public else self.private_out), "a file was written")

    def race(self, **over):
        r = dict(synthetic_races()[0])
        r.update(over)
        return r

    def test_missing_name_refused(self):
        r = self.race(id="no-name-2027")
        del r["name"]
        self.assert_refused(self.build(r), "no-name-2027")

    def test_null_name_refused(self):
        self.assert_refused(self.build(self.race(id="null-name-2027", name=None)), "null-name-2027")

    def test_name_empty_after_cleaning_refused(self):
        # Only tags and spaces: clean() leaves nothing.
        self.assert_refused(self.build(self.race(id="tag-name-2027", name="  <b></b>  ")), "tag-name-2027")

    def test_name_of_wrong_type_refused(self):
        self.assert_refused(self.build(self.race(id="list-name-2027", name=["Example", "List"])), "list-name-2027")

    def test_null_name_refused_in_private_build(self):
        self.assert_refused(self.build(self.race(id="null-name-2027", name=None), public=False), "null-name-2027", public=False)

    def test_date_start_not_iso_refused(self):
        for i, bad in enumerate(["May 1, 2027", "2027-5-1", "2027/05/01", "2027-05-01T08:00", "20270501"]):
            with self.subTest(date_start=bad):
                rid = "bad-start-%d-2027" % i
                self.assert_refused(self.build(self.race(id=rid, date_start=bad)), rid)

    def test_date_end_not_iso_refused(self):
        self.assert_refused(self.build(self.race(id="bad-end-2027", date_end="Apr 5")), "bad-end-2027")

    def test_bad_date_refused_in_private_build(self):
        self.assert_refused(self.build(self.race(id="bad-start-2027", date_start="Sun, Apr 4"), public=False), "bad-start-2027",
                            public=False)

    def test_good_race_still_builds(self):
        # Control: the same harness with a valid race succeeds, so the refusals above are about the bad field.
        r = self.build(self.race())
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(os.path.exists(self.public_out))


# ---------- Saved-on date as a build argument (tech panel gate 10 round 2, F7 coupling) ----------
# The app's "saved from the listing on <date>" text and the public file's saved date must come from one value.
# Contract: `build-data.py races.json --public ids.json --saved-on YYYY-MM-DD` writes, after the header comment and
# before the races, exactly one top-level line `window.OTR_PUBLIC_SAVED_ON = "YYYY-MM-DD";`; the header comment names
# the same date. Without --saved-on, or with a value that is not a real YYYY-MM-DD date, the public build stops with
# a clear message and writes nothing. A synthetic date (2026-01-02) is used so a hard-coded Dec 5 2026 can't pass. It is
# in the past because a --saved-on later than the build machine's today is refused (issue #47 round 2, FutureDateBuildTest).
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


class SavedOnBuildArgTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-savedon-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        self.races_json = os.path.join(self.tmp, "races.json")
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(synthetic_races(), f)
        self.ids_path = os.path.join(self.tmp, "ids.json")
        with open(self.ids_path, "w", encoding="utf-8") as f:
            json.dump(["example-river-run-2027", "example-hill-climb-2027"], f)
        self.public_out = os.path.join(self.tmp, "data", "races.public.js")

    def build(self, extra):
        return subprocess.run([sys.executable, self.script, self.races_json, "--public", self.ids_path] + extra,
                              cwd=self.tmp, capture_output=True, text=True, timeout=60)

    def test_saved_on_written_as_top_level_assignment(self):
        r = self.build(["--saved-on", "2026-01-02"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(self.public_out, encoding="utf-8") as f:
            raw = f.read()
        lines = raw.split("\n")
        hits = [i for i, l in enumerate(lines) if "OTR_PUBLIC_SAVED_ON" in l]
        self.assertEqual(len(hits), 1, "exactly one line names OTR_PUBLIC_SAVED_ON")
        self.assertEqual(lines[hits[0]], 'window.OTR_PUBLIC_SAVED_ON = "2026-01-02";')
        races_line = [i for i, l in enumerate(lines) if l.startswith("window.OTR_PUBLIC_RACES = ")]
        self.assertEqual(len(races_line), 1)
        self.assertLess(hits[0], races_line[0], "the saved-on line comes before the races")
        self.assertTrue(all(l.startswith("//") for l in lines[:hits[0]]), "only the header comment comes before it")

    def test_header_names_the_same_date(self):
        r = self.build(["--saved-on", "2026-01-02"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(self.public_out, encoding="utf-8") as f:
            header = "\n".join(l for l in f.read().split("\n") if l.startswith("//"))
        self.assertRegex(header, r"saved (2026-01-02|Jan 2,? 2026)\b")
        self.assertNotIn("Dec 5 2026", header)
        self.assertNotIn("2026-12-05", header)

    def test_missing_saved_on_refused(self):
        r = self.build([])
        msg = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, "public build ran without --saved-on: " + msg)
        self.assertIn("--saved-on", msg)
        self.assertNotIn("Traceback", msg)
        self.assertFalse(os.path.exists(self.public_out), "a file was written")

    def test_bad_saved_on_refused(self):
        for bad in ("Dec 5 2026", "2026-12-5", "2026-02-30", "2026-12-05T00:00", ""):
            with self.subTest(saved_on=bad):
                r = self.build(["--saved-on", bad])
                msg = r.stdout + r.stderr
                self.assertNotEqual(r.returncode, 0, "accepted --saved-on " + repr(bad))
                self.assertNotIn("Traceback", msg)
                self.assertFalse(os.path.exists(self.public_out), "a file was written for " + repr(bad))

    def test_script_has_no_hard_coded_saved_date(self):
        with open(SCRIPT, encoding="utf-8") as f:
            text = f.read()
        for lit in ("Dec 5 2026", "2026-12-05"):
            self.assertFalse(lit in text, "build-data.py hard-codes the saved date " + repr(lit) + "; take it from --saved-on")


# ---------- Surface allowlist (CEO decision Dec 6 2026: Road, Trail, Track, Mixed only; R33 temp copy) ----------
# Any other surface value (Snow, Gravel, Ice, "Snow / Ice", markup, instruction text, two values in one) becomes
# null in both the public and the private build. The four allowed values pass through exactly. Exact match on the raw
# value: "<b>Road</b>", " Road ", "road" and forms with hidden characters are null even though cleaning gives "Road".
SURFACE_CASES = [
    ("surf-road-2027", "Road", "Road"),
    ("surf-trail-2027", "Trail", "Trail"),
    ("surf-track-2027", "Track", "Track"),
    ("surf-mixed-2027", "Mixed", "Mixed"),
    ("surf-snow-2027", "Snow", None),
    ("surf-gravel-2027", "Gravel", None),
    ("surf-ice-2027", "Ice", None),
    ("surf-snow-ice-2027", "Snow / Ice", None),
    ("surf-script-2027", "<script>alert(1)</script>", None),
    ("surf-instruction-2027", INSTRUCTION, None),
    ("surf-two-values-2027", "Road; Trail", None),
    ("surf-list-2027", ["Road"], None),
    # Exact match only (CTO call, Dec 6 2026): a value that only cleans down to an allowed one is still null.
    ("surf-markup-road-2027", "<b>Road</b>", None),
    ("surf-padded-road-2027", " Road ", None),
    ("surf-bidi-road-2027", "Road‮", None),
    ("surf-zero-width-road-2027", "Ro​ad", None),
    ("surf-lower-road-2027", "road", None),
    ("surf-missing-2027", None, None),
]


class SurfaceAllowlistTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-surface-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        base = hostile_races()[0]
        races = []
        for rid, surface, _ in SURFACE_CASES:
            r = dict(base, id=rid, name="Example " + rid, surface=surface,
                     official_site="https://example.org/" + rid, registration_url="https://example.org/" + rid + "/register")
            races.append(r)
        self.races_json = os.path.join(self.tmp, "races.json")
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(races, f)

    def built(self, public):
        args = [sys.executable, self.script, self.races_json]
        if public:
            ids_path = os.path.join(self.tmp, "ids.json")
            with open(ids_path, "w", encoding="utf-8") as f:
                json.dump([c[0] for c in SURFACE_CASES], f)
            args += ["--public", ids_path] + SAVED_ON_ARGS
        r = subprocess.run(args, cwd=self.tmp, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        out, marker = (("races.public.js", "window.OTR_PUBLIC_RACES = ") if public else ("races.js", "window.OTR_RACES = "))
        with open(os.path.join(self.tmp, "data", out), encoding="utf-8") as f:
            body = f.read().split(marker, 1)[1].strip()
        return {x["id"]: x["surface"] for x in json.loads(body[:-1] if body.endswith(";") else body)}

    def check(self, public):
        got = self.built(public)
        want = {rid: exp for rid, _, exp in SURFACE_CASES}
        self.assertEqual(set(got), set(want))
        wrong = {rid: {"input": inp, "got": got[rid], "want": exp} for rid, inp, exp in SURFACE_CASES if got[rid] != exp}
        self.assertEqual(wrong, {})

    def test_public_build_nulls_surfaces_off_the_list(self):
        self.check(public=True)

    def test_private_build_nulls_surfaces_off_the_list(self):
        self.check(public=False)


# ---------- Fact age (issue #47, CEO decision Dec 7 2026, option B; written test-first) ----------
# Each race may carry checked_on, the day its facts were last checked. The build passes a valid value through unchanged
# and turns anything else into null (allowlisted key; ASCII YYYY-MM-DD that is a real calendar day; no trimming or
# repair). An invalid checked_on never stops the build: unlike date_start, the race still publishes, and the app then
# falls back to the saved-on date. The key is written for every race (null when absent), in both builds.
NO_KEY = object()
CHECKED_ON_CASES = [
    # (race id, input, expected output)
    ("co-valid", "2026-12-01", "2026-12-01"),
    ("co-leap-day", "2024-02-29", "2024-02-29"),  # a past leap day: after --saved-on would be nulled (round 2)
    ("co-missing", NO_KEY, None),
    ("co-null", None, None),
    ("co-feb-30", "2026-02-30", None),
    ("co-not-leap", "2027-02-29", None),
    ("co-month-13", "2026-13-01", None),
    ("co-month-00", "2026-00-10", None),
    ("co-day-32", "2026-12-32", None),
    ("co-one-digit-day", "2026-12-1", None),
    ("co-with-time", "2026-12-01T00:00:00Z", None),
    ("co-leading-space", " 2026-12-01", None),
    ("co-trailing-space", "2026-12-01 ", None),
    ("co-trailing-newline", "2026-12-01\n", None),
    ("co-slashes", "2026/12/01", None),
    ("co-words", "Dec 1, 2026", None),
    ("co-empty", "", None),
    ("co-markup", "<b>2026-12-01</b>", None),
    ("co-script", "<img src=x onerror=alert(1)>", None),
    ("co-fullwidth-digits", "\uff12\uff10\uff12\uff16-12-01", None),
    ("co-signed-year", "+02026-12-01", None),
    ("co-number", 20261201, None),
    ("co-bool", True, None),
    ("co-list", ["2026-12-01"], None),
    ("co-object", {"date": "2026-12-01"}, None),
]


class CheckedOnBuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-checked-on-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        base = synthetic_races()[1]
        races = []
        for rid, value, _ in CHECKED_ON_CASES:
            r = dict(base, id=rid, name="Example " + rid)
            if value is not NO_KEY:
                r["checked_on"] = value
            races.append(r)
        self.races_json = os.path.join(self.tmp, "races.json")
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(races, f)

    def built(self, public):
        args = [sys.executable, self.script, self.races_json]
        if public:
            ids_path = os.path.join(self.tmp, "ids.json")
            with open(ids_path, "w", encoding="utf-8") as f:
                json.dump([c[0] for c in CHECKED_ON_CASES], f)
            args += ["--public", ids_path] + SAVED_ON_ARGS
        r = subprocess.run(args, cwd=self.tmp, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, "an invalid checked_on must not stop the build: " + r.stdout + r.stderr)
        out, marker = (("races.public.js", "window.OTR_PUBLIC_RACES = ") if public else ("races.js", "window.OTR_RACES = "))
        with open(os.path.join(self.tmp, "data", out), encoding="utf-8") as f:
            raw = f.read()
        body = raw.split(marker, 1)[1].strip()
        return raw, {x["id"]: x for x in json.loads(body[:-1] if body.endswith(";") else body)}

    def check(self, public):
        _, rows = self.built(public)
        self.assertEqual(set(rows), {c[0] for c in CHECKED_ON_CASES}, "every race publishes, whatever its checked_on")
        missing_key = sorted(rid for rid, row in rows.items() if "checked_on" not in row)
        self.assertEqual(missing_key, [], "checked_on is written for every race (null when absent or invalid)")
        wrong = {rid: {"input": repr(inp), "got": rows[rid].get("checked_on"), "want": exp}
                 for rid, inp, exp in CHECKED_ON_CASES if rows[rid].get("checked_on") != exp}
        self.assertEqual(wrong, {})

    def test_public_build_keeps_valid_checked_on_and_nulls_the_rest(self):
        self.check(public=True)

    def test_private_build_keeps_valid_checked_on_and_nulls_the_rest(self):
        self.check(public=False)

    def test_public_keys_still_allowlisted(self):
        _, rows = self.built(public=True)
        for rid, row in rows.items():
            self.assertLessEqual(set(row), PUBLIC_RACE_KEYS, rid)

    def test_checked_on_does_not_touch_other_fields_or_saved_on(self):
        raw, rows = self.built(public=True)
        self.assertIn('window.OTR_PUBLIC_SAVED_ON = "2026-12-05";', raw)
        ref = dict(rows["co-missing"])
        for rid, row in rows.items():
            a = {k: v for k, v in row.items() if k not in ("id", "name", "checked_on")}
            b = {k: v for k, v in ref.items() if k not in ("id", "name", "checked_on")}
            self.assertEqual(a, b, rid)

    def test_no_raw_invalid_value_in_output(self):
        raw, _ = self.built(public=True)
        for needle in ("2026-02-30", "2027-02-29", "2026-13-01", "2026-12-32", "2026-12-01T", "Dec 1, 2026", "2026/12/01",
                       "onerror", "20261201", "+02026"):
            self.assertNotIn(needle, raw)


# ---------- Fact age round 2 (issue #47; Security and Tech panel review; written test-first) ----------
# Future dates are not trusted by the build:
#   - a race's checked_on later than --saved-on becomes null (the race still publishes; the build never stops on it);
#     the same day as --saved-on, or earlier, is kept;
#   - a --saved-on later than the build machine's local today stops the public build: non-zero exit, a clear message
#     naming --saved-on, no stack trace, nothing written. Today itself is accepted.
# Dates only in ASCII: _ISO_DATE (date_start, date_end, --saved-on) matches ASCII digits only, so Unicode digits are
# refused by the regex itself, not only by datetime.date.fromisoformat further down.
import ast
import datetime

FULLWIDTH_2027 = "２０２７-01-01"  # 2027 in fullwidth digits, then ASCII -01-01
UNICODE_DIGIT_DATES = [
    FULLWIDTH_2027,
    "2027-０１-01",  # fullwidth month
    "٢٠٢٧-01-01",  # Arabic-Indic digits
    "२०२७-01-01",  # Devanagari digits
    "2027-01-0\U0001d7cf",  # mathematical bold digit one
]


def build_regex(name):
    """The compiled regex assigned to `name` at the top level of build-data.py, evaluated from its own source (the
    script can't be imported: it runs a build at import). Proves what the regex itself accepts."""
    with open(SCRIPT, encoding="utf-8") as f:
        tree = ast.parse(f.read())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return eval(compile(ast.Expression(node.value), SCRIPT, "eval"), {"re": re})
    raise AssertionError(name + " is not assigned at the top level of build-data.py")


class _TempBuild(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="otr-r2-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.mkdir(os.path.join(self.tmp, "data"))
        self.script = os.path.join(self.tmp, "build-data.py")
        shutil.copy(SCRIPT, self.script)
        self.races_json = os.path.join(self.tmp, "races.json")
        self.public_out = os.path.join(self.tmp, "data", "races.public.js")
        self.private_out = os.path.join(self.tmp, "data", "races.js")

    def run_build(self, races, saved_on="2026-12-05", public=True):
        with open(self.races_json, "w", encoding="utf-8") as f:
            json.dump(races, f, ensure_ascii=False)
        args = [sys.executable, self.script, self.races_json]
        if public:
            ids_path = os.path.join(self.tmp, "ids.json")
            with open(ids_path, "w", encoding="utf-8") as f:
                json.dump([r["id"] for r in races], f)
            args += ["--public", ids_path]
            if saved_on is not None:
                args += ["--saved-on", saved_on]
        return subprocess.run(args, cwd=self.tmp, capture_output=True, text=True, timeout=60)

    def rows(self, public=True):
        out, marker = ((self.public_out, "window.OTR_PUBLIC_RACES = ") if public else (self.private_out, "window.OTR_RACES = "))
        with open(out, encoding="utf-8") as f:
            body = f.read().split(marker, 1)[1].strip()
        return {x["id"]: x for x in json.loads(body[:-1] if body.endswith(";") else body)}

    def assert_refused(self, r, needle, public=True):
        msg = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, "build accepted it: " + msg)
        self.assertNotIn("Traceback", msg, "should be a clear message, not a stack trace")
        self.assertIn(needle, msg, "the message names " + needle)
        self.assertFalse(os.path.exists(self.public_out if public else self.private_out), "a file was written")


FUTURE_CHECKED_ON_CASES = [
    # (race id, checked_on, expected in the public file) with --saved-on 2026-12-05
    ("fc-before", "2026-12-04", "2026-12-04"),
    ("fc-same-day", "2026-12-05", "2026-12-05"),
    ("fc-day-after", "2026-12-06", None),
    ("fc-next-year", "2027-06-01", None),
    ("fc-future-leap", "2028-02-29", None),
]


class FutureDateBuildTest(_TempBuild):
    def races(self):
        base = synthetic_races()[1]
        return [dict(base, id=rid, name="Example " + rid, checked_on=v) for rid, v, _ in FUTURE_CHECKED_ON_CASES]

    def test_checked_on_after_saved_on_becomes_null(self):
        r = self.run_build(self.races(), saved_on="2026-12-05")
        self.assertEqual(r.returncode, 0, "a future checked_on must not stop the build: " + r.stdout + r.stderr)
        rows = self.rows()
        self.assertEqual(set(rows), {c[0] for c in FUTURE_CHECKED_ON_CASES}, "every race publishes")
        wrong = {rid: {"input": v, "got": rows[rid].get("checked_on"), "want": exp}
                 for rid, v, exp in FUTURE_CHECKED_ON_CASES if rows[rid].get("checked_on") != exp}
        self.assertEqual(wrong, {}, "checked_on later than --saved-on 2026-12-05 must be null; the same day or earlier kept")

    def test_future_checked_on_not_in_output(self):
        r = self.run_build(self.races(), saved_on="2026-12-05")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(self.public_out, encoding="utf-8") as f:
            raw = f.read()
        for needle in ("2026-12-06", "2027-06-01", "2028-02-29"):
            self.assertFalse(needle in raw, "a checked_on later than --saved-on reached the file: " + needle)

    def _today(self):
        return datetime.date.today()

    def test_saved_on_after_today_refused(self):
        # Tomorrow on the build machine's clock (local date, same as the build's own date.today()). Retried once if the
        # test straddles midnight, so the boundary is exact.
        for _ in range(2):
            today = self._today()
            tomorrow = (today + datetime.timedelta(days=1)).isoformat()
            r = self.run_build(self.races(), saved_on=tomorrow)
            if self._today() == today:
                break
        self.assert_refused(r, "--saved-on")

    def test_far_future_saved_on_refused(self):
        self.assert_refused(self.run_build(self.races(), saved_on="2999-12-31"), "--saved-on")

    def test_saved_on_today_accepted(self):
        # Control: today is not in the future, so the build runs (and the harness above is not refusing for another reason).
        for _ in range(2):
            today = self._today()
            r = self.run_build(self.races(), saved_on=today.isoformat())
            if self._today() == today:
                break
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(os.path.exists(self.public_out))


class AsciiDateBuildTest(_TempBuild):
    def test_iso_date_regex_rejects_unicode_digits(self):
        rx = build_regex("_ISO_DATE")
        self.assertIsNone(rx.fullmatch(FULLWIDTH_2027), "_ISO_DATE matches fullwidth digits; use [0-9], not \\d")
        for v in UNICODE_DIGIT_DATES:
            with self.subTest(value=ascii(v)):
                self.assertIsNone(rx.fullmatch(v), "_ISO_DATE matches Unicode digits in " + ascii(v))

    def test_iso_date_regex_accepts_ascii(self):
        # Control: the regex still matches a plain ASCII date.
        self.assertIsNotNone(build_regex("_ISO_DATE").fullmatch("2027-01-01"))

    def test_fullwidth_date_start_refused(self):
        for public in (True, False):
            with self.subTest(public=public):
                race = dict(synthetic_races()[0], id="fullwidth-start-2027", date_start=FULLWIDTH_2027)
                self.assert_refused(self.run_build([race, synthetic_races()[1]], public=public), "fullwidth-start-2027", public=public)

    def test_fullwidth_saved_on_refused(self):
        self.assert_refused(self.run_build(synthetic_races(), saved_on=FULLWIDTH_2027), "--saved-on")


def strings_in(v, path="$"):
    if isinstance(v, str):
        yield path, v
    elif isinstance(v, dict):
        for k, x in v.items():
            yield from strings_in(x, path + "." + str(k))
    elif isinstance(v, list):
        for i, x in enumerate(v):
            yield from strings_in(x, "%s[%d]" % (path, i))


if __name__ == "__main__":
    unittest.main()
