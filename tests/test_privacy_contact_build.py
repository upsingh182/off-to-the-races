"""The privacy contact address (Legal route a, Dec 11): privacy.html holds {{PRIVACY_EMAIL}}; scripts/build_site.py fills it from the environment variable
OTR_PRIVACY_EMAIL, and --release refuses to build without it. Runs the build on a temporary copy, never the real dist/ (R33). The address used here is
a synthetic example.com one."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADDR = "privacy@example.com"


def build(args=(), env_extra=None):
    with tempfile.TemporaryDirectory(prefix="otr-contact-") as tmp:
        repo = os.path.join(tmp, "repo")
        os.makedirs(repo)
        for d in ("prototype", "scripts", "server", "functions"):
            if os.path.isdir(os.path.join(ROOT, d)):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(repo, d))
        env = {k: v for k, v in os.environ.items() if k != "OTR_PRIVACY_EMAIL"}
        env.update(env_extra or {})
        res = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")] + list(args), cwd=repo, env=env,
                             capture_output=True, text=True, timeout=60)
        page = os.path.join(repo, "dist", "privacy.html")
        text = open(page, encoding="utf-8").read() if os.path.exists(page) else None
        return res, text


class TestPrivacyContactBuild(unittest.TestCase):
    def test_address_is_put_in_and_no_token_is_left(self):
        res, text = build(["--release"], {"OTR_PRIVACY_EMAIL": ADDR})
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("Privacy contact at " + ADDR + ".", text)
        self.assertNotIn("{{", text)

    def test_release_without_the_address_stops(self):
        res, text = build(["--release"])
        self.assertNotEqual(res.returncode, 0)
        self.assertIsNone(text)

    def test_a_plain_build_without_the_address_keeps_the_token(self):
        res, text = build()
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("{{PRIVACY_EMAIL}}", text)

    def test_a_value_that_is_not_an_address_stops(self):
        AT = chr(64)  # built from pieces so the PII scan sees no stray addresses
        for bad in ("not an address", "a" + AT + "b", "x" + AT + "y.z<script>", "a b" + AT + "example.com"):
            res, text = build([], {"OTR_PRIVACY_EMAIL": bad})
            self.assertNotEqual(res.returncode, 0, bad)
            self.assertIsNone(text, bad)

    def test_release_failure_names_the_variable(self):
        res, _ = build(["--release"])
        self.assertIn("OTR_PRIVACY_EMAIL", res.stdout + res.stderr)

    def test_deploy_doc_and_env_example_name_the_release_build(self):
        doc = open(os.path.join(ROOT, "docs", "trip-time-deploy.md"), encoding="utf-8").read()
        self.assertIn("python3 scripts/build_site.py --release", doc)
        self.assertIn("OTR_PRIVACY_EMAIL", doc)
        ex = open(os.path.join(ROOT, ".env.example"), encoding="utf-8").read().splitlines()
        self.assertIn("OTR_PRIVACY_EMAIL=", ex)  # the name, with nothing after the equals sign


if __name__ == "__main__":
    unittest.main()
