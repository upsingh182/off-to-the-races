-- D1 schema for the counts table used by server/functions/_lib/handle.js.
-- handle.js runs:
--   INSERT INTO counts (kind, name, race, day, n) VALUES (?, ?, ?, strftime('%Y-%m-%d', 'now'), 1)
--   ON CONFLICT (kind, name, race, day) DO UPDATE SET n = n + 1 WHERE n < ?
-- Paste only the CREATE TABLE statement into the D1 console (one statement). It is a plain CREATE TABLE, not
-- IF NOT EXISTS, so a leftover table with a different shape shows an error instead of being kept silently.
-- If the console rejects "STRICT", remove the word STRICT and the comma after it; nothing else changes.
-- Events bind race = '' (never NULL: NULLs never conflict, so every event would add a row instead of counting).
-- A CHECK failure throws and the Function answers 503 (fails closed).
-- Never add columns for IP, user agent, time of day, country, referrer or any free text.

CREATE TABLE counts (
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  race TEXT NOT NULL DEFAULT '',
  day  TEXT NOT NULL,
  n    INTEGER NOT NULL,
  PRIMARY KEY (kind, name, race, day),
  CHECK (kind IN ('report', 'event')),
  CHECK (length(name) BETWEEN 1 AND 40 AND name NOT GLOB '*[^a-z_]*'),
  CHECK ((kind = 'event' AND race = '')
      OR (kind = 'report' AND length(race) BETWEEN 1 AND 80 AND race NOT GLOB '*[^a-z0-9-]*' AND race NOT GLOB '-*')),
  CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  CHECK (n BETWEEN 1 AND 20000)
) STRICT, WITHOUT ROWID;

-- Later queries for the D1 console (not part of the first paste):
--   PRAGMA table_info(counts);
--   SELECT day, name, n FROM counts WHERE kind = 'event' ORDER BY day DESC, name;
--   SELECT day, race, name AS choice, n FROM counts WHERE kind = 'report' ORDER BY day DESC, n DESC;
--   Retention (writes; once the retention period is decided):
--   DELETE FROM counts WHERE day < date('now', '-13 months');
