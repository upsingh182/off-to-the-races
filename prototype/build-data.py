"""Turn a locally parsed races.json into data files for the prototype.

  python3 build-data.py races.json                 -> data/races.js (all races, gitignored, private)
  python3 build-data.py races.json --public ids.json -> data/races.public.js (committed)

The public file holds facts only (dates, places, distances, start times, prices, links),
never the listing's written text, and credits the source.
"""
import json, sys, pathlib

src = pathlib.Path(sys.argv[1])
races = json.loads(src.read_text(encoding="utf-8"))
facts = ["id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
         "registration_platform", "official_site", "registration_url", "distances", "source_checked"]
here = pathlib.Path(__file__).parent / "data"

if "--public" in sys.argv:
    ids = json.loads(pathlib.Path(sys.argv[sys.argv.index("--public") + 1]).read_text())
    by_id = {r["id"]: r for r in races}
    rows = []
    for i in ids:
        r = by_id[i]
        row = {k: r.get(k) for k in facts}
        row["distances"] = [{k: d.get(k) for k in ("km", "name", "day", "start_time", "price", "status")} for d in r.get("distances", [])]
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
