"""Every headless Chrome launcher in tests/ and scripts/ must carry the host-resolver flag that blocks every host except 127.0.0.1.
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
