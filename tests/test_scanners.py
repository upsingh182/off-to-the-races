"""Self-tests for the repo's scanners (rules R35-R39): scripts/scan_pii.py, scripts/check_deps.py,
scripts/check_workflows.py, and the .gitleaks.toml config.

Every fake value is built from parts at test time, so no realistic fake email, phone number,
postal code, coordinate pair or key sits literally in this file (the real-repo canary scans this
file too). Planted trees live in temp dirs only. Expected outcomes come from the scan plan's
requirements, not from what the scanners return. Run from the repo root:
    python3 -m unittest tests.test_scanners -v
"""
import contextlib
import io
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import _files  # noqa: E402
import check_deps  # noqa: E402
import check_workflows  # noqa: E402
import scan_pii  # noqa: E402

try:
    import tomllib  # Python 3.11+
except ImportError:  # pragma: no cover - local Python 3.9
    tomllib = None


# ---------- minimal TOML reader for .gitleaks.toml (N4: the config check runs on any Python, never skips) ----------
# Covers only what .gitleaks.toml uses: [table], [[array of tables]], dotted [a.b] sub-tables, and single-line values
# (triple-quoted literal, 'literal', "basic", true/false, integers, arrays of those). Anything else raises ValueError,
# so a config change it can't read fails the test instead of passing unread. Cross-checked against tomllib when present.
_BARE_KEY = re.compile(r"[A-Za-z0-9_-]+")
_TRIPLE = "'" * 3
_BASIC_ESC = {'"': '"', "\\": "\\", "n": "\n", "t": "\t", "r": "\r"}


def _toml_value(text, i):
    """Parse one value starting at text[i]; return (value, next index)."""
    if text.startswith(_TRIPLE, i):
        j = text.find(_TRIPLE, i + 3)
        if j < 0:
            raise ValueError("unterminated multi-line literal (only single-line is supported)")
        return text[i + 3:j], j + 3
    c = text[i:i + 1]
    if c == "'":
        j = text.find("'", i + 1)
        if j < 0:
            raise ValueError("unterminated literal string")
        return text[i + 1:j], j + 1
    if c == '"':
        out, j = [], i + 1
        while j < len(text) and text[j] != '"':
            if text[j] == "\\":
                if text[j + 1:j + 2] not in _BASIC_ESC:
                    raise ValueError("unsupported escape in basic string")
                out.append(_BASIC_ESC[text[j + 1]])
                j += 2
            else:
                out.append(text[j])
                j += 1
        if j >= len(text):
            raise ValueError("unterminated basic string")
        return "".join(out), j + 1
    if c == "[":
        items, j = [], i + 1
        while True:
            while text[j:j + 1] in (" ", "\t"):
                j += 1
            if text[j:j + 1] == "]":
                return items, j + 1
            if j >= len(text):
                raise ValueError("unterminated array")
            v, j = _toml_value(text, j)
            items.append(v)
            while text[j:j + 1] in (" ", "\t"):
                j += 1
            if text[j:j + 1] == ",":
                j += 1
            elif text[j:j + 1] != "]":
                raise ValueError("bad array")
    m = re.compile(r"(true|false|[+-]?\d+)(?![\w.])").match(text, i)
    if not m:
        raise ValueError("unsupported value: " + text[i:i + 20])
    v = m.group(1)
    return (v == "true") if v in ("true", "false") else int(v), m.end()


def _mini_toml(text):
    root = {}
    cur = root
    for n, line in enumerate(text.splitlines(), 1):
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        m = re.fullmatch(r"(\[\[?)\s*([A-Za-z0-9_.-]+)\s*(\]\]?)\s*(#.*)?", s)
        if m:
            arr = m.group(1) == "[["
            if arr != (m.group(3) == "]]"):
                raise ValueError("line %d: bad table header" % n)
            parts = m.group(2).split(".")
            node = root
            for k in parts[:-1]:
                node = node.setdefault(k, {})
                if isinstance(node, list):
                    node = node[-1]
                if not isinstance(node, dict):
                    raise ValueError("line %d: %s is not a table" % (n, k))
            last = parts[-1]
            if arr:
                node.setdefault(last, [])
                if not isinstance(node[last], list):
                    raise ValueError("line %d: %s is not an array of tables" % (n, last))
                node[last].append({})
                cur = node[last][-1]
            else:
                if last in node:
                    raise ValueError("line %d: table %s defined twice" % (n, last))
                cur = node[last] = {}
            continue
        m = _BARE_KEY.match(s)
        if not m:
            raise ValueError("line %d: unsupported key" % n)
        key, i = m.group(0), m.end()
        while s[i:i + 1] in (" ", "\t"):
            i += 1
        if s[i:i + 1] != "=":
            raise ValueError("line %d: expected =" % n)
        i += 1
        while s[i:i + 1] in (" ", "\t"):
            i += 1
        val, i = _toml_value(s, i)
        rest = s[i:].strip()
        if rest and not rest.startswith("#"):
            raise ValueError("line %d: unexpected text after the value" % n)
        if key in cur:
            raise ValueError("line %d: key %s defined twice" % (n, key))
        cur[key] = val
    return root


# ---------- fake values, built at runtime ----------
def fake_email(domain=None):
    user = "runner" + secrets.token_hex(3)
    return user + chr(64) + (domain or ("fake" + secrets.token_hex(2) + ".test"))


def fake_phones():
    a, b, c = "604", "555", "01" + str(secrets.randbelow(90) + 10)
    return [
        "-".join([a, b, c]),
        "(" + a + ") " + b + "-" + c,
        "+1 " + " ".join([a, b, c]),
    ]


def fake_latlong():
    lat = "4" + str(secrets.randbelow(9)) + "." + str(1000 + secrets.randbelow(8999))
    lon = "-12" + str(secrets.randbelow(9)) + "." + str(1000 + secrets.randbelow(8999))
    return lat + ", " + lon


def fake_postal():
    # Letter-digit-letter digit-letter-digit, avoiding the A1A 1A1 placeholder.
    return "V" + str(1 + secrets.randbelow(8)) + "K" + " " + str(1 + secrets.randbelow(8)) + "L" + str(1 + secrets.randbelow(8))


NON_GIT_ROOTS = set()  # temp roots that are plain folders: scanners must be asked for the explicit non-git mode


class TempTree:
    def __init__(self, test):
        self.root = tempfile.mkdtemp(prefix="otr-scan-")
        NON_GIT_ROOTS.add(self.root)
        self.mode = {"non_git": True}
        test.addCleanup(shutil.rmtree, self.root, True)

    def write(self, rel, text):
        path = os.path.join(self.root, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
        return path


def git_repo(test, files, force_add=(), gitignore=""):
    """A throwaway git repo in a temp dir (test-side git only: init and add, no commit). files: {rel: text}."""
    if shutil.which("git") is None:
        test.skipTest("git not available")
    t = TempTree(test)
    if gitignore:
        t.write(".gitignore", gitignore)
    for rel, body in files.items():
        t.write(rel, body)

    def git(*args):
        subprocess.run(["git"] + list(args), cwd=t.root, check=True, capture_output=True, timeout=30)

    git("init", "-q")
    NON_GIT_ROOTS.discard(t.root)
    t.mode = {}
    git("add", "-A")
    for rel in force_add:
        git("add", "-f", "--", rel)
    return t


def rules_for(hits, rel=None):
    return {h[-1] for h in hits if rel is None or h[0] == rel}


def run_main(mod, root):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = mod.main([root] + (["--non-git"] if root in NON_GIT_ROOTS else []))
    return code, buf.getvalue()


# ---------- scan_pii ----------
class TestScanPII(unittest.TestCase):
    def test_email_caught(self):
        self.assertIn("email", scan_pii.scan_line("notes.md", "Contact " + fake_email() + " for details"))

    def test_example_and_noreply_email_not_flagged(self):
        for dom in ("example.org", "example.com", "users.noreply.github.com"):
            self.assertNotIn("email", scan_pii.scan_line("notes.md", "Write to " + fake_email(dom)), dom)

    def test_phone_formats_caught(self):
        for p in fake_phones():
            self.assertIn("phone", scan_pii.scan_line("notes.md", "Call " + p + " today"), "format " + str(len(p)))

    def test_latlong_caught(self):
        self.assertIn("latlong", scan_pii.scan_line("notes.md", "Start at " + fake_latlong()))

    def test_postal_in_non_exempt_file_caught(self):
        self.assertIn("postal", scan_pii.scan_line("notes.md", "Mail to Town " + fake_postal()))

    def test_postal_on_venue_lines_in_data_exempt(self):
        pc = fake_postal()
        for key in ("location", "venue", "address"):
            line = '"' + key + '": "1 Example Way, Exampleville, BC ' + pc + '",'
            self.assertNotIn("postal", scan_pii.scan_line("prototype/data/races.public.js", line), key)

    def test_postal_on_other_data_line_caught(self):
        line = '"name": "Exampleville Run ' + fake_postal() + '",'
        self.assertIn("postal", scan_pii.scan_line("prototype/data/races.public.js", line))

    def test_postal_on_venue_line_outside_data_caught(self):
        line = '"address": "1 Example Way, Exampleville, BC ' + fake_postal() + '",'
        self.assertIn("postal", scan_pii.scan_line("notes/data.js", line))

    def test_phone_without_separators_caught(self):
        digits = "604" + "555" + "01" + str(secrets.randbelow(90) + 10)
        self.assertIn("phone", scan_pii.scan_line("notes.md", "Call " + digits + " today"))

    def test_latlong_three_decimals_caught(self):
        lat = "4" + str(secrets.randbelow(9)) + "." + str(100 + secrets.randbelow(899))
        lon = "-12" + str(secrets.randbelow(9)) + "." + str(100 + secrets.randbelow(899))
        self.assertIn("latlong", scan_pii.scan_line("notes.md", "Start at " + lat + ", " + lon))

    def test_long_digit_ids_not_phone(self):
        for n in (11, 14, 20):
            run = "".join(str(secrets.randbelow(10)) for _ in range(n - 1)) + "7"
            self.assertNotIn("phone", scan_pii.scan_line("notes.md", "id " + run + " end"), str(n) + " digits")
            self.assertNotIn("phone", scan_pii.scan_line("notes.md", "events/" + run + "/register"), str(n) + " digits in path")

    def test_iso_dates_and_times_not_flagged(self):
        for v in ("2027-05-01", "2027-05-01T08:30:00", "2027-05-01T08:30:00Z", "2027-05-01 08:30", "20270110T081500",
                  "DTSTART:20270306T231500", "2026-12-05T17:20:00-08:00"):
            hits = scan_pii.scan_line("notes.md", "at " + v)
            self.assertEqual([h for h in hits if h in ("phone", "latlong")], [], v)

    def test_example_net_email_allowed(self):
        self.assertNotIn("email", scan_pii.scan_line("notes.md", "Write to " + fake_email("example.net")))

    def test_minified_data_line_postal_inside_venue_value_exempt(self):
        line = '{"id":"r1","address":"1 Example Way, Exampleville, BC ' + fake_postal() + '","name":"Example Run"}'
        self.assertNotIn("postal", scan_pii.scan_line("prototype/data/races.public.js", line))

    def test_minified_data_line_postal_outside_venue_value_caught(self):
        line = '{"id":"r1","address":"1 Example Way, Exampleville, BC","name":"Example Run ' + fake_postal() + '"}'
        self.assertIn("postal", scan_pii.scan_line("prototype/data/races.public.js", line))

    def test_street_address_caught(self):
        street = str(100 + secrets.randbelow(800)) + " Example " + "St"
        self.assertNotEqual(scan_pii.scan_line("notes.md", "Meet at " + street + " at noon"), [], "street address")

    def test_clean_line_has_no_hits(self):
        self.assertEqual(scan_pii.scan_line("notes.md", "Leave home by 8:15 AM for the 10K."), [])

    def test_scan_tree_finds_planted_values(self):
        t = TempTree(self)
        t.write("notes/a.md", "x " + fake_email() + "\n")
        t.write("notes/b.md", "y " + fake_phones()[0] + "\n")
        t.write("notes/c.md", "z " + fake_latlong() + "\n")
        rules = sorted({rule for _, _, rule in scan_pii.scan_tree(t.root, **t.mode)})
        self.assertEqual(rules, ["email", "latlong", "phone"])

    def test_output_never_contains_matched_value(self):
        # R35 canary: the scanner prints file, line and rule, never the value.
        t = TempTree(self)
        values = [fake_email(), fake_latlong(), fake_postal()] + fake_phones()
        t.write("notes/leak.md", "\n".join("value " + v for v in values) + "\n")
        code, out = run_main(scan_pii, t.root)
        self.assertEqual(code, 1)
        self.assertIn("notes/leak.md", out)
        for v in values:
            self.assertNotIn(v, out)
            for part in re.split(r"[\s,()@+-]+", v):
                if len(part) >= 4:
                    self.assertNotIn(part, out, "a fragment of a matched value was printed")


# ---------- check_deps ----------
class TestCheckDeps(unittest.TestCase):
    def tree(self):
        t = TempTree(self)
        t.write("index.html", '<!doctype html><script src="app.js"></script>\n')
        t.write("app.py", "import json\nimport os.path\nfrom collections import OrderedDict\n")
        return t

    def assertFails(self, t, msg):
        self.assertGreaterEqual(len(check_deps.scan_tree(t.root, **t.mode)), 1, msg)

    def test_clean_tree_passes(self):
        self.assertEqual(check_deps.scan_tree(self.tree().root, non_git=True), [])

    def test_manifests_fail(self):
        for rel in ("package.json", "requirements.txt", "package-lock.json", "sub/requirements-dev.txt", "pyproject.toml"):
            t = self.tree()
            t.write(rel, "{}\n")
            self.assertFails(t, rel)

    def test_offsite_script_fails(self):
        t = self.tree()
        t.write("page.html", '<script src="https://cdn.example.net/lib.js"></script>\n')
        self.assertFails(t, "off-site script")

    def test_protocol_relative_script_fails(self):
        t = self.tree()
        t.write("page.html", '<script src="//cdn.example.net/lib.js"></script>\n')
        self.assertFails(t, "protocol-relative script")

    def test_offsite_script_with_odd_end_tag_fails(self):
        t = self.tree()
        t.write("page.html", '<script src=//x.example.net/a.js></script\t\n bar>\n<p>after</p>\n')
        self.assertFails(t, "off-site script with an odd end tag")

    def test_commented_out_offsite_tag_does_not_count(self):
        t = self.tree()
        t.write("page.html", '<!-- <script src="https://x.example.net/a.js"></script> -->\n<p>ok</p>\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [], "a commented-out tag is not loaded by a browser")

    def test_inline_script_with_odd_end_tag_that_loads_offsite_fails(self):
        t = self.tree()
        t.write("page.html", '<script>fetch("https://x.example.net/d")</script\t\n bar>\n')
        self.assertFails(t, "inline script ending with an odd end tag")

    def test_offsite_text_in_a_comment_inside_inline_script_is_still_script(self):
        t = self.tree()
        t.write("page.html", '<script>var a = 1; // <!--\nfetch("https://x.example.net/d");\n</script>\n')
        self.assertFails(t, "off-site fetch after a comment-like text in a script")

    def test_css_import_fails(self):
        t = self.tree()
        t.write("style.css", '@import url(https://fonts.example.net/x.css);\n')
        self.assertFails(t, "css @import")

    def test_css_url_fails(self):
        t = self.tree()
        t.write("style.css", 'body { background: url("https://img.example.net/bg.png"); }\n')
        self.assertFails(t, "css url()")

    def test_non_stdlib_import_fails(self):
        t = self.tree()
        t.write("tool.py", "import requests\n")
        self.assertFails(t, "import requests")

    def test_non_stdlib_from_import_fails(self):
        t = self.tree()
        t.write("tool.py", "from yaml import safe_load\n")
        self.assertFails(t, "from yaml import")

    def test_stdlib_imports_pass(self):
        t = self.tree()
        t.write("tool.py", "import re, sys, json, hashlib, subprocess, urllib.parse\nfrom pathlib import Path\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_import_guarded_by_import_error_is_optional(self):
        t = self.tree()
        t.write("tool.py", "try:\n    import yaml\nexcept ImportError:\n    yaml = None\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_guarded_from_import_is_optional(self):
        t = self.tree()
        t.write("tool.py", "try:\n    from yaml import safe_load\nexcept (ImportError, OSError):\n    safe_load = None\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_import_guarded_by_other_exception_still_fails(self):
        t = self.tree()
        t.write("tool.py", "try:\n    import yaml\nexcept ValueError:\n    yaml = None\n")
        self.assertFails(t, "try/except ValueError is not an optional import")

    def test_tomllib_passes_on_any_python(self):
        t = self.tree()
        t.write("tool.py", "import tomllib\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_js_url_import_fails(self):
        for rel, body in (("app.js", 'import lib from "https://cdn.example.net/lib.js";\n'),
                          ("mod.mjs", "import { x } from 'https://cdn.example.net/x.mjs';\n"),
                          ("lazy.js", 'const m = await import("https://cdn.example.net/m.js");\n')):
            t = self.tree()
            t.write(rel, body)
            self.assertFails(t, rel)

    def test_js_src_assignment_fails(self):
        t = self.tree()
        t.write("loader.js", 'const s = document.createElement("script");\ns.src = "https://cdn.example.net/x.js";\n')
        self.assertFails(t, "el.src = off-site")

    def test_js_indirect_offsite_load_fails(self):
        # security-pr4 M3 / proposed R93: an off-site URL held in a constant or built by concatenation still counts.
        for rel, body in (("c.js", 'const U = "https://cdn.example.net/x.js";\nconst s = document.createElement("script");\ns.src = U;\n'),
                          ("k.js", 'const BASE = "https://api.example.net";\nfetch(BASE + "/items");\n'),
                          ("j.js", "const s = document.createElement('script');\ns.src = 'https:' + '//cdn.example.net/x.js';\n"),
                          ("a.js", 'const H = "https://cdn.example.net/x.js";\nel.setAttribute("src", H);\n')):
            t = self.tree()
            t.write(rel, body)
            self.assertFails(t, rel)

    def test_js_offsite_plain_link_without_loader_passes(self):
        t = self.tree()
        t.write("links.js", 'const MAPS = "https://maps.example.net/dir/";\na.href = MAPS + "?q=1";\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_js_local_imports_pass(self):
        t = self.tree()
        t.write("app.js", 'import a from "./a.js";\nconst b = await import("./b.js");\nimg.src = "logo.png";\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_inline_html_script_offsite_import_and_fetch_fail(self):
        # Line numbers worked out by hand: the offending statement is on line 3 (import) and line 2 (fetch).
        t = self.tree()
        t.write("a.html", "<p>x</p>\n<script>\nimport a from 'https://cdn.example.net/a.js';\n</script>\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("a.html", 3, "offsite-resource")])
        t = self.tree()
        t.write("b.html", "<script type=\"module\">\nfetch('https://api.example.net/x');\n</script>\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("b.html", 2, "offsite-resource")])

    def test_inline_script_end_tags_browsers_accept_still_scanned(self):
        # A script ends at "</script" followed by whitespace, "/" or ">", then anything up to ">".
        # The body before such an end tag is inline code and must be scanned for off-site loads.
        for end in ("</script >", "</script\t\n bar>", '</script foo="x">', "</script/>", "</SCRIPT\tfoo>", "</SCRIPT >"):
            with self.subTest(end=end):
                t = self.tree()
                t.write("page.html", "<p>x</p>\n<script>\nfetch('https://api.example.net/x');\n" + end + "\n")
                self.assertFails(t, "inline script ending " + repr(end))

    def test_unclosed_script_fails_by_name(self):
        # An unclosed script body never runs, but html.parser and browsers disagree about where it ends, so the check fails closed, by name and line.
        for body in ("<p>x</p>\n<script>\nfetch('./data.json');\n", "<script src=\"app.js\">\n<p>y</p>\n", "<p>a</p><script>"):
            with self.subTest(body=body):
                t = self.tree()
                t.write("page.html", body)
                hits = check_deps.scan_tree(t.root, **t.mode)
                self.assertIn("unclosed-script", [h[2] for h in hits], hits)
        t = self.tree()
        t.write("page.html", "<p>x</p>\n<script>\nfetch('./data.json');\n")
        self.assertIn(("page.html", 2, "unclosed-script"), check_deps.scan_tree(t.root, **t.mode))

    def test_closed_scripts_are_not_reported_unclosed(self):
        t = self.tree()
        t.write("page.html", "<script>var a = 1;</script >\n<script src=\"a.js\"></script>\n<script>var b;</SCRIPT\tx>\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    PLANTED_AMBIGUOUS = (
        ("comment-end-early", "<!--><script src=\"app.js\"></script><!-- -->\n"),
        ("comment-end-early", "<!---><script src=\"app.js\"></script><!-- -->\n"),
        ("comment-end-bang", "<!-- x --!><script src=\"app.js\"></script><!-- -->\n"),
        ("cdata", "<![CDATA[ x > <script src=\"app.js\"></script> ]]>\n"),
        ("self-closed-script", "<script/>fetch('./data.json')</script>\n"),
        ("self-closed-script", "<style/>p{}</style>\n"),
        ("escaped-script", "<script><!--<script></script>fetch('./data.json')</script>\n"),
        ("marked-section", "<![if IE]><script src=\"app.js\"></script><![endif]>\n"),
        ("comment-end-spaced", "<!-- x -- ><script src=\"app.js\"></script> -->\n"),
        ("comment-end-spaced", "<!-- x --\x0b><script src=\"app.js\"></script> -->\n"),
        ("comment-end-spaced", "<!-- x --\xa0><script src=\"app.js\"></script> -->\n"),
        ("marked-section", "<![if x> <script src=\"app.js\"></script> ]>\n"),
        ("unclosed-comment", "<p>a</p><!-- <script src=\"app.js\"></script>\n"),
        ("tag-inside-text-element", "<head><meta charset=\"utf-8\"><title><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'\"></title></head>\n"),
        ("tag-inside-text-element", "<noscript><meta name=\"referrer\" content=\"no-referrer\"></noscript>\n"),
        ("tag-inside-text-element", "<template><script src=\"app.js\"></script></template>\n"),
        ("tag-inside-text-element", "<textarea><link rel=\"stylesheet\" href=\"a.css\"></textarea>\n"),
        ("tag-inside-text-element", "<title><!--</title><script src=\"https://x.invalid/a.js\"></script>--></title>\n"),
        ("tag-inside-text-element", "<title>x</title\x0b><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'\">\n"),
        ("tag-inside-text-element", "<textarea><!--</textarea><img src=\"https://x.invalid/p.png\">--></textarea>\n"),
        ("tag-inside-text-element", "<title/><!--</title><script src=\"https://x.invalid/a.js\"></script>--></title>\n"),
        ("tag-inside-text-element", "<template/><meta name=\"referrer\" content=\"no-referrer\">\n"),
        ("plaintext", "<plaintext><p>x\n"),
    )

    def test_forms_browsers_and_html_parser_read_differently_fail_by_name(self):
        # Fail closed: comment endings, CDATA, <script/> and the double-escaped script state are reported by name, never guessed.
        for form, page in self.PLANTED_AMBIGUOUS:
            with self.subTest(form=form, page=page):
                t = self.tree()
                t.write("page.html", page)
                names = [h[2] for h in check_deps.scan_tree(t.root, **t.mode)]
                self.assertIn("ambiguous-markup-" + form, names, names)

    def test_ordinary_comments_and_escaped_text_stay_clean(self):
        t = self.tree()
        t.write("title.html", "<title>Privacy</title>\n<title>Tom &amp; Jerry</title>\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])
        t = self.tree()
        t.write("page.html", "<!-- a <script src=\"x.js\"> b -->\n<script>var s = '<!-- only a comment start';</script>\n<p>ok</p>\n")
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_inline_script_odd_end_tag_local_load_stays_clean(self):
        for end in ("</script >", "</script\t\n bar>", "</SCRIPT foo>"):
            with self.subTest(end=end):
                t = self.tree()
                t.write("page.html", "<script>\nfetch('./data.json');\n" + end + "\n<script src=\"app.js\"></script>\n")
                self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_end_tag_needs_tokenizer_whitespace_to_end_script(self):
        # The HTML tokenizer ends "</script" only on tab, LF, FF, CR, space, "/" or ">". Python's \s also
        # matches \v, \x1c-\x1f and Unicode spaces; a browser keeps reading the script past such a tag,
        # so the off-site load after it runs and must be found.
        for ch in ("\x0b", "\x1c", "\u00a0"):
            with self.subTest(ch=repr(ch)):
                t = self.tree()
                t.write("page.html", "<script>//</script" + ch + ">\nfetch('https://x.example.net/a')\n</script>\n")
                self.assertFails(t, "end tag with " + repr(ch) + " does not end the script")

    def test_end_tag_with_tokenizer_whitespace_ends_script(self):
        # Control: these do end the script, so the text after them is page text, not code.
        for ch in ("\t", "\f", "\r", " "):
            with self.subTest(ch=repr(ch)):
                t = self.tree()
                t.write("page.html", "<script>//</script" + ch + ">\nfetch('https://x.example.net/a')\n</script>\n")
                self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [], repr(ch))

    def test_js_fetch_xhr_beacon_websocket_fail(self):
        for body in ("fetch(`https://api.example.net/x`);\n",
                     "const r = new XMLHttpRequest();\nr.open('GET', 'https://api.example.net/x');\n",
                     "navigator.sendBeacon('//api.example.net/x', d);\n",
                     "new WebSocket('wss://api.example.net/x');\n",
                     "new EventSource('https://api.example.net/x');\n"):
            t = self.tree()
            t.write("net.js", body)
            self.assertFails(t, body)

    def test_plain_links_are_not_findings(self):
        t = self.tree()
        t.write("page.html", '<a href="https://example.net/page">x</a>\n<script>\nconst a = document.createElement("a");\n'
                             'a.href = "https://example.net/page";\nlocal("./x.js");\n</script>\n')
        t.write("links.js", 'const a = document.createElement("a");\na.href = "https://example.net/p";\na.setAttribute("href", "//example.net/q");\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_href_on_created_link_element_still_fails(self):
        t = self.tree()
        t.write("css.js", 'const l = document.createElement("link");\nl.href = "https://cdn.example.net/x.css";\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("css.js", 2, "offsite-resource")])

    def test_multiline_script_tag_fails(self):
        t = self.tree()
        t.write("page.html", '<script\n  defer\n  src="https://cdn.example.net/lib.js">\n</script>\n')
        self.assertFails(t, "script tag split across lines")

    def test_allowlist_with_r8_review_passes(self):
        t = self.tree()
        t.write("package.json", "{}\n")
        t.write("tool.py", "import requests\n")
        t.write("deps-allowlist.json", json.dumps({"allowed": [
            {"item": "manifest:package.json", "r8_review": "decision log entry (synthetic)"},
            {"item": "import:requests", "r8_review": "decision log entry (synthetic)"},
        ]}))
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_test_folders_are_scanned_like_everything_else(self):
        # Dec 10, 2026 (full checks): the indirect-URL rule no longer skips a folder named tests/.
        t = self.tree()
        t.write("tests/helper.js", 'const BASE = "https://api.example.net";\nfetch(BASE + "/items");\n')
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("tests/helper.js", 1, "offsite-resource")])

    def test_exact_url_allowlist_clears_only_that_url(self):
        t = self.tree()
        t.write("a.js", 'const U = "https://one.example.net/x.js";\nfetch(U);\n')
        t.write("b.js", 'const U = "https://two.example.net/x.js";\nfetch(U);\n')
        t.write("deps-allowlist.json", json.dumps({"allowed": [
            {"item": "offsite-url:a.js|https://one.example.net/x.js", "r8_review": "synthetic review"}]}))
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("b.js", 1, "offsite-resource")])
        # The same file with a second, different URL still fails.
        t.write("a.js", 'const U = "https://one.example.net/x.js";\nconst V = "https://three.example.net/y.js";\nfetch(U);\n')
        self.assertEqual([h[0] for h in check_deps.scan_tree(t.root, **t.mode)], ["a.js", "b.js"])

    def test_exact_url_entry_without_review_or_for_another_file_does_not_clear(self):
        for entry in ({"item": "offsite-url:a.js|https://one.example.net/x.js"}, {"item": "offsite-url:other.js|https://one.example.net/x.js", "r8_review": "synthetic review"},
                      {"item": "offsite-url:a.js|https://one.example.net", "r8_review": "synthetic review"}):
            t = self.tree()
            t.write("a.js", 'const U = "https://one.example.net/x.js";\nfetch(U);\n')
            t.write("deps-allowlist.json", json.dumps({"allowed": [entry]}))
            self.assertEqual(len(check_deps.scan_tree(t.root, **t.mode)), 1, json.dumps(entry))

    def test_allowlist_url_with_no_host_is_refused_and_reported(self):
        # LEG-3 C5: the bare "https://" entry would clear every URL built as "https://" + host.
        for bare in ("https://", "https:///x", "https://?q=1", "https:"):
            t = self.tree()
            t.write("a.js", 'const h = "example.net";\nfetch("https://" + h + "/x");\n')
            t.write("deps-allowlist.json", json.dumps({"allowed": [{"item": "offsite-url:a.js|" + bare, "r8_review": "synthetic review"}]}))
            hits = check_deps.scan_tree(t.root, **t.mode)
            self.assertIn(("deps-allowlist.json", 1, "allowlist-url-without-host"), hits, bare)
            self.assertIn("a.js", [h[0] for h in hits], bare)  # and it did not clear the code

    def test_allowlist_url_with_a_host_is_still_accepted(self):
        t = self.tree()
        t.write("a.js", 'const U = "https://one.example.net/x.js";\nfetch(U);\n')
        t.write("deps-allowlist.json", json.dumps({"allowed": [{"item": "offsite-url:a.js|https://one.example.net/x.js", "r8_review": "synthetic review"}]}))
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_the_repo_allowlist_has_no_host_less_entry(self):
        self.assertEqual(check_deps.hostless_entries(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), [])

    def test_allowlist_without_r8_review_still_fails(self):
        for entry in ({"item": "manifest:package.json"}, {"item": "manifest:package.json", "r8_review": "  "}):
            t = self.tree()
            t.write("package.json", "{}\n")
            t.write("deps-allowlist.json", json.dumps({"allowed": [entry]}))
            self.assertFails(t, json.dumps(entry))

    def test_output_is_file_line_rule_only(self):
        t = self.tree()
        t.write("page.html", '<script src="https://cdn.example.net/lib.js"></script>\n')
        code, out = run_main(check_deps, t.root)
        self.assertEqual(code, 1)
        self.assertIn("page.html", out)
        self.assertNotIn("cdn.example.net", out)


# ---------- check_workflows ----------
def good_workflow():
    sha = secrets.token_hex(20)  # 40 hex characters
    return (
        "name: t\n"
        "on:\n"
        "  push:\n"
        "  pull_request:\n"
        "permissions:\n"
        "  contents: read\n"
        "jobs:\n"
        "  build:\n"
        "    runs-on: ubuntu-latest\n"
        "    timeout-minutes: 5\n"
        "    steps:\n"
        "      - uses: actions/checkout@" + sha + " # v7.0.1\n"
        "        with:\n"
        "          persist-credentials: false\n"
        "      - name: Run\n"
        "        run: echo hi\n"
    ), sha


class TestCheckWorkflows(unittest.TestCase):
    def findings(self, text, name="ci.yml"):
        return check_workflows.check_text(name, text)

    def assertNewFinding(self, bad, msg, name="ci.yml"):
        good, _ = good_workflow()
        self.assertEqual(self.findings(good, name), [], "baseline must be clean")
        self.assertGreaterEqual(len(self.findings(bad, name)), 1, msg)

    def test_good_workflow_passes(self):
        good, _ = good_workflow()
        self.assertEqual(self.findings(good), [])
        self.assertEqual(self.findings(good, "tests.yml"), [])

    def test_unpinned_tag_fails(self):
        good, sha = good_workflow()
        self.assertNewFinding(good.replace("actions/checkout@" + sha + " # v7.0.1", "actions/checkout@v4"), "uses@v4")

    def test_branch_ref_fails(self):
        good, sha = good_workflow()
        self.assertNewFinding(good.replace("@" + sha + " # v7.0.1", "@main"), "uses@main")

    def test_short_sha_fails(self):
        good, sha = good_workflow()
        self.assertNewFinding(good.replace(sha, sha[:12]), "short sha")

    def test_sha_without_version_comment_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace(" # v7.0.1", ""), "no version comment")

    def test_missing_permissions_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("permissions:\n  contents: read\n", ""), "no permissions")

    def test_contents_write_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("contents: read", "contents: write"), "contents: write")

    def test_write_all_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("permissions:\n  contents: read\n", "permissions: write-all\n"), "write-all")

    def test_missing_timeout_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("    timeout-minutes: 5\n", ""), "no timeout")

    def test_second_job_without_timeout_fails(self):
        good, _ = good_workflow()
        extra = "  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo two\n"
        self.assertNewFinding(good + extra, "second job without timeout")

    def test_persist_credentials_missing_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("        with:\n          persist-credentials: false\n", ""), "no persist-credentials")

    def test_persist_credentials_true_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("persist-credentials: false", "persist-credentials: true"), "persist-credentials true")

    def test_pull_request_target_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("  pull_request:\n", "  pull_request_target:\n"), "pull_request_target")

    def test_workflow_run_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("  pull_request:\n", "  workflow_run:\n    workflows: [tests]\n"), "workflow_run")

    def test_event_text_in_run_fails(self):
        good, _ = good_workflow()
        expr = "${{ github.event.pull_request.title }}"
        self.assertNewFinding(good.replace("run: echo hi", 'run: echo "' + expr + '"'), "event text inline")
        block = "run: |\n          set -eu\n          echo \"" + expr + "\"\n"
        self.assertNewFinding(good.replace("run: echo hi\n", block), "event text in block")

    def test_head_ref_in_run_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("run: echo hi", "run: git checkout ${{ github.head_ref }}"), "head_ref")

    def test_secrets_in_tests_yml_fails(self):
        good, _ = good_workflow()
        bad = good.replace("        run: echo hi\n", "        env:\n          T: ${{ secrets.SOME_TOKEN }}\n        run: echo hi\n")
        self.assertGreaterEqual(len(self.findings(bad, "tests.yml")), 1)
        self.assertEqual(self.findings(bad, "security.yml"), [], "secrets are allowed in the allowlisted files")

    def test_job_level_write_permission_fails(self):
        good, _ = good_workflow()
        bad = good.replace("    timeout-minutes: 5\n", "    timeout-minutes: 5\n    permissions:\n      contents: write\n")
        self.assertNewFinding(bad, "job-level contents: write")

    def test_job_level_read_permission_passes(self):
        good, _ = good_workflow()
        ok = good.replace("    timeout-minutes: 5\n", "    timeout-minutes: 5\n    permissions:\n      contents: read\n")
        self.assertEqual(self.findings(ok), [])

    def test_event_text_in_github_script_fails(self):
        good, sha = good_workflow()
        step = ("      - uses: actions/github-script@" + sha + " # v7.0.1\n"
                "        with:\n"
                "          script: |\n"
                "            console.log('${{ github.event.issue.title }}')\n")
        self.assertNewFinding(good + step, "event text in github-script with: script:")

    def test_secrets_ban_does_not_depend_on_the_file_name(self):
        good, _ = good_workflow()
        bad = good.replace("        run: echo hi\n", "        env:\n          T: ${{ secrets.SOME_TOKEN }}\n        run: echo hi\n")
        # By hand: lines 1-15 are the header through `- name: Run`, line 16 is `env:`, line 17 holds the mention.
        want = [(17, "secrets-in-workflow")]
        for name in ("tests.yml", "ci.yml", "renamed.yml", "build.yaml", "TESTS.YML"):
            self.assertEqual(self.findings(bad, name), want, name)
        for name in check_workflows.SECRETS_ALLOWED:
            self.assertEqual(self.findings(bad, name), [], name)
        self.assertEqual(sorted(check_workflows.SECRETS_ALLOWED), ["scans.yml", "security.yml"])

    def test_secrets_inherit_in_tests_yml_fails(self):
        good, _ = good_workflow()
        bad = good + "  reuse:\n    uses: ./.github/workflows/other.yml\n    secrets: inherit\n"
        # Compare with the same text under another name, so an unrelated finding (such as a timeout
        # rule on the reusable-workflow job) can't make this pass.
        extra = set(r for _, r in self.findings(bad, "tests.yml")) - set(r for _, r in self.findings(bad, "security.yml"))
        self.assertTrue(extra, "secrets: inherit in tests.yml must add a finding")

    def test_quoted_permissions_key_write_all_fails(self):
        good, _ = good_workflow()
        self.assertNewFinding(good.replace("permissions:\n  contents: read\n", '"permissions": write-all\n'), "quoted permissions key")

    def test_flow_style_unpinned_step_fails(self):
        good, sha = good_workflow()
        step = "      - uses: actions/checkout@" + sha + " # v7.0.1\n        with:\n          persist-credentials: false\n"
        self.assertIn(step, good)
        self.assertNewFinding(good.replace(step, "      - {uses: actions/checkout@v4}\n"), "flow-style step")

    def test_secrets_by_function_or_index_in_tests_yml_fails(self):
        good, _ = good_workflow()
        for expr in ("${{ toJSON(secrets) }}", "${{ secrets['SOME_TOKEN'] }}"):
            bad = good.replace("        run: echo hi\n", "        env:\n          T: " + expr + "\n        run: echo hi\n")
            extra = set(r for _, r in self.findings(bad, "tests.yml")) - set(r for _, r in self.findings(bad, "security.yml"))
            self.assertTrue(extra, expr)

    def test_four_space_indent_still_checked(self):
        good, _ = good_workflow()
        wide = "\n".join(" " * (2 * (len(l) - len(l.lstrip(" ")))) + l.lstrip(" ") for l in good.splitlines()) + "\n"
        self.assertEqual(self.findings(wide), [], "4-space version of the clean workflow")
        self.assertGreaterEqual(len(self.findings(wide.replace("        timeout-minutes: 5\n", ""))), 1, "4-space, no timeout")

    def test_jobs_with_no_jobs_reported(self):
        text = "name: t\non:\n  push:\npermissions:\n  contents: read\njobs:\n"
        self.assertIn("no-jobs-detected", {r for _, r in self.findings(text)})

    def test_reusable_workflow_job_needs_no_timeout(self):
        good, sha = good_workflow()
        for ref in ("./.github/workflows/y.yml", "example-org/example-repo/.github/workflows/y.yml@" + sha + " # v1.0.0"):
            self.assertEqual(self.findings(good + "  reuse:\n    uses: " + ref + "\n"), [], ref)

    def test_event_text_on_hash_line_inside_run_block_fails(self):
        # Actions substitutes ${{ }} in the whole block before bash runs, so a "#" line in a run: block is not a comment.
        good, _ = good_workflow()
        expr = "${{ github.event.pull_request.body }}"
        block = "run: |\n          # title: " + expr + "\n          echo hi\n"
        bad = good.replace("run: echo hi\n", block)
        self.assertIn("event-text-in-run", {r for _, r in self.findings(bad)})

    def test_event_text_on_hash_line_inside_with_script_fails(self):
        good, sha = good_workflow()
        expr = "${{ github.event.pull_request.body }}"
        step = ("      - uses: actions/github-script@" + sha + " # v7.0.1\n"
                "        with:\n"
                "          script: |\n"
                "            # title: " + expr + "\n"
                "            console.log('hi')\n")
        self.assertIn("event-text-in-with", {r for _, r in self.findings(good + step)})

    def test_event_text_in_real_yaml_comment_not_flagged(self):
        good, _ = good_workflow()
        expr = "${{ github.event.pull_request.body }}"
        commented = good.replace("      - name: Run\n", "      # title: " + expr + "\n      - name: Run\n")
        self.assertIn("# title:", commented)
        self.assertEqual(self.findings(commented), [])

    def test_comment_lines_ignored(self):
        good, _ = good_workflow()
        self.assertEqual(self.findings("# uses: actions/checkout@v4\n# pull_request_target\n" + good), [])

    def test_real_workflows_pass(self):
        self.assertEqual(check_workflows.scan_tree(ROOT), [])
        self.assertGreaterEqual(len([f for f in os.listdir(os.path.join(ROOT, ".github", "workflows")) if f.endswith(".yml")]), 1)


# ---------- canaries: clean on the real repo, must hit on a planted tree (R36) ----------
class TestCanaries(unittest.TestCase):
    def test_scan_pii_canary(self):
        self.assertEqual(scan_pii.scan_tree(ROOT), [], "real repo should be clean")
        t = TempTree(self)
        t.write("planted.md", "x " + fake_email() + "\n")
        self.assertGreaterEqual(len(scan_pii.scan_tree(t.root, **t.mode)), 1, "scanner must hit a planted value")

    def test_check_deps_canary(self):
        self.assertEqual(check_deps.scan_tree(ROOT), [], "real repo should be clean")
        t = TempTree(self)
        t.write("package.json", "{}\n")
        self.assertGreaterEqual(len(check_deps.scan_tree(t.root, **t.mode)), 1, "guard must hit a planted manifest")

    def test_check_workflows_canary(self):
        self.assertEqual(check_workflows.scan_tree(ROOT), [], "real workflows should be clean")
        t = TempTree(self)
        good, sha = good_workflow()
        t.write(".github/workflows/bad.yml", good.replace("actions/checkout@" + sha + " # v7.0.1", "actions/checkout@v4"))
        self.assertGreaterEqual(len(check_workflows.scan_tree(t.root, **t.mode)), 1, "check must hit a planted unpinned action")

    def test_exit_codes(self):
        for mod in (scan_pii, check_deps, check_workflows):
            code, _ = run_main(mod, ROOT)
            self.assertEqual(code, 0, mod.__name__)
        t = TempTree(self)
        t.write("planted.md", "x " + fake_email() + "\n")
        self.assertEqual(run_main(scan_pii, t.root)[0], 1)


# ---------- shared file walker: what gets scanned (tech panel G9 #3) ----------
class TestFileCoverage(unittest.TestCase):
    def test_force_added_ignored_file_is_scanned(self):
        t = git_repo(self, {"notes/private.md": "x " + fake_email() + "\n"}, force_add=["notes/private.md"],
                     gitignore="notes/private.md\n")
        self.assertIn("email", rules_for(scan_pii.scan_tree(t.root, **t.mode), "notes/private.md"))

    def test_tracked_node_modules_manifest_caught(self):
        t = git_repo(self, {"index.html": "<p>hi</p>\n", "node_modules/pkg/package.json": "{}\n"},
                     force_add=["node_modules/pkg/package.json"], gitignore="node_modules/\n")
        self.assertTrue(any(h[0] == "node_modules/pkg/package.json" for h in check_deps.scan_tree(t.root, **t.mode)))

    def test_untracked_folder_does_not_make_an_import_local(self):
        t = git_repo(self, {"tool.py": "import requests\n", "pkg/__init__.py": "\n"})
        os.makedirs(os.path.join(t.root, "requests"))  # created after `git add`: untracked, and empty
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [("tool.py", 1, "non-stdlib-import")])
        self.assertEqual(check_deps.local_modules(t.root, **t.mode), {"tool", "__init__", "pkg"})

    def test_tracked_folder_still_counts_as_local(self):
        t = git_repo(self, {"tool.py": "import mylib\n", "mylib/data.txt": "x\n"})
        self.assertEqual(check_deps.scan_tree(t.root, **t.mode), [])

    def test_tracked_symlink_is_reported_not_skipped(self):
        t = git_repo(self, {"a.txt": "hello\n"})
        os.symlink("a.txt", os.path.join(t.root, "link.txt"))
        subprocess.run(["git", "add", "-A"], cwd=t.root, check=True, capture_output=True, timeout=30)
        for mod in (scan_pii, check_deps):
            self.assertEqual(mod.scan_tree(t.root), [("link.txt", 1, "symlink-skipped")], mod.__name__)

    def test_symlink_reported_in_non_git_mode_too(self):
        t = TempTree(self)
        t.write("a.txt", "hello\n")
        os.symlink("a.txt", os.path.join(t.root, "link.txt"))
        os.makedirs(os.path.join(t.root, "d"))
        os.symlink("d", os.path.join(t.root, "dirlink"))
        for mod in (scan_pii, check_deps):
            self.assertEqual(mod.scan_tree(t.root, non_git=True),
                             [("dirlink", 1, "symlink-skipped"), ("link.txt", 1, "symlink-skipped")], mod.__name__)

    def test_undecodable_name_is_reported_without_printing_raw_bytes(self):
        # A non-UTF-8 name cannot be created on every file system, so test the git listing decoder directly.
        names, problems = _files.split_listing(b"ok.txt\0caf\xe9.txt\0")
        self.assertEqual(names, ["ok.txt"])
        self.assertEqual(problems, [("caf\\xe9.txt", 1, "undecodable-name")])

    def test_git_ls_files_failure_is_loud_not_a_silent_walk(self):
        t = git_repo(self, {"a.txt": "hello\n"})
        with open(os.path.join(t.root, ".git", "index"), "wb") as fh:
            fh.write(b"not an index")
        for mod in (scan_pii, check_deps):
            self.assertEqual(mod.scan_tree(t.root), [(".", 0, "git-ls-files-failed")], mod.__name__)
            code, out = run_main(mod, t.root)
            self.assertEqual(code, 1)
            self.assertIn(".:0: git-ls-files-failed", out)

    def test_plain_folder_needs_the_explicit_non_git_flag(self):
        t = TempTree(self)
        t.write("a.txt", "hello\n")
        for mod in (scan_pii, check_deps):
            self.assertEqual(mod.scan_tree(t.root), [(".", 0, "not-a-git-work-tree")], mod.__name__)
            self.assertEqual(mod.scan_tree(t.root, non_git=True), [], mod.__name__)
            self.assertEqual(mod.main([t.root]) , 1)
            self.assertEqual(mod.main([t.root, "--non-git"]) , 0)

    def test_latin1_file_not_silently_skipped(self):
        t = TempTree(self)
        with open(os.path.join(t.root, "notes.md"), "wb") as fh:
            fh.write(b"caf\xe9 " + fake_email().encode("ascii") + b"\n")
        rules = rules_for(scan_pii.scan_tree(t.root, **t.mode), "notes.md")
        self.assertTrue("unreadable-file" in rules or "email" in rules, sorted(rules))

    def test_latin1_html_not_silently_skipped(self):
        t = TempTree(self)
        with open(os.path.join(t.root, "page.html"), "wb") as fh:
            fh.write(b"<p>caf\xe9</p>\n<script src=\"https://cdn.example.net/x.js\"></script>\n")
        self.assertTrue(any(h[0] == "page.html" for h in check_deps.scan_tree(t.root, **t.mode)))

    def test_empty_root_is_a_finding(self):
        for mod in (scan_pii, check_deps):
            t = TempTree(self)
            self.assertIn("no-files-scanned", rules_for(mod.scan_tree(t.root, **t.mode)), mod.__name__)

    def test_wrong_root_fails_exit_code(self):
        t = TempTree(self)
        for mod in (scan_pii, check_deps, check_workflows):
            self.assertEqual(run_main(mod, t.root)[0], 1, mod.__name__ + " must fail on a root with nothing to scan")


# ---------- blocklist job design (static text of scans.yml; the job stays commented until U's secret) ----------
class TestBlocklistJobDesign(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT, ".github", "workflows", "scans.yml"), encoding="utf-8") as fh:
            cls.text = fh.read()
        cls.active = "\n".join(l for l in cls.text.splitlines() if not l.lstrip().startswith("#"))

    def test_pipefail(self):
        self.assertIn("pipefail", self.text)
        self.assertRegex(self.text, r"set -\w*e\w*")

    def test_base_sha_validated(self):
        self.assertRegex(self.text, r"git (cat-file -e|rev-parse --verify|merge-base --is-ancestor)[^\n]*BASE")

    def test_reads_every_commit(self):
        self.assertIn("git log -p", self.text)

    def test_canary_token(self):
        self.assertRegex(self.text, r"(?i)canary")

    def test_strips_carriage_returns(self):
        self.assertIn("tr -d", self.text)

    def test_schedule_trigger_active(self):
        self.assertRegex(self.active, r"(?m)^\s+schedule:\s*$")
        self.assertRegex(self.active, r"(?m)^\s+-\s*cron:")


# ---------- tests.yml browser step (static text) ----------
class TestTestsWorkflowText(unittest.TestCase):
    def test_browser_step_uses_pipefail(self):
        with open(os.path.join(ROOT, ".github", "workflows", "tests.yml"), encoding="utf-8") as fh:
            text = fh.read()
        m = re.search(r"(?ms)^\s*- name: Browser tests.*?(?=^\s*- name:|\Z)", text)
        self.assertIsNotNone(m, "browser step missing")
        self.assertIn("set -euo pipefail", m.group(0))


# ---------- gitleaks config ----------
class TestGitleaksConfig(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT, ".gitleaks.toml"), encoding="utf-8") as fh:
            cls.text = fh.read()

    def test_extends_default_rules(self):
        self.assertRegex(self.text, r"(?m)^\[extend\]\s*$")
        self.assertRegex(self.text, r"(?m)^useDefault\s*=\s*true\s*$")

    def test_env_file_rule_present(self):
        self.assertIn("[[rules]]", self.text)
        self.assertRegex(self.text, r"\.env")

    def test_mini_toml_matches_tomllib(self):
        # N4: the fallback reader gives the same result as tomllib on the real config and on a sample; Python 3.11+
        # (CI) runs the cross-check. On older Pythons the sample's hand-written expected value still checks it.
        if tomllib is not None:
            self.assertEqual(_mini_toml(self.text), tomllib.loads(self.text))
        q3 = "'" * 3
        sample = ("a = 'x'\n[t]\nb = [\"p\", " + q3 + "q\\d" + q3 + "] # note\n"
                  "[[r]]\nc = true\n[[r]]\nc = 3\n  [r.s]\nd = \"e\\\"f\"\n")
        want = {"a": "x", "t": {"b": ["p", "q\\d"]}, "r": [{"c": True}, {"c": 3, "s": {"d": 'e"f'}}]}
        self.assertEqual(_mini_toml(sample), want)
        if tomllib is not None:
            self.assertEqual(tomllib.loads(sample), want)
        for bad in ("a = " + q3 + "x\n" + q3, "a = 1.5", "a = {b = 1}", "a = 1\na = 2", "[t]\n[t]", "a = 'x' junk"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    _mini_toml(bad)

    def test_parses_and_env_rule_behaves(self):
        # Runs on any Python: tomllib when present, otherwise the minimal reader above (N4, R38: never skips).
        cfg = tomllib.loads(self.text) if tomllib is not None else _mini_toml(self.text)
        self.assertIs(cfg["extend"]["useDefault"], True)
        env_rules = [r for r in cfg.get("rules", []) if "path" in r and re.search(r["path"], ".env")]
        self.assertEqual(len(env_rules), 1, "exactly one rule should flag a committed .env file")
        rule = env_rules[0]
        allow = [re.compile(p) for a in ([rule["allowlist"]] if isinstance(rule.get("allowlist"), dict) else rule.get("allowlists", []))
                 for p in a.get("paths", [])]

        def flagged(path):
            return bool(re.search(rule["path"], path)) and not any(p.search(path) for p in allow)

        for p in (".env", ".env.local", "prototype/.env", "config/.env.production"):
            self.assertTrue(flagged(p), p)
        for p in (".env.example", "prototype/.env.example", "README.md", "env.txt"):
            self.assertFalse(flagged(p), p)


if __name__ == "__main__":
    unittest.main()
