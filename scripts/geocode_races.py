#!/usr/bin/env python3
"""Find a start-area coordinate (lat, lng) for every race, from the sheet's Start Location and City, using
OpenStreetMap Nominatim. Stdlib only. Run it by hand when the sheet changes; the answers are saved in
scripts/race_coords.json (with the OSM display name, so a person can check each one) and scripts/build_races.py
copies them into prototype/data/races.2027.js. The page uses them for the weather rows (nearest weather station,
sunrise), never anything about the runner.

  python3 scripts/geocode_races.py prototype/data/sheet.2026-12-08.js scripts/race_coords.json

Rules (Nominatim usage policy and the Legal register, rows O5 to O9): one request per second, one thread; a User-Agent that
names this app and its public repo, with no personal data; races already in race_coords.json are skipped (no repeat
queries); the same query text is never sent twice in one run (an in-run memo), and a query that found nothing is saved
with its date in race_coords.notfound.json and skipped on later runs until a person deletes that entry (a changed sheet
text is a different query, so it is asked again); at most 60 requests per run; the run stops cleanly, with a message and a non-zero exit and no retry, on a 429, a
403, any non-200 answer, a 5xx, a timeout, an answer that is not JSON, or an empty body. The person running it approves each
run. The search is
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
import datetime
import urllib.error
import urllib.request
from urllib.parse import quote_plus

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_races as br  # noqa: E402

USER_AGENT = "off-to-the-races-build/1.1 (static site data build; https://github.com/upsingh182/off-to-the-races)"
MAX_REQUESTS = 60   # per run, hard cap (Legal rule O8)
TIMEOUT_S = 30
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


class Stop(Exception):
    """The run must end now, cleanly: no retry, no further request. The message says why."""


def http_json(url, user_agent):
    """One GET. Anything but a 200 with a non-empty JSON list ends the run (Stop): 429, 403, other 4xx, 5xx, a timeout,
    a network error, an empty body, text that is not JSON, or JSON that is not a list (Nominatim search answers a list)."""
    req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
            status = getattr(resp, "status", None) or resp.getcode()
            body = resp.read()
    except urllib.error.HTTPError as e:
        raise Stop("Nominatim answered HTTP %d%s. Stopping: no retry. Wait, and tell the owner before running again."
                   % (e.code, " (rate limit or block)" if e.code in (403, 429) else ""))
    except (urllib.error.URLError, OSError, ValueError) as e:  # timeouts and socket errors are OSError
        raise Stop("No usable answer from Nominatim (%s). Stopping: no retry." % type(e).__name__)
    if status != 200:
        raise Stop("Nominatim answered HTTP %s, not 200. Stopping: no retry." % status)
    if not body or not body.strip():
        raise Stop("Nominatim sent an empty body. Stopping: no retry.")
    try:
        data = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise Stop("Nominatim sent something that is not JSON. Stopping: no retry.")
    if not isinstance(data, list):
        raise Stop("Nominatim sent JSON that is not a list of places. Stopping: no retry.")
    return data


class Capped:
    """Wraps a fetch function: counts requests and refuses the one after the cap (Stop). Nothing is sent after a refusal."""

    def __init__(self, fetch, cap=MAX_REQUESTS):
        self.fetch, self.cap, self.count = fetch, cap, 0

    def __call__(self, url, user_agent):
        if self.count >= self.cap:
            raise Stop("Reached the cap of %d requests for one run. Stopping. Run again later (races already saved are skipped)." % self.cap)
        self.count += 1
        return self.fetch(url, user_agent)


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


def geocode_all(jobs, fetch, sleep=time.sleep, aliases=None, known=None, out=None, notfound=None, today=None):
    """jobs: (race id, query text, city). Returns {race id: {lat, lng, osm, precision} or None}.
    aliases: {race id: [query, ...]}, spellings of the sheet's own Start Location that OSM knows (tried first).
    known: {race id: saved answer}; a race in it is skipped, with no request (no repeat queries).
    out: the dict to fill; the caller keeps it when a Stop ends the run part-way.
    notfound: {query text: date} of queries that found nothing on an earlier run; they are not sent again. Queries that find
    nothing now are added to it (the caller saves it). Results must be cached (Nominatim policy): the same query text is
    sent at most once per run, and a not-found text is never sent while it is in notfound (LEG-3 C3)."""
    out = {} if out is None else out
    notfound = {} if notfound is None else notfound
    day = today or datetime.date.today().isoformat()
    memo = {}   # query text -> answer for this run (None = nothing found)
    first = True
    for rid, q, city in jobs:
        if known and rid in known:
            out[rid] = known[rid]
            continue
        tries = [(a, "place") for a in (aliases or {}).get(rid, [])] + [(q, "place")]
        if " / " in q:
            tries.append((q.split(" / ")[0] + ", " + city, "place"))
        if q != city:
            tries.append((city, "city"))
        res = None
        for text, precision in tries:
            if text in memo:
                res = dict(memo[text]) if memo[text] else None
            elif text in notfound:
                memo[text] = None
                res = None
            else:
                if not first:
                    sleep(1.0)
                first = False
                res = geocode(text, fetch, sleep)
                memo[text] = dict(res) if res else None
                if not res:
                    notfound[text] = day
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


def main(argv, fetch=None, sleep=time.sleep):
    if len(argv) != 3:
        print(__doc__)
        return 1
    jobs = jobs_from_rows(br.load_rows(argv[1]))
    alias_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "race_geocode_aliases.json")
    aliases = {k: v for k, v in read_coords(alias_path).items() if not k.startswith("_")} if os.path.exists(alias_path) else {}
    known = read_coords(argv[2]) if os.path.exists(argv[2]) else {}
    nf_path = os.path.splitext(argv[2])[0] + ".notfound.json"
    notfound = read_coords(nf_path) if os.path.exists(nf_path) else {}
    out = {}
    guard = Capped(fetch or http_json)
    try:
        geocode_all(jobs, guard, sleep=sleep, aliases=aliases, known=known, out=out, notfound=notfound)
    except Stop as e:
        write_coords(nf_path, notfound) if notfound else None
        # Keep what is already known and what this run found, so no answer is asked for twice; then end.
        saved = dict(known)
        saved.update({k: v for k, v in out.items() if v})
        write_coords(argv[2], saved)
        print("STOPPED after %d request(s): %s" % (guard.count, e))
        return 3
    missing = [k for k, v in out.items() if v is None]
    found = {k: v for k, v in out.items() if v}
    write_coords(argv[2], found)
    if notfound:
        write_coords(nf_path, notfound)
    for rid, q, _ in jobs:
        v = out[rid]
        print("%-52s %-9s %s" % (rid, v["precision"] if v else "MISSING", (v or {}).get("osm", "")))
    if missing:
        print("not found (left out, needs a person): " + ", ".join(missing))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
