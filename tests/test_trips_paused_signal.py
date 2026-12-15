"""E2: the build-time signal that trip times are paused is <meta name="otr-trips" content="on|paused"> in prototype/index.html.
The page reads it with no request. HTML is read with html.parser (never a regex); each check also runs on planted bad pages that must fail by name."""
import os
import unittest
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Metas(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("name") == "otr-trips":
            self.values.append(a.get("content"))


def signal_problems(html):
    p = Metas()
    p.feed(html)
    if len(p.values) != 1:
        return ["trips_meta_exactly_once"]
    if p.values[0] not in ("on", "paused"):
        return ["trips_meta_value_on_or_paused"]
    return []


class TestTripsPausedSignal(unittest.TestCase):
    def test_index_has_the_signal(self):
        with open(os.path.join(ROOT, "prototype", "index.html"), encoding="utf-8") as fh:
            self.assertEqual(signal_problems(fh.read()), [])

    def test_controls_fail_by_name(self):
        self.assertEqual(signal_problems("<head></head>"), ["trips_meta_exactly_once"])
        two = '<meta name="otr-trips" content="on"><meta name="otr-trips" content="paused">'
        self.assertEqual(signal_problems(two), ["trips_meta_exactly_once"])
        self.assertEqual(signal_problems('<meta name="otr-trips" content="off">'), ["trips_meta_value_on_or_paused"])
        self.assertEqual(signal_problems('<meta name="otr-trips" content="paused">'), [])

    def test_plan_view_trusts_only_the_exact_word(self):
        with open(os.path.join(ROOT, "prototype", "views", "plan.js"), encoding="utf-8") as fh:
            js = fh.read()
        self.assertIn('getAttribute("content") === "paused"', js)
        self.assertIn('handoff: tripsPaused ? "paused" : null', js)


if __name__ == "__main__":
    unittest.main()
