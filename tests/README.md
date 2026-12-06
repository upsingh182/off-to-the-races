# Tests

All tests use only Python 3 (standard library) or a browser. Nothing to install, nothing fetched.
Test data is synthetic.

## 1. Static checks on the prototype (data rules and safety rules)

From the repo root (`off-to-the-races/`):

    python3 -m unittest tests.test_prototype_static -v

Covers: exactly 30 races, official_site http/https, 2027 dates, empty faq lists, no "12:00 AM" start
times, every start time parses like `parseTime`, no emails or phone numbers; app.js has no
innerHTML/outerHTML/insertAdjacentHTML/document.write/eval, index.html CSP and no off-site resources,
banned words ("verified", "safe", "approved") absent from user-facing strings, tips only behind the
first-race toggle with the config `tipLabel`.

## 2. Timeline and parseTime tests (browser)

Start the local server from `off-to-the-races/prototype/`:

    cd prototype && python3 -m http.server 8765

Open http://localhost:8765/tests/timeline.test.html. The last line in the page reads
`RESULT: N passed, M failed`; all rows should say PASS. The page and its cases file use no inline
script and no external resources, so they work under the same CSP style as the app.

## 3. Parser tests (private repo area, not in this public repo)

The parser and its tests live in the private workspace and are never copied here:
`.private/inbox/bc2027/tools/test_parse_races.py`. From that folder:

    python3 -m unittest test_parse_races -v

Fixtures are inline and synthetic (fictional races, example.org links).
