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
5. **Variable**: `TRIPS_ENABLED` = `true` (exactly that word) in Production. Any other value pauses trip times.
   This is the kill switch: change it to anything else to stop all trip times at once.
6. **Cleanup Worker**: deploy `workers/cleanup` as described in its README (D1 binding `DB`, crons `5 7 * * *`
   and `5 8 * * *`). Pages cannot run crons.
7. **Google Cloud**: restrict the key to the Routes API; set the Routes quota to about 150 a day.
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
    notification, which is the owner's decision.
    The D1 table written before Dec 10 must be changed to accept the new scope: drop and re-create it from
    `db/trip-counts.sql` (it holds only daily counts) before the first deploy of this version.
