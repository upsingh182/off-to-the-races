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
