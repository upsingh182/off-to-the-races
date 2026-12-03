import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainLimiter, safeFetch } from '../../shared/safe-fetch.js';
import { USER_AGENT } from '../../shared/net-policy.js';
import { isAllowedByRules, loadRobots, parseRobots, robotsHook } from '../../shared/robots.js';
import { fetchAndAnalyse } from '../src/pipeline.js';
import { extractStructuredLite, html, makeFetch, makeResolve, redirect, robotsTxt } from './helpers.js';

const page = html('<p>Date: May 16, 2027</p>');
const urls = (f) => f.calls.map((c) => c.url);

test('manual redirects, up to 3 hops; the 4th is rejected', async () => {
  const chain = (n) => {
    const routes = { 'https://example.org/final': page };
    for (let i = 0; i < n; i++) routes[`https://example.org/r${i}`] = redirect(i === n - 1 ? '/final' : `/r${i + 1}`);
    return routes;
  };
  const ok = await safeFetch('https://example.org/r0', { fetchImpl: makeFetch(chain(3)), resolve: makeResolve() });
  assert.equal(ok.ok, true);
  assert.equal(ok.hops, 3);
  const bad = await safeFetch('https://example.org/r0', { fetchImpl: makeFetch(chain(4)), resolve: makeResolve() });
  assert.deepEqual([bad.ok, bad.reason], [false, 'too_many_redirects']);
});

test('requests use redirect:manual and the SR-3 User-Agent', async () => {
  const f = makeFetch({ 'https://example.org/p': page });
  await safeFetch('https://example.org/p', { fetchImpl: f, resolve: makeResolve() });
  assert.equal(f.calls[0].init.redirect, 'manual');
  assert.equal(f.calls[0].init.headers['user-agent'], USER_AGENT);
  assert.match(USER_AGENT, /^OffToTheRacesSpike\/0\.1 \(\+https:\/\/github\.com\/upsingh182\/off-to-the-races; research spike, honours robots\.txt\)$/);
});

test('redirect targets are re-checked: private, metadata, port, deny-list, DNS', async () => {
  const cases = {
    'http://10.0.0.5/admin': 'blocked_address',
    'http://169.254.169.254/latest/meta-data/': 'blocked_address',
    'http://localhost/': 'local_name',
    'https://example.org:8080/x': 'bad_port',
    'https://www.raceroster.com/e/1': 'denied_domain',
    'https://rebind.example.org/x': 'blocked_address',
  };
  for (const [target, reason] of Object.entries(cases)) {
    const f = makeFetch({ 'https://example.org/start': redirect(target) });
    const r = await safeFetch('https://example.org/start', { fetchImpl: f, resolve: makeResolve({ 'rebind.example.org': ['192.168.0.9'] }) });
    assert.deepEqual([target, r.ok, r.reason], [target, false, reason]);
    assert.deepEqual(urls(f), ['https://example.org/start'], `${target} must never be requested`);
  }
});

test('SR-2: content type, size and status caps', async () => {
  const resolve = makeResolve();
  const run = (route, opts = {}) => safeFetch('https://example.org/p', { fetchImpl: makeFetch({ 'https://example.org/p': route }), resolve, ...opts });
  assert.equal((await run({ status: 200, headers: { 'content-type': 'application/pdf' }, body: 'x' })).reason, 'bad_content_type');
  assert.equal((await run({ status: 200, headers: { 'content-type': 'text/html', 'content-length': '3000000' }, body: 'x' })).reason, 'too_big');
  assert.equal((await run(html('x'.repeat(100)), { maxBytes: 50 })).reason, 'too_big');
  assert.equal((await run({ status: 500, body: 'x' })).reason, 'http_status');
  assert.equal((await run(page)).ok, true);
});

test('SR-2: at least 5 s between requests to one domain', async () => {
  let t = 1000;
  const slept = [];
  const limiter = new DomainLimiter({ minGapMs: 5000, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  await limiter.wait('a.example.org');
  await limiter.wait('b.example.org');
  assert.deepEqual(slept, []);
  await limiter.wait('a.example.org');
  assert.deepEqual(slept, [5000]);
});

test('SR-4: robots.txt parsing and matching', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\n\nUser-agent: OffToTheRacesSpike\nDisallow: /nope\nCrawl-delay: 12\n');
  assert.deepEqual(r.rules, [{ allow: false, path: '/nope' }]);
  assert.equal(r.crawlDelay, 12);
  const g = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\n');
  assert.equal(isAllowedByRules(g.rules, '/private/x'), false);
  assert.equal(isAllowedByRules(g.rules, '/private/open/x'), true);
  assert.equal(isAllowedByRules(g.rules, '/a/b.pdf'), false);
  assert.equal(isAllowedByRules(g.rules, '/a/b.pdf?x=1'), true);
  assert.equal(isAllowedByRules(g.rules, '/race'), true);
  assert.equal(isAllowedByRules(parseRobots('User-agent: *\nDisallow: /\n').rules, '/race'), false);
});

test('SR-4: robots status handling (5xx = disallow)', async () => {
  const state = async (route) => (await loadRobots('https://example.org', { fetchImpl: makeFetch({ 'https://example.org/robots.txt': route }), resolve: makeResolve() })).state;
  assert.equal(await state(robotsTxt('', 503)), 'disallow');
  assert.equal(await state(robotsTxt('', 500)), 'disallow');
  assert.equal(await state(robotsTxt('', 403)), 'disallow');
  assert.equal(await state(robotsTxt('', 404)), 'none');
  assert.equal(await state(robotsTxt('', 410)), 'none');
  assert.equal(await state(robotsTxt('User-agent: *\nDisallow:\n')), 'ok');
  assert.equal(await state(() => new Error('network')), 'disallow');
});

test('SR-4: robots checked before the page; 5xx robots means the page is never fetched', async () => {
  const f = makeFetch({ 'https://example.org/robots.txt': robotsTxt('', 503), 'https://example.org/race': page });
  const r = await fetchAndAnalyse('https://example.org/race', { fetchImpl: f, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.deepEqual([r.ok, r.reason, r.robots.allowed], [false, 'robots_disallowed', false]);
  assert.deepEqual(urls(f), ['https://example.org/robots.txt']);
});

test('SR-4: robots disallow rule blocks the page; robots re-checked on a redirect to another host', async () => {
  const f1 = makeFetch({ 'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow: /race'), 'https://example.org/race': page });
  const r1 = await fetchAndAnalyse('https://example.org/race', { fetchImpl: f1, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.equal(r1.reason, 'robots_disallowed');
  assert.ok(!urls(f1).includes('https://example.org/race'));

  const f2 = makeFetch({
    'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow:\n'),
    'https://example.org/go': redirect('https://other.example.net/race'),
    'https://other.example.net/robots.txt': robotsTxt('User-agent: *\nDisallow: /\n'),
    'https://other.example.net/race': page,
  });
  const r2 = await fetchAndAnalyse('https://example.org/go', { fetchImpl: f2, resolve: makeResolve(), extractStructured: extractStructuredLite });
  assert.equal(r2.reason, 'robots_disallowed');
  assert.ok(!urls(f2).includes('https://other.example.net/race'));
});

test('robots hook logs allow decisions per hop', async () => {
  const log = [];
  const deps = { fetchImpl: makeFetch({ 'https://example.org/robots.txt': robotsTxt('User-agent: *\nDisallow: /x') }), resolve: makeResolve() };
  const hook = robotsHook(deps, log);
  assert.equal((await hook('https://example.org/ok')).ok, true);
  assert.equal((await hook('https://example.org/x')).ok, false);
  assert.deepEqual(log.map((e) => e.allowed), [true, false]);
});

test('M1 / SR-2: a Crawl-delay longer than our gap skips the domain; a delay within the gap is fine', async () => {
  const run = async (robots, minGapMs = 5000) => {
    const f = makeFetch({ 'https://example.org/robots.txt': robotsTxt(robots), 'https://example.org/race': page });
    const limiter = new DomainLimiter({ minGapMs, sleep: async () => {} });
    const log = [];
    const r = await fetchAndAnalyse('https://example.org/race', { fetchImpl: f, resolve: makeResolve(), limiter, extractStructured: extractStructuredLite });
    const hook = robotsHook({ fetchImpl: f, resolve: makeResolve(), limiter }, log);
    return { r, hook: await hook('https://example.org/race'), log, f };
  };
  const slow = await run('User-agent: *\nDisallow:\nCrawl-delay: 10\n');
  assert.deepEqual([slow.hook.ok, slow.hook.reason], [false, 'crawl_delay_exceeds_gap']);
  assert.deepEqual([slow.r.ok, slow.r.reason], [false, 'crawl_delay_exceeds_gap']);
  assert.ok(!slow.f.calls.some((c) => c.url === 'https://example.org/race'), 'page must not be requested');
  assert.equal(slow.log[0].why, 'crawl_delay_exceeds_gap');
  assert.equal((await run('User-agent: *\nDisallow:\nCrawl-delay: 5\n')).hook.ok, true); // equal to the gap is allowed
  assert.equal((await run('User-agent: *\nDisallow:\nCrawl-delay: 10\n', 10_000)).hook.ok, true); // our gap is large enough
});

test('m2: robots patterns are bounded (collapse stars, ignore over 200 chars, at most 500 rules)', () => {
  const stars = [{ allow: false, path: '/a/' + '*'.repeat(50) + 'b' }];
  assert.equal(isAllowedByRules(stars, '/a/xxb'), false);
  assert.equal(isAllowedByRules(stars, '/a/xx'), true);
  const long200 = [{ allow: false, path: '/' + 'a'.repeat(199) }];
  const long201 = [{ allow: false, path: '/' + 'a'.repeat(200) }];
  assert.equal(isAllowedByRules(long200, '/' + 'a'.repeat(199)), false);
  assert.equal(isAllowedByRules(long201, '/' + 'a'.repeat(200)), false, 'over-long Disallow fails closed');
  assert.equal(isAllowedByRules(long201, '/other'), false, 'over-long Disallow blocks the whole site');
  const longAllow = [{ allow: true, path: '/' + 'a'.repeat(200) }, { allow: false, path: '/' }];
  assert.equal(isAllowedByRules(longAllow, '/' + 'a'.repeat(200)), false, 'over-long Allow is ignored');
  const many = Array.from({ length: 600 }, (_, i) => `Disallow: /p${i}`).join('\n');
  assert.equal(parseRobots(`User-agent: *\n${many}\n`).rules.length, 500);
});
