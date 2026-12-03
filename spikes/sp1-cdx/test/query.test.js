import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueryUrl, selectCandidates } from '../query.js';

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
