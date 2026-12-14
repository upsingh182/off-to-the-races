"""Static checks for the PR5 files (share, PDF/print, calendar, edge states). Python 3 standard library only.
Run from the repo root:
    python3 -m unittest tests.test_pr5_static -v

Written test-first from the PR5 spec. No skips (tests/test_no_skips.py forbids them): a missing file is a failure.
"""
import glob
from html.parser import HTMLParser
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")
NEW_JS = ["share.js", "share-model.js", "ics.js", "edge-states.js", "share-ui.js"]
ORDER = ["share.js", "share-model.js", "ics.js", "edge-states.js", "share-ui.js"]
FORBIDDEN = [
    "innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "fetch(", "XMLHttpRequest",
    "sendBeacon", "WebSocket", "localStorage", "sessionStorage", "indexedDB", "document.cookie", "import(",
]
ALLOWED_URLS = ("https://www.google.com/maps/dir/", "https://maps.google.com/help/terms_maps/", "https://policies.google.com/privacy")
URL_RE = re.compile(r"https?://[^\s\"'`)<>]*")


def read(*parts):
    p = os.path.join(PROTO, *parts)
    if not os.path.exists(p):
        raise AssertionError("missing file: " + os.path.relpath(p, ROOT))
    with open(p, encoding="utf-8") as f:
        return f.read()


def code_lines(text):
    """Source lines that are not whole-line // comments."""
    return [ln for ln in text.splitlines() if not ln.lstrip().startswith("//")]


class TestFilesExist(unittest.TestCase):
    def test_new_files_exist(self):
        for n in NEW_JS:
            self.assertTrue(os.path.isfile(os.path.join(PROTO, n)), n)


class TestForbiddenApis(unittest.TestCase):
    def test_no_forbidden_apis(self):
        for n in NEW_JS:
            src = read(n)
            for bad in FORBIDDEN:
                self.assertNotIn(bad, src, f"{n} contains {bad}")

    def test_urls_are_allowlisted(self):
        for n in NEW_JS:
            for m in URL_RE.findall(read(n)):
                self.assertTrue(m.startswith(ALLOWED_URLS), f"{n}: {m}")

    def test_no_routes_api(self):
        for n in NEW_JS:
            self.assertNotIn("routes.googleapis", read(n).lower(), n)
            self.assertNotIn("googleapis.com", read(n).lower(), n)


class TestBuildersDoNotReadTripData(unittest.TestCase):
    def test_no_trip_words_outside_comments(self):
        for n in ("share.js", "ics.js"):
            body = "\n".join(code_lines(read(n)))
            # core.pacificOffsetMinutes is the clock's UTC offset (BC keeps UTC-7 all year), not a trip length: allow that one name
            body = body.replace("pacificOffsetMinutes", "")
            for word in ("minutes", "tripMin", "leave"):
                self.assertIsNone(re.search(word, body, re.I), f"{n} mentions {word} outside a // comment")


class TestShareUi(unittest.TestCase):
    def test_dom_building_is_safe(self):
        src = read("share-ui.js")
        self.assertIn("textContent", src)
        self.assertIn("createElement", src)
        self.assertIn("setAttribute", src)

    def test_safe_href_helper(self):
        src = read("share-ui.js")
        self.assertIn("safeHref", src)
        for prefix in ("https://", "#", "blob:"):  # the calendar download uses a blob: URL; no data: scheme is allowed
            self.assertIn(prefix, src, prefix)
        # every href assignment goes through the helper
        for ln in code_lines(src):
            if re.search(r"setAttribute\(\s*[\"']href[\"']", ln) or re.search(r"\.href\s*=", ln):
                self.assertIn("safeHref", ln, ln.strip())


class TestPrintCss(unittest.TestCase):
    def setUp(self):
        self.css = read("styles.css")

    def _print_block(self):
        # all "@media print" blocks together (PR4 has one for the plan page, PR5 one for the shared plan)
        out, pos = [], 0
        while True:
            i = self.css.find("@media print", pos)
            if i == -1:
                break
            depth, j = 0, self.css.index("{", i)
            start = j
            while j < len(self.css):
                if self.css[j] == "{":
                    depth += 1
                elif self.css[j] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            else:
                raise AssertionError("unterminated @media print block")
            out.append(self.css[start:j + 1])
            pos = j
        self.assertTrue(out, "no @media print block")
        return "\n".join(out)

    def test_print_hides_controls(self):
        block = self._print_block()
        for sel in (".no-print", ".pz", ".tp", ".bgr", "button", "nav"):
            self.assertIn(sel, block, sel)
        self.assertRegex(block, r"display\s*:\s*none")

    def test_print_is_black_on_white(self):
        block = self._print_block()
        self.assertRegex(block, r"(?<![-\w])color\s*:\s*(#000(?:000)?|black)\b")
        self.assertRegex(block, r"background(?:-color)?\s*:\s*(#fff(?:fff)?|white)\b")

    def test_no_external_css(self):
        self.assertNotRegex(self.css, r"@import")
        self.assertNotRegex(self.css, r"url\(\s*[\"']?https?:")


class TestHeaders(unittest.TestCase):
    def test_csp_unchanged(self):
        h = read("_headers")
        self.assertIn("connect-src 'self'", h)
        self.assertNotIn("googleapis.com", h)
        self.assertNotIn("google.com", h)
        csp = re.search(r"Content-Security-Policy:\s*(.+)", h).group(1)
        for origin in re.findall(r"https?://[^\s;]+", csp):
            # PR4's approved bot check is the only third-party origin
            if origin not in ("https://challenges.cloudflare.com", "https://api.weather.gc.ca"):
                self.fail("third-party origin in CSP: " + origin)


class _ScriptCollector(HTMLParser):
    """Collects every <script> (attributes and body text) with a real HTML parser, so odd end tags such as </script\\t\\n bar> are handled
    by the parser's rules and not by a hand-written pattern."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.tags, self._open = [], None

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self._open = (dict(attrs), [])

    def handle_data(self, data):
        if self._open is not None:
            self._open[1].append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._open is not None:
            self.tags.append((self._open[0], "".join(self._open[1])))
            self._open = None

    def close(self):
        super().close()
        if self._open is not None:  # never closed: still a script, with whatever followed it as its body
            self.tags.append((self._open[0], "".join(self._open[1])))
            self._open = None


def script_tags(html):
    c = _ScriptCollector()
    c.feed(html)
    c.close()
    return c.tags


class TestScriptTags(unittest.TestCase):
    def test_planted_inline_scripts_are_seen_whatever_the_end_tag_looks_like(self):
        # Negative control: each planted page has an inline script (no src or a body); the check must see it.
        for end in ("</script>", "</SCRIPT >", "</script\t\n bar>", "</script foo=bar>"):
            with self.subTest(end=end):
                tags = script_tags('<p>x</p><script>alert(1)' + end + '<script src="ok.js"></script>')
                self.assertTrue(any("src" not in a or b.strip() for a, b in tags), repr(tags))
    def test_pages_loading_share_ui_load_modules_first(self):
        pages = [p for p in glob.glob(os.path.join(PROTO, "*.html")) if "share-ui.js" in open(p, encoding="utf-8").read()]
        self.assertTrue(pages, "no HTML page loads share-ui.js")
        for p in pages:
            html = open(p, encoding="utf-8").read()
            tags = script_tags(html)
            for attrs, body in tags:
                self.assertIn("src", attrs, f"inline script in {os.path.basename(p)}")
                self.assertEqual(body.strip(), "", f"inline script body in {os.path.basename(p)}")
                src = attrs["src"] or ""
                self.assertNotRegex(src, r"^(?:[a-z]+:)?//", f"cross-origin script {src}")
            srcs = [a["src"] for a, _ in tags]
            base = [os.path.basename(s.split("?")[0]) for s in srcs]
            idx = [base.index(n) for n in ORDER]
            self.assertEqual(idx, sorted(idx), f"{os.path.basename(p)}: wrong script order {base}")


if __name__ == "__main__":
    unittest.main()


class TestEcccLicenceLinkInShare(unittest.TestCase):
    """LEG-2 F9: the weather credit on the shared page and in the PDF sheet links the licence; the PDF prints the address too."""

    def test_share_ui_builds_the_note_through_credit_nodes(self):
        self.assertIn("core.creditNodes(h, m.weather.note)", read("share-ui.js"))
        self.assertIn("m.weather.tipsNote", read("share-ui.js"))

    def test_print_sheet_writes_the_licence_address_after_the_link(self):
        with open(os.path.join(PROTO, "styles.css"), encoding="utf-8") as f:
            css = f.read()
        self.assertIn('#print-plan a.lic::after{content:" (" attr(href) ")"}', css)
