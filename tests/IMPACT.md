# Test-impact map

Code file or function → the tests that exercise it. When a change touches the left column, run
the tests on the right plus the smoke set (see `manifest.json`). Group names match `manifest.json`.

| Code | Tests |
|---|---|
| `prototype/app.js` (any change) | `TestSafety` (static), `TestScannerSelf`; journey page: all groups |
| `app.js` `route` | journey `unknown_id`, `bad_hash`, `happy_path` (open race by hash) |
| `app.js` `renderList` (search, month, count) | journey `happy_path` (listLoads, searchFilters) |
| `app.js` `renderRace` | journey `happy_path`, `not_found_links`, `unknown_id` |
| `app.js` `factRow`, `officialLink`, `safeUrl` | journey `not_found_links` |
| `app.js` `renderPlan` (distance, trip, first race, start-time entry) | journey `happy_path`, `accessibility`, `first_race`, `state`, `no_start_time`, `ics_fixture` |
| `app.js` `chip`, `tag` | journey `accessibility` (chip text), `happy_path` (Your entry tag), `state` (Default buffer tag) |
| `app.js` `tipsBlock`, `TIPS` | journey `first_race` |
| `app.js` `store` (localStorage) | journey `state` |
| `app.js` `calendarButton`, `icsTime`, `raceDayIso` | journey `happy_path` (calendarFile), `ics_fixture` |
| `prototype/timeline.js` `parseTime` | `timeline.node.test.js` parse_time; browser timeline page; journey `no_start_time` |
| `timeline.js` `formatTime` | `timeline.node.test.js` format_time, midnight_crossing; journey `ics_fixture` (11:15 PM) |
| `timeline.js` `arrivalLeadFromText` | `timeline.node.test.js` arrival_lead |
| `timeline.js` `buildTimeline` | `timeline.node.test.js` build_timeline, midnight_crossing; journey leave-time checks |
| `prototype/config.js` | `TestConfig` (defaults 45/10/15/15/30, tipLabel); `TestSafety` banned words; journey `first_race` |
| `prototype/index.html` | `TestSafety` (CSP, no off-site resources, no inline script); journey page loads it |
| `prototype/styles.css` | none (visual only); journey page still loads it |
| `prototype/build-data.py` `--public`, `norm_price`, `norm_place`, `norm_address` | `test_build_data.py` (all); then `TestPublicData` on the rebuilt file |
| `prototype/data/races.public.js` | `TestPublicData` (all); journey `happy_path`, `not_found_links`, `no_start_time` use three public races |
| Private race-page parser | golden set scorer (private workspace); parser unit tests (private workspace) |
| `prototype/tests/*` (test pages) | `TestSafety` `test_no_offsite_resources`, `test_no_inline_script` |
| `tests/test_prototype_static.py` `js_scan`, `sink_hits` | `TestScannerSelf` |
| `tests/test_prototype_static.py` `has_logo_initials`, `BC_END`, `is_canonical_start_time` | `TestOrganiserRule`, `TestProvinceRule`, `TestStartTimeSpec` |
| `prototype/tests/timeline.cases.js` (shared table) | `timeline.node.test.js` and the browser timeline page |
| `.github/workflows/*` | `TestCheckWorkflows.test_real_workflows_pass`, `TestCanaries`; plus Security review and tech panel sign-off |
| `scripts/scan_pii.py` `scan_line`, `scan_tree`, `main` | `TestScanPII`, `TestCanaries` (`test_scanners.py`) |
| `scripts/check_deps.py` `scan_tree`, `js_positions`, `local_modules`, `load_allowlist`, `is_stdlib`; `deps-allowlist.json` | `TestCheckDeps`, `TestCanaries` |
| `scripts/check_workflows.py` `check_text`, `scan_tree`, `SECRETS_ALLOWED` | `TestCheckWorkflows`, `TestCanaries` |
| `scripts/_files.py` (walker: tracked files, decoding, empty root, symlinks, names, git failure, `--non-git`) | `TestFileCoverage`, `TestCanaries` (real-repo runs), `TestScanPII.test_scan_tree_finds_planted_values` |
| `.github/workflows/scans.yml` (blocklist job design, schedule) | `TestBlocklistJobDesign` |
| `.github/workflows/tests.yml` (browser step) | `TestTestsWorkflowText` |
| `.gitleaks.toml` | `TestGitleaksConfig` |
| Any new file in the repo | `TestCanaries` (the real-repo scans cover every tracked text file) |
