# Cleanup Worker (trip-time caps)

Deletes earlier days' per-visitor daily codes from the D1 table `trip_counts`. Pages Functions cannot run crons,
so this is a separate Worker. The trip-time Function never deletes; if this Worker is not deployed the codes stay
(they are one-way hashes with a secret pepper, but the daily-deletion promise depends on this Worker).

Owner setup in the Cloudflare dashboard (no wrangler config file: the repo forbids them):
1. Workers & Pages > Create > Worker > name `otr-cleanup` > paste `index.js` > Deploy.
2. Settings > Bindings > Add > D1 database > variable `DB` > database `otr-counts`.
3. Settings > Triggers > Cron Triggers > add `5 7 * * *` and `5 8 * * *` (UTC). Pacific midnight is 07:00 UTC all year now (BC keeps UTC-7), so the 07:05 run does the work and 08:05 is an idempotent backup.
4. No secrets, no routes, no custom domain. Leave the workers.dev route disabled.
