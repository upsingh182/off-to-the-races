import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, resolveFact, schemaFacts } from '../src/parser.js';
import { extractStructuredLite } from './helpers.js';

const LD = (extra = {}) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: 'Example 10K',
    startDate: '2027-05-16T09:30:00-04:00',
    location: { '@type': 'Place', name: 'Riverside Park' },
    ...extra,
  })}</script>`;
const page = (body, head = '') => `<html><head><title>x</title>${head}</head><body>${body}</body></html>`;
const VISIBLE = '<dl><dt>Date</dt><dd>Sunday, May 16, 2027</dd><dt>Start time</dt><dd>9:30 am</dd><dt>Location</dt><dd>Riverside Park, Exampleton</dd></dl>';
const run = (html, other) =>
  analyse({ html, sourceUrl: 'https://example.org/race', checkedAt: '2026-12-03', structured: extractStructuredLite(html), other });
const statuses = (r) => Object.fromEntries(Object.entries(r.facts).map(([k, f]) => [k, f.status]));

test('confirmed: schema.org matches the visible text', async () => {
  const r = await run(page(VISIBLE, LD()));
  assert.deepEqual(statuses(r), { date: 'confirmed', start_time: 'confirmed', location: 'confirmed' });
  assert.equal(r.facts.date.value, '2027-05-16');
  assert.equal(r.facts.start_time.value, '09:30');
  assert.equal(r.facts.date.source_url, 'https://example.org/race');
  assert.equal(r.facts.date.checked_at, '2026-12-03');
  assert.match(r.facts.date.text_hash, /^[0-9a-f]{64}$/);
});

test('unconfirmed: read from visible text of one page, no schema.org', async () => {
  const r = await run(page(VISIBLE));
  assert.deepEqual(statuses(r), { date: 'unconfirmed', start_time: 'unconfirmed', location: 'unconfirmed' });
  assert.equal(r.facts.location.value, 'Riverside Park, Exampleton');
});

test('unknown: schema.org says one thing, visible text another', async () => {
  const r = await run(page('<p>Date: May 23, 2027</p><p>Start: 10:00 am</p>', LD()));
  assert.equal(r.facts.date.status, 'unknown');
  assert.equal(r.facts.date.reason, 'schema_text_mismatch');
  assert.equal(r.facts.date.value, null);
  assert.equal(r.facts.start_time.status, 'unknown');
});

test('unknown: invisible markup alone never confirms (R27)', async () => {
  const r = await run(page('<p>Details coming soon.</p>', LD()));
  assert.deepEqual(statuses(r), { date: 'unknown', start_time: 'unknown', location: 'unknown' });
  assert.equal(r.facts.date.reason, 'schema_only_not_visible');
});

test('unknown: text that is only present in hidden elements does not count as visible', async () => {
  const hidden = '<div style="display:none">Date: May 16, 2027 Start: 9:30 am</div><div hidden><p>Date: May 16, 2027</p></div><span aria-hidden="true">Date: May 16, 2027</span>';
  const r = await run(page(hidden, LD()));
  assert.equal(r.facts.date.status, 'unknown');
  assert.equal(r.facts.date.reason, 'schema_only_not_visible');
});

test('unknown: ambiguous visible text, even when schema.org matches one candidate', async () => {
  const r = await run(page('<p>Date: May 16, 2027 or May 23, 2027</p><p>Start: 9:30</p>', LD()));
  assert.equal(r.facts.date.status, 'unknown');
  assert.equal(r.facts.date.reason, 'ambiguous_text');
  assert.equal(r.facts.start_time.status, 'unknown');
});

test('unknown: nothing readable', async () => {
  const r = await run(page('<p>Welcome to our club.</p>'));
  assert.deepEqual(statuses(r), { date: 'unknown', start_time: 'unknown', location: 'unknown' });
  assert.equal(r.schema_event_found, false);
});

test('two organiser sources agree: confirmed; disagree: unknown', () => {
  assert.equal(resolveFact('date', null, { status: 'ok', value: '2027-05-16' }, '2027-05-16').status, 'confirmed');
  assert.equal(resolveFact('date', null, { status: 'ok', value: '2027-05-16' }, '2027-05-23').status, 'unknown');
  assert.equal(resolveFact('date', '2027-05-16', { status: 'none' }, '2027-05-16').status, 'confirmed');
  assert.equal(resolveFact('date', '2027-05-16', { status: 'none' }, '2027-05-23').status, 'unknown');
  assert.equal(resolveFact('date', '2027-05-16', { status: 'ambiguous', reason: 'range' }, '2027-05-16').status, 'unknown');
  assert.equal(resolveFact('date', null, { status: 'ok', value: '2027-05-16' }).status, 'unconfirmed');
  assert.equal(resolveFact('date', null, { status: 'none' }).status, 'unknown');
});

test('analyse uses a second source when given', async () => {
  const r = await run(page('<p>Date: May 16, 2027</p>'), { date: '2027-05-16' });
  assert.equal(r.facts.date.status, 'confirmed');
  assert.equal(r.facts.date.reason, 'two_sources_agree');
});

test('schema.org: several events or bad JSON read nothing', () => {
  const two = { jsonLd: ['{"@graph":[{"@type":"Event","startDate":"2027-05-16"},{"@type":"Event","startDate":"2027-05-23"}]}'], microdata: [] };
  assert.equal(schemaFacts(two).date, null);
  assert.equal(schemaFacts({ jsonLd: ['{not json'], microdata: [] }).found, false);
  const md = { jsonLd: [], microdata: [{ prop: 'startDate', value: '2027-05-16T08:00:00' }, { prop: 'location', value: 'Riverside Park' }] };
  const s = schemaFacts(md);
  assert.deepEqual([s.date, s.start_time, s.location], ['2027-05-16', '08:00', 'Riverside Park']);
  assert.equal(schemaFacts({ jsonLd: ['{"@type":"Event","startDate":"2027-05-16T00:00:00"}'], microdata: [] }).start_time, null, 'midnight = no time given');
});
