// Reads Google's Nearby Search answer into the one shape the page shows. Nothing here is logged, cached or stored (C12, C14).
//   C5   every place Google returned is kept, in Google's order: nothing is filtered, sorted, cut or hidden. "Closed at race time" is a
//        label (state), never a removal. More places than the largest count we could ever ask for fails closed instead of being cut.
//   C6   no distance or walking time is worked out here (the field mask has no location, so none could be).
//   C7   open / closed / unknown at the race's own start time, from Google's hours: currentOpeningHours when the race date is inside its
//        7-day window, else regularOpeningHours; no hours (or hours we cannot read) is "unknown". Never a guess.
//   S1   each place keeps its place ID (the one Places value we may keep); no location is requested, so none can be kept.
//   C17  third-party attributions Google sends are kept, with a link only when it is a plain https link.
// Text is passed through unchanged except that runs of whitespace become one space (Google's names are not edited). Text with "<", ">" or a
// control character, or over the length limit, refuses the whole answer: the visitor gets the Google Maps fallback. The page shows text only.
import { MAX_RESULTS, PLACE_ID } from "./cafes-request.js";

export const MAX_PLACES = 20; // Legal C5: never more than 20 are asked for
export const MAX_NAME = 120;
export const MAX_ADDRESS = 160;
export const MAX_HOURS_LINE = 80;
export const MAX_ATTRIBUTIONS = 5;
const REFUSED_CHARS = /[<>\u0000-\u0008\u000e-\u001f\u007f-\u009f\u2028\u2029]/;
const BAD = Symbol("refused");
const WHITESPACE = /\s+/g;
const HTTPS = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._~!$&()*+,;=:@%/?-]*)?$/;
// Where Google's own place links point. Anything else is refused, so a hostile answer cannot send a visitor elsewhere.
export const MAPS_HOSTS = ["maps.google.com", "www.google.com", "google.com", "maps.app.goo.gl", "goo.gl"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// null = missing, blank or not text; BAD = present but refused.
function text(v, max) {
  if (typeof v !== "string") return null;
  if (REFUSED_CHARS.test(v)) return BAD;
  const t = v.replace(WHITESPACE, " ").trim();
  if (t.length === 0) return null;
  return Array.from(t).length > max ? BAD : t;
}

function link(v, hosts) {
  if (typeof v !== "string" || v.length > 300 || !HTTPS.test(v)) return null;
  let u;
  try {
    u = new URL(v);
  } catch (e) {
    return null;
  }
  if (u.username || u.password) return null;
  if (hosts && hosts.indexOf(u.hostname) === -1) return null;
  return v;
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const MIN = 60000;
const DAY = 1440;

// "H:MM AM" and "YYYY-MM-DD" of the race: server-side table values, but checked anyway.
function raceInstant(date, start) {
  const t = /^(1[0-2]|[1-9]):([0-5][0-9]) (AM|PM)$/.exec(start || "");
  const d = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(date || "");
  if (!t || !d) return null;
  const hour = (Number(t[1]) % 12) + (t[3] === "PM" ? 12 : 0);
  const y = Number(d[1]), m = Number(d[2]), dd = Number(d[3]);
  return { y, m, d: dd, minute: hour * 60 + Number(t[2]), weekday: new Date(Date.UTC(y, m - 1, dd)).getUTCDay(), midnight: Date.UTC(y, m - 1, dd) / MIN };
}

function point(p, dated) {
  if (!isObj(p) || !int(p.hour, 0, 24) || !int(p.minute, 0, 59)) return null;
  if (!dated) return int(p.day, 0, 6) ? { day: p.day, hour: p.hour, minute: p.minute } : null;
  const dt = p.date;
  if (!isObj(dt) || !int(dt.year, 2000, 2100) || !int(dt.month, 1, 12) || !int(dt.day, 1, 31)) return null;
  return { at: Date.UTC(dt.year, dt.month - 1, dt.day, p.hour, p.minute) / MIN, dayStart: Date.UTC(dt.year, dt.month - 1, dt.day) / MIN };
}

// true / false / null (cannot tell) from the weekly pattern.
function regularOpen(periods, race) {
  if (!Array.isArray(periods) || periods.length === 0 || periods.length > 40) return null;
  const t = race.weekday * DAY + race.minute;
  let open = false;
  for (const p of periods) {
    if (!isObj(p)) return null;
    const o = point(p.open, false);
    if (!o) return null;
    if (p.close === undefined) { open = true; continue; } // open at one point and never closes: Google's way of saying 24 hours
    const c = point(p.close, false);
    if (!c) return null;
    const os = o.day * DAY + o.hour * 60 + o.minute;
    let ce = c.day * DAY + c.hour * 60 + c.minute;
    if (ce <= os) ce += 7 * DAY;
    if ((os <= t && t < ce) || (os <= t + 7 * DAY && t + 7 * DAY < ce)) open = true;
  }
  return open;
}

// { inWindow, open }: the 7 days starting at the earliest date Google lists.
function currentOpen(periods, race) {
  if (!Array.isArray(periods) || periods.length === 0 || periods.length > 40) return null;
  const spans = [];
  let first = Infinity;
  for (const p of periods) {
    if (!isObj(p)) return null;
    const o = point(p.open, true);
    const c = point(p.close, true);
    if (!o || !c) return null;
    spans.push([o.at, c.at]);
    first = Math.min(first, o.dayStart);
  }
  if (race.midnight < first || race.midnight >= first + 7 * DAY) return { inWindow: false, open: null };
  const t = race.midnight + race.minute;
  return { inWindow: true, open: spans.some((s) => s[0] <= t && t < s[1]) };
}

// The hours lines Google wrote (for "view the hours" on tap). null when missing; BAD when refused.
function hoursLines(h) {
  if (!isObj(h) || h.weekdayDescriptions === undefined) return null;
  const list = h.weekdayDescriptions;
  if (!Array.isArray(list) || list.length > 7) return BAD;
  const out = [];
  for (const l of list) {
    const t = text(l, MAX_HOURS_LINE);
    if (t === BAD) return BAD;
    if (t) out.push(t);
  }
  return out.length ? out : null;
}

// { state: "open" | "closed" | "unknown", kind: "current" | "regular" | null, lines } or BAD.
export function hoursState(place, date, start) {
  const race = raceInstant(date, start);
  const cur = isObj(place.currentOpeningHours) ? place.currentOpeningHours : null;
  const reg = isObj(place.regularOpeningHours) ? place.regularOpeningHours : null;
  const none = { state: "unknown", kind: null, lines: null };
  if (!race) return none;
  const c = cur ? currentOpen(cur.periods, race) : null;
  if (c && c.inWindow) {
    const lines = hoursLines(cur);
    if (lines === BAD) return BAD;
    return { state: c.open ? "open" : "closed", kind: "current", lines };
  }
  const r = reg ? regularOpen(reg.periods, race) : null;
  if (r === null) return none;
  const lines = hoursLines(reg);
  if (lines === BAD) return BAD;
  return { state: r ? "open" : "closed", kind: "regular", lines };
}

function attributions(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_ATTRIBUTIONS) return null;
  const out = [];
  for (const a of list) {
    if (!isObj(a)) continue;
    const name = text(a.provider, 80);
    if (name === BAD) return null;
    if (!name) continue;
    const uri = link(a.providerUri, null);
    out.push(uri ? { name, uri } : { name });
  }
  return out;
}

// Returns the list of places (possibly empty) or null when the answer is not usable (the caller sends the fallback).
export function readPlaces(json, date, start) {
  if (!isObj(json)) return null;
  const raw = json.places === undefined ? [] : json.places;
  if (!Array.isArray(raw) || raw.length > Math.max(MAX_PLACES, MAX_RESULTS)) return null;
  const out = [];
  for (const p of raw) {
    if (!isObj(p)) return null;
    const name = isObj(p.displayName) ? text(p.displayName.text, MAX_NAME) : null;
    if (!name || name === BAD) return null;
    // S1/S7: every place is pickable, so every place needs a usable ID. One without a valid ID refuses the whole answer (the fallback), never a half list.
    if (typeof p.id !== "string" || !PLACE_ID.test(p.id)) return null;
    const address = p.formattedAddress === undefined ? null : text(p.formattedAddress, MAX_ADDRESS);
    if (address === BAD) return null;
    const mapsUri = link(p.googleMapsUri, MAPS_HOSTS);
    if (!mapsUri) return null;
    const hours = hoursState(p, date, start);
    if (hours === BAD) return null;
    const attrs = attributions(p.attributions);
    if (attrs === null) return null;
    const one = { id: p.id, name, mapsUri, state: hours.state };
    if (address) one.address = address;
    if (hours.kind) { one.hoursKind = hours.kind; if (hours.lines) one.hours = hours.lines; }
    if (attrs.length) one.attributions = attrs;
    out.push(one);
  }
  return out;
}
