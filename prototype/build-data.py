"""Turn a locally parsed races.json into data/races.js for the prototype.
The output is gitignored: real race data is never committed to this public repo.
Usage: python3 build-data.py /path/to/races.json
"""
import json, sys, pathlib
src = pathlib.Path(sys.argv[1])
races = json.loads(src.read_text(encoding="utf-8"))
keep = ["id", "name", "date_start", "date_end", "location", "venue", "address", "organizer", "surface",
        "registration_platform", "official_site", "registration_url", "distances", "faq", "source_checked"]
slim = [{k: r.get(k) for k in keep} for r in races]
out = pathlib.Path(__file__).parent / "data" / "races.js"
out.write_text("window.OTR_RACES = " + json.dumps(slim, ensure_ascii=False) + ";\n", encoding="utf-8")
print(f"wrote {len(slim)} races to {out}")
