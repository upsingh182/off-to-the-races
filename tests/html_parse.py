"""HTML helpers for the static tests, built on the standard-library html.parser (never a hand-written pattern),
so odd markup such as an end tag written </script\\t\\n bar> or a comment inside a script is handled by the parser's rules.
Python 3 standard library only."""
from html.parser import HTMLParser
import re


class _Parser(HTMLParser):
    """HTMLParser that also ends a script or style at an end tag like </script\\t\\n bar>, as browsers do (older Pythons, 3.9 included,
    keep reading such a script as unclosed)."""

    def set_cdata_mode(self, elem):
        self.cdata_elem = elem.lower()
        # stop at the first </script followed by whitespace, / or > (what a browser treats as the end tag)
        self.interesting = re.compile("</" + re.escape(self.cdata_elem) + "(?=[\\t\\n\\f\\r />])", re.I)

    def parse_endtag(self, i):
        name = self.cdata_elem
        if name:
            raw = self.rawdata
            after = raw[i + 2 + len(name):i + 3 + len(name)]
            if raw[i + 2:i + 2 + len(name)].lower() == name and after and after in "\t\n\f\r />":
                gt = raw.find(">", i)
                if gt == -1:
                    return -1
                self.handle_endtag(name)
                self.clear_cdata_mode()
                return gt + 1
        return super().parse_endtag(i)


class _ScriptCollector(_Parser):
    """Collects every <script> (attributes and body text), so odd end tags such as </script\\t\\n bar> are handled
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


class _CommentCutter(_Parser):
    """Records where each real comment starts and where the next parser event begins, so the comment text can be cut out."""

    def __init__(self, html):
        super().__init__(convert_charrefs=False)
        self._starts = [0]
        for line in html.split("\n"):
            self._starts.append(self._starts[-1] + len(line) + 1)
        self._len = len(html)
        self.spans, self._pending = [], None

    def _here(self):
        line, col = self.getpos()
        return self._starts[line - 1] + col

    def _event(self):
        if self._pending is not None:
            self.spans.append((self._pending, self._here()))
            self._pending = None

    def handle_comment(self, data):
        self._event()
        self._pending = self._here()

    def handle_starttag(self, tag, attrs):
        self._event()

    def handle_startendtag(self, tag, attrs):
        self._event()

    def handle_endtag(self, tag):
        self._event()

    def handle_data(self, data):
        self._event()

    def handle_entityref(self, name):
        self._event()

    def handle_charref(self, name):
        self._event()

    def handle_decl(self, decl):
        self._event()

    def handle_pi(self, data):
        self._event()

    def unknown_decl(self, data):
        self._event()

    def close(self):
        super().close()
        if self._pending is not None:
            self.spans.append((self._pending, self._len))
            self._pending = None


def strip_comments(html, repl=""):
    """html with every real HTML comment replaced by repl. Text that only looks like a comment (inside script or style) is kept."""
    c = _CommentCutter(html)
    c.feed(html)
    c.close()
    out, pos = [], 0
    for a, b in c.spans:
        out += [html[pos:a], repl]
        pos = b
    out.append(html[pos:])
    return "".join(out)


class _TextCollector(_Parser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self._skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._skip += 1
        self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1
        self.parts.append(" ")

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def text_of(html):
    """Page text as a reader sees it: comments, script and style removed, tags dropped, entities decoded, spaces collapsed."""
    c = _TextCollector()
    c.feed(html)
    c.close()
    return " ".join("".join(c.parts).split())
