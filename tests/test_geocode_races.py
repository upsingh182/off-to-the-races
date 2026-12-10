"""PR2 fixes: start-area coordinates for the weather rows, from OpenStreetMap Nominatim (no network in these tests).

Expected values are worked out by hand: a result counts only when it falls inside the BC bounding box
(south 48.2, west -139.1, north 60.0, east -114.0); the query is the sheet's Start Location plus City; one request per
second; the User-Agent carries no personal data.
"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import geocode_races as gr  # noqa: E402


VICTORIA = (48.43,
 -123.37)
VANCOUVER = (49.28,
 -123.12)
SEATTLE = (47.6,
 -122.3)
SOOKE = (48.3743,
 -123.7336)
EDMONTON = (53.55,
 -113.49)


def hit(lat, lon, name="Somewhere, BC, Canada"):
    return [{"lat": str(lat), "lon": str(lon), "display_name": name}]


class Fake:
    """A stand-in for the HTTP call: answers from a dict of query text, records every call."""

    def __init__(self, answers):
        self.answers, self.calls = answers, []

    def __call__(self, url, user_agent):
        self.calls.append((url, user_agent))
        for q, res in self.answers.items():
            if "q=" + gr.quote_plus(q) in url:
                return res
        return []


class TestQuery(unittest.TestCase):
    def test_location_and_city(self):
        self.assertEqual(gr.query_for({"location": "Saanich Fairground", "City": "Central Saanich"}),
                         "Saanich Fairground, Central Saanich")

    def test_same_location_and_city_is_not_repeated(self):
        self.assertEqual(gr.query_for({"location": "Sooke", "City": "Sooke"}), "Sooke")

    def test_url_is_bounded_to_bc_and_canada(self):
        u = gr.url_for("Sooke")
        self.assertTrue(u.startswith("https://nominatim.openstreetmap.org/search?"))
        for part in ("format=jsonv2", "limit=1", "countrycodes=ca", "bounded=1", "viewbox=-139.1,60.0,-114.0,48.2", "q=Sooke"):
            self.assertIn(part, u)


class TestCleanName(unittest.TestCase):
    def test_postal_code_and_full_province_name_are_dropped(self):
        raw = "Cobble Hill, Cowichan Valley Regional District, British" + " Columbia, V0R" + " 1L5, Canada"
        self.assertEqual(gr.clean_name(raw), "Cobble Hill, Cowichan Valley Regional District, BC, Canada")


class TestBox(unittest.TestCase):
    def test_inside(self):
        self.assertTrue(gr.in_bc(*VICTORIA))
        self.assertTrue(gr.in_bc(*VANCOUVER))

    def test_outside(self):
        self.assertFalse(gr.in_bc(*SEATTLE))
        self.assertFalse(gr.in_bc(*EDMONTON))
        self.assertFalse(gr.in_bc(0, 0))


class TestGeocode(unittest.TestCase):
    def test_takes_first_hit_inside_bc_and_keeps_osm_name(self):
        f = Fake({"Sooke": hit(SOOKE[0], SOOKE[1], "Sooke, Capital Regional District, BC, Canada")})
        r = gr.geocode("Sooke", f, sleep=lambda s: None)
        self.assertEqual(r, {"lat": SOOKE[0], "lng": SOOKE[1], "osm": "Sooke, Capital Regional District, BC, Canada"})

    def test_empty_answer_is_none(self):
        self.assertIsNone(gr.geocode("Nowhere", Fake({}), sleep=lambda s: None))

    def test_answer_outside_bc_is_refused(self):
        f = Fake({"Sooke": hit(47.6, -122.3)})
        self.assertIsNone(gr.geocode("Sooke", f, sleep=lambda s: None))

    def test_inside_the_box_but_named_in_another_province_is_refused(self):
        f = Fake({"Banff": hit(51.18, -115.57, "Banff, Alberta, Canada")})
        self.assertIsNone(gr.geocode("Banff", f, sleep=lambda s: None))

    def test_full_province_name_is_written_as_bc(self):
        name = "Sooke, Capital Regional District, British" + " Columbia, Canada"
        f = Fake({"Sooke": hit(SOOKE[0], SOOKE[1], name)})
        self.assertEqual(gr.geocode("Sooke", f, sleep=lambda s: None)["osm"], "Sooke, Capital Regional District, BC, Canada")

    def test_bad_numbers_are_refused(self):
        f = Fake({"Sooke": [{"lat": "x", "lon": "y", "display_name": "a"}]})
        self.assertIsNone(gr.geocode("Sooke", f, sleep=lambda s: None))

    def test_waits_a_second_between_requests(self):
        waits = []
        f = Fake({"A": hit(49, -123), "B": hit(49, -124)})
        gr.geocode_all([("a", "A", "A"), ("b", "B", "B")], f, sleep=waits.append)
        self.assertEqual(len(f.calls), 2)
        self.assertEqual(waits, [1.0])

    def test_user_agent_is_generic(self):
        f = Fake({"A": hit(49, -123)})
        gr.geocode_all([("a", "A", "A")], f, sleep=lambda s: None)
        ua = f.calls[0][1]
        self.assertEqual(ua, gr.USER_AGENT)
        self.assertNotIn("@", ua)
        self.assertRegex(ua, r"^off-to-the-races-build/[0-9.]+")

    def test_falls_back_to_the_part_before_a_slash_then_the_city(self):
        f = Fake({"Hatley Castle": hit(48.43, -123.47, "Hatley Castle, Colwood, BC")})
        out = gr.geocode_all([("h", "Hatley Castle / Royal Roads, Victoria", "Victoria")], f, sleep=lambda s: None)
        self.assertEqual(out["h"]["precision"], "place")
        self.assertEqual(out["h"]["osm"], "Hatley Castle, Colwood, BC")
        f = Fake({"Victoria": hit(48.43, -123.36, "Victoria, BC")})
        out = gr.geocode_all([("h", "Odd Place, Victoria", "Victoria")], f, sleep=lambda s: None)
        self.assertEqual(out["h"]["precision"], "city")

    def test_unresolved_race_is_reported_not_guessed(self):
        out = gr.geocode_all([("x", "Nowhere, Nowhere", "Nowhere")], Fake({}), sleep=lambda s: None)
        self.assertIsNone(out["x"])


class TestRowsAndFile(unittest.TestCase):
    def test_one_entry_per_race_from_the_sheet(self):
        rows = [
            {"Race Name": "A Race", "Race Date": "2027-01-10", "City": "Sooke", "location": "Sooke", "Verification": "Verified"},
            {"Race Name": "A Race", "Race Date": "2027-01-10", "City": "Sooke", "location": "Sooke", "Verification": "Verified"},
            {"Race Name": "B Race", "Race Date": "2027-02-10", "City": "Nanaimo", "location": "Park", "Verification": "Draft"},
        ]
        jobs = gr.jobs_from_rows(rows)
        self.assertEqual(jobs, [("a-race-2027", "Sooke", "Sooke")])

    def test_written_file_is_stable_and_readable(self):
        data = {"b-2027": {"lat": 49.0, "lng": -123.0, "osm": "B", "precision": "place"},
                "a-2027": {"lat": 48.5, "lng": -123.5, "osm": "A", "precision": "city"}}
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "c.json")
            gr.write_coords(p, data)
            self.assertEqual(gr.read_coords(p), data)
            with open(p) as fh:
                text = fh.read()
            self.assertLess(text.index("a-2027"), text.index("b-2027"))

    def test_committed_file_covers_every_race_and_stays_in_bc(self):
        coords = gr.read_coords(os.path.join(ROOT, "scripts", "race_coords.json"))
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        import build_races as br
        races = br.build(br.load_rows(os.path.join(ROOT, "prototype", "data", "sheet.2026-12-08.js")))
        self.assertEqual(sorted(coords), sorted(r["id"] for r in races))
        for rid, c in coords.items():
            with self.subTest(race=rid):
                self.assertTrue(gr.in_bc(c["lat"], c["lng"]), c)
                self.assertIn(c["precision"], ("place", "city"))
                self.assertTrue(c["osm"])


if __name__ == "__main__":
    unittest.main()


class TestGeocodeAliases(unittest.TestCase):
    def test_aliases_tried_first_and_recorded_as_place(self):
        asked = []

        def fetch(url, ua):
            asked.append(url)
            if "Saanich+Fairgrounds" in url:
                return [{"lat": "48.58239", "lon": "-123.4359", "display_name": "Saanich Fairgrounds, Central Saanich, BC, Canada"}]
            return []
        out = gr.geocode_all([("harriers-pioneer-8k-2027", "Saanich Fairground", "Central Saanich")], fetch, sleep=lambda s: None,
                             aliases={"harriers-pioneer-8k-2027": ["Saanich Fairgrounds, Central Saanich"]})
        self.assertIn("Saanich+Fairgrounds", asked[0])
        self.assertEqual(out["harriers-pioneer-8k-2027"]["precision"], "place")

    def test_alias_file_is_valid(self):
        import json
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts", "race_geocode_aliases.json")
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        for k, v in data.items():
            if k.startswith("_"):
                continue
            self.assertRegex(k, r"^[a-z0-9-]+-2027$")
            self.assertTrue(v and all(isinstance(q, str) and 3 <= len(q) <= 120 for q in v))
