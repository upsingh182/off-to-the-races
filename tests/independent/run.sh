#!/usr/bin/env bash
# Independent test suite runner (Quality). Builds the site from a temporary copy of the tracked files (R33),
# serves dist/ on 127.0.0.1 only, and drives headless Chrome with a temporary profile (R34).
# Pass condition: exactly one RESULT line showing at least 1 passed, 0 failed, 0 skipped (R65).
# Usage: tests/independent/run.sh [--only REGEX]
# Env: CHROME=path to Chrome/Chromium, NODE=path to Node 22+ (global WebSocket), OUT=path for the full log.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
COMMIT="$(git rev-parse --short HEAD)"
DIRTY=""; if [ -n "$(git status --porcelain -- prototype scripts)" ]; then DIRTY="+dirty"; fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/otr-indep.XXXXXX")"
SRV=""
cleanup() { if [ -n "$SRV" ]; then kill "$SRV" 2>/dev/null || true; fi; rm -rf "$TMP"; }
trap cleanup EXIT

# 1. Build from a temporary copy of the tracked files (working-tree content).
mkdir -p "$TMP/src"
git ls-files -z | tar --null -T - -cf - | tar -xf - -C "$TMP/src"
(cd "$TMP/src" && python3 scripts/build_site.py >/dev/null)
[ -f "$TMP/src/dist/index.html" ] || { echo "build produced no dist/index.html"; echo "RESULT: 0 passed, 1 failed, 0 skipped"; exit 1; }

# 2. Serve dist/ on 127.0.0.1 on a free port.
PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$TMP/src/dist" >/dev/null 2>&1 &
SRV=$!
for _ in $(seq 1 50); do
  if python3 -c "import urllib.request,sys; urllib.request.urlopen('http://127.0.0.1:$PORT/', timeout=1)" 2>/dev/null; then break; fi
  sleep 0.1
done

# 3. Find Chrome and Node (no installs, no downloads).
if [ -z "${CHROME:-}" ]; then
  for c in google-chrome chromium chromium-browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then CHROME="$(command -v "$c" 2>/dev/null || echo "$c")"; break; fi
  done
fi
[ -n "${CHROME:-}" ] || { echo "No Chrome or Chromium found"; echo "RESULT: 0 passed, 1 failed, 0 skipped"; exit 1; }
NODE_CMD=()
if [ -n "${NODE:-}" ]; then NODE_CMD=("$NODE")
elif command -v node >/dev/null 2>&1; then NODE_CMD=(node)
elif [ -x "/Applications/Visual Studio Code.app/Contents/MacOS/Code" ]; then
  export ELECTRON_RUN_AS_NODE=1; NODE_CMD=("/Applications/Visual Studio Code.app/Contents/MacOS/Code")
else echo "No Node found"; echo "RESULT: 0 passed, 1 failed, 0 skipped"; exit 1; fi

# 4. Run.
OUT="${OUT:-$TMP/run.log}"
echo "commit: $COMMIT$DIRTY  node: $("${NODE_CMD[@]}" -e 'process.stdout.write(process.version)')  chrome: $("$CHROME" --version 2>/dev/null || echo unknown)"
set +e
"${NODE_CMD[@]}" tests/independent/suite.js --base "http://127.0.0.1:$PORT/" --chrome "$CHROME" "$@" | tee "$OUT"
set -e
results="$(grep -o '^RESULT:.*' "$OUT" || true)"
[ "$(printf '%s\n' "$results" | grep -c '^RESULT:')" -eq 1 ] || { echo "expected exactly one RESULT line"; exit 1; }
printf '%s\n' "$results" | grep -Eqx 'RESULT: [1-9][0-9]* passed, 0 failed, 0 skipped'
