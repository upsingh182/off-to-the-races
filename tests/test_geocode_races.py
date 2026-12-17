"""PR2 fixes: start-area coordinates for the weather rows, from OpenStreetMap Nominatim (no network in these tests).

Expected values are worked out by hand: a result counts only when it falls inside the BC bounding box
(south 48.2, west -139.1, north 60.0, east -114.0); the query is the sheet's Start Location plus City; one request per
second; the User-Agent carries no personal data.
"""
import io
import json
import os
import socket
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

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

    def test_the_one_user_agent_constant_is_sent_and_has_no_at_sign(self):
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


# ---------------------------------------------------------------- LEG-2 F11 (obligations O5 to O9): every request is mocked.
class FakeResp:
    def __init__(self, body=b"[]", status=200):
        self.body, self.status = body, status

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.body

    def getcode(self):
        return self.status


def http_error(code):
    return urllib.error.HTTPError("https://nominatim.openstreetmap.org/search", code, "x", {}, io.BytesIO(b"blocked"))


class TestRequestRules(unittest.TestCase):
    def test_user_agent_names_the_app_and_the_public_repo(self):  # O6
        self.assertIn("off-to-the-races", gr.USER_AGENT)
        self.assertIn("https://github.com/upsingh182/off-to-the-races", gr.USER_AGENT)
        self.assertNotIn("@", gr.USER_AGENT)

    def test_the_user_agent_header_is_what_is_sent(self):  # O6
        with mock.patch.object(gr.urllib.request, "urlopen", return_value=FakeResp()) as m:
            gr.http_json("https://nominatim.openstreetmap.org/search?q=x", gr.USER_AGENT)
        req = m.call_args[0][0]
        self.assertEqual(req.get_header("User-agent"), gr.USER_AGENT)

    def test_one_request_per_second_and_one_thread(self):  # O5
        waits = []
        f = Fake({})
        gr.geocode_all([("a", "A, X", "X"), ("b", "B", "B")], f, sleep=waits.append)
        # race a: 2 tries (place, city); race b: 1 try. 3 requests, a wait of 1 second before each one after the first.
        self.assertEqual(len(f.calls), 3)
        self.assertEqual(waits, [1.0, 1.0])
        with open(os.path.join(ROOT, "scripts", "geocode_races.py"), encoding="utf-8") as fh:
            src = fh.read()
        for word in ("import threading", "concurrent", "multiprocessing", "asyncio"):
            self.assertNotIn(word, src)

    def test_races_already_saved_are_skipped_with_no_request(self):  # O7
        f = Fake({"B": hit(49, -124)})
        known = {"a": {"lat": 49.0, "lng": -123.0, "osm": "A, BC", "precision": "place"}}
        out = gr.geocode_all([("a", "A", "A"), ("b", "B", "B")], f, sleep=lambda s: None, known=known)
        self.assertEqual(out["a"], known["a"])
        self.assertEqual(len(f.calls), 1)
        self.assertIn("q=B", f.calls[0][0])

    def test_everything_known_means_zero_requests(self):  # O7
        f = Fake({})
        known = {"a": {"lat": 49.0, "lng": -123.0, "osm": "A", "precision": "place"}}
        gr.geocode_all([("a", "A", "A")], f, sleep=lambda s: None, known=known)
        self.assertEqual(f.calls, [])

    def test_hard_cap_of_60_requests_per_run(self):  # O8
        self.assertEqual(gr.MAX_REQUESTS, 60)
        f = Fake({})  # every answer is an empty list, so every race tries 3 spellings
        guard = gr.Capped(f)
        jobs = [("r%d" % i, "Place %d, City %d" % (i, i), "City %d" % i) for i in range(40)]
        with self.assertRaises(gr.Stop) as cm:
            gr.geocode_all(jobs, guard, sleep=lambda s: None)
        self.assertEqual(len(f.calls), 60)
        self.assertIn("cap of 60", str(cm.exception))

    def test_exactly_60_requests_are_allowed(self):  # O8
        f = Fake({})
        guard = gr.Capped(f)
        gr.geocode_all([("r%d" % i, "P%d" % i, "P%d" % i) for i in range(60)], guard, sleep=lambda s: None)
        self.assertEqual(len(f.calls), 60)


class TestCleanStop(unittest.TestCase):
    """O9: each of these ends the run with a message, makes exactly one request and never retries."""

    def run_with(self, effect):
        m = mock.Mock(side_effect=effect) if isinstance(effect, BaseException) else mock.Mock(return_value=effect)
        with mock.patch.object(gr.urllib.request, "urlopen", m):
            with self.assertRaises(gr.Stop) as cm:
                gr.http_json("https://nominatim.openstreetmap.org/search?q=x", gr.USER_AGENT)
        self.assertEqual(m.call_count, 1)
        return str(cm.exception)

    def test_429(self):
        self.assertIn("429", self.run_with(http_error(429)))

    def test_403(self):
        self.assertIn("403", self.run_with(http_error(403)))

    def test_other_4xx(self):
        self.assertIn("404", self.run_with(http_error(404)))

    def test_5xx(self):
        for code in (500, 502, 503, 504):
            with self.subTest(code=code):
                self.assertIn(str(code), self.run_with(http_error(code)))

    def test_a_non_200_that_does_not_raise(self):
        for code in (201, 204, 206):
            with self.subTest(code=code):
                self.assertIn(str(code), self.run_with(FakeResp(b"[]", code)))

    def test_timeout(self):
        self.assertIn("no retry", self.run_with(socket.timeout("timed out")))
        self.assertIn("no retry", self.run_with(urllib.error.URLError(socket.timeout("timed out"))))

    def test_not_json(self):
        self.assertIn("not JSON", self.run_with(FakeResp(b"<html>Access blocked</html>")))

    def test_empty_body(self):
        self.assertIn("empty", self.run_with(FakeResp(b"")))
        self.assertIn("empty", self.run_with(FakeResp(b"  \n")))

    def test_json_that_is_not_a_list(self):
        self.assertIn("not a list", self.run_with(FakeResp(b'{"error": "blocked"}')))

    def test_a_good_empty_list_is_not_a_stop(self):
        with mock.patch.object(gr.urllib.request, "urlopen", return_value=FakeResp(b"[]")):
            self.assertEqual(gr.http_json("https://nominatim.openstreetmap.org/search?q=x", gr.USER_AGENT), [])

    def test_main_stops_with_a_message_and_a_non_zero_exit_and_keeps_what_it_has(self):
        rows = [{"Race Name": "A Race", "Race Date": "2027-01-10", "City": "Sooke", "location": "Sooke", "Verification": "Verified"},
                {"Race Name": "B Race", "Race Date": "2027-02-10", "City": "Nanaimo", "location": "Park", "Verification": "Verified"}]
        calls = []

        def fetch(url, ua):
            calls.append(url)
            if len(calls) == 1:
                return hit(SOOKE[0], SOOKE[1], "Sooke, BC, Canada")
            raise gr.Stop("Nominatim answered HTTP 429 (rate limit or block). Stopping: no retry.")
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "coords.json")
            buf = io.StringIO()
            with mock.patch.object(gr.br, "load_rows", return_value=rows), mock.patch("sys.stdout", buf):
                code = gr.main(["geocode_races.py", "sheet.js", out], fetch=fetch, sleep=lambda s: None)
            self.assertEqual(code, 3)
            self.assertIn("STOPPED after 2 request(s)", buf.getvalue())
            self.assertIn("429", buf.getvalue())
            self.assertEqual(len(calls), 2)  # the second request raised; no third one was made
            self.assertEqual(sorted(gr.read_coords(out)), ["a-race-2027"])

    def test_main_second_run_skips_the_saved_race(self):
        rows = [{"Race Name": "A Race", "Race Date": "2027-01-10", "City": "Sooke", "location": "Sooke", "Verification": "Verified"}]
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "coords.json")
            gr.write_coords(out, {"a-race-2027": {"lat": 48.37, "lng": -123.73, "osm": "Sooke, BC", "precision": "place"}})
            calls = []
            with mock.patch.object(gr.br, "load_rows", return_value=rows), mock.patch("sys.stdout", io.StringIO()):
                code = gr.main(["geocode_races.py", "sheet.js", out], fetch=lambda u, ua: calls.append(u) or [], sleep=lambda s: None)
            self.assertEqual(code, 0)
            self.assertEqual(calls, [])


class TestNoRepeatQueries(unittest.TestCase):
    """LEG-3 C3 (Nominatim: results must be cached; the same query must not be sent again)."""

    def test_same_query_text_is_sent_once_in_a_run(self):  # (a)
        f = Fake({"Sooke": hit(SOOKE[0], SOOKE[1], "Sooke, BC, Canada")})
        # two races, same city: both fall back to the city text "Sooke"
        out = gr.geocode_all([("a", "Pier / Hall, Sooke", "Sooke"), ("b", "Park, Sooke", "Sooke")], f, sleep=lambda s: None)
        urls = [c[0] for c in f.calls]
        self.assertEqual(len(urls), len(set(urls)), urls)
        self.assertEqual(sum("q=Sooke&" in u or u.endswith("q=Sooke") for u in urls), 1)
        self.assertEqual(out["a"]["precision"], "city")
        self.assertEqual(out["b"]["precision"], "city")
        self.assertEqual(out["a"]["lat"], out["b"]["lat"])

    def test_a_repeated_not_found_text_is_not_sent_twice_in_a_run(self):
        f = Fake({})
        out = gr.geocode_all([("a", "Nowhere", "Nowhere"), ("b", "Nowhere", "Nowhere")], f, sleep=lambda s: None)
        self.assertEqual(len(f.calls), 1)
        self.assertEqual((out["a"], out["b"]), (None, None))

    def test_not_found_queries_are_saved_with_the_date_and_skipped_next_time(self):  # (b)
        f = Fake({})
        nf = {}
        gr.geocode_all([("a", "Nowhere", "Nowhere")], f, sleep=lambda s: None, notfound=nf, today="2026-12-10")
        self.assertEqual(nf, {"Nowhere": "2026-12-10"})
        self.assertEqual(len(f.calls), 1)
        g = Fake({})
        out = gr.geocode_all([("a", "Nowhere", "Nowhere")], g, sleep=lambda s: None, notfound=nf, today="2026-12-11")
        self.assertEqual(g.calls, [])
        self.assertIsNone(out["a"])
        self.assertEqual(nf, {"Nowhere": "2026-12-10"})  # the date of the first miss stays

    def test_changed_sheet_text_is_asked_again_and_clearing_the_entry_asks_again(self):
        nf = {"Nowhere": "2026-12-10"}
        f = Fake({"Somewhere": hit(SOOKE[0], SOOKE[1], "Sooke, BC, Canada")})
        out = gr.geocode_all([("a", "Somewhere", "Somewhere")], f, sleep=lambda s: None, notfound=nf)
        self.assertEqual(len(f.calls), 1)
        self.assertEqual(out["a"]["precision"], "place")
        nf.clear()
        h = Fake({})
        gr.geocode_all([("a", "Nowhere", "Nowhere")], h, sleep=lambda s: None, notfound=nf)
        self.assertEqual(len(h.calls), 1)

    def test_main_saves_not_found_and_the_next_run_sends_nothing(self):
        rows = [{"Race Name": "A Race", "Race Date": "2027-01-10", "City": "Nowhere", "location": "Nowhere", "Verification": "Verified"}]
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "coords.json")
            calls = []
            with mock.patch.object(gr.br, "load_rows", return_value=rows), mock.patch("sys.stdout", io.StringIO()):
                code1 = gr.main(["geocode_races.py", "sheet.js", out], fetch=lambda u, ua: calls.append(u) or [], sleep=lambda s: None)
                saved = gr.read_coords(os.path.join(d, "coords.notfound.json"))
                n1 = len(calls)
                code2 = gr.main(["geocode_races.py", "sheet.js", out], fetch=lambda u, ua: calls.append(u) or [], sleep=lambda s: None)
            self.assertEqual((code1, code2), (2, 2))
            self.assertEqual(list(saved), ["Nowhere"])
            self.assertRegex(saved["Nowhere"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertEqual((n1, len(calls)), (1, 1))
