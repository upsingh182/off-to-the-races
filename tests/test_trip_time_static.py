"""PR3 trip-time static checks, written by Security & Privacy before the code (stdlib only, no network).

Covers what the node test (tests/trip_time.node.test.js) can't see at run time: which files may deploy as Functions,
the D1 schema, the race-place sync, committed secrets, .dev.vars hygiene, R90 (no storing or caching Routes output),
R91 (no non-Google map near a trip time), log hygiene and the cleanup Worker's documented schedule. Each scanner is a
function with a positive control (a planted case it must catch), so a scan can't pass by matching nothing.
Run from the repo root:
    python3 -m unittest tests.test_trip_time_static -v
"""
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FUNCS = os.path.join(ROOT, "functions")
WORKERS = os.path.join(ROOT, "workers")
SERVER = os.path.join(ROOT, "server")
PROTO = os.path.join(ROOT, "prototype")
SCHEMA = os.path.join(ROOT, "db", "trip-counts.sql")
CONTRACT = os.path.join(ROOT, "docs", "trip-time-contract.md")
SKIP_DIRS = {".git", "node_modules", "dist", ".wrangler", "__pycache__"}
FUNCTION_FILES = ["_lib/cafes-answer.js", "_lib/cafes-request.js", "_lib/cafes.js", "_lib/race-coords.js", "_lib/race-places.js", "_lib/trip.js", "api/cafes.js", "api/trip-time.js"]


def rel(p):
    return os.path.relpath(p, ROOT).replace(os.sep, "/")


def walk(top, exts=None):
    out = []
    for dirpath, dirs, names in os.walk(top):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in names:
            if exts is None or os.path.splitext(n)[1] in exts or n in exts:
                out.append(os.path.join(dirpath, n))
    return sorted(out)


def read(p):
    with open(p, encoding="utf-8", errors="replace") as fh:
        return fh.read()


def strip_js_comments(text):
    text = re.sub(r"/\*[\s\S]*?\*/", "", text)
    return re.sub(r"(^|[\s;{}(),])//[^\n]*", r"\1", text)


def code_files():
    files = []
    for top in (FUNCS, WORKERS, SERVER):
        if os.path.isdir(top):
            files += walk(top, {".js", ".mjs", ".ts"})
    return files


# ---------- scanners (each returns a list of hits) ----------
GOOGLE_KEY = re.compile(r"AIza[0-9A-Za-z_-]{35}")
TURNSTILE_SECRET = re.compile(r"(?<![0-9A-Za-z_-])0x4[0-9A-Za-z_-]{30,}")  # site keys are shorter and public
R90_PATTERNS = [
    ("Cache API", re.compile(r"\bcaches\s*\.")),
    ("polyline", re.compile(r"polyline", re.I)),
    # Transit (added after the first review) needs the walking and bus steps. Only these step fields are allowed:
    # travelMode, staticDuration, navigationInstruction.maneuver (drive: ferry check, the enum only) and transitDetails (line names, the two stop names, the two times). Anything else
    # under routes.legs (polyline, navigationInstruction, localizedValues, ...) or routes.* is still a hit.
    ("route legs/steps in a field mask", re.compile(
        r"routes\.(legs(?!\.steps\.(?:travelMode\b|staticDuration\b|navigationInstruction\.maneuver\b(?![.\w])"
        r"|transitDetails\.(?:[\"']|transitLine\.(?:nameShort|name)\b|stopDetails\.(?:departureStop\.name|arrivalStop\.name|departureTime|arrivalTime)\b)))"
        r"|\*|steps|viewport|travelAdvisory)")),
    ("KV binding", re.compile(r"KVNamespace|\benv\.[A-Z0-9_]*KV\b")),
    ("storage put", re.compile(r"\.put\s*\(")),
    ("localStorage", re.compile(r"localStorage|sessionStorage")),
]
R91_PATTERNS = [
    ("leaflet", re.compile(r"leaflet", re.I)),
    ("OpenStreetMap tiles", re.compile(r"tile\.openstreetmap|tiles?\.osm|openstreetmap\.[a-z]+/[^\s\"']*\{z\}", re.I)),
    ("mapbox", re.compile(r"mapbox", re.I)),
    ("maplibre", re.compile(r"maplibre", re.I)),
    ("openlayers", re.compile(r"openlayers", re.I)),
    ("ol.js", re.compile(r"(^|[/\"'\s])ol\.js\b", re.I)),
    ("other tile hosts", re.compile(r"maptiler|stamen|basemaps\.cartocdn|thunderforest|\{z\}/\{x\}/\{y\}", re.I)),
]
IDENTITY_PATTERNS = re.compile(r"x-forwarded-for|x-real-ip|true-client-ip|remoteip|\bforwarded\b", re.I)
CONSOLE_CALL = re.compile(r"\bconsole\s*\.\s*\w+\s*\(")
FIXED_ARG = re.compile(r"""\s*(?:"[^"\\\n]{0,80}"|'[^'\\\n]{0,80}')\s*$""")


def secret_hits(text):
    return [m.group(0)[:6] for m in GOOGLE_KEY.finditer(text)] + [m.group(0)[:6] for m in TURNSTILE_SECRET.finditer(text)]


def pattern_hits(text, patterns):
    return [name for name, rx in patterns if rx.search(text)]


def console_hits(text):
    """console.* calls whose argument list is not one short string literal."""
    text = strip_js_comments(text)
    out = []
    for m in CONSOLE_CALL.finditer(text):
        depth, i = 1, m.end()
        while i < len(text) and depth:
            if text[i] == "(":
                depth += 1
            elif text[i] == ")":
                depth -= 1
            i += 1
        args = text[m.end():i - 1]
        if not FIXED_ARG.fullmatch(args):
            out.append(text[m.start():m.end()])
    return out


def schema_create(text):
    body = "\n".join(l for l in text.splitlines() if not l.strip().startswith("--"))
    creates = re.findall(r"CREATE\s+TABLE[\s\S]*?;", body, re.I)
    return creates


FORBIDDEN_COLUMN = re.compile(r"ip|addr|address|lat|lng|lon|coord|duration|distance|meters|minutes|km|route|token|polyline|place", re.I)


def column_names(create_sql):
    inner = create_sql[create_sql.index("(") + 1:create_sql.rindex(")")]
    names = []
    for part in re.split(r",(?![^()]*\))", inner):
        w = part.strip().split()
        if w and w[0].upper() not in {"PRIMARY", "CHECK", "UNIQUE", "FOREIGN", "CONSTRAINT"}:
            names.append(w[0].strip('"`[]'))
    return names


# =====================================================================================================
class TestFunctionsAllowlist(unittest.TestCase):
    """Root functions/ deploys with Pages, so it holds exactly the three trip-time files and nothing else."""

    def test_root_functions_holds_exactly_the_trip_time_files(self):
        self.assertTrue(os.path.isdir(FUNCS), "functions/ missing at the repo root")
        found = sorted(rel(p)[len("functions/"):] for p in walk(FUNCS))
        self.assertEqual(found, FUNCTION_FILES)

    def test_no_middleware_or_routes_json(self):
        hits = [rel(p) for p in walk(ROOT) if os.path.basename(p) in ("_middleware.js", "_middleware.ts")]
        self.assertEqual(hits, [], "a _middleware runs on every request")
        for where in (ROOT, PROTO):
            self.assertFalse(os.path.lexists(os.path.join(where, "_routes.json")), rel(where) + "/_routes.json")

    def test_built_dist_has_no_routes_json_or_functions(self):
        tmp = tempfile.mkdtemp(prefix="otr-trip-build-")
        try:
            repo = os.path.join(tmp, "repo")
            os.makedirs(repo)
            for d in ("prototype", "scripts", "server", "functions"):
                if os.path.isdir(os.path.join(ROOT, d)):
                    shutil.copytree(os.path.join(ROOT, d), os.path.join(repo, d))
            r = subprocess.run([sys.executable, "-I", os.path.join(repo, "scripts", "build_site.py")], cwd=repo,
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, (r.stderr or r.stdout)[-600:])
            dist = os.path.join(repo, "dist")
            names = [os.path.basename(p) for p in walk(dist)]
            self.assertNotIn("_routes.json", names)
            self.assertNotIn("_worker.js", names)
            self.assertFalse(os.path.lexists(os.path.join(dist, "functions")))
            self.assertNotIn("trip-time.js", names, "the Function source must not ship as a static file")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestContractAndSync(unittest.TestCase):
    def test_contract_exists_with_the_current_limits_and_reasons(self):
        self.assertTrue(os.path.isfile(CONTRACT), "docs/trip-time-contract.md missing")
        text = read(CONTRACT)
        self.assertIn("4096", text, "body cap")
        for reason in ("paused", "daily", "overnight", "limit", "verify", "unavailable"):
            self.assertIn("`" + reason + "`", text, "hand-off reason " + reason)

    def test_sync_race_places_check_passes(self):
        script = os.path.join(ROOT, "scripts", "sync_race_places.py")
        self.assertTrue(os.path.isfile(script), "scripts/sync_race_places.py missing")
        r = subprocess.run([sys.executable, "-I", script, "--check"], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, "functions/_lib/race-places.js is out of sync: " + (r.stderr or r.stdout)[-600:])

    def test_race_coords_only_place_precision_and_matches_data(self):
        """The café Function's search centres: only races whose coordinates are place precision (a city centre is not a start)."""
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        try:
            import sync_race_places as sync
        finally:
            sys.path.pop(0)
        got = sync.coords()
        data = {r["id"]: r for r in sync.races()}
        self.assertEqual(len(got), sum(1 for r in data.values() if r.get("start_coords", {}).get("precision") == "place"))
        self.assertGreater(len(got), 10)
        for rid, c in got.items():
            self.assertEqual(data[rid]["start_coords"]["precision"], "place", rid)
            self.assertEqual(sorted(c), ["lat", "lng"], rid)
        for rid, r in data.items():
            if r.get("start_coords", {}).get("precision") != "place":
                self.assertNotIn(rid, got, "a city-precision race must not get a café search centre")

    def test_sync_check_fails_on_drifted_race_coords(self):
        """Negative control: a changed coordinate in the committed table makes --check fail."""
        script = os.path.join(ROOT, "scripts", "sync_race_places.py")
        with tempfile.TemporaryDirectory() as t:
            for sub in ("scripts", "prototype/data", "functions/_lib"):
                os.makedirs(os.path.join(t, sub))
            shutil.copy(script, os.path.join(t, "scripts", "sync_race_places.py"))
            shutil.copy(os.path.join(ROOT, "prototype", "data", "races.2027.js"), os.path.join(t, "prototype", "data", "races.2027.js"))
            for f in ("race-places.js", "race-coords.js"):
                shutil.copy(os.path.join(FUNCS, "_lib", f), os.path.join(t, "functions", "_lib", f))
            run = lambda: subprocess.run([sys.executable, "-I", os.path.join(t, "scripts", "sync_race_places.py"), "--check"], capture_output=True, text=True, timeout=60)
            self.assertEqual(run().returncode, 0, "control must start clean")
            path = os.path.join(t, "functions", "_lib", "race-coords.js")
            text = open(path, encoding="utf-8").read()
            open(path, "w", encoding="utf-8").write(text.replace("49.16388", "49.16389", 1))
            r = run()
            self.assertEqual(r.returncode, 1)
            self.assertIn("race-coords.js is out of date", r.stdout)


class TestSchema(unittest.TestCase):
    def create(self):
        self.assertTrue(os.path.isfile(SCHEMA), "db/trip-counts.sql missing")
        creates = schema_create(read(SCHEMA))
        self.assertEqual(len(creates), 1, "exactly one CREATE TABLE")
        return creates[0]

    def test_columns_are_exactly_scope_key_day_n(self):
        c = self.create()
        self.assertRegex(c, r"CREATE\s+TABLE\s+trip_counts\b")
        self.assertEqual(sorted(column_names(c)), ["day", "key", "n", "scope"])

    def test_no_column_for_ip_address_coordinates_or_route(self):
        bad = [n for n in column_names(self.create()) if FORBIDDEN_COLUMN.search(n)]
        self.assertEqual(bad, [])

    def test_forbidden_column_check_catches_a_plant(self):
        planted = "CREATE TABLE t (scope TEXT, ip_hash TEXT, lat REAL, duration_s INTEGER, CHECK (scope <> ''));"
        self.assertEqual(sorted(n for n in column_names(planted) if FORBIDDEN_COLUMN.search(n)), ["duration_s", "ip_hash", "lat"])

    def test_constraints_refuse_raw_ips_and_unknown_scopes(self):
        c = self.create()
        if sqlite3.sqlite_version_info < (3, 37, 0):
            c = re.sub(r"\bSTRICT\s*,?\s*", "", c)
        db = sqlite3.connect(":memory:")
        try:
            db.execute(c)
            ok = [("all", "", "2026-12-10", 1), ("night", "", "2026-12-10", 1), ("visitor", "a" * 64, "2026-12-10", 1)]
            for row in ok:
                db.execute("INSERT INTO trip_counts (scope, key, day, n) VALUES (?, ?, ?, ?)", row)
            bad = [
                ("ip", "", "2026-12-11", 1),
                ("visitor", "203.0.113.7", "2026-12-11", 1),
                ("visitor", "A" * 64, "2026-12-11", 1),
                ("visitor", "a" * 63, "2026-12-11", 1),
                ("all", "x", "2026-12-11", 1),
                ("night", "a" * 64, "2026-12-11", 1),
                ("all", "", "Dec 11", 1),
            ]
            for row in bad:
                with self.subTest(row=row[:2]):
                    with self.assertRaises(sqlite3.IntegrityError):
                        db.execute("INSERT INTO trip_counts (scope, key, day, n) VALUES (?, ?, ?, ?)", row)
        finally:
            db.close()


class TestNoCommittedSecrets(unittest.TestCase):
    def test_scanner_catches_planted_keys(self):
        google = "AI" + "za" + "Q" * 35
        turnstile = "0x" + "4" + "A" * 33
        self.assertEqual(len(secret_hits("k = '" + google + "'")), 1)
        self.assertEqual(len(secret_hits("s = " + turnstile)), 1)
        self.assertEqual(secret_hits("sitekey 0x" + "4" + "A" * 20 + " test-routes-key-FAKE"), [])

    def test_no_google_key_or_turnstile_secret_in_the_repo(self):
        hits = []
        for p in walk(ROOT):
            if os.path.getsize(p) > 5_000_000:
                continue
            found = secret_hits(read(p))
            if found:
                hits.append(rel(p))
        self.assertEqual(hits, [], "real-looking key or secret committed (values not printed)")


class TestDevVars(unittest.TestCase):
    def git_ignored(self, name):
        r = subprocess.run(["git", "check-ignore", "-q", name], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertIn(r.returncode, (0, 1), "git check-ignore failed: " + r.stderr[-300:])
        return r.returncode == 0

    def test_gitignore_lists_dev_vars(self):
        lines = [l.strip() for l in read(os.path.join(ROOT, ".gitignore")).splitlines()]
        for need in (".dev.vars", ".dev.vars.*", "!.dev.vars.example"):
            self.assertIn(need, lines)

    def test_git_ignores_dev_vars_but_not_the_example(self):
        self.assertTrue(self.git_ignored(".dev.vars"))
        self.assertTrue(self.git_ignored(".dev.vars.production"))
        self.assertTrue(self.git_ignored("functions/.dev.vars"))
        self.assertFalse(self.git_ignored(".dev.vars.example"))

    def test_only_the_example_exists_and_it_has_no_values(self):
        present = [rel(p) for p in walk(ROOT) if os.path.basename(p).startswith(".dev.vars")]
        self.assertEqual([p for p in present if not p.endswith(".dev.vars.example")], [], "a real .dev.vars is in the tree")
        for p in present:
            for n, line in enumerate(read(os.path.join(ROOT, p)).splitlines(), 1):
                s = line.strip()
                if not s or s.startswith("#"):
                    continue
                self.assertRegex(s, r"^[A-Z][A-Z0-9_]*=\s*(<[^<>]*>)?\s*$", p + ":" + str(n) + " must be NAME= or NAME=<placeholder>")


class TestR90NoStoringRoutesOutput(unittest.TestCase):
    def test_scanner_catches_plants(self):
        self.assertEqual(pattern_hits("await caches.default.put(req, res)", R90_PATTERNS), ["Cache API", "storage put"])
        self.assertIn("route legs/steps in a field mask", pattern_hits('"routes.duration,routes.legs"', R90_PATTERNS))
        self.assertIn("polyline", pattern_hits("routes.polyline.encodedPolyline", R90_PATTERNS))
        for bad in ("routes.legs.steps.navigationInstruction", "routes.legs.steps.polyline.encodedPolyline",
                    "routes.legs.steps.transitDetails.headsign", "routes.legs.localizedValues", "routes.*"):
            self.assertTrue(pattern_hits('"routes.duration,' + bad + '"', R90_PATTERNS), bad)
        for bad in ("routes.legs.steps.navigationInstruction.instructions", "routes.legs.steps.navigationInstruction",
                    "routes.legs.steps.navigationInstruction.maneuverX.y"):
            self.assertTrue(pattern_hits('"routes.duration,' + bad + '"', R90_PATTERNS), bad)
        for ok in ("routes.legs.steps.navigationInstruction.maneuver", "routes.legs.steps.travelMode", "routes.legs.steps.staticDuration",
                   "routes.legs.steps.transitDetails.transitLine.nameShort",
                   "routes.legs.steps.transitDetails.stopDetails.arrivalTime", 'routes.legs.steps.transitDetails."'):
            self.assertEqual(pattern_hits('"' + ok + '"', R90_PATTERNS), [], ok)
        self.assertIn("KV binding", pattern_hits("await env.TRIPS_KV.get(k)", R90_PATTERNS))

    def test_functions_and_workers_never_cache_or_store_routes_output(self):
        files = code_files()
        self.assertTrue(any(rel(p).startswith("functions/") for p in files), "no Function code found to scan")
        hits = {}
        for p in files:
            h = pattern_hits(strip_js_comments(read(p)), R90_PATTERNS)
            if h:
                hits[rel(p)] = h
        self.assertEqual(hits, {})


class TestR91NoNonGoogleMap(unittest.TestCase):
    def test_scanner_catches_plants(self):
        self.assertIn("leaflet", pattern_hits('<script src="https://unpkg.com/leaflet/dist/leaflet.js">', R91_PATTERNS))
        self.assertIn("OpenStreetMap tiles", pattern_hits("https://tile.openstreetmap.org/{z}/{x}/{y}.png", R91_PATTERNS))
        self.assertIn("ol.js", pattern_hits('<script src="/vendor/ol.js">', R91_PATTERNS))
        self.assertIn("mapbox", pattern_hits("mapboxgl.Map", R91_PATTERNS))
        self.assertEqual(pattern_hits("google.com/maps/dir/?api=1", R91_PATTERNS), [])

    def test_prototype_loads_no_other_map_library_or_tiles(self):
        files = walk(PROTO, {".html", ".js", ".css", "_headers"})
        self.assertGreater(len(files), 5)
        hits = {}
        for p in files:
            h = pattern_hits(read(p), R91_PATTERNS)
            if h:
                hits[rel(p)] = h
        self.assertEqual(hits, {})


class TestLogsAndIdentity(unittest.TestCase):
    def test_console_scanner_catches_plants(self):
        self.assertEqual(console_hits('console.error("trip-time: routes failed");'), [])
        self.assertEqual(len(console_hits("console.log(ip);")), 1)
        self.assertEqual(len(console_hits('console.warn("bad", err);')), 1)
        self.assertEqual(len(console_hits("console.info(`key ${env.GOOGLE_ROUTES_KEY}`);")), 1)
        self.assertEqual(console_hits('// console.log(body)\nconst a = 1;'), [])

    def test_console_calls_use_one_fixed_short_string(self):
        hits = {}
        for p in code_files():
            if rel(p).startswith(("functions/", "workers/")):
                h = console_hits(read(p))
                if h:
                    hits[rel(p)] = len(h)
        self.assertEqual(hits, {}, "console.* with request data or variables")

    def test_identity_scanner_catches_plants(self):
        self.assertTrue(IDENTITY_PATTERNS.search('h.get("X-Forwarded-For")'))
        self.assertTrue(IDENTITY_PATTERNS.search("form.append('remoteip', ip)"))
        self.assertFalse(IDENTITY_PATTERNS.search("request.cf.country"))  # allowed since LEG-4 section 2; limited by the test below
        self.assertFalse(IDENTITY_PATTERNS.search('h.get("CF-Connecting-IP")'))

    def test_trip_code_reads_only_cf_connecting_ip_and_never_sends_remoteip(self):
        hits = {}
        for p in code_files():
            if rel(p).startswith(("functions/", "workers/")):
                m = IDENTITY_PATTERNS.findall(strip_js_comments(read(p)))
                if m:
                    hits[rel(p)] = sorted(set(x.lower() for x in m))
        self.assertEqual(hits, {})

    def test_request_cf_is_read_once_for_the_country_only(self):
        """LEG-4 section 2 (D1-EU, U approved Dec 10): the Europe gate reads request.cf.country, cf.isEUCountry (C9) and, for the C11 prohibited-territory check only, cf.regionCode; nothing else from request.cf."""
        uses = {}
        for p in code_files():
            if rel(p).startswith(("functions/", "workers/")):
                m = re.findall(r"\.cf\b[^;\n]*", strip_js_comments(read(p)))
                if m:
                    uses[rel(p)] = m
        # The café Function hands request.cf whole to prohibitedTerritory() (trip.js) and reads no property of it itself.
        self.assertEqual(list(uses), ["functions/_lib/cafes.js", "functions/_lib/trip.js"])
        self.assertEqual(len(uses["functions/_lib/trip.js"]), 1, uses)
        self.assertEqual(uses["functions/_lib/cafes.js"], [".cf)) return handoff(\"region\")"], uses)
        self.assertNotRegex(strip_js_comments(read(os.path.join(ROOT, "functions", "_lib", "cafes.js"))), r"\bcf\.\w+")
        src = strip_js_comments(read(os.path.join(ROOT, "functions", "_lib", "trip.js")))
        props = set(re.findall(r"\bcf\.(\w+)", src))
        self.assertEqual(props, {"country", "isEUCountry", "regionCode"}, props)
        self.assertEqual(len(re.findall(r"\bcountry\b", src)), 11, "country is used only in the gate and the C11 check")
        self.assertEqual(len(re.findall(r"\bregionCode\b", src)), 2, "regionCode appears only in prohibitedTerritory (type check and lookup)")
        self.assertRegex(src, r"function prohibitedTerritory\(cf\) \{[^}]*regionCode")


class TestDeployGate(unittest.TestCase):
    """LEG-2026-12-11-6 Problem 6: "deleted each day" (privacy page) is true only while workers/cleanup runs, so the trip Function must never
    be in the repo without the cleanup Worker, both of its crons, and the deploy step that makes the Worker a gate before TRIPS_ENABLED."""

    @staticmethod
    def problems(root):
        out = []
        if not os.path.isfile(os.path.join(root, "functions", "api", "trip-time.js")):
            return out  # no trip Function, nothing to gate
        for rel in ("workers/cleanup/index.js", "workers/cleanup/README.md"):
            if not os.path.isfile(os.path.join(root, *rel.split("/"))):
                out.append("missing " + rel)
        readme = os.path.join(root, "workers", "cleanup", "README.md")
        text = open(readme, encoding="utf-8").read() if os.path.isfile(readme) else ""
        for cron in ("5 7 * * *", "5 8 * * *"):
            if cron not in text:
                out.append("cleanup README lacks cron " + cron)
        deploy = os.path.join(root, "docs", "trip-time-deploy.md")
        doc = open(deploy, encoding="utf-8").read() if os.path.isfile(deploy) else ""
        m6 = re.search(r"^6\. \*\*Cleanup Worker", doc, re.M)
        m5 = re.search(r"^5\. \*\*Variable\*\*", doc, re.M)
        if not (m5 and m6):
            out.append("deploy doc lacks the TRIPS_ENABLED step or the cleanup Worker step")
        elif "do not set it to `true` until step 6" not in doc[m5.start():m6.start()]:
            out.append("deploy doc step 5 does not make step 6 a gate")
        return out

    def test_the_repo_passes_the_gate(self):
        self.assertEqual(self.problems(ROOT), [])

    def test_the_gate_catches_a_function_without_the_worker(self):
        with tempfile.TemporaryDirectory(prefix="otr-gate-") as tmp:
            for d in ("functions", "workers", "docs"):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(tmp, d))
            self.assertEqual(self.problems(tmp), [])
            shutil.rmtree(os.path.join(tmp, "workers", "cleanup"))
            got = self.problems(tmp)
            self.assertIn("missing workers/cleanup/index.js", got)
            self.assertTrue(any("lacks cron" in g for g in got), got)

    def test_the_gate_catches_a_missing_cron_or_a_missing_doc_gate(self):
        with tempfile.TemporaryDirectory(prefix="otr-gate-") as tmp:
            for d in ("functions", "workers", "docs"):
                shutil.copytree(os.path.join(ROOT, d), os.path.join(tmp, d))
            readme = os.path.join(tmp, "workers", "cleanup", "README.md")
            txt = open(readme, encoding="utf-8").read()
            open(readme, "w", encoding="utf-8").write(txt.replace("5 8 * * *", "x"))
            self.assertIn("cleanup README lacks cron 5 8 * * *", self.problems(tmp))
            deploy = os.path.join(tmp, "docs", "trip-time-deploy.md")
            txt = open(deploy, encoding="utf-8").read()
            open(deploy, "w", encoding="utf-8").write(txt.replace("do not set it to `true` until step 6", "whenever"))
            self.assertIn("deploy doc step 5 does not make step 6 a gate", self.problems(tmp))


class TestCleanupWorker(unittest.TestCase):
    def test_worker_and_readme_exist_with_both_utc_schedules(self):
        self.assertTrue(os.path.isfile(os.path.join(WORKERS, "cleanup", "index.js")), "workers/cleanup/index.js missing")
        readme = os.path.join(WORKERS, "cleanup", "README.md")
        self.assertTrue(os.path.isfile(readme), "workers/cleanup/README.md missing")
        text = read(readme)
        self.assertIn("5 7 * * *", text)
        self.assertIn("5 8 * * *", text)
        self.assertIn("UTC", text)

    def test_no_wrangler_config_anywhere(self):
        hits = [rel(p) for p in walk(ROOT) if os.path.basename(p) in ("wrangler.toml", "wrangler.json", "wrangler.jsonc")]
        self.assertEqual(hits, [])


if __name__ == "__main__":
    unittest.main()
