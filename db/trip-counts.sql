-- D1 schema for the trip-time caps (functions/_lib/trip.js and workers/cleanup/index.js).
-- Paste only the CREATE TABLE statement into the D1 console of otr-counts (one statement).
-- If the console rejects "STRICT", remove the word STRICT and the comma after it; nothing else changes.
-- Rows: scope 'all' (key '') = trips today, all visitors; scope 'night' (key '') = trips 1-5 AM Pacific today;
-- scope 'visitor' = trips today for one visitor, key = HMAC-SHA256(pepper, day|ip), a one-way daily code.
-- day is the Pacific date. Visitor rows are deleted daily by the cleanup Worker (workers/cleanup; crons at 07:05
-- and 08:05 UTC; Pacific midnight is 07:00 UTC all year, BC keeps UTC-7 since Mar 8, 2026, so 08:05 is a backup). The Function itself only inserts and counts.
-- scope 'halt' (key '') = circuit breaker: a row for a Pacific day means Google Routes answered 403, 429 or RESOURCE_EXHAUSTED
-- that day, so trip times stay off until Pacific midnight. To switch trip times back on early, delete that day's halt row
-- (only after checking the Google account), e.g. DELETE FROM trip_counts WHERE scope = 'halt' AND day = '2027-01-09';
-- Never add columns for IP, address, coordinates, trip time, distance, route, user agent or any free text (R90).
-- A CHECK failure throws and the Function answers with the Maps hand-off (fails closed).

CREATE TABLE trip_counts (
  scope TEXT NOT NULL,
  key   TEXT NOT NULL DEFAULT '',
  day   TEXT NOT NULL,
  n     INTEGER NOT NULL,
  PRIMARY KEY (scope, key, day),
  CHECK (scope IN ('all', 'night', 'visitor', 'halt')),
  CHECK ((scope IN ('all', 'night', 'halt') AND key = '')
      OR (scope = 'visitor' AND length(key) = 64 AND key NOT GLOB '*[^0-9a-f]*')),
  CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  CHECK (n BETWEEN 1 AND 1000)
) STRICT, WITHOUT ROWID;

-- Later queries for the D1 console (not part of the first paste):
--   SELECT day, scope, n FROM trip_counts WHERE scope IN ('all', 'night') ORDER BY day DESC;
--   SELECT day, count(*) AS visitors FROM trip_counts WHERE scope = 'visitor' GROUP BY day;
