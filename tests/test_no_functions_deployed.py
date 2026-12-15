"""Only the trip-time Function deploys (PR3); every other Pages Function stays parked (CEO decision, Dec 8).

PR3 change (on purpose, Security sign-off required): guard 1 no longer forbids a root `functions/`. It now
requires that a root `functions/` holds EXACTLY the three trip-time files in TRIP_ALLOWLIST: no other route,
no `_middleware.js`, no symlink, no extra folder. The counting endpoints (/api/report, /api/event) stay parked
in server/functions/. Everything else below is unchanged.

Why: unused /api/* Functions share the account's 100k/day Workers Free quota with another app. Pages detects
Functions only from a `functions/` folder at the Pages root (the repo root here) or a `_worker.js` (file or folder)
in the output directory, and `_routes.json` in the output routes /api/* to them. A wrangler config file with
`pages_build_output_dir` overrides the dashboard output dir and bindings. So:
  1. no `functions/` at the repo root; no `_worker.js` (file, folder or symlink) at the repo root, in prototype/
     or in the built dist/; no `_routes.json` in prototype/ or dist/; no wrangler.toml / .json / .jsonc anywhere;
  2. the build output is exactly the required files plus any approved optional file present;
  3. the handler code is moved to server/functions/, not deleted (the node test itself fails if it is missing);
  4. `_headers` still ships.
Each guard is a function of a root folder, and TestGuardsCatchPlants shows each one fails on a planted case in a
temp folder.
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

# The only files allowed under a root functions/ (PR3 trip time). Anything else there would deploy as a Function.
TRIP_ALLOWLIST = ["_lib/cafes-answer.js", "_lib/cafes-request.js", "_lib/cafes.js", "_lib/race-coords.js", "_lib/race-places.js", "_lib/trip.js", "api/cafes.js", "api/trip-time.js"]

HANDLERS = ["api/event.js", "api/report.js", "_lib/handle.js", "_lib/spec.js", "_lib/race-ids.js"]
# Worked out by hand from the CEO decisions (F11B-12, Dec 8), not read from build_site.py.
REQUIRED_COUNT = 23  # the two Google Maps logo files (img/) are shipped; PR2 adds lib/solar.js, lib/weather.js; PR4 adds lib/plan.js, lib/trip.js, views/plan.js (lib/cafes.js removed, LEG-2 F1); Round 9 adds theme.js; Dec 14 adds share.js, share-model.js, ics.js, edge-states.js, share-ui.js
OPTIONAL = [".well-known/security.txt"]
WRANGLER_NAMES = {"wrangler.toml", "wrangler.json", "wrangler.jsonc"}
SKIP_DIRS = {".git", "node_modules"}


def tree_files(top):
    out = []
    for dirpath, _, names in os.walk(top):
        for n in names:
            out.append(os.path.relpath(os.path.join(dirpath, n), top).replace(os.sep, "/"))
    return sorted(out)


def worker_hits(top):
    """`_worker.js` as a file, folder or symlink directly in `top`, or as any path segment below it."""
    hits = ["_worker.js"] if os.path.lexists(os.path.join(top, "_worker.js")) else []
    for dirpath, dirs, names in os.walk(top):
        for n in dirs + names:
            if n == "_worker.js":
                hits.append(os.path.relpath(os.path.join(dirpath, n), top).replace(os.sep, "/"))
    return sorted(set(hits))


def wrangler_hits(top):
    out = []
    for dirpath, dirs, names in os.walk(top):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in dirs + names:
            if n in WRANGLER_NAMES:
                out.append(os.path.relpath(os.path.join(dirpath, n), top).replace(os.sep, "/"))
    return sorted(out)


def root_functions_extra(top):
    """Paths under top/functions/ other than the exact allowlist: extra files, symlinks (file or folder),
    and missing allowlisted files (reported as 'missing:<path>'). Empty when functions/ is absent."""
    base = os.path.join(top, "functions")
    if not os.path.lexists(base):
        return []
    if os.path.islink(base) or not os.path.isdir(base):
        return ["functions (not a plain folder)"]
    seen, out = [], []
    for dirpath, dirs, names in os.walk(base):
        for n in dirs + names:
            p = os.path.join(dirpath, n)
            rel = os.path.relpath(p, base).replace(os.sep, "/")
            if os.path.islink(p):
                out.append(rel + " (symlink)")
            elif os.path.isfile(p):
                seen.append(rel)
    out += [r for r in seen if r not in TRIP_ALLOWLIST]
    out += ["missing:" + r for r in TRIP_ALLOWLIST if r not in seen]
    return sorted(out)


WORKER_MSG = "_worker.js (file or folder) would run as an advanced-mode Worker on the shared quota"
WRANGLER_MSG = ("a wrangler config file can set pages_build_output_dir and bindings, overriding the dashboard "
                "(e.g. publishing prototype/ past the build allowlist, or turning Functions back on)")


class TestNoFunctionsAtPagesRoot(unittest.TestCase):
    """Pages auto-detects Functions from these entry points; none may exist where Pages looks."""

    def test_root_functions_is_exactly_the_trip_allowlist(self):
        self.assertTrue(os.path.isdir(os.path.join(ROOT, "functions")), "PR3: functions/ (trip time) is missing")
        self.assertEqual(root_functions_extra(ROOT), [],
                         "functions/ at the repo root may hold only " + ", ".join(TRIP_ALLOWLIST) + ": anything "
                         "else would deploy as a Function and bill the shared Workers quota (park it in "
                         "server/functions/)")

    def test_no_worker_js_in_prototype(self):
        self.assertEqual(worker_hits(PROTO), [], "prototype/: " + WORKER_MSG)

    def test_no_worker_js_at_repo_root(self):
        self.assertFalse(os.path.lexists(os.path.join(ROOT, "_worker.js")), "repo root: " + WORKER_MSG)

    def test_no_functions_dir_in_prototype(self):
        self.assertFalse(os.path.lexists(os.path.join(PROTO, "functions")),
                         "prototype/functions/ must not exist")

    def test_no_routes_json_in_prototype(self):
        self.assertFalse(os.path.lexists(os.path.join(PROTO, "_routes.json")),
                         "prototype/_routes.json must not exist: the parked copy lives at server/_routes.json")

    def test_no_wrangler_config(self):
        self.assertEqual(wrangler_hits(ROOT), [], WRANGLER_MSG)


class TestHandlersKeptAtServerPath(unittest.TestCase):
    """The code is parked, not deleted: handlers live at server/functions/ (the node test loads them from there
    and throws if the folder is missing)."""

    def test_handlers_exist_at_new_path(self):
        missing = [h for h in HANDLERS if not os.path.isfile(os.path.join(SERVER_FUNCS, *h.split("/")))]
        self.assertEqual(missing, [], "handlers missing under server/functions/: " + ", ".join(missing))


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
        self.files()
        self.assertEqual(worker_hits(self.dist), [], "dist/: " + WORKER_MSG)

    def test_file_count_is_required_plus_present_optional(self):
        # Tolerates the approved optional security.txt; the exact set is asserted by TestDeployAllowlist.
        present = [o for o in OPTIONAL if os.path.isfile(os.path.join(self.repo, "prototype", *o.split("/")))]
        expected = REQUIRED_COUNT + len(present)
        self.assertEqual(len(self.files()), expected, self.files())
        self.assertIn("dist/ built with %d files" % expected, self.build.stdout)

    def test_headers_still_ships(self):
        files = self.files()
        self.assertIn("_headers", files, "_headers (CSP and security headers) must still ship")
        with open(os.path.join(self.dist, "_headers"), "rb") as a, open(os.path.join(PROTO, "_headers"), "rb") as b:
            self.assertEqual(a.read(), b.read(), "dist/_headers must be byte-identical to prototype/_headers")


class TestGuardsCatchPlants(unittest.TestCase):
    """Each guard above fails on a planted case in a temp folder (nothing is planted in the repo)."""

    def setUp(self):
        self.t = tempfile.mkdtemp(prefix="otr-nofunc-plant-")
        self.addCleanup(shutil.rmtree, self.t, True)

    def touch(self, rel, text="x\n"):
        p = os.path.join(self.t, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)

    def test_clean_folder_has_no_hits(self):
        self.touch("index.html")
        self.assertEqual(worker_hits(self.t), [])
        self.assertEqual(wrangler_hits(self.t), [])
        self.assertEqual(root_functions_extra(self.t), [])

    def test_exact_allowlist_passes(self):
        for rel in TRIP_ALLOWLIST:
            self.touch("functions/" + rel)
        self.assertEqual(root_functions_extra(self.t), [])

    def test_extra_function_file_caught(self):
        for rel in TRIP_ALLOWLIST:
            self.touch("functions/" + rel)
        for extra in ("api/event.js", "_middleware.js", "api/trip-time/[id].js", "_lib/helper.ts", "_routes.json"):
            with self.subTest(extra=extra):
                self.touch("functions/" + extra)
                self.assertEqual(root_functions_extra(self.t), [extra])
                os.remove(os.path.join(self.t, "functions", *extra.split("/")))

    def test_missing_allowlisted_file_caught(self):
        self.touch("functions/api/trip-time.js")
        self.assertEqual(root_functions_extra(self.t), sorted("missing:" + f for f in TRIP_ALLOWLIST if f != "api/trip-time.js"))

    def test_symlink_in_functions_caught(self):
        for rel in TRIP_ALLOWLIST:
            self.touch("functions/" + rel)
        os.symlink(os.path.join(self.t, "elsewhere"), os.path.join(self.t, "functions", "api", "linked"))
        self.assertEqual(root_functions_extra(self.t), ["api/linked (symlink)"])

    def test_worker_file_caught(self):
        self.touch("_worker.js")
        self.assertEqual(worker_hits(self.t), ["_worker.js"])

    def test_worker_folder_caught(self):
        self.touch("_worker.js/index.js")
        self.assertIn("_worker.js", worker_hits(self.t))

    def test_worker_empty_folder_and_dangling_symlink_caught(self):
        os.makedirs(os.path.join(self.t, "a", "_worker.js"))
        self.assertEqual(worker_hits(self.t), ["a/_worker.js"])
        shutil.rmtree(os.path.join(self.t, "a"))
        os.symlink(os.path.join(self.t, "missing"), os.path.join(self.t, "_worker.js"))
        self.assertEqual(worker_hits(self.t), ["_worker.js"])

    def test_each_wrangler_name_caught_at_any_depth(self):
        for name in sorted(WRANGLER_NAMES):
            for rel in (name, "server/" + name, "prototype/sub/" + name):
                with self.subTest(rel=rel):
                    self.touch(rel)
                    self.assertEqual(wrangler_hits(self.t), [rel])
                    os.remove(os.path.join(self.t, *rel.split("/")))

    def test_wrangler_dot_folder_is_not_a_hit(self):
        # .wrangler/ (local cache, gitignored) is not a config file.
        self.touch(".wrangler/state.json")
        self.assertEqual(wrangler_hits(self.t), [])


if __name__ == "__main__":
    unittest.main()
