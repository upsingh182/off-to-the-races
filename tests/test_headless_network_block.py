"""Every headless Chrome launcher in tests/ and scripts/ must carry the host-resolver flag, which blocks non-local host names (not raw IP addresses: a request to an IP literal is not stopped by it).
Launchers are found by parsing each Python file (ast), not by pattern."""
import ast
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
FLAG = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"


def launchers_missing_flag(source):
    """Line numbers of every list holding a --headless argument but not the exact network-block flag."""
    bad = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.List):
            strs = [e.value for e in node.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
            if any(s.startswith("--headless") for s in strs) and FLAG not in strs:
                bad.append(node.lineno)
    return bad


def workflow_launches_missing_flag(text):
    """Line numbers (of the first physical line) of every shell command in a workflow that holds --headless but not the exact flag.
    A command that ends a line with a backslash continues on the next line, so it is read as one command."""
    bad, cmd, first = [], [], 0
    for n, line in enumerate(text.splitlines(), 1):
        if not cmd:
            first = n
        if line.rstrip().endswith("\\"):
            cmd.append(line.rstrip()[:-1])
            continue
        cmd.append(line)
        joined = " ".join(cmd)
        if "--headless" in joined and FLAG not in joined:
            bad.append(first)
        cmd = []
    return bad


class HeadlessNetworkBlock(unittest.TestCase):
    def test_every_launcher_in_tests_and_scripts_blocks_non_local_hosts(self):
        files = sorted(list((ROOT / "tests").glob("*.py")) + list((ROOT / "scripts").glob("*.py")))
        self.assertTrue(files)
        found = 0
        for f in files:
            if f.name == pathlib.Path(__file__).name:
                continue
            src = f.read_text(encoding="utf-8")
            found += src.count("--headless")
            self.assertEqual(launchers_missing_flag(src), [], "headless launcher without the host-resolver flag in " + f.name)
            self.assertEqual(src.count("--headless"), src.count(FLAG), "launcher count differs from flag count in " + f.name)
        self.assertGreaterEqual(found, 2, "expected the known launchers to be found")

    def test_every_headless_launch_in_workflows_blocks_non_local_hosts(self):
        files = sorted(list((ROOT / ".github" / "workflows").glob("*.yml")) + list((ROOT / ".github" / "workflows").glob("*.yaml")))
        self.assertTrue(files)
        found = 0
        for f in files:
            src = f.read_text(encoding="utf-8")
            found += src.count("--headless")
            self.assertEqual(workflow_launches_missing_flag(src), [], "headless launch without the host-resolver flag in " + f.name)
        self.assertGreaterEqual(found, 1, "expected the workflow launch to be found")

    def test_negative_control_workflow_launch_without_flag_fails_by_name(self):
        planted = 'run: |\n  "$CHROME" --headless=new \\\n    --dump-dom http://127.0.0.1/ > out\n'
        self.assertEqual(workflow_launches_missing_flag(planted), [2])

    def test_negative_control_workflow_launch_with_flag_on_a_later_line_passes(self):
        ok = 'run: |\n  "$CHROME" --headless=new \\\n    "%s" \\\n    --dump-dom x\n' % FLAG
        self.assertEqual(workflow_launches_missing_flag(ok), [])

    def test_negative_control_launcher_without_flag_fails_by_name(self):
        planted = 'cmd = ["chrome", "--headless=new", "--dump-dom", "http://127.0.0.1/"]\n'
        self.assertEqual(launchers_missing_flag(planted), [1])

    def test_negative_control_launcher_with_flag_passes(self):
        ok = 'cmd = ["chrome", "--headless=new", "%s"]\n' % FLAG
        self.assertEqual(launchers_missing_flag(ok), [])

    def test_negative_control_wrong_flag_fails(self):
        planted = 'cmd = ["chrome", "--headless=new", "--host-resolver-rules=MAP * ~NOTFOUND"]\n'
        self.assertEqual(launchers_missing_flag(planted), [1])


if __name__ == "__main__":
    unittest.main()
