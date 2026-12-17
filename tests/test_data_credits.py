"""Every outside data source used in the repo carries its required credit (U, Dec 9: credit every source)."""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestDataCredits(unittest.TestCase):
    def test_race_coords_has_odbl_notice(self):
        path = os.path.join(ROOT, "scripts", "race_coords.NOTICE.md")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        for needed in ("OpenStreetMap contributors", "Open Database License", "https://www.openstreetmap.org/copyright",
                       "race_coords.json", "Nominatim"):
            self.assertIn(needed, text)

    # LEG-2 F8 parts 1-3 / obligations O1, O2, O3. (Part 4, the visible site credit, is the owner's wording and has no test yet.)
    ODBL = "https://opendatacommons.org/licenses/odbl/1-0/"

    def read(self, *parts):
        with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
            return f.read()

    def test_notice_links_the_odbl_text_directly(self):  # O1
        self.assertIn(self.ODBL, self.read("scripts", "race_coords.NOTICE.md"))

    def test_readme_or_license_says_coordinates_are_odbl_not_mit(self):  # O2
        for rel in ("README.md", "LICENSE"):
            if os.path.exists(os.path.join(ROOT, rel)):
                text = " ".join(self.read(rel).split())
                if "race_coords.json" in text and "ODbL" in text and "not MIT" in text and "OpenStreetMap contributors" in text:
                    self.assertIn("prototype/data/races.2027.js", text)
                    self.assertIn(self.ODBL, text)
                    return
        self.fail("README.md or LICENSE must say the coordinates are OpenStreetMap contributors, ODbL 1.0, not MIT")

    def test_races_file_header_has_the_credit(self):  # O3
        head = self.read("prototype", "data", "races.2027.js").split("window.OTR_RACES_SAVED_ON")[0]
        for needed in ("OpenStreetMap contributors", "ODbL", "not MIT", "https://www.openstreetmap.org/copyright", self.ODBL):
            self.assertIn(needed, head)

    def test_the_generator_writes_the_same_header(self):  # O3: survives a rebuild
        import importlib.util
        spec = importlib.util.spec_from_file_location("build_races_credit", os.path.join(ROOT, "scripts", "build_races.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        out = mod.render([], "2026-01-01")
        head = out.split("window.OTR_RACES_SAVED_ON")[0]
        for needed in ("OpenStreetMap contributors", "ODbL", "not MIT", "https://www.openstreetmap.org/copyright", self.ODBL):
            self.assertIn(needed, head)
        committed = self.read("prototype", "data", "races.2027.js").split("window.OTR_RACES_SAVED_ON")[0]
        strip = lambda t: [ln for ln in t.splitlines() if "Refreshed" not in ln]
        # Same comment lines (apart from the date line), so a rebuild keeps the credit.
        self.assertEqual([ln for ln in strip(head) if "OpenStreetMap" in ln or "opendatacommons" in ln], [ln for ln in strip(committed) if "OpenStreetMap" in ln or "opendatacommons" in ln])
        self.assertIn(self.ODBL, committed)


if __name__ == "__main__":
    unittest.main()
