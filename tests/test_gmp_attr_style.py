"""LEG-2 F3 (logo form, LEG-4 section 3): the rules that place Google's logo (obligations G4, G14).
The computed-style checks in light and dark run in the browser journey (gmp_attr_*); these read the CSS and the markup source."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(ROOT, "prototype", "styles.css"), encoding="utf-8") as fh:
    CSS = fh.read()
with open(os.path.join(ROOT, "prototype", "views", "plan.js"), encoding="utf-8") as fh:
    PLAN_JS = fh.read()


class TestGoogleMapsAttributionStyle(unittest.TestCase):
    """LEG-4 logo form (Routes policies; obligations G4, G14): the rules that place Google's logo. The computed checks (height, clear space,
    file per theme, contrast, alt text) run in the browser journey (gmp_attr_*); the files themselves are pinned in tests/test_gmaps_logo.py."""

    def rule(self, sel):
        import re
        m = re.search(re.escape(sel) + r"\{([^}]*)\}", CSS)
        self.assertIsNotNone(m, sel)
        return dict(d.split(":", 1) for d in m.group(1).split(";") if d)

    def test_logo_is_18px_high_with_the_ratio_kept(self):
        d = self.rule(".gmp-logo")
        self.assertEqual(d["height"], "18px")
        self.assertEqual(d["width"], "auto")

    def test_clear_space_10_10_10_5_on_a_plain_solid_background(self):
        d = self.rule(".gmp-attr")
        self.assertEqual(d["padding"], "10px 10px 5px")
        self.assertEqual(d["background"], "var(--card-solid)")

    def test_grey_logo_on_light_white_logo_on_dark_and_system_dark(self):
        self.assertIn(".gmp-logo.gd{display:none}", CSS)
        self.assertIn(".root[data-theme=dark] .gmp-logo.gl{display:none}.root[data-theme=dark] .gmp-logo.gd{display:block}", CSS)
        self.assertIn("@media (prefers-color-scheme:dark){.root[data-theme=auto] .gmp-logo.gl{display:none}.root[data-theme=auto] .gmp-logo.gd{display:block}}", CSS)

    def test_the_logo_is_built_in_one_place_with_alt_text_and_the_right_files(self):
        self.assertEqual(PLAN_JS.count('class: "gmp-attr"'), 1)
        self.assertEqual(PLAN_JS.count('alt: "Google Maps"'), 2)
        self.assertIn('src: "/img/GoogleMaps_Logo_Gray.svg"', PLAN_JS)
        self.assertIn('src: "/img/GoogleMaps_Logo_White.svg"', PLAN_JS)

    def test_the_text_form_is_gone(self):
        self.assertNotIn("--gmp-attr", CSS)
        self.assertNotIn('"Google Maps")', PLAN_JS.split("const gmpAttr")[1].split("\n    const TLID")[0])


if __name__ == "__main__":
    unittest.main()
