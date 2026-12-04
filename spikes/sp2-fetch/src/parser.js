// Facts from one page: schema.org (JSON-LD, microdata) plus the strict text reader, then the status rules.
// Output holds normalised values, reason codes and hashes only: never page text, never person names (R23).
// Only code sets status (R20). Status rules follow R27 (see resolveFact).
import { pageToText, sha256Hex } from '../../shared/page-to-text.js';
import { fold, labelledSegments, readDate, readStartTime, validDate } from './dates.js';

const KINDS = ['date', 'start_time', 'location'];

// ---------- schema.org ----------
function* walk(x) {
  if (Array.isArray(x)) for (const i of x) yield* walk(i);
  else if (x && typeof x === 'object') {
    yield x;
    if (x['@graph']) yield* walk(x['@graph']);
  }
}
const isEvent = (n) => [].concat(n['@type'] ?? []).some((t) => typeof t === 'string' && /(^|\/)\w*Event$/.test(t));

function locationText(l) {
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.length === 1 ? locationText(l[0]) : null;
  if (l && typeof l === 'object') {
    if (typeof l.name === 'string') return l.name;
    const a = l.address;
    if (typeof a === 'string') return a;
    if (a && typeof a.addressLocality === 'string') return a.addressLocality;
  }
  return null;
}

const cleanLoc = (s) => {
  const v = typeof s === 'string' ? s.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
  return v.length >= 3 && v.length <= 80 ? v : null;
};

/** startDate string to normalised { date, time }. A midnight time is treated as "no time given". */
export function isoParts(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(s ?? '').trim());
  if (!m) return { date: null, time: null };
  const date = validDate(+m[1], +m[2], +m[3]);
  let time = null;
  if (m[4] !== undefined && +m[4] < 24 && +m[5] < 60 && !(+m[4] === 0 && +m[5] === 0)) time = `${m[4]}:${m[5]}`;
  return { date, time };
}

/** structured = { jsonLd: string[], microdata: [{prop, value}] } from extract-structured.js. */
export function schemaFacts(structured) {
  const none = { found: false, date: null, start_time: null, location: null };
  const events = [];
  for (const block of structured?.jsonLd ?? []) {
    let json;
    try {
      json = JSON.parse(block);
    } catch {
      continue;
    }
    for (const n of walk(json)) if (isEvent(n)) events.push(n);
  }
  if (events.length > 1) return { ...none, found: true }; // several events: ambiguous, nothing is read
  if (events.length === 1) {
    const { date, time } = isoParts(events[0].startDate);
    return { found: true, date, start_time: time, location: cleanLoc(locationText(events[0].location)) };
  }
  const md = structured?.microdata ?? [];
  const starts = [...new Set(md.filter((e) => e.prop === 'startDate').map((e) => e.value.trim()))];
  if (!starts.length) return none;
  if (starts.length > 1) return { ...none, found: true };
  const loc = md.find((e) => e.prop === 'location' && e.value.trim()) ?? md.find((e) => e.prop === 'addressLocality');
  const { date, time } = isoParts(starts[0]);
  return { found: true, date, start_time: time, location: cleanLoc(loc?.value) };
}

// ---------- visible-text location ----------
const LOC_LABEL = /\b(start location|race location|meeting point|location|venue|lieu de depart|lieu|endroit)\b\s*[:\-–]?/;
export function readLocation(text) {
  const vals = [];
  for (const seg of labelledSegments(text, LOC_LABEL, { needsDigits: false })) {
    const v = seg.replace(/^[\s:\-–]+/, '').replace(/[\s.,;]+$/, '');
    if (!v || /@|https?:|www\.|\d{3}[ -.]?\d{3}[ -.]?\d{4}/.test(v)) continue;
    if (v.length < 3) continue;
    if (v.length > 80) return { status: 'ambiguous', reason: 'too_long' };
    vals.push(v);
  }
  const distinct = [...new Map(vals.map((v) => [key(v), v])).values()];
  if (distinct.length > 1) return { status: 'ambiguous', reason: 'multiple_values' };
  return distinct.length ? { status: 'ok', value: distinct[0] } : { status: 'none' };
}

const key = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
const locMatch = (a, b) => {
  const x = key(a);
  const y = key(b);
  return x.length >= 3 && y.length >= 3 && (x === y || x.includes(y) || y.includes(x));
};

// ---------- status rules (R20, R27) ----------
/**
 * schemaVal: normalised schema.org value or null. textRes: result of the visible-text reader.
 * otherVal: value from a second organiser source or null.
 * confirmed   = schema value matches the visible text, or two organiser sources agree
 * unconfirmed = read by code from the visible text of one organiser page
 * unknown     = unreadable, ambiguous, or disagreeing. Invisible markup alone never confirms.
 */
export function resolveFact(kind, schemaVal, textRes, otherVal = null) {
  const same = kind === 'location' ? locMatch : (a, b) => a === b;
  if (textRes.status === 'ambiguous') return { status: 'unknown', value: null, reason: 'ambiguous_text' };
  const tv = textRes.status === 'ok' ? textRes.value : null;
  if (schemaVal && tv) {
    return same(schemaVal, tv)
      ? { status: 'confirmed', value: tv, reason: 'schema_matches_text' }
      : { status: 'unknown', value: null, reason: 'schema_text_mismatch' };
  }
  if (tv) {
    if (otherVal == null) return { status: 'unconfirmed', value: tv, reason: 'text_one_source' };
    return same(tv, otherVal)
      ? { status: 'confirmed', value: tv, reason: 'two_sources_agree' }
      : { status: 'unknown', value: null, reason: 'sources_disagree' };
  }
  if (schemaVal) {
    return otherVal != null && same(schemaVal, otherVal)
      ? { status: 'confirmed', value: schemaVal, reason: 'two_sources_agree' }
      : { status: 'unknown', value: null, reason: 'schema_only_not_visible' };
  }
  return { status: 'unknown', value: null, reason: 'not_found' };
}

/**
 * Whole-page analysis. `other` optionally carries values from a second organiser source: { date, start_time, location }.
 */
export async function analyse({ html, sourceUrl, checkedAt, structured, other = {} }) {
  const text = pageToText(html);
  const textHash = await sha256Hex(text);
  const s = schemaFacts(structured);
  const t = { date: readDate(text), start_time: readStartTime(text), location: readLocation(text) };
  // A schema.org location counts as matching if the visible text contains it.
  if (s.location && t.location.status === 'none' && key(text).includes(key(s.location))) {
    t.location = { status: 'ok', value: s.location };
  }
  const facts = {};
  for (const k of KINDS) {
    facts[k] = { ...resolveFact(k, s[k], t[k], other[k] ?? null), source_url: sourceUrl, checked_at: checkedAt, text_hash: textHash };
  }
  return { text_hash: textHash, text_chars: text.length, schema_event_found: s.found, facts };
}
