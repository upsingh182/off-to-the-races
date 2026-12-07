"""The GitHub issue form the privacy and terms pages link to (gate 11 Part C, Security review r3 F11B-19(b); proposed
rule R68). Python 3 standard library only: the form is read with a small YAML-subset reader (`mini_yaml`, below) that
raises on anything outside the subset instead of guessing.
Run from the repo root:
    python3 -m unittest tests.test_correction_form -v

Written test-first on Dec 7, 2026; the dropdown and optional-field tests fail until the form change lands. Contract:
  - The markdown block comes first and keeps the public / GitHub-username warning, word for word.
  - The first field after it is a required dropdown, id `request_type`, label "What is this about?", options exactly
    "A wrong race fact", "Remove something about me", "A question about the site or privacy" (one choice).
  - Race name, Which fact, What the organiser's site shows and Organiser link stay, and are not required: a removal
    request or a question can be sent without them. No field other than `request_type` is required (R68).
  - The form's name still starts with "Report a correction", because privacy.html and terms.html (unchanged; their
    text needs K's approval) call it the "Report a correction" form, and their links still open
    `issues/new?template=correction.yml`.
  - No email address in the form; blank issues stay off, so the form is the only public route.
  - The issue title pre-fill is "Request: " (Security r4 finding 5; written test-first, fails until the form changes).
  - The `details` textarea's description is exactly DETAILS_DESCRIPTION, so a removal request names the race or page
    without repeating the detail (tech panel Part C finding 4; written test-first, fails until the form changes).
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORM = os.path.join(ROOT, ".github", "ISSUE_TEMPLATE", "correction.yml")
CONFIG = os.path.join(ROOT, ".github", "ISSUE_TEMPLATE", "config.yml")
PAGES = [os.path.join(ROOT, "prototype", p) for p in ("privacy.html", "terms.html")]

WARNING = ("Don't include personal information. This page is public, and your GitHub username is shown publicly "
           "with the issue.")
REQUEST_TYPE_LABEL = "What is this about?"
REQUEST_TYPE_OPTIONS = ["A wrong race fact", "Remove something about me", "A question about the site or privacy"]
OPTIONAL_FIELDS = [  # id, type, label (unchanged from the form at 6ed4eed)
    ("race", "input", "Race name"),
    ("fact", "input", "Which fact looks wrong?"),
    ("organiser", "textarea", "What the organiser's site shows"),
    ("link", "input", "Organiser link"),
]
# Tech panel Part C review, finding 4: a removal request must not repeat the detail it asks us to remove.
DETAILS_DESCRIPTION = ("For a removal or a question: say which race or page, and what you need. Don't repeat the detail "
                       "you want removed, and don't include personal information.")
PAGE_LINK_TEXT = "Report a correction"
FORM_URL = "https://github.com/upsingh182/off-to-the-races/issues/new?template=correction.yml"


# ---------------------------------------------------------------- mini_yaml
def _scalar(text, n):
    t = text.strip()
    if t.startswith('"'):
        m = re.match(r'^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$', t)
        if not m:
            raise ValueError("line %d: bad double-quoted string" % n)
        if re.search(r'\\[^"\\]', m.group(1)):
            raise ValueError("line %d: unsupported escape (only \\\" and \\\\)" % n)
        return re.sub(r'\\(["\\])', r"\1", m.group(1))
    if t.startswith("'"):
        m = re.match(r"^'((?:[^']|'')*)'\s*(?:#.*)?$", t)
        if not m:
            raise ValueError("line %d: bad single-quoted string" % n)
        return m.group(1).replace("''", "'")
    t = re.sub(r"\s+#.*$", "", t)
    if t[:1] in ("[", "{", ">", "&", "*", "!", "|", "%", "@", "`"):
        raise ValueError("line %d: unsupported YAML (%r)" % (n, t[:1]))
    if t in ("true", "false"):
        return t == "true"
    if t in ("", "~", "null"):
        return None
    return t


def mini_yaml(text):
    """Block mappings, block sequences (of scalars or mappings), `|` / `|-` literal blocks, plain and quoted scalars,
    true/false, comments. Raises ValueError on tabs, flow collections, anchors, tags, folded blocks, duplicate keys."""
    if "\t" in text:
        raise ValueError("tab in YAML")
    lines = text.splitlines()

    def sig(i):
        while i < len(lines) and (not lines[i].strip() or lines[i].lstrip().startswith("#")):
            i += 1
        return i

    def ind(i):
        return len(lines[i]) - len(lines[i].lstrip(" "))

    def block_scalar(i, parent, style):
        body = []
        while i < len(lines) and (not lines[i].strip() or ind(i) > parent):
            body.append(lines[i])
            i += 1
        while body and not body[-1].strip():
            body.pop()
        if not body:
            return "", i
        cut = min(len(b) - len(b.lstrip(" ")) for b in body if b.strip())
        s = "\n".join(b[cut:] for b in body)
        return (s + "\n" if style == "|" else s), i

    def value_after_key(i, key_indent, rest, n):
        if rest in ("|", "|-"):
            return block_scalar(i + 1, key_indent, rest)
        if rest:
            return _scalar(rest, n), i + 1
        j = sig(i + 1)
        if j < len(lines) and (ind(j) > key_indent or (ind(j) == key_indent and re.match(r"^\s*-(\s|$)", lines[j]))):
            return node(j, ind(j))
        return None, i + 1

    def mapping(i, indent):
        out = {}
        while True:
            i = sig(i)
            if i >= len(lines) or ind(i) < indent:
                return out, i
            if ind(i) > indent:
                raise ValueError("line %d: bad indentation" % (i + 1))
            if re.match(r"^\s*-(\s|$)", lines[i]):
                return out, i
            m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$", lines[i])
            if not m:
                raise ValueError("line %d: expected 'key: value'" % (i + 1))
            key = m.group(1)
            if key in out:
                raise ValueError("line %d: duplicate key %s" % (i + 1, key))
            out[key], i = value_after_key(i, indent, (m.group(2) or "").strip(), i + 1)

    def sequence(i, indent):
        out = []
        while True:
            i = sig(i)
            if i >= len(lines) or ind(i) < indent:
                return out, i
            m = re.match(r"^(\s*)-(?:(\s+)(.*))?$", lines[i])
            if ind(i) != indent or not m:
                if ind(i) > indent:
                    raise ValueError("line %d: bad indentation" % (i + 1))
                return out, i
            rest = (m.group(3) or "").strip()
            if not rest:
                j = sig(i + 1)
                if j < len(lines) and ind(j) > indent:
                    item, i = node(j, ind(j))
                else:
                    item, i = None, i + 1
            elif re.match(r"^[A-Za-z_][A-Za-z0-9_-]*:(\s|$)", rest):
                inner = indent + 1 + len(m.group(2))
                lines[i] = " " * inner + rest
                item, i = mapping(i, inner)
            else:
                item, i = _scalar(rest, i + 1), i + 1
            out.append(item)

    def node(i, indent):
        if re.match(r"^\s*-(\s|$)", lines[i]):
            return sequence(i, indent)
        return mapping(i, indent)

    start = sig(0)
    if start >= len(lines):
        return None
    result, end = node(start, ind(start))
    end = sig(end)
    if end < len(lines):
        raise ValueError("line %d: content after the document" % (end + 1))
    return result


class TestMiniYamlSelf(unittest.TestCase):
    def test_reads_the_issue_form_shape(self):
        sample = ("name: Form  # c\n"
                  "title: \"Q: \"\n"
                  "body:\n"
                  "  - type: markdown\n"
                  "    attributes:\n"
                  "      value: |\n"
                  "        Line one.\n"
                  "        # not a comment\n"
                  "  - type: dropdown\n"
                  "    id: kind\n"
                  "    attributes:\n"
                  "      options:\n"
                  "        - A\n"
                  "        - 'B c'\n"
                  "    validations:\n"
                  "      required: true\n"
                  "list:\n"
                  "- x\n"
                  "- y\n")
        want = {"name": "Form", "title": "Q: ", "body": [
            {"type": "markdown", "attributes": {"value": "Line one.\n# not a comment\n"}},
            {"type": "dropdown", "id": "kind", "attributes": {"options": ["A", "B c"]}, "validations": {"required": True}},
        ], "list": ["x", "y"]}
        self.assertEqual(mini_yaml(sample), want)

    def test_rejects_what_it_cannot_read(self):
        for bad in ("a: [1, 2]\n", "a: {b: 1}\n", "a: >\n  x\n", "a: &x 1\n", "a: !t 1\n", "a: 1\na: 2\n",
                    "a:\n\tb: 1\n", "a: 1\n   b: 2\n", "just text\n", "a: \"x\n"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    mini_yaml(bad)


# ---------------------------------------------------------------- the form
def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def required(field):
    v = field.get("validations") or {}
    return v.get("required", False)


class TestCorrectionForm(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = read(FORM)
        cls.form = mini_yaml(cls.text)
        cls.body = cls.form.get("body") or []
        cls.fields = [b for b in cls.body if b.get("type") != "markdown"]

    def by_id(self, fid):
        hits = [b for b in self.body if b.get("id") == fid]
        self.assertEqual(len(hits), 1, "expected one field with id %r" % fid)
        return hits[0]

    def test_top_level_keys(self):
        for k in ("name", "description", "title", "body"):
            with self.subTest(key=k):
                self.assertTrue(self.form.get(k), "missing %s" % k)

    def test_title_prefill_is_request(self):
        # Security r4 finding 5 (nit): the form covers corrections, removals and questions, so the issue title
        # pre-fill is the neutral "Request: ", not "Correction: ".
        self.assertEqual(self.form.get("title"), "Request: ")

    def test_name_still_matches_the_pages_link_text(self):
        # The pages (unchanged) call it the "Report a correction" form.
        self.assertTrue(str(self.form.get("name", "")).startswith(PAGE_LINK_TEXT), self.form.get("name"))

    def test_markdown_first_with_the_public_warning(self):
        self.assertTrue(self.body, "empty body")
        first = self.body[0]
        self.assertEqual(first.get("type"), "markdown")
        self.assertIn(WARNING, (first.get("attributes") or {}).get("value", ""))

    def test_request_type_dropdown_is_the_first_field(self):
        self.assertGreaterEqual(len(self.body), 2)
        f = self.body[1]
        self.assertEqual(f.get("type"), "dropdown")
        self.assertEqual(f.get("id"), "request_type")

    def test_request_type_label_options_and_required(self):
        f = self.by_id("request_type")
        a = f.get("attributes") or {}
        self.assertEqual(a.get("label"), REQUEST_TYPE_LABEL)
        self.assertEqual(a.get("options"), REQUEST_TYPE_OPTIONS)
        self.assertIn(a.get("multiple", False), (False,), "one choice per request")
        self.assertIs(required(f), True)

    def test_correction_fields_kept_and_optional(self):
        for fid, ftype, label in OPTIONAL_FIELDS:
            with self.subTest(field=fid):
                f = self.by_id(fid)
                self.assertEqual(f.get("type"), ftype)
                self.assertEqual((f.get("attributes") or {}).get("label"), label)
                self.assertIs(required(f), False, "%s must not be required (removal requests and questions)" % fid)

    def test_details_tells_removal_requesters_not_to_repeat_the_detail(self):
        # Tech panel Part C finding 4 (written test-first, fails until the form changes).
        f = self.by_id("details")
        self.assertEqual(f.get("type"), "textarea")
        self.assertEqual((f.get("attributes") or {}).get("description"), DETAILS_DESCRIPTION)
        self.assertIs(required(f), False)

    def test_only_request_type_is_required(self):
        # R68: no required field meant for another kind of message.
        self.assertEqual([b.get("id") for b in self.fields if required(b)], ["request_type"])

    def test_ids_unique(self):
        ids = [b.get("id") for b in self.fields]
        self.assertEqual(len(ids), len(set(ids)), ids)
        self.assertNotIn(None, ids)

    def test_no_email_address(self):
        self.assertNotIn("@", self.text)
        self.assertNotIn("mailto:", self.text.lower())

    def test_blank_issues_stay_off(self):
        self.assertIs(mini_yaml(read(CONFIG)).get("blank_issues_enabled"), False)


class TestPagesLinkToTheForm(unittest.TestCase):
    """privacy.html and terms.html are out of scope for Part C (text needs K's approval): their form links must still
    open this template, with the link text the form's name starts with."""

    def test_every_issue_link_opens_correction_yml(self):
        for path in PAGES:
            html = read(path)
            links = re.findall(r"""<a\s[^>]*href\s*=\s*["']([^"']*/issues/new[^"']*)["'][^>]*>([^<]*)</a>""", html, re.I)
            with self.subTest(page=os.path.basename(path)):
                self.assertTrue(links, "no link to the issue form")
                for href, label in links:
                    self.assertEqual(href, FORM_URL)
                    self.assertEqual(label.strip(), PAGE_LINK_TEXT)
        self.assertTrue(os.path.isfile(FORM), "the linked template is missing")


if __name__ == "__main__":
    unittest.main()
