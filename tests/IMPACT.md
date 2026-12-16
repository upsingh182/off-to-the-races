# Test-impact map

Code file or function → the tests that exercise it. When a change touches the left column, run
the tests on the right plus the smoke set (see `manifest.json`). Group names match `manifest.json`.

| Code | Tests |
|---|---|
| `prototype/app.js` (any change) | `TestSafety` (static), `TestScannerSelf`, `TestNoNetworkOrStorageApis`; journey page: all groups |
| `app.js` `route`, `focusHeading` | journey `route_focus` (h1 focus after a hash change, not on first load), `unknown_id`, `bad_hash`, `hostile_hash`, `happy_path` (open race by hash) |
| `app.js` `renderList` (search, month, surface, count) | journey `happy_path` (listLoads, searchFilters), `surface` (filter, live count, month AND, allowlist R43, not stored) |
| `app.js` `renderRace` (surface line) | journey `surface` (surfaceOnRacePage) |
| `app.js` `renderRace` (source line: checked / saved-on date) | `TestSavedOnCoupling`; journey `happy_path`, `not_found_links`, `unknown_id`, `hostile_markup`, `maps_venue_only`, `link_isolation`, `disclaimer` |
| `app.js` `factRow`, `officialLink`, `safeUrl` | journey `not_found_links`, `hostile_links`, `link_isolation`, `ics_injection` (DESCRIPTION) |
| `app.js` `renderPlan` (distance, trip, first race, start-time entry and override) | journey `happy_path`, `accessibility`, `first_race`, `first_race_no_trip`, `state`, `no_start_time`, `start_override`, `ics_fixture` |
| `app.js` `readPlan` (field checks, per-distance `userStart`) | journey `start_override`, `storage_allowlist`, `storage_robustness` |
| `app.js` `chip`, `tag` | journey `accessibility` (chip text), `happy_path` (Your entry tag), `state` (Default buffer tag), `start_override` (start row tag only when the typed start is used) |
| `app.js` `tipsBlock`, `TIPS` | journey `first_race`, `first_race_no_trip` |
| `app.js` `store` (localStorage) | journey `state`, `storage_robustness`, `retention`, `storage_allowlist` |
| `app.js` `purgeOldPlans` (retention, old `otr:q` removal) | journey `retention`, `retention_empty_data`, `storage_allowlist` (`oldSearchKeyRemoved`) |
| `app.js` `renderMyData` (Clear my data) | journey `retention`, `route_focus` |
| `app.js` `calendarButton`, `icsTime`, `raceDayIso` | journey `happy_path` (calendarFile), `ics_fixture`, `ics_injection` |
| `prototype/timeline.js` `parseTime` | `timeline.node.test.js` parse_time; browser timeline page; journey `no_start_time` |
| `timeline.js` `formatTime` | `timeline.node.test.js` format_time, midnight_crossing; journey `ics_fixture` (11:15 PM) |
| `timeline.js` `arrivalLeadFromText` | `timeline.node.test.js` arrival_lead |
| `timeline.js` `buildTimeline` | `timeline.node.test.js` build_timeline, midnight_crossing; journey leave-time checks |
| `prototype/config.js` | `TestConfig` (defaults 45/10/15/15/30, tipLabel); `TestDisclaimerText`; `TestSafety` banned words; `TestNoNetworkOrStorageApis`; `TestPublicFileInert` (distance status list); journey `first_race`, `disclaimer` |
| `prototype/index.html` | `TestSafety` (CSP, no off-site resources, no inline script), `TestCspStrict`, `TestPrivateDataNotTracked`; journey `happy_path` (`indexSmoke`: loads, lists the races, no test clock, same scripts as `journey.public.html`) |
| `prototype/styles.css` | `TestControlContrast` (input/select border 3:1 on white); journey `control_contrast` (computed style) |
| `prototype/build-data.py` `--public`, `norm_price`, `norm_place`, `norm_address` (and the private build) | `test_build_data.py` (all, including `HostileBuildTest`, `SavedOnBuildArgTest`, `SurfaceAllowlistTest`); `TestSavedOnCoupling`; then `TestPublicData` and `TestPublicFileInert` on the rebuilt file |
| `prototype/data/races.public.js` | `TestPublicData` (all), `TestPublicFileInert`, `TestSavedOnCoupling`; journey `not_found_links` (`savedOnFromData`); journey `happy_path`, `not_found_links`, `no_start_time`, `link_isolation`, `state`, `accessibility`, `storage_allowlist` use public races on `journey.public.html`; each checks a `test data precondition` first, so a rebuilt file that changes those races fails with a clear message |
| Private race-page parser | golden set scorer (private workspace); parser unit tests (private workspace) |
| `prototype/tests/*` (test pages) | `TestSafety` `test_no_offsite_resources`, `test_no_inline_script` (every served page), `TestCspStrict` |
| `prototype/tests/journey.hostile.*` (hostile fixture) | journey `hostile_hash`, `hostile_markup`, `hostile_links`, `maps_venue_only`, `ics_injection`, `storage_robustness`, `retention` |
| `prototype/tests/journey.clock.js`, `journey.public.html`, `journey.fixture.html` (test clock and test pages) | journey page: all groups (every load is pinned; a load without the clock fails its step) |
| `prototype/tests/journey.cases.js` `load`, `reload`, `pin`, `clickCalendarAndRead` (harness) | journey page: all groups; re-run the clock and calendar mutation checks in a scratch copy |
| `prototype/tests/timeline.run.js` | browser timeline page (result line with `, 0 skipped`) |
| `.gitignore` | `TestPrivateDataNotTracked` |
| `tests/test_prototype_static.py` `js_scan`, `sink_hits`, `net_storage_hits` | `TestScannerSelf`, `TestNoNetworkOrStorageApis.test_check_catches_planted_calls` |
| `tests/test_prototype_static.py` `has_logo_initials`, `BC_END`, `is_canonical_start_time` | `TestOrganiserRule`, `TestProvinceRule`, `TestStartTimeSpec` |
| `prototype/tests/timeline.cases.js` (shared table) | `timeline.node.test.js` and the browser timeline page |
| `.github/workflows/*` | `TestCheckWorkflows.test_real_workflows_pass`, `TestCanaries`; plus Security review and tech panel sign-off |
| `scripts/scan_pii.py` `scan_line`, `scan_tree`, `main` | `TestScanPII`, `TestCanaries` (`test_scanners.py`) |
| `scripts/check_deps.py` `scan_tree`, `js_positions`, `local_modules`, `load_allowlist`, `is_stdlib`; `deps-allowlist.json` | `TestCheckDeps`, `TestCanaries` |
| `scripts/check_workflows.py` `check_text`, `scan_tree`, `SECRETS_ALLOWED` | `TestCheckWorkflows`, `TestCanaries` |
| `scripts/_files.py` (walker: tracked files, decoding, empty root, symlinks, names, git failure, `--non-git`) | `TestFileCoverage`, `TestCanaries` (real-repo runs), `TestScanPII.test_scan_tree_finds_planted_values` |
| `.github/workflows/scans.yml` (blocklist job design, schedule) | `TestBlocklistJobDesign` |
| `.github/workflows/tests.yml` (browser step) | `TestTestsWorkflowText` |
| `.gitleaks.toml` | `TestGitleaksConfig` (must run without tomllib: `test_no_skips.py`) |
| Any `tests/*.py` change | `test_no_skips.py` (no test may skip, with or without tomllib) |
| `prototype/tests/journey.empty.*`, `journey.nodata.html`, `journey.savedon.*` | journey `retention_empty_data`, `not_found_links` |
| Any new file in the repo | `TestCanaries` (the real-repo scans cover every tracked text file) |
| Gate 11: `app.js` `renderList`, `purgeOldPlans`, `renderMyData` (month not saved, old `otr:month` removed, Delete all) | `TestMonthFilterNotSaved`; journey `month_not_saved`, `storage_allowlist`, `surface` |
| Gate 11: `app.js` data choice and load error; `index.html` script list | `TestShippedPageLoadsPublicDataOnly`; journey `public_data_missing`, `happy_path` (`indexSmoke`), `retention_empty_data` |
| Gate 11: Clear my data lede, `config.js` `privacyLine` | `TestPurgeWording`; journey `purge_wording` |
| Gate 11: `config.js` `hiddenRaceIds`, its use in `app.js` | `TestHiddenRaceIdsConfig`; `usage_handler.node.test.js` (config check); journey `hidden_race` |
| `scripts/build_site.py`, `prototype/404.html` | `TestDeployAllowlist`, `TestNotFoundPage`, `TestCspStrict` |
| `prototype/_headers`, `server/_routes.json` (parked) | `TestHeadersFile`, `TestRoutesFile`, `TestConnectSrcMatchesSendModule` |
| `prototype/send.js`, `config.js` `usage` block | `TestOneFetchModule`, `TestConnectSrcMatchesSendModule`; `usage_handler.node.test.js` `client_send`; journey `api_requests_only` |
| `server/functions/api/report.js`, `server/functions/api/event.js` | `usage_handler.node.test.js` (all handler groups); `TestFunctionsStatic`; `TestOneFetchModule.test_functions_make_no_outbound_fetch` |
| `server/functions/_lib/spec.js`, `server/functions/_lib/race-ids.js`, `scripts/sync_race_ids.py` | `TestUsageSpec`; `usage_handler.node.test.js` (spec, config mirror, every published id accepted) |
| Gate 11 round 2: `prototype/send.js` (fetch options, `report()` outcome) | `TestOneFetchModule`, `TestNoOriginNullFetch`; `usage_handler.node.test.js` `client_send`, `client_report_outcome`; `tests/browser_header_check.py` (real Chrome); journey `api_requests_only` |
| Gate 11 round 2: `server/functions/_lib/handle.js` (check order, SQL, binds) | `usage_handler.node.test.js` (all handler groups, `handler_no_db_order`, `handler_bind_columns`); `TestCountsSchemaAndSql`; `TestFunctionsStatic` |
| `db/counts.sql` | `TestCountsSchemaAndSql` |
| Gate 11 round 2: `app.js` usage calls and the report control; `config.js` `privacyLine`, `usage` | `TestUsageWiringStatic`, `TestPurgeWording`; journey `usage_events`, `usage_report`, `usage_off`, `purge_wording`, `api_requests_only` |
| `scripts/build_site.py` (realpath check) | `TestBuildRefusesPathsOutsidePrototype`, `TestDeployAllowlist` |
| `tests/browser_header_check.py`, `prototype/tests/header_check.*` (harness) | `TestHeaderCheckServer`; run `python3 tests/browser_header_check.py` |
| `prototype/tests/journey.usage*` (stub page, fixtures) | journey `usage_events`, `usage_report`, `usage_off` |
| Gate 11 round 3: `prototype/privacy.html`, `prototype/terms.html` | `TestPolicyPagesStatic`, `TestPrivacyPageContent`, `TestFooterLinksStatic`, `TestCspStrict`; journey `footer_links` |
| Gate 11 round 3: footers in `app.js` (every view) and `404.html` | `TestFooterLinksStatic`; journey `footer_links`, hostile link checks (`hrefProblem` allows only the two page links) |
| Gate 11 round 3: `scripts/build_site.py` REQUIRED list, dist symlink | `TestBuildRequiresPolicyPages`, `TestBuildRefusesDistSymlink`, `TestDeployAllowlist.test_eleven_files` |
| Gate 11 round 3: `server/functions/_lib/spec.js` and `config.js` event lists (R64) | `TestUsageListsMatchShippedClient`, `TestUsageSpec`; `usage_handler.node.test.js` (11 events, postal names refused) |
| Issue #48: `privacy.html`, `terms.html` (Corrections section), `config.js` `privacyLine` and `usage.enabled` (the notice must match the switch) | `TestNoticeMatchesShippedFeatures`, `TestNoticeSwitchGuard`, `TestUsageWiringStatic`, `TestPrivacyPageContent`; journey `shipped_usage_off` |
| Issue #48 round 2 (Security C3): the correction-form links and the text around them in `privacy.html` and `terms.html` | `TestCorrectionFormDisclosure`, `TestNoticeMatchesShippedFeatures` (terms Corrections link) |
| Gate 11 round 3: `config.js` `usage.enabled`, `reportFailed` | `TestUsageShipsSwitchedOff`; `usage_handler.node.test.js` (committed config sends nothing); journey `shipped_usage_off`, `api_requests_only` |
| Gate 11 round 3: `app.js` `reportBlock` (status note, group, focus) | `TestReportA11yStatic`; journey `usage_report_a11y`, `usage_report` |
| `.github/workflows/tests.yml` (Node step) | `test_ci_node_gate.py` (`TestNodeStepStatic`, `TestNodeStepCanary`) |
| `prototype/tests/header_check.enable.js`, `journey.usage.config.js` (turn usage on for test pages only) | `TestHeaderCheckServer`; journey `usage_*` |
| Issue #47: `app.js` `renderRace` (fact-age line), `safeUrl`, `PUBLIC_SAVED_ON`, `todayIso` | journey `fact_age` (all nine steps), `fact_age_r3`, `TestFactAgeWording`, plus `not_found_links` (`savedOnFromData`), `link_isolation`, `hostile_links` |
| Issue #47: `build-data.py` `clean_race` (`checked_on`) | `CheckedOnBuildTest`, `test_build_data.py` (all); then `TestPublicData` (`test_race_keys_allowlist`, `test_checked_on_null_or_real_date`) on the rebuilt file |
| `prototype/tests/journey.stale.*` (fact-age fixture) | journey `fact_age` |
| Issue #47 round 2: `app.js` `PUBLIC_SAVED_ON`, `validIso`, the fact-age line, `todayIso` | `TestSavedOnOneValidator`; journey `fact_age_r2` (all four steps), `fact_age` |
| Issue #47 round 2: `build-data.py` `_ISO_DATE`, `check_races`, `saved_on_arg`, `checked_on` and the public build | `FutureDateBuildTest`, `AsciiDateBuildTest`, `SavedOnBuildArgTest`, `CheckedOnBuildTest` |
| `prototype/tests/journey.clock.js` (time of day) | every journey group (each load is pinned), `fact_age_r2` |
| Gate 13 (Functions parked, Dec 8): `scripts/build_site.py`, `server/**`, a root `functions/`, `prototype/_routes.json` or `_worker.js`, any `wrangler.*` | `test_no_functions_deployed.py` (`TestNoFunctionsAtPagesRoot`, `TestHandlersKeptAtServerPath`, `TestBuildShipsNoFunctions`, `TestGuardsCatchPlants`); `TestDeployAllowlist`, `TestRoutesFile`; `usage_handler.node.test.js` (loads `server/functions/`) |
| PR1: `scripts/build_races.py` (`prototype/data/sheet.2026-12-08.js` to `prototype/data/races.2027.js`), bib pickup types | `test_build_races.py` (all); rebuild the public file and re-run `TestPublicFile` after any sheet change |
| PR2: `prototype/lib/core.js` (race and home text), `prototype/lib/dom.js`, `prototype/app.js` views, `styles.css` | `race_page.node.test.js`; `TestSafety`, `TestNoNetworkOrStorageApis`, `TestControlContrast`, `TestDeployAllowlist`, `TestShippedPageLoadsPublicDataOnly`; screenshots at 390, 820 and 1280 px |
| Overpass café code removed (LEG-2 F1): nothing under `prototype/` or `dist/` may name Overpass | `tests/test_no_overpass.py` (all); journey `cafes_*`, `cafe_*` (own stop only) |
| `prototype/lib/weather.js` (`readForecast`, `forecastFor`, `tips`, `pacificStamp`) | `tests/forecast.node.test.js` (all); journey `forecast_*` |
| `prototype/lib/trip.js` (transit in `buildBody`, `readAnswer`) | `tests/trip_client.node.test.js` (transit cases); journey `transit_*`, `print_hides_transit_google_text`, `print_hides_*` |
| `prototype/lib/plan.js` (`stopAt`, `closedAtStop`, `transitText`, `openLine`, `weatherBlock`) | `tests/plan.node.test.js`; journey `cafe_closed_at_stop_time`, `transit_far_board_text`, `forecast_*` |
| `prototype/views/plan.js` (cafés, forecast and transit parts) | journey `cafes_*`, `cafe_*` (own stop), `forecast_*`, `transit_*`, `plan_*`, `print_hides_*` |
| Fidelity review r1 fixes (31 items; board DPlan single page, per-screen routes, States lines): `prototype/views/plan.js` (`deskView`, `panelState`, `formEl`, `finalize`, `timelineEl`, `manualBlock`, `noStartBox`), `prototype/app.js` (`PLAN_BG`, `background`, `render` options `bg` and `skip`), `prototype/lib/trip.js` (`REASONS` "ferry", "notfound"), `.bgr.plan-*`, `.osm`, `.err.hc`, `.plan .snap` (desktop), `--card-solid` in `prototype/styles.css` | `tests/test_plan_styles.py` `TestFidelityR2`; journey `r2_*` (routes per screen, desktop empty, updating, ready, changed, paused and error panels, Other: minutes, OSM credit, human check, lookup failed, ferry, address not found, start time not announced, timeline ids), `plan_needs_time`, `plan_maps_new_tab_safe`, `transit_bad_answer_is_lookup_failed`; `tests/trip_client.node.test.js` (reason codes); then the rows below |
| `prototype/views/plan.js` markup (classes `pgrid`, `pform`, `trip`, `snap`, `pcol`, `pbody`, `wxm`, `trow`) and the plan rules in `prototype/styles.css` (boards Plan, PlanResult, PlanTransit, States, DPlan) | `tests/test_plan_styles.py` (all); journey `plan_css_*` (390 and 1280 px, light and dark), `plan_*`, `cafes_*`, `forecast_*`, `transit_*`, `print_hides_*`; `TestSafety`, `TestNoDangerousSinks` |
| `prototype/tests/eccc.citypage.*`, `journey.plan.*`, `journey.weather.stub.js` (saved samples, fixture races, test stub) | `tests/forecast.node.test.js`; journey `cafes_*`, `forecast_*`, `transit_*` |
| PR3: `functions/_lib/trip.js`, `functions/api/trip-time.js` (trip time, caps, Turnstile, Routes call) | `trip_time.node.test.js` (all); `test_trip_time_static.py` (all); `test_no_functions_deployed.py` (root `functions/` holds exactly the PR3 allowlist) |
| PR3: `scripts/sync_race_places.py`, `functions/_lib/race-places.js` (only possible destinations) | `test_trip_time_static.py` (`--check` in sync); `trip_time.node.test.js` (unknown race or distance is 400); re-run `sync_race_places.py` after any race data change |
| PR3: `db/trip-counts.sql`, `workers/cleanup/index.js` (caps table, daily deletion of visitor codes) | `trip_time.node.test.js` (schema loaded into node:sqlite; cleanup keeps today); `test_trip_time_static.py` (no identifying columns) |
| PR3: `prototype/_headers` and `prototype/index.html` CSP (Turnstile origin only, script-src and frame-src) | `test_launch_prep.py` (`CSP_HEADER`, `index_policy_without_turnstile`), `test_prototype_static.py` (`TestCspStrict`) |
| PR3: transit mode in `functions/_lib/trip.js` (`transitRows`, `plain`, `TRANSIT_MASK`) | `trip_time.node.test.js` (the `transit:` tests; the bad-mode table) |
| PR3: `ferry` and `notfound` hand-offs in `functions/_lib/trip.js` (`DRIVE_MASK`, `hasFerry`, `isNotFound`) | `trip_time.node.test.js` (the `ferry:` and `notfound:` tests); `test_trip_time_static.py` (R90 rule allows only `navigationInstruction.maneuver`) |
| Integration (Dec 14): the client/server contract between `prototype/lib/trip.js`, `prototype/views/plan.js` and `functions/_lib/trip.js` (body fields, Origin and Sec-Fetch-Site, Turnstile action `trip-time`, hand-off codes, Europe and C11 gates) | `tests/trip_contract.node.test.js` (all); `tests/browser_header_check.py` |
| C2 option B (Dec 14; Legal LEG-2026-12-14-9): the Google panel in `prototype/views/plan.js` (`panelRows`, `snapBody`), tokens `--gtint` and `--gline` and the `.gpanel` rules in `prototype/styles.css` | `prototype/tests/journey.c2.test.html` (all); `tests/test_plan_styles.py` `TestC2TintPanel`; journey `gmp_attr_*`, `gap1_snapshot_logo_*`; `tests/test_gmaps_logo.py` |
| `scripts/build_site.py` REQUIRED list, or any `<script src>` or stylesheet link in a shipped page (Legal T1, Dec 14) | `tests/test_build_references.py` (all); `TestBuildShipsNoFunctions`, `test_twelve_files`, `REQUIRED_COUNT` |
| `prototype/lib/solar.js` | `tests/weather.node.test.js` (sunrise cases); journey `weather_sunrise_row` |
| `prototype/lib/weather.js` (`load`, `summarise`, wording buckets, `stationName`, `sunriseText`) | `tests/weather.node.test.js` (all); `TestWeatherFetchModule`, `TestNoNetworkOrStorageApis`, `TestNoDangerousSinks` (static); journey `weather_*` (Usually, source note, preview, failure hides the row, nothing stored) |
| `prototype/tests/eccc.*.json`, `eccc.samples.js`, `journey.weather.stub.js` (saved Environment Canada answers and the test stub) | `tests/weather.node.test.js` (load); journey `weather_*` |
| `prototype/lib/core.js` `pickupNote`, `bibWhere` (out-of-town), `organizerLink`, `NO_RACE` | `tests/race_page.node.test.js`; journey `one_bib_pickup_row`, `rvm_out_of_town_note`, `tc10k_pickup_from_data`, `organizer_*`, `search_none` |
| `scripts/geocode_races.py`, `scripts/race_coords.json` | `tests/test_geocode_races.py` (all); `TestWeatherInputs` (coordinates inside BC) |
| `scripts/race_organizers.json`, `scripts/build_races.py` (coordinates, organizer, out-of-town pickup) | `tests/test_build_races.py` (`TestWeatherInputs`, `TestPickupRules`, `TestPublicFile`) |
| `prototype/styles.css` (boards' values) and `prototype/app.js` (phone and desktop pages) | journey `phone_header_one_row`, `desktop_*`, `unknown_race_style`, `search_none_style`, `planner_flag_off_no_plan_button`; `TestControlContrast`; the fidelity check against the boards (private workspace) |
| `prototype/_headers`, `index.html`, `404.html`, `privacy.html`, `terms.html` (CSP `connect-src`) | `TestHeadersFile`, `TestCspStrict`, `TestWeatherFetchModule`, `TestPolicyPagesStatic`, `TestNotFoundPage` |
| `prototype/privacy.html` (Weather section) | `TestPolicyPagesStatic`; read by a person at review |
| `scripts/build_site.py` (15 files) | `TestDeployAllowlist.test_twelve_files`, `TestBuildShipsNoFunctions` |
| `scripts/race_coords.json`, `scripts/race_coords.NOTICE.md` (OSM ODbL credit), `deps-allowlist.json` (ECCC and Turnstile R8 entries) | `TestDataCredits` (`test_data_credits.py`), `TestCheckDeps` |
| Café box (Legal Dec 15, 2026): `functions/_lib/cafes-request.js`, `cafes-answer.js`, `cafes.js`, `functions/api/cafes.js`, `db/cafe-counts.sql`, `workers/cleanup/index.js` (café purge) | `tests/cafes.node.test.js` (all); `TestFunctionsAllowlist`, `TestLogsAndIdentity` (`tests/test_trip_time_static.py`); `tests/test_no_functions_deployed.py` |
| `prototype/lib/cafes.js`, the café block of `prototype/views/plan.js` (`cafeBox`, `showCafes`), `.cafebox` rules in `prototype/styles.css` | `tests/cafes_client.node.test.js`; browser page `journey.cafes.test.html` (all); `tests/test_listings_controls.py`; `TestDeployAllowlist`, `test_cafe_client_is_the_third_fetch...` (`tests/test_launch_prep.py`) |
| Picked café and Maps link (Legal Dec 15 round 2): the `stopPlaceId` parts of `functions/_lib/trip.js` and `prototype/lib/trip.js`; `mapsTrip*` in `prototype/share.js`, `mapsTripLink` in `prototype/share-model.js`, the `placeId` parts of `prototype/share-ui.js` and `prototype/ics.js`; the pick parts of `prototype/views/plan.js`, `prototype/lib/plan.js` (anonymous stop) | `tests/trip_time.node.test.js` (`S2`), `tests/trip_client.node.test.js`, `tests/trip_contract.node.test.js`, `tests/share.node.test.js` (`L1`-`L8`), `tests/share-model.node.test.js`, `tests/ics.node.test.js` (`L8`), `tests/plan.node.test.js` (`S3`), `tests/cafes_client.node.test.js` (`S3/S4`); journey `journey.cafes.test.html` (`s*`, `l*`) |
| `scripts/sync_race_places.py` (`coords`), `functions/_lib/race-coords.js` | `tests/test_trip_time_static.py` (`test_race_coords_only_place_precision_and_matches_data`, `test_sync_check_fails_on_drifted_race_coords`) |
