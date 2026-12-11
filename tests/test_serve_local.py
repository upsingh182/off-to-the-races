"""Quality B2: the local test server for the browser pages has a connection queue of 128 (python's default http.server has 5), binds
only to 127.0.0.1, and serves files. The docs and CI use it instead of `python3 -m http.server`."""
import os
import re
import sys
import threading
import unittest
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import serve_local  # noqa: E402


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as fh:
        return fh.read()


class TestServeLocal(unittest.TestCase):
    def test_queue_is_128_and_host_is_loopback(self):
        self.assertEqual(serve_local.Server.request_queue_size, 128)
        self.assertEqual(serve_local.HOST, "127.0.0.1")

    def test_serves_a_file_on_loopback_only(self):
        srv = serve_local.make(0, os.path.join(ROOT, "prototype"))
        try:
            self.assertEqual(srv.server_address[0], "127.0.0.1")
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            with urllib.request.urlopen("http://127.0.0.1:%d/index.html" % srv.server_address[1], timeout=10) as r:
                self.assertEqual(r.status, 200)
        finally:
            srv.shutdown()
            srv.server_close()

    def test_ci_and_docs_start_this_server_not_the_stock_one(self):
        self.assertIn("scripts/serve_local.py", read(".github", "workflows", "tests.yml"))
        self.assertNotIn("http.server 8765", read(".github", "workflows", "tests.yml"))
        for doc in (("tests", "README.md"), ("CLAUDE.md",)):
            text = read(*doc)
            self.assertIn("scripts/serve_local.py", text, doc)
            self.assertIsNone(re.search(r"python3 -m http\.server 8765", text), doc)


if __name__ == "__main__":
    unittest.main()
