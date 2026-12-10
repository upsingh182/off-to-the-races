"""LEG-2 F3 (Routes policies, text form): the rule that styles the words "Google Maps" (obligations G4, G14).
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
    def test_rule_has_nowrap_weight_400_and_a_size_between_12_and_16(self):
        m = re.search(r"\.gmp-attr\{([^}]*)\}", CSS)
        self.assertIsNotNone(m)
        decls = dict(d.split(":", 1) for d in m.group(1).split(";") if d)
        self.assertEqual(decls["white-space"], "nowrap")
        self.assertEqual(decls["font-weight"], "400")
        self.assertTrue(12 <= int(decls["font-size"].replace("px", "")) <= 16)
        self.assertEqual(decls["color"], "var(--gmp-attr)")

    def test_colour_is_5E5E5E_on_light_and_white_on_dark(self):
        self.assertIn(".root{--gmp-attr:#5E5E5E}", CSS)
        self.assertIn(".root[data-theme=dark]{--gmp-attr:#FFFFFF}", CSS)
        self.assertIn("@media (prefers-color-scheme:dark){.root[data-theme=auto]{--gmp-attr:#FFFFFF}}", CSS)

    def test_the_element_is_translate_no_and_built_in_one_place(self):
        self.assertEqual(PLAN_JS.count('class: "gmp-attr"'), 1)
        self.assertIn('translate: "no"', PLAN_JS)


if __name__ == "__main__":
    unittest.main()
