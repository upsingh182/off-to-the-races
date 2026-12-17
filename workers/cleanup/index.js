// Cleanup Worker for the trip-time caps. Pages Functions cannot run crons, so this small separate Worker deletes the
// per-visitor daily codes (trip_counts rows with scope 'visitor', and cafe_counts rows with scope 'cafe_visitor') from earlier Pacific days. Pacific midnight is
// 07:00 UTC all year (UTC-7 permanently since Mar 8, 2026), so the 07:05 cron does the job; the 08:05 cron is kept as an
// idempotent backup (it would matter only if the offset ever changed back). Counts for 'all' and 'night'
// hold no identifier and are kept. Binding: DB (D1 database otr-counts). No other binding, no secret, one fixed log string on a failed café purge.
const TZ = "America/Vancouver";
// BC has kept UTC-7 all year since Mar 8, 2026 (same rule as functions/_lib/trip.js).
const PERMANENT_UTC_MS = Date.UTC(2026, 2, 8, 10, 0);
const PURGE = "DELETE FROM trip_counts WHERE scope = 'visitor' AND day < ?";
// The café table (db/cafe-counts.sql) has its own per-visitor daily codes. A failure here must never stop the trip purge above, so it
// runs second and on its own; the Worker logs one fixed string if it fails, and nothing else.
const PURGE_CAFES = "DELETE FROM cafe_counts WHERE scope = 'cafe_visitor' AND day < ?";

export function pacificDay(ms) {
  if (ms >= PERMANENT_UTC_MS) return new Date(ms - 7 * 3600 * 1000).toISOString().slice(0, 10);
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return parts.year + "-" + parts.month + "-" + parts.day;
}

export default {
  async scheduled(event, env, ctx) {
    if (!env || !env.DB) return;
    const day = pacificDay(Date.now());
    await env.DB.prepare(PURGE).bind(day).run();
    try {
      await env.DB.prepare(PURGE_CAFES).bind(day).run();
    } catch (e) {
      // The café table may not exist yet (it is created at the owner step for cafés); the trip purge has already run.
      // One fixed string, never the error: it can carry SQL or row text.
      console.error("cleanup: cafe purge failed");
    }
  },
};
