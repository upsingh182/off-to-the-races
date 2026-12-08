"""Zero Pages Functions on the deployed site until counting ships (CEO decision, Dec 8).

Why: unused /api/* Functions share the account's 100k/day Workers Free quota with another app. Pages detects
Functions only from a `functions/` folder at the Pages root (the repo root here) or a `_worker.js` in the output
directory, and `_routes.json` in the output routes /api/* to them. So:
  1. no `functions/` at the repo root, no `_worker.js` in prototype/ or the built dist/;
  2. the build output has no `_routes.json` and no `_worker.js`, and is 11 files;
  3. the handler code is moved to server/functions/, not deleted, and the node tests load it from there;
  4. `_headers` still ships.
Re-enabling later = move server/functions/ back to functions/ in the PR that adds the D1 binding, and update
these tests in that PR.
Run from the repo root:
    python3 -m unittest tests.test_no_functions_deployed -v
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
SERVER_FUNCS = os.path.join(ROOT, "server", "functions")
NODE_TEST = os.path.join(ROOT, "tests", "usage_handler.node.test.js")

HANDLERS = ["api/event.js", "api/report.js", "_lib/handle.js", "_lib/spec.js", "_lib/race-ids.js"]


def tree_files(top):
    out = []
    for dirpath, _, names in os.walk(top):
        for n in names:
            out.append(os.path.relpath(os.path.join(dirpath, n), top).replace(os.sep, "/"))
    return sorted(out)


class TestNoFunctionsAtPagesRoot(unittest.TestCase):
    """Pages auto-detects Functions from these entry points; none may exist where Pages looks."""

    def test_no_functions_dir_at_repo_root(self):
        self.assertFalse(os.path.lexists(os.path.join(ROOT, "functions")),
                         "functions/ at the repo root: Pages would deploy it and bill the shared Workers quota "
                         "(move it to server/functions/)")

    def test_no_worker_js_in_prototype(self):
        hits = [f for f in tree_files(PROTO) if os.path.basename(f) == "_worker.js"]
        self.assertEqual(hits, [], "a _worker.js in prototype/ would run as an advanced-mode Worker")

    def test_no_functions_dir_in_prototype(self):
        self.assertFalse(os.path.lexists(os.path.join(PROTO, "functions")),
                         "prototype/functions/ must not exist")


class TestHandlersKeptAtServerPath(unittest.TestCase):
    """The code is parked, not deleted: handlers live at server/functions/ and the node tests load them there."""

    def test_handlers_exist_at_new_path(self):
        missing = [h for h in HANDLERS if not os.path.isfile(os.path.join(SERVER_FUNCS, *h.split("/")))]
        self.assertEqual(missing, [], "handlers missing under server/functions/: " + ", ".join(missing))

    def test_event_handler_exists(self):
        self.assertTrue(os.path.isfile(os.path.join(SERVER_FUNCS, "api", "event.js")),
                        "server/functions/api/event.js missing: the counting code must not be silently deleted")

    def test_node_test_loads_from_server_functions(self):
        with open(NODE_TEST, encoding="utf-8") as f:
            src = f.read()
        self.assertRegex(src, r"""path\.join\(\s*ROOT\s*,\s*["']server["']\s*,\s*["']functions["']\s*\)""",
                         "usage_handler.node.test.js must load handlers from server/functions/")


class TestBuildShipsNoFunctions(unittest.TestCase):
    """Runs scripts/build_site.py on a temp copy of the repo (never the real dist/)."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="otr-nofunc-")
        cls.repo = os.path.join(cls.tmp, "repo")
        os.makedirs(cls.repo)
        for d in ("prototype", "scripts", "server", "functions"):
            if os.path.isdir(os.path.join(ROOT, d)):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(cls.repo, d))
        script = os.path.join(cls.repo, "scripts", "build_site.py")
        cls.build = subprocess.run([sys.executable, "-I", script], cwd=cls.repo, capture_output=True, text=True,
                                   timeout=60)
        cls.dist = os.path.join(cls.repo, "dist")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def files(self):
        self.assertEqual(self.build.returncode, 0, (self.build.stderr or self.build.stdout)[-600:])
        return tree_files(self.dist)

    def test_build_succeeds(self):
        self.assertEqual(self.build.returncode, 0, (self.build.stderr or self.build.stdout)[-600:])

    def test_dist_has_no_routes_json(self):
        self.assertNotIn("_routes.json", self.files(), "_routes.json in dist/ routes /api/* to Functions")

    def test_dist_has_no_worker_js(self):
        hits = [f for f in self.files() if os.path.basename(f) == "_worker.js"]
        self.assertEqual(hits, [], "_worker.js in dist/ would run as a Worker")

    def test_dist_has_no_functions(self):
        hits = [f for f in self.files() if f.startswith("functions/")]
        self.assertEqual(hits, [], "functions/ must never be in dist/")

    def test_build_reports_11_files(self):
        self.files()
        self.assertIn("dist/ built with 11 files", self.build.stdout)
        self.assertEqual(len(self.files()), 11, self.files())

    def test_headers_still_ships(self):
        files = self.files()
        self.assertIn("_headers", files, "_headers (CSP and security headers) must still ship")
        with open(os.path.join(self.dist, "_headers"), "rb") as a, open(os.path.join(PROTO, "_headers"), "rb") as b:
            self.assertEqual(a.read(), b.read(), "dist/_headers must be byte-identical to prototype/_headers")


if __name__ == "__main__":
    unittest.main()
