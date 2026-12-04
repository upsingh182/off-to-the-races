// Strict EN/FR date and start-time reader, plain JS, no dependencies.
// Reads only text that follows a label word (or sits on the next line). Anything unclear is "ambiguous":
// no year, ranges, two different values, numeric dd/mm vs mm/dd, 9:30 without am/pm. No guessing.
// Results: { status: 'ok', value } | { status: 'none' } | { status: 'ambiguous', reason }

export const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const MONTHS = {};
['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].forEach(
  (m, i) => (MONTHS[m] = i + 1),
);
['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'].forEach(
  (m, i) => (MONTHS[m] = i + 1),
);
Object.assign(MONTHS, { jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12, janv: 1, fevr: 2, avr: 4, juil: 7 });

const MON = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const D = '(\\d{1,2})(?:st|nd|rd|th|er)?';
const SEP = '(?:-|–|—|to|au|et|and|&)';
const RE_MDY = new RegExp(`\\b(${MON})\\.?\\s+${D}\\s*,?\\s*(\\d{4})\\b`, 'g');
const RE_DMY = new RegExp(`\\b${D}\\s+(?:de\\s+)?(${MON})\\.?\\s*,?\\s*(\\d{4})\\b`, 'g');
const RE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const RE_MD_ANY = new RegExp(`\\b(?:${MON})\\.?\\s+\\d{1,2}(?:st|nd|rd|th|er)?\\b`, 'g');
const RE_DM_ANY = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th|er)?\\s+(?:de\\s+)?(?:${MON})\\b`, 'g');
const RE_RANGE_DM = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th|er)?\\s*${SEP}\\s*\\d{1,2}(?:st|nd|rd|th|er)?\\s+(?:de\\s+)?(?:${MON})\\b`);
const RE_RANGE_MD = new RegExp(`\\b(?:${MON})\\.?\\s+\\d{1,2}(?:st|nd|rd|th|er)?\\s*${SEP}\\s*\\d{1,2}\\b`);
const RE_NUMERIC = /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/;

const pad = (n) => String(n).padStart(2, '0');

/** Returns 'YYYY-MM-DD' for a real calendar date, else null. */
export function validDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2100 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseDateSegment(segment) {
  const t = fold(segment);
  if (RE_NUMERIC.test(t)) return { status: 'ambiguous', reason: 'numeric_date' };
  if (RE_RANGE_DM.test(t) || RE_RANGE_MD.test(t)) return { status: 'ambiguous', reason: 'range' };
  const found = [];
  let bad = false;
  const take = (y, mo, d) => {
    const v = validDate(+y, +mo, +d);
    if (v) found.push(v);
    else bad = true;
  };
  for (const m of t.matchAll(RE_MDY)) take(m[3], MONTHS[m[1]], m[2]);
  for (const m of t.matchAll(RE_DMY)) take(m[3], MONTHS[m[2]], m[1]);
  for (const m of t.matchAll(RE_ISO)) take(m[1], m[2], m[3]);
  if (bad) return { status: 'ambiguous', reason: 'invalid_date' };
  const mentions = (t.match(RE_MD_ANY) ?? []).length + (t.match(RE_DM_ANY) ?? []).length;
  const complete = [...t.matchAll(RE_MDY)].length + [...t.matchAll(RE_DMY)].length;
  if (mentions > complete) return { status: 'ambiguous', reason: 'no_year' };
  const distinct = [...new Set(found)];
  if (distinct.length > 1) return { status: 'ambiguous', reason: 'multiple_dates' };
  return distinct.length ? { status: 'ok', value: distinct[0] } : { status: 'none' };
}

export function parseTimeSegment(segment) {
  let t = fold(segment).replace(/\b([ap])\.\s?m\.?/g, '$1m');
  const found = [];
  let bad = null;
  const add = (h, m) => found.push(`${pad(h)}:${pad(m)}`);
  // 12-hour with am/pm
  t = t.replace(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/g, (_, h, m, ap) => {
    h = +h;
    m = m === undefined ? 0 : +m;
    if (h < 1 || h > 12 || m > 59) bad = 'invalid_time';
    else add(ap === 'am' ? h % 12 : (h % 12) + 12, m);
    return ' ';
  });
  // French style 9 h 30, 8h, 13h00 (24-hour)
  t = t.replace(/\b(\d{1,2})\s*h\s*(\d{2})?\b/g, (_, h, m) => {
    h = +h;
    m = m === undefined ? 0 : +m;
    if (h > 23 || m > 59) bad = 'invalid_time';
    else add(h, m);
    return ' ';
  });
  // Bare 24-hour: only with a leading zero or hour >= 13; otherwise 9:30 could be am or pm
  t = t.replace(/\b(\d{1,2}):(\d{2})\b/g, (_, hs, ms) => {
    const h = +hs;
    const m = +ms;
    if (h > 23 || m > 59) bad = 'invalid_time';
    else if (hs.length === 2 && (hs[0] === '0' || h >= 13)) add(h, m);
    else bad = 'ambiguous_am_pm';
    return ' ';
  });
  if (bad) return { status: 'ambiguous', reason: bad };
  const distinct = [...new Set(found)];
  if (distinct.length > 1) return { status: 'ambiguous', reason: 'multiple_times' };
  return distinct.length ? { status: 'ok', value: distinct[0] } : { status: 'none' };
}

/** Segments following a label: rest of the line, or the next line when the rest has no digits. */
export function labelledSegments(text, labelRe, { needsDigits = true, maxIndex = 25 } = {}) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    const m = labelRe.exec(fold(line));
    if (!m || m.index > maxIndex) return;
    let seg = line.slice(m.index + m[0].length);
    if (needsDigits && !/\d/.test(seg) && lines[i + 1]) seg = lines[i + 1];
    else if (!needsDigits && !seg.replace(/[:\-–\s]/g, '') && lines[i + 1]) seg = lines[i + 1];
    out.push(seg);
  });
  return out;
}

function combine(results) {
  const amb = results.find((r) => r.status === 'ambiguous');
  if (amb) return amb;
  const vals = [...new Set(results.filter((r) => r.status === 'ok').map((r) => r.value))];
  if (vals.length > 1) return { status: 'ambiguous', reason: 'multiple_values' };
  return vals.length ? { status: 'ok', value: vals[0] } : { status: 'none' };
}

const DATE_LABEL = /\b(race date|event date|date de la course|jour de la course|course le|date|when|quand)\b\s*[:\-–]?/;
const TIME_LABEL = /\b(heure de depart|heure du depart|start time|race start|gun time|starts?|depart|debut|heure)\b\s*[:\-–]?/;

export const readDate = (text) => combine(labelledSegments(text, DATE_LABEL).map(parseDateSegment));
export const readStartTime = (text) => combine(labelledSegments(text, TIME_LABEL).map(parseTimeSegment));
