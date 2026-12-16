"""Gate 11 launch prep, written test-first (Quality). Static and build checks; Python 3 standard library only.
Run from the repo root:
    python3 -m unittest tests.test_launch_prep -v

What each group pins down (finding and requirement ids from the gate 11 launch checklist and the feature
security requirements; expected values are written from those requirements, never from app output):
  F11-1  the month filter is not saved (the browser journey checks the behaviour; this file checks the code)
  F11-2  the shipped page loads only the public data file and app.js never falls back to the sample races
  F11-3  the purge wording says what the code does ("the next time you open the site after race day")
  F11-5  the deploy is an allowlist built by scripts/build_site.py into dist/, with a real 404.html
  A8     _headers holds the exact launch header set (connect-src 'self' once the usage module exists, S3)
  S1     parked server/_routes.json limits Functions to /api/* (not deployed)
  S2     only prototype/send.js may call fetch, with fixed options and fixed paths
  S5/S8  server/functions/ never reads an IP, the user agent, the cf object or cookies, logs nothing, reads no env var but DB
  spec   server/functions/_lib/spec.js lists the 11 events this release can send (R64) and the 7 report choices; race-ids.js
         equals the public ids
  hide   config.js carries hiddenRaceIds, empty in the committed file
Handler behaviour (status codes, exact keys, caps, headers, kill switch) is in tests/usage_handler.node.test.js.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import elements, script_tags, sections, start_tags, strip_comments, text_of
from test_prototype_static import csp_directives, head_tags, inline_event_handlers, js_scan, net_storage_hits, sink_hits

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
FUNCS = os.path.join(ROOT, "server", "functions")


def read_path(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def proto(*parts):
    return read_path(os.path.join(PROTO, *parts))


def exists(*parts):
    return os.path.exists(os.path.join(ROOT, *parts))


def script_srcs(html):
    return [a["src"] for a, _ in script_tags(html) if a.get("src")]


def public_ids():
    raw = proto("data", "races.public.js")
    body = raw.split("window.OTR_PUBLIC_RACES = ", 1)[1].strip().rstrip(";")
    return [r["id"] for r in json.loads(body)]


# ---------------------------------------------------------------- F11-1

def strict_of(d):
    """The index policy without the Turnstile allowance (security-pr4 m2: 404, privacy and terms never load it)."""
    out = {k: [v for v in vs if v not in ("https://challenges.cloudflare.com",)] for k, vs in (d or {}).items()}
    return {k: v for k, v in out.items() if v}

class TestMonthFilterNotSaved(unittest.TestCase):
    """F11-1 (fix A10, recommended option): the month filter resets on reload; nothing writes otr:month."""

    def test_app_never_writes_or_reads_the_month_key(self):
        src = proto("app.js")
        self.assertIsNone(re.search(r"""\bset\(\s*["']month["']""", src), "app.js still saves the month filter")
        self.assertIsNone(re.search(r"""setItem\(\s*["']otr:month["']""", src), "app.js still saves otr:month")
        self.assertIsNone(re.search(r"""\bget(?:Item)?\(\s*["'](?:otr:)?month["']""", src), "app.js still reads a saved month")



# ---------------------------------------------------------------- F11-2
# PR2 (race page): the new app. The old app files (config.js, timeline.js, send.js, data/races.public.js) stay in the repo
# for a later clean-up PR but are no longer loaded or shipped.
SHIPPED_SCRIPTS = ["data/races.2027.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "lib/plan.js", "lib/trip.js", "lib/cafes.js", "views/plan.js", "share.js", "share-model.js",
                   "ics.js", "edge-states.js", "share-ui.js", "app.js"]


class TestShippedPageLoadsPublicDataOnly(unittest.TestCase):
    """F11-2 (fix A12, proposed rule R54): production never loads or falls back to sample or private data."""

    def test_index_scripts_exact(self):
        self.assertEqual(script_srcs(proto("index.html")), SHIPPED_SCRIPTS)

    def test_index_has_no_sample_or_private_data_tag(self):
        srcs = script_srcs(proto("index.html"))
        self.assertNotIn("data/races.sample.js", srcs)
        self.assertNotIn("data/races.js", srcs)

    def test_app_never_reads_the_sample_global(self):
        r = js_scan(proto("app.js"))
        self.assertNotIn("OTR_SAMPLE_RACES", r.code, "app.js still falls back to the sample races")
        self.assertNotIn("OTR_SAMPLE_RACES", " ".join(r.chains))

    def test_app_has_the_load_error_message(self):
        strings = js_scan(proto("app.js")).strings + js_scan(proto("config.js")).strings
        self.assertTrue(any("We couldn't load the race list" in x for x in strings), "no load-error message")


# ---------------------------------------------------------------- F11-3
PURGE_WORDS = "deleted the next time you open the site after race day"


class TestPurgeWording(unittest.TestCase):
    """F11-3 (fix A11): the copy matches the code, which deletes a plan on the first load after race day."""

    def all_strings(self):
        return js_scan(proto("app.js")).strings + js_scan(proto("config.js")).strings

    def test_old_promise_gone(self):
        for s in self.all_strings():
            self.assertNotRegex(s.lower(), r"day after (?:its|the) race", s)
            self.assertNotIn("deleted automatically", s.lower(), s)


    def test_privacy_line_says_next_visit(self):
        cfg = proto("config.js")
        m = re.search(r"privacyLine\s*:\s*((?:\"[^\"]*\"\s*\+?\s*)+)", cfg)
        self.assertIsNotNone(m, "privacyLine not found in config.js")
        self.assertIn(PURGE_WORDS, "".join(re.findall(r"\"([^\"]*)\"", m.group(1))))


# ---------------------------------------------------------------- F11-5 / A9 / A13
# A13 allowlist. Functions are parked in server/functions/ (not deployed until counting ships), so they are never in dist/.
# Gate 11 round 3 (F11B-12, tech panel r2 finding 5): privacy.html and terms.html are REQUIRED, so dist holds 11 files once _routes.json is parked (Dec 8).
# PR2: the new app ships 10 files (old app files no longer shipped; sheet source rows never shipped).
# PR2 adds lib/solar.js and lib/weather.js; PR4 adds lib/plan.js, lib/trip.js and views/plan.js: 23 files (theme.js added Round 9; share, calendar and edge-state scripts added Dec 14) (lib/cafes.js removed Dec 10, LEG-2 F1).
DIST_REQUIRED = {"index.html", "404.html", "app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "lib/plan.js", "lib/trip.js", "lib/cafes.js", "views/plan.js", "share.js", "share-model.js", "ics.js", "edge-states.js", "share-ui.js", "styles.css", "img/GoogleMaps_Logo_Gray.svg", "img/GoogleMaps_Logo_White.svg",
                 "data/races.2027.js", "theme.js", "_headers", "privacy.html", "terms.html"}
# A16 page: allowed in the output, required by its own test once U approves the text (E2, E5).
DIST_OPTIONAL = {".well-known/security.txt"}
DIST_FORBIDDEN = {"README.md", "build-data.py", "data/races.sample.js", "data/races.js", "data/sheet.2026-12-08.js",
                  "timeline.js", "config.js", "send.js", "data/races.public.js"}


def tree_files(top):
    out = set()
    for dp, dn, fn in os.walk(top):
        for f in fn:
            out.add(os.path.relpath(os.path.join(dp, f), top).replace(os.sep, "/"))
    return out


def tree_digest(top):
    d = {}
    for rel in sorted(tree_files(top)):
        with open(os.path.join(top, rel), "rb") as f:
            d[rel] = hashlib.sha256(f.read()).hexdigest()
    return d


class TestDeployAllowlist(unittest.TestCase):
    """F11-5: the checklist's fix (A13) is encoded, not the design's 'output = prototype/' (which would publish
    tests/, build-data.py and the README). Contract: `python3 scripts/build_site.py`, run from the repo root
    with no arguments, rebuilds dist/ holding only allowlisted files, byte-identical to prototype/. It runs here
    on a temp copy of the repo (R33), with planted files that must never ship."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="otr-build-")
        cls.repo = os.path.join(cls.tmp, "repo")
        os.makedirs(cls.repo)
        for d in ("prototype", "scripts", "server"):
            if os.path.isdir(os.path.join(ROOT, d)):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(cls.repo, d))
        p = os.path.join(cls.repo, "prototype")
        # Planted: a local private data file, a source map, an unlisted page and script, a stray note.
        plants = {
            "data/races.js": "window.OTR_RACES = [];\n",
            "app.js.map": "{}\n",
            "unlisted.html": "<!doctype html><title>x</title>\n",
            "unlisted.js": "// x\n",
            "notes.txt": "synthetic\n",
        }
        os.makedirs(os.path.join(p, "data"), exist_ok=True)
        for rel, text in plants.items():
            with open(os.path.join(p, rel), "w", encoding="utf-8") as f:
                f.write(text)
        os.makedirs(os.path.join(cls.repo, "dist"))
        with open(os.path.join(cls.repo, "dist", "stale.txt"), "w") as f:
            f.write("left from an older build\n")
        cls.before = tree_digest(p)
        script = os.path.join(cls.repo, "scripts", "build_site.py")
        if os.path.exists(script):
            cls.build = subprocess.run([sys.executable, "-I", script], cwd=cls.repo, capture_output=True, text=True, timeout=60)
        else:
            cls.build = None
        cls.dist = os.path.join(cls.repo, "dist")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def built(self):
        self.assertIsNotNone(self.build, "scripts/build_site.py does not exist")
        self.assertEqual(self.build.returncode, 0, (self.build.stderr or self.build.stdout)[-600:])
        return tree_files(self.dist)

    def test_build_script_committed_and_stdlib(self):
        self.assertTrue(exists("scripts", "build_site.py"), "scripts/build_site.py missing")

    def test_output_has_every_required_file(self):
        files = self.built()
        self.assertEqual(sorted(DIST_REQUIRED - files), [])

    def test_output_is_only_the_allowlist(self):
        files = self.built()
        self.assertEqual(sorted(files - DIST_REQUIRED - DIST_OPTIONAL), [])

    def test_no_tests_build_script_readme_or_data_extras(self):
        files = self.built()
        self.assertEqual(sorted(f for f in files if f in DIST_FORBIDDEN or f.startswith("tests/") or f.endswith((".py", ".map", ".md"))), [])
        self.assertFalse(any(f.startswith("functions/") for f in files), "functions/ must never be in dist/")

    def test_files_are_byte_identical_to_the_source(self):
        files = self.built()
        for rel in sorted(files):
            with self.subTest(file=rel):
                with open(os.path.join(self.dist, rel), "rb") as a, open(os.path.join(self.repo, "prototype", rel), "rb") as b:
                    self.assertEqual(a.read(), b.read())

    def test_stale_output_removed(self):
        self.assertNotIn("stale.txt", self.built())

    def test_source_tree_untouched(self):
        self.built()
        self.assertEqual(tree_digest(os.path.join(self.repo, "prototype")), self.before)

    def test_missing_required_file_fails_closed(self):
        self.assertIsNotNone(self.build, "scripts/build_site.py does not exist")
        with tempfile.TemporaryDirectory(prefix="otr-build-miss-") as t:
            repo = os.path.join(t, "repo")
            shutil.copytree(os.path.join(self.repo, "prototype"), os.path.join(repo, "prototype"))
            shutil.copytree(os.path.join(self.repo, "scripts"), os.path.join(repo, "scripts"))
            os.remove(os.path.join(repo, "prototype", "app.js"))
            r = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")], cwd=repo,
                               capture_output=True, text=True, timeout=60)
            self.assertNotEqual(r.returncode, 0, "a build missing app.js must fail, not publish without it")

    def test_twelve_files(self):
        # Round 9 added theme.js; with the planner files it is 23 now (the share, calendar and edge-state scripts added Dec 14). PR2 fixes: the new app's deploy was 12 files (lib/solar.js and lib/weather.js added; _routes.json parked in
        # server/) when no security.txt is in the repo.
        files = self.built()
        if not os.path.exists(os.path.join(PROTO, ".well-known", "security.txt")):
            self.assertEqual(len(files), 24, sorted(files))
            self.assertIn("dist/ built with 24 files", self.build.stdout)

    def test_dist_is_gitignored(self):
        self.assertIn("dist/", read_path(os.path.join(ROOT, ".gitignore")).split())


class TestNotFoundPage(unittest.TestCase):
    """A9: a top-level 404.html (static text, same policy meta, no script) so unknown paths get a real 404."""

    def page(self):
        path = os.path.join(PROTO, "404.html")
        self.assertTrue(os.path.exists(path), "prototype/404.html missing")
        return read_path(path)

    def test_no_script(self):  # Round 9: the one allowed script is the same-origin theme.js
        self.assertEqual([t.raw for t in start_tags(self.page(), ("script",))], ['<script src="/theme.js">'])

    def test_same_policy_meta_as_index(self):
        self.assertEqual(csp_directives(self.page()), index_policy_without_turnstile())

    def test_policy_right_after_charset(self):
        tags = head_tags(self.page())
        self.assertTrue(tags and tags[0][0] == "meta" and "charset" in tags[0][1])
        self.assertEqual(tags[1][1].get("http-equiv", "").lower(), "content-security-policy")

    def test_says_not_found_and_links_home(self):
        html = self.page()
        self.assertTrue(any("Not found" in text_of(h.inner) or "not found" in text_of(h.inner) for h in elements(html, "h1")), "no h1 saying not found")
        self.assertTrue(any(t.attrs.get("href") in ("/", "./", "index.html") for t in start_tags(html, ("a",))), "no link home")


# ---------------------------------------------------------------- A8 _headers, S1 _routes.json
# PR3: the Turnstile widget (human check before a trip time) needs exactly its own origin for script and frame.
TURNSTILE_ORIGIN = "https://challenges.cloudflare.com"


def index_policy_without_turnstile():
    """index.html's meta policy with exactly the PR3 Turnstile additions taken out, for comparing other pages.
    Fails (returns None) if index.html adds anything else."""
    d = dict(csp_directives(proto("index.html")) or {})
    if d.get("script-src") != ["'self'", TURNSTILE_ORIGIN] or d.get("frame-src") != [TURNSTILE_ORIGIN]:
        return None
    d["script-src"] = ["'self'"]
    del d["frame-src"]
    return d
# PR2 fixes: connect-src also names Environment and Climate Change Canada's weather API (race page weather rows).
CSP_HEADER = ("default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; img-src 'self'; "
              "connect-src 'self' https://api.weather.gc.ca; frame-src https://challenges.cloudflare.com; "
              "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests")
HEADERS_EXPECTED = [
    ("/*", [
        ("Content-Security-Policy", CSP_HEADER),
        ("X-Frame-Options", "DENY"),
        ("X-Content-Type-Options", "nosniff"),
        ("Referrer-Policy", "no-referrer"),
        ("Permissions-Policy", "accelerometer=(), autoplay=(), browsing-topics=(), camera=(), display-capture=(), "
                               "geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), "
                               "publickey-credentials-get=(), usb=()"),
        ("Strict-Transport-Security", "max-age=31536000; includeSubDomains"),
        ("Cross-Origin-Opener-Policy", "same-origin"),
        ("Cross-Origin-Resource-Policy", "same-origin"),
        ("Cache-Control", "public, max-age=0, must-revalidate"),
    ]),
    ("https://:project.pages.dev/*", [("X-Robots-Tag", "noindex")]),
    ("https://:version.:project.pages.dev/*", [("X-Robots-Tag", "noindex")]),
]


def parse_headers_file(text):
    """Cloudflare Pages _headers: an unindented line is a URL pattern, indented 'Name: value' lines belong to it.
    Blank lines and # comments are ignored. Returns [(pattern, [(name, value), ...]), ...] in file order."""
    rules = []
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if raw[0] not in " \t":
            rules.append((raw.strip(), []))
            continue
        if not rules or ":" not in raw:
            raise ValueError("header line outside a rule or without a colon: " + raw)
        name, value = raw.strip().split(":", 1)
        rules[-1][1].append((name.strip(), value.strip()))
    return rules


class TestHeadersFile(unittest.TestCase):
    def text(self):
        path = os.path.join(PROTO, "_headers")
        self.assertTrue(os.path.exists(path), "prototype/_headers missing")
        return read_path(path)

    def test_parser_self_check(self):
        self.assertEqual(parse_headers_file("# c\n/*\n  A: b; c\n\nhttps://x/*\n  B: d\n"), [("/*", [("A", "b; c")]), ("https://x/*", [("B", "d")])])

    def test_exact_rules(self):
        self.assertEqual(parse_headers_file(self.text()), HEADERS_EXPECTED)

    def test_line_limits(self):
        lines = self.text().splitlines()
        self.assertLessEqual(len([l for l in lines if l.strip() and l[0] not in " \t#"]), 100)
        self.assertLessEqual(max(len(l) for l in lines), 2000)

    def test_header_and_meta_agree_on_connect_src(self):
        meta = csp_directives(proto("index.html")) or {}
        header = {p.split()[0]: p.split()[1:] for p in CSP_HEADER.split(";") if p.split()}
        self.assertEqual(meta.get("connect-src"), header["connect-src"])


class TestRoutesFile(unittest.TestCase):
    def test_parked_routes_only_on_api(self):
        # Parked copy for re-enabling; it must not ship. test_no_functions_deployed checks it is absent from
        # prototype/ (test_no_routes_json_in_prototype) and from dist/ (test_dist_has_no_routes_json).
        path = os.path.join(ROOT, "server", "_routes.json")
        self.assertTrue(os.path.exists(path), "server/_routes.json missing")
        self.assertEqual(json.loads(read_path(path)), {"version": 1, "include": ["/api/*"], "exclude": []})


# ---------------------------------------------------------------- S2 / S3 one client module
CLIENT_JS = ["app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "timeline.js", "config.js", "send.js"]


def served_js():
    """Every .js under prototype/ except the test folder."""
    out = []
    for dp, dn, fn in os.walk(PROTO):
        dn[:] = [d for d in dn if d != "tests"]
        out += [os.path.relpath(os.path.join(dp, f), PROTO).replace(os.sep, "/") for f in fn if f.endswith(".js")]
    return sorted(out)


def functions_js():
    out = []
    for dp, dn, fn in os.walk(FUNCS):
        out += [os.path.join(dp, f) for f in fn if f.endswith((".js", ".mjs", ".ts"))]
    return sorted(out)


class TestOneFetchModule(unittest.TestCase):
    """S2: only prototype/send.js may call fetch, once, POST, with fixed options and a literal same-origin path."""

    def send(self):
        self.assertTrue(os.path.exists(os.path.join(PROTO, "send.js")), "prototype/send.js missing")
        return proto("send.js")

    def test_send_uses_fetch_and_nothing_else(self):
        self.assertEqual(net_storage_hits(self.send()), ["fetch"])

    def test_exactly_one_fetch_call(self):
        self.assertEqual(len(re.findall(r"\bfetch\s*\(", js_scan(self.send()).code)), 1)

    def test_no_other_served_script_uses_a_network_or_storage_api(self):
        self.send()
        for f in served_js():
            if f in ("send.js", "lib/trip.js", "lib/cafes.js", "lib/weather.js", "data/races.public.js", "data/races.sample.js"):  # trip.js and weather.js: tested below
                continue
            with self.subTest(file=f):
                self.assertEqual([h for h in net_storage_hits(proto(f)) if h in ("fetch", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "string:fetch", "string:sendBeacon")], [])

    def test_trip_client_is_the_only_other_fetch(self):
        # PR4: lib/trip.js posts only to the same-origin trip-time endpoint, with the fixed privacy options.
        src = proto("lib/trip.js")
        self.assertEqual(len(re.findall(r"\broot\.fetch\b", src)), 1)
        self.assertEqual(re.findall(r"""URL_PATH\s*=\s*["']([^"']+)["']""", src), ["/api/trip-time"])
        for pat in (r"""method\s*:\s*["']POST["']""", r"""credentials\s*:\s*["']omit["']""",
                    r"""referrerPolicy\s*:\s*["']strict-origin["']""", r"""cache\s*:\s*["']no-store["']"""):
            self.assertRegex(src, pat)
        for bad in ("localStorage", "sessionStorage", "document.cookie", "sendBeacon", "XMLHttpRequest", "indexedDB"):
            self.assertNotIn(bad, src)

    def test_cafe_client_is_the_third_fetch_and_posts_only_to_the_same_origin_cafe_endpoint(self):
        # Legal C1, C10, C13: lib/cafes.js posts only to /api/cafes, with the fixed privacy options, and stores nothing.
        src = proto("lib/cafes.js")
        self.assertEqual(len(re.findall(r"\broot\.fetch\b", src)), 1)
        self.assertEqual(re.findall(r"""URL_PATH\s*=\s*["']([^"']+)["']""", src), ["/api/cafes"])
        for pat in (r"""method\s*:\s*["']POST["']""", r"""credentials\s*:\s*["']omit["']""",
                    r"""referrerPolicy\s*:\s*["']strict-origin["']""", r"""cache\s*:\s*["']no-store["']"""):
            self.assertRegex(src, pat)
        for bad in ("localStorage", "sessionStorage", "document.cookie", "sendBeacon", "XMLHttpRequest", "indexedDB", "innerHTML"):
            self.assertNotIn(bad, src)

    def test_fetch_options_fixed(self):
        src = self.send()
        for pat in (r"""method\s*:\s*["']POST["']""", r"""credentials\s*:\s*["']omit["']""",
                    r"""referrerPolicy\s*:\s*["']strict-origin["']""", r"""cache\s*:\s*["']no-store["']""",
                    r"""mode\s*:\s*["']same-origin["']""", r"""keepalive\s*:\s*true"""):
            with self.subTest(option=pat):
                self.assertRegex(src, pat)
        # Amended S2 (tech panel round 1, finding 1; F11B-0): no-referrer on a same-origin POST makes the browser send
        # Origin: null, which the Function refuses. The value must not appear in send.js at all.
        self.assertNotIn("no-referrer", " ".join(js_scan(src).strings), "send.js still uses no-referrer")

    def test_only_literal_api_paths(self):
        strings = js_scan(self.send()).strings
        paths = sorted({s for s in strings if s.startswith("/") or "://" in s or s.startswith("api")})
        self.assertEqual(paths, ["/api/event", "/api/report"])

    def test_no_sendbeacon_anywhere(self):
        for f in served_js():
            with self.subTest(file=f):
                self.assertNotIn("sendBeacon", js_scan(proto(f)).code)

    def test_send_has_no_sinks(self):
        self.assertEqual(sink_hits(self.send()), [])

    def test_functions_make_no_outbound_fetch(self):
        files = functions_js()
        self.assertTrue(files, "server/functions/ has no handler files")
        for p in files:
            with self.subTest(file=os.path.relpath(p, ROOT)):
                self.assertIsNone(re.search(r"\bfetch\s*\(", js_scan(read_path(p)).code))


class TestWeatherFetchModule(unittest.TestCase):
    """PR2 fixes (needs Security review): lib/weather.js is the second and only other fetch module. One GET-only call
    shape to one origin (Environment and Climate Change Canada), no credentials, no referrer, nothing stored."""

    def src(self):
        return proto("lib/weather.js")

    def test_uses_fetch_and_nothing_else(self):
        self.assertEqual(net_storage_hits(self.src()), ["fetch"])

    def test_options_fixed_and_get_only(self):
        src = self.src()
        for pat in (r"""credentials\s*:\s*["']omit["']""", r"""referrerPolicy\s*:\s*["']no-referrer["']""", r"""mode\s*:\s*["']cors["']"""):
            with self.subTest(option=pat):
                self.assertRegex(src, pat)
        self.assertNotRegex(js_scan(src).code, r"""method\s*:|body\s*:""")

    def test_only_one_origin(self):
        strings = js_scan(self.src()).strings
        origins = sorted({s for s in strings if "://" in s and not s.startswith("/")})
        self.assertEqual(origins, ["https://api.weather.gc.ca"])
        self.assertIn("/collections/climate-normals/items", " ".join(js_scan(self.src()).strings))

    def test_nothing_stored_and_no_runner_data(self):
        code = js_scan(self.src()).code
        for word in ("localStorage", "sessionStorage", "indexedDB", "cookie", "geolocation", "navigator"):
            self.assertNotIn(word, code)

    def test_only_weather_and_send_modules_call_fetch(self):
        callers = [f for f in served_js() if re.search(r"\bfetch\b", js_scan(proto(f)).code)]
        self.assertEqual(sorted(callers), ["lib/cafes.js", "lib/trip.js", "lib/weather.js", "send.js"])

    def test_the_two_policies_name_that_origin_and_no_other(self):
        # Every page names the same one origin (LEG-2 F1: Overpass removed).
        for page in ("404.html", "privacy.html", "terms.html"):
            with self.subTest(page=page):
                self.assertEqual((csp_directives(proto(page)) or {}).get("connect-src"), ["'self'", "https://api.weather.gc.ca"])
        self.assertEqual((csp_directives(proto("index.html")) or {}).get("connect-src"), ["'self'", "https://api.weather.gc.ca"])
        self.assertIn("connect-src 'self' https://api.weather.gc.ca;", CSP_HEADER)



class TestConnectSrcMatchesSendModule(unittest.TestCase):
    """S3: connect-src 'self' on a page that loads send.js and 'none' on every other page; nothing wider."""

    def test_index_connect_self(self):
        self.assertEqual((csp_directives(proto("index.html")) or {}).get("connect-src"), ["'self'", "https://api.weather.gc.ca"])

    def test_404_connect_matches_index(self):
        self.assertTrue(os.path.exists(os.path.join(PROTO, "404.html")), "prototype/404.html missing")
        self.assertEqual((csp_directives(proto("404.html")) or {}).get("connect-src"), ["'self'", "https://api.weather.gc.ca"])


# ---------------------------------------------------------------- S5 / S8 / S4 static checks on server/functions/
FORBIDDEN_IN_FUNCTIONS = [
    ("CF-Connecting-IP", r"cf-connecting-ip"),
    ("X-Forwarded-For", r"x-forwarded-for"),
    ("X-Real-IP", r"x-real-ip"),
    ("True-Client-IP", r"true-client-ip"),
    ("User-Agent", r"user-agent"),
    ("cf object", r"\.\s*cf\b|\[\s*[\"']cf[\"']\s*\]"),
    ("cookie", r"cookie"),
    # Amended S2 / S5: with strict-origin the browser sends a Referer (origin only). The Function never reads it.
    ("Referer header", r"\breferer\b"),
    ("request.referrer", r"\.\s*referrer\b|\[\s*[\"']referrer[\"']\s*\]"),
    ("console", r"\bconsole\b"),
    ("CORS header", r"access-control-"),
    ("sendBeacon", r"sendbeacon"),
]


class TestFunctionsStatic(unittest.TestCase):
    REQUIRED = ["server/functions/api/report.js", "server/functions/api/event.js", "server/functions/_lib/spec.js", "server/functions/_lib/race-ids.js"]

    def test_files_exist(self):
        self.assertEqual([f for f in self.REQUIRED if not exists(*f.split("/"))], [])

    def test_no_ip_headers_cf_cookies_or_logging(self):
        files = functions_js()
        self.assertTrue(files, "server/functions/ has no handler files")
        for p in files:
            src = read_path(p).lower()
            for label, pat in FORBIDDEN_IN_FUNCTIONS:
                with self.subTest(file=os.path.relpath(p, ROOT), name=label):
                    self.assertIsNone(re.search(pat, src))

    def test_no_env_var_but_db(self):
        # S8: no environment variables and no secrets; the D1 binding is the only capability.
        files = functions_js()
        self.assertTrue(files, "server/functions/ has no handler files")
        for p in files:
            code = js_scan(read_path(p)).code
            with self.subTest(file=os.path.relpath(p, ROOT)):
                self.assertEqual(sorted(set(re.findall(r"\benv\s*\.\s*([A-Za-z_$][\w$]*)", code)) - {"DB"}), [])
                self.assertIsNone(re.search(r"\benv\s*\[", code), "env read by computed name")

    def test_sql_is_fixed_and_capped(self):
        files = functions_js()
        self.assertTrue(files, "server/functions/ has no handler files")
        writes = 0
        for p in files:
            src = read_path(p)
            r = js_scan(src)
            with self.subTest(file=os.path.relpath(p, ROOT)):
                for s in r.strings:
                    if re.search(r"\b(INSERT|UPDATE)\b", s, re.I):
                        writes += 1
                        self.assertRegex(s, r"\?", "write without bound parameters")
                        self.assertRegex(s, r"(?i)\bWHERE\b[^;]*\bn\s*<", "write without a cap (WHERE n < ...)")
                    self.assertIsNone(re.search(r"\b(DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b", s, re.I), s[:80])
                # SQL must never be built from template interpolation.
                self.assertIsNone(re.search(r"`[^`]*\b(INSERT|UPDATE|SELECT)\b[^`]*\$\{", src, re.I | re.S))
        self.assertGreater(writes, 0, "no capped write statement found in server/functions/")


# ---------------------------------------------------------------- spec lists (design section 2 and 3)
# Gate 11 round 3 (F11B-13, proposed R64): the server allowlist holds only the names this release can send. The two
# postal-search names (search_postal_used, postal_no_match) come back with postal search and its own review.
EVENTS = ["site_open", "race_open", "search_text_used", "filter_surface_used", "plan_shown", "calendar_download",
          "directions_open", "organiser_link_click", "registration_link_click", "report_opened", "plans_cleared"]
CHOICES = ["date", "start_time", "distance", "start_area", "registration_link", "organiser_link", "surface"]


def load_spec():
    """server/functions/_lib/spec.js is a pure JSON literal: `export const SPEC = {...};` (design section 3)."""
    src = read_path(os.path.join(FUNCS, "_lib", "spec.js"))
    m = re.search(r"export\s+const\s+SPEC\s*=\s*(\{.*\})\s*;\s*$", re.sub(r"^\s*//.*$", "", src, flags=re.M), re.S)
    if not m:
        raise AssertionError("spec.js is not `export const SPEC = {JSON};`")
    return json.loads(m.group(1))


class TestUsageSpec(unittest.TestCase):
    def spec(self):
        self.assertTrue(exists("server", "functions", "_lib", "spec.js"), "server/functions/_lib/spec.js missing")
        return load_spec()

    def test_events_exact(self):
        self.assertEqual(self.spec().get("events"), EVENTS)

    def test_choices_exact(self):
        self.assertEqual(self.spec().get("choices"), CHOICES)

    def test_body_cap_at_most_256(self):
        n = self.spec().get("maxBodyBytes")
        self.assertIsInstance(n, int)
        self.assertTrue(0 < n <= 256, n)

    def test_caps_within_security_limits(self):
        caps = self.spec().get("caps") or {}
        rep, ev = caps.get("report"), caps.get("event")
        self.assertIsInstance(rep, int)
        self.assertIsInstance(ev, int)
        # Report cap is per (race, choice, day); the per-race total across all choices stays <= 100 a day (A6, SR-30).
        self.assertTrue(0 < rep and rep * len(CHOICES) <= 100, rep)
        self.assertTrue(0 < ev <= 20000, ev)
        # Worst-case writes a day stay under the free D1 write quota (S10; quota to be confirmed on the dashboard).
        self.assertLess(ev * len(EVENTS) + rep * len(CHOICES) * len(public_ids()), 100000)

    def test_race_ids_match_public_data(self):
        path = os.path.join(FUNCS, "_lib", "race-ids.js")
        self.assertTrue(os.path.exists(path), "server/functions/_lib/race-ids.js missing")
        src = read_path(path)
        m = re.search(r"(\[.*\])", src, re.S)
        self.assertIsNotNone(m, "race-ids.js holds no array")
        self.assertEqual(sorted(json.loads(m.group(1))), sorted(public_ids()))

    def test_race_id_sync_script_exists(self):
        self.assertTrue(exists("scripts", "sync_race_ids.py"), "scripts/sync_race_ids.py missing")


# ---------------------------------------------------------------- hiddenRaceIds (design section 5)
class TestHiddenRaceIdsConfig(unittest.TestCase):
    def test_config_has_empty_hidden_list(self):
        self.assertRegex(proto("config.js"), r"\bhiddenRaceIds\s*:\s*\[\s*\]", "config.js has no empty hiddenRaceIds list")




# ================================================================ gate 11 round 2 (tech panel r1, build security review)
# Written test-first on Dec 6, 2026, after the tech panel's round 1 findings 1, 2, 3 and 6 and the build security review
# (F11B-0, F11B-3, F11B-4, F11B-6, F11B-11, section 4 wording and W1 to W12). Expected values come from those
# requirements, never from app output.


# ---------------------------------------------------------------- F11B-0 guard: Origin: null
def _skip_string(src, i):
    q = src[i]
    i += 1
    while i < len(src):
        if src[i] == "\\":
            i += 2
            continue
        if src[i] == q:
            return i + 1
        i += 1
    return i


def fetch_calls(src):
    """The argument text of every fetch(...) call in JavaScript source, comments and strings skipped while
    matching parentheses. Returns a list of strings (the text between the call's parentheses)."""
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if src.startswith("/*", i):
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "\"'`":
            i = _skip_string(src, i)
            continue
        m = re.match(r"fetch\s*\(", src[i:])
        # window.fetch(...) and x.fetch(...) count too; prefetch(...) does not.
        if m and (i == 0 or not re.match(r"[\w$]", src[i - 1])):
            j = i + m.end()
            depth, start = 1, j
            while j < n and depth:
                if src[j] in "\"'`":
                    j = _skip_string(src, j)
                    continue
                if src.startswith("//", j):
                    k = src.find("\n", j)
                    j = n if k < 0 else k
                    continue
                if src.startswith("/*", j):
                    k = src.find("*/", j + 2)
                    j = n if k < 0 else k + 2
                    continue
                if src[j] == "(":
                    depth += 1
                elif src[j] == ")":
                    depth -= 1
                j += 1
            out.append(src[start:j - 1])
            i = j
            continue
        i += 1
    return out


PAGE_REFERRER_POLICY = "no-referrer"  # every page's meta and the _headers value (TestCspStrict, TestHeadersFile)


def origin_null_problems(src):
    """Fetch calls that would send `Origin: null` on a POST: under the Fetch standard ("append a request Origin
    header"), a request whose mode isn't "cors" gets Origin: null when its referrer policy is no-referrer. A call with
    no referrerPolicy inherits the page's policy, which is no-referrer here. A call with no mode is "cors"."""
    bad = []
    for args in fetch_calls(src):
        mode = re.search(r"""\bmode\s*:\s*(["'])([^"']*)\1""", args)
        pol = re.search(r"""\breferrerPolicy\s*:\s*(["'])([^"']*)\1""", args)
        mode_v = mode.group(2) if mode else "cors"
        pol_v = pol.group(2) if pol else PAGE_REFERRER_POLICY
        dynamic = re.search(r"\b(mode|referrerPolicy)\s*:\s*[^\"'\s]", args)
        if dynamic:
            bad.append("mode or referrerPolicy not a string literal: " + args[:80])
        elif mode_v != "cors" and pol_v == "no-referrer":
            bad.append("mode %r with referrer policy %r%s" % (mode_v, pol_v, "" if pol else " (inherited from the page)"))
    return bad


class TestNoOriginNullFetch(unittest.TestCase):
    """F11B-0 / amended S2: no fetch in the served code may pair a non-"cors" mode with no-referrer (explicit, or
    inherited from the page's no-referrer policy), because the browser then sends Origin: null and A5 refuses it."""

    def test_guard_self_check(self):
        # Synthetic snippets, built here (R36): each bad shape must be caught, each good one must pass.
        must_hit = [
            'fetch("/api/event", { method: "POST", mode: "same-origin", referrerPolicy: "no-referrer" });',
            "fetch('/x', {mode:'no-cors', referrerPolicy:'no-referrer'})",
            'fetch("/x", { mode: "same-origin" });',  # inherits the page's no-referrer
            'fetch(u, { mode: m, referrerPolicy: "strict-origin" });',  # not a literal: can't be proven
            'window.fetch("/x", {\n  // comment ) here\n  body: JSON.stringify({ a: "(" }),\n  mode: "same-origin",\n  referrerPolicy: "no-referrer",\n});',
        ]
        for snip in must_hit:
            with self.subTest(snippet=snip[:50]):
                self.assertEqual(len(origin_null_problems(snip)), 1, snip)
        must_pass = [
            'fetch("/api/event", { method: "POST", mode: "same-origin", referrerPolicy: "strict-origin" });',
            'fetch("/x", { mode: "cors", referrerPolicy: "no-referrer" });',
            'fetch("/x", { referrerPolicy: "no-referrer" });',  # no mode: "cors"
            '// fetch("/x", { mode: "same-origin", referrerPolicy: "no-referrer" })\nconst s = "fetch(\'/y\', {mode:\'same-origin\'})";',
            "prefetch({ mode: 'same-origin' });",
        ]
        for snip in must_pass:
            with self.subTest(snippet=snip[:50]):
                self.assertEqual(origin_null_problems(snip), [], snip)

    def test_extractor_finds_every_call(self):
        self.assertEqual(fetch_calls('fetch("/a", {}); window.fetch("/b"); prefetch("/d"); fetch ( "/c" , {a: (1)} )'),
                         ['"/a", {}', '"/b"', ' "/c" , {a: (1)} '])

    def test_served_code_has_none(self):
        files = served_js()
        self.assertIn("send.js", files)
        for f in files:
            if f.startswith("data/"):
                continue
            with self.subTest(file=f):
                self.assertEqual(origin_null_problems(proto(f)), [])

    def test_send_has_exactly_one_checked_call(self):
        calls = fetch_calls(proto("send.js"))
        self.assertEqual(len(calls), 1)
        self.assertRegex(calls[0], r"""\breferrerPolicy\s*:\s*["']strict-origin["']""")
        self.assertRegex(calls[0], r"""\bmode\s*:\s*["']same-origin["']""")


# ---------------------------------------------------------------- F11B-3 / R59: the real SQL on the committed schema
import datetime
import sqlite3

SCHEMA_PATH = os.path.join(ROOT, "db", "counts.sql")
HANDLE_PATH = os.path.join(FUNCS, "_lib", "handle.js")
REPORT_CAP = 10    # per race, choice and day (build review F11B-10; tech panel finding 3)
EVENT_CAP = 5000   # per event and day (same)


def schema_create_statement():
    text = read_path(SCHEMA_PATH)
    body = "\n".join(l for l in text.splitlines() if not l.lstrip().startswith("--"))
    m = re.search(r"CREATE\s+TABLE\b.*?;", body, re.S | re.I)
    if not m:
        raise AssertionError("db/counts.sql has no CREATE TABLE statement")
    return m.group(0)


def handler_sql():
    """The one write statement in handle.js (exact text) and the identifiers passed to .bind(), in order."""
    src = read_path(HANDLE_PATH)
    writes = [s for s in js_scan(src).strings if re.search(r"\bINSERT\b", s, re.I)]
    if len(writes) != 1:
        raise AssertionError("expected exactly one INSERT string in handle.js, found %d" % len(writes))
    binds = re.findall(r"\.prepare\(\s*[A-Za-z_$][\w$]*\s*\)\s*\.bind\(([^)]*)\)", js_scan(src).code)
    if len(binds) != 1:
        raise AssertionError("expected exactly one db.prepare(SQL).bind(...) call in handle.js, found %d" % len(binds))
    return writes[0], [a.strip() for a in binds[0].split(",")]


class TestCountsSchemaAndSql(unittest.TestCase):
    """Runs handle.js's exact INSERT ... ON CONFLICT statement, with its own bind order, on db/counts.sql in an
    in-memory SQLite (stdlib sqlite3). Bind values are worked out from the column list of the SQL, never copied
    from a run of the code."""

    stripped_strict = False

    @classmethod
    def setUpClass(cls):
        cls.create = schema_create_statement() if os.path.exists(SCHEMA_PATH) else None

    def db(self):
        self.assertTrue(os.path.exists(SCHEMA_PATH), "db/counts.sql missing (tech panel finding 3)")
        con = sqlite3.connect(":memory:")
        try:
            con.execute(self.create)
        except sqlite3.OperationalError as e:
            # SQLite before 3.37 has no STRICT tables. Strip only that word, say so, and run the rest unchanged.
            if "strict" not in str(e).lower() and "near" not in str(e).lower():
                raise
            relaxed = re.sub(r"\)\s*STRICT\s*,\s*WITHOUT ROWID", ") WITHOUT ROWID", self.create)
            relaxed = re.sub(r"\)\s*STRICT\s*;", ");", relaxed)
            self.assertNotEqual(relaxed, self.create, "schema failed for a reason other than STRICT: %s" % e)
            if not TestCountsSchemaAndSql.stripped_strict:
                sys.stderr.write("\nnote: local SQLite %s rejects STRICT; the schema ran with STRICT removed\n" % sqlite3.sqlite_version)
            TestCountsSchemaAndSql.stripped_strict = True
            con.execute(relaxed)
        self.addCleanup(con.close)
        return con

    def plan(self):
        """(sql, function(kind, name, race, cap) -> bind tuple in handle.js's order)."""
        sql, args = handler_sql()
        m = re.search(r"INSERT\s+INTO\s+counts\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)", sql, re.I)
        self.assertIsNotNone(m, "the INSERT does not name its columns: " + sql)
        cols = [c.strip() for c in m.group(1).split(",")]
        vals = [v.strip() for v in re.split(r",(?![^(]*\))", m.group(2))]
        self.assertEqual(len(cols), len(vals))
        slots = [c for c, v in zip(cols, vals) if v == "?"]  # columns filled from binds, in order
        self.assertEqual(sorted(slots), ["kind", "name", "race"], "kind, name and race must be bound; day is the server's")
        tail = sql[m.end():]
        self.assertEqual(tail.count("?"), 1, "exactly one bound value after VALUES: the cap")
        self.assertRegex(tail, r"(?i)WHERE\s+n\s*<\s*\?")
        self.assertEqual(len(args), len(slots) + 1, "bind() takes %d values for this SQL" % (len(slots) + 1))
        # The identifiers handle.js binds must line up with the columns the SQL expects in that position.
        self.assertEqual(args[:len(slots)], slots, "bind order does not match the SQL's column order")
        cap_arg = args[-1]
        code = js_scan(read_path(HANDLE_PATH)).code
        for k in ("report", "event"):
            self.assertRegex(code, r"\b%s\s*=\s*SPEC\s*\.\s*caps\s*\.\s*%s\b" % (re.escape(cap_arg), k),
                             "the cap bound last must come from SPEC.caps.%s" % k)

        def binds(kind, name, race, cap):
            v = {"kind": kind, "name": name, "race": race}
            return tuple(v[s] for s in slots) + (cap,)
        return sql, binds

    def count(self, con, kind, name, race, day=None):
        q = "SELECT n FROM counts WHERE kind = ? AND name = ? AND race = ?" + (" AND day = ?" if day else "")
        rows = con.execute(q, (kind, name, race) + ((day,) if day else ())).fetchall()
        return [r[0] for r in rows]

    def test_schema_columns_are_only_the_counts(self):
        con = self.db()
        cols = [r[1] for r in con.execute("PRAGMA table_info(counts)")]
        self.assertEqual(cols, ["kind", "name", "race", "day", "n"], "no identifying column, ever")

    def test_first_write_is_one_then_adds_one(self):
        con = self.db()
        sql, b = self.plan()
        con.execute(sql, b("report", "date", "fixture-run-2027", REPORT_CAP))
        self.assertEqual(self.count(con, "report", "date", "fixture-run-2027"), [1])
        con.execute(sql, b("report", "date", "fixture-run-2027", REPORT_CAP))
        self.assertEqual(self.count(con, "report", "date", "fixture-run-2027"), [2])

    def test_report_stops_at_10(self):
        con = self.db()
        sql, b = self.plan()
        for _ in range(REPORT_CAP + 5):
            con.execute(sql, b("report", "start_time", "fixture-run-2027", REPORT_CAP))
        self.assertEqual(self.count(con, "report", "start_time", "fixture-run-2027"), [REPORT_CAP])
        # Another choice for the same race is its own row with its own cap.
        con.execute(sql, b("report", "surface", "fixture-run-2027", REPORT_CAP))
        self.assertEqual(self.count(con, "report", "surface", "fixture-run-2027"), [1])

    def test_event_stops_at_5000(self):
        con = self.db()
        sql, b = self.plan()
        bind = b("event", "site_open", "", EVENT_CAP)
        for _ in range(EVENT_CAP + 5):
            con.execute(sql, bind)
        self.assertEqual(self.count(con, "event", "site_open", ""), [EVENT_CAP])

    def test_rows_split_by_day(self):
        con = self.db()
        sql, b = self.plan()
        before = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        # A full row from an earlier day (written directly), then today's write through the real SQL.
        con.execute("INSERT INTO counts (kind, name, race, day, n) VALUES ('event', 'race_open', '', '2026-01-01', ?)", (EVENT_CAP,))
        con.execute(sql, b("event", "race_open", "", EVENT_CAP))
        after = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        rows = con.execute("SELECT day, n FROM counts WHERE kind = 'event' AND name = 'race_open' ORDER BY day").fetchall()
        self.assertEqual(len(rows), 2, rows)
        self.assertEqual(rows[0], ("2026-01-01", EVENT_CAP), "an earlier day's row must not change")
        self.assertIn(rows[1][0], (before, after), "today's row is the server's UTC date")
        self.assertEqual(rows[1][1], 1)

    def test_events_use_empty_race_not_null(self):
        con = self.db()
        sql, b = self.plan()
        con.execute(sql, b("event", "plan_shown", "", EVENT_CAP))
        con.execute(sql, b("event", "plan_shown", "", EVENT_CAP))
        rows = con.execute("SELECT race, n FROM counts WHERE kind = 'event' AND name = 'plan_shown'").fetchall()
        self.assertEqual(rows, [("", 2)], "two events must count on one row with race = ''")
        with self.assertRaises(sqlite3.IntegrityError, msg="a NULL race must be refused (NULLs never conflict)"):
            con.execute(sql, b("event", "plan_shown", None, EVENT_CAP))

    def test_check_violations_raise(self):
        con = self.db()
        sql, b = self.plan()
        bad = [
            ("unknown kind", b("other", "date", "fixture-run-2027", REPORT_CAP)),
            ("event carrying a race", b("event", "site_open", "fixture-run-2027", EVENT_CAP)),
            ("report with no race", b("report", "date", "", REPORT_CAP)),
            ("name with capitals", b("event", "Site_open", "", EVENT_CAP)),
            ("name with a dash", b("report", "start-time", "fixture-run-2027", REPORT_CAP)),
            ("name too long", b("event", "a" * 41, "", EVENT_CAP)),
            ("empty name", b("event", "", "", EVENT_CAP)),
            ("race with capitals", b("report", "date", "Fixture-run-2027", REPORT_CAP)),
            ("race starting with a dash", b("report", "date", "-fixture-run-2027", REPORT_CAP)),
            ("race with markup", b("report", "date", "<b>x</b>", REPORT_CAP)),
            ("race over 80 characters", b("report", "date", "a" * 81, REPORT_CAP)),
        ]
        for label, binds in bad:
            with self.subTest(case=label):
                with self.assertRaises(sqlite3.IntegrityError):
                    con.execute(sql, binds)
        direct = [
            ("day not a date", "INSERT INTO counts (kind, name, race, day, n) VALUES ('event', 'site_open', '', 'today', 1)"),
            ("n of 0", "INSERT INTO counts (kind, name, race, day, n) VALUES ('event', 'site_open', '', '2026-01-02', 0)"),
            ("n over 20000", "INSERT INTO counts (kind, name, race, day, n) VALUES ('event', 'site_open', '', '2026-01-03', 20001)"),
        ]
        for label, q in direct:
            with self.subTest(case=label):
                with self.assertRaises(sqlite3.IntegrityError):
                    con.execute(q)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM counts").fetchone()[0], 0, "a refused write left a row")

    def test_every_allowlisted_value_fits_the_checks(self):
        con = self.db()
        sql, b = self.plan()
        for e in EVENTS:
            con.execute(sql, b("event", e, "", EVENT_CAP))
        for c in CHOICES:
            con.execute(sql, b("report", c, public_ids()[0], REPORT_CAP))
        for rid in public_ids():
            con.execute(sql, b("report", "date", rid, REPORT_CAP))
        self.assertEqual(con.execute("SELECT COUNT(*) FROM counts").fetchone()[0], len(EVENTS) + len(CHOICES) + len(public_ids()) - 1)

    def test_caps_in_spec_are_the_ones_tested(self):
        self.assertEqual(load_spec().get("caps"), {"report": REPORT_CAP, "event": EVENT_CAP})


# ---------------------------------------------------------------- F11B-6 / finding 6: symlinked parent folder
class TestBuildRefusesPathsOutsidePrototype(unittest.TestCase):
    """build_site.py copies a file only if its realpath sits under realpath(prototype/). A symlinked parent folder
    (prototype/data -> a folder outside) must stop the build, not publish what the link points at. Temp copies only."""

    def run_build(self, mutate):
        script = os.path.join(ROOT, "scripts", "build_site.py")
        self.assertTrue(os.path.exists(script), "scripts/build_site.py missing")
        t = tempfile.mkdtemp(prefix="otr-build-link-")
        self.addCleanup(shutil.rmtree, t, True)
        repo = os.path.join(t, "repo")
        os.makedirs(repo)
        shutil.copytree(os.path.join(ROOT, "prototype"), os.path.join(repo, "prototype"), symlinks=True)
        shutil.copytree(os.path.join(ROOT, "scripts"), os.path.join(repo, "scripts"))
        outside = os.path.join(t, "outside")
        os.makedirs(outside)
        mutate(os.path.join(repo, "prototype"), outside)
        r = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")], cwd=repo,
                           capture_output=True, text=True, timeout=60)
        return r, os.path.join(repo, "dist"), outside

    def test_symlinked_data_folder_refused(self):
        def mutate(p, outside):
            os.makedirs(os.path.join(outside, "data"))
            with open(os.path.join(outside, "data", "races.public.js"), "w", encoding="utf-8") as f:
                f.write("window.OTR_PUBLIC_RACES = []; // synthetic file outside prototype/\n")
            shutil.rmtree(os.path.join(p, "data"))
            os.symlink(os.path.join(outside, "data"), os.path.join(p, "data"))
        r, dist, _ = self.run_build(mutate)
        self.assertNotEqual(r.returncode, 0, "a build through a symlinked data/ folder must fail: " + (r.stdout + r.stderr)[-300:])
        self.assertFalse(os.path.exists(os.path.join(dist, "data", "races.public.js")), "the linked file was published")

    def test_symlinked_well_known_folder_refused(self):
        # An optional file reached through a linked folder is refused too, not silently copied.
        def mutate(p, outside):
            os.makedirs(os.path.join(outside, "wk"))
            with open(os.path.join(outside, "wk", "security.txt"), "w", encoding="utf-8") as f:
                f.write("Contact: synthetic\n")
            os.symlink(os.path.join(outside, "wk"), os.path.join(p, ".well-known"))
        r, dist, _ = self.run_build(mutate)
        self.assertNotEqual(r.returncode, 0, "a build through a symlinked .well-known/ folder must fail")
        self.assertFalse(os.path.exists(os.path.join(dist, ".well-known", "security.txt")))

    def test_plain_tree_still_builds(self):
        r, dist, _ = self.run_build(lambda p, outside: None)
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-300:])
        self.assertTrue(os.path.isfile(os.path.join(dist, "data", "races.2027.js")))

    def test_code_compares_realpaths(self):
        code = read_path(os.path.join(ROOT, "scripts", "build_site.py"))
        self.assertIn("realpath", code, "build_site.py does not resolve real paths")


# ---------------------------------------------------------------- W1 to W12 and section 4 wording (static half)
# The behaviour is in the journey (prototype/tests/journey.cases.js, steps named usage*). These checks are the cheap
# static guards that stop the wiring and the notice drifting apart.
PRIVACY_LINE_BASE = (
    "No account. Your trip time and plan choices stay in this browser, and a saved plan is deleted the next time you "
    "open the site after race day. We count a few actions, like opening a race page, as daily totals with nothing "
    "that identifies you. Our host, Cloudflare, handles your IP address to deliver and protect the site; our code "
    "never reads or stores it. Directions open in your own maps app; we never see your address.")
PRIVACY_LINE_REPORT = "If you report a wrong fact, we keep only a daily count for that race and reason."
# Section 4: the report sentence is added because "Report a wrong fact" ships in the same release.
PRIVACY_LINE = PRIVACY_LINE_BASE + " " + PRIVACY_LINE_REPORT
REPORT_THANKS = "Thanks. A person will check this against the organiser's site."
# Tech panel r2 finding 7: the buttons stay disabled after a failure, so "try again later" was untrue.
REPORT_FAILED = "Couldn't send. Reload the page to try again."
# Events with a call site in this build: all 11 on the list (R64). search_postal_used and postal_no_match belong to
# postal-code search, which is not on this branch: not sent, and not on the server or client list either.
WIRED_EVENTS = list(EVENTS)
NOT_WIRED_EVENTS = ["search_postal_used", "postal_no_match"]


def privacy_line():
    m = re.search(r"privacyLine\s*:\s*((?:\"[^\"]*\"\s*\+?\s*)+)", proto("config.js"))
    if not m:
        raise AssertionError("privacyLine not found in config.js")
    return "".join(re.findall(r"\"([^\"]*)\"", m.group(1)))


class TestUsageWiringStatic(unittest.TestCase):
    def test_privacy_line_exact(self):
        # Issue #48: the exact line (with counting and the report sentence) applies once usage.enabled is true. While
        # it is false, the sentences that don't describe counting or reporting stay word for word;
        # TestNoticeMatchesShippedFeatures checks the rest.
        if usage_enabled():
            self.assertEqual(privacy_line(), PRIVACY_LINE)
        else:
            line = privacy_line()
            for sentence in re.split(r"(?<=\.) ", PRIVACY_LINE_BASE):
                if not re.search(r"(?i)\bcount", sentence):
                    with self.subTest(sentence=sentence):
                        self.assertIn(sentence, line)

    def test_privacy_line_keeps_the_purge_phrase(self):
        self.assertIn(PURGE_WORDS, privacy_line())

    def test_counting_described_when_app_counts(self):
        # W10 / R1 guard: if app.js calls OTR_USAGE and the switch is on, the footer line must say we count (issue #48:
        # with usage.enabled false nothing is counted, so the line must not say it).
        if usage_enabled() and "OTR_USAGE" in js_scan(proto("app.js")).code:
            self.assertIn("We count a few actions", privacy_line())
        else:
            self.assertNotRegex(privacy_line(), r"(?i)\bwe count\b", "usage is off: the line must not say we count (#48)")



    def test_postal_events_not_sent_in_this_build(self):
        strings = set(js_scan(proto("app.js")).strings)
        self.assertEqual([e for e in NOT_WIRED_EVENTS if e in strings], [], "no postal search on this branch")

    def test_report_messages_exact(self):
        strings = js_scan(proto("app.js")).strings + js_scan(proto("config.js")).strings
        for msg in (REPORT_THANKS, REPORT_FAILED):
            with self.subTest(message=msg):
                self.assertIn(msg, strings)

    def test_report_control_label(self):
        strings = js_scan(proto("app.js")).strings + js_scan(proto("config.js")).strings
        self.assertIn("Report a wrong fact", strings)


    def test_report_choice_labels(self):
        cfg = proto("config.js")
        labels = re.findall(r"""\{\s*key:\s*"([a-z_]+)",\s*label:\s*"([^"]+)"\s*\}""", cfg)
        self.assertEqual([k for k, _ in labels], CHOICES)
        self.assertTrue(all(l.strip() for _, l in labels))




# ---------------------------------------------------------------- S12 / C5 harness self-test
import http.client
import browser_header_check as hc


class TestHeaderCheckServer(unittest.TestCase):
    """The real-browser check (tests/browser_header_check.py with prototype/tests/header_check.html) is only worth
    something if its server can fail. Hand-built requests here (never a proof of browser behaviour) show that a
    missing, null or foreign Origin and a missing or cross-site Sec-Fetch-Site are counted as failures and refused,
    that only counts are kept, and that it listens on 127.0.0.1 only."""

    def setUp(self):
        self.srv, self.tally = hc.start_server(0)
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)
        self.port = self.srv.server_address[1]
        self.own = "http://127.0.0.1:%d" % self.port

    def post(self, path, headers):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(c.close)
        body = b'{"event":"site_open"}'
        h = {"Content-Type": "application/json", "Content-Length": str(len(body))}
        h.update(headers)
        c.request("POST", path, body=body, headers=h)
        r = c.getresponse()
        r.read()
        return r.status

    def test_result_lines_come_from_page_text_only(self):
        # Control: a RESULT line inside a script, a comment or a style does not count; two real ones do.
        dom = ("<script>var s='RESULT: 9 passed, 0 failed'</script><!-- RESULT: 8 passed --><style>RESULT: 7</style>"
               "<p>RESULT: 1 passed, 0 failed, 0 skipped</p><p>RESULT: 2 passed, 0 failed, 0 skipped</p>")
        self.assertEqual(hc.result_lines(dom), ["RESULT: 1 passed, 0 failed, 0 skipped", "RESULT: 2 passed, 0 failed, 0 skipped"])

    def test_binds_loopback_only(self):
        self.assertEqual(self.srv.server_address[0], "127.0.0.1")

    def test_good_headers_pass(self):
        self.assertEqual(self.post("/api/event", {"Origin": self.own, "Sec-Fetch-Site": "same-origin"}), 204)
        self.assertEqual(self.tally.snapshot()["event"], {"posts": 1, "origin_ok": 1, "site_ok": 1, "answered_204": 1})

    def test_bad_headers_fail(self):
        cases = [
            ("Origin null", {"Origin": "null", "Sec-Fetch-Site": "same-origin"}, (0, 1)),
            ("Origin missing", {"Sec-Fetch-Site": "same-origin"}, (0, 1)),
            ("Origin foreign", {"Origin": "http://evil.example.test", "Sec-Fetch-Site": "same-origin"}, (0, 1)),
            ("Sec-Fetch-Site missing", {"Origin": self.own}, (1, 0)),
            ("Sec-Fetch-Site cross-site", {"Origin": self.own, "Sec-Fetch-Site": "cross-site"}, (1, 0)),
        ]
        for label, headers, (o, sfs) in cases:
            with self.subTest(case=label):
                self.tally.reset()
                self.assertEqual(self.post("/api/report", headers), 403)
                self.assertEqual(self.tally.snapshot()["report"], {"posts": 1, "origin_ok": o, "site_ok": sfs, "answered_204": 0})

    def test_keeps_counts_only(self):
        self.post("/api/event", {"Origin": "https://zqxcanary.example.test", "Sec-Fetch-Site": "same-origin", "Referer": "zqxcanary"})

        def leaves(v):
            if isinstance(v, dict):
                for x in v.values():
                    yield from leaves(x)
            else:
                yield v
        state = vars(self.tally)
        snap = {k: v for k, v in state.items() if k != "lock"}
        self.assertTrue(all(isinstance(v, int) or v is None for v in leaves(snap)), snap)
        self.assertNotIn("zqxcanary", json.dumps(snap))

    def test_unknown_paths_and_queries_refused(self):
        self.assertEqual(self.post("/api/other", {"Origin": self.own, "Sec-Fetch-Site": "same-origin"}), 404)
        self.assertEqual(self.post("/api/event?x=1", {"Origin": self.own, "Sec-Fetch-Site": "same-origin"}), 404)

    def test_page_present_and_uses_the_real_modules(self):
        html = proto("tests", "header_check.html")
        # header_check.enable.js (test-only) turns usage on for this page: the shipped config has it off until the D1
        # binding exists (tech panel r2 finding 7), and the check needs send.js to send.
        self.assertEqual(script_srcs(html), ["../config.js", "header_check.enable.js", "../data/races.public.js", "../send.js", "header_check.js"])

    def test_enabler_only_flips_the_switch(self):
        src = proto("tests", "header_check.enable.js")
        self.assertEqual(re.findall(r"OTR_CONFIG\.usage\.enabled\s*=\s*(\w+)", js_scan(src).code), ["true"])
        self.assertEqual(net_storage_hits(src), [])

    def test_runner_requires_a_clean_result_line(self):
        self.assertTrue(hc.RESULT_RE.fullmatch("RESULT: 9 passed, 0 failed, 0 skipped"))
        for bad in ("RESULT: 0 passed, 0 failed, 0 skipped", "RESULT: 9 passed, 1 failed, 0 skipped",
                    "RESULT: 9 passed, 0 failed, 1 skipped", "RESULT: 9 passed, 0 failed, 0 skipped x"):
            self.assertIsNone(hc.RESULT_RE.fullmatch(bad), bad)


# ================================================================ gate 11 round 3 (tech panel r2, build security review r2)
# Written test-first on Dec 6, 2026: they fail until the round 3 build lands. Sources: tech panel round 2 fixes 5, 6, 7
# and 9; build security review round 2 F11B-12 and F11B-13; proposed rules R63 and R64. Expected values come from those
# documents and the approved notice structure, never from app output.
import ast
import html as html_lib

POLICY_PAGES = ["privacy.html", "terms.html"]


def visible_text(html):
    """Page text as a reader sees it: comments, script and style removed, tags dropped, entities decoded."""
    return text_of(html)


def footer_links(html):
    """[(href, link text)] for every <a href> inside any <footer> element of a static page."""
    out = []
    for block in elements(strip_comments(html), "footer"):
        for a in elements(block.inner, "a"):
            if "href" in a.attrs:
                out.append((a.attrs["href"], visible_text(a.inner)))
    return out


# A placeholder left in the notice text: any [bracketed] text, TBD, TODO, "U decides", or a checklist code like (E5).
PLACEHOLDER_PATTERNS = [
    ("square-bracket text", r"\[[^\]]*\]"),
    ("TBD", r"(?i)\bTBD\b"),
    ("TODO", r"(?i)\bTODO\b"),
    ("U decides", r"(?i)\bU decides\b"),
    ("checklist code such as (E5) or (C5)", r"\((?:[A-Z]\d{1,2})\)"),
    ("lorem ipsum", r"(?i)\blorem\b"),
]
# This release has no postal-code search, no "Use my location" and no Global Privacy Control check (F11B-12, the final
# notice and terms). "No address or location" in the notice's "What we don't collect" is allowed: it promises absence.
FEATURE_NOT_SHIPPED_PATTERNS = [
    ("postal", r"(?i)postal|post code|postcode"),
    ("use my location", r"(?i)use my location|your location|location search|location services|geolocat"),
    ("Global Privacy Control", r"(?i)global privacy control|\bGPC\b|sec-gpc"),
    ("postal-data credits", r"(?i)statistics canada|canada post"),
]


class TestPlaceholderGuardSelf(unittest.TestCase):
    """The placeholder and feature guards must hit synthetic bad text and pass synthetic good text (R36)."""

    def test_hits_and_passes(self):
        bad = ["Last updated: [launch date]", "Contact: TBD", "for 13 months, U decides", "Ask us (E5).",
               "We check Global Privacy Control.", "Search by postal code", "Tap Use my location", "We honour GPC"]
        good = ["Last updated: December 6, 2026", "No address or location.", "Contact: see the repository's issues page."]
        pats = PLACEHOLDER_PATTERNS + FEATURE_NOT_SHIPPED_PATTERNS
        for t in bad:
            with self.subTest(bad=t):
                self.assertTrue(any(re.search(p, t) for _, p in pats), t)
        for t in good:
            with self.subTest(good=t):
                self.assertFalse(any(re.search(p, t) for _, p in pats), t)

    def test_footer_link_reader(self):
        h = '<main><a href="x.html">X</a></main><footer><p><a class="f" href="/privacy.html">Privacy</a> · <a href="terms.html"><span>Terms</span></a></p></footer>'
        self.assertEqual(footer_links(h), [("/privacy.html", "Privacy"), ("terms.html", "Terms")])


class TestPolicyPagesStatic(unittest.TestCase):
    """F11B-12 (1) and tech panel r2 finding 5: privacy.html and terms.html are static pages with no script, the same
    policy meta as index.html and 404.html, no unfilled placeholder and nothing about features that didn't ship."""

    def page(self, name):
        path = os.path.join(PROTO, name)
        self.assertTrue(os.path.exists(path), "prototype/%s missing (F11B-12)" % name)
        return read_path(path)

    def test_static_no_script(self):
        for name in POLICY_PAGES:
            h = self.page(name)
            with self.subTest(page=name):
                self.assertEqual([t.raw for t in start_tags(h, ("script",))], ['<script src="theme.js">'], "only the same-origin theme.js (Round 9)")
                self.assertEqual(inline_event_handlers(h), [], "an inline event handler")
                self.assertNotIn("javascript:", h.lower())
                self.assertEqual([t.name for t in start_tags(h, ("form", "input", "iframe", "object", "embed"))], [], "a form, field or embed")

    def test_same_policy_meta_as_index_and_404(self):
        want = index_policy_without_turnstile()
        self.assertEqual(want, csp_directives(proto("404.html")), "index.html and 404.html disagree; fix them first")
        for name in POLICY_PAGES:
            h = self.page(name)
            with self.subTest(page=name):
                self.assertEqual(csp_directives(h), want)
                tags = head_tags(h)
                self.assertTrue(tags and tags[0][0] == "meta" and "charset" in tags[0][1], "charset first")
                self.assertEqual(tags[1][1].get("http-equiv", "").lower(), "content-security-policy", "policy right after charset")
                self.assertTrue(any(t.attrs.get("name") == "referrer" and t.attrs.get("content") == "no-referrer" for t in start_tags(h, ("meta",))), "no referrer meta")

    def test_titles_and_headings(self):
        for name, word in (("privacy.html", "Privacy"), ("terms.html", "Terms")):
            h = self.page(name)
            with self.subTest(page=name):
                self.assertTrue(any(word in t.inner for t in elements(h, "title")), "no title with " + word)
                self.assertTrue(any(word in text_of(t.inner) for t in elements(h, "h1")), "no h1 with " + word)

    def test_no_unfilled_placeholder(self):
        for name in POLICY_PAGES:
            h = self.page(name)
            text = visible_text(h)
            for label, pat in PLACEHOLDER_PATTERNS:
                with self.subTest(page=name, placeholder=label):
                    # The raw file too: a bracket left in an attribute or comment is still an unfinished page.
                    self.assertIsNone(re.search(pat, text), "visible text has " + label)
                    self.assertIsNone(re.search(pat, h), "file has " + label)

    def test_last_updated_is_a_real_date(self):
        for name in POLICY_PAGES:
            with self.subTest(page=name):
                self.assertRegex(visible_text(self.page(name)),
                                 r"Last updated:\s*(?:[A-Z][a-z]+ \d{1,2}, 20\d\d|20\d\d-\d\d-\d\d)")

    def test_nothing_about_features_not_shipped(self):
        for name in POLICY_PAGES:
            text = visible_text(self.page(name))
            for label, pat in FEATURE_NOT_SHIPPED_PATTERNS:
                with self.subTest(page=name, feature=label):
                    self.assertIsNone(re.search(pat, text), label)


def _is_link_to(href, page, absolute_only=False):
    pats = [r"/%s" % re.escape(page)] if absolute_only else [r"(?:/|\./)?%s" % re.escape(page)]
    return any(re.fullmatch(p, href) for p in pats)


class TestFooterLinksStatic(unittest.TestCase):
    """F11B-12 (2), proposed R63: every page's footer links to Privacy and Terms. The static pages are checked here; the
    app's views (list, race, Clear my data, load error, Race not found) are checked in the journey (footerLinksEveryView).
    404.html is served at any unknown path, so its links must be root-relative."""

    def check(self, name, absolute_only):
        path = os.path.join(PROTO, name)
        self.assertTrue(os.path.exists(path), "prototype/%s missing" % name)
        links = footer_links(read_path(path))
        for page, text in (("privacy.html", "Privacy"), ("terms.html", "Terms")):
            with self.subTest(page=name, link=text):
                self.assertTrue(any(_is_link_to(h, page, absolute_only) and t == text for h, t in links),
                                "%s footer has no '%s' link to %s%s: %r" % (name, text, "/" if absolute_only else "", page, links))

    def test_404_footer(self):
        self.check("404.html", True)

    def test_privacy_footer(self):
        self.check("privacy.html", False)

    def test_terms_footer(self):
        self.check("terms.html", False)

    def test_app_footer_links_privacy_and_terms(self):
        # PR2: the boards have one footer link, "Privacy & terms", to the privacy and terms page (board 5).
        strings = js_scan(proto("app.js")).strings
        self.assertIn("privacy.html", strings)
        self.assertIn("Privacy & terms", strings)



class TestPrivacyPageContent(unittest.TestCase):
    """F11B-12 (4), proposed R63: the privacy page names what this release can send or write. Practical checks: the
    counting, the report control, the one storage key family otr:race:, the host seeing IP addresses, and one listed
    action per shipped event name (11)."""

    def text(self):
        path = os.path.join(PROTO, "privacy.html")
        self.assertTrue(os.path.exists(path), "prototype/privacy.html missing (F11B-12)")
        return read_path(path)

    # Issue #48: the counting, report-control and action-list checks apply while usage.enabled is true; while it is
    # false, TestNoticeMatchesShippedFeatures requires the opposite.
    def test_says_we_count_daily_totals(self):
        t = visible_text(self.text())
        if usage_enabled():
            self.assertRegex(t, r"(?i)\bwe count\b")
            self.assertRegex(t, r"(?i)daily (?:total|count)")
        else:
            self.assertNotRegex(t, r"(?i)\bwe count\b", "usage is off (#48); see TestNoticeMatchesShippedFeatures")
            self.assertNotRegex(t, r"(?i)daily (?:total|count)", "usage is off (#48); see TestNoticeMatchesShippedFeatures")

    def test_names_the_report_control(self):
        if usage_enabled():
            self.assertIn("Report a wrong fact", visible_text(self.text()))
        else:
            self.assertNotIn("Report a wrong fact", visible_text(self.text()),
                             "the report control is not shown while usage is off (#48)")

    def test_names_the_one_storage_key_family(self):
        t = visible_text(self.text())
        self.assertIn("otr:theme", t)  # Dec 11: the app writes only the theme (otr:race: plans were removed)
        self.assertEqual(sorted(set(re.findall(r"\botr:[a-z_]+:?", t))), ["otr:theme"], "a storage key the app doesn't write")

    def test_host_sees_ip_addresses(self):
        t = visible_text(self.text())
        self.assertIn("Cloudflare", t)
        self.assertRegex(t, r"IP address")
        self.assertRegex(t, r"(?i)do not store your starting point or your IP address")

    def test_one_listed_action_per_shipped_event(self):
        h = strip_comments(self.text())
        m = next((sec for head, sec in sections(h) if head.strip().lower() == "usage counts"), None)
        if not usage_enabled():
            self.assertIsNone(m, "a 'Usage counts' section while usage is off (#48); see TestNoticeMatchesShippedFeatures")
        else:
            self.assertIsNotNone(m, "no 'Usage counts' section (h2)")
            ul = next(iter(elements(m, "ul")), None)
            self.assertIsNotNone(ul, "the Usage counts section has no list of actions")
            items = start_tags(ul.inner, ("li",))
            self.assertEqual(len(items), len(EVENTS), "one listed action per event the release can send (%d)" % len(EVENTS))

    def test_links_to_terms_and_terms_links_back(self):
        self.assertTrue(any(t.attrs.get("href") in ("terms.html", "/terms.html", "./terms.html") for t in start_tags(self.text())), "no link to terms.html")
        path = os.path.join(PROTO, "terms.html")
        self.assertTrue(os.path.exists(path), "prototype/terms.html missing")
        self.assertTrue(any(t.attrs.get("href") in ("privacy.html", "/privacy.html", "./privacy.html") for t in start_tags(read_path(path))), "no link to privacy.html")


def build_lists():
    """REQUIRED and OPTIONAL from scripts/build_site.py, read with ast (no import, no run)."""
    tree = ast.parse(read_path(os.path.join(ROOT, "scripts", "build_site.py")))
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in ("REQUIRED", "OPTIONAL"):
                out[node.targets[0].id] = ast.literal_eval(node.value)
    return out


def run_build_on_copy(test, mutate):
    """Copy prototype/ and scripts/ to a temp repo, let mutate(repo) change it, run build_site.py there (R33)."""
    script = os.path.join(ROOT, "scripts", "build_site.py")
    test.assertTrue(os.path.exists(script), "scripts/build_site.py missing")
    t = tempfile.mkdtemp(prefix="otr-build-r3-")
    test.addCleanup(shutil.rmtree, t, True)
    repo = os.path.join(t, "repo")
    os.makedirs(repo)
    shutil.copytree(os.path.join(ROOT, "prototype"), os.path.join(repo, "prototype"), symlinks=True)
    shutil.copytree(os.path.join(ROOT, "scripts"), os.path.join(repo, "scripts"))
    extra = mutate(t, repo)
    r = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")], cwd=repo,
                       capture_output=True, text=True, timeout=60)
    return r, repo, extra


class TestBuildRequiresPolicyPages(unittest.TestCase):
    """F11B-12 (3), F11B-6 follow-up: both pages are REQUIRED in build_site.py, and a build missing either one fails."""

    def test_required_not_optional(self):
        lists = build_lists()
        for page in POLICY_PAGES:
            with self.subTest(page=page):
                self.assertIn(page, lists.get("REQUIRED", []))
                self.assertNotIn(page, lists.get("OPTIONAL", []))

    def test_required_list_is_the_eleven(self):
        self.assertEqual(sorted(build_lists().get("REQUIRED", [])), sorted(DIST_REQUIRED))

    def test_missing_page_fails_closed(self):
        for page in POLICY_PAGES:
            with self.subTest(page=page):
                def mutate(t, repo, page=page):
                    p = os.path.join(repo, "prototype", page)
                    if os.path.exists(p):
                        os.remove(p)
                r, repo, _ = run_build_on_copy(self, mutate)
                self.assertNotEqual(r.returncode, 0, "a build without %s must fail, not publish without it" % page)
                self.assertFalse(os.path.exists(os.path.join(repo, "dist")), "a failed build left a dist/ folder")


class TestBuildRefusesDistSymlink(unittest.TestCase):
    """Tech panel r2 finding 9: the old 'dist parent is the repo root' check could never fail (DIST is built from ROOT).
    What matters is that dist/ as a symlink is refused, so the build never deletes or writes through it."""

    def plant_link(self, target_inside_repo):
        def mutate(t, repo):
            target = os.path.join(repo, "elsewhere") if target_inside_repo else os.path.join(t, "outside")
            os.makedirs(target)
            with open(os.path.join(target, "keep.txt"), "w", encoding="utf-8") as f:
                f.write("synthetic file the build must not delete\n")
            os.symlink(target, os.path.join(repo, "dist"))
            return target
        return mutate

    def test_dist_symlink_outside_repo_refused(self):
        r, repo, target = run_build_on_copy(self, self.plant_link(False))
        self.assertNotEqual(r.returncode, 0, "a dist symlink to a folder outside the repo must stop the build")
        self.assertEqual(sorted(os.listdir(target)), ["keep.txt"], "the build deleted or wrote through the link")

    def test_dist_symlink_inside_repo_refused(self):
        r, repo, target = run_build_on_copy(self, self.plant_link(True))
        self.assertNotEqual(r.returncode, 0, "a dist symlink must stop the build wherever it points")
        self.assertEqual(sorted(os.listdir(target)), ["keep.txt"])

    def test_dead_parent_check_removed(self):
        code = read_path(os.path.join(ROOT, "scripts", "build_site.py"))
        self.assertIsNone(re.search(r"dirname\(\s*os\.path\.abspath\(\s*DIST\s*\)\s*\)\s*!=\s*ROOT", code),
                          "the dist-parent comparison can't fail (DIST = join(ROOT, 'dist')); remove it")


def config_usage_text():
    cfg = proto("config.js")
    m = re.search(r"\busage\s*:\s*\{(.*)\}\s*,?\s*\}\s*;?\s*$", cfg, re.S)
    if not m:
        raise AssertionError("no usage block in config.js")
    return m.group(1)


class TestUsageListsMatchShippedClient(unittest.TestCase):
    """F11B-13, proposed R64: the server allowlist (spec.js) and the client list (config.js) hold exactly the 11 names
    this release sends. The Node file checks the handler refuses the postal names."""

    def test_spec_and_config_lists_are_the_11(self):
        self.assertEqual(load_spec().get("events"), EVENTS)
        m = re.search(r"\bevents\s*:\s*(\[[^\]]*\])", config_usage_text())
        self.assertIsNotNone(m, "no events list in config.js usage")
        self.assertEqual(json.loads(re.sub(r",\s*\]", "]", m.group(1))), EVENTS)

    def test_postal_names_absent_everywhere(self):
        for rel in (("server", "functions", "_lib", "spec.js"), ("prototype", "config.js"), ("prototype", "app.js"), ("prototype", "send.js")):
            src = read_path(os.path.join(ROOT, *rel))
            for name in NOT_WIRED_EVENTS:
                with self.subTest(file="/".join(rel), name=name):
                    self.assertNotIn(name, src)


class TestUsageShipsSwitchedOff(unittest.TestCase):
    """Tech panel r2 finding 7: until the D1 binding exists every send would hit a 503, so config.js ships
    usage.enabled false (flipped in one commit at binding time). The journey and the Node file check that nothing is
    sent and the report control is hidden; here the committed value and the reworded failure message."""

    def test_enabled_false_in_committed_config(self):
        vals = re.findall(r"\benabled\s*:\s*(\w+)", config_usage_text())
        self.assertEqual(vals, ["false"])

    def test_failure_message_says_reload(self):
        strings = js_scan(proto("config.js")).strings + js_scan(proto("app.js")).strings
        self.assertIn(REPORT_FAILED, strings)
        self.assertNotIn("Couldn't send. Please try again later.", strings, "the old message promised a retry the page can't do")






# ---------------------------------------------------------------- Issue #48: the notice describes only what ships
# Usage counts and "Report a wrong fact" ship switched off (usage.enabled false; app.js shows no report control then).
# While they are off, the privacy page, the race-page privacy line and the terms must not describe them; corrections
# go to the public correction form. When a later commit sets usage.enabled true, the same tests turn round and fail
# until the text is back (and approved by the maintainer before that commit lands). Each check takes the switch as an
# argument so TestNoticeSwitchGuard can prove both directions on planted text.
def links_correction_form(html):
    """True when a real tag's href ends with /issues/new?template=correction.yml."""
    return any(t.attrs.get("href", "").endswith("/issues/new?template=correction.yml") for t in start_tags(html))

OFF_FEATURE_PHRASES = [
    ("says we count", r"(?i)\bwe count\b"),
    ("daily totals or counts", r"(?i)\bdaily (?:totals?|counts?)\b"),
    ("names 'Report a wrong fact'", r"(?i)\breport a wrong fact\b"),
    ("usage or report counts", r"(?i)\b(?:usage|report) counts?\b"),
    ("refers to 'the counts'", r"(?i)\bthe (?:daily )?counts\b"),
]
# Round 2 (B2): the off check also refuses any usage event name from config.js, the /api/ path, and a retention period
# in months next to keep, store or delete ("we keep the counts for 13 months"). A month count with no retention verb
# ("races in the next 13 months") and "deleted the next time you open the site" are not hits.
_MONTHS = (r"(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|eighteen|twenty-four)"
           r"[\s-]*months?")
_KEEP = r"(?:keep|keeps|kept|retain\w*|stor(?:e|es|ed)|delet\w*|remov\w*|purg\w*)"
RETENTION = re.compile(r"(?i)\b(?:%s\b[^.]{0,80}?\b%s|%s\b[^.]{0,80}?\b%s)\b" % (_KEEP, _MONTHS, _MONTHS, _KEEP))
SWITCH_ON_REMINDER = ("usage.enabled is true: in the same commit as the flip, approved by the maintainer, re-add the "
                      "counting and 'Report a wrong fact' text to privacy.html (with the 13-month retention sentence), "
                      "the config privacyLine, and terms.html (the 'Report a wrong fact' line and the daily counts "
                      "mention in its Privacy section), and restore the rendered 'we count' check in journey "
                      "usage_report (#48)")


def usage_events():
    m = re.search(r"\bevents\s*:\s*(\[[^\]]*\])", config_usage_text())
    if not m:
        raise AssertionError("no events list in config.js usage")
    return json.loads(re.sub(r",\s*\]", "]", m.group(1)))


def off_feature_hits(text):
    """Labels for every phrase in text that describes counting or reporting (used while usage.enabled is false)."""
    hits = [label for label, pat in OFF_FEATURE_PHRASES if re.search(pat, text)]
    hits += ["names the usage event %r" % e for e in usage_events() if re.search(r"\b%s\b" % re.escape(e), text)]
    if "/api/" in text:
        hits.append("names the /api/ path")
    hits += ["states a retention period (%r)" % m.group(0) for m in RETENTION.finditer(text)]
    return hits


def usage_enabled():
    vals = re.findall(r"\benabled\s*:\s*(\w+)", config_usage_text())
    if vals not in (["true"], ["false"]):
        raise AssertionError("usage.enabled is not one plain true or false: %r" % vals)
    return vals == ["true"]


def h2_texts(html):
    return [visible_text(h.inner) for h in elements(strip_comments(html), "h2")]


def h2_section(html, word):
    """HTML of the first h2 section whose heading contains word (case-insensitive), or None."""
    for heading, section in sections(strip_comments(html)):
        if word.lower() in visible_text(heading).lower():
            return section
    return None


def privacy_page_problems(enabled, html):
    text, heads = visible_text(html), h2_texts(html)
    if enabled:
        out = []
        if not any(re.search(r"(?i)usage counts", h) for h in heads):
            out.append(SWITCH_ON_REMINDER + ": privacy.html has no 'Usage counts' section")
        if not re.search(r"(?i)\breport a wrong fact\b", text):
            out.append(SWITCH_ON_REMINDER + ": privacy.html does not describe 'Report a wrong fact'")
        if not RETENTION.search(text):
            out.append(SWITCH_ON_REMINDER + ": privacy.html does not say how long the counts are kept")
        return out
    out = ["privacy.html has a section for a feature that is off: %r" % h for h in heads
           if re.search(r"(?i)usage counts|report(?:ing)? a wrong fact", h)]
    out += ["privacy.html " + label + " while usage.enabled is false" for label in off_feature_hits(text)]
    return out


def privacy_line_problems(enabled, line):
    if enabled:
        return [] if re.search(r"(?i)\bwe count\b", line) else [SWITCH_ON_REMINDER + ": the privacy line does not say we count"]
    out = ["the race-page privacy line mentions %r while usage.enabled is false" % m.group(0)
           for m in re.finditer(r"(?i)\bcount\w*|\breport\w*", line)]
    return out + ["the race-page privacy line " + label + " while usage.enabled is false" for label in off_feature_hits(line)]


def terms_page_problems(enabled, html):
    out = []
    section = h2_section(html, "correction")
    if section is None:
        out.append("terms.html has no Corrections section")
    elif not links_correction_form(section):
        out.append("terms.html's Corrections section does not link the correction form")
    said = re.search(r"(?i)\breport a wrong fact\b", visible_text(html))
    if enabled and not said:
        out.append(SWITCH_ON_REMINDER + ": terms.html does not mention 'Report a wrong fact'")
    if not enabled and said:
        out.append("terms.html tells users to use 'Report a wrong fact', which is not shown while usage.enabled is false")
    if not enabled:
        out += ["terms.html " + label + " while usage.enabled is false" for label in off_feature_hits(visible_text(html))
                if label != "names 'Report a wrong fact'"]
    return out


# Security C3: before a user leaves for the correction form, the page that links it says the form is on GitHub, needs a
# GitHub account, and makes what they write and their GitHub username public, and asks for no personal information.
# Facts, not wording: the maintainer sets the final text. Applies whatever the usage switch says.
CORRECTION_FORM_FACTS = [
    ("says the form is on GitHub", r"(?i)\bon (?:our )?GitHub\b"),
    ("says it needs a GitHub account",
     r"(?i)\b(?:needs?|requires?)\b[^.]{0,40}\bGitHub account\b|\bGitHub account\b[^.]{0,40}\b(?:needed|required)\b"
     r"|\bsign(?:ed)? in to GitHub\b"),
    ("says what you write is public", r"(?i)\b(?:what|everything|anything) you (?:write|post|type|send|enter)\b[^.]{0,80}?"
                                      r"\b(?:is|are|will be|becomes?) public\b"),
    ("says your GitHub username is public", r"(?i)\buser ?name\b[^.]{0,80}?\b(?:is|are|will be|becomes?) public\b"
                                            r"|\bpublic\b[^.]{0,40}\byour (?:GitHub )?user ?name\b"),
    ("asks for no personal information", r"(?i)\b(?:don['\u2019]t|do not)\s+(?:include|add|put|share|write)\b[^.]{0,40}"
                                         r"\bpersonal information\b"),
]


def correction_form_disclosure_problems(page, html):
    if not links_correction_form(html):
        return [page + " does not link the correction form"]
    text = visible_text(html)
    return [page + " links the correction form but never " + label for label, pat in CORRECTION_FORM_FACTS
            if not re.search(pat, text)]


def contact_section_problems(page, html):
    """Security C3 condition: readers may jump straight to Contact, so a Contact section that links the correction form
    carries the public-form facts itself, not only somewhere else on the page."""
    section = h2_section(html, "contact")
    if section is None:
        return [page + " has no Contact section"]
    if not links_correction_form(section):
        return []
    return [p.replace(page + " links", page + "'s Contact section links", 1)
            for p in correction_form_disclosure_problems(page, section)]


class TestCorrectionFormDisclosure(unittest.TestCase):
    """Security C3 (#48 round 2): both policy pages say what using the GitHub correction form makes public, and so does
    each page's Contact section when it links the form."""

    def test_privacy_contact_section(self):
        self.assertEqual(contact_section_problems("privacy.html", proto("privacy.html")), [])

    def test_terms_contact_section(self):
        self.assertEqual(contact_section_problems("terms.html", proto("terms.html")), [])

    def test_contact_checker_on_planted_text(self):
        form = '<a href="https://example.invalid/o/r/issues/new?template=correction.yml">Report a correction</a>'
        facts = (" The form is on GitHub and needs a GitHub account. What you write and your GitHub username are "
                 "public. Please don't include personal information.")
        elsewhere = "<h2>Corrections</h2><p>Use the " + form + "." + facts + "</p>"
        self.assertEqual(contact_section_problems("p", elsewhere + "<h2>Contact</h2><p>Use the " + form + "." + facts + "</p>"), [])
        bare = contact_section_problems("p", elsewhere + "<h2>Contact</h2><p>Use the " + form + " on our GitHub page.</p>")
        self.assertEqual(len(bare), 4, bare)  # account, what you write, username, personal information
        self.assertTrue(all(x.startswith("p's Contact section links the correction form but never") for x in bare), bare)
        self.assertEqual(contact_section_problems("p", elsewhere + "<h2>Contact</h2><p>Email us.</p>"), [])
        self.assertEqual(contact_section_problems("p", elsewhere), ["p has no Contact section"])

    def test_privacy_page(self):
        self.assertEqual(correction_form_disclosure_problems("privacy.html", proto("privacy.html")), [])

    def test_terms_page(self):
        self.assertEqual(correction_form_disclosure_problems("terms.html", proto("terms.html")), [])

    def test_checker_on_planted_text(self):
        form = '<a href="https://example.invalid/o/r/issues/new?template=correction.yml">Report a correction</a>'
        good = ("<p>Use the " + form + " form. The form is on GitHub and needs a GitHub account. What you write and "
                "your GitHub username are public; GitHub's privacy statement applies. Please don't include personal "
                "information.</p>")
        self.assertEqual(correction_form_disclosure_problems("p", good), [])
        self.assertEqual(correction_form_disclosure_problems("p", "<p>Email us.</p>"), ["p does not link the correction form"])
        cases = {
            "says it needs a GitHub account": good.replace(" and needs a GitHub account", ""),
            "says what you write is public": good.replace("What you write and your GitHub username are public",
                                                          "Your GitHub username is public"),
            "says your GitHub username is public": good.replace("What you write and your GitHub username are public",
                                                                "What you write is public"),
            "asks for no personal information": good.replace(" Please don't include personal information.", ""),
        }
        for label, html in cases.items():
            with self.subTest(missing=label):
                self.assertEqual(correction_form_disclosure_problems("p", html),
                                 ["p links the correction form but never " + label])
        self.assertEqual(len(correction_form_disclosure_problems("p", good.replace("are public", "are not public"))), 2,
                         "'not public' must not count as saying it is public")


class TestNoticeMatchesShippedFeatures(unittest.TestCase):
    """Issue #48 (independent suite PR-11): with the committed switch, the published text describes only what ships."""

    def test_privacy_page(self):
        self.assertEqual(privacy_page_problems(usage_enabled(), proto("privacy.html")), [])

    def test_race_page_privacy_line(self):
        self.assertEqual(privacy_line_problems(usage_enabled(), privacy_line()), [])

    def test_terms_page(self):
        self.assertEqual(terms_page_problems(usage_enabled(), proto("terms.html")), [])


class TestNoticeSwitchGuard(unittest.TestCase):
    """Issue #48 (d): the checks above follow the switch both ways. Planted synthetic pages, not the real ones."""
    FORM = '<a href="https://example.invalid/o/r/issues/new?template=correction.yml">Report a correction</a>'
    PRIV_ON = ("<h2>Usage counts</h2><ul><li>opening the site</li></ul><h2>Reporting a wrong fact</h2>"
               "<p>On a race page, \"Report a wrong fact\" adds one to a daily count.</p>"
               "<p>We keep the daily counts for 13 months, then delete them.</p><h2>Hosting</h2><p>Host.</p>")
    # Innocent sentences from the real pages stay in the off pages: they must not be hits (false-positive controls).
    PRIV_OFF = ("<h2>Saved</h2><p>A saved plan is deleted the next time you open the site after race day. Older versions "
                "saved your last search; those are deleted the next time you open the site.</p><h2>Hosting</h2><p>"
                "Cloudflare may show us traffic totals (for example, requests per day) that aren't tied to you. The list "
                "covers races in the next 13 months.</p><h2>Changes</h2><p>If we change what's saved or counted, we "
                "update this.</p>")
    TERMS_ON = "<h2>Corrections and removal</h2><ul><li>Use \"Report a wrong fact\".</li><li>Or the " + FORM + ".</li></ul>"
    TERMS_OFF = ("<h2>Using the site fairly</h2><ul><li>don't use scripts to send reports, counts or other requests"
                 "</li></ul><h2>Corrections and removal</h2><ul><li>Spot a wrong fact? Use the " + FORM + ".</li></ul>"
                 "<h2>Privacy</h2><p>How the site handles data is on the Privacy page.</p>")
    LINE_ON = "No account. We count a few actions as daily totals. If you report a wrong fact, we keep a daily count."
    LINE_OFF = "No account. Directions open in your own maps app; we never see your address."

    def test_switch_on_with_text_back_passes(self):
        self.assertEqual(privacy_page_problems(True, self.PRIV_ON), [])
        self.assertEqual(privacy_line_problems(True, self.LINE_ON), [])
        self.assertEqual(terms_page_problems(True, self.TERMS_ON), [])

    def test_switch_on_without_the_text_fails_with_the_reminder(self):
        for problems in (privacy_page_problems(True, self.PRIV_OFF), privacy_line_problems(True, self.LINE_OFF),
                         terms_page_problems(True, self.TERMS_OFF)):
            self.assertTrue(problems)
            self.assertTrue(all(SWITCH_ON_REMINDER in p for p in problems), problems)

    def test_switch_off_with_clean_text_passes(self):
        self.assertEqual(privacy_page_problems(False, self.PRIV_OFF), [])
        self.assertEqual(privacy_line_problems(False, self.LINE_OFF), [])
        self.assertEqual(terms_page_problems(False, self.TERMS_OFF), [])

    def test_switch_off_with_feature_text_fails(self):
        problems = privacy_page_problems(False, self.PRIV_ON)
        for want in ("section for a feature that is off: 'Usage counts'",
                     "section for a feature that is off: 'Reporting a wrong fact'",
                     "names 'Report a wrong fact'", "daily totals or counts"):
            with self.subTest(want=want):
                self.assertTrue(any(want in p for p in problems), problems)
        self.assertTrue(privacy_line_problems(False, self.LINE_ON))
        self.assertTrue(terms_page_problems(False, self.TERMS_ON))

    def test_switch_off_terms_with_daily_counts_fails(self):
        # B1: terms.html:63 at a5f1d00 still said "including the daily counts".
        html = self.TERMS_OFF.replace("How the site handles data is", "How the site handles data, including the daily "
                                      "counts and what our host sees, is")
        self.assertIn("terms.html daily totals or counts while usage.enabled is false", terms_page_problems(False, html))

    def test_switch_off_event_names_api_path_and_retention_fail(self):
        for planted, want in (("<p>We count race_open.</p>", "names the usage event 'race_open'"),
                              ("<p>Your browser sends plans_cleared.</p>", "names the usage event 'plans_cleared'"),
                              ("<p>Requests go to /api/ on this site.</p>", "names the /api/ path"),
                              ("<p>We keep them for 13 months, then delete them.</p>", "states a retention period"),
                              ("<p>Counts are deleted after thirteen months.</p>", "states a retention period")):
            for name, check, page in (("privacy", privacy_page_problems, self.PRIV_OFF),
                                      ("terms", terms_page_problems, self.TERMS_OFF)):
                with self.subTest(page=name, planted=planted):
                    problems = check(False, page + planted)
                    self.assertTrue(any(want in p for p in problems), problems)
        self.assertTrue(any("retention" in p for p in privacy_line_problems(False, "Plans are kept for 2 months.")))

    def test_switch_on_without_retention_sentence_fails(self):
        html = self.PRIV_ON.replace("<p>We keep the daily counts for 13 months, then delete them.</p>", "")
        self.assertEqual(privacy_page_problems(True, html),
                         [SWITCH_ON_REMINDER + ": privacy.html does not say how long the counts are kept"])

    def test_correction_form_link_required_either_way(self):
        for enabled in (True, False):
            self.assertIn("terms.html's Corrections section does not link the correction form",
                          terms_page_problems(enabled, "<h2>Corrections and removal</h2><p>Email us.</p>"))


if __name__ == "__main__":
    unittest.main()
