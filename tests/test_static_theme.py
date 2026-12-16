"""Round 9: the static pages (privacy.html, terms.html, 404.html) wear the site theme.
Cause of the bug: styles.css defines every colour token on `.root` and `.root[data-theme=...]`, and the static pages had neither, so every var() was
undefined (black on white). Fix: `<body class="root" data-theme="auto">` plus one same-origin file, theme.js, that copies the saved otr:theme onto the body.
Static part: every HTML file build_site.py ships gets the theme (the app page through app.js, the others through the body class and theme.js).
Browser part: headless Chrome (light and dark system setting) loads prototype/tests/static_theme.test.html, which checks the computed colours.
A planted failure (the body class removed) must make the browser part fail, so the check cannot pass by matching nothing."""
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_site  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import script_tags, start_tags, text_lines  # noqa: E402


def read(p):
    with open(p, encoding="utf-8") as fh:
        return fh.read()


def theme_problems(proto):
    """Names every shipped HTML page that does not get the theme."""
    out = []
    shipped = [r for r in build_site.REQUIRED + build_site.OPTIONAL if r.endswith(".html")]
    if "theme.js" not in build_site.REQUIRED:
        out.append("theme.js is not in build_site.REQUIRED")
    for rel in shipped:
        path = os.path.join(proto, rel)
        if not os.path.isfile(path):
            continue
        h = read(path)
        body = next(iter(start_tags(h, ("body",))), None)
        scripts = [a["src"] for a, _ in script_tags(h) if a.get("src")]
        if not body or "root" not in body.attrs.get("class", "").split() or body.attrs.get("data-theme") != "auto":
            out.append(rel + ": body lacks class root and data-theme=auto")
        elif rel != "index.html" and not any(s.lstrip("/") == "theme.js" for s in scripts):
            out.append(rel + ": no theme.js")
        elif rel == "index.html" and "app.js" not in scripts:
            out.append(rel + ": no app.js")
        if any("src" not in a for a, _ in script_tags(h)) or any(t.name == "style" or "style" in t.attrs for t in start_tags(h)):
            out.append(rel + ": inline script or style")
    return out


class TestStaticTheme(unittest.TestCase):
    def test_every_shipped_html_page_gets_the_theme(self):
        self.assertEqual(theme_problems(PROTO), [])

    def test_the_check_catches_planted_failures(self):
        with tempfile.TemporaryDirectory(prefix="otr-theme-") as tmp:
            for rel in build_site.REQUIRED + build_site.OPTIONAL:
                if rel.endswith(".html"):
                    shutil.copyfile(os.path.join(PROTO, rel), os.path.join(tmp, rel))
            self.assertEqual(theme_problems(tmp), [])
            p = os.path.join(tmp, "terms.html")
            t = read(p)
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace('<body class="root" data-theme="auto">', "<body>"))
            self.assertEqual(theme_problems(tmp), ["terms.html: body lacks class root and data-theme=auto"])
            p = os.path.join(tmp, "404.html")
            t = read(p)
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace('<script src="/theme.js"></script>', "<script>document.body.className='root'</script>"))
            self.assertIn("404.html: no theme.js", theme_problems(tmp))
            self.assertIn("404.html: inline script or style", theme_problems(tmp))
            # Controls: a theme.js load that is only inside a comment does not count; a style attribute is caught.
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace('<script src="/theme.js"></script>', '<!-- <script src="/theme.js"></script> -->'))
            self.assertIn("404.html: no theme.js", theme_problems(tmp))
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace("<p", '<p style="color:red"', 1))
            self.assertIn("404.html: inline script or style", theme_problems(tmp))
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace("<head>", "<head><STYLE>p{}</STYLE>", 1))
            self.assertIn("404.html: inline script or style", theme_problems(tmp))

    def test_theme_js_is_shipped_and_only_reads(self):
        self.assertIn("theme.js", build_site.REQUIRED)
        js = read(os.path.join(PROTO, "theme.js"))
        self.assertIn('getItem("otr:theme")', js)
        for bad in ("setItem", "removeItem", "fetch", "XMLHttpRequest", "innerHTML", "eval(", "document.write", "cookie"):
            self.assertNotIn(bad, js, bad)

    def test_csp_is_unchanged_on_the_static_pages(self):
        for page in ("privacy.html", "terms.html", "404.html"):
            metas = [t for t in start_tags(read(os.path.join(PROTO, page)), ("meta",)) if t.attrs.get("http-equiv") == "Content-Security-Policy" and t.attrs.get("content")]
            self.assertEqual(len(metas), 1, page + ": expected one policy meta")
            csp = metas[0].attrs["content"]
            self.assertIn("script-src 'self';", csp)
            self.assertIn("style-src 'self';", csp)
            self.assertNotIn("unsafe", csp)

    def test_dist_carries_theme_js(self):
        with tempfile.TemporaryDirectory(prefix="otr-theme-") as tmp:
            for d in ("prototype", "scripts"):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(tmp, d))
            r = subprocess.run([sys.executable, "-I", os.path.join(tmp, "scripts", "build_site.py")], cwd=tmp, capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertTrue(os.path.isfile(os.path.join(tmp, "dist", "theme.js")))


PATH_REPLACE = re.compile(r"""\.replace\(\s*["'][^"']*(?:/|\.html|\.js|://)[^"']*["']""")


class TestNoPartialPathReplace(unittest.TestCase):
    """A string .replace on a path or URL changes only the first match (CodeQL js/incomplete-sanitization). Paths and labels are built from a list of names."""

    def test_no_string_replace_on_a_path_or_url_in_js(self):
        bad = []
        for d, dirs, files in os.walk(PROTO):
            dirs[:] = [x for x in dirs if x != "data"]
            for f in files:
                if f.endswith(".js"):
                    for n, line in enumerate(read(os.path.join(d, f)).splitlines(), 1):
                        if PATH_REPLACE.search(line):
                            bad.append("%s:%d" % (os.path.relpath(os.path.join(d, f), ROOT), n))
        self.assertEqual(bad, [])

    def test_the_scan_catches_planted_cases(self):
        for planted in ('page.replace("../", "")', "x.replace('.html', '')", 'u.replace("https://", "")'):
            self.assertTrue(PATH_REPLACE.search(planted), planted)
        self.assertFalse(PATH_REPLACE.search('p.replace("$", "")'))


def find_chrome():
    for c in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(c):
            return c
    for name in ("google-chrome", "chromium", "chromium-browser", "google-chrome-stable"):
        p = shutil.which(name)
        if p:
            return p
    return None


SAMPLE_TOOL = "/usr/bin/sample"  # macOS only


def sample_text(pid, tool=None, lines=40):
    """Diagnostics only: the first `lines` lines of `sample <pid> 3` for a stalled browser, or a short note saying why there are none.
    Never raises and never changes whether a test passes: the caller is already failing."""
    tool = SAMPLE_TOOL if tool is None else tool
    try:
        if not os.path.exists(tool):
            return "(no sample tool on this system)"
        done = subprocess.run([tool, str(int(pid)), "3"], capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
        return "\n".join((done.stdout or done.stderr or "(empty)").splitlines()[:lines])
    except Exception as exc:  # noqa: BLE001 - a diagnostic must not mask the real failure
        return "(sample failed: %s)" % type(exc).__name__


def run_chrome(cmd, env, requests_seen, timeout=120, sample_tool=None):
    """Runs Chrome and returns its stdout (the dumped page). The signal that the run is over is the process exiting.
    Chrome's stderr is kept: if Chrome does not exit in time it is killed with its helpers and the failure says whether the page
    was ever requested (a launch that stalls before loading the page is a browser or operating-system stall, not a page problem)
    and what Chrome wrote to stderr. There is no retry."""
    with tempfile.TemporaryFile("w+") as out, tempfile.TemporaryFile("w+") as err:
        proc = subprocess.Popen(cmd, stdout=out, stderr=err, text=True, env=env, start_new_session=True)
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            asked = requests_seen()
            stack = sample_text(proc.pid, sample_tool)  # before the kill, while the process still exists
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                proc.kill()
            proc.wait()
            err.seek(0)
            raise AssertionError("Chrome did not exit within %d s; the page was %s; Chrome stderr (last 2000 characters): %s; sample of the browser process (first 40 lines): %s"
                                 % (timeout, "requested %d time(s)" % asked if asked else "never requested", err.read()[-2000:] or "(empty)", stack))
        out.seek(0)
        dom = out.read()
        # A non-zero exit after the whole page was dumped is Chrome's own shutdown watchdog (seen under load: "Teardown watchdog
        # expired", exit code 2) and does not change what the page printed; the RESULT checks below still decide. With no
        # complete dump, the exit code and stderr are the failure.
        if proc.returncode != 0 and "</html>" not in dom:
            err.seek(0)
            raise AssertionError("Chrome exited with code %d without a complete page dump; stderr (last 2000 characters): %s" % (proc.returncode, err.read()[-2000:] or "(empty)"))
        return dom


def browser(directory, system):
    """Runs prototype/tests/static_theme.test.html in headless Chrome with a light or dark system setting; returns (RESULT line, FAIL lines)."""
    chrome = find_chrome()
    if not chrome:
        raise AssertionError("No Chrome or Chromium found: the browser check fails closed")
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
    import serve_local
    srv = serve_local.make(0, directory)
    port = srv.server_address[1]
    import threading
    connections = []
    real_finish = srv.finish_request

    def counting_finish(request, client_address):
        connections.append(client_address)
        return real_finish(request, client_address)
    srv.finish_request = counting_finish
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        with tempfile.TemporaryDirectory(prefix="otr-chrome-") as prof:  # a fresh profile for every run
            # Blink's preferredColorScheme: 0 is dark, 1 is light (checked against this Chrome).
            q = "?system=dark" if system == "dark" else ""
            # The host-resolver flag blocks non-local host names (not raw IP addresses). Same flags as the CI browser step (.github/workflows/tests.yml), plus the dark/light setting and the 20 s virtual-time budget.
            cmd = [chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
                   "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--user-data-dir=" + prof,
                   "--disable-component-update", "--disable-sync", "--disable-extensions", "--no-default-browser-check",
                   "--blink-settings=preferredColorScheme=" + ("0" if system == "dark" else "1"), "--virtual-time-budget=20000", "--dump-dom",
                   "http://127.0.0.1:%d/tests/static_theme.test.html%s" % (port, q)]
            env = dict(os.environ, TZ="America/Vancouver")
            dom = run_chrome(cmd, env, lambda: len(connections))
    finally:
        srv.shutdown()
        srv.server_close()
    return [ln for ln in text_lines(dom) if ln.startswith("RESULT:")], [ln for ln in text_lines(dom) if ln.startswith("FAIL ")]


class TestChromeRunner(unittest.TestCase):
    """Negative controls for run_chrome, with a stand-in program (no browser, no network)."""

    def test_a_run_that_never_exits_fails_by_name_with_stderr_and_page_state(self):
        cmd = [sys.executable, "-c", "import sys, time; sys.stderr.write('planted-stderr-marker'); sys.stderr.flush(); time.sleep(60)"]
        with self.assertRaises(AssertionError) as ctx:
            run_chrome(cmd, dict(os.environ), lambda: 0, timeout=2)
        msg = str(ctx.exception)
        self.assertIn("Chrome did not exit within 2 s", msg)
        self.assertIn("never requested", msg)
        self.assertIn("planted-stderr-marker", msg)

    def test_a_stall_adds_the_first_40_lines_of_a_sample_taken_before_the_kill(self):
        # Stand-in sample tool: prints 60 lines and whether the target pid is still alive when it runs.
        tool_dir = tempfile.mkdtemp(prefix="otr-sample-")
        self.addCleanup(shutil.rmtree, tool_dir, True)
        tool = os.path.join(tool_dir, "sample")
        with open(tool, "w") as fh:
            fh.write("#!%s\nimport os, sys\n"
                     "try:\n    os.kill(int(sys.argv[1]), 0); alive = 'alive'\nexcept OSError:\n    alive = 'gone'\n"
                     "print('planted-pid-' + alive + '-arg3=' + sys.argv[2])\n"
                     "for i in range(1, 60):\n    print('planted-line-%%d' %% i)\n" % sys.executable)
        os.chmod(tool, 0o700)
        cmd = [sys.executable, "-c", "import time; time.sleep(60)"]
        with self.assertRaises(AssertionError) as ctx:
            run_chrome(cmd, dict(os.environ), lambda: 0, timeout=2, sample_tool=tool)
        msg = str(ctx.exception)
        self.assertIn("Chrome did not exit within 2 s", msg)
        self.assertIn("planted-pid-alive-arg3=3", msg)
        self.assertIn("planted-line-39", msg)
        self.assertNotIn("planted-line-40", msg)

    def test_a_broken_or_missing_sample_tool_does_not_change_the_failure(self):
        cmd = [sys.executable, "-c", "import time; time.sleep(60)"]
        for tool in ("/nonexistent/sample", "/usr/bin/false"):
            with self.subTest(tool=tool):
                with self.assertRaises(AssertionError) as ctx:
                    run_chrome(cmd, dict(os.environ), lambda: 0, timeout=2, sample_tool=tool)
                self.assertIn("Chrome did not exit within 2 s; the page was never requested", str(ctx.exception))

    def test_a_failed_exit_fails_by_name_with_stderr(self):
        cmd = [sys.executable, "-c", "import sys; sys.stderr.write('planted-exit-marker'); sys.exit(3)"]
        with self.assertRaises(AssertionError) as ctx:
            run_chrome(cmd, dict(os.environ), lambda: 1, timeout=20)
        self.assertIn("exited with code 3 without a complete page dump", str(ctx.exception))
        self.assertIn("planted-exit-marker", str(ctx.exception))

    def test_a_failed_exit_after_a_complete_dump_still_returns_stdout(self):
        cmd = [sys.executable, "-c", "print('<html>dom</html>'); import sys; sys.exit(2)"]
        self.assertIn("</html>", run_chrome(cmd, dict(os.environ), lambda: 1, timeout=20))

    def test_a_clean_exit_returns_stdout(self):
        self.assertEqual(run_chrome([sys.executable, "-c", "print('dom-text')"], dict(os.environ), lambda: 1, timeout=20).strip(), "dom-text")


class TestStaticThemeInBrowser(unittest.TestCase):
    def test_light_system(self):
        res, fails = browser(PROTO, "light")
        self.assertEqual(fails, [])
        self.assertEqual(res, ["RESULT: 67 passed, 0 failed, 0 skipped"])

    def test_dark_system(self):
        res, fails = browser(PROTO, "dark")
        self.assertEqual(fails, [])
        self.assertEqual(res, ["RESULT: 67 passed, 0 failed, 0 skipped"])

    def test_planted_failure_is_caught(self):
        with tempfile.TemporaryDirectory(prefix="otr-theme-") as tmp:
            shutil.copytree(PROTO, os.path.join(tmp, "p"))
            p = os.path.join(tmp, "p", "privacy.html")
            t = read(p)
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(t.replace('<body class="root" data-theme="auto">', "<body>"))
            res, fails = browser(os.path.join(tmp, "p"), "dark")
            self.assertTrue(any(f.startswith("FAIL privacy_dark_systemdark_background") for f in fails), fails)
            self.assertTrue(res and ", 0 failed," not in res[0], res)

    def test_a_late_unfinished_fade_is_caught(self):
        # Negative control for the old flake: theme.js that applies the saved setting after the page has been styled and lets the 0.3 s fade run.
        with tempfile.TemporaryDirectory(prefix="otr-theme-") as tmp:
            shutil.copytree(PROTO, os.path.join(tmp, "p"))
            with open(os.path.join(tmp, "p", "theme.js"), "w", encoding="utf-8") as fh:
                fh.write('window.setTimeout(function () { var v = window.localStorage.getItem("otr:theme");'
                         ' if (v === "light" || v === "dark") document.body.setAttribute("data-theme", v); }, 150);\n')
            res, fails = browser(os.path.join(tmp, "p"), "light")
            self.assertTrue(any(f.startswith("FAIL privacy_dark_systemlight_") for f in fails), fails)


if __name__ == "__main__":
    unittest.main()
