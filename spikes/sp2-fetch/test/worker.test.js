import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIENT_HEADERS, createHandler } from '../src/handler.js';
import { DomainLimiter } from '../../shared/safe-fetch.js';
import { extractStructuredLite, html, makeFetch, makeResolve, robotsTxt } from './helpers.js';

// R24 / SR-7 / m1: guards on the local fetcher. The handler is the real one; only the runtime pieces are stubbed.
const SECRET_TEXT = 'ZZ-UNIQUE-PAGE-TEXT-ZZ';
const PAGE = html(`<html><body><p>${SECRET_TEXT}</p><dl><dt>Date</dt><dd>May 16, 2027</dd></dl></body></html>`);

function setup() {
  const fetchImpl = makeFetch({
    'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow:\n'),
    'https://example.org/race': PAGE,
  });
  const limiter = new DomainLimiter({ minGapMs: 5000, sleep: async () => {} });
  const handle = createHandler({ extractStructured: extractStructuredLite, fetchImpl, resolve: makeResolve(), limiter });
  return { handle, fetchImpl };
}

/** Minimal request: the handler only reads url, method, headers.get and text(). Avoids runtime limits on forbidden header names. */
function req({ method = 'POST', url = 'http://127.0.0.1:8787/fetch', headers = CLIENT_HEADERS, body } = {}) {
  const raw = body === undefined ? JSON.stringify({ url: 'https://example.org/race' }) : body;
  return { method, url, headers: new Headers(headers), text: async () => raw };
}
const status = async (handle, r) => (await handle(r)).status;

test('runner headers are exactly content-type JSON and x-otr-spike: 1 (run-frozen.js sends CLIENT_HEADERS)', () => {
  assert.deepEqual(CLIENT_HEADERS, { 'content-type': 'application/json', 'x-otr-spike': '1' });
});

test('success: 200, results only, no page-text field', async () => {
  const { handle } = setup();
  const res = await handle(req());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.ok(!('text' in out) && !('html' in out) && !('page_text' in out));
  assert.ok(!JSON.stringify(out).includes(SECRET_TEXT));
});

test('Origin header is refused with 403 and nothing is fetched', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ headers: { ...CLIENT_HEADERS, origin: 'https://evil.example' } })), 403);
  assert.equal(fetchImpl.calls.length, 0);
});

test('non-local Host is refused with 403 (DNS rebinding); localhost is accepted', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ url: 'http://evil.example/fetch' })), 403);
  assert.equal(await status(handle, req({ url: 'http://192.168.1.5:8787/fetch' })), 403);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(await status(handle, req({ url: 'http://localhost:8787/fetch' })), 200);
});

test('m1: sec-fetch-site other than absent or none is refused', async () => {
  const { handle } = setup();
  for (const v of ['cross-site', 'same-site', 'same-origin']) {
    assert.equal(await status(handle, req({ headers: { ...CLIENT_HEADERS, 'sec-fetch-site': v } })), 403, v);
  }
  assert.equal(await status(handle, req({ headers: { ...CLIENT_HEADERS, 'sec-fetch-site': 'none' } })), 200);
});

test('m1: content-type must be application/json and x-otr-spike must be 1', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ headers: { 'x-otr-spike': '1' } })), 415);
  assert.equal(await status(handle, req({ headers: { 'content-type': 'text/plain', 'x-otr-spike': '1' } })), 415);
  assert.equal(await status(handle, req({ headers: { 'content-type': 'application/json' } })), 403);
  assert.equal(await status(handle, req({ headers: { 'content-type': 'application/json', 'x-otr-spike': '0' } })), 403);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(await status(handle, req({ headers: { 'content-type': 'application/json; charset=utf-8', 'x-otr-spike': '1' } })), 200);
});

test('GET and other paths give 404', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ method: 'GET' })), 404);
  assert.equal(await status(handle, req({ url: 'http://127.0.0.1:8787/other' })), 404);
  assert.equal(fetchImpl.calls.length, 0);
});

test('body over 4096 characters gives 413', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ body: JSON.stringify({ url: 'https://example.org/' + 'a'.repeat(5000) }) })), 413);
  assert.equal(fetchImpl.calls.length, 0);
});

test('bad input: not JSON, non-string url, url over 2048 characters all give 400', async () => {
  const { handle, fetchImpl } = setup();
  assert.equal(await status(handle, req({ body: 'not json' })), 400);
  assert.equal(await status(handle, req({ body: JSON.stringify({ url: 42 }) })), 400);
  assert.equal(await status(handle, req({ body: JSON.stringify({}) })), 400);
  assert.equal(await status(handle, req({ body: JSON.stringify({ url: 'https://example.org/' + 'a'.repeat(2100) }) })), 400);
  assert.equal(fetchImpl.calls.length, 0);
});

test('an unparsable url string gives a reason-only result and no request', async () => {
  const { handle, fetchImpl } = setup();
  const res = await handle(req({ body: JSON.stringify({ url: 'not a url' }) }));
  const out = await res.json();
  assert.deepEqual([res.status, out.ok, out.reason], [200, false, 'bad_url']);
  assert.ok(!('text' in out));
  assert.equal(fetchImpl.calls.length, 0);
});
