#!/usr/bin/env python3
"""Generic personal-data scan (stdlib only). Prints file:line and the rule name, never the matched value.

Rules: email, phone (separated or 10 bare digits), latlong (3+ decimals), postal, street, plus the file
findings unreadable-file and no-files-scanned.
Exemptions (each narrow):
  - email: the domains in EMAIL_OK_DOMAINS.
  - postal and street: only inside the string value of a location, venue, address or place key in
    prototype/data/*.js and in functions/_lib/race-places.js (public race venues generated from that data; PR3)
    (the rest of the line is still scanned); the placeholder A1A 1A1 (postal); and the files in
    POSTAL_EXEMPT_FILES (synthetic fixtures; these exempt the postal and street rules only, nothing else).
Usage: python3 scripts/scan_pii.py [root] [--non-git]      Exit 1 on any hit. Without --non-git, root must be
the top of a git work tree (see _files.py).
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _files import parse_args, read_text_checked, scan_files  # noqa: E402

EMAIL_OK_DOMAINS = ("example.org", "example.com", "example.net", "noreply.github.com", "users.noreply.github.com")
POSTAL_EXEMPT_FILES = (
    "prototype/tests/journey.fixture.races.js",
    "prototype/tests/journey.cases.js",
    "tests/test_prototype_static.py",  # venue-address format cases (a public venue's code)
    "tests/test_build_data.py",
    "tests/test_scanners.py",  # synthetic addresses used to test this scanner
)
POSTAL_PLACEHOLDER = re.compile(r"A1A ?1A1")  # the documentation placeholder, not a real address
VENUE_VALUE = re.compile(r'("(?:location|venue|address|place)"\s*:\s*)"(?:[^"\\]|\\.)*"')
STREET = re.compile(
    r"\b\d{1,6}\s+(?:[A-Z][\w'.-]*\s+){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Blvd|Boulevard|Way|Hwy|Highway)\b"
)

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
    in_data = (rel.startswith("prototype/data/") and rel.endswith(".js")) or rel in ("functions/_lib/race-places.js", "functions/_lib/race-coords.js")
    if rel not in POSTAL_EXEMPT_FILES:
        rest = POSTAL_PLACEHOLDER.sub("", line)
        if in_data:
            # Blank out only the string values of venue keys; anything else on the line is still scanned.
            rest = VENUE_VALUE.sub(lambda m: m.group(1) + '""', rest)
        if POSTAL.search(rest):
            hits.append("postal")
        if STREET.search(rest):
            hits.append("street")
    return hits


def scan_file(root, rel):
    text, ok = read_text_checked(os.path.join(root, rel))
    out = [] if ok else [(rel, 1, "unreadable-file")]
    for n, line in enumerate(text.splitlines(), 1):
        for rule in scan_line(rel, line):
            out.append((rel, n, rule))
    return out


def scan_tree(root, non_git=False):
    files, hits = scan_files(root, non_git)
    hits = list(hits)
    count = 0
    for rel in files:
        count += 1
        hits.extend(scan_file(root, rel))
    if count == 0 and not hits:
        hits.append((".", 0, "no-files-scanned"))
    return hits


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    root, non_git = parse_args(argv)
    root = root or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    hits = scan_tree(root, non_git)
    for rel, n, rule in hits:
        print(f"{rel}:{n}: {rule}")
    print(f"scan_pii: {len(hits)} hit(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
