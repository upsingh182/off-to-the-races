// AM4: freeze the 5b page list at random BEFORE the run. Records the seed and a SHA-256 of the file.
// Usage (from spikes/):
//   node sp2-fetch/freeze-sample.js --input approved-domains.json --demo <url> [--seed N] [--n 20] [--out out/sp2-frozen-sample.json]
// Input (U-approved, hand-made): { "domains": [ { "domain", "approved": true, "terms_url", "terms_date", "pages": [url, ...] } ] }
// Refuses to overwrite an existing frozen file. No network access.
import { createHash, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { staticUrlCheck } from '../shared/net-policy.js';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pool = pages of approved domains with a terms record that pass the static URL checks. Sorted for determinism. */
export function buildPool(input) {
  const pool = [];
  for (const d of input.domains ?? []) {
    if (d.approved !== true || !d.terms_url || !d.terms_date) continue;
    for (const url of d.pages ?? []) if (staticUrlCheck(url).ok) pool.push({ url, domain: new URL(url).hostname });
  }
  return pool.sort((a, b) => (a.url < b.url ? -1 : 1));
}

/** Seeded Fisher-Yates over the sorted pool; same pool + seed gives the same sample. */
export function pickSample(pool, seed, n) {
  const rnd = mulberry32(seed);
  const a = [...pool];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1];
  return o;
}

function main() {
  const o = args(process.argv.slice(2));
  const out = o.out ?? 'out/sp2-frozen-sample.json';
  const n = Number(o.n ?? 20);
  if (!o.input || !o.demo) throw new Error('need --input and --demo');
  if (existsSync(out)) throw new Error(`${out} already exists: the sample is frozen, not redrawn`);
  const pool = buildPool(JSON.parse(readFileSync(o.input, 'utf8')));
  if (pool.length < n) throw new Error(`pool has ${pool.length} approved pages, need at least ${n}`);
  if (!pool.some((p) => p.url === o.demo)) throw new Error('--demo must be an approved page in the input');
  const seed = o.seed !== undefined ? Number(o.seed) : randomInt(1, 2 ** 31);
  const pages = pickSample(pool, seed, n).map((p) => ({ ...p, in_random_sample: true }));
  if (!pages.some((p) => p.url === o.demo)) {
    pages.push({ url: o.demo, domain: new URL(o.demo).hostname, in_random_sample: false }); // demo race: run, but excluded from metrics
  }
  const file = {
    created_at: new Date().toISOString(),
    seed,
    sample_size: n,
    pool_size: pool.length,
    pool_sha256: sha256(pool.map((p) => p.url).join('\n')),
    demo_race: o.demo,
    pages,
  };
  const text = JSON.stringify(file, null, 2) + '\n';
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text, { flag: 'wx' });
  const hash = sha256(text);
  writeFileSync(out + '.sha256', `${hash}  ${out.split('/').pop()}\n`, { flag: 'wx' });
  console.log(`frozen ${pages.length} pages, seed ${seed}\nsha256 ${hash}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
