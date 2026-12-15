"""T5: printing from the dark theme must never put the white Google Maps logo on white paper. The print rules show the gray logo,
hide the white one and give the attribution box a white background. The CSS is read by a small brace-matching splitter (no regex),
and the same checker runs on copies with the rules removed or weakened, which must fail by name."""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSS_PATH = os.path.join(ROOT, "prototype", "styles.css")


def blocks(text):
    """Top-level '{...}' blocks as (prelude, body) pairs, by brace depth."""
    out, depth, start, pre_start = [], 0, 0, 0
    for i, ch in enumerate(text):
        if ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}" and depth > 0:
            depth -= 1
            if depth == 0:
                out.append((text[pre_start:start].strip(), text[start + 1:i]))
                pre_start = i + 1
    return out


def print_rules(css):
    """Every rule inside every @media print block as (selector list, declarations)."""
    rules = []
    for prelude, body in blocks(css):
        if prelude.split("*/")[-1].strip().replace(" ", "") == "@mediaprint":
            for sel, decl in blocks(body):
                rules.append(([x.strip() for x in sel.split("*/")[-1].split(",")], [d.strip().replace(" ", "") for d in decl.split(";") if d.strip()]))
    return rules


def has(css, selector, declaration):
    return any(selector in sels and declaration in decls for sels, decls in print_rules(css))


def problems(css):
    found = []
    if not has(css, ".gmp-logo.gl", "display:block!important"):
        found.append("print_shows_gray_logo")
    if not has(css, ".gmp-logo.gd", "display:none!important"):
        found.append("print_hides_white_logo")
    if not has(css, ".gmp-attr", "background:#fff!important"):
        found.append("print_attr_background_white")
    if not has(css, ".plan .gpanel .gmp-attr", "background:#fff!important"):
        found.append("print_panel_attr_background_white")
    return found


with open(CSS_PATH, encoding="utf-8") as fh:
    CSS = fh.read()


class TestPrintLogo(unittest.TestCase):
    def test_print_rules_present(self):
        self.assertEqual(problems(CSS), [])

    def test_control_without_print_rules_fails_by_name(self):
        weak = CSS.replace(".gmp-logo.gd{display:none!important}", ".gmp-logo.gd{display:none}")
        self.assertIn("print_hides_white_logo", problems(weak))
        self.assertNotEqual(weak, CSS)

    def test_control_two_matches_all_removed(self):
        # Every @media print rule that names the logo or the attribution box is removed: all four problems must be named.
        stripped = CSS
        for rule in (".gmp-logo.gl{display:block!important}", ".gmp-logo.gd{display:none!important}", ".gmp-attr,.plan .gpanel .gmp-attr{background:#fff!important}"):
            self.assertIn(rule, stripped)
            stripped = stripped.replace(rule, "")
        self.assertEqual(problems(stripped), ["print_shows_gray_logo", "print_hides_white_logo", "print_attr_background_white", "print_panel_attr_background_white"])

    def test_control_rule_outside_print_does_not_count(self):
        screen_only = "@media screen{.gmp-logo.gl{display:block!important}.gmp-logo.gd{display:none!important}.gmp-attr,.plan .gpanel .gmp-attr{background:#fff!important}}"
        self.assertEqual(len(problems(screen_only)), 4)


if __name__ == "__main__":
    unittest.main()
