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


if __name__ == "__main__":
    unittest.main()
