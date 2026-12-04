import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAndAnalyse } from '../src/pipeline.js';
import { extractStructuredLite, html, makeFetch, makeResolve, robotsTxt } from './helpers.js';

// SR-7 / R23: results hold counts, statuses, normalised values, URLs, dates and hashes. No page copies, no person names.
const NAME = 'Jane Q. Testrunner';
const PAGE = `<html><head><title>${NAME} Memorial Run</title>
<script type="application/ld+json">{"@type":"SportsEvent","name":"Example 10K","startDate":"2027-05-16T09:30:00-04:00",
"location":{"name":"Riverside Park"},"organizer":{"@type":"Person","name":"${NAME}","email":"jane@example.org"},
"performer":{"@type":"Person","name":"${NAME}"}}</script></head>
<body><h1>Example 10K</h1>
<p>Race director: ${NAME}, jane@example.org, 555-123-4567</p>
<dl><dt>Date</dt><dd>May 16, 2027</dd><dt>Start time</dt><dd>9:30 am</dd><dt>Location</dt><dd>Riverside Park</dd></dl>
<!-- ${NAME} --><div hidden>${NAME}</div></body></html>`;

test('planted person name, email and phone never appear in the output', async () => {
  const fetchImpl = makeFetch({ 'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow:\n'), 'https://example.org/race': html(PAGE) });
  const r = await fetchAndAnalyse('https://example.org/race', { fetchImpl, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.equal(r.ok, true);
  assert.equal(r.facts.date.status, 'confirmed');
  const out = JSON.stringify(r);
  for (const needle of ['Jane', 'Testrunner', 'jane@', '555-123', 'Memorial']) assert.ok(!out.includes(needle), `${needle} leaked`);
});

test('output has only the allowed keys', async () => {
  const fetchImpl = makeFetch({ 'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow:\n'), 'https://example.org/race': html(PAGE) });
  const r = await fetchAndAnalyse('https://example.org/race', { fetchImpl, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.deepEqual(
    Object.keys(r).sort(),
    ['blocked_by_site', 'bytes', 'checked_at', 'domain', 'facts', 'hops', 'ok', 'robots', 'schema_event_found', 'status_class', 'text_hash', 'token_estimate'],
  );
  for (const f of Object.values(r.facts)) {
    assert.deepEqual(Object.keys(f).sort(), ['checked_at', 'reason', 'source_url', 'status', 'text_hash', 'value']);
  }
});

test('failure results carry reason codes only', async () => {
  const fetchImpl = makeFetch({ 'https://example.org/robots.txt': robotsTxt('', 503) });
  const r = await fetchAndAnalyse('https://example.org/race', { fetchImpl, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.equal(r.ok, false);
  assert.ok(!('facts' in r) && !('text_hash' in r));
});

test('m5: source_url keeps origin + pathname only (no query, no fragment)', async () => {
  const fetchImpl = makeFetch({
    'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow:\n'),
    'https://example.org/race?token=SECRET123&email=a@example.org#frag': html(PAGE),
  });
  const r = await fetchAndAnalyse('https://example.org/race?token=SECRET123&email=a@example.org#frag', { fetchImpl, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.equal(r.ok, true);
  for (const f of Object.values(r.facts)) assert.equal(f.source_url, 'https://example.org/race');
  assert.ok(!JSON.stringify(r).includes('SECRET123'));
});
