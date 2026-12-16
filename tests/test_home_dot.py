"""Desktop home page: the running dot and its route stay inside the window and above the footer.
Cause of the bug: the home drawing was a fixed 900 px tall SVG (viewBox 0 0 1280 900, slice, top-aligned), so on a wide window it scaled
up and the dot ran under the footer and below the window; the home page does not scroll, so it was never seen.
Browser part: headless Chrome at each common desktop size loads prototype/tests/home_dot.test.html (the real home page in a full-window frame)
and samples the dot along its whole path. Negative control: the old drawing size put back must fail by name at 1512x820."""
import os
import shutil
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import text_lines  # noqa: E402
from test_static_theme import find_chrome, run_chrome  # noqa: E402
import serve_local  # noqa: E402

SIZES = [(1024, 768), (1280, 800), (1440, 900), (1512, 820), (1920, 1080)]


def browser(directory, width, height, system="light"):
    chrome = find_chrome()
    if not chrome:
        raise AssertionError("No Chrome or Chromium found: the browser check fails closed")
    srv = serve_local.make(0, directory)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        with tempfile.TemporaryDirectory(prefix="otr-chrome-") as prof:
            cmd = [chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
                   "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--user-data-dir=" + prof,
                   "--disable-component-update", "--disable-sync", "--disable-extensions", "--no-default-browser-check",
                   "--blink-settings=preferredColorScheme=" + ("0" if system == "dark" else "1"),
                   "--window-size=2000,1400", "--virtual-time-budget=20000", "--dump-dom",
                   "http://127.0.0.1:%d/tests/home_dot.test.html#%dx%d" % (port, width, height)]
            dom = run_chrome(cmd, dict(os.environ, TZ="America/Vancouver"), lambda: 0)
    finally:
        srv.shutdown()
        srv.server_close()
    lines = text_lines(dom)
    return [l for l in lines if l.startswith("RESULT:")], [l for l in lines if l.startswith("FAIL ")]


class TestHomeDot(unittest.TestCase):
    def test_dot_visible_at_common_desktop_sizes(self):
        for system in ("light", "dark"):
            for w, h in SIZES:
                res, fails = browser(PROTO, w, h, system)
                self.assertEqual(fails, [], "%s %dx%d" % (system, w, h))
                self.assertEqual(res, ["RESULT: 6 passed, 0 failed, 0 skipped"], "%s %dx%d" % (system, w, h))

    def test_old_drawing_size_is_caught(self):
        with tempfile.TemporaryDirectory(prefix="otr-dot-") as tmp:
            shutil.copytree(PROTO, os.path.join(tmp, "p"))
            p = os.path.join(tmp, "p", "app.js")
            old = 'height: "100%", viewBox: "0 0 1280 900", preserveAspectRatio: "xMidYMax slice"'
            with open(p, encoding="utf-8") as fh:
                t = fh.read()
            self.assertIn(old, t)  # the control must really put the old drawing back
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace(old, 'height: 900, viewBox: "0 0 1280 900", preserveAspectRatio: "xMidYMin slice"'))
            res, fails = browser(os.path.join(tmp, "p"), 1512, 820)
            self.assertTrue(any(f.startswith("FAIL dot_above_footer_1512x820") for f in fails), fails)


if __name__ == "__main__":
    unittest.main()
