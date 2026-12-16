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
    node --test tests/weather.node.test.js            # race page weather: sunrise, Usually text, Environment Canada client (saved samples, no network)
    node --test tests/race_page.node.test.js          # race page and home wording from the boards
    node --test tests/usage_handler.node.test.js      # gate 11 Functions and send.js (Node 18+)

Browser pages: start the local server, then open each page. The last line of both pages reads
`RESULT: N passed, M failed, K skipped`. A skipped step is listed as SKIP with its reason and never
counts as a pass; the timeline table has no way to skip, so its K is always 0.

    python3 scripts/serve_local.py 8765 prototype
    # http://localhost:8765/tests/timeline.test.html
    # http://localhost:8765/tests/journey.test.html

CI (`.github/workflows/tests.yml`) runs all of it on every push and pull request: Python, Node, and
both browser pages in headless Chrome against a server on 127.0.0.1 (first green run Dec 5, 2026). A
browser page passes only when its result line shows at least one pass, zero failures and zero skipped
(`, 0 skipped`; tech panel gate 10, finding 5; workflow change awaiting Security and Tech panel sign-off).

The host-resolver flag in these commands blocks non-local host names (not raw IP addresses); a request to an IP literal is not stopped by it, and no proxy is used.

Headless (as in CI), with the server running:

    chrome --headless=new \
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" --virtual-time-budget=60000 --dump-dom \
      http://127.0.0.1:8765/tests/journey.test.html | grep -o 'RESULT:[^<]*'

The journey page clears this site's `otr:` keys in localStorage before it runs.

### Known local-only limit: "Chrome did not exit within 120 s" (issue #73, stays open)

On some Macs, now and then, `tests/test_static_theme.py` fails with `Chrome did not exit within 120 s; the page was
never requested` (or `requested N time(s)`). That means the headless Chrome process started and then stalled in its
own launch or shutdown on macOS: it is not a page or theme problem, and the failure message says whether the server
ever saw a request. Linux CI is the gate: the same test must be green there, and it has not shown this stall. There
are no retries and no guard that hides it, because a retry would also hide a real hang. A real stall now adds the
first 40 lines of `/usr/bin/sample <pid> 3` of the browser process to the message (macOS only; taken before the
process is killed; it never changes pass or fail). Re-open the question if the rate rises or the stall appears on
Linux CI.

## 1. Static checks (`test_prototype_static.py`)

Public data: exactly 30 races, unique ids, race and distance keys on an allowlist, empty faq,
https-only links (official site and registration; http, script and other schemes fail, SR-12), 2027 dates, canonical start times ("7:00 AM"), no "12:00 AM", prices as
"CAD $X" (decision D9), places end with ", BC" (optionally followed by a postal code such as A1A 1A1); the full province name is blocked by the commit hook, not by a test, no "LOCATION "
prefix, no logo initials in organiser names, no page chrome ("Register", "CAD") in distance names,
banned words ("verified", "safe", "approved") absent from names and statuses, no emails, phone
numbers or contact fields.

UX checks (Dec 6): input and select borders in `styles.css` reach 3:1 against white (WCAG 1.4.11),
with the contrast ratio computed in the test from the WCAG formula and checked against known reference
greys (`TestControlContrast`); config holds one "not medical advice / confirm on the organiser's site"
note (`TestDisclaimerText`).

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

Loads the real app in a same-origin frame and drives it through the DOM and hash changes. The
public-data steps run on `journey.public.html`: the same scripts as `index.html` (checked against
`index.html` on every run), minus the local private data file, plus the test clock. `index.html` has
no test hooks; the journey only checks that it loads and lists the races.

Test clock (gate 10): the app deletes a plan the day after its race using the real date, so every page
load in the journey is pinned to 2026-12-15 through `?now=` (`journey.clock.js`), before the earliest
2027 race. A load whose app window doesn't see the pinned day fails the step, so a missing clock can't
let a run fall back to the real date. Steps that rely on a real public race's values (the New Year's
Run 1K at 9:30 AM on Jan 10 2027, Hatley Castle's missing organiser and its site, the three races in
the link checks, the clock being before every race) first record a `test data precondition` check
and stop if the data changed. The journey covers: list of 30, search, open a race, pick a distance, enter a trip, see the leave time;
the .ics file (one event, floating local DTSTART, 15-minute alarm); one persistent aria-live
headline, chips readable without a tooltip, focus kept in the trip field; first-race tips under
the config label; state kept across a reload; a cleared trip is "no trip", never 0 minutes; a
race with no start time takes one typed by the runner (the race is picked from the loaded data, not fixed); "Race not found" for an unknown id and a
malformed hash. Every calendar check reads the file behind the clicked link's own `href`, not the
latest file the app made. A synthetic fixture page (`journey.fixture.html`, the real app code with one
fictional race) checks .ics escaping of commas and semicolons and a midnight-crossing DTSTART.
If a private `data/races.js` is present locally it takes priority and the list count follows it.

UX steps (Dec 6) on the same fixture page, whose race has three distances (10K at 7:00 AM, 5K at
12:30 AM, a 3K with no start time): after a hash change focus is on the page h1 (list, race page,
Clear my data) and on first load it is not moved; a typed start wins over the listed one (leave time
from the typed start, headline no longer "if the ... start holds", start row tagged Your entry, field
labelled optional, clearing it goes back to the listing); typed starts for two distances are kept
apart and both survive a reload; first-race tips show with the toggle on and no trip, also on the
distance with no start time; the race page shows the "not medical advice" note; every input and
select border is at least 3:1 against white, measured from the computed style.

Security steps (gate 10) run on a second synthetic page, `journey.hostile.html`: the real app code fed
fictional races whose fields hold markup, unsafe link schemes, line breaks and odd ids, plus a test clock
(`journey.clock.js`, `?now=YYYY-MM-DD`) for the retention check. They check that hostile text stays inert
text (DOM audit against a tag allowlist, not only a flag), links stay https to known hosts, the .ics file
can't gain lines, damaged saved plans never break the page, and nothing is requested from another origin.
Refusal must be proven: a hostile race id counts as refused only if the page says "Race not found";
otherwise its calendar link must be there and its file is checked. For an unsafe link value, no
`a[href]` may equal or contain it (as written or as the browser resolves it), and the Registration fact
row must hold no link and show "Not found: check the organiser's site" as plain text; page-wide text is
not used, because the source line and disclaimer always say "organiser's site".
Storage allowlist (CEO decision Dec 6 2026: the free-text search is not saved): after the journey the
only keys are `otr:race:<published id>` (gate 11, F11-1: the month filter is no longer saved, and an old `otr:month` is removed on load and by "Delete all"); a plan holds only `distIdx`, `trip`,
`firstRace` and `userStart`, and `userStart` is an object keyed by distance index; an `otr:q` left by
an older version is removed on load. "Clear my data" lists every saved plan (by id for a race no
longer in the data), deleting one keeps the others, deleting all leaves no plans.

Mutation check (gate 10 round 2, scratch copies): with the calendar link removed, both hostile-id
cases fail (the old check passed); with the unsafe registration value rendered as a link, all seven
link cases fail; with the link pointing at a decoy file and the real one made after it, the calendar
checks fail (the old harness passed); with the clock script removed from the public page, the steps
that load it fail; with the browser's real date faked to 2027-02-01 the run stays green, and with the
same fake date and the pin removed, the reload checks fail.

Mutation check (Dec 6, scratch copies, never the repo): each new journey group fails when its fix is
reverted (listing wins over a typed start; per-distance storage reverted; focus move reverted or
moved on first load; `otr:q` not removed or saved again; border colour, tips placement and note
reverted).

## 4b. Gate 11 launch prep (`test_launch_prep.py`, `usage_handler.node.test.js`, journey steps)

Written test-first on Dec 6, 2026: they fail until the launch-prep build lands. Static and build checks: the month
filter is not saved (F11-1); `index.html` loads exactly config, timeline, the public data file, `send.js` and app.js,
and app.js never reads the sample races (F11-2); the purge wording says "deleted the next time you open the site
after race day" (F11-3); `scripts/build_site.py` builds `dist/` from an allowlist on a temp copy with planted files,
removes stale output and fails closed (F11-5); a static `404.html`; `_headers` equals the launch header set and
the parked `server/_routes.json` limits Functions to `/api/*`; only `send.js` calls fetch; `server/functions/` names no IP, user-agent, cf,
cookie, console or CORS header, reads no env var but `DB`, and writes with fixed, capped SQL; the spec lists the 11
events (13 until round 3) and 7 choices and `race-ids.js` equals the public ids.

The Node file runs the real handlers from a temp copy of `server/functions/` (a temp `package.json` marks it as ES modules;
the repo has none) with a fake D1 and a fake request that logs every header read. It covers valid requests, the
fuzz table (keys, types, 257 bytes, markup, query string, content type, Origin, Sec-Fetch-Site, methods), header
reads limited to Origin, Sec-Fetch-Site, Content-Type and Content-Length, no echo, an identical answer when capped,
the kill switch (no DB binding gives 503) and `send.js` in `node:vm`. The fake DB can't run SQL, so the cap arithmetic
is checked statically and on a live preview. CI runs this file only after `tests.yml` runs `node --test
tests/*.node.test.js` (workflow change awaiting Security and Tech panel sign-off).

Journey steps: month not saved and reset on reload, old `otr:month` removed, "Delete all" leaves no `otr:` key, the
purge wording on Clear my data and the race page, a missing public file with the sample file present shows "We
couldn't load the race list" and no sample race (`journey.publicmissing.html`), `hiddenRaceIds` hides a race from the
list, search and route and deletes its plan (`journey.hidden.html`), and the app's only requests are same-origin
POSTs to `/api/event` or `/api/report` with allowlisted bodies.

## 4c. Gate 11 round 2 (tech panel round 1 findings 1, 2, 3, 6; build security review)

Written test-first on Dec 6, 2026; they fail until the round 2 build lands.

- Origin: null guard (F11B-0, amended S2): `send.js` and the Node `FETCH_OPTS` pin `referrerPolicy: "strict-origin"`.
  `TestNoOriginNullFetch` fails if any served fetch pairs a mode other than `cors` with `no-referrer`, explicit or
  inherited from the page's `no-referrer` policy, with a self-test on synthetic snippets. `Referer` and
  `request.referrer` are on the never-read list (static and in the Node fake request).
- Real-browser header check (S12, C5): `python3 tests/browser_header_check.py` starts a stdlib server on 127.0.0.1 that
  serves `prototype/` and answers `POST /api/event` and `/api/report` with 204 only when `Origin` equals the request's
  own origin and `Sec-Fetch-Site` is `same-origin` (the rule in `handle.js`). It keeps pass/fail counts only. Headless
  Chrome (temporary profile, sandbox on, background networking off) loads `tests/header_check.html` (real `config.js`
  and `send.js`), and the script prints one `RESULT: N passed, M failed, K skipped` line. Exit 0 only for at least one
  pass, 0 failed, 0 skipped. No Node needed. The server only (for a manual browser run):
  `python3 tests/browser_header_check.py --serve 8766`, then open http://127.0.0.1:8766/tests/header_check.html.
  `TestHeaderCheckServer` shows the server refuses and counts bad headers. An INFO line records what the browser sent
  for a deliberate `no-referrer` control POST. It is not counted, because browsers differ: Chrome 158 sent the real
  Origin on loopback (Dec 6, 2026), while the standard says `Origin: null`. So a Chrome run alone can't catch F11B-0;
  the static guard and the Node pin do.
- SQL on the committed schema (F11B-3, proposed R59): `TestCountsSchemaAndSql` loads `db/counts.sql` into stdlib
  `sqlite3` and runs the exact INSERT string from `handle.js`, with the bind order read from its `.bind(...)` call and
  checked against the SQL's column list: +1, the report cap 10 and event cap 5000, rows split by day, events with
  race `''` (a NULL is refused), and CHECK violations raise. If the local SQLite rejects `STRICT` (before 3.37), the
  test removes that word only and says so on stderr.
- `report()` outcome (F11B-4): it returns a Promise of `true` only on 204 (Node, and the real-browser check).
- Check order (F11B-11): with no DB binding every bad request gets the same 4xx as with one; a valid one gets 503.
- Wiring (W1 to W12, finding 2): `journey.usage.html` runs the real app with a recording `OTR_USAGE`
  (`journey.usage.stub.js`, per the design) on synthetic races. Each of the 11 events with a call site fires once at
  that call site; re-renders and idle time send nothing; one "Report a wrong fact" control, on the race page only,
  with the 7 config choices and no text box; one report of the published id and the choice; the control is disabled
  after one send; the message follows the outcome (thanks only on true, "Couldn't send" on false, nothing while
  pending); nothing stored; hidden and unknown races show no control. `journey.usageoff.html` (real `send.js`,
  `usage.enabled` false) shows no control and makes no request. `search_postal_used` and `postal_no_match` must not
  be sent: postal-code search is not on this branch. The footer `privacyLine` is Security's section 4 text plus its
  report sentence, keeping the purge phrase (`TestUsageWiringStatic`).
- Build (F11B-6): a symlinked `data/` or `.well-known/` folder stops `build_site.py`.
- The Node test removes its temp folder in `test.after` (F11B-7).

## 4d. Gate 11 round 3 (tech panel round 2 fixes 2, 5, 6, 7, 9; build security review round 2 F11B-12 to F11B-14)

Written test-first on Dec 6, 2026; they fail until the round 3 build lands. Proposed rules R63, R64, R65.

- Privacy and terms pages (F11B-12, R63): `prototype/privacy.html` and `terms.html` exist, have no script, share
  `index.html`'s policy meta, carry no unfilled placeholder (no square-bracket text, TBD, TODO, "U decides" or
  checklist code), a real "Last updated" date, and nothing about postal search, the user's location or Global Privacy
  Control. The privacy page says we count daily totals, names "Report a wrong fact", the one key family `otr:race:`,
  Cloudflare and IP addresses, and lists one action per shipped event (11). `TestPolicyPagesStatic`,
  `TestPrivacyPageContent`, with a guard self-test (`TestPlaceholderGuardSelf`).
- Footer links everywhere (F11B-12, R63): journey `footerLinksEveryView` checks the list, race page, Clear my data,
  Race not found, load error, `404.html`, `privacy.html` and `terms.html` each have "Privacy" and "Terms" footer links;
  `404.html`'s are root-relative because it's served at any path. Static half: `TestFooterLinksStatic`. The hostile-link
  check now allows exactly `privacy.html` and `terms.html` (optionally with `/` or `./`).
- Build (F11B-12, panel 9): both pages REQUIRED, a build missing either fails, dist holds 11 files
  (12 until `_routes.json` was parked in `server/` on Dec 8); a `dist` symlink,
  pointing outside or inside the repo, stops the build and nothing behind it is deleted; the dead dist-parent check is gone.
- Event lists (F11B-13, R64): `spec.js` and `config.js` list exactly the 11 shipped names; the postal names appear in no
  shipped file, and the Functions refuse them (Node).
- Usage off until the binding (panel 7): `config.js` ships `usage.enabled: false`. The Node file runs the real `send.js`
  with the committed config and sees no request and `report()` false; journey `shippedConfigSendsNothing` sees no fetch,
  no `/api/` request and no report control on the shipped script list. The failure message is "Couldn't send. Reload
  the page to try again." Test pages that need sends turn usage on themselves (`journey.usage.config.js`,
  `header_check.enable.js`).
- Report control accessibility (panel 6): journey `usageReportA11y`: the note has `role="status"` and is empty before a
  tap; at the tap focus moves to it and it says "Sending…" until the outcome (no thanks, no failure); the 7 buttons sit
  in a `role="group"` whose `aria-labelledby` points at the visible question; no ancestor repeats the summary text as an
  `aria-label`; after the outcome the message is in the status note and the note keeps focus.
- Node CI step (panel 1 and 2, F11B-14, R65): `test_ci_node_gate.py` reads the step from `tests.yml` (no YAML library):
  `node --version` first (after `set -euo pipefail`), whole-line greps for `# fail 0`, `# skipped 0`, `# todo 0`. A
  canary runs the step's own shell text under bash with a stand-in `node` printing synthetic TAP: it must pass a clean
  full run and fail on the summary of an emptied test file (52 or 38 passes, measured with Node v24 on a scratch copy),
  0 tests, 79 passes (floor at least 80), a missing `# pass` line, or 1 skipped, todo or failed.

Scratch-copy check (Dec 6, never the repo): a reference build of every fix above passes all of it (unittest, Node
88/0/0/0, journey, header check, check_workflows, 12-file build), with the policy pages generated from the final notice
texts and synthetic placeholder values.

## 4e. Fact age round 2 (issue #47; Security and Tech panel review; written test-first)

Written test-first on Dec 7, 2026; all of it passes since the Engineer's round 2 fix (CTO's run: journey 450/0/0 three
times under TZ=America/Vancouver, unittest OK). The line's wording is settled in round 3 (4f).

- One validator for the saved-on date: `PUBLIC_SAVED_ON` is the only reader of `window.OTR_PUBLIC_SAVED_ON`, keeps its
  public-data guard and checks the value with `validIso`; the fact-age line uses `validIso(race.checked_on) ||
  PUBLIC_SAVED_ON`. Static: `TestSavedOnOneValidator` (fails). Journey `staleSavedOnOneValidator`: an impossible saved-on
  date (`2026-02-30`, `2026-13-01`, `2027-02-29`; `?savedon=badday|badmonth|notleap`) gives no fact-age line and no
  "saved from the listing on" source line (fails). Journey `staleSavedOnPrivateData`: with private data in use
  (`?private=1` also sets `window.OTR_RACES`), a race with no valid `checked_on` shows no line on any day (fails); a race
  with its own `checked_on` still does.
- Future dates are not trusted by the build (`FutureDateBuildTest`): a `checked_on` later than `--saved-on` becomes null
  and the race still publishes (same day or earlier kept); a `--saved-on` later than the build machine's local today
  (tomorrow, 2999-12-31) stops the public build with a clear message and writes nothing; today is accepted. The app's
  `age-future` case (a future `checked_on` reads as fresh) is unchanged. `SavedOnBuildArgTest` now uses 2026-01-02 and
  `CheckedOnBuildTest` keeps its leap-day case as 2024-02-29, so both stay valid once future dates are refused.
- ASCII-only dates (`AsciiDateBuildTest`): `_ISO_DATE`, read from the script's own source, matches no Unicode digits
  (fullwidth, Arabic-Indic, Devanagari, mathematical bold) (fails); fullwidth digits in `date_start` (both builds) and in
  `--saved-on` stop the build. `datetime.date.fromisoformat` refuses those values too, so only the direct regex test
  proves the regex is the guard.
- Clock and time zone: the test clock takes `?now=YYYY-MM-DDTHH:MM` (local time of day) as well as `?now=YYYY-MM-DD`
  (noon). Journey `staleTimezone` checks the run's time zone is America/Vancouver, then at 23:30 local on Dec 15 (UTC
  already Dec 16) a race checked Dec 1 is fresh and at 00:30 on Dec 16 it is stale: the local date counts. Journey
  `staleSpringDst`: a day-14/15 boundary in March, checked_on 2027-03-01 fresh on 2027-03-15 and stale on 2027-03-16
  (also at 23:30 and 00:30). It is not a clock-change test in BC time (see below).

Run the journey in BC time. The headless run is deterministic only with `TZ=America/Vancouver`; in any other zone the
time-zone check fails on purpose:

    python3 scripts/serve_local.py 8765 prototype &
    TZ=America/Vancouver chrome --headless=new \
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" --virtual-time-budget=60000 --dump-dom \
      http://127.0.0.1:8765/tests/journey.test.html | grep -o 'RESULT:[^<]*'

For a browser opened by hand, set the Mac's time zone to Vancouver, or start the browser from a shell with
`TZ=America/Vancouver`.

BC has no clock change: it is on UTC-7 all year (CEO confirmed Dec 7, 2026; Chrome's time-zone data agrees, offset 420
minutes in January, March and July). The Nov 1 and March cases are day-14/15 boundary cases; under
TZ=America/Vancouver they cross no offset change. Only a zone that still changes its clocks, such as
America/Los_Angeles (issue #52), exercises an offset change: run once with `TZ=America/Los_Angeles` and only the time-zone
check should fail. The first March case's detail records the Chrome version and the offsets on 2027-03-13 and 2027-03-15
(equal: no change crossed). Older time-zone data still shows BC changing its clocks: the Node bundled with VS Code
(tz 2025c) gives America/Vancouver UTC-8 in January and November. No Node test or helper depends on the local time zone
(checked Dec 7, 2026), so this doesn't affect the Node suite, but don't use that Node to reason about BC time. Mutation
check (scratch copy): a day count from local-midnight milliseconds fails the two March day-15 cases under Los Angeles
time, and an app that takes today's date in UTC fails the three 23:30 cases under Vancouver time.

## 4f. Fact age round 3: wording (issue #47, CEO decision Dec 7, 2026; written test-first)

Written test-first; passing since e1e34a5 (CTO's run: unittest Ran 373, OK; journey 455/0/0 twice under
TZ=America/Vancouver; timeline 49/0/0). The line reads "Last checked on Dec 1, 2026. Details on organiser's website"
(link rules unchanged), or "Last checked on Dec 1, 2026. Details on the organiser's website." with no usable https link.
"Checked" is the maintainer's own re-check against the organiser's site: the race's `checked_on`, else the public saved-on
date. The listing's `source_checked` never counts.

- Journey helpers (`staleWithLink`, `staleNoLink`, `staleLines`) require "Last checked on". `staleLines` also finds a line
  in the retired "Last updated on" wording, so an old line fails the text check instead of passing as "no line"; every
  stale case also checks that "Last updated on" appears nowhere, and every fresh case that neither wording appears.
- Static `TestFactAgeWording`: app.js has "Last checked on " and no "Last updated on".
- Journey `staleSourceCheckedIgnored` (fixture races `src-only`, `src-and-checked`): a recent `source_checked` with no
  `checked_on` falls back to the saved-on date (stale, "Nov 3, 2026", never "Dec 10, 2026"), and gives no line when there
  is no saved-on date; `checked_on` 2026-12-01 wins over an old `source_checked` (fresh on day 14, "Dec 1, 2026" on day 15).

## 4g. Gate 13: Functions parked (`test_no_functions_deployed.py`, CEO decision Dec 8, 2026)

The deployed site runs zero Pages Functions until counting ships, so unused `/api/*` handlers don't use the shared
Workers Free quota. The handlers and `_routes.json` are parked in `server/`, not deleted.

- Nothing Pages detects as Functions: no `functions/` at the repo root or in `prototype/`; no `_worker.js` as a file,
  folder or symlink at the repo root, in `prototype/` or in `dist/`; no `prototype/_routes.json`; no `wrangler.toml`,
  `wrangler.json` or `wrangler.jsonc` anywhere in the repo (one could change the Pages output dir or bindings).
  `TestNoFunctionsAtPagesRoot`.
- Parked, not deleted: the five handler files exist under `server/functions/` (`TestHandlersKeptAtServerPath`); the
  Node test loads them from there and throws if the folder is missing.
- Build on a temp copy: no `_routes.json` or `_worker.js` in `dist/`, file count is the 11 required files plus any
  approved optional file present (`security.txt`), `_headers` byte-identical (`TestBuildShipsNoFunctions`). The exact
  file set stays with `TestDeployAllowlist`.
- Guard self-tests: each scan fails on a planted `_worker.js` (file, folder, empty folder, dangling symlink) and each
  wrangler name at any depth, in a temp folder (`TestGuardsCatchPlants`).
- Re-enabling: move `server/functions/` back to `functions/` in the PR that adds the D1 binding and edit these tests
  in that PR, where review sees it.

## 5. Parser tests and golden set (private workspace)

The parser and its unit tests are kept in the private workspace and are never copied here.

Golden set: 15 saved race pages, spread across the data (complete and sparse listings,
multi-distance races, races with no start time, multi-day events, evening starts), each
hand-labelled from the page text: start and end date, town, organiser, official-site domain, and
per distance the km, start time and price. A scorer runs the parser on those pages and reports
per-field accuracy and every mismatch. A missing start time is allowed (the app says "Not found");
a wrong one is never allowed. The scorer reports recall on labelled values separately from
"correctly absent" (null = null is not counted as correct), gives a 95% noise band, and exits
non-zero below the bar. The bar was approved on Dec 5, 2026: zero wrong values in any field; recall
misses are reported as parser debt, not a failure. The golden pages are pages the rules were built
on, so a perfect score there shows fit, not accuracy: accuracy claims need a held-out set.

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
page under 10 seconds headless (the 60-second virtual-time budget is a ceiling so a failing run still
prints its failures).

## Gate 10 checks (summary)

- Security (hostile fixture page): inert markup in every field, https-only links to known hosts,
  .ics line and escape hardening, hostile ids, damaged and polluting saved plans, no off-site requests,
  storage allowlist, retention with a pinned clock, Clear my data.
- Self-passing checks fixed (tech panel round 1, finding 3): refusal proven by "Race not found",
  unsafe-link checks on the link values and the Registration row, calendar file read from its own link.
- Clock (finding 1): every journey load pinned; data preconditions before real race values.
- Result line: both browser pages print `N passed, M failed, K skipped`.

## Gate 10 round 2 conditions (Dec 6, written test-first; the app fixes come after)

- Hostile ids (`icsHostileIds`): one pinned outcome. The two hostile-id races are in the fixture data, so their pages
  open and the calendar file behind the link has a safe UID and download name; "Race not found" fails.
- Empty or missing data (`emptyDataKeepsPlans`, N3): on `journey.empty.html` (empty list) and `journey.nodata.html`
  (data file missing), no saved plan is deleted on load, with the clock at 2026-12-15 and 2028-01-01.
- Saved-on wording and coupling (F7): a race with no checked date says "saved from the listing on 2026-12-05 (listing
  shows no checked date)", never "checked". The date comes from the data build: `build-data.py ... --public ids.json
  --saved-on YYYY-MM-DD` writes `window.OTR_PUBLIC_SAVED_ON = "YYYY-MM-DD";` after the header comment and before the
  races; the app reads it and holds no date of its own (`SavedOnBuildArgTest`, `TestSavedOnCoupling`,
  `savedOnFromData` on `journey.savedon.html`).
- Surface allowlist (CEO decision Dec 6): build-data.py keeps Road, Trail, Track, Mixed and nulls anything else, in
  both builds, exact match on the raw value (`<b>Road</b>`, ` Road `, `road` are null) (`SurfaceAllowlistTest`).
- Surface on the page and filter (CEO decision Dec 6, written test-first; fails until built): on `journey.surface.html`
  (10 synthetic races: Road, Trail x2, Track, Mixed, and null, missing, `Gravel`, `trail`, markup) the race page shows
  "Surface: Trail" as text and nothing (no "null", "unknown") when the value is off the list; the list has a native select
  with a visible label and exactly Any surface, Road, Trail, Track, Mixed; the count live region changes in place; Trail lists
  only Trail races, no-surface races show only under Any surface; AND with the month filter in both orders; on the public data
  Trail lists the races whose surface is Trail; a planted value off the allowlist acts as Any surface (R43); the choice is not
  stored and not restored, like `otr:q` (journey `surface`). Mutation check (scratch copy): a reference build passes; removing
  the allowlist check, storing the choice, showing a null surface or dropping the month AND each fail.
- Fact age (issue #47, CEO decision Dec 7 2026, option B; written test-first, built in f1997c0; wording changed to
  "Last checked on" in round 3, section 4f). Contract: each race
  may carry `checked_on` (ASCII `YYYY-MM-DD`, a real calendar day). The build keeps a valid value, writes null for
  anything else and never stops on it (`CheckedOnBuildTest`, public and private builds). In the app a missing or
  malformed `checked_on` falls back to `window.OTR_PUBLIC_SAVED_ON` (same validity rule). A race is stale when the
  viewer's local today is more than 14 days after that date (day 14 fresh, day 15 stale). A stale race page shows one
  line beneath the fact rows and above "Plan my morning", with every fact still shown: "Last checked on Dec 1, 2026.
  Details on organiser's website" ("organiser's website" links to the https organiser URL, new tab, rel noopener
  noreferrer), or "Last checked on Dec 1, 2026. Details on the organiser's website." with no link when there is no
  usable https URL. Fresh races, races with no valid date at all and list pages show no line. Journey `fact_age` on
  `journey.stale.html` (synthetic races; saved-on 2026-11-03; `?savedon=none|bad|badday`): 14/15-day boundaries across a
  month, a year, a leap day and Nov 1 (BC has no clock change; see 4e); 20 malformed values (each falls back); six unusable organiser
  URLs; the stale page equals the fresh page once the line is removed (same leave-home time, nothing stored); then the
  committed public data (saved 2026-12-05): no line on the test clock, the line on 2026-12-20. Reference check (scratch
  copies, never the repo): a reference `app.js` and `build-data.py` pass every new case.
- No skips (N4): `tests/test_no_skips.py` runs every other Python test module with tomllib unimportable and fails on
  any skip, so the Python step can't pass by skipping. The gitleaks config check reads the file with tomllib on Python
  3.11+ and with a minimal reader (`_mini_toml`, cross-checked against tomllib on 3.11+) below that.

## Retired in PR2 (race page redesign, Dec 9 2026)

The approved wireframes replace the old app (race list, saved plans, month filter, usage counting, report form).
The old files `config.js`, `timeline.js`, `send.js` and `data/races.public.js` stay in the repo for a later clean-up
PR, but are no longer loaded or shipped. These checks tested only the old `app.js` and were removed, not skipped
(`test_no_skips.py` forbids skips):

- `test_launch_prep.py`: TestUsageWiringStatic (4 app.js checks; usage counting is not in the new design),
  TestHiddenRaceIdsConfig.test_app_reads_it, TestMonthFilterNotSaved.test_app_removes_an_old_month_key,
  TestPurgeWording.test_clear_my_data_lede_says_next_visit, TestReportA11yStatic (the old report form),
  TestFooterLinksStatic.test_app_builds_both_footer_links (replaced by test_app_footer_links_privacy_and_terms:
  the boards have one "Privacy & terms" link).
- `test_prototype_static.py`: TestSavedOnCoupling (3 app.js checks), TestSavedOnOneValidator, and
  TestFactAgeWording.test_line_says_last_checked_on (the boards drop the "saved on" line, canvas note n2).

Retargeted, not removed: the deploy allowlist (12 files since the PR2 fixes), the shipped script list, the sink and network/storage
scans (now also `lib/core.js` and `lib/dom.js`), and control border contrast (PR2 fixes: the search box's own 3:1 border; other controls use the boards' `--border`).
New: `race_page.node.test.js` (16 cases: dates, Pacific time names, header line, previews, pickup wording for the
four board states and the sheet data, the most-details-missing state, home search and the upcoming list).

## PR2 fixes (fidelity to the boards, weather rows)

New: `weather.node.test.js` (sunrise against an independent method, Usually text, source note, Environment Canada client
with saved samples), `test_geocode_races.py` (start-area geocoding, stubbed HTTP), `TestWeatherInputs` (coordinates,
organizer, out-of-town pickup in the data), `TestWeatherFetchModule` (the one other fetch module), `TestSavedWeatherSamples`,
and the journey group `pr2_fidelity_fixes` (stubbed fetch with `?eccc=fail` and `?eccc=slow`). Saved real Environment
Canada answers: `prototype/tests/eccc.bbox.harriers.jan.json`, `eccc.station118.jan.json` (and `eccc.samples.js`, the same data
for the browser pages).
