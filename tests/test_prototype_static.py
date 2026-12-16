"""Static checks on the Off to the Races prototype: data rules and safety rules.
Python 3 standard library only. Run from the repo root:
    python3 -m unittest tests.test_prototype_static -v

Expected values come from the requirements and decisions, never from what the code returns.
Behaviour (tips, focus, leave times, .ics) is tested in the browser journey page, not here.
"""
import glob
import json
import os
import re
import subprocess
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from html_parse import head_tags as _head_tags, script_tags, start_tags

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")

PUBLIC_RACE_KEYS = {
    "id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
    "registration_platform", "official_site", "registration_url", "distances", "source_checked", "faq",
    "checked_on",  # issue #47 (CEO decision Dec 7 2026): the day a race's facts were last checked, YYYY-MM-DD or null
}
PUBLIC_DISTANCE_KEYS = {"km", "name", "day", "start_time", "price", "status"}
BANNED_WORDS = ("verified", "safe", "approved")
# CTO decision (Dec 5 2026): venue postal codes stay, so ", BC" may be followed by "A1A 1A1".
BC_END = re.compile(r", BC(?: [A-Z]\d[A-Z] \d[A-Z]\d)?$")


def read(*parts):
    with open(os.path.join(PROTO, *parts), encoding="utf-8") as f:
        return f.read()


def load_public_races():
    raw = read("data", "races.public.js")
    marker = "window.OTR_PUBLIC_RACES = "
    assert marker in raw, "marker missing"
    body = raw.split(marker, 1)[1].strip()
    if body.endswith(";"):
        body = body[:-1]
    return raw, json.loads(body)


# ---------- Start-time format, written from the spec (not from timeline.js) ----------
def is_canonical_start_time(s):
    """Published start times read 'H:MM AM' or 'H:MM PM': hour 1-12 with no leading zero,
    two-digit minutes 00-59, one space, upper-case AM/PM."""
    if not isinstance(s, str):
        return False
    parts = s.split(" ")
    if len(parts) != 2 or parts[1] not in ("AM", "PM"):
        return False
    hm = parts[0].split(":")
    if len(hm) != 2:
        return False
    h, m = hm
    if not (h.isdigit() and m.isdigit()) or len(m) != 2 or not 1 <= len(h) <= 2 or h.startswith("0"):
        return False
    return 1 <= int(h) <= 12 and 0 <= int(m) <= 59


def has_logo_initials(org):
    """True for an organiser that is only logo initials ("RR"), or starts with a 1-3 capital token
    that spells the initials of the words after it ("DF Dirty Feet Races"). Real names that start
    with capitals ("BC Athletics", "UBC Trail Club", "RUNVAN") are fine."""
    if not org:
        return False
    org = org.strip()
    if re.fullmatch(r"[A-Z]{1,3}", org):
        return True
    m = re.match(r"([A-Z]{1,3}) (.+)$", org)
    if not m:
        return False
    tok, words = m.group(1), m.group(2).split()
    return len(words) >= len(tok) and "".join(w[0].upper() for w in words[:len(tok)]) == tok


# ---------- A small JavaScript scanner (test code) ----------
REGEX_PRECEDERS = set("(,=:[!&|?{};+-*%<>~^")
REGEX_KEYWORDS = {"return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw",
                  "yield", "await", "instanceof"}


class ScanResult:
    def __init__(self, code, strings, regexes, chains):
        self.code = code          # source with comments removed, string/regex bodies blanked, ${} kept as code
        self.strings = strings    # string literal and template chunk contents
        self.regexes = regexes    # regex literal bodies
        self.chains = chains      # string literals joined across '+' ("inner" + "HTML" -> "innerHTML")

    def __iter__(self):  # allows: code, strings = js_scan(src)
        return iter((self.code, self.strings))


class _Scanner:
    def __init__(self, src):
        self.s, self.i, self.n = src, 0, len(src)
        self.code, self.strings, self.regexes, self.toks = [], [], [], []

    def emit(self, text, kind="c"):
        self.code.append(text)
        if kind == "c":
            for ch in text:
                self.toks.append(("c", ch))

    def regex_allowed(self):
        tail = "".join(self.code[-60:]).rstrip()
        if not tail:
            return True
        if tail[-1] in REGEX_PRECEDERS:
            return True
        m = re.search(r"([A-Za-z_$][\w$]*)$", tail)
        return bool(m and m.group(1) in REGEX_KEYWORDS)

    def read_quoted(self, q):
        s, j, buf = self.s, self.i + 1, []
        while j < self.n and s[j] != q:
            if s[j] == "\\":
                buf.append(s[j:j + 2])
                j += 2
                continue
            buf.append(s[j])
            j += 1
        self.i = j + 1
        return "".join(buf)

    def read_regex(self):
        s, j, in_class = self.s, self.i + 1, False
        while j < self.n:
            c = s[j]
            if c == "\\":
                j += 2
                continue
            if c == "\n":
                break
            if c == "[":
                in_class = True
            elif c == "]":
                in_class = False
            elif c == "/" and not in_class:
                break
            j += 1
        body = s[self.i + 1:j]
        j += 1
        while j < self.n and (s[j].isalpha()):
            j += 1
        self.i = j
        return body

    def read_template(self):
        s = self.s
        self.i += 1
        buf = []
        self.emit("`", kind="t")
        has_expr = False
        while self.i < self.n:
            c = s[self.i]
            if c == "\\":
                buf.append(s[self.i:self.i + 2])
                self.i += 2
            elif c == "`":
                self.i += 1
                break
            elif s.startswith("${", self.i):
                has_expr = True
                self.strings.append("".join(buf))
                buf = []
                self.i += 2
                self.toks.append(("t", None))
                self.emit(" (")
                self.scan(stop_at_brace=True)  # interpolation is code
                self.emit(") ")
            else:
                buf.append(c)
                self.i += 1
        self.strings.append("".join(buf))
        self.emit("`", kind="t")
        self.toks.append(("t", None) if has_expr else ("s", self.strings[-1]))

    def scan(self, stop_at_brace=False):
        s = self.s
        depth = 0
        while self.i < self.n:
            c = s[self.i]
            nxt = s[self.i + 1:self.i + 2]
            if stop_at_brace and c == "{":
                depth += 1
            elif stop_at_brace and c == "}":
                if depth == 0:
                    self.i += 1
                    return
                depth -= 1
            if c == "/" and nxt == "/":
                j = s.find("\n", self.i)
                self.i = self.n if j < 0 else j
            elif c == "/" and nxt == "*":
                j = s.find("*/", self.i + 2)
                self.i = self.n if j < 0 else j + 2
            elif c in "'\"":
                text = self.read_quoted(c)
                self.strings.append(text)
                self.toks.append(("s", text))
                self.emit(c + c, kind="s")
            elif c == "`":
                self.read_template()
            elif c == "/" and self.regex_allowed():
                self.regexes.append(self.read_regex())
                self.toks.append(("r", None))
                self.emit("/~/", kind="r")
            else:
                self.emit(c)
                self.i += 1

    def chains(self):
        out, cur, plus = [], None, False
        for kind, v in self.toks:
            if kind == "c" and v.isspace():
                continue
            if kind == "s":
                if cur is not None and plus:
                    cur.append(v)
                else:
                    if cur is not None:
                        out.append("".join(cur))
                    cur = [v]
                plus = False
            elif kind == "c" and v == "+" and cur is not None and not plus:
                plus = True
            else:
                if cur is not None:
                    out.append("".join(cur))
                cur, plus = None, False
        if cur is not None:
            out.append("".join(cur))
        return out


def js_scan(src):
    sc = _Scanner(src)
    sc.scan()
    return ScanResult("".join(sc.code), sc.strings, sc.regexes, sc.chains())


SINK_NAMES = ("innerHTML", "outerHTML", "insertAdjacentHTML", "srcdoc")


def sink_hits(src):
    """Dangerous sinks and dynamic code, by name in code or spelled through strings (n["inner" + "HTML"])."""
    r = js_scan(src)
    hits = []
    for name in SINK_NAMES + ("eval",):
        if re.search(r"\b" + re.escape(name) + r"\b", r.code):
            hits.append(name)
    if re.search(r"\bdocument\s*\.\s*write(ln)?\b", r.code):
        hits.append("document.write")
    if re.search(r"\bnew\s+Function\b|\bFunction\s*\(", r.code):
        hits.append("Function")
    if re.search(r"\b(setTimeout|setInterval)\s*\(\s*(''|\"\"|`)", r.code):
        hits.append("string timer")
    for ch in r.chains:
        if ch.strip() in SINK_NAMES + ("eval", "write", "writeln"):
            hits.append("string:" + ch.strip())
    return hits


class TestScannerSelf(unittest.TestCase):
    """The scanner must not hide code. Each snippet hides a sink the old scanner missed."""

    def assertCaught(self, src, name):
        self.assertIn(name, " ".join(sink_hits(src)), src)

    def test_plain_sink(self):
        self.assertCaught("el.innerHTML = x;", "innerHTML")

    def test_regex_with_comment_opener(self):
        self.assertCaught("const r = /[/*]/; n.innerHTML = y; // */", "innerHTML")

    def test_regex_with_quote(self):
        self.assertCaught("const r = /[\"']/g; n.innerHTML = y; const s = \"a\";", "innerHTML")

    def test_regex_with_backtick(self):
        self.assertCaught("const r = /`/; n.outerHTML = y; const z = `a`;", "outerHTML")

    def test_regex_after_keyword(self):
        self.assertCaught("function f(s){ return /'/.test(s); } n.innerHTML = 1; const q = 'x';", "innerHTML")

    def test_division_is_not_regex(self):
        self.assertCaught("const half = total / 2; n.innerHTML = s; const q = 4 / 2;", "innerHTML")

    def test_template_interpolation_is_code(self):
        self.assertCaught("const t = `${n.innerHTML = x}`;", "innerHTML")

    def test_nested_template(self):
        self.assertCaught("const t = `a ${ `b ${n.outerHTML}` } c`;", "outerHTML")

    def test_template_with_object_braces(self):
        self.assertCaught("const t = `${ {a: 1}.a } ${n.insertAdjacentHTML('x', y)}`;", "insertAdjacentHTML")

    def test_bracket_access(self):
        self.assertCaught('n["innerHTML"] = x;', "string:innerHTML")

    def test_bracket_concatenation(self):
        self.assertCaught('n["inner" + "HTML"] = x;', "string:innerHTML")
        self.assertCaught("n['inner'+'HTML'] = x;", "string:innerHTML")

    def test_name_held_in_variable(self):
        self.assertCaught('const k = "outer" + "HTML"; n[k] = x;', "string:outerHTML")

    def test_eval_and_function(self):
        self.assertCaught('window["eval"](s);', "string:eval")
        self.assertCaught("const f = new Function(s);", "Function")
        self.assertCaught("eval(s);", "eval")
        self.assertCaught("document.write(s);", "document.write")

    def test_prose_and_comments_not_flagged(self):
        self.assertEqual(sink_hits('el.textContent = "Never use innerHTML here"; // innerHTML\n/* eval */'), [])

    def test_strings_seen(self):
        r = js_scan("const a = 'one'; const b = `two ${'three'} four`; const c = /five/;")
        for s in ("one", "two ", "three", " four"):
            self.assertIn(s, r.strings)
        self.assertEqual(r.regexes, ["five"])


class TestProvinceRule(unittest.TestCase):
    def test_accepted(self):
        for v in ["Vancouver, BC", "8901 Stanley Park Dr, Vancouver, BC V6G 3E2", "1 Main St, Exampleville, BC A1A 1A1"]:
            self.assertRegex(v, BC_END)

    def test_rejected(self):
        for v in ["Vancouver, BC, Canada", "Vancouver BC", "Vancouver, BC V6G3E2", "Vancouver, BC v6g 3e2",
                  "Vancouver, BC 12345", "Vancouver, B.C.", "Vancouver, BC V6G 3E2, Canada"]:
            self.assertNotRegex(v, BC_END)


class TestOrganiserRule(unittest.TestCase):
    def test_flagged(self):
        for v in ["RR", "RF Run for Water", "DF Dirty Feet Races", "TW Trail Whisperer", "A"]:
            self.assertTrue(has_logo_initials(v), v)

    def test_not_flagged(self):
        for v in ["BC Athletics", "UBC Trail Club", "RUNVAN", "Example Running Club", "5 Peaks Adventures",
                  "Run for Water", None, ""]:
            self.assertFalse(has_logo_initials(v), v)


class TestStartTimeSpec(unittest.TestCase):
    def test_accepted(self):
        for s in ["7:00 AM", "12:00 PM", "12:30 AM", "11:59 PM", "9:05 PM", "10:00 AM", "1:00 PM"]:
            self.assertTrue(is_canonical_start_time(s), s)

    def test_rejected(self):
        for s in ["13:00 PM", "7:60 AM", "0:30 AM", "", "7 AM", "07:00 AM", "7:00am", "7:00 a.m.", "7:5 AM",
                  "7:00  AM", " 7:00 AM", "7:00 AM PT", "19:00", None, 420]:
            self.assertFalse(is_canonical_start_time(s), repr(s))


class TestPublicData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw, cls.races = load_public_races()
        cls.dists = [(r["id"], d) for r in cls.races for d in r.get("distances") or []]

    def test_exactly_30_races(self):
        self.assertEqual(len(self.races), 30)

    def test_unique_ids(self):
        ids = [r["id"] for r in self.races]
        self.assertEqual(len(ids), len(set(ids)))

    def test_race_keys_allowlist(self):
        bad = {r["id"]: sorted(set(r) - PUBLIC_RACE_KEYS) for r in self.races if set(r) - PUBLIC_RACE_KEYS}
        self.assertEqual(bad, {})

    def test_distance_keys_allowlist(self):
        bad = [(rid, sorted(set(d) - PUBLIC_DISTANCE_KEYS)) for rid, d in self.dists if set(d) - PUBLIC_DISTANCE_KEYS]
        self.assertEqual(bad, [])

    def test_official_site_https(self):
        # SR-12: links are https only (tightened from http/https at gate 10).
        bad = [r["id"] for r in self.races if not re.match(r"^https://\S+$", r.get("official_site") or "")]
        self.assertEqual(bad, [])

    def test_date_start_in_2027(self):
        bad = [r["id"] for r in self.races if not re.match(r"^2027-\d{2}-\d{2}$", r.get("date_start") or "")]
        self.assertEqual(bad, [])

    def test_checked_on_null_or_real_date(self):
        # Issue #47: a race's checked_on, when the key is there, is null or a real calendar day written as ASCII YYYY-MM-DD.
        import datetime

        def ok(v):
            if v is None:
                return True
            if not isinstance(v, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", v):
                return False
            try:
                datetime.date.fromisoformat(v)
            except ValueError:
                return False
            return True
        bad = [(r["id"], r["checked_on"]) for r in self.races if "checked_on" in r and not ok(r["checked_on"])]
        self.assertEqual(bad, [])

    def test_faq_empty(self):
        bad = [r["id"] for r in self.races if r.get("faq") != []]
        self.assertEqual(bad, [])

    def test_no_midnight_start_time(self):
        bad = [(rid, d["start_time"]) for rid, d in self.dists if d.get("start_time") == "12:00 AM"]
        self.assertEqual(bad, [])

    def test_start_times_canonical(self):
        bad = [(rid, d["start_time"]) for rid, d in self.dists
               if d.get("start_time") is not None and not is_canonical_start_time(d["start_time"])]
        self.assertEqual(bad, [])

    def test_some_start_times_exist(self):
        self.assertGreater(sum(1 for _, d in self.dists if d.get("start_time")), 0)

    def test_distance_km_plausible(self):
        bad = [(rid, d["km"]) for rid, d in self.dists if d.get("km") is not None and not (0 < d["km"] <= 400)]
        self.assertEqual(bad, [])

    def test_prices_have_cad_prefix(self):
        # Decision D9 (K, Dec 5 2026): prices show with CAD, as "CAD $X".
        bad = [(rid, d["price"]) for rid, d in self.dists if d.get("price") is not None and not re.match(r"^CAD \$\d", d["price"])]
        self.assertEqual(bad, [])

    def test_province_written_bc(self):
        bad = []
        for r in self.races:
            for f in ("location", "address"):
                v = r.get(f)
                if not v:
                    continue
                # The full province name is blocked by the commit hook, not by a test.
                if re.search(r"\bB\.?C\.?(?![A-Za-z])", v) and not BC_END.search(v):
                    bad.append((r["id"], f, v, "should end with ', BC' (optionally then a postal code A1A 1A1)"))
        self.assertEqual(bad, [])

    def test_no_location_prefix(self):
        bad = [(r["id"], f, r[f]) for r in self.races for f in ("location", "address", "venue")
               if (r.get(f) or "").upper().startswith("LOCATION ")]
        self.assertEqual(bad, [])

    def test_organiser_not_initials(self):
        # Data-quality finding: "RR", "DF Dirty Feet Races", "RF Run for Water" (logo initials glued on).
        bad = [(r["id"], r["organizer"]) for r in self.races if has_logo_initials(r.get("organizer"))]
        self.assertEqual(bad, [])

    def test_distance_names_clean(self):
        # Page chrome is not a distance name: "Register 5K", "CAD", "CA plus taxes and processing fees 12K".
        bad = [(rid, d["name"]) for rid, d in self.dists if d.get("name")
               and re.match(r"^(Register\b|CAD?\b)", d["name"])]
        self.assertEqual(bad, [])

    def test_banned_words_in_names_and_statuses(self):
        bad = []
        for r in self.races:
            texts = [r.get("name"), r.get("organizer")] + [x for d in r.get("distances") or [] for x in (d.get("name"), d.get("status"))]
            for t in texts:
                for w in BANNED_WORDS:
                    if t and w in t.lower():
                        bad.append((r["id"], t, w))
        self.assertEqual(bad, [])

    def test_no_emails_in_file(self):
        self.assertNotIn("@", self.raw)

    def test_no_phone_numbers_in_file(self):
        pat = re.compile(r"(?:\+?1[-. ])?\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b")
        self.assertEqual(pat.findall(self.raw), [])

    def test_no_contact_fields(self):
        keys = set()
        for r in self.races:
            keys.update(r.keys())
            for d in r.get("distances") or []:
                keys.update(d.keys())
        bad = [k for k in keys if re.search(r"email|phone|tel|contact|mobile", k, re.I)]
        self.assertEqual(bad, [])


class TestConfig(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = read("config.js")
        cls.code, cls.strings = js_scan(cls.src)

    def test_defaults_match_requirements(self):
        m = re.search(r"\bdefaults\s*:\s*\{([^}]*)\}", self.code)
        self.assertIsNotNone(m, "defaults block missing")
        got = {k: int(v) for k, v in re.findall(r"(\w+)\s*:\s*(\d+)", m.group(1))}
        want = {"arriveBeforeStartMin": 45, "corralBeforeStartMin": 10, "gearCheckMin": 15,
                "firstRaceExtraMin": 15, "tripMin": 30}
        self.assertEqual({k: got.get(k) for k in want}, want)

    def test_tip_label(self):
        self.assertIsNotNone(re.search(r"\btipLabel\s*:", self.code))
        self.assertTrue(any(s.startswith("General guidance") for s in self.strings))


class TestSafety(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app_src = read("app.js")
        cls.app_code, cls.app_strings = js_scan(cls.app_src)
        cls.cfg_code, cls.cfg_strings = js_scan(read("config.js"))
        cls.html = read("index.html")

    def test_scanner_sees_strings(self):
        self.assertGreater(len(self.app_strings), 20)
        self.assertGreater(len(self.cfg_strings), 10)

    def test_no_dangerous_sinks(self):
        for f in ("app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "timeline.js", "config.js"):
            self.assertEqual(sink_hits(read(f)), [], f)

    def test_csp_meta_present(self):
        metas = [t for t in start_tags(self.html, ("meta",)) if t.attrs.get("http-equiv", "").lower() == "content-security-policy" and "content" in t.attrs]
        self.assertTrue(metas)
        csp = metas[0].attrs["content"]
        self.assertIn("default-src 'self'", csp)
        # Gate 11 (S3): index.html loads send.js, the one module allowed to POST to /api/*, so connect-src is 'self'.
        self.assertIn("connect-src 'self' https://api.weather.gc.ca;", csp)  # PR2 weather (Environment Canada)
        self.assertNotIn("unsafe-inline", csp)
        self.assertNotIn("unsafe-eval", csp)

    def test_no_offsite_resources(self):
        # Every served page, so a new test page is covered without editing this list.
        for page in [os.path.relpath(p, PROTO) for p in html_pages()]:
            html = read(page)
            self.assertEqual(offsite_refs(html), [], page)

    def test_offsite_check_catches_planted_loads(self):
        for html in ('<script src="https://x.invalid/a.js"></script>', '<LINK REL=stylesheet HREF=//x.invalid/a.css>',
                     '<img src="http://x.invalid/a.png">', '<p></p><iframe src="https://x.invalid/"></iframe><script src="ok.js"></script>'):
            with self.subTest(html=html):
                self.assertEqual(len(offsite_refs(html)), 1, html)
        self.assertEqual(len(offsite_refs('<script src="//a.invalid/1.js"></script><script src="//b.invalid/2.js"></script>')), 2)
        self.assertEqual(offsite_refs('<!-- <script src="https://x.invalid/a.js"></script> --><script src="a.js"></script>'), [])

    def test_inline_event_handler_check_catches_planted_handlers(self):
        for html in ('<body onload="x()">', '<a href="#" ONCLICK=x>y</a>', '<p onmouseover="a()" onfocus="b()">'):
            with self.subTest(html=html):
                self.assertTrue(inline_event_handlers(html), html)
        self.assertEqual(len(inline_event_handlers('<p onmouseover="a()" onfocus="b()">')), 2)
        self.assertEqual(inline_event_handlers('<p data-on="x" class="one">text onclick=x</p><!-- <p onclick=x> -->'), [])

    # End-tag forms browsers accept: a script ends at "</script" followed by whitespace, "/" or ">", then
    # anything up to ">". test_no_inline_script and the planted-page tests below all call this one helper,
    # so the planted pages prove exactly what the live check catches.
    @staticmethod
    def _inline_script_problems(html):
        return [repr((attrs, body)) for attrs, body in script_tags(html)
                if "src" not in attrs or body.strip() != ""]

    def test_no_inline_script(self):
        # Every served page, so a new test page is covered without editing this list.
        for page in [os.path.relpath(p, PROTO) for p in html_pages()]:
            html = read(page)
            self.assertEqual(self._inline_script_problems(html), [], page)
            self.assertEqual(inline_event_handlers(html), [], page + ": inline event handler")

    def test_inline_script_end_tags_browsers_accept_are_caught(self):
        for html in ("<p>x</p><script>run()</script >\n",
                     "<script>run()</script\t\n bar>\n",
                     '<script>run()</script foo="x">\n',
                     "<script>run()</script/>\n",
                     "<SCRIPT>run()</SCRIPT >\n",
                     "<script>\nrun()\n</script>\n"):
            with self.subTest(html=html):
                self.assertTrue(self._inline_script_problems(html), html)

    def test_external_script_with_spaced_end_tag_stays_allowed(self):
        for html in ('<script src="app.js"></script >\n',
                     '<script src="a.js"></script >\n<script src="b.js"></script>\n',
                     '<script defer src="a.js"></SCRIPT\tx>\n<script src="b.js"></script>\n'):
            with self.subTest(html=html):
                self.assertEqual(self._inline_script_problems(html), [], html)

    def test_end_tag_without_tokenizer_whitespace_does_not_end_script(self):
        # "</script" ends a script only on tab, LF, FF, CR, space, "/" or ">". After \v, \x1c or U+00A0
        # the body runs on to the next real end tag, so this external script has a non-empty body.
        for ch in ("\x0b", "\x1c", "\u00a0"):
            with self.subTest(ch=repr(ch)):
                html = '<script src="a.js"></script' + ch + '>run()</script>\n'
                self.assertTrue(self._inline_script_problems(html), repr(html))

    def test_banned_words_in_user_facing_strings(self):
        for name, strings in [("app.js", self.app_strings), ("config.js", self.cfg_strings)]:
            for s in strings:
                for w in BANNED_WORDS:
                    self.assertNotIn(w, s.lower(), f"{name}: {s!r}")


# ---------- Security checks added at gate 10 (SR-12, SR-15, SR-16, SR-7) ----------
def html_pages():
    """Every HTML page served from prototype/: the app page and all test pages."""
    return sorted(glob.glob(os.path.join(PROTO, "*.html")) + glob.glob(os.path.join(PROTO, "tests", "*.html")))


def head_tags(html):
    """(tag name, attributes as a dict) for each opening tag inside <head>, in order; comments are not tags."""
    return [(t.name, t.attrs) for t in _head_tags(html)]


def offsite_refs(html):
    """Raw start tags that load a script, stylesheet, image, frame or source from another origin (//, http:// or https://)."""
    return [t.raw for t in start_tags(html, ("script", "link", "img", "iframe", "source"))
            if any((t.attrs.get(k) or "").startswith(("//", "http://", "https://")) for k in ("src", "href"))]


def inline_event_handlers(html):
    """(tag, attribute) for every on<letters> attribute on a real tag."""
    return [(t.name, k) for t in start_tags(html) for k in t.attrs if k.startswith("on") and k[2:].isalpha() and k.isascii()]


def is_csp_meta(tag, attrs):
    return tag == "meta" and attrs.get("http-equiv", "").lower() == "content-security-policy"


def csp_directives(html):
    """The page's meta policy as {directive: [sources]}, or None when there is no policy meta."""
    for tag, attrs in head_tags(html):
        if is_csp_meta(tag, attrs):
            out = {}
            for part in attrs.get("content", "").split(";"):
                words = part.split()
                if words:
                    out[words[0].lower()] = words[1:]
            return out
    return None


class TestCspStrict(unittest.TestCase):
    """SR-15: a strict policy on every page. A meta policy only covers what comes after it, and some
    directives only work as a response header (checked on the live site at gate 11, not here)."""

    @classmethod
    def setUpClass(cls):
        cls.pages = {os.path.relpath(p, PROTO): open(p, encoding="utf-8").read() for p in html_pages()}

    def test_pages_found(self):
        self.assertIn("index.html", self.pages)
        self.assertGreaterEqual(len(self.pages), 4)

    def test_policy_meta_right_after_charset(self):
        for name, html in self.pages.items():
            with self.subTest(page=name):
                tags = head_tags(html)
                self.assertGreaterEqual(len(tags), 2, "head too short")
                self.assertTrue(tags[0][0] == "meta" and "charset" in tags[0][1], "first head tag is not meta charset")
                self.assertTrue(is_csp_meta(*tags[1]), "the policy meta is not the next tag after charset; found <%s %s>" % (tags[1][0], sorted(tags[1][1])))

    def test_script_src_is_self_only(self):
        for name, html in self.pages.items():
            with self.subTest(page=name):
                d = csp_directives(html)
                self.assertIsNotNone(d, "no policy meta")
                # PR3: only index.html (the app, where the planner shows the Turnstile widget) may add exactly
                # the Turnstile origin, for script and frame. Every other page stays 'self' only.
                if name == "index.html":
                    self.assertEqual(d.get("script-src"), ["'self'", "https://challenges.cloudflare.com"])
                    self.assertEqual(d.get("frame-src"), ["https://challenges.cloudflare.com"])
                else:
                    self.assertEqual(d.get("script-src"), ["'self'"])
                    self.assertNotIn("challenges.cloudflare.com", " ".join(sum(d.values(), [])))

    def test_object_src_none(self):
        for name, html in self.pages.items():
            with self.subTest(page=name):
                d = csp_directives(html) or {}
                self.assertEqual(d.get("object-src"), ["'none'"], "object-src 'none' missing")

    def test_base_form_connect_none(self):
        # Gate 11 (S3): connect-src is 'self' on a page that loads send.js (the one module allowed to call fetch),
        # and on 404.html, privacy.html and terms.html (they share index.html's policy, F11B-12); 'none' everywhere else.
        # Never wider than 'self'.
        for name, html in self.pages.items():
            d = csp_directives(html) or {}
            loads_send = any(re.search(r"(?:^|/)send\.js$", src) for src in [a.get("src") for a, _ in script_tags(html)] if src)
            for k in ("base-uri", "form-action", "connect-src"):
                with self.subTest(page=name, directive=k):
                    # PR2/PR3: index.html keeps 'self' (the trip-time lookup posts to /api/trip from the app).
                    want = ["'self'"] if k == "connect-src" and loads_send else ["'none'"]
                    if k == "connect-src" and name in ("index.html", "404.html", "privacy.html", "terms.html"):
                        want = ["'self'", "https://api.weather.gc.ca"]
                    self.assertEqual(d.get(k), want)

    def test_no_loose_sources(self):
        loose = {"'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'strict-dynamic'", "data:", "blob:", "http:", "https:"}
        for name, html in self.pages.items():
            with self.subTest(page=name):
                bad = []
                for k, srcs in (csp_directives(html) or {}).items():
                    for s in srcs:
                        # PR3: index.html alone may name exactly the Turnstile origin, in script-src and frame-src.
                        if (name == "index.html" and k in ("script-src", "frame-src")
                                and s == "https://challenges.cloudflare.com"):
                            continue
                        if s.lower() in loose or "*" in s or (re.match(r"https?:", s, re.I) and s != "https://api.weather.gc.ca"):
                            bad.append(k + " " + s)
                self.assertEqual(bad, [])

    def test_header_only_directives_not_in_meta(self):
        # Browsers ignore these in a meta policy; keeping them out stops anyone thinking they work there.
        for name, html in self.pages.items():
            with self.subTest(page=name):
                d = csp_directives(html) or {}
                self.assertEqual([k for k in ("frame-ancestors", "report-uri", "sandbox") if k in d], [])

    def test_referrer_meta_no_referrer(self):
        for name, html in self.pages.items():
            with self.subTest(page=name):
                self.assertTrue(any(t.attrs.get("name") == "referrer" and t.attrs.get("content") == "no-referrer" for t in start_tags(html, ("meta",))), "no referrer meta with no-referrer")


# Browser APIs that send data off the device, keep data outside localStorage, or open other windows.
# A new one needs a Security review first (SR-16, SR-25).
NET_STORAGE_PATTERNS = [
    ("fetch", r"\bfetch\b"),
    ("XMLHttpRequest", r"\bXMLHttpRequest\b"),
    ("sendBeacon", r"\bsendBeacon\b"),
    ("WebSocket", r"\bWebSocket\b"),
    ("EventSource", r"\bEventSource\b"),
    ("document.cookie", r"\bdocument\s*\.\s*cookie\b"),
    ("indexedDB", r"\bindexedDB\b"),
    ("sessionStorage", r"\bsessionStorage\b"),
    ("postMessage", r"\bpostMessage\b"),
    ("geolocation", r"\bgeolocation\b"),
    ("window.open", r"\bwindow\s*\.\s*open\b|(?<![\w$.])open\s*\("),
]
NET_STORAGE_NAMES = {"fetch", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "cookie", "indexedDB",
                     "sessionStorage", "postMessage", "geolocation"}


def net_storage_hits(src):
    """Listed APIs used in code, or spelled through strings (window["fe" + "tch"])."""
    r = js_scan(src)
    hits = [name for name, pat in NET_STORAGE_PATTERNS if re.search(pat, r.code)]
    hits += ["string:" + c.strip() for c in r.chains if c.strip() in NET_STORAGE_NAMES]
    return hits


class TestNoNetworkOrStorageApis(unittest.TestCase):
    def test_app_code_uses_none(self):
        for f in ("app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "timeline.js", "config.js"):
            with self.subTest(file=f):
                self.assertEqual(net_storage_hits(read(f)), [])

    def test_check_catches_planted_calls(self):
        planted = {
            "fetch": "fetch('/x');",
            "XMLHttpRequest": "const x = new XMLHttpRequest();",
            "sendBeacon": "navigator.sendBeacon('/x', d);",
            "WebSocket": "new WebSocket(u);",
            "EventSource": "new EventSource(u);",
            "document.cookie": "document.cookie = 'a=1';",
            "indexedDB": "indexedDB.open('db');",
            "sessionStorage": "sessionStorage.setItem('a', 1);",
            "postMessage": "parent.postMessage(d, '*');",
            "geolocation": "navigator.geolocation.getCurrentPosition(f);",
            "window.open": "window.open(u);",
            "string:fetch": 'window["fe" + "tch"](u);',
            "string:cookie": 'document["cookie"] = v;',
        }
        for name, src in planted.items():
            with self.subTest(api=name):
                self.assertIn(name, net_storage_hits(src))

    def test_prose_and_comments_not_flagged(self):
        self.assertEqual(net_storage_hits('el.textContent = "We never fetch or open anything"; // fetch\n/* sessionStorage */'), [])


# SR-7 caps and the bidi/control characters that can disguise text.
UNSAFE_CHARS = re.compile("[<>`\u0000-\u001f\u007f  ‪-‮⁦-⁩]")
LINK_FIELDS = ("official_site", "registration_url")
NOT_TEXT = ("id", "date_start", "date_end") + LINK_FIELDS
# Surfaces Quality expects in published data. Change this list only with a recorded decision.
SURFACES = {"Road", "Trail", "Track", "Mixed"}


def all_strings(v, path="$"):
    if isinstance(v, str):
        yield path, v
    elif isinstance(v, dict):
        for k, x in v.items():
            yield from all_strings(x, path + "." + k)
    elif isinstance(v, list):
        for i, x in enumerate(v):
            yield from all_strings(x, "%s[%d]" % (path, i))


def all_keys(v):
    if isinstance(v, dict):
        for k, x in v.items():
            yield k
            yield from all_keys(x)
    elif isinstance(v, list):
        for x in v:
            yield from all_keys(x)


class TestPublicFileInert(unittest.TestCase):
    """The committed public file is plain typed data that can't carry markup or code (SR-7, SR-12, SR-14)."""

    @classmethod
    def setUpClass(cls):
        cls.raw, cls.races = load_public_races()

    def test_ids_are_slugs(self):
        bad = [r.get("id") for r in self.races if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", str(r.get("id")))]
        self.assertEqual(bad, [])

    def test_links_https_only(self):
        bad = [(r["id"], f) for r in self.races for f in LINK_FIELDS
               if r.get(f) is not None and not re.match(r"^https://\S+$", r[f])]
        self.assertEqual(bad, [])

    def test_no_markup_or_hidden_characters(self):
        bad = [p for p, s in all_strings(self.races) if UNSAFE_CHARS.search(s)]
        self.assertEqual(bad, [])

    def test_length_caps(self):
        bad = []
        for r in self.races:
            if len(r.get("name") or "") > 80:
                bad.append((r["id"], "name"))
            for k, v in r.items():
                if k not in NOT_TEXT + ("name",) and isinstance(v, str) and len(v) > 120:
                    bad.append((r["id"], k))
            for d in r.get("distances") or []:
                bad += [(r["id"], "distances." + k) for k, v in d.items() if isinstance(v, str) and len(v) > 120]
        self.assertEqual(bad, [])

    def test_distance_status_from_config_list(self):
        m = re.search(r"\bdistanceStatuses\s*:\s*\[([^\]]*)\]", read("config.js"))
        self.assertIsNotNone(m, "config.js has no distanceStatuses list for published statuses to be checked against")
        allowed = set(re.findall(r"[\"']([^\"']*)[\"']", m.group(1)))
        bad = [(r["id"], d.get("status")) for r in self.races for d in r.get("distances") or []
               if d.get("status") is not None and d.get("status") not in allowed]
        self.assertEqual(bad, [])

    def test_surface_on_list(self):
        bad = [(r["id"], r.get("surface")) for r in self.races if r.get("surface") is not None and r["surface"] not in SURFACES]
        self.assertEqual(bad, [])

    def test_no_prototype_keys(self):
        # In a JS object literal a "__proto__" key sets the prototype, so it must never appear.
        self.assertEqual([k for k in all_keys(self.races) if k in ("__proto__", "constructor", "prototype")], [])

    def test_file_is_comments_plus_saved_on_plus_races(self):
        # F7 coupling (tech panel gate 10 round 2): the build writes the saved-on date as a top-level assignment
        # between the header comment and the races, and nothing else.
        m = re.fullmatch(r'(?://[^\n]*\n)+window\.OTR_PUBLIC_SAVED_ON = "\d{4}-\d{2}-\d{2}";\n'
                         r"window\.OTR_PUBLIC_RACES = (\[.*\]);\n?", self.raw, re.S)
        self.assertIsNotNone(m, 'file must be one comment block, then window.OTR_PUBLIC_SAVED_ON = "YYYY-MM-DD";, '
                                "then window.OTR_PUBLIC_RACES = [...]; and nothing else")
        self.assertIsInstance(json.loads(m.group(1)), list)


# ---------- Saved-on date coupling (tech panel gate 10 round 2, F7) ----------
# The app's "saved from the listing on <date>" text and the public file's saved date come from one value: the data
# build's --saved-on argument, written as window.OTR_PUBLIC_SAVED_ON. The app must read it, never hold its own copy,
# so the two can't drift. Ground truth: the committed public file was saved from the listings on 2026-12-05.
_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def _strip_js_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"(?m)(^|[^:\\])//[^\n]*", r"\1", text)


class TestSavedOnCoupling(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = read("data", "races.public.js")
        cls.app = read("app.js")

    def saved_on(self):
        hits = re.findall(r'(?m)^window\.OTR_PUBLIC_SAVED_ON = "(\d{4}-\d{2}-\d{2})";$', self.raw)
        self.assertEqual(len(hits), 1, "races.public.js needs exactly one top-level window.OTR_PUBLIC_SAVED_ON = \"YYYY-MM-DD\";")
        return hits[0]

    def test_public_file_sets_saved_on_once(self):
        self.assertEqual(self.raw.count("OTR_PUBLIC_SAVED_ON"), 1)
        self.assertEqual(self.saved_on(), "2026-12-05")

    def test_header_comment_names_the_same_date(self):
        so = self.saved_on()
        header = "\n".join(l for l in self.raw.split("\n") if l.startswith("//"))
        y, mo, d = so.split("-")
        human = "%s %d,? %s" % (_MONTHS[int(mo) - 1], int(d), y)
        self.assertRegex(header, r"saved (%s|%s)\b" % (re.escape(so), human), "header and OTR_PUBLIC_SAVED_ON disagree")


    def test_app_has_no_date_literal(self):
        code = _strip_js_comments(self.app)
        lits = re.findall(r"""["'`]\d{4}-\d{2}-\d{2}["'`]""", code)
        self.assertEqual(lits, [], "app.js holds its own date; read window.OTR_PUBLIC_SAVED_ON instead")





# ---------- Fact-age wording (issue #47 round 3, CEO decision Dec 7 2026; written test-first) ----------
# The line reads "Last checked on <Mon D, YYYY>. Details on organiser's website" (or the no-link form). "Last updated on"
# is retired. Behaviour (which date counts, link rules) is checked in the journey (fact_age, fact_age_r3).
class TestFactAgeWording(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.code = _strip_js_comments(read("app.js"))


    def test_retired_wording_absent(self):
        self.assertNotIn("Last updated on", self.code, "'Last updated on' is retired (CEO decision Dec 7 2026); use 'Last checked on'")

# ---------- One validator for the saved-on date (issue #47 round 2, Security and Tech panel review; test-first) ----------
# PUBLIC_SAVED_ON is the only place app.js reads window.OTR_PUBLIC_SAVED_ON. It keeps its public-data guard and checks
# the value with validIso (a real calendar day, so 2026-02-30 is rejected). Everything else, the fact-age line
# included, uses PUBLIC_SAVED_ON. The behaviour is checked in the journey (staleSavedOnOneValidator,
# staleSavedOnPrivateData); these static checks stop a second, looser reader from coming back.




class TestPrivateDataNotTracked(unittest.TestCase):
    """index.html also loads data/races.js, the private local build. It must never be committed (SR-7).
    Keeping it out of the deployed site is a gate 11 check."""

    def git(self, *args):
        r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, timeout=30)
        return r

    def test_races_js_is_gitignored(self):
        r = self.git("check-ignore", "-q", "prototype/data/races.js")
        self.assertEqual(r.returncode, 0, "prototype/data/races.js is not ignored by git " + r.stderr)

    def test_no_tracked_file_named_races_js(self):
        r = self.git("ls-files", "-z")
        self.assertEqual(r.returncode, 0, "git ls-files failed: " + r.stderr)
        files = [f for f in r.stdout.split("\0") if f]
        self.assertGreater(len(files), 0, "git listed no files")
        self.assertEqual([f for f in files if os.path.basename(f) == "races.js"], [])


# ---------- UX fixes (Dec 6 2026): control border contrast and the race-page note ----------
# WCAG 2.x relative luminance and contrast ratio, written from the WCAG definition (not from styles.css).
def _lin(v):
    x = v / 255
    return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4


def contrast_on_white(hex_colour):
    h = hex_colour.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    lum = 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)
    return 1.05 / (lum + 0.05)


def css_rules(css):
    """(selector list, declarations) for each top-level rule; @media blocks are flattened."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    css = re.sub(r"@media[^{]*\{((?:[^{}]*\{[^}]*\})*)\s*\}", r"\1", css)
    out = []
    for sel, body in re.findall(r"([^{}]+)\{([^}]*)\}", css):
        decls = {}
        for d in body.split(";"):
            if ":" in d:
                k, v = d.split(":", 1)
                decls[k.strip().lower()] = v.strip()
        out.append(([x.strip() for x in sel.split(",")], decls))
    return out


def border_colour_for(css, element):
    """The border colour the stylesheet gives a bare element (last matching rule wins), with var() resolved."""
    rules = css_rules(css)
    root = {}
    for sels, decls in rules:
        if ":root" in sels:
            root.update({k: v for k, v in decls.items() if k.startswith("--")})
    colour = None
    for sels, decls in rules:
        if element not in sels:
            continue
        if "border-color" in decls:
            colour = decls["border-color"]
        elif "border" in decls:
            m = re.search(r"(#[0-9a-fA-F]{3,6}\b|var\(--[\w-]+\))", decls["border"])
            colour = m.group(1) if m else colour
    for _ in range(5):
        m = re.fullmatch(r"var\((--[\w-]+)\)", colour or "")
        if not m:
            break
        colour = root.get(m.group(1))
    return colour


class TestControlContrast(unittest.TestCase):
    """WCAG 1.4.11: input and select borders reach 3:1 against white. The browser check (journey
    controlBorderContrast) measures the computed style; this one reads the stylesheet."""

    def test_formula_against_known_values(self):
        # Reference points from the WCAG definition: black on white is 21:1, white on white 1:1,
        # #767676 is the well-known lightest grey that passes 4.5:1 (4.54); the 3:1 boundary sits between
        # #949494 (3.03, passes) and #959595 (2.99, fails).
        self.assertAlmostEqual(contrast_on_white("#000"), 21.0, places=2)
        self.assertAlmostEqual(contrast_on_white("#fff"), 1.0, places=2)
        self.assertGreaterEqual(contrast_on_white("#767676"), 4.5)
        self.assertGreaterEqual(contrast_on_white("#949494"), 3.0)
        self.assertLess(contrast_on_white("#959595"), 3.0)

    def test_search_input_border(self):
        # The Main and DMain boards draw the search box with a 1.5 px border in the text colour; every other control
        # takes the boards' --border colour (no border is drawn on them). So the contrast that matters is the box's.
        css = read("styles.css")
        self.assertRegex(css, r"#race\{[^}]*border:1\.5px solid var\(--fg\)")
        fg = re.search(r"\.root\{[^}]*--fg:(#[0-9A-Fa-f]{6})", css).group(1)
        self.assertGreaterEqual(contrast_on_white(fg), 3.0, fg)

    def test_other_controls_use_the_boards_border_colour(self):
        css = read("styles.css")
        self.assertIn("input,select,textarea,button{color:var(--fg);background-color:var(--card);border-color:var(--border)}", css)


class TestSavedWeatherSamples(unittest.TestCase):
    """PR2 fixes: the saved Environment Canada answers used by the Node and browser tests are the same data."""

    def test_script_copy_matches_the_json_files(self):
        base = os.path.join(PROTO, "tests")
        with open(os.path.join(base, "eccc.samples.js"), encoding="utf-8") as fh:
            m = re.search(r"window\.OTR_ECCC_SAMPLES = (\{.*\});\s*$", fh.read(), re.S)
        self.assertIsNotNone(m)
        got = json.loads(m.group(1))
        for key, name in (("bbox", "eccc.bbox.harriers.jan.json"), ("station118", "eccc.station118.jan.json")):
            with open(os.path.join(base, name), encoding="utf-8") as fh:
                self.assertEqual(got[key], json.load(fh), name)

    def test_samples_carry_no_personal_data(self):
        for name in ("eccc.bbox.harriers.jan.json", "eccc.station118.jan.json", "eccc.samples.js"):
            with open(os.path.join(PROTO, "tests", name), encoding="utf-8") as fh:
                text = fh.read()
            self.assertNotRegex(text, r"@[A-Za-z0-9-]+\.")


class TestDisclaimerText(unittest.TestCase):
    """The race page note (journey disclaimerNote checks it is shown): not medical advice, confirm with the organiser."""

    def test_config_note(self):
        code, strings = js_scan(read("config.js"))
        self.assertIsNotNone(re.search(r"\bdisclaimer\s*:", code))
        notes = [s for s in strings if re.search(r"not medical advice", s, re.I)]
        self.assertEqual(len(notes), 1, "exactly one 'not medical advice' string expected in config.js")
        self.assertRegex(notes[0], re.compile(r"confirm on the organi[sz]er['\u2019]s site", re.I))


if __name__ == "__main__":
    unittest.main()
