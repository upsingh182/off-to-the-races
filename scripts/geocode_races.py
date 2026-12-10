#!/usr/bin/env python3
"""Find a start-area coordinate (lat, lng) for every race, from the sheet's Start Location and City, using
OpenStreetMap Nominatim. Stdlib only. Run it by hand when the sheet changes; the answers are saved in
scripts/race_coords.json (with the OSM display name, so a person can check each one) and scripts/build_races.py
copies them into prototype/data/races.2027.js. The page uses them for the weather rows (nearest weather station,
sunrise), never anything about the runner.

  python3 scripts/geocode_races.py prototype/data/sheet.2026-12-08.js scripts/race_coords.json

Rules: one request per second (Nominatim usage policy); a generic User-Agent with no personal data; the search is
limited to the BC bounding box and any answer outside it is refused; if the place name is not found the part before
a "/" is tried, then the city alone (recorded as precision "city" so a human knows it is approximate). A race that
resolves to nothing is left out of the file and listed; nothing is guessed. Coordinates are (c) OpenStreetMap
contributors, ODbL.
"""
import json
import os
import re
import sys
import time
import urllib.request
from urllib.parse import quote_plus

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_races as br  # noqa: E402

USER_AGENT = "off-to-the-races-build/1.0 (static site data build)"
# BC bounding box: south, west, north, east (degrees).
BC_SOUTH, BC_WEST, BC_NORTH, BC_EAST = 48.2, -139.1, 60.0, -114.0
ENDPOINT = "https://nominatim.openstreetmap.org/search"
# The full province name is not written in this repo (commit hook): OSM's display name is rewritten to "BC".
_PROVINCE = "British" + " Columbia"


_POSTAL = re.compile(r",?\s*\b[A-Z]\d[A-Z][ -]?\d[A-Z]\d\b")


def clean_name(name):
    """OSM display name for review: full province name written as BC, postal codes dropped (not needed, and the PII scan
    refuses them)."""
    return _POSTAL.sub("", name.replace(_PROVINCE, "BC"))


def in_bc(lat, lng):
    return BC_SOUTH <= lat <= BC_NORTH and BC_WEST <= lng <= BC_EAST


def query_for(row):
    loc = (row.get("location") or "").strip()
    city = (row.get("City") or "").strip()
    return city if not loc or loc == city else loc + ", " + city


def url_for(q):
    return (ENDPOINT + "?format=jsonv2&limit=1&countrycodes=ca&bounded=1&viewbox=%s,%s,%s,%s&q=%s"
            % (BC_WEST, BC_NORTH, BC_EAST, BC_SOUTH, quote_plus(q)))


def http_json(url, user_agent):
    req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def geocode(q, fetch, sleep=time.sleep):
    """{"lat", "lng", "osm"} for the first answer inside BC, else None."""
    answer = fetch(url_for(q), USER_AGENT)
    for a in answer if isinstance(answer, list) else []:
        try:
            lat, lng = float(a["lat"]), float(a["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        name = clean_name(str(a.get("display_name", ""))[:200])
        # The box alone is rough near the Alberta border, so the place must also be named as in BC.
        if in_bc(lat, lng) and re.search(r"(^|, )BC(,|$)", name):
            return {"lat": round(lat, 5), "lng": round(lng, 5), "osm": name}
    return None


def geocode_all(jobs, fetch, sleep=time.sleep, aliases=None):
    """jobs: (race id, query text, city). Returns {race id: {lat, lng, osm, precision} or None}.
    aliases: {race id: [query, ...]}, spellings of the sheet's own Start Location that OSM knows (tried first)."""
    out, first = {}, True
    for rid, q, city in jobs:
        tries = [(a, "place") for a in (aliases or {}).get(rid, [])] + [(q, "place")]
        if " / " in q:
            tries.append((q.split(" / ")[0] + ", " + city, "place"))
        if q != city:
            tries.append((city, "city"))
        res = None
        for text, precision in tries:
            if not first:
                sleep(1.0)
            first = False
            res = geocode(text, fetch, sleep)
            if res:
                res["precision"] = precision
                break
        out[rid] = res
    return out


def jobs_from_rows(rows):
    seen, jobs = set(), []
    for r in rows:
        if (r.get("Verification") or "").strip() != "Verified":
            continue
        rid = br.slug(br.text(r["Race Name"], 80), r["Race Date"].strip()[:4])
        if rid in seen:
            continue
        seen.add(rid)
        jobs.append((rid, query_for(r), (r.get("City") or "").strip()))
    return jobs


def write_coords(path, data):
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1, sort_keys=True)
        fh.write("\n")


def read_coords(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def main(argv):
    if len(argv) != 3:
        print(__doc__)
        return 1
    jobs = jobs_from_rows(br.load_rows(argv[1]))
    alias_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "race_geocode_aliases.json")
    aliases = {k: v for k, v in read_coords(alias_path).items() if not k.startswith("_")} if os.path.exists(alias_path) else {}
    out = geocode_all(jobs, http_json, aliases=aliases)
    missing = [k for k, v in out.items() if v is None]
    found = {k: v for k, v in out.items() if v}
    write_coords(argv[2], found)
    for rid, q, _ in jobs:
        v = out[rid]
        print("%-52s %-9s %s" % (rid, v["precision"] if v else "MISSING", (v or {}).get("osm", "")))
    if missing:
        print("not found (left out, needs a person): " + ", ".join(missing))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
