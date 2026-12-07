"""The Python step in .github/workflows/tests.yml must not pass on a thin, failed or skipped run (gate 11 Part C,
Security review r3 finding L; rules R38, R42, R65). Python 3 standard library only.
Run from the repo root:
    python3 -m unittest tests.test_ci_python_gate -v

Written test-first on Dec 7, 2026; it fails until the workflow change lands. Same two halves as test_ci_node_gate.py:
  1. Static: the Python step has a `run: |` block with `set -euo pipefail`, still runs the whole suite
     (`python3 -m unittest discover -s tests`), and holds one pass floor, `test "$<var>" -ge N`, with N = PY_FLOOR.
  2. Canary: the step's own shell text runs under bash with a stand-in `python3` on PATH that prints a synthetic
     unittest summary. Like real unittest, the stand-in writes the summary to stderr, so the step must capture stderr
     (`2>&1`). The stand-in exits 0 even for failing summaries, so only the step's own checks can stop it. The step must
     pass a clean run at the floor and fail on: one test below the floor, `FAILED (failures=1)`, `FAILED (errors=1)`,
     `OK (skipped=1)`, `OK (expected failures=1)`, no `Ran` line, no `OK` line, and Python 3.12's `NO TESTS RAN`.

PY_FLOOR is the number of Python tests once these Part C tests land (the Engineer's Part C change adds no Python
tests): discovery finds 397 tests on Dec 7, 2026 at this commit (`TestLoader().discover("tests").countTestCases()`).
Until the workflow change lands the run prints fewer (`Ran 382`), because the two Python-step classes error in
setUpClass on the one-line `run:`. A clean run of 397 passes and 396 fails, so the floor is exactly 397. A live check
makes sure the floor never exceeds the real count.
The floor is a minimum, not an exact count: adding Python tests needs no workflow change, losing any fails CI.

Security review r4, finding 7 (Dec 7, 2026; written test-first, fails until the workflow change lands): the whole-line
`OK` grep matches any bare `OK` in the captured output, so a test that prints `OK` plus an `OK (skipped=1)` summary
passed. The step must run unittest with `PYTHONUNBUFFERED=1` on the command (so stdout and stderr keep their order) and
require exactly one result line (`^(OK|FAILED|NO TESTS RAN)( \\(.*\\))?$`) before the `OK` grep and the floor. Canaries:
a stray `OK` above `OK (skipped=1)` fails; any two result lines fail; one clean `OK` at or above the floor passes.
These add 6 Python tests (5 here, 1 in test_correction_form.py), so PY_FLOOR rises from 397 to 403, the count
discovery finds at this commit; the workflow's floor line must read `test "$ran" -ge 403`.

Tech panel Part C review (Dec 7, 2026): findings 1 and 4 add 5 Python tests (4 in test_ci_node_gate.py, 1 in
test_correction_form.py), so PY_FLOOR rises from 403 to 408, the count discovery finds at this commit; the workflow's
floor line must read `test "$ran" -ge 408`.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_ci_node_gate import commands, step_run

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKFLOW = os.path.join(ROOT, ".github", "workflows", "tests.yml")
PY_FLOOR = 408  # Python tests after the tech panel Part C tests land (403 at cb7d8f6, plus 5), measured Dec 7, 2026
# What the step's one-result-line count matches (the regex the review asked for): unittest's last line.
RESULT_LINE = re.compile(r"^(OK|FAILED|NO TESTS RAN)( \(.*\))?$")


def unittest_output(ran, result="OK"):
    """A synthetic `python3 -m unittest -v` output: one line per test, the rule, 'Ran N tests in Xs', the result."""
    out = ["test_case_%d (tests.test_synthetic.TestSynthetic.test_case_%d) ... ok" % (i, i) for i in range(1, ran + 1)]
    out += ["", "-" * 70, "Ran %d test%s in 0.123s" % (ran, "" if ran == 1 else "s"), ""]
    if result is not None:
        out.append(result)
    return "\n".join(out) + "\n"


FAKE_PYTHON = """#!/bin/bash
# Stand-in for python3 (test only): prints a version, or writes the synthetic unittest output named by $OTR_FAKE_OUT to
# stderr (where unittest writes it), and exits 0 whatever the output says.
if [ "${1:-}" = "--version" ] || [ "${1:-}" = "-V" ]; then echo "Python 0.0.0-synthetic"; exit 0; fi
for a in "$@"; do
  if [ "$a" = "unittest" ]; then
    cat "$OTR_FAKE_OUT" >&2
    echo "unittest" >> "$OTR_FAKE_LOG"
    echo "PYTHONUNBUFFERED=${PYTHONUNBUFFERED:-unset}" >> "$OTR_FAKE_ENV"
    exit 0
  fi
done
echo "unexpected python3 call: $*" >&2
exit 2
"""


def python_step_run(text):
    return step_run(text, "Python tests")


class TestPythonStepStatic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as f:
            cls.script = python_step_run(f.read())
        cls.cmds = commands(cls.script)

    def test_pipefail_before_the_run(self):
        # R42: the output is piped (tee), so pipefail must be on before the unittest line.
        self.assertIn("set -euo pipefail", self.cmds)
        run = [i for i, c in enumerate(self.cmds) if "unittest" in c]
        self.assertTrue(run, "no unittest line")
        self.assertLess(self.cmds.index("set -euo pipefail"), run[0])

    def test_runs_the_whole_suite(self):
        # The floor only means something if discovery still covers every test file.
        self.assertTrue(any(re.search(r"\bpython3 -m unittest discover -s tests\b", c) for c in self.cmds), self.cmds)

    def test_one_pass_floor_at_the_current_count(self):
        floors = re.findall(r'test\s+"\$[A-Za-z_][A-Za-z0-9_]*"\s+-ge\s+([0-9]+)', self.script)
        self.assertEqual(floors, [str(PY_FLOOR)], "floor line(s): %r" % (floors,))

    def test_unbuffered_on_the_unittest_command(self):
        # Security r4 finding 7: without PYTHONUNBUFFERED=1 a test's stdout can land after unittest's stderr summary in
        # the captured file, so the order of lines can't be trusted. Set on the command itself, as an env prefix.
        run = [c for c in self.cmds if re.search(r"\bpython3 -m unittest\b", c)]
        self.assertEqual(len(run), 1, run)
        self.assertRegex(run[0], r"(^|\s)PYTHONUNBUFFERED=1\s+python3 -m unittest discover -s tests\b")


class TestPythonFloorMatchesSuite(unittest.TestCase):
    def test_floor_not_above_the_discovered_count(self):
        # Counts (does not run) every test the step would run, in a child Python, the way the step discovers them.
        r = subprocess.run([sys.executable, "-I", "-c",
                            "import unittest; print(unittest.TestLoader().discover('tests').countTestCases())"],
                           cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr[-400:])
        n = int(r.stdout.strip().splitlines()[-1])
        self.assertGreaterEqual(n, PY_FLOOR, "the suite has %d tests, below the floor %d: tests were lost" % (n, PY_FLOOR))


class TestPythonStepCanary(unittest.TestCase):
    """The step's shell text, run as GitHub runs it (bash -eo pipefail), with a stand-in python3."""

    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as f:
            cls.script = python_step_run(f.read())
        cls.bash = shutil.which("bash")

    def run_step(self, text):
        self.assertIsNotNone(self.bash, "bash not found")
        t = tempfile.mkdtemp(prefix="otr-pygate-")
        self.addCleanup(shutil.rmtree, t, True)
        bindir = os.path.join(t, "bin")
        os.makedirs(bindir)
        os.makedirs(os.path.join(t, "runner"))
        py = os.path.join(bindir, "python3")
        with open(py, "w", encoding="utf-8") as f:
            f.write(FAKE_PYTHON)
        os.chmod(py, 0o755)
        out_path = os.path.join(t, "unittest.out")
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(text)
        step = os.path.join(t, "step.sh")
        with open(step, "w", encoding="utf-8") as f:
            f.write(self.script)
        log = os.path.join(t, "python-calls.log")
        self.env_log = os.path.join(t, "python-env.log")
        env = {"PATH": bindir + os.pathsep + "/usr/bin:/bin", "RUNNER_TEMP": os.path.join(t, "runner"),
               "OTR_FAKE_OUT": out_path, "OTR_FAKE_LOG": log, "OTR_FAKE_ENV": self.env_log, "HOME": t, "LC_ALL": "C"}
        r = subprocess.run([self.bash, "--noprofile", "--norc", "-eo", "pipefail", step], cwd=t, env=env,
                           capture_output=True, text=True, timeout=60)
        return r, os.path.exists(log)

    def assert_fails(self, text, why):
        r, ran = self.run_step(text)
        self.assertTrue(ran, "the step never ran python3 -m unittest, so this proves nothing")
        self.assertNotEqual(r.returncode, 0, "the Python step passed on " + why)

    # --- the harness itself: a passing run must pass, or every 'fails' below proves nothing
    def test_output_self_check(self):
        o = unittest_output(2, "OK (skipped=1)")
        self.assertIn("\nRan 2 tests in 0.123s\n", o)
        self.assertTrue(o.endswith("\nOK (skipped=1)\n"))

    def test_clean_run_at_the_floor_passes(self):
        r, ran = self.run_step(unittest_output(PY_FLOOR))
        self.assertTrue(ran)
        self.assertEqual(r.returncode, 0, "a clean run of %d failed: %s" % (PY_FLOOR, (r.stderr or r.stdout)[-400:]))

    def test_larger_clean_run_passes(self):
        r, _ = self.run_step(unittest_output(PY_FLOOR + 300))
        self.assertEqual(r.returncode, 0, (r.stderr or r.stdout)[-400:])

    # --- the floor
    def test_one_below_the_floor_fails(self):
        self.assert_fails(unittest_output(PY_FLOOR - 1), "%d tests (floor is %d)" % (PY_FLOOR - 1, PY_FLOOR))

    def test_far_fewer_tests_fails(self):
        self.assert_fails(unittest_output(5), "a run of 5 tests")

    def test_no_tests_ran_fails(self):
        # Python 3.12+ prints this (and exits 5) when discovery finds nothing.
        self.assert_fails("\n" + "-" * 70 + "\nRan 0 tests in 0.000s\n\nNO TESTS RAN\n", "NO TESTS RAN")

    def test_summary_without_a_ran_line_fails(self):
        text = "\n".join(l for l in unittest_output(PY_FLOOR).splitlines() if not l.startswith("Ran ")) + "\n"
        self.assert_fails(text, "an output with no 'Ran N tests' line")

    # --- the result line
    def test_failed_run_fails(self):
        self.assert_fails(unittest_output(PY_FLOOR, "FAILED (failures=1)"), "FAILED (failures=1)")

    def test_errored_run_fails(self):
        self.assert_fails(unittest_output(PY_FLOOR, "FAILED (errors=1)"), "FAILED (errors=1)")

    def test_skipped_test_fails(self):
        # R38: a skipped test reports OK; the step must not accept it.
        self.assert_fails(unittest_output(PY_FLOOR, "OK (skipped=1)"), "OK (skipped=1)")

    def test_expected_failure_fails(self):
        self.assert_fails(unittest_output(PY_FLOOR, "OK (expected failures=1)"), "OK (expected failures=1)")

    def test_missing_ok_line_fails(self):
        self.assert_fails(unittest_output(PY_FLOOR, None), "an output with no result line")

    # --- exactly one result line (Security r4 finding 7): a whole-line `OK` grep alone matches a bare OK printed by a
    # test, so a skipped or failed run could still pass.
    def test_stray_ok_above_a_skipped_summary_fails(self):
        # (a) a test prints a bare OK on stdout; the real summary is OK (skipped=1).
        lines = unittest_output(PY_FLOOR, "OK (skipped=1)").splitlines()
        lines.insert(3, "OK")
        self.assertEqual(sum(1 for l in lines if RESULT_LINE.match(l)), 2, "harness: expected two result lines")
        self.assert_fails("\n".join(lines) + "\n", "a stray OK line above an OK (skipped=1) summary")

    def test_two_result_lines_fail(self):
        # (b) two result lines, whatever they say: the step can't tell which one is unittest's.
        for stray in ("OK", "FAILED (failures=1)", "NO TESTS RAN", "OK (skipped=1)"):
            with self.subTest(stray=stray):
                lines = unittest_output(PY_FLOOR).splitlines()
                lines.insert(5, stray)
                self.assertEqual(sum(1 for l in lines if RESULT_LINE.match(l)), 2, "harness: expected two result lines")
                self.assert_fails("\n".join(lines) + "\n", "two result lines (%s, then OK)" % stray)

    def test_single_ok_at_or_above_the_floor_passes(self):
        # (c) the passing shape: one result line, the bare OK, Ran >= floor. Text that merely contains OK mid-line is
        # not a result line and must not break a clean run.
        for ran in (PY_FLOOR, PY_FLOOR + 1):
            with self.subTest(ran=ran):
                lines = unittest_output(ran).splitlines()
                lines.insert(2, "status: OK for this case")
                self.assertEqual([l for l in lines if RESULT_LINE.match(l)], ["OK"], "harness: expected one OK line")
                r, called = self.run_step("\n".join(lines) + "\n")
                self.assertTrue(called)
                self.assertEqual(r.returncode, 0, "a clean run of %d failed: %s" % (ran, (r.stderr or r.stdout)[-400:]))

    def test_unbuffered_reaches_unittest(self):
        # The stand-in records the PYTHONUNBUFFERED it was started with.
        r, called = self.run_step(unittest_output(PY_FLOOR))
        self.assertTrue(called)
        with open(self.env_log, encoding="utf-8") as f:
            self.assertEqual(f.read().strip(), "PYTHONUNBUFFERED=1")


if __name__ == "__main__":
    unittest.main()
