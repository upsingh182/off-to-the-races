"""The Python test step must not pass by skipping (tech panel gate 10 round 2, N4; rule R38).

A skipped test reports OK, so `python3 -m unittest discover -s tests` can be green while a check never ran
(TestGitleaksConfig.test_parses_and_env_rule_behaves skipped on Python < 3.11, where tomllib is missing).

This test runs every other test module in a child Python with tomllib made unimportable, which is what an
older interpreter looks like, and fails if any test was skipped. A test that needs tomllib must either work
without it or fail with a reason; it must never skip. The child excludes this file, so it can't recurse.
Run from the repo root:
    python3 -m unittest tests.test_no_skips -v
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

TESTS = os.path.dirname(os.path.abspath(__file__))
SELF = os.path.basename(__file__)

CHILD = r"""
import json, os, sys, unittest
sys.modules["tomllib"] = None  # import tomllib now raises ImportError, as on Python < 3.11
tests_dir, out_path, self_name = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, tests_dir)
loader = unittest.TestLoader()
suite = unittest.TestSuite()
for fn in sorted(os.listdir(tests_dir)):
    if fn.startswith("test_") and fn.endswith(".py") and fn != self_name:
        suite.addTests(loader.loadTestsFromName(fn[:-3]))
with open(os.devnull, "w") as sink:
    res = unittest.TextTestRunner(stream=sink, verbosity=0).run(suite)
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump({
        "run": res.testsRun,
        "skipped": [[t.id(), reason] for t, reason in res.skipped],
        "expected_failures": [t.id() for t, _ in res.expectedFailures],
        "load_errors": [t.id() for t, _ in res.errors if "_FailedTest" in type(t).__name__],
    }, fh)
"""


class TestNoSkippedTests(unittest.TestCase):
    def test_no_test_skips_even_without_tomllib(self):
        with tempfile.TemporaryDirectory(prefix="otr-noskip-") as tmp:
            out = os.path.join(tmp, "result.json")
            r = subprocess.run([sys.executable, "-c", CHILD, TESTS, out, SELF],
                               capture_output=True, text=True, timeout=300)
            self.assertTrue(os.path.exists(out), "child run wrote no result: " + (r.stderr or r.stdout)[-800:])
            with open(out, encoding="utf-8") as fh:
                res = json.load(fh)
        self.assertEqual(res["load_errors"], [], "a test module failed to import without tomllib")
        self.assertGreater(res["run"], 100, "too few tests ran in the child; discovery broke")
        self.assertEqual(res["skipped"], [], "skipped tests count as passes in the Python step (R38); make them run or fail")
        self.assertEqual(res["expected_failures"], [], "expectedFailure also hides a check")


if __name__ == "__main__":
    unittest.main()
