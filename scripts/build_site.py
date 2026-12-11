#!/usr/bin/env python3
"""Build dist/ for the deploy: an allowlist copy of prototype/ (stdlib only, rule R57).

Only the files named below are copied, byte for byte. Nothing else in prototype/ ships (tests, the data build
script, the README, sample or private data, source maps). A missing required file stops the build with a non-zero
exit and leaves dist/ untouched. Functions are parked in server/functions/ and are not deployed until counting ships; moving them back to
functions/ and restoring _routes.json in the build is part of the PR that adds the D1 binding.
Usage (from anywhere): python3 scripts/build_site.py
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "prototype")
SRC_REAL = os.path.realpath(SRC)
DIST = os.path.join(ROOT, "dist")

REQUIRED = [
    "index.html", "404.html", "app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "lib/plan.js", "lib/trip.js", "views/plan.js", "styles.css", "img/GoogleMaps_Logo_Gray.svg", "img/GoogleMaps_Logo_White.svg",
    "data/races.2027.js", "_headers", "privacy.html", "terms.html",
]
# Copied when present.
OPTIONAL = [".well-known/security.txt"]


def main():
    plan = []
    missing = []
    for rel in REQUIRED + OPTIONAL:
        path = os.path.join(SRC, *rel.split("/"))
        if os.path.islink(path):
            print("refusing a symlink: " + rel)
            return 1
        if os.path.isfile(path):
            # A symlinked parent folder would point outside prototype/: the real path must stay inside it.
            real = os.path.realpath(path)
            if os.path.commonpath([real, SRC_REAL]) != SRC_REAL:
                print("refusing a path outside prototype/: " + rel)
                return 1
            plan.append(rel)
        elif rel in REQUIRED:
            missing.append(rel)
    if missing:
        print("required file(s) missing, build stopped: " + ", ".join(missing))
        return 1
    if os.path.lexists(DIST):
        if os.path.islink(DIST):
            print("refusing a dist symlink")
            return 1
        shutil.rmtree(DIST)
    for rel in plan:
        out = os.path.join(DIST, *rel.split("/"))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shutil.copyfile(os.path.join(SRC, *rel.split("/")), out)
    print("dist/ built with %d files" % len(plan))
    return 0


if __name__ == "__main__":
    sys.exit(main())
