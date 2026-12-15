#!/usr/bin/env python3
"""Dependency guard (stdlib only, rule R8).

Imports inside a try whose except catches ImportError are optional, not dependencies.
Fails on: a package manifest or lockfile; an off-site script/link/img/iframe src or href in HTML, or an
off-site CSS @import / url(); off-site import/fetch/XHR/beacon/WebSocket/src in a .js file or an inline
<script> block (href counts only in a script that creates a <link> element; <a href> links are fine); a Python import outside the standard library (and outside the repo's own modules).
Each exception needs an entry in deps-allowlist.json (repo root) that cites its R8 review:
  {"allowed": [{"item": "manifest:package.json", "r8_review": "<where the review is recorded>"}]}
Item forms:  manifest:<path>   offsite:<path>   offsite-url:<path>|<exact URL>   import:<module>
offsite-url is the narrow form: it clears only a hit whose first off-site URL is exactly that string, in that file;
any other off-site URL in the same file still fails. Test files are scanned like every other file.
When the first manifest is approved, also add actions/dependency-review-action (pinned by SHA).
Usage: python3 scripts/check_deps.py [root] [--non-git]      Exit 1 on any finding. Prints file:line and rule only.
Without --non-git, root must be the top of a git work tree (see _files.py).
"""
import ast
import json
import os
import re
import sys
from urllib.parse import urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _files import parse_args, read_text_checked, scan_files  # noqa: E402
from _html import ambiguous_markup, inline_scripts, start_tags, unclosed_scripts  # noqa: E402

MANIFESTS = {
    "package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock",
    "pyproject.toml", "setup.py", "setup.cfg", "pipfile", "pipfile.lock", "poetry.lock", "uv.lock",
    "cargo.toml", "cargo.lock", "go.mod", "go.sum", "gemfile", "gemfile.lock", "composer.json", "composer.lock",
    "package.swift", "package.resolved", "podfile", "podfile.lock", "cartfile", "cartfile.resolved",
}
# Tags that load a resource, and the attributes that name it. Found with html.parser (scripts/_html.py), never a pattern,
# so a commented-out tag does not count and an odd end tag cannot hide one.
LOADING_TAGS = {"script", "img", "link", "iframe", "source", "video", "audio", "embed", "object"}
LOADING_ATTRS = {"src", "href", "data"}


def _last_word(name):
    """The part of an attribute name after its last non-word character (data-src gives src), so lazy-load names still count."""
    return "".join(c if (c.isalnum() or c == "_") else " " for c in name).split()[-1:] or [""]


def offsite_tag_positions(html):
    """Start offsets of every loading tag with an src, href or data attribute whose value starts http://, https:// or //."""
    out = []
    for tag in start_tags(html, LOADING_TAGS):
        for name, value in tag.attrs.items():
            if _last_word(name)[0] in LOADING_ATTRS and value.lstrip().lower().startswith(("http://", "https://", "//")):
                out.append(tag.start)
                break
    return out


# JavaScript calls and assignments that LOAD something from an http(s) or protocol-relative URL.
_U = r"""["'`]\s*(?:https?:)?//"""
JS_URL = re.compile(
    r"""\bimport\s*(?:[^;'"`]*?\bfrom\s*)?""" + _U
    + r"""|\bimport\s*\(\s*""" + _U
    + r"""|\bsrc\s*=\s*""" + _U
    + r"""|\bsetAttribute\(\s*["']src["']\s*,\s*""" + _U
    + r"""|\bimportScripts\(\s*""" + _U
    + r"""|\bfetch\(\s*""" + _U
    + r"""|\.open\(\s*["'][A-Za-z]+["']\s*,\s*""" + _U
    + r"""|\bsendBeacon\(\s*""" + _U
    + r"""|\bnew\s+(?:WebSocket|EventSource)\(\s*""" + _U.replace("(?:https?:)?//", "(?:(?:https?|wss?):)?//"),
    re.I,
)
# href is a loading attribute only on a <link> element; on <a> it is a plain link. So an href assignment
# counts only in a script that creates a <link> element.
JS_HREF = re.compile(r"""\bhref\s*=\s*""" + _U + r"""|\bsetAttribute\(\s*["']href["']\s*,\s*""" + _U, re.I)
JS_MAKES_LINK = re.compile(r"""createElement\(\s*["']link["']""", re.I)
OFFSITE_CSS = re.compile(r"@import\s+(?:url\()?\s*[\"']?\s*(?:https?:)?//|url\(\s*[\"']?\s*(?:https?:)?//", re.I)


# Standard-library modules added after Python 3.9, so a 3.9 or 3.10 runner agrees with 3.12 and later.
NEWER_STDLIB = {"tomllib", "compression", "annotationlib"}


def is_stdlib(mod):
    """sys.stdlib_module_names (Python 3.10+); on older Pythons, a module that is built in or lives in the stdlib directory."""
    if mod in NEWER_STDLIB:
        return True
    names = getattr(sys, "stdlib_module_names", None)
    if names is not None:
        return mod in names
    if mod in sys.builtin_module_names:
        return True
    import importlib.util
    import sysconfig
    try:
        spec = importlib.util.find_spec(mod)
    except (ImportError, ValueError):
        return False
    origin = getattr(spec, "origin", None) or ""
    std = sysconfig.get_paths()["stdlib"]
    return bool(origin) and origin.startswith(std) and "site-packages" not in origin


def url_has_host(item):
    """True unless an offsite-url item names a URL with no host (such as the bare scheme "https://"). A host-less entry
    would clear every URL built by joining the scheme to a host, so it is refused (LEG-3 C5)."""
    if not item.startswith("offsite-url:") or "|" not in item:
        return True
    try:
        parts = urlsplit(item.split("|", 1)[1])
    except ValueError:
        return False
    return bool(parts.scheme in ("http", "https") and parts.hostname)


def load_allowlist(root):
    """Return the set of valid allowed items. Entries without an R8 reference, and offsite-url entries with no host, are
    ignored (so they still fail)."""
    path = os.path.join(root, "deps-allowlist.json")
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return set()
    return {e["item"] for e in data.get("allowed", []) if isinstance(e, dict) and e.get("item") and str(e.get("r8_review", "")).strip()
            and url_has_host(str(e["item"]))}


def hostless_entries(root):
    """offsite-url entries that name no host: reported as findings of their own, so the entry itself is seen and removed."""
    try:
        with open(os.path.join(root, "deps-allowlist.json"), encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return []
    return [str(e["item"]) for e in data.get("allowed", []) if isinstance(e, dict) and e.get("item") and not url_has_host(str(e["item"]))]


def local_modules(root, non_git=False):
    """Names the repo itself provides: scanned (tracked) .py files and top-level folders that hold a scanned file.
    An untracked or empty folder is not a local module, so it cannot hide a third-party import."""
    names = set()
    for rel in scan_files(root, non_git)[0]:
        if rel.endswith(".py"):
            names.add(os.path.splitext(os.path.basename(rel))[0])
        if "/" in rel:
            names.add(rel.split("/", 1)[0])
    return names


def is_optional_import(node, parents):
    """True when the import sits in a try body whose except clause catches ImportError or ModuleNotFoundError."""
    child, cur = node, parents.get(node)
    while cur is not None:
        if isinstance(cur, ast.Try) and child in cur.body:
            for h in cur.handlers:
                t = h.type
                names = [t] if not isinstance(t, ast.Tuple) else list(t.elts)
                if any(getattr(n, "id", getattr(n, "attr", None)) in ("ImportError", "ModuleNotFoundError") for n in names if n is not None):
                    return True
        child, cur = cur, parents.get(cur)
    return False


def line_of(text, pos):
    return text.count("\n", 0, pos) + 1


# A script that loads anything (src, fetch, XHR, beacon, socket, importScripts, dynamic import) and also holds an
# off-site URL in any string literal is flagged, however the URL reaches the loader (constant, concatenation).
JS_SINK = re.compile(
    r"""\.src\s*=(?!=)|\bsetAttribute\(\s*["']src["']|\bfetch\s*\(|\bXMLHttpRequest\b|\bsendBeacon\s*\(|\bimportScripts\s*\("""
    r"""|\bnew\s+(?:WebSocket|EventSource)\s*\(|\bimport\s*\(""")
JS_LITERAL = re.compile(r"""["'`]\s*(?:(?:https?|wss?):)?//|["'`]\s*(?:https?|wss?):["'`]\s*\+""", re.I)


URL_AT = re.compile(r"""(?:(?:https?|wss?):)?//[^\s"'`)<>\\]*""", re.I)


def url_at(text, pos):
    """The first off-site URL at or after pos (the URL a finding is about), or "" when none is found within 200 characters."""
    m = URL_AT.search(text, pos, pos + 200)
    return m.group(0) if m else ""


def js_positions(js, rel=""):
    """Offsets in a JavaScript text where an off-site resource is loaded. Test files are scanned too (Dec 10, 2026: full checks)."""
    pats = [JS_URL] + ([JS_HREF] if JS_MAKES_LINK.search(js) else [])
    if JS_SINK.search(js):
        pats.append(JS_LITERAL)
    return sorted({m.start() for pat in pats for m in pat.finditer(js)})


def check_python(root, rel, local, allowed, text=None):
    out = []
    if text is None:
        text, _ = read_text_checked(os.path.join(root, rel))
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError):
        return [(rel, 1, "unparseable-python")]
    parents = {}
    for parent in ast.walk(tree):
        for child in ast.iter_child_nodes(parent):
            parents[child] = parent
    for node in ast.walk(tree):
        mods = []
        if isinstance(node, ast.Import):
            mods = [(a.name.split(".")[0], node.lineno) for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            mods = [(node.module.split(".")[0], node.lineno)]
        for mod, line in mods:
            if is_optional_import(node, parents):
                continue
            if is_stdlib(mod) or mod in local or f"import:{mod}" in allowed:
                continue
            out.append((rel, line, "non-stdlib-import"))
    return out


def scan_tree(root, non_git=False):
    allowed = load_allowlist(root)
    files, problems = scan_files(root, non_git)
    local = local_modules(root, non_git)
    hits = list(problems)
    hits.extend(("deps-allowlist.json", 1, "allowlist-url-without-host") for _ in hostless_entries(root))
    count = 0
    for rel in files:
        count += 1
        base = os.path.basename(rel).lower()
        ext = os.path.splitext(base)[1]
        text, ok = read_text_checked(os.path.join(root, rel))
        if not ok:
            hits.append((rel, 1, "unreadable-file"))
        if (base in MANIFESTS or re.fullmatch(r"requirements.*\.txt", base)) and f"manifest:{rel}" not in allowed:
            hits.append((rel, 1, "manifest-or-lockfile"))
        if ext in (".html", ".htm", ".css", ".js", ".mjs", ".cjs") and f"offsite:{rel}" not in allowed:
            def ok_url(pos, body=text, rel=rel):
                return f"offsite-url:{rel}|{url_at(body, pos)}" in allowed
            if ext in (".html", ".htm"):
                for pos in offsite_tag_positions(text):  # whole-file parse: tags may span lines
                    if not ok_url(pos):
                        hits.append((rel, line_of(text, pos), "offsite-resource"))
            if ext in (".html", ".htm", ".css"):
                for m in OFFSITE_CSS.finditer(text):
                    if not ok_url(m.start()):
                        hits.append((rel, line_of(text, m.start()), "offsite-resource"))
            if ext in (".html", ".htm"):  # inline <script> bodies are JavaScript too
                for pos, form in ambiguous_markup(text):  # browsers and html.parser may disagree: fail by name, never guess
                    hits.append((rel, line_of(text, pos), "ambiguous-markup-" + form))
                for pos in unclosed_scripts(text):  # an unclosed script body never runs, but the parser and browsers disagree about where it ends: fail closed by name, never skip it
                    hits.append((rel, line_of(text, pos), "unclosed-script"))
                for body_at, body in inline_scripts(text):
                    for pos in js_positions(body, rel):
                        if not ok_url(body_at + pos):
                            hits.append((rel, line_of(text, body_at + pos), "offsite-resource"))
            elif ext not in (".css",):
                for pos in js_positions(text, rel):
                    if not ok_url(pos):
                        hits.append((rel, line_of(text, pos), "offsite-resource"))
        if ext == ".py":
            hits.extend(check_python(root, rel, local, allowed, text))
    if count == 0 and not problems:
        hits.append((".", 0, "no-files-scanned"))
    return sorted(set(hits))


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root, non_git = parse_args(argv)
    root = root or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    hits = scan_tree(root, non_git)
    for rel, n, rule in hits:
        print(f"{rel}:{n}: {rule}")
    print(f"check_deps: {len(hits)} finding(s)")
    if hits:
        print("Each exception needs an entry in deps-allowlist.json with an R8 review reference.")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
