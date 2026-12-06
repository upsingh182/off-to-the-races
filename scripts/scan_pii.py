#!/usr/bin/env python3
"""Generic personal-data scan (stdlib only). Prints file:line and the rule name, never the matched value.

Rules: email, phone (separated or 10 bare digits), latlong (3+ decimals), postal.
Exemptions (each narrow):
  - email: the domains in EMAIL_OK_DOMAINS.
  - postal: the placeholder A1A 1A1; lines whose key is location, venue or address inside prototype/data/*.js, and the files in
    POSTAL_EXEMPT_FILES (synthetic test fixtures).
Usage: python3 scripts/scan_pii.py [root]      Exit 1 on any hit.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _files import iter_files, read_lines  # noqa: E402

EMAIL_OK_DOMAINS = ("example.org", "example.com", "noreply.github.com", "users.noreply.github.com")
POSTAL_EXEMPT_FILES = (
    "prototype/tests/journey.fixture.races.js",
    "prototype/tests/journey.cases.js",
    "tests/test_prototype_static.py",  # venue-address format cases (a public venue's code)
    "tests/test_build_data.py",
)
POSTAL_PLACEHOLDER = re.compile(r"A1A ?1A1")  # the documentation placeholder, not a real address
VENUE_KEY = re.compile(r'"(?:location|venue|address)"\s*:')

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
PHONE = re.compile(r"(?<![\w.])(?:\+?1[\s.-])?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\w.])")
LATLONG = re.compile(r"(?<![\w.])-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}(?![\w.])")
# 10 digits with no separators: a North American number (area and exchange start 2-9), not inside a longer
# digit run or an id/version, and not date-like (YYYYMMDD...).
PHONE_BARE = re.compile(r"(?<![\w.+-])[2-9]\d{2}[2-9]\d{6}(?![\w.-])")
DATE_LIKE = re.compile(r"^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])")
POSTAL = re.compile(r"\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b", re.I)


def scan_line(rel, line):
    """Return the list of rule names that hit on this line."""
    hits = []
    for m in EMAIL.finditer(line):
        dom = m.group(1).lower()
        if not any(dom == d or dom.endswith("." + d) for d in EMAIL_OK_DOMAINS):
            hits.append("email")
            break
    bare = any(not DATE_LIKE.match(m.group(0)) for m in PHONE_BARE.finditer(line))
    if PHONE.search(line) or bare:
        hits.append("phone")
    if LATLONG.search(line):
        hits.append("latlong")
    if POSTAL.search(POSTAL_PLACEHOLDER.sub("", line)):
        in_data = rel.startswith("prototype/data/") and rel.endswith(".js")
        exempt = rel in POSTAL_EXEMPT_FILES or (in_data and VENUE_KEY.search(line))
        if not exempt:
            hits.append("postal")
    return hits


def scan_file(root, rel):
    out = []
    for n, line in enumerate(read_lines(os.path.join(root, rel)), 1):
        for rule in scan_line(rel, line):
            out.append((rel, n, rule))
    return out


def scan_tree(root):
    hits = []
    for rel in iter_files(root):
        hits.extend(scan_file(root, rel))
    return hits


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root = argv[0] if argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    hits = scan_tree(root)
    for rel, n, rule in hits:
        print(f"{rel}:{n}: {rule}")
    print(f"scan_pii: {len(hits)} hit(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
