# Tests

All tests use Python 3 (standard library), Node's built-in test runner, or a browser.
Nothing to install, nothing fetched. Test data is synthetic, apart from checks that read the
committed public data file.

Expected values are worked out by hand from the requirements and decisions, never copied from
what the code returns. Each test file and group is tagged in `manifest.json` (area, use case,
code paths, runtime, risk tier, smoke). `IMPACT.md` maps code to the tests that cover it.

## How to run everything

From the repo root (`off-to-the-races/`):

    python3 -m unittest discover -s tests -v          # static checks + build-data tests
    node --test tests/timeline.node.test.js           # timeline cases (Node 18+)

Browser pages: start the local server, then open each page. The last line of each page reads
`RESULT: N passed, M failed` (the journey page adds `, K skipped`; a skipped step is listed as SKIP
with its reason and never counts as a pass).

    cd prototype && python3 -m http.server 8765 --bind 127.0.0.1
    # http://localhost:8765/tests/timeline.test.html
    # http://localhost:8765/tests/journey.test.html

CI: Python and Node run in CI. Both browser pages are being added to CI in headless Chrome
(pending the first green run); until then the smoke claim for them is not proven in CI.

Headless (for CI), with the server running:

    chrome --headless=new --virtual-time-budget=60000 --dump-dom \
      http://127.0.0.1:8765/tests/journey.test.html | grep -o 'RESULT: [0-9]* passed, [0-9]* failed'

The journey page clears this site's `otr:` keys in localStorage before it runs.

## 1. Static checks (`test_prototype_static.py`)

Public data: exactly 30 races, unique ids, race and distance keys on an allowlist, empty faq,
http(s) official sites, 2027 dates, canonical start times ("7:00 AM"), no "12:00 AM", prices as
"CAD $X" (decision D9), places end with ", BC" (optionally followed by a postal code such as A1A 1A1); the full province name is blocked by the commit hook, not by a test, no "LOCATION "
prefix, no logo initials in organiser names, no page chrome ("Register", "CAD") in distance names,
banned words ("verified", "safe", "approved") absent from names and statuses, no emails, phone
numbers or contact fields.

Safety: app.js, timeline.js and config.js have no innerHTML/outerHTML/insertAdjacentHTML/srcdoc,
document.write, eval, Function constructor or string timers, including names spelled through
strings (`n["inner" + "HTML"]`); CSP present; no off-site resources and no inline script in the
app page or test pages; banned words absent from user-facing strings. Config defaults are
45/10/15/15/30. The JavaScript scanner has its own self-tests (regex literals, template `${}`
treated as code, bracket access). A real linter (ESLint with no-eval and no-unsanitized) is still
to come in CI.

## 2. Build tests (`test_build_data.py`)

Copies `prototype/build-data.py` into a temp folder and runs it on a tiny synthetic races file.
Checks: an unknown id stops the build with a clear message and writes nothing; the public output
has empty faq, no listing prose, allowlisted keys, "CAD $X" prices, ", BC" places (the full province name is blocked by the commit hook, not by a test) and no
"LOCATION " label. The real `prototype/data/` is never touched.

## 3. Timeline (`timeline.node.test.js` and `prototype/tests/timeline.test.html`)

One table of 49 hand-worked cases for parseTime, formatTime, arrivalLeadFromText and
buildTimeline, including the midnight crossing, in `prototype/tests/timeline.cases.js`. Node loads
it through `module.exports`; the browser page loads it as a script (`timeline.run.js` renders the
results). Node runs it in CI; the browser page runs it in a real browser engine.

## 4. Journey (`prototype/tests/journey.test.html`)

Loads the real app (`../index.html`) in a same-origin frame and drives it through the DOM and
hash changes: list of 30, search, open a race, pick a distance, enter a trip, see the leave time;
the .ics file (one event, floating local DTSTART, 15-minute alarm); one persistent aria-live
headline, chips readable without a tooltip, focus kept in the trip field; first-race tips under
the config label; state kept across a reload; a cleared trip is "no trip", never 0 minutes; a
race with no start time takes one typed by the runner; "Race not found" for an unknown id and a
malformed hash. A synthetic fixture page (`journey.fixture.html`, the real app code with one
fictional race) checks .ics escaping of commas and semicolons and a midnight-crossing DTSTART.
If a private `data/races.js` is present locally it takes priority and the list count follows it.

Security steps (gate 10) run on a second synthetic page, `journey.hostile.html`: the real app code fed
fictional races whose fields hold markup, unsafe link schemes, line breaks and odd ids, plus a test clock
(`journey.clock.js`, `?now=YYYY-MM-DD`) for the retention check. They check that hostile text stays inert
text (DOM audit against a tag allowlist, not only a flag), links stay https to known hosts, the .ics file
can't gain lines, damaged saved plans never break the page, and nothing is requested from another origin.
The saved-search-text allowlist step is skipped pending a CEO decision.

## 5. Parser tests and golden set (private workspace)

The parser and its unit tests are kept in the private workspace and are never copied here.

Golden set: 15 saved race pages, spread across the data (complete and sparse listings,
multi-distance races, races with no start time, multi-day events, evening starts), each
hand-labelled from the page text: start and end date, town, organiser, official-site domain, and
per distance the km, start time and price. A scorer runs the parser on those pages and reports
per-field accuracy and every mismatch. A missing start time is allowed (the app says "Not found");
a wrong one is never allowed. The scorer reports recall on labelled values separately from
"correctly absent" (null = null is not counted as correct), gives a 95% noise band, and exits
non-zero below the bar. The bar is proposed, pending U's decision. The golden pages are pages the
rules were built on, so the score is optimistic, not a held-out score.

## Evals

LLM evals and LLM-as-judge don't apply: no model runs in the product (Option B, no live AI).
Extraction is rule-based and is checked against the golden set above.

## Assumptions

- Times are shown in the race's local time; floating .ics times assume the runner is in the race's time zone (some BC races, e.g. in the Kootenays, run on Mountain time).
- Venue addresses may end with a Canadian postal code after ", BC" (CTO decision, Dec 5 2026).

## Pipeline time budget

The PR pipeline time budget is 5 minutes (approved Dec 5, 2026), with a 10-minute job timeout. Going over
is a yellow flag that triggers pruning or re-mapping, never skipping the smoke set. Current local
measurements: static + build tests about 1 second, Node timeline under 1 second, each browser
page under 5 seconds headless.
