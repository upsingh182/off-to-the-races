"""The Node step in .github/workflows/tests.yml must not pass on a thin or partial run (tech panel gate 11 round 2,
finding 2; build security review round 2, F11B-14; proposed rule R65). Python 3 standard library only, no Node needed.
Run from the repo root:
    python3 -m unittest tests.test_ci_node_gate -v

Written test-first on Dec 6, 2026; it fails until the workflow change lands. Two halves:
  1. Static: the Node step's run block starts with `node --version` (after `set -euo pipefail`), keeps the
     `# pass` and `# fail 0` checks, and adds whole-line checks for `# skipped 0` and `# todo 0`.
  2. Canary: the step's own shell text runs under bash with a stand-in `node` on PATH that prints a synthetic TAP
     summary. The step must fail on the summary from an emptied test file, on any skipped, todo, failed or cancelled
     test, and on a total below the pass floor (88 since Part C); it must pass on a clean full run.

Gate 11 Part C (Dec 7, 2026, test-first; Security review r3 W-1 and W-2): the step also needs a whole-line
`# cancelled 0` (a cancelled test is neither passed nor failed, so the old checks let it through), and the pass floor
is the current Node test count, 88, not 80. Pinned two ways: a clean run of 88 passes and 87 fails (so the floor is
exactly 88), and the integer after `-ge` reads 88. Adding Node tests still passes the step; raising the floor (and
PASS_FLOOR here) with them is a convention, not enforced: no test here runs Node, so none can count Node tests.
88 measured Dec 7, 2026 with Node v24.18.1: `node --test --test-reporter=tap tests/*.node.test.js` printed `# tests 88`,
`# pass 88` (51 timeline tests plus 37 in usage_handler.node.test.js).

The emptied-file numbers are real: on Dec 6, 2026, Node v24 (`node --test --test-reporter=tap tests/*.node.test.js` on
a scratch copy) printed `# pass 52` and exited 0 with tests/usage_handler.node.test.js emptied (51 timeline tests plus
1 for the empty file), and `# tests 38` with tests/timeline.node.test.js emptied. The step at 88de70b passes the first.
The stand-in node exits 0 even for failing summaries, so only the step's own checks can stop it.

Tech panel Part C review, finding 1 (Dec 7, 2026; written test-first, fails until the workflow change lands): Node's
TAP reporter echoes a test file's stdout as `# <line>` diagnostics, so a test that prints `skipped 0` puts a whole line
`# skipped 0` in the stream, and the whole-line grep is satisfied while the real summary says `# skipped 1`. Measured
Dec 7, 2026 with VS Code's bundled Node v24.18.1 on a scratch file (never the repo): `console.log('skipped 0')` came
out as `# skipped 0` and `grep -Eqx '# skipped 0'` matched above a `# skipped 1` summary; a literal
`console.log('# skipped 0')` came out escaped as `# \# skipped 0`. Node's summary is 8 lines: `# tests`, `# suites`,
`# pass`, `# fail`, `# cancelled`, `# skipped`, `# todo`, `# duration_ms`. The step must count the six it checks
(`grep -Ec '^# (tests|pass|fail|cancelled|skipped|todo) [0-9]+$'` equal to 6) before the other greps; `# suites` and
`# duration_ms` are not counted. Canaries: a stray `# skipped 0` above `# skipped 1` fails, a stray `# todo 0` above
`# todo 1` fails, a clean real-shaped run (Subtest lines, YAML blocks, `# suites 4`, `# duration_ms`) passes.
"""
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKFLOW = os.path.join(ROOT, ".github", "workflows", "tests.yml")
PASS_FLOOR = 88            # W-2: the floor equals the current Node test count (was 80; tech panel r2 finding 2)
FULL_RUN_PASSES = 88       # Node tests after the round 3 tests land (84 at 88de70b, plus 4); still 88 on Dec 7
EMPTIED_USAGE_PASSES = 52  # measured, see the module docstring
EMPTIED_TIMELINE_TESTS = 38
# Finding 1: the count the step must make before its other greps (exactly one of each of these six summary lines).
SUMMARY_COUNT = """[ "$(grep -Ec '^# (tests|pass|fail|cancelled|skipped|todo) [0-9]+$' "$out")" -eq 6 ]"""


def node_step_run(text):
    """The `run: |` block of the step whose name starts with 'Node tests', dedented, as a string."""
    return step_run(text, "Node tests")


def step_run(text, name):
    """The `run: |` block of the step whose name starts with `name` (whole word), dedented, as a string. Small reader
    for the one shape this workflow uses (a list of steps, `- name:` then `run: |`), so no YAML library is needed."""
    lines = text.splitlines()
    start = None
    for i, l in enumerate(lines):
        if re.match(r"^\s*-\s+name:\s*" + re.escape(name) + r"\b", l):
            start = i
            break
    if start is None:
        raise AssertionError("no step named '%s ...' in tests.yml" % name)
    step_indent = len(lines[start]) - len(lines[start].lstrip())
    for j in range(start + 1, len(lines)):
        l = lines[j]
        if l.strip() and (len(l) - len(l.lstrip())) <= step_indent:
            raise AssertionError("the %s step has no `run: |` block" % name)
        m = re.match(r"^(\s*)run:\s*\|\s*$", l)
        if m:
            key_indent = len(m.group(1))
            body = []
            for k in range(j + 1, len(lines)):
                b = lines[k]
                if b.strip() and (len(b) - len(b.lstrip())) <= key_indent:
                    break
                body.append(b)
            while body and not body[-1].strip():
                body.pop()
            ind = min(len(b) - len(b.lstrip()) for b in body if b.strip())
            return "\n".join(b[ind:] for b in body) + "\n"
    raise AssertionError("the %s step has no `run: |` block" % name)


def commands(script):
    return [l.strip() for l in script.splitlines() if l.strip() and not l.strip().startswith("#")]


def tap(passed, failed=0, skipped=0, todo=0, cancelled=0, tests=None):
    """A synthetic TAP stream with node:test's summary lines (the format Node's tap reporter prints)."""
    n = tests if tests is not None else passed + failed + skipped + todo + cancelled
    out = ["TAP version 13"]
    i = 0
    for _ in range(passed):
        i += 1
        out.append("ok %d - synthetic case %d" % (i, i))
    for _ in range(failed):
        i += 1
        out.append("not ok %d - synthetic failing case %d" % (i, i))
    for _ in range(skipped):
        i += 1
        out.append("ok %d - synthetic case %d # SKIP" % (i, i))
    for _ in range(todo):
        i += 1
        out.append("ok %d - synthetic case %d # TODO" % (i, i))
    out.append("1..%d" % n)
    out += ["# tests %d" % n, "# suites 0", "# pass %d" % passed, "# fail %d" % failed, "# cancelled %d" % cancelled,
            "# skipped %d" % skipped, "# todo %d" % todo, "# duration_ms 1.5"]
    return "\n".join(out) + "\n"


def tap_with_stray(line, **counts):
    """tap(), with a line a test printed (echoed by Node as a `# ` diagnostic) above the summary."""
    lines = tap(**counts).splitlines()
    return "\n".join(lines[:1] + [line] + lines[1:]) + "\n"


def real_shaped_tap(passed, suites=4):
    """A clean run in the shape Node v24's tap reporter prints (measured Dec 7, 2026, v24.18.1): `# Subtest:` lines,
    indented YAML blocks with `duration_ms:`, the plan, then the 8 summary lines incl. `# suites` and `# duration_ms`."""
    out = ["TAP version 13"]
    for i in range(1, passed + 1):
        out += ["# Subtest: synthetic case %d" % i, "ok %d - synthetic case %d" % (i, i), "  ---",
                "  duration_ms: 0.5%d" % i, "  type: 'test'", "  ..."]
    out += ["1..%d" % passed, "# tests %d" % passed, "# suites %d" % suites, "# pass %d" % passed, "# fail 0",
            "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 312.456789"]
    return "\n".join(out) + "\n"


FAKE_NODE = """#!/bin/bash
# Stand-in for node (test only): prints a version, or the synthetic TAP file named by $OTR_FAKE_TAP, and exits 0.
if [ "${1:-}" = "--version" ]; then echo "v0.0.0-synthetic"; exit 0; fi
for a in "$@"; do
  if [ "$a" = "--test" ]; then cat "$OTR_FAKE_TAP"; echo "--test" >> "$OTR_FAKE_LOG"; exit 0; fi
done
echo "unexpected node call: $*" >&2
exit 2
"""


class TestNodeStepStatic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as f:
            cls.script = node_step_run(f.read())
        cls.cmds = commands(cls.script)

    def test_reader_self_check(self):
        y = ("jobs:\n  t:\n    steps:\n      - name: Python tests\n        run: echo py\n"
             "      - name: Node tests (x)\n        run: |\n          set -euo pipefail\n          # c\n          node --version\n\n"
             "      - name: Next\n        run: echo next\n")
        self.assertEqual(node_step_run(y), "set -euo pipefail\n# c\nnode --version\n")

    def test_node_version_is_the_first_command(self):
        # finding 1: the CI log shows which Node ran. `set -euo pipefail` (R42) may come first; nothing else may.
        rest = self.cmds[1:] if self.cmds and self.cmds[0] == "set -euo pipefail" else self.cmds
        self.assertTrue(rest and rest[0] == "node --version", "first command is %r" % (rest[:1],))

    def test_pipefail_before_the_pipe(self):
        self.assertIn("set -euo pipefail", self.cmds)
        tee = [i for i, c in enumerate(self.cmds) if "node --test" in c]
        self.assertTrue(tee, "no node --test line")
        self.assertLess(self.cmds.index("set -euo pipefail"), tee[0])

    def _grep_lines(self, needle):
        return [c for c in self.cmds if c.startswith("grep") and needle in c]

    def test_whole_line_checks_for_skipped_and_todo(self):
        for needle in ("# skipped 0", "# todo 0", "# fail 0", "# cancelled 0"):
            with self.subTest(line=needle):
                hits = self._grep_lines(needle)
                self.assertTrue(hits, "no grep for '%s'" % needle)
                # Whole line: -x, or ^...$ anchors, so '# skipped 01' or '# todo 0 x' can't match.
                self.assertTrue(any(re.search(r"\s-[A-Za-z]*x", h) or ("^" + needle + "$") in h for h in hits), hits)

    def test_pass_floor_is_the_current_node_test_count(self):
        # W-2: one `test "$pass" -ge N` line, N = the Node test count measured on Dec 7 (88).
        floors = re.findall(r'test\s+"\$pass"\s+-ge\s+([0-9]+)', self.script)
        self.assertEqual(floors, [str(PASS_FLOOR)], "pass floor line(s): %r" % (floors,))

    def test_summary_lines_counted_before_the_other_greps(self):
        # Finding 1: exactly one of each of the six summary lines, checked before any other grep reads them.
        self.assertEqual(self.cmds.count(SUMMARY_COUNT), 1, "missing or repeated: " + SUMMARY_COUNT)
        greps = [i for i, c in enumerate(self.cmds) if c.startswith("grep ")]
        self.assertTrue(greps, "no grep lines")
        self.assertLess(self.cmds.index(SUMMARY_COUNT), greps[0], "the count must come before the other greps")

    def test_still_requires_a_pass_line(self):
        self.assertTrue(any("# pass" in c for c in self.cmds), "the step no longer reads the # pass line")


class TestNodeStepCanary(unittest.TestCase):
    """The step's shell text, run as GitHub runs it (bash -eo pipefail), with a stand-in node that prints the TAP."""

    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as f:
            cls.script = node_step_run(f.read())
        cls.bash = shutil.which("bash")

    def run_step(self, tap_text):
        self.assertIsNotNone(self.bash, "bash not found")
        t = tempfile.mkdtemp(prefix="otr-nodegate-")
        self.addCleanup(shutil.rmtree, t, True)
        bindir = os.path.join(t, "bin")
        os.makedirs(bindir)
        os.makedirs(os.path.join(t, "runner"))
        node = os.path.join(bindir, "node")
        with open(node, "w", encoding="utf-8") as f:
            f.write(FAKE_NODE)
        os.chmod(node, 0o755)
        tap_path = os.path.join(t, "summary.tap")
        with open(tap_path, "w", encoding="utf-8") as f:
            f.write(tap_text)
        step = os.path.join(t, "step.sh")
        with open(step, "w", encoding="utf-8") as f:
            f.write(self.script)
        log = os.path.join(t, "node-calls.log")
        env = {"PATH": bindir + os.pathsep + "/usr/bin:/bin", "RUNNER_TEMP": os.path.join(t, "runner"),
               "OTR_FAKE_TAP": tap_path, "OTR_FAKE_LOG": log, "HOME": t, "LC_ALL": "C"}
        r = subprocess.run([self.bash, "--noprofile", "--norc", "-eo", "pipefail", step], cwd=t, env=env,
                           capture_output=True, text=True, timeout=60)
        ran_tests = os.path.exists(log)
        return r, ran_tests

    def assert_fails(self, tap_text, why):
        r, ran = self.run_step(tap_text)
        self.assertTrue(ran, "the step never called node --test, so this proves nothing")
        self.assertNotEqual(r.returncode, 0, "the Node step passed on " + why)

    # --- the harness itself: a passing run must pass, or every 'fails' below proves nothing
    def test_clean_full_run_passes(self):
        r, ran = self.run_step(tap(FULL_RUN_PASSES))
        self.assertTrue(ran)
        self.assertEqual(r.returncode, 0, "a clean run of %d failed: %s" % (FULL_RUN_PASSES, (r.stderr or r.stdout)[-400:]))

    def test_larger_clean_run_passes(self):
        r, _ = self.run_step(tap(400))
        self.assertEqual(r.returncode, 0, (r.stderr or r.stdout)[-400:])

    # --- the canary: an emptied test file
    def test_emptied_usage_handler_file_fails(self):
        self.assert_fails(tap(EMPTIED_USAGE_PASSES), "the summary of a run with usage_handler.node.test.js emptied (pass 52)")

    def test_emptied_timeline_file_fails(self):
        self.assert_fails(tap(EMPTIED_TIMELINE_TESTS), "the summary of a run with timeline.node.test.js emptied (pass 38)")

    def test_nothing_ran_fails(self):
        self.assert_fails(tap(0), "a run with no tests")

    def test_summary_without_a_pass_line_fails(self):
        # Catches `[ -n "$pass" ] && [ "$pass" -ge 80 ]`: under set -e a failing command that isn't last in an && list
        # doesn't stop the script, so a TAP stream with no '# pass' line would slip through.
        text = "\n".join(l for l in tap(FULL_RUN_PASSES).splitlines() if not l.startswith("# pass")) + "\n"
        self.assert_fails(text, "a summary with no '# pass' line")

    # --- the floor
    def test_one_below_the_floor_fails(self):
        # With test_clean_full_run_passes (88 passes), this pins the floor at exactly 88 (W-2).
        self.assert_fails(tap(PASS_FLOOR - 1), "%d passes (floor is %d)" % (PASS_FLOOR - 1, PASS_FLOOR))

    def test_old_floor_of_80_fails(self):
        self.assert_fails(tap(80), "80 passes (the old floor; now %d)" % PASS_FLOOR)

    # --- R65: 0 failed, 0 skipped, 0 todo (and nothing cancelled) on an otherwise full run
    def test_a_skipped_test_fails(self):
        self.assert_fails(tap(FULL_RUN_PASSES, skipped=1), "a full run with 1 skipped")

    def test_a_todo_test_fails(self):
        self.assert_fails(tap(FULL_RUN_PASSES, todo=1), "a full run with 1 todo")

    def test_a_failed_test_fails(self):
        self.assert_fails(tap(FULL_RUN_PASSES, failed=1), "a full run with 1 failed")

    def test_a_cancelled_test_fails(self):
        # W-1: '# cancelled 1' with every other count clean (88 passed, 0 failed, 0 skipped, 0 todo).
        self.assert_fails(tap(FULL_RUN_PASSES, cancelled=1), "a full run with 1 cancelled")

    def test_cancelled_line_must_be_present(self):
        # The cancelled check reads a whole line, so a summary with the line removed fails too.
        text = "\n".join(l for l in tap(FULL_RUN_PASSES).splitlines() if not l.startswith("# cancelled")) + "\n"
        self.assert_fails(text, "a summary with no '# cancelled' line")

    # --- finding 1: a line a test printed can't stand in for a summary line
    def test_stray_skipped_0_above_a_skipped_1_summary_fails(self):
        self.assert_fails(tap_with_stray("# skipped 0", passed=FULL_RUN_PASSES, skipped=1),
                          "a stray '# skipped 0' above a '# skipped 1' summary")

    def test_stray_todo_0_above_a_todo_1_summary_fails(self):
        self.assert_fails(tap_with_stray("# todo 0", passed=FULL_RUN_PASSES, todo=1),
                          "a stray '# todo 0' above a '# todo 1' summary")

    def test_clean_real_shaped_run_passes(self):
        # `# suites 4` and `# duration_ms` are in Node's summary but must not be counted; neither may the indented
        # `duration_ms:` YAML lines.
        r, ran = self.run_step(real_shaped_tap(FULL_RUN_PASSES))
        self.assertTrue(ran)
        self.assertEqual(r.returncode, 0, "a clean real-shaped run of %d failed: %s"
                         % (FULL_RUN_PASSES, (r.stderr or r.stdout)[-400:]))


if __name__ == "__main__":
    unittest.main()
