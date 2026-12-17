#!/usr/bin/env python3
"""Build prototype/data/races.2027.js from U's race sheet (decision D11: every column of a Verified row is checked
and publishable). Stdlib only.

  python3 scripts/build_races.py prototype/data/sheet.2026-12-08.js prototype/data/races.2027.js \
      --expect-rows 35 --expect-races 20

Input: prototype/data/sheet.*.js, the sheet's Verified rows (one JSON object per distance row; Start Location is
stored as "location" and Kit Pickup Location as "venue"). The sheet's Month and Notes columns are not exported:
Notes are U's working notes, not race facts. The two counts guard against a cut-off export. Rows whose Verification is not "Verified" are dropped.
Also read from this folder: race_coords.json (start-area coordinates from geocode_races.py, one per race id) and
race_organizers.json (organizer name by registration site host, read from each organizer's own home page; a host with
no entry gets name null and the page shows the host as the link text). A race with no coordinates is built without start_coords (stdout says "no start area").
race_exclude.json (id and reason) lists races dropped from the output; an unknown id stops the build.
race_status.json (name, URL, status checked on the organizer's page) sets each distance's status; no match is Pending.
Output: one entry per race (rows grouped by name and date), distances longest first, and a bib pickup summary per
distance and per race. Any value the build can't trust stops the build with a message and writes nothing.
"""
import datetime
import json
import os
import re
import sys
import unicodedata
from urllib.parse import urlsplit


class BuildError(Exception):
    pass


SURFACES = ("Road", "Trail", "Mixed")
_TBD = re.compile(r"^\s*(TBD|TBA|N/?A)?\s*$", re.I)
_ISO = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_SERIAL = re.compile(r"^[0-9]{5}$")
_K = re.compile(r"^([0-9]{1,3})(?:\.([0-9]))?K$")
_MI = re.compile(r"^([0-9]{1,2})mi$")
_START = re.compile(r"^([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?$")
_CLOCK = r"([0-9]{1,2})(?::([0-9]{2}))?\s*(AM|PM)?"
_RANGE = re.compile(r"^\s*" + _CLOCK + r"\s*[-–]\s*" + _CLOCK + r"\s*$", re.I)
_DAY_PREFIX = re.compile(r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(.*)$")
_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
START_AREA = "race start area"


def is_tbd(v):
    return v is None or _TBD.match(v) is not None


def text(v, cap=160):
    """Plain text: no control or format characters, no angle brackets, single spaces. None for TBD or empty."""
    if v is None:
        return None
    v = "".join(c for c in v if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co", "Cn"))
    if "<" in v or ">" in v:
        raise BuildError("angle brackets in a sheet value: %r" % v[:40])
    v = re.sub(r"\s+", " ", v).strip()
    if is_tbd(v):
        return None
    if len(v) > cap:
        raise BuildError("value longer than %d characters: %r" % (cap, v[:40]))
    return v


def iso(v):
    if not _ISO.match(v):
        raise BuildError("not a YYYY-MM-DD date: %r" % v)
    try:
        datetime.date.fromisoformat(v)
    except ValueError:
        raise BuildError("not a real date: %r" % v)
    return v


def parse_dates(v):
    """Kit pickup date cell: TBD/empty -> [], a sheet serial number, one date, or 'A to B' (every day in between)."""
    v = (v or "").strip()
    if is_tbd(v):
        return []
    if _SERIAL.match(v):
        return [(datetime.date(1899, 12, 30) + datetime.timedelta(days=int(v))).isoformat()]
    if " to " in v:
        a, b = (iso(x.strip()) for x in v.split(" to ", 1))
        da, db = datetime.date.fromisoformat(a), datetime.date.fromisoformat(b)
        if db < da or (db - da).days > 7:
            raise BuildError("pickup date range not usable: %r" % v)
        return [(da + datetime.timedelta(days=i)).isoformat() for i in range((db - da).days + 1)]
    return [iso(v)]


_FRACTION = re.compile(r"^0(?:\.[0-9]{1,12})?$")


def day_fraction(v):
    """A sheet time stored as a day fraction ('0.2916666667', 0 <= x < 1) -> '7:00 AM' (nearest minute). None if v is not one."""
    v = (v or "").strip()
    if not _FRACTION.match(v):
        return None
    mins = int(float(v) * 1440 + 0.5)
    if mins >= 1440:
        raise BuildError("time fraction rounds to midnight of the next day: %r" % v)
    return "%d:%02d %s" % ((mins // 60 % 12) or 12, mins % 60, "AM" if mins < 720 else "PM")


def norm_start(v):
    """'11:30:00' -> '11:30 AM'. None when missing or not a clock time."""
    f = day_fraction(v)
    if f:
        return f
    m = _START.match((v or "").strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 23 or mi > 59:
        return None
    return "%d:%02d %s" % ((h % 12) or 12, mi, "AM" if h < 12 else "PM")


def norm_time_range(v):
    """'9:00 AM - 10:30 AM' -> '9:00–10:30 AM'; '5:00-8:00 PM' -> '5–8 PM'; '11:00 AM-6:00 PM' -> '11:00 AM–6:00 PM'.
    Anything else keeps its words, with a hyphen between clock times written as an en dash."""
    v = re.sub(r"\s+", " ", v.strip())
    f = day_fraction(v)
    if f:
        return f
    m = _RANGE.match(v)
    if not m:
        return v
    h1, m1, ap1, h2, m2, ap2 = m.groups()
    ap2 = (ap2 or ap1 or "").upper()
    ap1 = (ap1 or ap2).upper()
    if not ap2:
        return v
    m1, m2 = m1 or "00", m2 or "00"
    if ap1 == ap2:
        if m1 == "00" and m2 == "00":
            return "%s–%s %s" % (int(h1), int(h2), ap2)
        return "%d:%s–%d:%s %s" % (int(h1), m1, int(h2), m2, ap2)
    return "%d:%s %s–%d:%s %s" % (int(h1), m1, ap1, int(h2), m2, ap2)


def norm_price(v):
    v = (v or "").strip()
    if is_tbd(v):
        return None
    m = re.match(r"^\$([0-9]{1,4})(?:\.([0-9]{2}))?$", v)
    if not m:
        raise BuildError("price not understood: %r" % v)
    return "$" + m.group(1) + ("" if m.group(2) in (None, "00") else "." + m.group(2))


def norm_status(v):
    v = (v or "").strip()
    known = {"open": "Open", "sold out": "Sold out", "closed": "Closed", "waitlist": "Waitlist", "pending": "Pending"}
    if v.lower() not in known:
        raise BuildError("status not understood: %r" % v)
    return known[v.lower()]


def load_statuses(path):
    """scripts/race_status.json: {"checked": "YYYY-MM-DD", "races": [{"name", "url", "status"}]}. Registration status as
    checked on the organizer's own page. The sheet's own Status column is U's working value and is not used for display."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    checked = iso(data["checked"])
    entries = []
    for e in data["races"]:
        st = norm_status(e["status"])
        if st == "Pending":
            raise BuildError("race_status.json lists only checked statuses; Pending is the default")
        entries.append({"name": e["name"], "url": clean_link(e["url"]), "status": st})
    return {"checked": checked, "races": entries}


def match_status(statuses, name, url):
    """(status, checked date) for a race row by race name AND registration URL. No match, or more than one entry
    matching, is Pending with no date."""
    hits = [e for e in statuses["races"] if e["name"] == name and e["url"] == url]
    if len(hits) != 1:
        return "Pending", None
    return hits[0]["status"], statuses["checked"]


def clean_link(u):
    if not isinstance(u, str) or u != u.strip() or re.search(r"[\x00-\x20\x7f<>\"'\\]", u):
        raise BuildError("link refused: %r" % u)
    p = urlsplit(u)
    if p.scheme != "https" or not p.hostname or p.username is not None or p.password is not None or "@" in p.netloc:
        raise BuildError("link refused (https only, no credentials): %r" % u)
    return u


def distance(kind):
    kind = (kind or "").strip()
    if kind == "FM":
        return {"key": "FM", "label": "Marathon", "short": "Marathon", "km": 42.2}
    if kind == "HM":
        return {"key": "HM", "label": "Half marathon", "short": "Half", "km": 21.1}
    if kind == "Ultra":
        return {"key": "Ultra", "label": "Ultra", "short": "Ultra", "km": None}
    if kind == "Relay":
        return {"key": "Relay", "label": "Relay", "short": "Relay", "km": None}
    m = _K.match(kind)
    if m and 1 <= int(m.group(1)) <= 200:
        # a decimal distance keeps its label ("4.5K"); its key has no dot ("4p5K") so it is safe in ids and links
        km = int(m.group(1)) if m.group(2) is None else float("%s.%s" % m.groups())
        return {"key": kind.replace(".", "p"), "label": kind, "short": kind, "km": km}
    m = _MI.match(kind)
    if m and 1 <= int(m.group(1)) <= 60:
        return {"key": kind, "label": "%s mi" % m.group(1), "short": "%s mi" % m.group(1), "km": round(int(m.group(1)) * 1.609, 1)}
    raise BuildError("race type not understood: %r" % kind)


def slug(name, year):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s + "-" + year


EARLIEST_PICKUP_DAYS = 14
# Out-of-town runners (U, Dec 9): a pickup time segment like "Sun 6:00 AM+ (out-of-town)" on the race-day weekday
# becomes pickup.out_of_town.from ("6:00 AM"); a pickup place like "TBD (Out-of-town: Legislative Building front lawn)"
# becomes pickup.out_of_town.venue. The page words them; the facts stay in the sheet. Any other segment whose weekday
# matches none of the pickup dates stops the build.
_OUT_OF_TOWN_TIME = re.compile(r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))\+\s*\(out-of-town\)$", re.I)
_OUT_OF_TOWN_PLACE = re.compile(r"^TBD\s*\(Out-of-town:\s*(.+?)\s*\)$", re.I)

COLUMNS = ("Race Name", "Race Date", "City", "Province", "location", "Start Time", "Race Type", "Surface",
           "Ticket Price", "Registration Website", "Status", "Verification", "Last Refreshed", "venue",
           "Kit Pickup Date", "Kit Pickup Time", "Gear Check", "Transport & Parking")


def load_rows(path):
    """The source rows from prototype/data/sheet.*.js (one JSON object per sheet row)."""
    with open(path, encoding="utf-8") as fh:
        m = re.search(r"window\.OTR_SHEET_ROWS = (\[.*\]);\s*$", fh.read(), re.S)
    if not m:
        raise BuildError("source file must end with window.OTR_SHEET_ROWS = [...];")
    rows = json.loads(m.group(1))
    if not isinstance(rows, list) or not all(isinstance(x, dict) for x in rows):
        raise BuildError("source rows must be a list of objects")
    return rows


WARNINGS = []


def pickup(r, lenient=False):
    """Bib pickup summary for one sheet row (U, Dec 9)."""
    race_day = iso(r["Race Date"].strip())
    loc = (r.get("venue") or "").strip()
    at_start = loc.lower().startswith(START_AREA)
    place = None if at_start or loc.upper().startswith("TBD") else text(loc)
    dates = parse_dates(r.get("Kit Pickup Date"))
    if any(d > race_day for d in dates):
        if not lenient:
            raise BuildError("pickup after race day for %r" % r["Race Name"])
        # The dates cannot both be right: publish "not announced" rather than a pickup after the race, and say so.
        WARNINGS.append("pickup dates are after race day, left as not announced: %s (%s)" % (r["Race Name"], r["Race Type"]))
        dates = []
        loc, place, at_start = "", None, False
        r = dict(r, **{"Kit Pickup Time": ""})
    earliest = (datetime.date.fromisoformat(race_day) - datetime.timedelta(days=EARLIEST_PICKUP_DAYS)).isoformat()
    if any(d < earliest for d in dates):
        raise BuildError("pickup more than %d days before race day for %r" % (EARLIEST_PICKUP_DAYS, r["Race Name"]))
    times = {}
    out_of_town = {}
    pm = _OUT_OF_TOWN_PLACE.match(loc)
    if pm:
        out_of_town["venue"] = text(pm.group(1), 80)
    raw = (r.get("Kit Pickup Time") or "").strip()
    if not is_tbd(raw):
        for seg in [s.strip() for s in raw.split(";") if s.strip()]:
            om = _OUT_OF_TOWN_TIME.match(seg)
            if om and _WEEKDAYS[datetime.date.fromisoformat(race_day).weekday()].lower() == om.group(1).lower():
                out_of_town["from"] = re.sub(r"\s+", " ", om.group(2)).upper()
                continue
            m = _DAY_PREFIX.match(seg)
            if m:
                hit = [d for d in dates if _WEEKDAYS[datetime.date.fromisoformat(d).weekday()] == m.group(1)]
                if not hit:
                    raise BuildError("pickup time %r matches none of the pickup dates for %r" % (seg, r["Race Name"]))
                for d in hit:
                    times[d] = norm_time_range(m.group(2))
            else:
                for d in dates:
                    times.setdefault(d, norm_time_range(seg))
    early = [{"date": d, "time": times.get(d)} for d in dates if d < race_day]
    on_day = race_day in dates
    if not dates:
        kind = "unknown"
    elif on_day and early:
        kind = "either"
    elif on_day:
        kind = "race-morning" if times.get(race_day) else "not-announced"
    else:
        kind = "before"
    out = {"type": kind, "at_start": at_start, "venue": place,
           "race_day_time": times.get(race_day) if on_day else None, "early": early}
    if out_of_town:
        out["out_of_town"] = out_of_town
    return out


RACE_FIELDS = ("Race Date", "City", "Province", "location", "Surface", "Gear Check", "Transport & Parking")


def host_of(url):
    h = (urlsplit(url).hostname or "").lower()
    return h[4:] if h.startswith("www.") else h


def build(rows, coords=None, organizers=None, statuses=None):
    """coords: {race id: {lat, lng, osm, precision}} from scripts/geocode_races.py (None = leave start_coords out).
    organizers: {site host: organizer name} from scripts/race_organizers.json (None = leave organizer out).
    statuses: from load_statuses (None = use the sheet's Status column, for old tests only). A race with no coordinates
    gets no start_coords. When one race's rows list different registration pages, each distance keeps its own page
    and the race link is the page most rows use (the first on a tie)."""
    groups = {}
    for r in rows:
        if set(r) != set(COLUMNS) or not all(isinstance(v, str) for v in r.values()):
            raise BuildError("a row does not have exactly the expected text columns: %r" % sorted(set(r) ^ set(COLUMNS)))
        if (r.get("Verification") or "").strip() != "Verified":
            continue
        name = text(r.get("Race Name"), 80)
        if not name:
            raise BuildError("a Verified row has no race name")
        key = (name, iso(r["Race Date"].strip()))
        groups.setdefault(key, []).append(r)
    races = []
    for (name, date), rs in groups.items():
        first = rs[0]
        for f in RACE_FIELDS:
            # TBD on one distance and a value on another is not a disagreement: the value is the race's (a TBD says "not announced").
            if len({(x.get(f) or "").strip() for x in rs if not is_tbd(x.get(f))} or {""}) != 1:
                raise BuildError("%r rows disagree on %s" % (name, f))
        surface = first["Surface"].strip()
        if surface not in SURFACES:
            raise BuildError("surface not understood for %r: %r" % (name, surface))
        if first["Province"].strip() != "BC":
            raise BuildError("province must be BC for %r" % name)
        dists = []
        for x in rs:
            d = distance(x["Race Type"])
            st = norm_start(x["Start Time"])
            if st is None and not is_tbd(x["Start Time"]):
                raise BuildError("start time not understood for %r: %r" % (name, x["Start Time"]))
            if any(o["key"] == d["key"] for o in dists):
                raise BuildError("%r lists %s twice" % (name, d["key"]))
            xurl = clean_link(x["Registration Website"].strip())
            if statuses is None:
                status, checked = norm_status(x["Status"]), None
            else:
                status, checked = match_status(statuses, name, xurl)
            d.update({"start_time": st, "price": norm_price(x["Ticket Price"]),
                      "status": status, "pickup": pickup(x, lenient=True), "_url": xurl})
            if statuses is not None:
                d["status_checked"] = checked
            dists.append(d)
        dists.sort(key=lambda d: (1 if d["key"] == "Relay" else 0, -(d["km"] if d["km"] is not None else 1000), d["start_time"] or ""))
        # Race-level pickup: the one most distances share (ties: the longest distance's).
        counts = {}
        for d in dists:
            k = json.dumps(d["pickup"], sort_keys=True)
            counts[k] = counts.get(k, 0) + 1
        best = max(counts.values())
        race_pickup = next(d["pickup"] for d in dists if counts[json.dumps(d["pickup"], sort_keys=True)] == best)
        def shared(f):
            return next(((x.get(f) or "").strip() for x in rs if not is_tbd(x.get(f))), "")
        gear = text(shared("Gear Check"))
        rid = slug(name, date[:4])
        urls = [d["_url"] for d in dists]
        url = max(dict.fromkeys(urls), key=urls.count)
        for d in dists:
            u = d.pop("_url")
            if u != url:
                d["registration_url"] = u
        extra = {}
        if organizers is not None:
            host = host_of(url)
            extra["organizer"] = {"name": text(organizers.get(host), 80), "host": host}
        if coords is not None:
            c = coords.get(rid)
            if not c:
                pass  # no start area: the race is built without start_coords
            elif not (-90 <= c["lat"] <= 90 and -180 <= c["lng"] <= 180):
                raise BuildError("start coordinates out of range for %r" % rid)
            else:
                extra["start_coords"] = {"lat": c["lat"], "lng": c["lng"], "osm": text(c["osm"], 200),
                                     "precision": c["precision"]}
        races.append({
            "id": rid,
            "name": name,
            "date": date,
            "city": text(first["City"], 60),
            "province": "BC",
            "location": text(first["location"], 80),
            "surface": surface,
            "registration_url": url,
            "bag_check": gear,
            "transport": text(shared("Transport & Parking")),
            "pickup": race_pickup,
            "distances": dists,
            **extra,
        })
    races.sort(key=lambda r: (r["date"], r["name"]))
    ids = [r["id"] for r in races]
    if len(ids) != len(set(ids)):
        raise BuildError("two races share an id")
    return races


def load_exclusions(path):
    """scripts/race_exclude.json: [{"id", "reason"}]. Races left off the site for now (for example, a sheet row under review)."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, list) or not all(isinstance(e, dict) and isinstance(e.get("id"), str) and isinstance(e.get("reason"), str) for e in data):
        raise BuildError("race_exclude.json must be a list of {id, reason}")
    ids = [e["id"] for e in data]
    if len(ids) != len(set(ids)):
        raise BuildError("race_exclude.json lists an id twice")
    return ids


def apply_exclusions(races, ids):
    """Drop the listed races. An id that matches no race stops the build (a typo must not fail silently)."""
    have = {r["id"] for r in races}
    for i in ids:
        if i not in have:
            raise BuildError("race_exclude.json lists %r, which matches no race" % i)
    return [r for r in races if r["id"] not in set(ids)]


def render(races, saved_on):
    head = ("// BC races for 2027, built by scripts/build_races.py from the Verified rows of the race sheet\n"
            "// (every column checked by hand on organizers' own sites; decision D11). Refreshed %s.\n"
            "// Facts only. Not affiliated with race organizers.\n"
            "// The lat and lng values are \u00a9 OpenStreetMap contributors, under the Open Database License (ODbL) 1.0, not MIT:\n"
            "// https://www.openstreetmap.org/copyright and https://opendatacommons.org/licenses/odbl/1-0/\n" % saved_on)
    return (head + 'window.OTR_RACES_SAVED_ON = "%s";\n' % saved_on
            + "window.OTR_RACES = " + json.dumps(races, ensure_ascii=False, indent=1) + ";\n")


def main(argv):
    args = argv[1:]
    try:
        er = int(args[args.index("--expect-rows") + 1])
        ec = int(args[args.index("--expect-races") + 1])
        src, out = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or not args[i - 1].startswith("--"))]
    except (ValueError, IndexError):
        print(__doc__)
        print("error: give the source file, the output file, --expect-rows N and --expect-races N; nothing was written")
        return 1
    try:
        rows = load_rows(src)
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "race_coords.json"), encoding="utf-8") as fh:
            coords = json.load(fh)
        with open(os.path.join(here, "race_organizers.json"), encoding="utf-8") as fh:
            organizers = json.load(fh)
        statuses = load_statuses(os.path.join(here, "race_status.json"))
        races = build(rows, coords, organizers, statuses)
        nrows = sum(len(r["distances"]) for r in races)
        if (nrows, len(races)) != (er, ec):
            raise BuildError("expected %d Verified rows in %d races, found %d in %d" % (er, ec, nrows, len(races)))
        excluded = load_exclusions(os.path.join(here, "race_exclude.json"))
        all_races = races
        races = apply_exclusions(races, excluded)
        saved = {(r.get("Last Refreshed") or "").strip() for r in rows if (r.get("Verification") or "").strip() == "Verified"}
        if len(saved) != 1:
            raise BuildError("Verified rows must share one Last Refreshed date")
        saved_on = iso(saved.pop())
    except (BuildError, KeyError, OSError, ValueError) as e:
        print("error: %s; nothing was written" % e)
        return 1
    for i in excluded:
        print("excluded: %s" % i)
    for w in WARNINGS:
        print("warning: " + w)
    for r in races:
        if "start_coords" not in r:
            print("no start area: %s" % r["id"])
    used = {(r["name"], d.get("registration_url", r["registration_url"])) for r in all_races for d in r["distances"] if d["status"] != "Pending"}
    for e in statuses["races"]:
        if (e["name"], e["url"]) not in used:
            print("status entry matched no race: %s" % e["name"])
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(render(races, saved_on))
    os.replace(tmp, out)
    print("wrote %d races (%d distances) to %s" % (len(races), sum(len(r["distances"]) for r in races), out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
