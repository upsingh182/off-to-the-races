-- D1 schema for the café caps (functions/_lib/cafes.js and workers/cleanup/index.js). Same database as trip_counts (otr-counts),
-- its own table, so the existing trip_counts table and its CHECK rules are not touched (no migration of a live table).
-- Paste only the CREATE TABLE statement into the D1 console of otr-counts (one statement).
-- If the console rejects "STRICT", remove the word STRICT and the comma after it; nothing else changes.
-- Rows: scope 'cafe_all' (key '') = café searches today, all visitors (cap CAFE_CAPS.cafe_all in functions/_lib/cafes-request.js);
-- scope 'cafe_visitor' = searches today for one visitor, key = HMAC-SHA256(pepper, day|ip), a one-way daily code (cap CAFE_CAPS.cafe_visitor);
-- scope 'cafe_halt' (key '') = café circuit breaker: a row for a Pacific day means Google Places answered 403, 429 or RESOURCE_EXHAUSTED
-- that day, so cafés stay off until Pacific midnight. The same event also writes the Routes breaker row (trip_counts scope 'halt'),
-- because a 403 can be an account-level suspension. To switch cafés back on early, delete that day's cafe_halt row (only after
-- checking the Google account), e.g. DELETE FROM cafe_counts WHERE scope = 'cafe_halt' AND day = '2027-01-09';
-- day is the Pacific date. Visitor rows are deleted daily by the cleanup Worker. The Function itself only inserts and counts.
-- Never add columns for IP, coordinates, place names, place IDs, hours, user agent or any free text (Legal C12, C14): nothing from Google is stored.
-- A CHECK failure throws and the Function answers with the Google Maps fallback (fails closed).

CREATE TABLE cafe_counts (
  scope TEXT NOT NULL,
  key   TEXT NOT NULL DEFAULT '',
  day   TEXT NOT NULL,
  n     INTEGER NOT NULL,
  PRIMARY KEY (scope, key, day),
  CHECK (scope IN ('cafe_all', 'cafe_visitor', 'cafe_halt')),
  CHECK ((scope IN ('cafe_all', 'cafe_halt') AND key = '')
      OR (scope = 'cafe_visitor' AND length(key) = 64 AND key NOT GLOB '*[^0-9a-f]*')),
  CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  CHECK (n BETWEEN 1 AND 1000)
) STRICT, WITHOUT ROWID;

-- Later queries for the D1 console (not part of the first paste):
--   SELECT day, scope, n FROM cafe_counts WHERE scope = 'cafe_all' ORDER BY day DESC;
