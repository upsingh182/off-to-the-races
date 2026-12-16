"""LEG-2026-12-10-2 F16: one check per code-checkable row of the obligations register, so a reviewer can run them.

Rows covered here (the others live next to the code they check):
  G1  no Google API key in the repo          G3  terms page links the Google Maps terms and Privacy Policy (branches with trip UI)
  G9  no map library, no Google or other map embed
  V1  no Overpass host (see also tests/test_no_overpass.py where present)
Rows covered elsewhere: G4/G14 (journey gmp_attr_*), G11/R3/R4 (trip_time.node.test.js), E1/E2/E7 (eccc_*.node.test.js),
O1-O3 (test_data_credits.py), O5-O9 (test_geocode_races.py).
LEG-4 copy rows, with U's exact words: G13 and T3 (test_privacy_copy.py), G12, O4 and E3 below (the page text is read from the shipped source).
Everything is local: no network, nothing fetched.
"""
import os
import re
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import elements, text_of  # noqa: E402
HAS_TRIP_UI = os.path.exists(os.path.join(ROOT, "prototype", "lib", "trip.js"))


def tracked_text_files():
    """Every tracked file that is text. Falls back to a folder walk (without .git, dist, node_modules) when git cannot list."""
    try:
        out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, timeout=30, check=True).stdout
        names = [n.decode("utf-8", "replace") for n in out.split(b"\0") if n]
    except (OSError, subprocess.SubprocessError):
        names = []
        for d, dirs, files in os.walk(ROOT):
            dirs[:] = [x for x in dirs if x not in (".git", "dist", "node_modules")]
            names += [os.path.relpath(os.path.join(d, f), ROOT) for f in files]
    res = []
    for n in names:
        p = os.path.join(ROOT, n)
        if os.path.isfile(p) and not os.path.islink(p):
            with open(p, "rb") as fh:
                data = fh.read()
            if b"\0" not in data:
                res.append((n, data.decode("utf-8", "replace")))
    return res


FILES = tracked_text_files()
KEY_PREFIX = "AI" + "za"  # split so this file does not contain the word it searches for
# A Google API key is AIza plus 35 more URL-safe characters. The pattern itself (a regex such as tests/test_trip_time_static.py
# holds, with brackets after the prefix) is not a key; a key shape anywhere is.
KEY_SHAPE = re.compile(KEY_PREFIX + r"[0-9A-Za-z_-]{30,}")


class TestG1NoGoogleKeyInTheRepo(unittest.TestCase):
    def test_no_aiza_prefix_anywhere(self):
        self.assertGreater(len(FILES), 10)
        self.assertEqual([n for n, t in FILES if KEY_SHAPE.search(t)], [])
        # Stricter: the prefix may appear only inside a regular expression (a scanner), never followed by key characters.
        self.assertEqual([n for n, t in FILES if re.search(KEY_PREFIX + r"[0-9A-Za-z_-]", t)], [])

    def test_the_routes_key_is_read_from_the_environment_only(self):
        for n, t in FILES:
            if n.startswith(("functions/", "server/functions/")) and n.endswith(".js"):
                self.assertNotRegex(t, r"X-Goog-Api-Key[\"']?\s*:\s*[\"'][^\"']", n)
        self.assertTrue(any("env.GOOGLE_ROUTES_KEY" in t for n, t in FILES if n.endswith(".js")) or not os.path.isdir(os.path.join(ROOT, "functions")))

    def test_the_key_never_appears_in_browser_code(self):
        for n, t in FILES:
            if n.startswith("prototype/") and n.endswith((".js", ".html")):
                self.assertNotIn("GOOGLE_ROUTES_KEY", t, n)
                self.assertNotIn("X-Goog-Api-Key", t, n)

    def test_the_scan_catches_a_planted_key(self):
        self.assertTrue(KEY_SHAPE.search("const k = '" + KEY_PREFIX + "SyExampleExampleExampleExample0000';"))
        self.assertFalse(KEY_SHAPE.search(r"GOOGLE_KEY = re.compile(r\"" + KEY_PREFIX + r"[0-9A-Za-z_-]{35}\")"))


MAP_LIBS = [r"leaflet", r"mapbox", r"maplibre", r"openlayers", r"\bol/Map\b", r"google\.maps\b", r"maps\.googleapis\.com/maps/api/js",
            r"maps\.google\.com/maps/api/js", r"mapkit", r"tile\.openstreetmap", r"\bL\.map\s*\(", r"here\.com/.*maps", r"bing\.com/api/maps",
            r"arcgis", r"[\"']https://[^\"']*\{z\}/\{x\}/\{y\}", r"<iframe[^>]+maps"]


class TestG9NoMapOnAnyPage(unittest.TestCase):
    """ToS 3.2.3(e) / SST 20.2: no Google content shown with a non-Google map, and no map at all on any branch."""

    def test_no_map_library_or_embed_in_shipped_code(self):
        bad = []
        for n, t in FILES:
            if n.startswith(("prototype/", "functions/", "server/functions/", "workers/")) and n.endswith((".js", ".html", ".css")) and "/tests/" not in n:
                for pat in MAP_LIBS:
                    if re.search(pat, t, re.I):
                        bad.append(n + " ~ " + pat)
        self.assertEqual(bad, [])

    def test_no_package_manifest_could_bring_one_in(self):
        self.assertEqual([n for n, t in FILES if os.path.basename(n) in ("package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml")], [])

    def test_the_patterns_catch_plants(self):
        for plant in ["import L from 'leaflet';", "new google.maps.Map(el)", "<script src='https://maps.googleapis.com/maps/api/js?key=x'>",
                      "const t = 'https://tiles.example.test/{z}/{x}/{y}.png';", "<iframe src='https://www.google.com/maps/embed'>"]:
            self.assertTrue(any(re.search(p, plant, re.I) for p in MAP_LIBS), plant)
        # A plain link to Google Maps (the runner taps it) is not a map on the page.
        self.assertFalse(any(re.search(p, "https://www.google.com/maps/dir/?api=1&origin=x", re.I) for p in MAP_LIBS))


class TestV1NoOverpass(unittest.TestCase):
    def test_no_shipped_or_server_file_names_overpass(self):
        bad = [n for n, t in FILES if n.startswith(("prototype/", "functions/", "server/", "workers/")) and "overpass" in t.lower()]
        self.assertEqual(bad, [])


if HAS_TRIP_UI:
    class TestG3TermsPage(unittest.TestCase):
        """ToS 3.2.2(a): the terms page tells people Google Maps content is used and links the Google Maps terms and Privacy Policy."""

        def test_terms_links_google_maps_terms_and_privacy_policy(self):
            with open(os.path.join(ROOT, "prototype", "terms.html"), encoding="utf-8") as fh:
                html = fh.read()
            links = {a.attrs["href"]: text_of(a.inner) for a in elements(html, "a") if a.attrs.get("href")}
            self.assertIn("https://maps.google.com/help/terms_maps/", links)
            self.assertIn("https://policies.google.com/privacy", links)
            self.assertRegex(html, r"Google Maps features and content")
            for u in ("https://maps.google.com/help/terms_maps/", "https://policies.google.com/privacy"):
                tag = next(a for a in elements(html, "a") if a.attrs.get("href") == u)
                self.assertIn("noopener", tag.attrs.get("rel", ""))


def shipped(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
        return fh.read()


class TestLeg4CopyRows(unittest.TestCase):
    """LEG-4 section 1: U's approved words are what ships. The browser journey also checks them on the rendered page."""

    @unittest.skipUnless(HAS_TRIP_UI, "no trip UI on this branch")
    def test_g12_consent_line_is_u_s_words_and_sits_before_the_finalize_button(self):
        src = shipped("prototype/views/plan.js")
        line = "Hitting 'Finalize' sends your starting point to Google Maps once to work out your trip times."
        self.assertEqual(src.count(line), 1)
        self.assertLess(src.index(line), src.index('type: "submit"'), "the consent line must come before the Finalize button")

    def test_o4_osm_credit_is_u_s_words_and_linked_to_the_copyright_page(self):
        core = shipped("prototype/lib/core.js")
        self.assertIn('OSM_CREDIT_PREFIX = "Race start areas \\u00a9 "', core)  # the (c) sign is written as an escape in the source
        self.assertIn('OSM_CREDIT_LINK = "OpenStreetMap contributors"', core)
        self.assertIn('"https://www.openstreetmap.org/copyright"', core)
        self.assertIn("core.osmCreditNodes(h)", shipped("prototype/app.js"))
        if HAS_TRIP_UI:
            # one credit on the plan page: the timeline sources footer links the copyright page; the weather card no longer repeats it (U, Legal Dec 16)
            plan_js = shipped("prototype/views/plan.js")
            self.assertEqual(plan_js.count('core.OSM_COPYRIGHT_URL'), 1)
            self.assertNotIn("core.osmCreditNodes(h)", plan_js)

    @unittest.skipUnless(HAS_TRIP_UI, "no trip UI on this branch")
    def test_e3_tips_line_is_u_s_words_and_is_its_own_line(self):
        lib = shipped("prototype/lib/plan.js")
        self.assertIn("Tips are our own general suggestions, not medical advice.", lib)
        view = shipped("prototype/views/plan.js")
        self.assertIn('"p", { class: "hint tipsnote" }, wb.tipsNote', view)
        self.assertNotIn("Environment and Climate Change Canada", "Tips are our own general suggestions, not medical advice.")


if __name__ == "__main__":
    unittest.main()
