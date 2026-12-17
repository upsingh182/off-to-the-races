// POST /api/cafes: one Google Places (New) Nearby Search for the café box on a race's plan page, behind every cap.
// Acceptance criteria: Legal, Dec 15, 2026 (C-numbers below). Pattern: functions/_lib/trip.js (the trip-time Function).
//   - the search centre comes only from RACE_COORDS (server side); the client sends a race id and a distance key (C10)
//   - the request to Google is built by cafes-request.js: one call per accepted tap, a fixed mask, no visitor data (C8, C10, C11)
//   - CAFES_ENABLED must be exactly "true" (C20). Off: a hand-off before the database, Turnstile or Google is touched
//   - the caps are reserved in D1 BEFORE the call (C9); caps count attempts, so a Google failure still used its slot
//   - a tap with no token gets {status:"check"} (nothing counted, nothing sent to Google): the page loads the human check only then,
//     so with the switch off or the breaker open Turnstile never loads (C20)
//   - 403, 429 or RESOURCE_EXHAUSTED opens the café breaker until Pacific midnight; 403 and 429 also open the Routes breaker (C25): a 403
//     can be an account suspension. Both breakers are also read before every search
//   - timeout 8 s, no retry; every failure is a hand-off to Google Maps in the browser (fail closed) (C25)
//   - nothing from the request or from Google is logged, cached or stored: no-store, no Cache API, KV or R2, and D1 holds counts only (C12, C14)
import { RACE_PLACES } from "./race-places.js";
import { RACE_COORDS } from "./race-coords.js";
import { pacific, prohibitedTerritory } from "./trip.js";
import { buildNearbyRequest, CAFE_CAPS } from "./cafes-request.js";
import { readPlaces } from "./cafes-answer.js";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};
export const MAX_BODY = 4096;
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_ACTION = "cafes";
const TOKEN_OK = /^[A-Za-z0-9._:+/=-]{1,2048}$/;
const IP_OK = /^[0-9A-Fa-f:.]{2,45}$/;
const KEYS = ["race", "distance"];

// One fixed statement per scope: only the visitor code, the Pacific day and the cap are bound. The count stops rising at the cap
// (WHERE n < cap); a write that changes no row means the cap is reached.
const reserveSql = (scope) => "INSERT INTO cafe_counts (scope, key, day, n) VALUES ('" + scope + "', ?, ?, 1) " +
  "ON CONFLICT (scope, key, day) DO UPDATE SET n = n + 1 WHERE n < ?";
const RESERVE = { cafe_visitor: reserveSql("cafe_visitor"), cafe_all: reserveSql("cafe_all") };
const HALT_READ = "SELECT n FROM cafe_counts WHERE scope = 'cafe_halt' AND key = '' AND day = ?";
const HALT_WRITE = "INSERT INTO cafe_counts (scope, key, day, n) VALUES ('cafe_halt', '', ?, 1) ON CONFLICT (scope, key, day) DO NOTHING";
// The Routes breaker (functions/_lib/trip.js, scope 'halt'): read, and written when Places answers 403 or 429.
const ROUTES_HALT_READ = "SELECT n FROM trip_counts WHERE scope = 'halt' AND key = '' AND day = ?";
const ROUTES_HALT_WRITE = "INSERT INTO trip_counts (scope, key, day, n) VALUES ('halt', '', ?, 1) ON CONFLICT (scope, key, day) DO NOTHING";

function empty(status, extra) {
  return new Response(null, { status, headers: Object.assign({}, HEADERS, extra || {}) });
}
function json(obj) {
  return new Response(JSON.stringify(obj), { status: 200, headers: Object.assign({}, HEADERS, { "Content-Type": "application/json" }) });
}
const handoff = (reason) => json({ status: "handoff", reason });
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const present = (v) => typeof v === "string" && v.length > 0;

async function readBody(request, cap) {
  const stream = request.body;
  if (!stream) return null;
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > cap) {
      try {
        await reader.cancel();
      } catch (e) {
        // the body is being refused anyway
      }
      return "big";
    }
    chunks.push(part.value);
  }
  if (total === 0) return null;
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(all);
  } catch (e) {
    return null;
  }
}

// The checked request, or null (400). Exactly race and distance, plus an optional token (absent on the first tap: the "check" step).
export function parseCafeRequest(text) {
  if (text.indexOf("\\") !== -1) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!isObj(body)) return null;
  const keys = Object.keys(body);
  if (!KEYS.every((k) => keys.indexOf(k) !== -1)) return null;
  if (!keys.every((k) => KEYS.indexOf(k) !== -1 || k === "token")) return null;
  for (const k of keys) if (text.split('"' + k + '"').length - 1 !== 1) return null; // a repeated key would be dropped silently by JSON.parse
  const { race, distance, token } = body;
  if (typeof race !== "string" || typeof distance !== "string") return null;
  if (token !== undefined && (typeof token !== "string" || !TOKEN_OK.test(token))) return null;
  if (!Object.prototype.hasOwnProperty.call(RACE_PLACES, race) || !Object.prototype.hasOwnProperty.call(RACE_COORDS, race)) return null;
  if (!Object.prototype.hasOwnProperty.call(RACE_PLACES[race].starts, distance)) return null;
  return { race, distance, token };
}

async function visitorKey(pepper, day, ip) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("cafe|" + day + "|" + ip)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

// true when reserved, false when the cap is reached. Throws on a D1 error (the caller fails closed).
async function reserve(db, scope, key, day, cap) {
  const res = await db.prepare(RESERVE[scope]).bind(key, day, cap).run();
  return Boolean(res && res.meta && res.meta.changes === 1);
}

// true, "verify" or "unavailable".
async function verifyTurnstile(secret, token, hostname) {
  let res;
  try {
    res = await fetch(SITEVERIFY, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }).toString(),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    return "unavailable";
  }
  if (!res || res.status !== 200) return "unavailable";
  let out;
  try {
    out = await res.json();
  } catch (e) {
    return "unavailable";
  }
  if (!isObj(out)) return "unavailable";
  if (out.success !== true || out.action !== TURNSTILE_ACTION || out.hostname !== hostname) return "verify";
  return true;
}

// Only the status word of an error body is read (never the message), to spot RESOURCE_EXHAUSTED.
async function isResourceExhausted(res) {
  try {
    const e = await res.json();
    return isObj(e) && isObj(e.error) && e.error.status === "RESOURCE_EXHAUSTED";
  } catch (err) {
    return false;
  }
}

// { places } | { halt: status } | null. Exactly one fetch; no retries.
async function search(key, cafe) {
  const place = RACE_PLACES[cafe.race];
  const req = buildNearbyRequest(key, RACE_COORDS[cafe.race]);
  let res;
  try {
    res = await fetch(req.url, req.init);
  } catch (e) {
    return null;
  }
  if (!res) return null;
  if (res.status === 403 || res.status === 429 || (res.status !== 200 && (await isResourceExhausted(res)))) return { halt: res.status };
  if (res.status !== 200) return null;
  let out;
  try {
    out = await res.json();
  } catch (e) {
    return null;
  }
  if (isObj(out) && out.error !== undefined) return null; // a 200 that carries an error is a failure
  const places = readPlaces(out, place.date, place.starts[cafe.distance]);
  return places === null ? null : { places };
}

export async function cafes(context) {
  const request = context.request;
  if (request.method !== "POST") return empty(405, { Allow: "POST" });
  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return empty(400);
  }
  if (request.headers.get("origin") !== url.origin) return empty(403);
  if (request.headers.get("sec-fetch-site") !== "same-origin") return empty(403);
  if (url.search !== "" || url.hash !== "") return empty(400);
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return empty(415);
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^[0-9]{1,9}$/.test(declared)) return empty(400);
    if (Number(declared) > MAX_BODY) return empty(413);
  }
  let text;
  try {
    text = await readBody(request, MAX_BODY);
  } catch (e) {
    return empty(400);
  }
  if (text === "big") return empty(413);
  if (text === null) return empty(400);
  const cafe = parseCafeRequest(text);
  if (!cafe) return empty(400);

  // Territories where Google's terms bar distribution (the same list as trip times). request.cf is read here and nowhere else.
  if (prohibitedTerritory(request.cf)) return handoff("region");

  const env = context.env || {};
  if (env.CAFES_ENABLED !== "true") return handoff("paused"); // kill switch (C20): nothing else runs, no Turnstile
  const db = env.DB;
  // The key is the existing Google key (Routes and Places API (New) on one key, one project: Legal C8, U2).
  if (!db || !present(env.TURNSTILE_SECRET) || !present(env.IP_HASH_PEPPER) || !present(env.GOOGLE_ROUTES_KEY)) return handoff("unavailable");
  const ip = request.headers.get("cf-connecting-ip");
  if (typeof ip !== "string" || !IP_OK.test(ip)) return handoff("unavailable");

  // Breakers: if Google refused cafés or Routes earlier today, cafés stay off until Pacific midnight (no check step, no count, no call).
  const day = pacific(Date.now()).day;
  try {
    if (await db.prepare(HALT_READ).bind(day).first()) return handoff("paused");
    if (await db.prepare(ROUTES_HALT_READ).bind(day).first()) return handoff("paused");
  } catch (e) {
    return handoff("unavailable");
  }

  // First tap: nothing to count yet. The page loads the human check only when it gets this answer.
  if (cafe.token === undefined) return json({ status: "check" });

  const human = await verifyTurnstile(env.TURNSTILE_SECRET, cafe.token, url.hostname);
  if (human !== true) return handoff(human);

  const now = Date.now();
  const p = pacific(now);
  try {
    const vkey = await visitorKey(env.IP_HASH_PEPPER, p.day, ip);
    if (!(await reserve(db, "cafe_visitor", vkey, p.day, CAFE_CAPS.cafe_visitor))) return handoff("limit");
    if (!(await reserve(db, "cafe_all", "", p.day, CAFE_CAPS.cafe_all))) return handoff("daily");
  } catch (e) {
    return handoff("unavailable");
  }

  const out = await search(env.GOOGLE_ROUTES_KEY, cafe);
  if (out && out.halt) {
    // The alert for the owner: one log line, the status code only (one fixed string per case: the repo's static test allows
    // console.* only with a single string literal). Alert B's filter should cover places.googleapis.com (Legal U4).
    if (out.halt === 403) console.error("ALERT cafe breaker open: Places answered 403; cafes and trips off to midnight");
    else if (out.halt === 429) console.error("ALERT cafe breaker open: Places answered 429; cafes and trips off to midnight");
    else console.error("ALERT cafe breaker open: Places RESOURCE_EXHAUSTED; cafes off to midnight");
    try {
      await db.prepare(HALT_WRITE).bind(p.day).run();
    } catch (e) {
      console.error("ALERT cafe breaker not saved, next request may call Google again");
    }
    // A 403 may be an account-level suspension, so Routes halts too (C25). RESOURCE_EXHAUSTED is a Places quota only: cafes alone.
    if (out.halt === 403 || out.halt === 429) {
      try {
        await db.prepare(ROUTES_HALT_WRITE).bind(p.day).run();
      } catch (e) {
        console.error("ALERT routes breaker not saved, trip times may call Google again");
      }
    }
    return handoff("paused");
  }
  if (!out) return handoff("unavailable");
  return json({ status: "ok", attribution: "Google Maps", places: out.places });
}
