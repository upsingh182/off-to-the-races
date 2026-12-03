import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPool, pickSample } from '../freeze-sample.js';

const domains = Array.from({ length: 30 }, (_, i) => ({
  domain: `d${i}.example.org`,
  approved: true,
  terms_url: `https://d${i}.example.org/terms`,
  terms_date: '2026-12-01',
  pages: [`https://d${i}.example.org/race`],
}));

test('pool: only approved domains with a terms record, passing URL checks', () => {
  const pool = buildPool({
    domains: [
      ...domains,
      { ...domains[0], domain: 'x.example.org', approved: false, pages: ['https://x.example.org/a'] },
      { ...domains[0], domain: 'y.example.org', terms_url: '', pages: ['https://y.example.org/a'] },
      { ...domains[0], domain: 'raceroster.com', pages: ['https://www.raceroster.com/e/1'] },
      { ...domains[0], domain: 'z.example.org', pages: ['http://127.0.0.1/a', 'ftp://z.example.org/a'] },
    ],
  });
  assert.equal(pool.length, 30);
});

test('sample: seeded, repeatable, no duplicates', () => {
  const pool = buildPool({ domains });
  const a = pickSample(pool, 12345, 20);
  const b = pickSample(pool, 12345, 20);
  const c = pickSample(pool, 54321, 20);
  assert.equal(a.length, 20);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(new Set(a.map((p) => p.url)).size, 20);
});
