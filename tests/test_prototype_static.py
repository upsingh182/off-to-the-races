"""Static checks on the Off to the Races prototype: data rules and safety rules.
Python 3 standard library only. Run from the repo root:
    python3 -m unittest tests.test_prototype_static -v
"""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROTO = os.path.join(ROOT, "prototype")


def read(*parts):
    with open(os.path.join(PROTO, *parts), encoding="utf-8") as f:
        return f.read()


def parse_time(s):
    """Same rules as timeline.js parseTime, written from the requirements."""
    if not isinstance(s, str):
        return None
    m = re.match(r"^(\d{1,2}):(\d{2})\s*([AaPp])\.?\s*[Mm]\.?$", s.strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h < 1 or h > 12 or mi > 59:
        return None
    h = 0 if h == 12 else h
    return (h + (12 if m.group(3).lower() == "p" else 0)) * 60 + mi


def js_scan(src):
    """Return (code_without_comments, string_literals). Handles ' " ` strings and // /* */ comments."""
    code, strings = [], []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c == "/" and src[i + 1:i + 2] == "/":
            j = src.find("\n", i)
            i = n if j < 0 else j
        elif c == "/" and src[i + 1:i + 2] == "*":
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
        elif c in "'\"`":
            q, j, buf = c, i + 1, []
            while j < n and src[j] != q:
                if src[j] == "\\":
                    buf.append(src[j:j + 2])
                    j += 2
                    continue
                buf.append(src[j])
                j += 1
            strings.append("".join(buf))
            code.append(q + q)
            i = j + 1
        else:
            code.append(c)
            i += 1
    return "".join(code), strings


class TestPublicData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = read("data", "races.public.js")
        marker = "window.OTR_PUBLIC_RACES = "
        assert marker in cls.raw, "marker missing"
        body = cls.raw.split(marker, 1)[1].strip()
        if body.endswith(";"):
            body = body[:-1]
        cls.races = json.loads(body)

    def test_exactly_30_races(self):
        self.assertEqual(len(self.races), 30)

    def test_unique_ids(self):
        ids = [r["id"] for r in self.races]
        self.assertEqual(len(ids), len(set(ids)))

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
        bad = [(r["id"], d["start_time"]) for r in self.races for d in r["distances"] if d.get("start_time") == "12:00 AM"]
        self.assertEqual(bad, [])

    def test_start_times_parse(self):
        bad = [(r["id"], d["start_time"]) for r in self.races for d in r["distances"]
               if d.get("start_time") is not None and parse_time(d["start_time"]) is None]
        self.assertEqual(bad, [])

    def test_parse_time_helper_matches_spec(self):
        for ok, v in [("7:00 AM", 420), ("12:00 PM", 720), ("12:30 AM", 30), ("9:05 pm", 1265), ("7:00 a.m.", 420)]:
            self.assertEqual(parse_time(ok), v)
        for bad in ["13:00 PM", "7:60 AM", "0:30 AM", "", "7 AM", None]:
            self.assertIsNone(parse_time(bad))

    def test_some_start_times_exist(self):
        n = sum(1 for r in self.races for d in r["distances"] if d.get("start_time"))
        self.assertGreater(n, 0)

    def test_distance_km_plausible(self):
        bad = [(r["id"], d["km"]) for r in self.races for d in r["distances"]
               if d.get("km") is not None and not (0 < d["km"] <= 400)]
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
        bad = [k for k in keys if re.search(r"email|phone|tel|contact|mobile", k, re.I)]
        self.assertEqual(bad, [])


class TestSafety(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app_code, cls.app_strings = js_scan(read("app.js"))
        cls.cfg_code, cls.cfg_strings = js_scan(read("config.js"))
        cls.html = read("index.html")

    def test_scanner_sees_strings(self):
        self.assertGreater(len(self.app_strings), 20)
        self.assertGreater(len(self.cfg_strings), 10)

    def test_app_no_dangerous_sinks(self):
        for sink in ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval"]:
            self.assertIsNone(re.search(r"\b" + re.escape(sink) + r"\b", self.app_code), sink)

    def test_app_no_dynamic_code_constructors(self):
        self.assertIsNone(re.search(r"\bnew\s+Function\b|\bsetTimeout\s*\(\s*['\"`]", self.app_code))

    def test_csp_meta_present(self):
        m = re.search(r'<meta[^>]+http-equiv="Content-Security-Policy"[^>]+content="([^"]*)"', self.html)
        self.assertIsNotNone(m)
        csp = m.group(1)
        self.assertIn("default-src 'self'", csp)
        self.assertIn("connect-src 'none'", csp)
        self.assertNotIn("unsafe-inline", csp)
        self.assertNotIn("unsafe-eval", csp)

    def test_no_offsite_resources(self):
        tags = re.findall(r"<(?:script|link|img|iframe|source)\b[^>]*>", self.html, re.I)
        for t in tags:
            for u in re.findall(r"\b(?:src|href)\s*=\s*[\"']([^\"']*)[\"']", t, re.I):
                self.assertIsNone(re.match(r"(?:https?:)?//", u), t)

    def test_no_inline_script(self):
        for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", self.html, re.I | re.S):
            self.assertIn("src=", m.group(1))
            self.assertEqual(m.group(2).strip(), "")

    def test_banned_words_in_user_facing_strings(self):
        for name, strings in [("app.js", self.app_strings), ("config.js", self.cfg_strings)]:
            for s in strings:
                for w in ("verified", "safe", "approved"):
                    self.assertNotIn(w, s.lower(), f"{name}: {s!r}")

    def test_tip_label_in_config(self):
        self.assertTrue(any(s.startswith("General guidance") for s in self.cfg_strings))
        self.assertIsNotNone(re.search(r"\btipLabel\s*:", self.cfg_code))

    def _tips_block_body(self):
        m = re.search(r"function tipsBlock\s*\(\)\s*\{(.*?)\n  \}", self.app_code, re.S)
        self.assertIsNotNone(m)
        return m.group(1)

    def test_tips_block_uses_tip_label(self):
        self.assertIn("C.tipLabel", self._tips_block_body())

    def test_tips_block_called_only_behind_first_race(self):
        calls = [m.start() for m in re.finditer(r"\btipsBlock\s*\(", self.app_code)]
        self.assertEqual(len(calls), 2, "expected one definition and one call")
        call_pos = calls[1]
        line_start = self.app_code.rfind("\n", 0, call_pos) + 1
        line = self.app_code[line_start:self.app_code.find("\n", call_pos)]
        self.assertRegex(line, r"\w+\.firstRace\s*\?\s*tipsBlock\s*\(\)\s*:\s*null")

    def test_tips_array_only_used_in_tips_block(self):
        uses = [m.start() for m in re.finditer(r"\bTIPS\b", self.app_code)]
        # one declaration plus one use, and the use lies inside tipsBlock
        self.assertEqual(len(uses), 2)
        fn = re.search(r"function tipsBlock\s*\(\)\s*\{(.*?)\n  \}", self.app_code, re.S)
        self.assertGreaterEqual(uses[1], fn.start())
        self.assertLessEqual(uses[1], fn.end())

    def test_tip_text_not_elsewhere(self):
        tip_start = self.app_code.find("const TIPS")
        self.assertGreater(tip_start, 0)
        tip_texts = []
        m = re.search(r"const TIPS\s*=\s*\[(.*?)\];", read("app.js"), re.S)
        self.assertIsNotNone(m)
        _, tip_texts = js_scan(m.group(1))
        self.assertGreaterEqual(len(tip_texts), 3)
        for t in tip_texts:
            self.assertNotIn(t, self.html)
            self.assertNotIn(t, "\n".join(self.cfg_strings))
            self.assertEqual(sum(1 for s in self.app_strings if s == t), 1)


if __name__ == "__main__":
    unittest.main()
