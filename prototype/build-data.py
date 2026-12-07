"""Turn a locally parsed races.json into data files for the prototype.

  python3 build-data.py races.json                 -> data/races.js (all races, gitignored, private)
  python3 build-data.py races.json --public ids.json --saved-on YYYY-MM-DD -> data/races.public.js (committed)

--saved-on is required for a public build: the date the listings were saved. It is written into the header and as
window.OTR_PUBLIC_SAVED_ON, which the app reads.

The public file holds facts only (dates, places, distances, start times, prices, links),
never the listing's written text, and credits the source.
"""
import json, re, sys, pathlib, unicodedata

src = pathlib.Path(sys.argv[1])
races = json.loads(src.read_text(encoding="utf-8"))
dist_keys = ("km", "name", "day", "start_time", "price", "status")
here = pathlib.Path(__file__).parent / "data"

# ---------- Input hygiene (gate 10). Listing text is untrusted: it is cleaned here and the app also treats it as text. ----------
_ID = re.compile(r"[a-z0-9-]+")
_TAG = re.compile(r"<[^>]*>?")
NAME_MAX, TEXT_MAX = 80, 300
SURFACES = ("Road", "Trail", "Track", "Mixed")


def clean(v, cap=TEXT_MAX):
    """A string with tags, control characters and bidi/format characters removed, or None for any other type."""
    if not isinstance(v, str):
        return None
    v = re.sub(r"[\t\r\n\u2028\u2029]", " ", v)
    prev = None
    while prev != v:  # nested fragments such as '<<b>b>' collapse completely
        prev, v = v, _TAG.sub("", v)
    v = "".join(c for c in v if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co", "Cn"))
    v = v.replace("<", "").replace(">", "")
    v = re.sub(r"\s+", " ", v).strip()
    return v[:cap].strip() or None


def clean_num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) < 1e6 else None


def _host(u):
    from urllib.parse import urlsplit
    try:
        return (urlsplit(u).hostname or "").lower()
    except ValueError:
        return ""


def clean_link(u, platform=None):
    """https only, no credentials, no control characters; when a platform host is given the link must be on it."""
    from urllib.parse import urlsplit
    if not isinstance(u, str) or u != u.strip() or re.search(r"[\x00-\x20\x7f<>\"'\\]", u):
        return None
    try:
        parts = urlsplit(u)
    except ValueError:
        return None
    host = _host(u)
    if parts.scheme.lower() != "https" or not host or parts.username is not None or parts.password is not None or "@" in parts.netloc:
        return None
    plat = clean(platform, 120) if platform is not None else None
    if plat and not (host == plat.lower() or host.endswith("." + plat.lower())):
        return None
    return u


def check_ids(rs):
    for r in rs:
        i = r.get("id") if isinstance(r, dict) else None
        if not isinstance(i, str) or not _ID.fullmatch(i):
            sys.exit(f"error: race id {i!r} is not allowed (lowercase letters, digits and hyphens only); nothing was written")


_ISO_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def check_races(rs):
    """Refuse a race with no usable name or a date that is not YYYY-MM-DD (date_end may be null). Runs on the raw
    values, before clean() can truncate or empty them."""
    import datetime
    for r in rs:
        i = r.get("id")
        if not clean(r.get("name"), NAME_MAX):
            sys.exit(f"error: race {i!r} has no usable name (missing, not text, or empty once markup is removed); nothing was written")
        for k in ("date_start", "date_end"):
            v = r.get(k)
            if v is None:
                continue
            ok = isinstance(v, str) and _ISO_DATE.fullmatch(v) is not None
            if ok:
                try:
                    datetime.date.fromisoformat(v)
                except ValueError:
                    ok = False
            if not ok:
                sys.exit(f"error: race {i!r} has {k} {v!r}, which is not YYYY-MM-DD; nothing was written")


_CHECKED_ON = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def checked_on(v):
    """checked_on (issue #47): a real calendar day written as ASCII YYYY-MM-DD is kept exactly; anything else is null.
    No trimming or repair, and the build never stops over it."""
    import datetime
    if not isinstance(v, str) or _CHECKED_ON.fullmatch(v) is None:
        return None
    try:
        datetime.date.fromisoformat(v)
    except ValueError:
        return None
    return v


def clean_race(r, with_faq=False):
    plat = clean(r.get("registration_platform"), 120)
    row = {
        "id": r["id"],
        "name": clean(r.get("name"), NAME_MAX),
        "date_start": clean(r.get("date_start"), 10),
        "date_end": clean(r.get("date_end"), 10),
        "source_checked": clean(r.get("source_checked"), 40),
        "checked_on": checked_on(r.get("checked_on")),
        "registration_platform": plat,
        "official_site": clean_link(r.get("official_site")),
        "registration_url": clean_link(r.get("registration_url"), plat),
    }
    for k in ("location", "venue", "address", "organizer"):
        row[k] = clean(r.get(k))
    # Exact match on the raw value: no trimming, case folding or cleaning back to a match.
    row["surface"] = r.get("surface") if isinstance(r.get("surface"), str) and r.get("surface") in SURFACES else None
    dl = r.get("distances")
    row["distances"] = []
    for d in dl if isinstance(dl, list) else []:
        if not isinstance(d, dict):
            continue
        cd = {k: clean(d.get(k), 80) for k in dist_keys}
        cd["km"] = clean_num(d.get("km"))
        row["distances"].append(cd)
    faq = []
    if with_faq and isinstance(r.get("faq"), list):
        for f in r["faq"]:
            if isinstance(f, dict) and clean(f.get("q")) and clean(f.get("a"), 2000):
                faq.append({"q": clean(f["q"]), "a": clean(f["a"], 2000)})
    row["faq"] = faq
    return row


check_ids(races)
check_races(races)

# Public-output normalisation. The private parser already writes the province as BC.
_PROVINCE_END = re.compile(r"[\s,]*\bB\.?C\.?(?:[\s,]*Canada)?\s*$", re.I)
_PRICE = re.compile(r"^\s*(?:CAD|CA|C)?\s*\$\s*(\d[\d,]*(?:\.\d+)?)\s*$", re.I)


def norm_price(p):
    """'$66.71' and 'CA$29.01' become 'CAD $66.71' and 'CAD $29.01'. Anything else is left as it is."""
    if not isinstance(p, str):
        return p
    m = _PRICE.match(p)
    return f"CAD ${m.group(1)}" if m else p


def norm_place(v):
    """A trailing province abbreviation (then an optional ', Canada') becomes ', BC'."""
    if not isinstance(v, str):
        return v
    return _PROVINCE_END.sub(", BC", v.strip()) if _PROVINCE_END.search(v) else v


def norm_address(v):
    """Drop a leading 'LOCATION ' label, then normalise the province."""
    if isinstance(v, str):
        v = re.sub(r"^\s*LOCATION\s+", "", v)
    return norm_place(v)

def saved_on_arg():
    """The --saved-on value: a real calendar date written strictly as YYYY-MM-DD, or the build stops."""
    import datetime
    if "--saved-on" not in sys.argv or sys.argv.index("--saved-on") + 1 >= len(sys.argv):
        sys.exit("error: a public build needs --saved-on YYYY-MM-DD (the date the listings were saved); nothing was written")
    v = sys.argv[sys.argv.index("--saved-on") + 1]
    ok = _ISO_DATE.fullmatch(v) is not None
    if ok:
        try:
            datetime.date.fromisoformat(v)
        except ValueError:
            ok = False
    if not ok:
        sys.exit(f"error: --saved-on {v!r} is not a real date written as YYYY-MM-DD; nothing was written")
    if datetime.date.fromisoformat(v) > datetime.date.today():
        sys.exit(f"error: --saved-on {v} is later than today on this machine ({datetime.date.today()}); nothing was written")
    return v


if "--public" in sys.argv:
    saved_on = saved_on_arg()
    ids = json.loads(pathlib.Path(sys.argv[sys.argv.index("--public") + 1]).read_text())
    by_id = {r["id"]: r for r in races}
    rows = []
    for i in ids:
        if i not in by_id:
            sys.exit(f"error: id {i!r} in the ids file is not in {src.name}; fix the ids file, nothing was written")
        r = by_id[i]
        row = clean_race(r)
        # A checked date after the save date cannot be true: drop it (issue #47). Same-length ISO strings compare in order.
        if row["checked_on"] is not None and row["checked_on"] > saved_on:
            row["checked_on"] = None
        row["location"] = norm_place(row["location"])
        row["address"] = norm_address(row["address"])
        for d in row["distances"]:
            d["price"] = norm_price(d["price"])
        rows.append(row)
    rows.sort(key=lambda r: r["date_start"] or "")
    out = here / "races.public.js"
    out.write_text(
        "// TEMPORARY: 30 BC 2027 races, facts only, from The Running Directory listings\n"
        "// (therunningdirectory.ca), saved " + saved_on + ". Unconfirmed until matched to each organiser's site.\n"
        "// Will be removed if the listing owner asks.\n"
        'window.OTR_PUBLIC_SAVED_ON = "' + saved_on + '";\n'
        "window.OTR_PUBLIC_RACES = " + json.dumps(rows, ensure_ascii=False, indent=0) + ";\n",
        encoding="utf-8",
    )
else:
    rows = [clean_race(r, with_faq=True) for r in races]
    out = here / "races.js"
    out.write_text("window.OTR_RACES = " + json.dumps(rows, ensure_ascii=False) + ";\n", encoding="utf-8")
print(f"wrote {len(rows)} races to {out}")
