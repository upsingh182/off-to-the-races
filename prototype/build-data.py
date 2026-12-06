"""Turn a locally parsed races.json into data files for the prototype.

  python3 build-data.py races.json                 -> data/races.js (all races, gitignored, private)
  python3 build-data.py races.json --public ids.json -> data/races.public.js (committed)

The public file holds facts only (dates, places, distances, start times, prices, links),
never the listing's written text, and credits the source.
"""
import json, re, sys, pathlib

src = pathlib.Path(sys.argv[1])
races = json.loads(src.read_text(encoding="utf-8"))
facts = ["id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
         "registration_platform", "official_site", "registration_url", "distances", "source_checked"]
here = pathlib.Path(__file__).parent / "data"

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

if "--public" in sys.argv:
    ids = json.loads(pathlib.Path(sys.argv[sys.argv.index("--public") + 1]).read_text())
    by_id = {r["id"]: r for r in races}
    rows = []
    for i in ids:
        if i not in by_id:
            sys.exit(f"error: id {i!r} in the ids file is not in {src.name}; fix the ids file, nothing was written")
        r = by_id[i]
        row = {k: r.get(k) for k in facts}
        row["location"] = norm_place(row["location"])
        row["address"] = norm_address(row["address"])
        row["distances"] = [{k: d.get(k) for k in ("km", "name", "day", "start_time", "price", "status")} for d in r.get("distances", [])]
        for d in row["distances"]:
            d["price"] = norm_price(d["price"])
        row["faq"] = []
        rows.append(row)
    rows.sort(key=lambda r: r["date_start"] or "")
    out = here / "races.public.js"
    out.write_text(
        "// TEMPORARY: 30 BC 2027 races, facts only, from The Running Directory listings\n"
        "// (therunningdirectory.ca), saved Dec 5 2026. Unconfirmed until matched to each organiser's site.\n"
        "// Will be removed if the listing owner asks.\n"
        "window.OTR_PUBLIC_RACES = " + json.dumps(rows, ensure_ascii=False, indent=0) + ";\n",
        encoding="utf-8",
    )
else:
    rows = [{k: r.get(k) for k in facts + ["faq"]} for r in races]
    out = here / "races.js"
    out.write_text("window.OTR_RACES = " + json.dumps(rows, ensure_ascii=False) + ";\n", encoding="utf-8")
print(f"wrote {len(rows)} races to {out}")
