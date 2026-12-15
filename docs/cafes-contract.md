# Café Function contract: POST /api/cafes

Coffee and breakfast near a race's start, from Google Places API (New) Nearby Search. Built to Legal's acceptance criteria of Dec 15, 2026
(C-numbers below). Pattern: the trip-time Function (`docs/trip-time-contract.md`).

## Request
`POST /api/cafes`, `Content-Type: application/json`, same-origin only (Origin and Sec-Fetch-Site checked), at most 4096 bytes, no query string.
Body: exactly `{"race": "<race id>", "distance": "<distance key>"}`, plus `"token"` (a Turnstile token, action `cafes`) on the second step.
Anything else is an empty 400. The search centre is the race's own start coordinate from `functions/_lib/race-coords.js` (generated; place-precision starts
only), never anything the visitor sends (C10).

## Answers (always 200 with JSON, except request errors)
- `{"status":"check"}`: sent to a token-less request when cafés are on and not halted. Nothing is counted and Google is not called. The page then loads the
  human check and repeats the request with a token. With the switch off or a breaker open this answer is never sent, so Turnstile never loads (C20).
- `{"status":"ok","attribution":"Google Maps","places":[...]}`: every place Google returned, in Google's order (C5). Each place: `name`, `mapsUri`,
  `state` (`open`, `closed`, `unknown` at the race's start time, C7), optional `address`, `hoursKind` (`current` or `regular`) with `hours` (Google's weekday
  lines, for "view on tap"), optional `attributions` (C17).
- `{"status":"handoff","reason":...}`: `paused` (switch off, breaker open), `daily`, `limit`, `verify`, `unavailable`, `region`. The page shows the Google Maps
  search link and "add your own stop".

## Controls
- Kill switch: `CAFES_ENABLED` must be exactly `true` (Production variable only). Off: `paused`, no database, Turnstile or Google call (C20).
- Caps (constants `CAFE_CAPS` in `functions/_lib/cafes-request.js`): `cafe_all` 25 a day, `cafe_visitor` 3 a day, reserved in D1 (`db/cafe-counts.sql`, table
  `cafe_counts`) before the call, counted per attempt (C9). Visitor key: HMAC-SHA256(IP_HASH_PEPPER, Pacific day + IP), never the IP.
- One Places call per accepted tap, one fixed field mask, no retry, 8 s timeout (C8, C11, C25). 403, 429 or `RESOURCE_EXHAUSTED`: the café breaker (`cafe_halt`) until
  Pacific midnight; 403 and 429 also write the Routes breaker (`trip_counts` scope `halt`). A Routes breaker already open also pauses cafés (C25).
- Nothing is stored or cached: `Cache-Control: no-store`, no Cache API, KV or R2; D1 holds counts only; logs are fixed short strings (C12, C14).
- Key: the existing `GOOGLE_ROUTES_KEY` secret (one project, one key; Places API (New) is added to its API restrictions, Legal U2). Never in browser code.

## Owner steps before `CAFES_ENABLED=true` (not done by the build)
U1 enable Places API (New) only. U2 add it to the existing key's API restrictions. U3 optional daily quota at or below the code cap. U4 extend Alert B to
`places.googleapis.com`. U5 re-confirm the account-suspension and liability risk in writing. Also: create the `cafe_counts` table in the D1 console from
`db/cafe-counts.sql` (the cleanup Worker tolerates its absence), then Security review, Quality GO and Legal sign-off on the SHA.
