# Trip-time endpoint contract (PR3)

The planner (PR4) builds against this. The Function lives in `functions/api/trip-time.js` (logic in `functions/_lib/trip.js`).

## When the client calls it
Only when the runner clicks **Finalize my plan**, and once more after a later change of mode or café. Never per
keystroke, never on page load, never on a timer.

## Request
`POST /api/trip-time` (same origin only)

Headers the browser must send:
- `Content-Type: application/json`
- `Origin` equal to the site's own origin, and `Sec-Fetch-Site: same-origin` (use `fetch` with
  `credentials: "omit"`, `referrerPolicy: "strict-origin"`, `cache: "no-store"`, like `prototype/send.js`).

No query string. Body at most 4096 bytes (a Turnstile token alone can be 2048 characters), UTF-8 JSON, exactly these keys (`stop` and `stopPlaceId` optional and never together, all others required),
no other keys, no duplicates, no backslash escapes:

```json
{
  "race": "harriers-pioneer-8k-2027",
  "distance": "8K",
  "mode": "drive",
  "from": { "address": "Example Community Centre, Victoria" },
  "stop": { "lat": 48.43, "lng": -123.37 },
  "token": "<Turnstile response token>"
}
```

| Key | Rule |
|---|---|
| `race` | A published race id. The server looks up the destination (start area) itself; the client never sends it. |
| `distance` | A `key` of that race's `distances`. The server uses that distance's start time on the race date to set a traffic-aware departure. |
| `mode` | `drive`, `bike`, `walk` or `transit`. Transit has no `stop` or `stopPlaceId` (a café stop with transit is a 400) and returns the bus row below. |
| `from` | Either `{"address": "..."}` (3 to 200 characters, no control characters) or `{"lat": n, "lng": n}` (numbers, inside the BC service box: lat 48.0 to 60.0, lng -139.1 to -114.0). |
| `stop` | Optional café: `{"lat": n, "lng": n}`, same box. Coordinates only; café names never go to the server. |
| `stopPlaceId` | Optional picked café, as its Google place ID only (letters, digits, `_` and `-`, 8 to 200 characters; Legal S2, Dec 15, 2026). The server sends Routes `intermediates: [{ "placeId": ... }]`. Never with `stop`, never with transit; no name, address or coordinates travel with it. The ID is not logged, counted or stored, and is not in the answer. |
| `token` | The Turnstile token from the widget (site key is public, action `trip-time`). 1 to 2048 characters of letters, digits and `. _ : + / = -`. A token works once: get a fresh one for every call. |

## Responses
Every response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`
and `Referrer-Policy: no-referrer`. No cookies, no CORS headers.

### 200, trip time
```json
{ "status": "ok", "minutes": 34, "km": 21.4, "attribution": "Google Maps" }
```
- `minutes`: whole minutes, rounded up. `km`: one decimal.
- `attribution` is Google's name, shown unmodified (terms 3.2.2(b)). The words around it come only from the
  boards (Plan and DPlan: "Trip time via Google Maps"; PlanResult, PlanTransit and PlanActive: "Trip times from Google Maps.").

### 200, transit (`mode: "transit"`)
```json
{
  "status": "ok", "minutes": 40, "km": 15,
  "walkToStop": 6, "busMinutes": 25, "walkToStart": 2,
  "line": "95", "fromStop": "Example Exchange Bay 3", "toStop": "Example Park Stop",
  "departAt": "2027-01-10T18:05:00.000Z", "arriveAt": "2027-01-10T18:30:00.000Z",
  "agencies": [{ "name": "Example Transit", "uri": "https://transit.example.test/" }],
  "attribution": "Google Maps"
}
```
- `agencies` (optional; every agency Google sends, with a sanity bound of 10) is the transit agency attribution Google provides (terms 3.2.2(b)). Each `name` is plain text
  (same rules as `line`). `uri` is present only when Google sent a plain `https:` link (no credentials, no spaces, at
  most 200 characters); otherwise only the name is sent. The client shows "Bus by {name}" and links it when `uri` is there.
- `minutes` and `km` are the whole trip. `walkToStop`, `busMinutes` and `walkToStart` are whole minutes (each step
  rounded up; the walking steps before and after the bus are added up). `departAt` and `arriveAt` are the bus's own
  departure and arrival, in UTC ISO format; show them in Pacific time.
- `line` is the line's short name, or its long name when there is no short name. `line`, `fromStop` and `toStop`
  (and each agency `name`) are Google's text unchanged except that runs of whitespace become one space and the ends are
  trimmed. Text with `<`, `>` or a control character, or longer than 80 characters, is refused: the whole answer becomes
  the hand-off (`unavailable`); nothing is stripped, cut or shown. `&`, quotes and backslashes pass through (the page
  shows them as text). A missing or blank agency name is skipped; a present but refused one is a hand-off (LEG-4 C8, C6(c)).
- The route must be one walk, one bus, one walk. A route with no bus, with more than one transit step, or with
  any missing field answers `unavailable` (the Maps hand-off); there is no separate reason for "no transit route".
- The departure is the race start time, as for drive, when that time is still in the future.
- R90 applies to every field above: show them, never save or share them.

### 200, hand-off (fail closed)
```json
{ "status": "handoff", "reason": "daily" }
```
The endpoint sends codes only, never user-facing text. The client shows the board state for each code, with the
board's exact words, and the board's Google Maps hand-off. `reason` is one of:

| reason | Meaning | Board state (States board) |
|---|---|---|
| `daily` | All visitors' 140 trip times today are used. | PLANNER: DAILY TRIP LIMIT REACHED |
| `overnight` | 25 trip times between 1 and 5 AM Pacific are used. | PLANNER: OVERNIGHT PAUSE, 1 TO 5 AM |
| `paused` | Trip times are switched off (`TRIPS_ENABLED`), or the circuit breaker is open: Google Routes answered 403, 429 or `RESOURCE_EXHAUSTED`, so trip times stay off until Pacific midnight (a `halt` row in `trip_counts`; one log line with the status code only is the alert). | PLANNER: TRIP TIMES PAUSED |
| `limit` | This visitor has used today's 10 trip times. | the "You've used today's 10 trip plans..." state |
| `verify` | The human check failed or the token was used before. | PLANNER: HUMAN CHECK (the failure line) |
| `notfound` | Google could not find the typed start address (HTTP 404, status `NOT_FOUND`). Never sent for a map pin (lat/lng). | ADDRESS NOT FOUND |
| `ferry` | A driving route includes a ferry. No minutes are given. | DRIVE NEEDS A FERRY |
| `region` | The visitor is in Europe (EEA, Switzerland or the UK; see the Europe gate below). Nothing was sent to Google. | the existing manual Google Maps box (no "paused" or error line) |
| `unavailable` | Any other failure (Google error or timeout, missing setup). | the "We couldn't get trip times just now..." state |

The client never retries automatically.

### Errors (empty body)
`400` bad body or query string, `403` wrong Origin or Sec-Fetch-Site, `405` not POST, `413` body over 4096 bytes,
`415` not JSON. These are client bugs: show the `unavailable` board state.

## Rules the client must keep (R90, R91, Google terms)
- R90: never store or share the trip time from this endpoint. Keep it in memory only: not in localStorage, share
  links, calendar files, PDFs, analytics events or logs. The runner's own typed trip time may still be saved as today.
- R91: never show the trip time on or near a non-Google map (the decorative running-dot path is not a map).
- The server keeps no trip times, addresses or coordinates. It keeps only daily counters and, for the per-visitor
  cap, a one-way daily code made from the IP address with a secret pepper; those codes are deleted daily.

## Caps (server side, checked before Google is called)
Switch `TRIPS_ENABLED` must be `true`; Turnstile verified server-side; per visitor 10 a day; all visitors 140 a day
(Pacific day); 25 in total between 1 and 5 AM Pacific. Pacific time here means UTC-7 all year: BC has kept it since Mar 8, 2026 (no fall back), so the day resets at 07:00 UTC and the overnight window is 08:00 to 12:00 UTC. A request over any cap never reaches Google.

## Not in this endpoint (owner decisions, no code yet)
The boards also show START TIME NOT ANNOUNCED. This endpoint has no code for it: a race or distance with no
published start time answers 400. Adding a code needs the owner's decision on what should trigger it.

`ferry` (drive only) and `notfound` (typed address only) were added at the PR4 plan page's request. How they are
detected: `ferry` reads one enum per route step, `navigationInstruction.maneuver`, and fires on `FERRY` or
`FERRY_TRAIN`; the drive field mask is now `routes.duration,routes.distanceMeters,routes.legs.steps.navigationInstruction.maneuver`
(bike, walk keep the two-field mask; no instruction text, no polyline). `notfound` reads only the error `status`
word on an HTTP 404; the error message is never read or returned. Not verified against live Google: the owner should
try a nonsense address and a Sidney-to-Victoria-style route after deploy. Billing: step fields may move a drive call to
a higher Routes SKU than the two-field mask; check Google's pricing page before turning trips on (a ferry or
not-found call still counts against the 10/day and 140/day caps, because Google was called).

## Deploy
See `docs/trip-time-deploy.md`.

## Europe gate (Legal LEG-2026-12-10-4 section 2, D1-EU; U approved Dec 10)

Google's Maps terms (4.4(c)(ii)(2)) do not allow sending a European end user's personal data to Google Maps, and a typed start address can be
personal data. So before the kill switch's database read, Turnstile, counting or any call to Google, the Worker reads `request.cf.country`.
If it is in `EUROPE_GATE_COUNTRIES` (functions/_lib/trip.js: the EU 27, plus IS, LI, NO, plus CH and GB), it answers the hand-off with reason
`region` and does nothing else. C9 (Legal, Dec 11): the list also holds GP, MQ, GF, RE, YT, MF, AX, IC, EA, XX and T1; a visitor with no `cf` object, or no or empty country, is gated too; and so is any visitor whose `cf.isEUCountry` is "1". Round 8: GI, IM, JE and GG are gated too (U approved). C11 (Legal, Dec 11, ToS 3.2.1(c)(v)): the same `region` answer for `cf.country` CN, CU, IR, KP, SY or VN, and for UA or RU when `cf.regionCode` is 43, 40, 14 or 09 (Crimea, Sevastopol, Donetsk, Luhansk). `cf.regionCode` is read only for that check. The country is read for this one decision only:
it is never stored, logged, counted or sent anywhere, and `request.cf` is read nowhere else (tests/test_trip_time_static.py).
