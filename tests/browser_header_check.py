#!/usr/bin/env python3
"""Real-browser check of amended S2 plus A5 (S12, condition C5, rule R62 proposed). Python 3 standard library only.

A fake request with hand-set headers can't prove what a browser sends (tech panel round 1, finding 1). This file runs
a small test server on 127.0.0.1 that serves prototype/ and answers POST /api/event and POST /api/report the way
server/functions/_lib/handle.js decides the header part: 204 when Origin equals the request's own origin and Sec-Fetch-Site
is same-origin, otherwise 403. For each POST it keeps only pass/fail counts. It never stores, prints or logs a header
value, a body or an address.

The page prototype/tests/header_check.html loads the real config.js and send.js, calls OTR_USAGE.track and
OTR_USAGE.report, reads the counts back, and prints one line:
    RESULT: N passed, M failed, K skipped

Run from the repo root (needs Google Chrome or Chromium; no Node):
    python3 tests/browser_header_check.py            # starts the server, runs headless Chrome, prints the RESULT line
    python3 tests/browser_header_check.py --serve 8766   # server only; open http://127.0.0.1:8766/tests/header_check.html
Exit code 0 only when the line is "RESULT: <at least 1> passed, 0 failed, 0 skipped" (R34).

Chrome runs with a temporary profile (removed afterwards), background networking off, the sandbox on, and the page
on 127.0.0.1 only (R34). A loopback http origin is "potentially trustworthy", so Chrome sends Sec-Fetch-Site to it.
"""
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
PAGE = "/tests/header_check.html"
API = {"/api/event": "event", "/api/report": "report", "/__control/no-referrer": "control"}
MAX_BODY = 256
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import elements, text_lines, text_of  # noqa: E402

RESULT_RE = re.compile(r"RESULT: [1-9][0-9]* passed, 0 failed, 0 skipped")


class Tally:
    """Pass/fail counts only. Nothing else from a request is kept."""

    def __init__(self):
        self.lock = threading.Lock()
        self.reset()

    def reset(self):
        with self.lock:
            self.counts = {k: {"posts": 0, "origin_ok": 0, "site_ok": 0, "answered_204": 0} for k in API.values()}
            self.next_report_status = None

    def add(self, kind, origin_ok, site_ok, status):
        with self.lock:
            c = self.counts[kind]
            c["posts"] += 1
            c["origin_ok"] += int(bool(origin_ok))
            c["site_ok"] += int(bool(site_ok))
            c["answered_204"] += int(status == 204)

    def snapshot(self):
        with self.lock:
            return json.loads(json.dumps(self.counts))


def make_handler(tally):
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=PROTO, **kw)

        def log_message(self, fmt, *args):  # no request log: it would hold paths and an address
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def reply(self, status, body=b"", ctype=None):
            self.send_response(status)
            if ctype:
                self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if body:
                self.wfile.write(body)

        def do_GET(self):
            u = urllib.parse.urlsplit(self.path)
            if u.path == "/__header_check/result":
                return self.reply(200, json.dumps(tally.snapshot()).encode(), "application/json")
            if u.path == "/__header_check/next-report":
                q = urllib.parse.parse_qs(u.query)
                code = q.get("status", [""])[0]
                if code not in ("204", "403", "503"):
                    return self.reply(400)
                with tally.lock:
                    tally.next_report_status = int(code)
                return self.reply(204)
            if u.path.startswith("/__") or u.path.startswith("/api/"):
                return self.reply(404)
            return super().do_GET()

        def do_POST(self):
            u = urllib.parse.urlsplit(self.path)
            kind = API.get(u.path)
            length = self.headers.get("Content-Length") or "0"
            n = int(length) if length.isdigit() else 0
            if n:
                self.rfile.read(min(n, MAX_BODY + 1))
            if kind is None or u.query:
                return self.reply(404)
            # The same comparison handle.js makes: Origin equals the request's own origin (scheme + Host).
            own = "http://" + (self.headers.get("Host") or "")
            origin_ok = self.headers.get("Origin") == own
            site_ok = self.headers.get("Sec-Fetch-Site") == "same-origin"
            status = 204 if origin_ok and site_ok else 403
            if kind == "report":
                with tally.lock:
                    forced, tally.next_report_status = tally.next_report_status, None
                if forced is not None:
                    status = forced
            tally.add(kind, origin_ok, site_ok, status)
            return self.reply(status)

        def do_OPTIONS(self):
            self.reply(405)

    return Handler


def start_server(port=0):
    """Starts the server on 127.0.0.1 in a background thread. Returns (server, tally)."""
    tally = Tally()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), make_handler(tally))
    t = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    t.start()
    return srv, tally


def find_chrome():
    for c in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):
        if os.path.exists(c):
            return c
    for name in ("google-chrome", "chromium", "chromium-browser", "google-chrome-stable"):
        p = shutil.which(name)
        if p:
            return p
    return None


def result_lines(dom):
    return [ln for ln in text_lines(dom) if ln.startswith("RESULT:")]


def run_browser(timeout=90):
    chrome = find_chrome()
    if not chrome:
        print("No Chrome or Chromium found: the header check can't run (fails closed, R38)")
        return 1
    srv, tally = start_server(0)
    port = srv.server_address[1]
    profile = tempfile.mkdtemp(prefix="otr-hdr-chrome-")
    try:
        cmd = [chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
               "--user-data-dir=" + profile, "--disable-component-update", "--disable-sync", "--disable-extensions",
               "--no-default-browser-check", "--virtual-time-budget=20000", "--dump-dom",
               "http://127.0.0.1:%d%s" % (port, PAGE)]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        lines = result_lines(p.stdout)
        for el in elements(p.stdout, "p"):
            if text_of(el.inner).startswith("INFO: "):
                print(text_of(el.inner))
        for el in elements(p.stdout, "li"):
            if text_of(el.inner).startswith("FAIL "):
                print(text_of(el.inner))
        for line in lines:
            print(line)
        if len(lines) != 1:
            print("expected exactly one RESULT line, found %d" % len(lines))
            return 1
        # Cross-check the page against the server's own counts, so the page can't pass by itself.
        c = tally.snapshot()
        ev, rep = c["event"], c["report"]
        server_ok = (ev["posts"] >= 1 and ev["origin_ok"] == ev["posts"] and ev["site_ok"] == ev["posts"]
                     and rep["posts"] >= 1 and rep["origin_ok"] == rep["posts"] and rep["site_ok"] == rep["posts"])
        if RESULT_RE.fullmatch(lines[0]) and not server_ok:
            print("server counts disagree with the page (posts and header passes differ): failing")
            return 1
        return 0 if RESULT_RE.fullmatch(lines[0]) else 1
    finally:
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(profile, ignore_errors=True)


def main(argv):
    if len(argv) >= 2 and argv[0] == "--serve":
        port = int(argv[1])
        srv, _ = start_server(port)
        print("serving prototype/ on http://127.0.0.1:%d%s (Ctrl-C to stop)" % (port, PAGE))
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            srv.shutdown()
        return 0
    return run_browser()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
