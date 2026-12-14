"""Every script and stylesheet a shipped HTML page loads (same-origin src or href) must be in scripts/build_site.py's REQUIRED or OPTIONAL list
and present in dist/. Found Dec 14 (Legal T1): index.html loaded share.js, share-model.js, ics.js, edge-states.js and share-ui.js, which the build did
not ship, so the deployed site would have answered 404 for them. Stdlib only; the build runs in a temporary copy."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_site  # noqa: E402

TAG = re.compile(r"<(script|link)\b([^>]*)>", re.I)


def references(html_path, proto):
    """Same-origin files (paths relative to prototype/) that the page loads as a script or a stylesheet."""
    with open(html_path, encoding="utf-8") as fh:
        text = fh.read()
    out = []
    for m in TAG.finditer(text):
        tag, attrs = m.group(1).lower(), m.group(2)
        if tag == "link" and not re.search(r"""rel\s*=\s*["']?stylesheet""", attrs, re.I):
            continue
        a = re.search(r"""\b(?:src|href)\s*=\s*["']([^"']+)["']""", attrs, re.I) if tag == "script" else re.search(r"""\bhref\s*=\s*["']([^"']+)["']""", attrs, re.I)
        if not a:
            continue
        url = a.group(1).split("#")[0].split("?")[0]
        if re.match(r"^(?:[a-z][a-z0-9+.-]*:|//)", url, re.I):
            continue  # off-site: the dependency scan owns those
        rel = url.lstrip("/") if url.startswith("/") else os.path.normpath(os.path.join(os.path.dirname(os.path.relpath(html_path, proto)), url)).replace(os.sep, "/")
        out.append((os.path.relpath(html_path, proto), rel))
    return out


def unshipped(proto, dist, shipped_pages, listed):
    """(page, file) pairs a shipped page loads that are not in the build list or not in dist/."""
    bad = []
    for page in shipped_pages:
        for pg, rel in references(os.path.join(proto, *page.split("/")), proto):
            if rel not in listed:
                bad.append((pg, rel, "not in REQUIRED or OPTIONAL"))
            elif not os.path.isfile(os.path.join(dist, *rel.split("/"))):
                bad.append((pg, rel, "not in dist/"))
    return bad


class TestEveryReferencedFileShips(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="otr-refs-")
        os.makedirs(os.path.join(cls.tmp, "scripts"))
        shutil.copyfile(os.path.join(ROOT, "scripts", "build_site.py"), os.path.join(cls.tmp, "scripts", "build_site.py"))
        shutil.copytree(os.path.join(ROOT, "prototype"), os.path.join(cls.tmp, "prototype"), ignore=shutil.ignore_patterns("tests"))
        cls.proc = subprocess.run([sys.executable, "-I", os.path.join(cls.tmp, "scripts", "build_site.py")], cwd=cls.tmp, capture_output=True, text=True, timeout=60)
        cls.proto, cls.dist = os.path.join(cls.tmp, "prototype"), os.path.join(cls.tmp, "dist")
        cls.listed = set(build_site.REQUIRED) | set(build_site.OPTIONAL)
        cls.pages = [f for f in build_site.REQUIRED if f.endswith(".html")]

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_build_ran(self):
        self.assertEqual(self.proc.returncode, 0, self.proc.stdout + self.proc.stderr)

    def test_every_script_and_stylesheet_a_shipped_page_loads_is_listed_and_in_dist(self):
        refs = [r for p in self.pages for r in references(os.path.join(self.proto, *p.split("/")), self.proto)]
        self.assertGreater(len(refs), 15, "the page scan found too little: " + repr(refs))
        self.assertEqual(unshipped(self.proto, self.dist, self.pages, self.listed), [])

    def test_the_five_files_found_on_dec_14_ship(self):
        for f in ("share.js", "share-model.js", "ics.js", "edge-states.js", "share-ui.js"):
            self.assertIn(f, build_site.REQUIRED)
            self.assertTrue(os.path.isfile(os.path.join(self.dist, f)), f)

    def test_planted_failure_is_caught(self):
        # Control: a page that loads an unlisted script, and a listed file that is missing from dist/, must both be reported.
        planted = os.path.join(self.proto, "zz_planted.html")
        with open(planted, "w", encoding="utf-8") as fh:
            fh.write('<link rel="stylesheet" href="styles.css"><script src="not-in-the-build.js"></script><script src="/lib/core.js"></script>')
        try:
            bad = unshipped(self.proto, self.dist, ["zz_planted.html"], self.listed)
            self.assertEqual(bad, [("zz_planted.html", "not-in-the-build.js", "not in REQUIRED or OPTIONAL")])
            bad = unshipped(self.proto, self.dist, ["zz_planted.html"], self.listed | {"not-in-the-build.js"})
            self.assertEqual(bad, [("zz_planted.html", "not-in-the-build.js", "not in dist/")])
        finally:
            os.remove(planted)


if __name__ == "__main__":
    unittest.main()
