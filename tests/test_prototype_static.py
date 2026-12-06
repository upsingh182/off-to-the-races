"""Static checks on the Off to the Races prototype: data rules and safety rules.
Python 3 standard library only. Run from the repo root:
    python3 -m unittest tests.test_prototype_static -v

Expected values come from the requirements and decisions, never from what the code returns.
Behaviour (tips, focus, leave times, .ics) is tested in the browser journey page, not here.
"""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")

PUBLIC_RACE_KEYS = {
    "id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
    "registration_platform", "official_site", "registration_url", "distances", "source_checked", "faq",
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

    def test_official_site_http(self):
        bad = [r["id"] for r in self.races if not re.match(r"^https?://\S+$", r.get("official_site") or "")]
        self.assertEqual(bad, [])

    def test_date_start_in_2027(self):
        bad = [r["id"] for r in self.races if not re.match(r"^2027-\d{2}-\d{2}$", r.get("date_start") or "")]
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
        for f in ("app.js", "timeline.js", "config.js"):
            self.assertEqual(sink_hits(read(f)), [], f)

    def test_csp_meta_present(self):
        m = re.search(r'<meta[^>]+http-equiv="Content-Security-Policy"[^>]+content="([^"]*)"', self.html)
        self.assertIsNotNone(m)
        csp = m.group(1)
        self.assertIn("default-src 'self'", csp)
        self.assertIn("connect-src 'none'", csp)
        self.assertNotIn("unsafe-inline", csp)
        self.assertNotIn("unsafe-eval", csp)

    def test_no_offsite_resources(self):
        for page in ("index.html", os.path.join("tests", "journey.test.html"), os.path.join("tests", "journey.fixture.html"),
                     os.path.join("tests", "timeline.test.html")):
            html = read(page)
            for t in re.findall(r"<(?:script|link|img|iframe|source)\b[^>]*>", html, re.I):
                for u in re.findall(r"\b(?:src|href)\s*=\s*[\"']([^\"']*)[\"']", t, re.I):
                    self.assertIsNone(re.match(r"(?:https?:)?//", u), page + ": " + t)

    def test_no_inline_script(self):
        for page in ("index.html", os.path.join("tests", "journey.test.html"), os.path.join("tests", "journey.fixture.html"),
                     os.path.join("tests", "timeline.test.html")):
            for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", read(page), re.I | re.S):
                self.assertIn("src=", m.group(1), page)
                self.assertEqual(m.group(2).strip(), "", page)
            self.assertIsNone(re.search(r"\son[a-z]+\s*=", read(page), re.I), page + ": inline event handler")

    def test_banned_words_in_user_facing_strings(self):
        for name, strings in [("app.js", self.app_strings), ("config.js", self.cfg_strings)]:
            for s in strings:
                for w in BANNED_WORDS:
                    self.assertNotIn(w, s.lower(), f"{name}: {s!r}")


if __name__ == "__main__":
    unittest.main()
