"""Fidelity round 2 fixes (fidelity-pr2-r2, Dec 9): pinned so they don't regress."""
import os
import re
import unittest

CSS = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "prototype", "styles.css"), encoding="utf-8").read()


def media_blocks(query):
    out, i = [], 0
    while True:
        i = CSS.find("@media " + query, i)
        if i < 0:
            return out
        j, depth = CSS.index("{", i) + 1, 1
        k = j
        while depth:
            depth += {"{": 1, "}": -1}.get(CSS[k], 0)
            k += 1
        out.append(CSS[j:k - 1])
        i = k


class TestFidelityRound2(unittest.TestCase):
    def test_reduced_motion_beats_page_rules(self):
        # Per-page rules like .bgr.race-p .route are (0,3,0); the reduced-motion rule must be at least as specific.
        body = "".join(media_blocks("(prefers-reduced-motion:reduce)"))
        for sel in (".bgr.bgr .route", ".bgr.bgr .dot", ".bgr.bgr .topo"):
            self.assertIn(sel, body)
        self.assertRegex(body, r"\.bgr\.bgr\.home-p \.dot\{offset-distance:62%\}")

    def test_empty_results_add_no_gap(self):
        self.assertIn(".results:empty{display:none}", CSS)

    def test_no_race_first_line_bold(self):
        self.assertIn(".none-b{font-weight:600}", CSS)

    def test_phone_home_footer_at_page_end(self):
        self.assertRegex(CSS, r"body\.home:not\(\.desk\) \.foot\{position:absolute;left:0;right:0;bottom:0;")

    def test_desktop_board_values(self):
        desk = "".join(media_blocks("(min-width:1024px)"))
        for rule in (".foot{position:relative;", ".tp label{position:relative}", ".brand{white-space:normal}"):
            self.assertIn(rule, desk)

    def test_no_off_board_values(self):
        # Phone boards: no position on .tp label; desktop boards set it (fidelity-pr2-r3), so only the base rule is checked.
        self.assertNotRegex(CSS, r"(?m)^\.tp label\{position:relative")
        self.assertNotIn("clip:rect(0 0 0 0)", CSS)


if __name__ == "__main__":
    unittest.main()
