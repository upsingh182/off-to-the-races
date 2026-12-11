"""U, Dec 10, 2026: the Apple Maps button is dropped. Nothing under prototype/ (pages, scripts, styles, test pages) may name the
Apple Maps host or the words "Apple Maps". (The font stack's "-apple-system" is a CSS keyword, not Apple Maps.)"""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
HOST = "maps." + "apple"          # written in two parts so this file does not name it either
WORDS = "Apple " + "Maps"


def text_files():
    for base, dirs, names in os.walk(PROTO):
        dirs[:] = [d for d in dirs if d != "node_modules"]
        for n in names:
            if n.lower().endswith((".html", ".js", ".css", ".json", ".txt", ".md", ".svg", "_headers")):
                yield os.path.join(base, n)


class TestNoAppleMaps(unittest.TestCase):
    def test_no_file_under_prototype_names_the_apple_maps_host_or_the_words(self):
        bad = []
        for f in text_files():
            with open(f, encoding="utf-8", errors="replace") as fh:
                t = fh.read()
            if HOST in t.lower() or WORDS.lower() in t.lower():
                bad.append(os.path.relpath(f, ROOT))
        self.assertEqual(bad, [])

    def test_the_scan_sees_files(self):
        self.assertGreater(len(list(text_files())), 10)


if __name__ == "__main__":
    unittest.main()
