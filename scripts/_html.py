"""HTML helpers for scripts/check_deps.py (a small copy of the parser approach in tests/html_parse.py; scripts/ never imports from tests/), built on the standard-library html.parser (never a hand-written pattern),
so odd markup such as an end tag written </script\\t\\n bar> or a comment inside a script is handled by parser rules.
Python 3 standard library only, public html.parser API only (no overridden private methods, so a newer Python
cannot change what this file depends on).

How script and style are handled: html.parser's own rules for the end of a script differ between Python releases,
so this module stops the parser at every <script> or <style> start tag, finds the end of that element itself
(a "</script" followed by tab, LF, FF, CR, space, "/" or ">", then anything up to ">", as browsers do), and restarts the
parser after it. Everything else is the parser's own tokenising."""
import re
from collections import namedtuple
from html.parser import HTMLParser

RAW_TEXT = ("script", "style")
END_FOLLOW = "\t\n\f\r />"  # what may follow "</script" for a browser to treat it as the end tag

Ev = namedtuple("Ev", "kind tag attrs start end data")  # kind: start, startend, end, data, rawtext, comment, other
Tag = namedtuple("Tag", "name attrs raw start end")  # attrs: dict, first value of a repeated name wins, valueless is ""
Element = namedtuple("Element", "name attrs raw inner outer_end")  # inner: the html between the start and end tag


class _StopAtRawText(Exception):
    def __init__(self, at):
        super().__init__(at)
        self.at = at


def _attr_dict(attrs):
    out = {}
    for k, v in attrs or []:
        out.setdefault(k.lower(), "" if v is None else v)
    return out


class _Segment(HTMLParser):
    """One run of the html between script/style elements. Offsets are absolute in the whole page."""

    def __init__(self, text, base, sink):
        super().__init__(convert_charrefs=True)
        self._text, self._base, self._sink = text, base, sink
        self._starts = [0]
        for line in text.split("\n"):
            self._starts.append(self._starts[-1] + len(line) + 1)

    def _here(self):
        line, col = self.getpos()
        return self._base + self._starts[line - 1] + col

    def handle_starttag(self, tag, attrs):
        a = self._here()
        self._sink.append(Ev("start", tag, attrs, a, a + len(self.get_starttag_text()), None))
        if tag in RAW_TEXT:
            raise _StopAtRawText(a + len(self.get_starttag_text()))

    def handle_startendtag(self, tag, attrs):
        a = self._here()
        self._sink.append(Ev("startend", tag, attrs, a, a + len(self.get_starttag_text()), None))

    def handle_endtag(self, tag):
        a = self._here()
        gt = self._text.find(">", a - self._base)
        self._sink.append(Ev("end", tag, None, a, len(self._text) + self._base if gt == -1 else self._base + gt + 1, None))

    def handle_data(self, data):
        a = self._here()
        self._sink.append(Ev("data", None, None, a, a, data))

    def handle_comment(self, data):
        a = self._here()
        self._sink.append(Ev("comment", None, None, a, a, data))

    def handle_decl(self, decl):
        a = self._here()
        self._sink.append(Ev("other", None, None, a, a, decl))

    def handle_pi(self, data):
        a = self._here()
        self._sink.append(Ev("other", None, None, a, a, data))

    def unknown_decl(self, data):
        a = self._here()
        self._sink.append(Ev("other", None, None, a, a, data))


def _raw_end(html, pos, name):
    """(end of the body, end of the end tag or None when the element never closes) for a script or style whose body starts at pos."""
    n, j = len(name), pos
    while True:
        k = html.find("</", j)
        if k == -1:
            return len(html), None
        word = html[k + 2:k + 2 + n]
        follow = html[k + 2 + n:k + 3 + n]
        if word.isascii() and word.lower() == name and follow and follow in END_FOLLOW:
            gt = html.find(">", k)
            if gt == -1:
                return len(html), None
            return k, gt + 1
        j = k + 2


def events(html):
    """Every token of the page in order, with absolute start and end offsets. Comments are comment events, never text."""
    out, pos = [], 0
    while True:
        seg = _Segment(html[pos:], pos, out)
        try:
            seg.feed(html[pos:])
            seg.close()
            break
        except _StopAtRawText as stop:
            name, pos = out[-1].tag, stop.at
            body_end, tag_end = _raw_end(html, pos, name)
            if body_end > pos:
                out.append(Ev("rawtext", name, None, pos, body_end, html[pos:body_end]))
            if tag_end is None:
                break
            out.append(Ev("end", name, None, body_end, tag_end, None))
            pos = tag_end
            if pos >= len(html):
                break
    fixed = []
    for i, e in enumerate(out):
        if e.kind in ("data", "comment", "other"):
            e = e._replace(end=out[i + 1].start if i + 1 < len(out) else len(html))
        fixed.append(e)
    return fixed


def start_tags(html, names=None):
    """Every start tag (real tags only: not comments, not script or style bodies) as Tag(name, attrs, raw, start, end)."""
    return [Tag(e.tag, _attr_dict(e.attrs), html[e.start:e.end], e.start, e.end)
            for e in events(html) if e.kind in ("start", "startend") and (names is None or e.tag in names)]


def inline_scripts(html):
    """[(offset of the body in html, body text)] for every <script> that is closed by an end tag. A script that never closes is skipped."""
    out, open_ = [], None
    for e in events(html):
        if e.kind == "start" and e.tag == "script":
            open_ = []
        elif e.kind == "rawtext" and e.tag == "script" and open_ is not None:
            open_.append((e.start, e.data))
        elif e.kind == "end" and e.tag == "script" and open_ is not None:
            out.extend(open_)
            open_ = None
    return out


def unclosed_scripts(html):
    """[offset of the start tag] for every <script> that no end tag closes. An unclosed script body never runs in a browser, but html.parser and browsers disagree about where it ends, so the check fails closed instead of guessing."""
    out, open_ = [], None
    for e in events(html):
        if e.kind == "start" and e.tag == "script":
            if open_ is not None:
                out.append(open_)
            open_ = e.start
        elif e.kind == "end" and e.tag == "script" and open_ is not None:
            open_ = None
    if open_ is not None:
        out.append(open_)
    return out


# Forms a browser reads differently from html.parser (and from one Python release to the next). Instead of copying the
# browser's rules, the checks fail closed: a page with one of these forms is reported by name and must be rewritten.
AMBIGUOUS_FORMS = ("comment-end-early", "comment-end-bang", "cdata", "self-closed-script", "escaped-script",
                   "marked-section", "comment-end-spaced", "unclosed-comment", "tag-inside-text-element", "plaintext")


TEXT_ELEMENTS = ("title", "textarea", "xmp", "iframe", "noembed", "noframes", "noscript", "template")


def ambiguous_markup(html):
    """[(offset, form name)] for every form in AMBIGUOUS_FORMS. Found with plain string search and the parser's start tags, never with
    the parser's comment rules, so the answer is the same on every Python release. The forms: a comment that a browser ends early
    ("<!-->" or "<!--->"), a comment ended by "--!>", "<![CDATA[" (a browser ends it at the first ">"), "<script/>" or "<style/>"
    (a browser ignores the "/" and reads a body), and "<!--" followed by "<script" inside a script (the double-escaped state). Also, outside script and style bodies: any "<![" section,
    "--", white space, ">" , and a "<!--" with no "-->" after it before the end of the file. Also: for title, textarea, xmp, iframe, noembed, noframes, noscript, a browser reads text up to its own end tag (found with _raw_end),
    so any "<" in that body, or a never-closed element, is flagged; for template, any start or self-closed tag html.parser finds inside it
    (a browser leaves it inert). A "/>" does not close these elements. Also any "<plaintext"."""
    low, out = html.lower(), []
    for needle, name in (("<!-->", "comment-end-early"), ("<!--->", "comment-end-early"), ("--!>", "comment-end-bang"), ("<![cdata[", "cdata")):
        at = low.find(needle)
        while at != -1:
            out.append((at, name))
            at = low.find(needle, at + 1)
    evs = events(html)
    raw = [(e.start, e.end) for e in evs if e.kind == "rawtext"]

    def outside(at):
        return not any(a <= at < b for a, b in raw)
    for rx, name in ((r"<!\[", "marked-section"), (r"--\s+>", "comment-end-spaced")):
        for m in re.finditer(rx, html):
            if outside(m.start()):
                out.append((m.start(), name))
    for m in re.finditer(r"<!--", html):
        if outside(m.start()) and html.find("-->", m.start() + 2) == -1:
            out.append((m.start(), "unclosed-comment"))
    for e in evs:
        if e.kind == "startend" and e.tag in RAW_TEXT:
            out.append((e.start, "self-closed-script"))
        elif e.kind == "rawtext" and e.tag == "script":
            body = e.data.lower()
            esc = body.find("<!--")
            if esc != -1 and body.find("<script", esc) != -1:
                out.append((e.start + esc, "escaped-script"))
    open_ = None
    for e in evs:
        if e.kind in ("start", "startend") and e.tag == "plaintext":
            out.append((e.start, "plaintext"))
        elif open_ is not None and e.kind in ("start", "startend"):
            out.append((e.start, "tag-inside-text-element"))
        elif open_ is not None and e.kind == "end" and e.tag == open_:
            open_ = None
        elif open_ is None and e.kind in ("start", "startend") and e.tag == "template":
            open_ = e.tag
        elif e.kind in ("start", "startend") and e.tag in TEXT_ELEMENTS and e.tag != "template":
            # A browser reads these as text up to its own end tag, whatever html.parser makes of the content.
            body_end, closed = _raw_end(html, e.end, e.tag)
            if closed is None or "<" in html[e.end:body_end]:
                out.append((e.start, "tag-inside-text-element"))
    return sorted(set(out))
