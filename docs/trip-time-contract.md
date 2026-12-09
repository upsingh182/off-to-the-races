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

No query string. Body at most 4096 bytes (a Turnstile token alone can be 2048 characters), UTF-8 JSON, exactly these keys (`stop` optional, all others required),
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
| `mode` | `drive`, `bike` or `walk`. Transit is not served here: the planner uses the Google Maps hand-off for transit. |
| `from` | Either `{"address": "..."}` (3 to 200 characters, no control characters) or `{"lat": n, "lng": n}` (numbers, inside the BC service box: lat 48.0 to 60.0, lng -139.1 to -114.0). |
| `stop` | Optional café: `{"lat": n, "lng": n}`, same box. Coordinates only; café names never go to the server. |
| `token` | The Turnstile token from the widget (site key is public, action `trip-time`). 1 to 2048 characters. A token works once: get a fresh one for every call. |

## Responses
Every response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`
and `Referrer-Policy: no-referrer`. No cookies, no CORS headers.

### 200, trip time
```json
{ "status": "ok", "minutes": 34, "km": 21.4, "attribution": "Google Maps" }
```
- `minutes`: whole minutes, rounded up. `km`: one decimal.
- Show the attribution text unmodified next to the trip time, e.g. "Trip time via Google Maps" (terms 3.2.2(b)).
- Drive times are traffic-aware for the race-morning departure: label them an estimate.

### 200, hand-off (fail closed)
```json
{ "status": "handoff", "reason": "paused" }
```
The client shows the Google Maps directions hand-off link (built in the browser, as today) and the board copy for
that state. `reason` is one of:

| reason | Meaning | Client action |
|---|---|---|
| `paused` | Trip times are switched off, the daily cap or the overnight cap (1 to 5 AM Pacific) is reached. | Paused copy; Maps hand-off. Do not retry. |
| `limit` | This visitor has used today's 10 trip times. | Limit copy; Maps hand-off. Do not retry. |
| `verify` | The human check failed or the token was used before. | Reset the widget; the runner may click Finalize again. |
| `unavailable` | Any other failure (Google error or timeout, missing setup). | Maps hand-off. Do not retry automatically. |

### Errors (empty body)
`400` bad body or query string, `403` wrong Origin or Sec-Fetch-Site, `405` not POST, `413` body over 4096 bytes,
`415` not JSON. These are client bugs: show the Maps hand-off.

## Rules the client must keep (R90, R91, Google terms)
- R90: never store or share the trip time from this endpoint. Keep it in memory only: not in localStorage, share
  links, calendar files, PDFs, analytics events or logs. The runner's own typed trip time may still be saved as today.
- R91: never show the trip time on or near a non-Google map (the decorative running-dot path is not a map).
- The server keeps no trip times, addresses or coordinates. It keeps only daily counters and, for the per-visitor
  cap, a one-way daily code made from the IP address with a secret pepper; those codes are deleted daily.

## Caps (server side, checked before Google is called)
Switch `TRIPS_ENABLED` must be `true`; Turnstile verified server-side; per visitor 10 a day; all visitors 140 a day
(Pacific day); 25 in total between 1 and 5 AM Pacific. A request over any cap never reaches Google.
