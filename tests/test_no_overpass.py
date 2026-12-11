"""LEG-2026-12-10-2 F1 / obligations row V1: no request to any Overpass host from any branch.

The word "overpass" (any case) must not appear in any file under prototype/ or in the built dist/ output. The
build is run first so dist/ is checked as it would ship. Everything here is local; nothing is fetched.
Run from the repo root: python3 -m unittest tests.test_no_overpass -v
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NEEDLE = b"overpass"


def files_with_needle(top):
    """Relative paths (to top) of files whose bytes contain the needle in any case, plus file names that contain it."""
    hits = []
    for dirpath, _, names in os.walk(top):
        for n in names:
            path = os.path.join(dirpath, n)
            rel = os.path.relpath(path, top)
            if NEEDLE in n.lower().encode("utf-8"):
                hits.append(rel + " (file name)")
            if os.path.islink(path):
                hits.append(rel + " (symlink)")
                continue
            with open(path, "rb") as fh:
                if NEEDLE in fh.read().lower():
                    hits.append(rel)
    return sorted(hits)


class TestNoOverpass(unittest.TestCase):
    def test_prototype_has_no_overpass(self):
        self.assertEqual(files_with_needle(os.path.join(ROOT, "prototype")), [])

    def test_built_dist_has_no_overpass(self):
        # R33: a test that runs a build script runs it on a temporary copy, never in the real repo (so the real dist/ is never written).
        with tempfile.TemporaryDirectory(prefix="otr-nooverpass-") as tmp:
            repo = os.path.join(tmp, "repo")
            os.makedirs(repo)
            for d in ("prototype", "scripts", "server", "functions"):
                if os.path.isdir(os.path.join(ROOT, d)):
                    shutil.copytree(os.path.join(ROOT, d), os.path.join(repo, d))
            res = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")], cwd=repo, capture_output=True, text=True, timeout=60)
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            dist = os.path.join(repo, "dist")
            self.assertTrue(os.path.isdir(dist))
            self.assertEqual(files_with_needle(dist), [])

    def test_csp_in_headers_and_meta_names_no_overpass_host(self):
        for rel in ("_headers", "index.html", "404.html", "privacy.html", "terms.html"):
            with open(os.path.join(ROOT, "prototype", rel), "rb") as fh:
                self.assertNotIn(NEEDLE, fh.read().lower(), rel)

    def test_the_scan_itself_catches_a_planted_word(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "a.js"), "w") as fh:
                fh.write("fetch('https://OverPass-API.example/x')")
            with open(os.path.join(d, "b.js"), "w") as fh:
                fh.write("fine")
            self.assertEqual(files_with_needle(d), ["a.js"])


if __name__ == "__main__":
    unittest.main()
