import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueryUrl, makePoliteGet, retryDelayMs, selectCandidates } from '../query.js';

test('query URL: index only, status and mime filters, collapse, page size', () => {
  const u = new URL(buildQueryUrl('CC-MAIN-2026-40', 'ON', 1));
  assert.equal(u.origin + u.pathname, 'https://index.commoncrawl.org/CC-MAIN-2026-40-index');
  assert.equal(u.searchParams.get('output'), 'json');
  assert.equal(u.searchParams.get('fl'), 'url,status,mime');
  assert.deepEqual(u.searchParams.getAll('filter').slice(0, 2), ['status:200', 'mime:text/html']);
  assert.equal(u.searchParams.get('collapse'), 'urlkey');
  assert.equal(u.searchParams.get('limit'), '500');
  assert.equal(u.searchParams.get('page'), '1');
});

test('candidates: deny-list applied, race keywords and province required, one URL per domain, URLs only', () => {
  const records = [
    { url: 'https://torontoruns.example.ca/events' },
    { url: 'https://torontoruns.example.ca/register' },
    { url: 'https://www.raceroster.com/events/toronto-marathon' },
    { url: 'https://www.strava.com/clubs/toronto-run' },
    { url: 'https://example.ca/about-toronto' },
    { url: 'https://vancouverrun.example.ca/' },
    { url: '::bad' },
    {},
  ];
  const { counts, seen } = selectCandidates(records, 'ON');
  assert.deepEqual(counts, { raw: 8, race_matching_before_denylist: 4, denied_or_unsafe: 2, after_denylist: 2 });
  assert.deepEqual([...seen.values()], [{ url: 'https://torontoruns.example.ca/events', domain: 'torontoruns.example.ca', province: 'ON' }]);
});

test('m5: candidates keep origin + pathname only (no query, no fragment)', () => {
  const { seen } = selectCandidates([{ url: 'https://torontoruns.example.ca/events?token=abc&email=a@example.org#me' }], 'ON');
  assert.equal([...seen.values()][0].url, 'https://torontoruns.example.ca/events');
});

test('m5 / R15: requests use redirect:error and honour Retry-After', async () => {
  const sleeps = [];
  const calls = [];
  const queue = [new Response('', { status: 429, headers: { 'retry-after': '9' } }), new Response('ok', { status: 200 })];
  const get = makePoliteGet({
    fetchImpl: async (url, init) => { calls.push(init); return queue.shift(); },
    sleepImpl: async (ms) => { sleeps.push(ms); },
    now: () => 1_700_000_000_000,
  });
  const res = await get('https://index.commoncrawl.org/x');
  assert.equal(res.status, 200);
  assert.ok(calls.length === 2 && calls.every((c) => c.redirect === 'error'));
  assert.equal(sleeps[0], 9000); // Retry-After 9 s beats our 2 s backoff
  assert.deepEqual(sleeps.slice(1), [1000]); // then the 1 s gap
});

test('R15: Retry-After parsing, and a very long Retry-After is a hard stop', async () => {
  const now = 1_700_000_000_000;
  assert.equal(retryDelayMs('1', 0, now), 2000);
  assert.equal(retryDelayMs(null, 1, now), 4000);
  assert.equal(retryDelayMs('abc', 0, now), 2000);
  assert.equal(retryDelayMs(new Date(now + 30_000).toUTCString(), 0, now), 30_000);
  const get = makePoliteGet({
    fetchImpl: async () => new Response('', { status: 503, headers: { 'retry-after': '99999' } }),
    sleepImpl: async () => {},
    now: () => now,
  });
  await assert.rejects(get('https://index.commoncrawl.org/x'), /hard stop/);
});
