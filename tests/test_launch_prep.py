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
  S1     _routes.json limits Functions to /api/*
  S2     only prototype/send.js may call fetch, with fixed options and fixed paths
  S5/S8  functions/ never reads an IP, the user agent, the cf object or cookies, logs nothing, reads no env var but DB
  spec   functions/_lib/spec.js lists the 13 events and 7 report choices of the design; race-ids.js equals the public ids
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
from test_prototype_static import csp_directives, head_tags, js_scan, net_storage_hits, sink_hits

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
FUNCS = os.path.join(ROOT, "functions")


def read_path(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def proto(*parts):
    return read_path(os.path.join(PROTO, *parts))


def exists(*parts):
    return os.path.exists(os.path.join(ROOT, *parts))


def script_srcs(html):
    html = re.sub(r"<!--.*?-->", "", html, flags=re.S)
    return re.findall(r"<script\b[^>]*\bsrc\s*=\s*[\"']([^\"']+)[\"']", html, re.I)


def public_ids():
    raw = proto("data", "races.public.js")
    body = raw.split("window.OTR_PUBLIC_RACES = ", 1)[1].strip().rstrip(";")
    return [r["id"] for r in json.loads(body)]


# ---------------------------------------------------------------- F11-1
class TestMonthFilterNotSaved(unittest.TestCase):
    """F11-1 (fix A10, recommended option): the month filter resets on reload; nothing writes otr:month."""

    def test_app_never_writes_or_reads_the_month_key(self):
        src = proto("app.js")
        self.assertIsNone(re.search(r"""\bset\(\s*["']month["']""", src), "app.js still saves the month filter")
        self.assertIsNone(re.search(r"""setItem\(\s*["']otr:month["']""", src), "app.js still saves otr:month")
        self.assertIsNone(re.search(r"""\bget(?:Item)?\(\s*["'](?:otr:)?month["']""", src), "app.js still reads a saved month")

    def test_app_removes_an_old_month_key(self):
        src = proto("app.js")
        self.assertRegex(src, r"""remove(?:Item)?\(\s*["'](?:otr:)?month["']""",
                         "no removal of an otr:month left by an older version")


# ---------------------------------------------------------------- F11-2
SHIPPED_SCRIPTS = ["config.js", "timeline.js", "data/races.public.js", "send.js", "app.js"]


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

    def test_clear_my_data_lede_says_next_visit(self):
        self.assertTrue(any(PURGE_WORDS in s for s in js_scan(proto("app.js")).strings),
                        "the Clear my data lede does not say '%s'" % PURGE_WORDS)

    def test_privacy_line_says_next_visit(self):
        cfg = proto("config.js")
        m = re.search(r"privacyLine\s*:\s*((?:\"[^\"]*\"\s*\+?\s*)+)", cfg)
        self.assertIsNotNone(m, "privacyLine not found in config.js")
        self.assertIn(PURGE_WORDS, "".join(re.findall(r"\"([^\"]*)\"", m.group(1))))


# ---------------------------------------------------------------- F11-5 / A9 / A13
# A13 allowlist. functions/ stays at the repo root (Pages reads it from there), so it is never in dist/.
DIST_REQUIRED = {"index.html", "404.html", "app.js", "timeline.js", "config.js", "send.js", "styles.css",
                 "data/races.public.js", "_headers", "_routes.json"}
# A14 and A16 pages: allowed in the output, required by their own tests once U approves the texts (E1, E2, E5).
DIST_OPTIONAL = {"privacy.html", "terms.html", ".well-known/security.txt"}
DIST_FORBIDDEN = {"README.md", "build-data.py", "data/races.sample.js", "data/races.js"}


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
        for d in ("prototype", "scripts", "functions"):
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
        self.assertFalse(any(f.startswith("functions/") for f in files), "functions/ must stay at the repo root")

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

    def test_dist_is_gitignored(self):
        self.assertIn("dist/", read_path(os.path.join(ROOT, ".gitignore")).split())


class TestNotFoundPage(unittest.TestCase):
    """A9: a top-level 404.html (static text, same policy meta, no script) so unknown paths get a real 404."""

    def page(self):
        path = os.path.join(PROTO, "404.html")
        self.assertTrue(os.path.exists(path), "prototype/404.html missing")
        return read_path(path)

    def test_no_script(self):
        self.assertIsNone(re.search(r"<script\b", self.page(), re.I))

    def test_same_policy_meta_as_index(self):
        self.assertEqual(csp_directives(self.page()), csp_directives(proto("index.html")))

    def test_policy_right_after_charset(self):
        tags = head_tags(self.page())
        self.assertTrue(tags and tags[0][0] == "meta" and "charset" in tags[0][1].lower())
        self.assertRegex(tags[1][1], r'http-equiv\s*=\s*"Content-Security-Policy"')

    def test_says_not_found_and_links_home(self):
        html = self.page()
        self.assertRegex(html, r"<h1\b[^>]*>[^<]*[Nn]ot found")
        self.assertRegex(html, r"""<a\s[^>]*href\s*=\s*["'](?:/|\./|index\.html)["']""")


# ---------------------------------------------------------------- A8 _headers, S1 _routes.json
CSP_HEADER = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; "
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
    def test_functions_only_on_api(self):
        path = os.path.join(PROTO, "_routes.json")
        self.assertTrue(os.path.exists(path), "prototype/_routes.json missing")
        self.assertEqual(json.loads(read_path(path)), {"version": 1, "include": ["/api/*"], "exclude": []})


# ---------------------------------------------------------------- S2 / S3 one client module
CLIENT_JS = ["app.js", "timeline.js", "config.js", "send.js"]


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
            if f in ("send.js", "data/races.public.js", "data/races.sample.js"):
                continue
            with self.subTest(file=f):
                self.assertEqual([h for h in net_storage_hits(proto(f)) if h in ("fetch", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "string:fetch", "string:sendBeacon")], [])

    def test_fetch_options_fixed(self):
        src = self.send()
        for pat in (r"""method\s*:\s*["']POST["']""", r"""credentials\s*:\s*["']omit["']""",
                    r"""referrerPolicy\s*:\s*["']no-referrer["']""", r"""cache\s*:\s*["']no-store["']""",
                    r"""mode\s*:\s*["']same-origin["']""", r"""keepalive\s*:\s*true"""):
            with self.subTest(option=pat):
                self.assertRegex(src, pat)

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
        self.assertTrue(files, "functions/ has no handler files")
        for p in files:
            with self.subTest(file=os.path.relpath(p, ROOT)):
                self.assertIsNone(re.search(r"\bfetch\s*\(", js_scan(read_path(p)).code))


class TestConnectSrcMatchesSendModule(unittest.TestCase):
    """S3: connect-src 'self' on a page that loads send.js and 'none' on every other page; nothing wider."""

    def test_index_connect_self(self):
        self.assertEqual((csp_directives(proto("index.html")) or {}).get("connect-src"), ["'self'"])

    def test_404_connect_matches_index(self):
        self.assertTrue(os.path.exists(os.path.join(PROTO, "404.html")), "prototype/404.html missing")
        self.assertEqual((csp_directives(proto("404.html")) or {}).get("connect-src"), ["'self'"])


# ---------------------------------------------------------------- S5 / S8 / S4 static checks on functions/
FORBIDDEN_IN_FUNCTIONS = [
    ("CF-Connecting-IP", r"cf-connecting-ip"),
    ("X-Forwarded-For", r"x-forwarded-for"),
    ("X-Real-IP", r"x-real-ip"),
    ("True-Client-IP", r"true-client-ip"),
    ("User-Agent", r"user-agent"),
    ("cf object", r"\.\s*cf\b|\[\s*[\"']cf[\"']\s*\]"),
    ("cookie", r"cookie"),
    ("console", r"\bconsole\b"),
    ("CORS header", r"access-control-"),
    ("sendBeacon", r"sendbeacon"),
]


class TestFunctionsStatic(unittest.TestCase):
    REQUIRED = ["functions/api/report.js", "functions/api/event.js", "functions/_lib/spec.js", "functions/_lib/race-ids.js"]

    def test_files_exist(self):
        self.assertEqual([f for f in self.REQUIRED if not exists(*f.split("/"))], [])

    def test_no_ip_headers_cf_cookies_or_logging(self):
        files = functions_js()
        self.assertTrue(files, "functions/ has no handler files")
        for p in files:
            src = read_path(p).lower()
            for label, pat in FORBIDDEN_IN_FUNCTIONS:
                with self.subTest(file=os.path.relpath(p, ROOT), name=label):
                    self.assertIsNone(re.search(pat, src))

    def test_no_env_var_but_db(self):
        # S8: no environment variables and no secrets; the D1 binding is the only capability.
        files = functions_js()
        self.assertTrue(files, "functions/ has no handler files")
        for p in files:
            code = js_scan(read_path(p)).code
            with self.subTest(file=os.path.relpath(p, ROOT)):
                self.assertEqual(sorted(set(re.findall(r"\benv\s*\.\s*([A-Za-z_$][\w$]*)", code)) - {"DB"}), [])
                self.assertIsNone(re.search(r"\benv\s*\[", code), "env read by computed name")

    def test_sql_is_fixed_and_capped(self):
        files = functions_js()
        self.assertTrue(files, "functions/ has no handler files")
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
        self.assertGreater(writes, 0, "no capped write statement found in functions/")


# ---------------------------------------------------------------- spec lists (design section 2 and 3)
EVENTS = ["site_open", "race_open", "search_text_used", "search_postal_used", "postal_no_match", "filter_surface_used",
          "plan_shown", "calendar_download", "directions_open", "organiser_link_click", "registration_link_click",
          "report_opened", "plans_cleared"]
CHOICES = ["date", "start_time", "distance", "start_area", "registration_link", "organiser_link", "surface"]


def load_spec():
    """functions/_lib/spec.js is a pure JSON literal: `export const SPEC = {...};` (design section 3)."""
    src = read_path(os.path.join(FUNCS, "_lib", "spec.js"))
    m = re.search(r"export\s+const\s+SPEC\s*=\s*(\{.*\})\s*;\s*$", re.sub(r"^\s*//.*$", "", src, flags=re.M), re.S)
    if not m:
        raise AssertionError("spec.js is not `export const SPEC = {JSON};`")
    return json.loads(m.group(1))


class TestUsageSpec(unittest.TestCase):
    def spec(self):
        self.assertTrue(exists("functions", "_lib", "spec.js"), "functions/_lib/spec.js missing")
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
        self.assertTrue(os.path.exists(path), "functions/_lib/race-ids.js missing")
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

    def test_app_reads_it(self):
        self.assertIn("hiddenRaceIds", js_scan(proto("app.js")).code)


if __name__ == "__main__":
    unittest.main()
