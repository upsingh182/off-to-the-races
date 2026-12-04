// Runs the frozen page list through the LOCAL fetcher Worker, one page at a time, >= 5 s between
// requests to the same domain. Writes results only (no page text). Usage (from spikes/):
//   node sp2-fetch/run-frozen.js [--frozen out/sp2-frozen-sample.json] [--out out/sp2-results.json]
// Start the Worker first: npm run sp2:dev
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CLIENT_HEADERS } from './src/handler.js';
import { stripUrl } from '../shared/net-policy.js';

const o = {};
for (let i = 2; i < process.argv.length; i += 2) o[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const frozenPath = o.frozen ?? 'out/sp2-frozen-sample.json';
const outPath = o.out ?? 'out/sp2-results.json';

const text = readFileSync(frozenPath, 'utf8');
const expected = readFileSync(frozenPath + '.sha256', 'utf8').split(/\s+/)[0];
if (createHash('sha256').update(text).digest('hex') !== expected) throw new Error('frozen file changed since it was frozen');
const frozen = JSON.parse(text);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const last = new Map();
const results = [];
for (const p of frozen.pages) {
  const wait = (last.get(p.domain) ?? 0) + 5500 - Date.now();
  if (wait > 0) await sleep(wait);
  last.set(p.domain, Date.now());
  let r;
  try {
    const res = await fetch('http://127.0.0.1:8787/fetch', { method: 'POST', headers: CLIENT_HEADERS, body: JSON.stringify({ url: p.url }) });
    r = await res.json();
  } catch {
    r = { ok: false, reason: 'worker_unreachable' };
  }
  last.set(p.domain, Date.now());
  results.push({ url: stripUrl(p.url) ?? null, // m5 in_random_sample: p.in_random_sample, ...r });
  console.log(p.domain, r.ok ? 'ok' : `fail:${r.reason}`);
}

const m = results.filter((r) => r.in_random_sample);
const share = (f) => (m.length ? +(m.filter(f).length / m.length).toFixed(2) : 0);
const known = (r, k) => r.ok && r.facts[k].status !== 'unknown';
const summary = {
  frozen_sha256: expected,
  seed: frozen.seed,
  pages: m.length,
  block_rate: share((r) => r.blocked_by_site),
  robots_blocked: share((r) => r.robots?.allowed === false),
  fetched_ok: share((r) => r.ok),
  schema_event_share: share((r) => r.ok && r.schema_event_found),
  date_time_location_share: share((r) => known(r, 'date') && known(r, 'start_time') && known(r, 'location')),
  confirmed_share: share((r) => r.ok && Object.values(r.facts).every((f) => f.status === 'confirmed')),
  median_token_estimate: (() => {
    const t = m.filter((r) => r.ok).map((r) => r.token_estimate).sort((a, b) => a - b);
    return t.length ? t[Math.floor(t.length / 2)] : null;
  })(),
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2) + '\n');
console.log(summary);
