// Cleanup Worker for the trip-time caps. Pages Functions cannot run crons, so this small separate Worker deletes the
// per-visitor daily codes (trip_counts rows with scope 'visitor') from earlier Pacific days. Two UTC crons, 07:05
// and 08:05, so it runs just after Pacific midnight in both summer and winter time. Counts for 'all' and 'night'
// hold no identifier and are kept. Binding: DB (D1 database otr-counts). No other binding, no secret, no logging.
const TZ = "America/Vancouver";
const PURGE = "DELETE FROM trip_counts WHERE scope = 'visitor' AND day < ?";

export function pacificDay(ms) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return parts.year + "-" + parts.month + "-" + parts.day;
}

export default {
  async scheduled(event, env, ctx) {
    if (!env || !env.DB) return;
    await env.DB.prepare(PURGE).bind(pacificDay(Date.now())).run();
  },
};
