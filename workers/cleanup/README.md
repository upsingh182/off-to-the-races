# Cleanup Worker (trip-time caps)

Deletes yesterday's per-visitor daily codes from the D1 table `trip_counts`. Pages Functions cannot run crons,
so this is a separate Worker. The trip-time Function also deletes earlier days' codes on each counted request,
so the codes go away even on a day this Worker misses.

Owner setup in the Cloudflare dashboard (no wrangler config file: the repo forbids them):
1. Workers & Pages > Create > Worker > name `otr-cleanup` > paste `index.js` > Deploy.
2. Settings > Bindings > Add > D1 database > variable `DB` > database `otr-counts`.
3. Settings > Triggers > Cron Triggers > add `5 7 * * *` and `5 8 * * *` (UTC).
4. No secrets, no routes, no custom domain. Leave the workers.dev route disabled.
