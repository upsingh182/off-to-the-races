# Trip time: deploy steps (owner clicks, Production only)

Nothing here needs a secret in a file or in chat. Do the steps in this order; the Function fails closed (the
Maps hand-off) until all of them are done.

1. **Turnstile widget**: hostname is the production hostname only; the widget `action` the planner uses is
   `trip-time`. Preview URLs use Cloudflare's dummy keys and will not verify against production hostnames.
2. **D1 table**: in the D1 console of `otr-counts`, paste the single CREATE TABLE statement from
   `db/trip-counts.sql` (the console may reject the word STRICT: remove it and the comma after it).
3. **Bindings** (Pages > Settings > Bindings, Production): D1 database, variable name `DB`, database `otr-counts`.
   Without this binding every visitor gets the `unavailable` hand-off.
4. **Secrets** (Pages > Variables and Secrets, Production only, never Preview): `TURNSTILE_SECRET`,
   `IP_HASH_PEPPER` (both already set), `GOOGLE_ROUTES_KEY`.
   **Build command and privacy contact (issue #68):** in Pages > Settings > Builds, the build command must be
   `python3 scripts/build_site.py --release`. Set the variable `OTR_PRIVACY_EMAIL` (the project's privacy contact address) in
   Production only; you type it in the dashboard, never in the repo or in chat. A release build stops with an error if the
   variable is missing or is not an address, so a missing value shows up as a failed build, never as a live placeholder.
5. **Variable**: `TRIPS_ENABLED` = `true` (exactly that word) in Production. Any other value pauses trip times.
   This is the kill switch: change it to anything else to stop all trip times at once.
   **Deploy gate (Legal LEG-2026-12-11-6, Problem 6): do not set it to `true` until step 6 is done and checked.** The privacy page says
   the daily codes are "deleted each day"; that is true only while the cleanup Worker runs.
6. **Cleanup Worker (a gate, not a reminder)**: deploy `workers/cleanup` as described in its README (D1 binding `DB`, crons
   `5 7 * * *` and `5 8 * * *`). Pages cannot run crons. Check in the dashboard that `otr-cleanup` shows both cron triggers and
   the `DB` binding before step 5. The repo test `tests/test_trip_time_static.py` (class `TestDeployGate`) fails if the trip Function is in the
   repo without the Worker files, both crons and this step in this order.
7. **Google Cloud checks (Legal LEG-2026-12-11-7, gap 3). Do all six and tick each before the first real trip:**
   - (a) The key is restricted to **Routes API** only (Credentials > the key > API restrictions).
   - (b) **Places API, and every Maps API other than Routes, is not enabled** (APIs & Services > Enabled APIs). The default Google Cloud APIs stay on (owner's decision, Dec 14); the key is restricted to Routes only.
   - (c) The **billing account country is Canada**. If it were in the EEA, Google's EEA terms would apply instead.
   - (d) **Essential Contacts** (IAM & Admin > Essential Contacts): Legal, Billing, Security and Technical go to an inbox you watch.
     Google gives you only 24 hours to correct a policy notice (ToS 5.1).
   - (e) **Alert B** is set up as in step 11 (email; the owner chose email only, Dec 14).
   - (f) The **$1 budget** still exists.
   There is no Routes quota step: the quota field is greyed out and Legal ruled a quota is not a term requirement. The caps in the Function do that job.
8. **Logs**: keep Workers Logs and Logpush off for this project.
9. **One test trip**: between two public places; confirm exactly 1 request in the Routes API metrics.
10. **Next day**: in the D1 console, confirm yesterday's `visitor` rows are gone:
    `SELECT day, count(*) FROM trip_counts WHERE scope = 'visitor' GROUP BY day;`
11. **Circuit breaker (Legal rule R4)**: if Google Routes ever answers 403, 429 or `RESOURCE_EXHAUSTED`, the Function writes a
    `halt` row for that Pacific day, answers every visitor with the `paused` hand-off until Pacific midnight, and logs one line
    starting `ALERT breaker open` (status code only, no user data). A 403 can mean the account is suspended: check the Google
    Cloud console and the account email before anything else. To see whether it fired:
    `SELECT day, n FROM trip_counts WHERE scope = 'halt' ORDER BY day DESC;`. To switch trip times back on early, after the
    check: `DELETE FROM trip_counts WHERE scope = 'halt' AND day = '<that day>';`. The log line is visible in the Pages
    Functions real-time log (Cloudflare dashboard) only while someone is watching; Workers Logs stay off (step 8), so the
    `halt` row is the record. If the owner wants an alert that does not depend on watching, that needs Workers Logs or a
    notification. The owner chose both alerts (Legal LEG-2026-12-10-5): **Alert A plus Alert B**.
    - **Alert B (Google Cloud Monitoring; set up in the console, no code, no Routes calls added):** metric Consumed API, Request count;
      filter `service = routes.googleapis.com` and `response_code` 401, 403 or 429 (not the 4xx class); condition: 5-minute window,
      sum, above 0; channel: email only (the owner chose email only, Dec 14).
      Never create a second project or key to get round a refusal (Google Cloud ToS 3.3(d)(iii)). Set this up before the first real trip.
    - **Alert A (an email from a separate Worker when the halt row is first written):** not built yet. Legal allows it only after
      B is live, under conditions AL1 to AL6 in LEG-2026-12-10-5 (fixed subject, status code and Pacific time only, one email per opening,
      addresses kept out of the repo). Until it exists, B is the alert, and the `halt` row is the record.
    The D1 table written before Dec 10 must be changed to accept the new scope: drop and re-create it from
    `db/trip-counts.sql` (it holds only daily counts) before the first deploy of this version.
12. **If the Google key may have leaked** (seen in a log, a screenshot, a message or the repo; or Google reports use you did not make):
    1. In Google Cloud > Credentials, **delete** the key at once, then create a new one with the restriction in step 7(a).
    2. Put the new key in Pages > Variables and Secrets (Production) as `GOOGLE_ROUTES_KEY`, replacing the old one.
       While the key is missing the Function answers the Maps hand-off, so visitors lose nothing but the automatic trip time.
    3. **Tell Google.** Maps ToS 4.1(c): "promptly notify Google of any unauthorized use". Use Google Cloud support or the
       contact on the notice, and keep the date and time of the report.
    4. Check the Routes API metrics for requests you did not make, and the billing page for charges.
    5. Never paste the key into chat or a file; U enters it in the dashboard only.
