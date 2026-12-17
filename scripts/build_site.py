#!/usr/bin/env python3
"""Build dist/ for the deploy: an allowlist copy of prototype/ (stdlib only, rule R57).

Only the files named below are copied, byte for byte. Nothing else in prototype/ ships (tests, the data build
script, the README, sample or private data, source maps). A missing required file stops the build with a non-zero
exit and leaves dist/ untouched. Functions are parked in server/functions/ and are not deployed until counting ships; moving them back to
functions/ and restoring _routes.json in the build is part of the PR that adds the D1 binding.
Privacy contact (Dec 11, 2026, Legal LEG-2026-12-11-6 route (a)): privacy.html holds the token {{PRIVACY_EMAIL}} where U's line "Privacy contact at
<address>." goes, so the repo never holds the address. If the environment variable OTR_PRIVACY_EMAIL is set, the build puts it in dist/privacy.html
(it must look like an email address). With --release the build refuses to run unless the variable is set, and fails if any {{...}} token is left in dist.
Usage (from anywhere): python3 scripts/build_site.py [--release]
"""
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "prototype")
SRC_REAL = os.path.realpath(SRC)
DIST = os.path.join(ROOT, "dist")

REQUIRED = [
    "index.html", "404.html", "app.js", "lib/core.js", "lib/dom.js", "lib/solar.js", "lib/weather.js", "lib/plan.js", "lib/trip.js", "lib/cafes.js", "views/plan.js", "share.js", "share-model.js", "ics.js", "edge-states.js", "share-ui.js", "styles.css", "img/GoogleMaps_Logo_Gray.svg", "img/GoogleMaps_Logo_White.svg",
    "data/races.2027.js", "theme.js", "_headers", "privacy.html", "terms.html",
]
# Copied when present.
OPTIONAL = [".well-known/security.txt"]


PRIVACY_TOKEN = b"{{PRIVACY_EMAIL}}"
EMAIL_SHAPE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")


def main():
    release = "--release" in sys.argv[1:]
    email = os.environ.get("OTR_PRIVACY_EMAIL", "")
    if email and not EMAIL_SHAPE.match(email):
        print("OTR_PRIVACY_EMAIL is not an email address, build stopped")
        return 1
    if release and not email:
        print("--release needs OTR_PRIVACY_EMAIL (the privacy contact address), build stopped")
        return 1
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
        if rel == "privacy.html":
            with open(os.path.join(SRC, *rel.split("/")), "rb") as fh:
                data = fh.read()
            if email:
                data = data.replace(PRIVACY_TOKEN, email.encode("utf-8"))
            if release and b"{{" in data:
                shutil.rmtree(DIST, ignore_errors=True)
                print("a {{...}} token is left in privacy.html, build stopped")
                return 1
            with open(out, "wb") as fh:
                fh.write(data)
            continue
        shutil.copyfile(os.path.join(SRC, *rel.split("/")), out)
    print("dist/ built with %d files" % len(plan))
    return 0


if __name__ == "__main__":
    sys.exit(main())
