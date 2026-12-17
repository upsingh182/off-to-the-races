// POST /api/trip-time: one trip time from the Google Routes API, behind every cap. Contract:
// docs/trip-time-contract.md. Secure by design:
//   - the destination comes only from RACE_PLACES (server side); the client sends a race id and distance key
//   - checks run cheapest first, and every cap is reserved in D1 BEFORE Google is called (request 141 never
//     reaches Google); caps count attempts, so a Google failure still used its slot
//   - Turnstile is verified server-side without remoteip; the raw IP is only hashed (HMAC with IP_HASH_PEPPER and
//     the Pacific day) and never stored, logged or sent anywhere
//   - one Routes call, fixed field mask (duration and distance only, no polyline), no retries, a timeout
//   - nothing from the request or from Google is logged, cached or stored (R90); every failure is a hand-off
//     to Google Maps in the browser (fail closed)
import { RACE_PLACES } from "./race-places.js";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};

// Reads the body up to the cap. Returns the text, "big" when it is over the cap, or null when empty or not UTF-8.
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

export const CAPS = { day: 140, night: 25, visitor: 10 };
export const MAX_BODY = 4096;
const TZ = "America/Vancouver";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
const FIELD_MASK = "routes.duration,routes.distanceMeters";
// Drive also reads one enum per step, navigationInstruction.maneuver, only to spot a ferry. The instruction text,
// polyline and everything else on a step is not requested (R90).
const DRIVE_MASK = FIELD_MASK + ",routes.legs.steps.navigationInstruction.maneuver";
const FERRY_MANEUVERS = ["FERRY", "FERRY_TRAIN"];
const MODES = { drive: "DRIVE", bike: "BICYCLE", walk: "WALK", transit: "TRANSIT" };
// Transit asks for the walking and bus steps too: only mode, step length, line, the two stops and their times.
const TD = "routes.legs.steps.transitDetails.";
const TRANSIT_MASK = FIELD_MASK + ",routes.legs.steps.travelMode,routes.legs.steps.staticDuration," +
  TD + "transitLine.nameShort," + TD + "transitLine.name," + TD + "stopDetails.departureStop.name," +
  TD + "stopDetails.arrivalStop.name," + TD + "stopDetails.departureTime," + TD + "stopDetails.arrivalTime," +
  // Agency name and link: attribution Google provides through the service (ToS 3.2.2(b); LEG-2 F4). No cost: the SKU follows features, not fields.
  TD + "transitLine.agencies.name," + TD + "transitLine.agencies.uri";
const BOX = { latMin: 48.0, latMax: 60.0, lngMin: -139.1, lngMax: -114.0 };
const TOKEN_OK = /^[A-Za-z0-9._:+/=-]{1,2048}$/;
const IP_OK = /^[0-9A-Fa-f:.]{2,45}$/;
const CONTROL_G = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const TOP_KEYS = ["race", "distance", "mode", "from", "token"];
const ALL_TOP = TOP_KEYS.concat(["stop", "stopPlaceId"]);
// S2 (Legal, Dec 15 round 2): a picked café travels as its Google place ID, never as a name or a coordinate. Same form as PLACE_ID in cafes-request.js (a test keeps them equal).
const PLACE_ID_OK = /^[A-Za-z0-9_-]{8,200}$/;

// One fixed statement per scope: only the visitor code, the Pacific day and the cap are bound. The count stops
// rising at the cap (WHERE n < cap); a write that changes no row means the cap is reached.
const reserveSql = (scope) => "INSERT INTO trip_counts (scope, key, day, n) VALUES ('" + scope + "', ?, ?, 1) " +
  "ON CONFLICT (scope, key, day) DO UPDATE SET n = n + 1 WHERE n < ?";
// Circuit breaker (obligation R4): when Google answers 403, 429 or RESOURCE_EXHAUSTED, one row with scope 'halt' for today's
// Pacific day turns trip times off until Pacific midnight. Same table, same two columns of meaning: no new service.
const HALT_READ = "SELECT n FROM trip_counts WHERE scope = 'halt' AND key = '' AND day = ?";
const HALT_WRITE = "INSERT INTO trip_counts (scope, key, day, n) VALUES ('halt', '', ?, 1) ON CONFLICT (scope, key, day) DO NOTHING";
const RESERVE = { visitor: reserveSql("visitor"), night: reserveSql("night"), all: reserveSql("all") };

function empty(status, extra) {
  return new Response(null, { status, headers: Object.assign({}, HEADERS, extra || {}) });
}

function json(obj) {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: Object.assign({}, HEADERS, { "Content-Type": "application/json" }),
  });
}

const handoff = (reason) => json({ status: "handoff", reason });

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function exactKeys(o, keys) {
  const have = Object.keys(o);
  return have.length === keys.length && keys.every((k) => have.indexOf(k) !== -1);
}

function point(o) {
  if (!isObj(o) || !exactKeys(o, ["lat", "lng"])) return null;
  const { lat, lng } = o;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < BOX.latMin || lat > BOX.latMax || lng < BOX.lngMin || lng > BOX.lngMax) return null;
  return { latitude: lat, longitude: lng };
}

// Counts how often "name" appears as a quoted token. Backslashes are refused first, so a key cannot be spelled
// another way; a JSON object with a repeated key would show the name more often than the parsed object has it.
function occurrences(text, name) {
  return text.split('"' + name + '"').length - 1;
}

// Returns the checked request or null (400).
export function parseTrip(text) {
  if (text.indexOf("\\") !== -1) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!isObj(body)) return null;
  const keys = Object.keys(body);
  if (!TOP_KEYS.every((k) => keys.indexOf(k) !== -1)) return null;
  if (!keys.every((k) => ALL_TOP.indexOf(k) !== -1)) return null;
  const { race, distance, mode, from, stop, stopPlaceId, token } = body;
  if (typeof race !== "string" || typeof distance !== "string" || typeof mode !== "string") return null;
  if (typeof token !== "string" || !TOKEN_OK.test(token)) return null;
  if (!Object.prototype.hasOwnProperty.call(RACE_PLACES, race)) return null;
  const place = RACE_PLACES[race];
  if (!Object.prototype.hasOwnProperty.call(place.starts, distance)) return null;
  if (!Object.prototype.hasOwnProperty.call(MODES, mode)) return null;

  let origin;
  let points = 0;
  if (isObj(from) && exactKeys(from, ["address"])) {
    const a = from.address;
    if (typeof a !== "string" || CONTROL.test(a) || a.length > 200 || a.trim().length < 3) return null;
    origin = { address: a };
  } else {
    const p = point(from);
    if (!p) return null;
    origin = { location: { latLng: p } };
    points += 1;
  }
  let via = null;
  if (keys.indexOf("stop") !== -1) {
    if (mode === "transit") return null; // Routes takes no intermediate stop on a transit trip
    via = point(stop);
    if (!via) return null;
    points += 1;
  }
  let viaPlace = null;
  if (keys.indexOf("stopPlaceId") !== -1) {
    if (mode === "transit" || keys.indexOf("stop") !== -1) return null; // no stop with transit; a picked café and a typed point are mutually exclusive
    if (typeof stopPlaceId !== "string" || !PLACE_ID_OK.test(stopPlaceId)) return null;
    viaPlace = stopPlaceId;
  }
  // Each key name once (lat and lng once per point), so no duplicate key was silently dropped by JSON.parse.
  for (const k of ALL_TOP) {
    if (occurrences(text, k) !== (keys.indexOf(k) !== -1 ? 1 : 0)) return null;
  }
  if (occurrences(text, "address") !== (origin.address !== undefined ? 1 : 0)) return null;
  if (occurrences(text, "lat") !== points || occurrences(text, "lng") !== points) return null;
  return { race, distance, mode, origin, via, viaPlace, token };
}

// BC has kept UTC-7 all year since the clocks changed on Mar 8, 2026 (no fall back on Nov 1, 2026). From that
// instant (2:00 AM PST = 10:00 UTC) one fixed offset applies; before it the old daylight-saving rule (Intl data).
// Same rule as the race pages (core.pacificOffsetMinutes). Do not trust Intl for later dates: older tz data still
// falls back to UTC-8 in winter.
export const PERMANENT_UTC_MS = Date.UTC(2026, 2, 8, 10, 0);
export const PACIFIC_OFFSET_MS = -7 * 3600 * 1000;

// Pacific wall-clock parts for an instant.
export function pacific(ms) {
  if (ms >= PERMANENT_UTC_MS) {
    const d = new Date(ms + PACIFIC_OFFSET_MS);
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dd = d.getUTCDate();
    const z = (n) => String(n).padStart(2, "0");
    return { day: y + "-" + z(m) + "-" + z(dd), y, m, d: dd, hour: d.getUTCHours(), minute: d.getUTCMinutes() };
  }
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms))) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24;
  return {
    day: parts.year + "-" + parts.month + "-" + parts.day,
    y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), hour, minute: Number(parts.minute),
  };
}

// The UTC instant of a Pacific date and "H:MM AM" time.
export function pacificToUtc(date, time) {
  const t = /^(1[0-2]|[1-9]):([0-5][0-9]) (AM|PM)$/.exec(time);
  const dt = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(date);
  if (!t || !dt) return null;
  const h = (Number(t[1]) % 12) + (t[3] === "PM" ? 12 : 0);
  const target = Date.UTC(Number(dt[1]), Number(dt[2]) - 1, Number(dt[3]), h, Number(t[2]));
  let guess = target + 8 * 3600 * 1000;
  for (let i = 0; i < 3; i++) {
    const p = pacific(guess);
    guess += target - Date.UTC(p.y, p.m - 1, p.d, p.hour, p.minute);
  }
  return guess;
}

async function visitorKey(pepper, day, ip) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false,
    ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(day + "|" + ip)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

// true when reserved, false when the cap is reached. Throws on a D1 error (the caller fails closed).
async function reserve(db, scope, key, day, cap) {
  const res = await db.prepare(RESERVE[scope]).bind(key, day, cap).run();
  return Boolean(res && res.meta && res.meta.changes === 1);
}

// "verify", "unavailable" or true.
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
  if (out.success !== true || out.action !== "trip-time" || out.hostname !== hostname) return "verify";
  return true;
}

// { minutes, km } or null. Exactly one fetch; no retries.
async function routes(key, trip, now) {
  const place = RACE_PLACES[trip.race];
  const body = {
    origin: trip.origin,
    destination: { address: place.place },
    travelMode: MODES[trip.mode],
    computeAlternativeRoutes: false,
  };
  if (trip.via) body.intermediates = [{ location: { latLng: trip.via } }];
  else if (trip.viaPlace) body.intermediates = [{ placeId: trip.viaPlace }];
  if (trip.mode === "drive") body.routingPreference = "TRAFFIC_AWARE";
  const depart = pacificToUtc(place.date, place.starts[trip.distance]);
  if (depart !== null && depart > now + 60 * 1000) body.departureTime = new Date(depart).toISOString();
  let res;
  try {
    res = await fetch(ROUTES, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": trip.mode === "transit" ? TRANSIT_MASK : trip.mode === "drive" ? DRIVE_MASK : FIELD_MASK },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    return null;
  }
  if (!res) return null;
  if (res.status === 404) return trip.origin.address !== undefined && (await isNotFound(res)) ? { handoff: "notfound" } : null;
  if (res.status === 403 || res.status === 429 || (res.status !== 200 && (await isResourceExhausted(res)))) return { halt: res.status };
  if (res.status !== 200) return null;
  let out;
  try {
    out = await res.json();
  } catch (e) {
    return null;
  }
  const r = isObj(out) && Array.isArray(out.routes) && isObj(out.routes[0]) ? out.routes[0] : null;
  if (!r || typeof r.duration !== "string") return null;
  const m = /^([0-9]{1,6})(\.[0-9]+)?s$/.exec(r.duration);
  if (!m) return null;
  const seconds = Number(m[1] + (m[2] || ""));
  const meters = r.distanceMeters;
  if (!Number.isFinite(seconds) || typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) return null;
  const minutes = Math.ceil(seconds / 60);
  if (minutes > 24 * 60 || meters > 2000000) return null;
  if (trip.mode === "drive" && hasFerry(r)) return { handoff: "ferry" };
  const total = { minutes, km: Math.round(meters / 100) / 10 };
  return trip.mode === "transit" ? transitRows(r, total) : total;
}

// Google answers 404 with status NOT_FOUND when it cannot find the start address. Only that status word is read; the
// error message (which can repeat the address) is never read, returned or logged.
async function isNotFound(res) {
  try {
    const e = await res.json();
    return isObj(e) && isObj(e.error) && e.error.status === "NOT_FOUND";
  } catch (err) {
    return false;
  }
}

// Only the status word of Google's error body is read (never the message), to spot RESOURCE_EXHAUSTED on any non-200 answer.
async function isResourceExhausted(res) {
  try {
    const e = await res.json();
    return isObj(e) && isObj(e.error) && e.error.status === "RESOURCE_EXHAUSTED";
  } catch (err) {
    return false;
  }
}

// True when any step's maneuver is a ferry. Only the maneuver enum is looked at.
function hasFerry(route) {
  if (!Array.isArray(route.legs)) return false;
  for (const leg of route.legs) {
    if (!isObj(leg) || !Array.isArray(leg.steps)) continue;
    for (const st of leg.steps) {
      if (isObj(st) && isObj(st.navigationInstruction) && FERRY_MANEUVERS.indexOf(st.navigationInstruction.maneuver) !== -1) return true;
    }
  }
  return false;
}

// Google's text is passed through unchanged except that runs of whitespace become one space and the ends are trimmed
// (LEG-4 C8: ToS 3.2.2(b), no modifying attribution or names; "A & B Transit" stays "A & B Transit"). The page shows it as text,
// never as HTML, so "&", quotes and backslashes are harmless. Text with "<", ">" or a control character, or longer than 80
// characters, is REFUSED: the BAD marker, and the caller turns the whole answer into the hand-off; nothing is stripped, cut
// and shown. null means missing, not text or blank (nothing to show). Nothing here is logged or stored (R90).
export const BAD = Symbol("refused");
export const MAX_TEXT = 80;
const REFUSED_CHARS = /[<>\u0000-\u0008\u000e-\u001f\u007f-\u009f]/;
export function plain(v) {
  if (typeof v !== "string") return null;
  if (REFUSED_CHARS.test(v)) return BAD;
  const t = v.replace(/\s+/g, " ").trim();
  if (t.length === 0) return null;
  return Array.from(t).length > MAX_TEXT ? BAD : t;
}

function stepMinutes(step) {
  const m = typeof step.staticDuration === "string" ? /^([0-9]{1,6})(\.[0-9]+)?s$/.exec(step.staticDuration) : null;
  return m ? Math.ceil(Number(m[1] + (m[2] || "")) / 60) : null;
}

function isoTime(v) {
  if (typeof v !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/.test(v) || !Number.isFinite(Date.parse(v))) return null;
  return new Date(v).toISOString();
}

// One walk, one bus (or tram, train), one walk. A trip with no bus or with more than one transit step cannot be a
// single row, so it fails closed to the hand-off. Returns null on anything unexpected.
function transitRows(route, total) {
  const legs = route.legs;
  if (!Array.isArray(legs) || legs.length !== 1 || !isObj(legs[0]) || !Array.isArray(legs[0].steps)) return null;
  const steps = legs[0].steps;
  if (steps.length < 1 || steps.length > 40) return null;
  const at = steps.findIndex((x) => isObj(x) && x.travelMode === "TRANSIT");
  if (at === -1 || steps.filter((x) => isObj(x) && x.travelMode === "TRANSIT").length !== 1) return null;
  let walkToStop = 0;
  let walkToStart = 0;
  for (let i = 0; i < steps.length; i++) {
    if (i === at) continue;
    const st = steps[i];
    if (!isObj(st) || st.travelMode !== "WALK") return null;
    const m = stepMinutes(st);
    if (m === null) return null;
    if (i < at) walkToStop += m;
    else walkToStart += m;
  }
  const bus = steps[at];
  const busMinutes = stepMinutes(bus);
  const td = bus.transitDetails;
  if (busMinutes === null || !isObj(td) || !isObj(td.stopDetails) || !isObj(td.transitLine)) return null;
  const sd = td.stopDetails;
  const lineShort = plain(td.transitLine.nameShort), lineLong = plain(td.transitLine.name);
  const fromStop = isObj(sd.departureStop) ? plain(sd.departureStop.name) : null;
  const toStop = isObj(sd.arrivalStop) ? plain(sd.arrivalStop.name) : null;
  if ([lineShort, lineLong, fromStop, toStop].includes(BAD)) return null; // refused text: the whole answer is the hand-off (C8)
  const line = lineShort || lineLong;
  const departAt = isoTime(sd.departureTime);
  const arriveAt = isoTime(sd.arrivalTime);
  if (!line || !fromStop || !toStop || !departAt || !arriveAt) return null;
  const out = { minutes: total.minutes, km: total.km, walkToStop, busMinutes, walkToStart, line, fromStop, toStop, departAt, arriveAt };
  const agencies = agencyList(td.transitLine.agencies);
  if (agencies === null) return null; // a malformed agency list is never shortened: the visitor gets the hand-off (LEG-3 C6)
  if (agencies.length > 0) out.agencies = agencies;
  return out;
}

// Agency attribution from Google (LEG-2 F4, LEG-3 C6): every agency Google sends is kept (a sanity bound of 10 stands in
// for "all"); names go through plain() (whitespace tidied, nothing else changed); the link is kept only when it is a
// plain https URL (no credentials, no control characters or spaces, at most 200 characters). An agency whose name is
// missing, not text or blank has nothing to show and is skipped. A name that is present but refused (a "<" or ">", a
// control character, over 80 characters), a list of more than 10, or a list that is not an array makes the whole list
// malformed: null, and the caller sends a hand-off (attribution is never altered or shortened). Nothing here is logged or stored.
const URI_OK = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._~!$&()*+,;=:@%/?-]*)?$/;
export const MAX_AGENCIES = 10;
export const MAX_AGENCY_NAME = 80;
export function agencyList(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_AGENCIES) return null;
  const out = [];
  for (const a of list) {
    if (!isObj(a)) continue;
    const name = plain(a.name);
    if (name === BAD) return null; // present but refused: hand-off, never skipped (C6(c), C8)
    if (!name) continue;           // missing, not text or blank: nothing to show
    const uri = typeof a.uri === "string" && a.uri.length <= 200 && URI_OK.test(a.uri) && !/@/.test(a.uri.split("/")[2] || "") ? a.uri : null;
    out.push(uri ? { name, uri } : { name });
  }
  return out;
}

const present = (v) => typeof v === "string" && v.length > 0;

// Europe gate (LEG-4 section 2, D1-EU; U approved Dec 10): Google's Maps ToS 4.4(c)(ii)(2) forbids sending any "European End User's Personal
// Data" (European = European Economic Area, Switzerland or the UK), and a home address typed by a person in Europe can be personal data.
// So a visitor Cloudflare places in one of these countries gets the Google Maps hand-off and Google Routes is never called.
// Source for the list: EEA = the 27 EU member states + Iceland (IS), Liechtenstein (LI), Norway (NO); plus Switzerland (CH) and the
// United Kingdom (GB), as Google's ToS defines "European". ISO 3166-1 alpha-2 codes, as in Cloudflare's request.cf.country.
// The country is read from the request only to make this one decision. It is never stored, logged, counted or sent anywhere.
export const EUROPE_GATE_COUNTRIES = new Set([
  // EU 27
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  // rest of the EEA
  "IS", "LI", "NO",
  // Switzerland and the United Kingdom
  "CH", "GB",
  // C9 (Legal LEG-2026-12-10-5): EU territory Cloudflare reports under its own codes: the French outermost regions (Guadeloupe, Martinique,
  // French Guiana, Reunion, Mayotte, Saint-Martin) and Aland
  "GP", "MQ", "GF", "RE", "YT", "MF", "AX",
  // ISO's reserved codes for the Canary Islands and Ceuta/Melilla (Cloudflare normally says ES; defensive)
  "IC", "EA",
  // Visitors Cloudflare cannot place (XX) or that arrive over Tor (T1): we cannot show they are not in Europe, so they are gated
  "XX", "T1",
  // Round 8 (U approved, Legal recommends): Gibraltar, Isle of Man, Jersey, Guernsey
  "GI", "IM", "JE", "GG",
]);

// C11 (Legal LEG-2026-12-11-7 gap 4): territories where Google's terms bar distribution. A whole country, or only some regions of a country.
// cf.regionCode is read only for these two countries, to make this one decision; it is never stored, logged, counted or sent anywhere.
// Regions (Cloudflare regionCode, ISO 3166-2 subdivision): UA 43 Crimea, 40 Sevastopol, 14 Donetsk, 09 Luhansk; RU the same codes as Cloudflare reports them.
export const PROHIBITED_COUNTRIES = new Set(["CN", "CU", "IR", "KP", "SY", "VN"]);
export const PROHIBITED_REGIONS = new Set(["43", "40", "14", "09"]);
export function prohibitedTerritory(cf) {
  const country = cf && typeof cf.country === "string" ? cf.country.toUpperCase() : "";
  if (PROHIBITED_COUNTRIES.has(country)) return true;
  if (country !== "UA" && country !== "RU") return false;
  return typeof cf.regionCode === "string" && PROHIBITED_REGIONS.has(cf.regionCode);
}

export async function tripTime(context) {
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
  const trip = parseTrip(text);
  if (!trip) return empty(400);

  // Europe gate: before the kill switch's database, Turnstile, counting or any outside call. C9 (Legal, Dec 11): an unknown visitor is gated too.
  // Gated: a country in the list above; no cf object; no, empty or non-string country; or Cloudflare's own flag isEUCountry === "1".
  const cf = request.cf;
  const country = cf && typeof cf.country === "string" ? cf.country.toUpperCase() : "";
  if (!country || EUROPE_GATE_COUNTRIES.has(country) || cf.isEUCountry === "1" || prohibitedTerritory(cf)) return handoff("region"); // its own reason: the page shows the manual Google Maps box, not a connection error

  const env = context.env || {};
  if (env.TRIPS_ENABLED !== "true") return handoff("paused"); // kill switch: nothing else runs
  if (trip.viaPlace !== null && env.CAFES_ENABLED !== "true") return handoff("paused"); // the café switch also covers a picked café's place ID: nothing else runs
  const db = env.DB;
  if (!db || !present(env.TURNSTILE_SECRET) || !present(env.IP_HASH_PEPPER) || !present(env.GOOGLE_ROUTES_KEY)) {
    return handoff("unavailable");
  }
  const ip = request.headers.get("cf-connecting-ip");
  if (typeof ip !== "string" || !IP_OK.test(ip)) return handoff("unavailable");

  // Circuit breaker: if Google refused us earlier today, trip times stay off until Pacific midnight (no Turnstile, no count, no call).
  try {
    if (await db.prepare(HALT_READ).bind(pacific(Date.now()).day).first()) return handoff("paused");
  } catch (e) {
    return handoff("unavailable");
  }

  const human = await verifyTurnstile(env.TURNSTILE_SECRET, trip.token, url.hostname);
  if (human !== true) return handoff(human);

  const now = Date.now();
  const p = pacific(now);
  try {
    const vkey = await visitorKey(env.IP_HASH_PEPPER, p.day, ip);
    if (!(await reserve(db, "visitor", vkey, p.day, CAPS.visitor))) return handoff("limit");
    if (p.hour >= 1 && p.hour < 5 && !(await reserve(db, "night", "", p.day, CAPS.night))) return handoff("overnight");
    if (!(await reserve(db, "all", "", p.day, CAPS.day))) return handoff("daily");
  } catch (e) {
    return handoff("unavailable");
  }

  const out = await routes(env.GOOGLE_ROUTES_KEY, trip, now);
  if (out && out.halt) {
    // The alert for the owner: one log line, the status code only (no address, key, visitor code or Google text).
    // (one fixed string per case: the repo's static test allows console.* only with a single string literal)
    if (out.halt === 403) console.error("ALERT breaker open: Google Routes answered 403, trip times off until midnight");
    else if (out.halt === 429) console.error("ALERT breaker open: Google Routes answered 429, trip times off until midnight");
    else console.error("ALERT breaker open: Routes RESOURCE_EXHAUSTED, trip times off until midnight");
    try {
      await db.prepare(HALT_WRITE).bind(p.day).run();
    } catch (e) {
      console.error("ALERT breaker not saved, the next request may call Google again");
    }
    return handoff("paused");
  }
  if (!out) return handoff("unavailable");
  if (out.handoff) return handoff(out.handoff);
  return json(Object.assign({ status: "ok" }, out, { attribution: "Google Maps" }));
}
