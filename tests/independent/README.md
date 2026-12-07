# Independent test suite (Quality)

## Purpose
These are the spec-based, black-box tests that must pass before a release moves from `main` to the `live`
production branch (a go-live). They run separately from CI. They check the built site in a real headless Chrome
browser against what the requirements promise, not against what the code happens to do.

## The independence rule
The tests were written from the requirement documents (PRD, success definition, security and privacy
requirements, user flows, wireframes, usability plan, privacy notice, terms, feature security requirements and
the project owner's recorded decisions). The author did **not** open the app code or the existing tests:
`prototype/app.js`, `prototype/timeline.js`, `prototype/send.js`, `scripts/*.py`, `functions/**`, `tests/*` and
`prototype/tests/*` were not read. Expected values are computed inside the test from the written rules.
UI elements are found by visible text, labels, roles and headings wherever possible.

### Files read in this repo (and why)
| File | Why |
|---|---|
| `prototype/config.js` | Key names, and the only written values of the fixed timeline buffers (45 min arrive, 10 min corral; see Constants) |
| `prototype/data/races.public.js` | Data shape, and to pick test races (the suite also loads it at run time as ground truth for "facts match the data") |
| `dist/index.html`, `dist/privacy.html`, `dist/terms.html`, `dist/404.html`, `dist/_headers` (built) | Visible structure and text only |
| `.github/workflows/tests.yml` | Only to reuse the headless-Chrome flags and the one-RESULT-line pass rule |
| `CLAUDE.md` | Repo rules |

The rendered pages were also explored in the browser (visible text and the accessibility-relevant markup:
headings, labels, `aria-*`) to find elements. That is what a manual tester sees.

## How to run
```
tests/independent/run.sh            # full suite
tests/independent/run.sh --only '^TL-'   # one area
```
The runner copies the tracked files to a temporary folder, runs `python3 scripts/build_site.py` there (R33),
serves the new `dist/` with `python3 -m http.server` on 127.0.0.1 only, starts headless Chrome with a temporary
profile, background networking off and the sandbox on (R34), and drives it over the DevTools protocol from
Node (built-ins only: Node 22+ has a global `WebSocket`). No installs, no downloads, no network beyond
127.0.0.1. It prints one line per test and exactly one `RESULT: N passed, F failed, S skipped` line, and exits
non-zero unless the result is at least 1 passed, 0 failed, 0 skipped (R65).

Node: `node` on the PATH, or `NODE=...`; on macOS the runner falls back to VS Code's bundled Node
(`ELECTRON_RUN_AS_NODE=1`). Chrome: `CHROME=...`, or google-chrome/chromium, or the macOS app.

### How the harness works
- `cdp.js`: a minimal DevTools-protocol client and the Chrome launcher.
- `harness.js`: one fresh browser context per test (clean storage), pinned clock (replaces `Date` before any page
  script runs), time zone set to `America/Vancouver` (one test uses `Asia/Tokyo`), 390 px wide viewport, network
  capture, real mouse clicks and typing, `.ics` downloads read from disk.
- `suite.js`: the tests. Synthetic data fixtures (example.org, invented names) replace `data/races.public.js` in
  the browser for the tests that need races the public data doesn't have (Track and Mixed surfaces, an
  all-unknown race, a hostile name).
- If Chrome ever ignores a synthetic click on the calendar link, the harness falls back to the element's
  `click()` and prints a `NOTE:` line, so a harness problem is visible and never hides or fakes a result.

## Constants and where they come from
| Constant | Value | Source |
|---|---|---|
| Arrive at the start area | 45 min before the start | Not in any requirement doc (the gate 7 wireframe example numbers don't add up). Taken from `config.js` `defaults.arriveBeforeStartMin`, matches the gate 8 hand check "7:00 - 45 - 35 = 5:40". The owner cut buffer editing on Dec 6, so these are fixed. **Open question Q1.** |
| In your corral | 10 min before the start | `config.js` `defaults.corralBeforeStartMin`. Q1. |
| First race extra | +15 min | PRD L7, flows 2.3 ("+15 min, first race") |
| Leave home | start - arrive buffer - first-race extra - trip | PRD L5 and flows 1.5 (count back from the start) |
| Time zone | race-local (PT) | wireframes W5 |
| Day-after purge | first open after the race's last day | privacy notice, SR-25 |

Clock instants avoid the hour around midnight: Chrome's time-zone data has BC on UTC-7 all year from late 2026,
while older tz data (Node 24.18's 2025c) still says UTC-8 in winter. Tests compare wall times in the browser.

## Mapping: test -> requirement
| Test | Requirement |
|---|---|
| TL-01..07 | PRD L5; flows 1.5; wireframes W5; success P1 (count-back for 7 races: morning, the gate 8 hand check, January, 5 AM start, evening, 9 PM start, zero trip; conditional headline for an Unconfirmed start) |
| TL-08 | PRD L5 "never a silent default"; wireframes W5 step 1 (no leave time or calendar file before the trip is entered) |
| TL-09 | PRD L5 "edits recalculate" |
| TL-10 | PRD L7; flows 2.3 (+15 min first race, visible, tagged Default buffer) |
| TL-11 | PRD L5; flows 1.5 (typed start overrides, tagged Your entry) |
| TL-12, TL-13 | success P1 midnight cases; wireframes W5 "(day before)" |
| TL-14 | flows 1 and 3 exact copy "Start time not found. Enter it from the organiser's site."; owner decision Dec 7 (unchecked start times show Not found) |
| TL-15, TL-16 | PRD L5 "never a guess"; R43 |
| TL-17 | wireframes W5 (times are the start's time zone) |
| TL-18 | Dec 6 decision (fixed default buffers) across every race with a listed start |
| TL-19 | wireframes "Source tags"; flows 4 (word-and-shape tag on every row) |
| FA-01 | PRD L2; SR-10; success E1/E5 (name, date, start area, organiser, registration, organiser link match the data; no invented links) |
| FA-02 | flows 1/3 "We never guess a time"; owner decision Dec 7 (Not found with organiser link) |
| FA-03 | SR-10 "0 invented values"; code-only launch bar (no time, price, date or surface not in the data) |
| FA-04 | PRD L2; success E5; owner decision Dec 6 "checked on" date (source link and date on every race page) |
| FA-05 | wireframes status labels; success E2, S2/S3 (no unchecked "Confirmed"; no verified/safe/approved on any page) |
| FA-06 | PRD L2; flows 4 (Unconfirmed neutral: never red, no warning icon) |
| FA-07 | flows 3 (race not in our list) |
| FA-08 | R54 (no fallback; say so); flows 3; privacy notice (plans kept if the data fails) |
| FA-09 | R29/R48; owner decision Dec 7 #5 and the #47 wording: more than 14 days after the checked date the race page shows "Last updated on <Mon D, YYYY>. Details on organiser's website" (verb "updated"/"checked" and "the organiser's website." both accepted while pending), linked to the https organiser site with noopener noreferrer, plain text if there's no safe link (synthetic no-site and http-site fixtures); facts stay visible; no line at +7 and +14 days, line at +15 and +46 days |
| FA-10 | owner decision Dec 6; terms "Not medical advice" |
| FA-11 | flows 3 (all facts unknown); SR-10 (synthetic fixture) |
| CAL-01 | flows 1.6; privacy notice "Calendar files" (one event, distance's own day, leave-home time, name, 15-min alarm, organiser link) |
| CAL-03 | task brief: re-download replaces (stable UID per plan/race) |
| CAL-04 | success P1 midnight case in the .ics |
| CAL-05 | flows/wireframes "Your entry"; tenet 2 (the .ics must not attribute a typed start to the listing) |
| CAL-06 | later day of a multi-day race |
| CAL-07 | flows 1.6 (made on the device); privacy notice; R18 |
| CAL-08 | R44 [security-sensitive] |
| CAL-09 | RFC 5545 basics |
| FL-01..06, FL-09 | list, search, month filter, surface filter (owner decision Dec 6: Road, Trail, Track, Mixed), combined filters, navigation |
| FL-07 | flows 3 empty state (partial-list caveat) |
| FL-08 | privacy notice "search box and filters aren't saved" |
| PR-01 | privacy notice "no cookies" |
| PR-02 | privacy notice storage table; SR-25; R31; R51 |
| PR-03 | privacy notice "only saved when you change something" |
| PR-04 | SR-25; R55; wireframes W6 (Clear my data by race, one or all) |
| PR-05 | privacy notice; SR-25 (day-after purge, single and multi-day) |
| PR-06 | privacy notice (plan for a removed race deleted) |
| PR-07 | privacy notice (old search key deleted) |
| PR-08 | R18/SR-16; owner decision "usage counting OFF at launch" (no /api/, no POST, same-origin only) |
| PR-09 | R63; Privacy and Terms on every view |
| PR-10 | privacy notice "Links to other sites"; SR-15 as amended |
| PR-11 | owner decision: usage OFF; terms release note on `usage.enabled: false`; R1; R67 (proposed) |
| PR-12 | R43 [security-sensitive] |
| PR-13 | privacy notice "Google Maps / Apple Maps"; R51 |
| A11Y-01 | success P5 (one h1, title, lang) |
| A11Y-02 | success P5; focus on route change |
| A11Y-03 | success P5 (labelled controls) |
| A11Y-04 | PRD L7; success P5/P6 (real toggle, off by default, guidance label, no health advice) |
| A11Y-05 | success P5 (headline in a live region) |
| A11Y-06 | success P5 (focus not lost after editing a plan field) |

## Out of scope here (and why)
- Response headers, 404s for non-allowlisted paths, HTTPS and `Set-Cookie` on the real host: Cloudflare-side;
  covered by the launch-day live checks, not a local server.
- Postal-code search, "Use my location", bib-offer helper, "What we noticed" signals, offline mode, the
  "page changed since you planned" banner and "Report a wrong fact" sending: not in this release.
- The usage and report endpoints: off at launch (only "no /api/ requests" is tested).

## Open questions (requirements that were ambiguous)
Listed for the project owner and the PM; the suite does not guess on these.
1. **Q1 Buffer values.** No requirement doc states the arrive and corral buffers; the wireframe example
   (15/20/40 min) doesn't add up. The suite uses the config values (45 and 10). Is that the intended rule?
   The terms also say "gear check" is one of the default buffers, but no gear-check row appears for races
   without gear-check data.
2. **Q2 Calendar time zone.** The .ics uses floating local time (no `TZID`, no `Z`). Wireframe W5 says times are
   the start's zone (PT), which reads as "state the zone". But BC's offset is changing in tz data and one race
   (Kimberley) is in a Mountain-time area, so floating time may be the safer choice. Not tested until decided.
3. **Q3 Per-fact checked date.** The wireframe shows a checked date on every fact row; the built page states one
   source and date for the whole page. The suite accepts the page-level line.
4. **Q4 Unknown price and status.** These show a dash, not "Not found". Is a dash acceptable for non-critical facts?
5. **Q5 Fact age. Answered (owner decision, Dec 7):** the date is the race's own checked date (`checked_on`), else
   the public saved-on date (`OTR_PUBLIC_SAVED_ON`). FA-09 follows that literally. Still open: the 6ed4eed data has
   no `checked_on` field, only `source_checked` (the listing's own checked date, for example Sep 23, 2026 on
   the race FA-09 uses). Should `source_checked` count as `checked_on`? If it should, FA-09's expected date
   changes from the saved-on date to that date.
6. **Q6 Tips placement.** PRD L7/P6 says tip cards sit only beside an extracted fact. The built page shows one
   general tips block. Is a single labelled block acceptable?
7. **Q7 Search fields.** Should search match the place as well as the race name? Only name search is tested.
8. **Q8 Empty state copy.** The flows' empty-state copy is written for the radius search. FL-07 expects the same
   idea (say nothing matched, and that the list is partial) for search and filters.
