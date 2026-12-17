"""Guardrail R55: every key the app writes to browser storage is named on the privacy page. Reads the shipped JS (prototype/, not tests/) for
`.setItem(` calls, resolves a constant key name from the same file, and checks that each key appears in the page text. A new setItem with a key
the page does not name fails this test."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")


def shipped_js():
    for d, dirs, files in os.walk(PROTO):
        dirs[:] = [x for x in dirs if x != "tests"]
        for f in files:
            if f.endswith(".js"):
                yield os.path.join(d, f)


def keys_written():
    found = []
    for path in shipped_js():
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        for m in re.finditer(r"\.setItem\(\s*([^,)]+?)\s*,", text):
            arg = m.group(1)
            lit = re.fullmatch(r"""["']([^"']+)["']""", arg)
            if lit:
                found.append((os.path.relpath(path, ROOT), lit.group(1)))
                continue
            const = re.search(r"\b(?:const|let|var)\s+" + re.escape(arg) + r"\s*=\s*[\"']([^\"']+)[\"']", text)
            found.append((os.path.relpath(path, ROOT), const.group(1) if const else "UNRESOLVED:" + arg))
    return found


class TestR55(unittest.TestCase):
    def test_every_storage_key_written_is_named_on_the_privacy_page(self):
        with open(os.path.join(PROTO, "privacy.html"), encoding="utf-8") as fh:
            page = fh.read()
        keys = keys_written()
        self.assertTrue(keys, "expected at least the theme key")
        for rel, key in keys:
            self.assertFalse(key.startswith("UNRESOLVED"), rel + " " + key)
            self.assertIn(key, page, rel + " writes " + key + " but the privacy page does not name it")

    def test_the_scan_catches_a_planted_key(self):
        text = 'const K = "otr:planted"; window.localStorage.setItem(K, "x"); window.sessionStorage.setItem("lit", "y");'
        got = [m.group(1) for m in re.finditer(r"\.setItem\(\s*([^,)]+?)\s*,", text)]
        self.assertEqual(got, ["K", '"lit"'])


if __name__ == "__main__":
    unittest.main()
