// SP1: discover candidate Canadian race-organiser URLs from the Common Crawl URL index (R14: index only,
// page copies are never read). Node built-ins only. Output holds URLs only.
// Usage (from spikes/):  node sp1-cdx/query.js --dry-run        (prints the planned queries, no network)
//                        node sp1-cdx/query.js [--provinces ON,BC,QC] [--max-pages 2] [--out out/sp1-candidates.json]
// R15 / SR-2: one request at a time, >= 1 s apart, backoff on 429/503, stop after 3 failures in a row, <= 1 h total.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { staticUrlCheck, stripUrl, USER_AGENT } from '../shared/net-policy.js';

const COLLINFO = 'https://index.commoncrawl.org/collinfo.json';
const MIN_GAP_MS = 1000;
const MAX_TOTAL_MS = 60 * 60 * 1000;
const RACE = /(race|run|marathon|10k|5k|half|course|courir|trail|ultra|inscription|register|events?)/i;

// Province tag = a city name in the URL. Starter keywords, tune after the first dry run.
export const PROVINCES = {
  ON: 'toronto|ottawa|hamilton|kitchener|waterloo|barrie|guelph|kingston|niagara',
  BC: 'vancouver|victoria|kelowna|whistler|surrey|burnaby',
  QC: 'montreal|quebec|laval|gatineau|sherbrooke',
};

/** One CDX query. The url-regex filter syntax is [verify]; results are re-filtered client-side anyway. */
export function buildQueryUrl(indexId, province, page, limit = 500) {
  const p = new URLSearchParams();
  p.set('url', '*.ca');
  p.set('output', 'json');
  p.set('fl', 'url,status,mime');
  p.append('filter', 'status:200');
  p.append('filter', 'mime:text/html');
  p.append('filter', `url:.*(${PROVINCES[province]}).*`);
  p.set('collapse', 'urlkey');
  p.set('limit', String(limit));
  p.set('page', String(page));
  return `https://index.commoncrawl.org/${indexId}-index?${p}`;
}

/** Deny-list first, then race keywords, then one URL per domain. Pure: records in, candidates and counts out. */
export function selectCandidates(records, province, seen = new Map()) {
  const counts = { raw: 0, race_matching_before_denylist: 0, denied_or_unsafe: 0, after_denylist: 0 };
  for (const r of records) {
    counts.raw++;
    const url = r?.url;
    if (typeof url !== 'string') continue;
    let s0;
    try {
      s0 = new URL(url);
    } catch {
      continue;
    }
    if (!RACE.test(s0.hostname + s0.pathname) || !new RegExp(PROVINCES[province], 'i').test(url)) continue;
    counts.race_matching_before_denylist++;
    const s = staticUrlCheck(url);
    if (!s.ok) {
      counts.denied_or_unsafe++;
      continue;
    }
    counts.after_denylist++;
    // m5: keep origin + pathname only (no query, no fragment)
    if (!seen.has(s.host)) seen.set(s.host, { url: stripUrl(s.url.href), domain: s.host, province });
  }
  return { counts, seen };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MAX_RETRY_AFTER_MS = 5 * 60 * 1000;

/** R15: wait for the larger of our backoff and the server's Retry-After (seconds or HTTP date). */
export function retryDelayMs(retryAfter, attempt, now = Date.now()) {
  const base = 2000 * 2 ** attempt;
  let ra = null;
  const v = String(retryAfter ?? '').trim();
  if (/^\d+$/.test(v)) ra = Number(v) * 1000;
  else if (v && Number.isFinite(Date.parse(v))) ra = Math.max(0, Date.parse(v) - now);
  return ra === null ? base : Math.max(base, ra);
}

export function makePoliteGet({ fetchImpl = (...a) => fetch(...a), sleepImpl = sleep, now = () => Date.now() } = {}) {
  let last = 0;
  let failures = 0;
  const started = now();
  return async function get(url) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (now() - started > MAX_TOTAL_MS) throw new Error('time box of 1 h reached');
      const wait = last + MIN_GAP_MS - now();
      if (wait > 0) await sleepImpl(wait);
      last = now();
      try {
        // m5: redirect:'error', the index host never needs a redirect and we do not follow one unchecked
        const res = await fetchImpl(url, { redirect: 'error', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
        if (res.status === 429 || res.status === 503) {
          failures++;
          if (failures >= 3) throw new Error(`hard stop: ${failures} failures in a row (last ${res.status})`);
          const delay = retryDelayMs(res.headers.get('retry-after'), attempt, now());
          try {
            await res.body?.cancel();
          } catch {}
          if (delay > MAX_RETRY_AFTER_MS) throw new Error('hard stop: Retry-After too long');
          await sleepImpl(delay);
          continue;
        }
        failures = 0;
        return res;
      } catch (e) {
        if (String(e.message).startsWith('hard stop') || String(e.message).startsWith('time box')) throw e;
        failures++;
        if (failures >= 3) throw new Error('hard stop: 3 failures in a row');
        await sleepImpl(2000 * 2 ** attempt);
      }
    }
    throw new Error('hard stop: retries used up');
  };
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') o.dry = true;
    else if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
  }
  return o;
}

async function main() {
  const o = args(process.argv.slice(2));
  const provinces = (o.provinces ?? 'ON,BC,QC').split(',').filter((p) => PROVINCES[p]);
  const maxPages = Number(o['max-pages'] ?? 2);
  const out = o.out ?? 'out/sp1-candidates.json';
  if (o.dry) {
    for (const p of provinces) for (let pg = 0; pg < maxPages; pg++) console.log(buildQueryUrl('CC-MAIN-YYYY-WW', p, pg));
    return;
  }
  const get = makePoliteGet();
  const info = await (await get(COLLINFO)).json();
  const indexId = info[0].id; // newest first
  const seen = new Map();
  const total = { raw: 0, race_matching_before_denylist: 0, denied_or_unsafe: 0, after_denylist: 0 };
  for (const p of provinces) {
    for (let pg = 0; pg < maxPages; pg++) {
      const res = await get(buildQueryUrl(indexId, p, pg));
      if (!res.ok) {
        if (pg > 0 && (res.status === 400 || res.status === 404)) break; // past the last page
        throw new Error(`CDX returned ${res.status}`);
      }
      const records = (await res.text()).split('\n').filter(Boolean).map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      }).filter(Boolean);
      if (!records.length) break;
      const { counts } = selectCandidates(records, p, seen);
      for (const k of Object.keys(total)) total[k] += counts[k];
    }
  }
  const candidates = [...seen.values()];
  const result = {
    created_at: new Date().toISOString(),
    index: indexId,
    user_agent: USER_AGENT,
    counts: { ...total, domains_after_dedupe: candidates.length },
    candidates,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(result.counts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(String(e.message));
    process.exit(1);
  });
}
