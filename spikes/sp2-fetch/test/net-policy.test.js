import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, isBlockedIp, staticUrlCheck } from '../../shared/net-policy.js';
import { isDenied } from '../../shared/denylist.js';
import { makeResolve } from './helpers.js';

test('SR-1: blocked addresses', () => {
  const blocked = [
    '127.0.0.1', '127.1.2.3', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '169.254.0.1', '100.64.0.1', '100.127.255.255', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '192.0.0.8', '198.18.0.1',
    '::1', '::', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'ff02::1', '[::1]',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:169.254.169.254', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1',
    // odd IPv4 spellings of loopback and the metadata address
    '2130706433', '0x7f000001', '0177.0.0.1', '127.1', '0x7f.0.0.1', '2852039166', '0xa9fea9fe',
    // unparsable counts as blocked
    'not-an-ip', '1.2.3.4.5', 'fe80::1%eth0',
  ];
  for (const ip of blocked) assert.equal(isBlockedIp(ip), true, `${ip} should be blocked`);
});

test('SR-1: public addresses pass', () => {
  for (const ip of ['93.184.216.34', '8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0', '2606:4700:4700::1111']) {
    assert.equal(isBlockedIp(ip), false, `${ip} should be allowed`);
  }
});

test('SR-1: URL forms that resolve to blocked addresses are rejected before any DNS', async () => {
  const resolve = makeResolve();
  for (const u of [
    'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://127.1/', 'http://[::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/', 'http://[fd00:ec2::254]/', 'http://100.64.0.1/', 'http://10.1.2.3/',
  ]) {
    const r = await checkUrl(u, { resolve });
    assert.deepEqual([u, r.ok, r.reason], [u, false, 'blocked_address']);
  }
  assert.equal(resolve.looked.length, 0);
});

test('SR-1: local names, schemes, credentials, ports', async () => {
  const resolve = makeResolve();
  const reason = async (u) => (await checkUrl(u, { resolve })).reason;
  assert.equal(await reason('http://localhost/'), 'local_name');
  assert.equal(await reason('http://foo.localhost/'), 'local_name');
  assert.equal(await reason('http://metadata.google.internal/'), 'local_name');
  assert.equal(await reason('http://intranet/'), 'local_name');
  assert.equal(await reason('ftp://example.org/'), 'bad_scheme');
  assert.equal(await reason('file:///etc/passwd'), 'bad_scheme');
  assert.equal(await reason('http://user:pw@example.org/'), 'credentials_in_url');
  assert.equal(await reason('http://example.org:8080/'), 'bad_port');
  assert.equal(await reason('https://example.org:8443/'), 'bad_port');
  assert.equal(await reason('not a url'), 'bad_url');
  for (const ok of ['https://example.org/race', 'http://example.org:80/', 'https://example.org:443/']) {
    assert.equal((await checkUrl(ok, { resolve })).ok, true, ok);
  }
});

test('SR-1: every resolved address must be public (DNS check)', async () => {
  const r = (hosts) => checkUrl('https://evil.example.org/', { resolve: makeResolve(hosts) });
  assert.equal((await r({ 'evil.example.org': ['169.254.169.254'] })).reason, 'blocked_address');
  assert.equal((await r({ 'evil.example.org': ['93.184.216.34', '10.0.0.5'] })).reason, 'blocked_address');
  assert.equal((await r({ 'evil.example.org': ['93.184.216.34', 'fd00::1'] })).reason, 'blocked_address');
  assert.equal((await r({ 'evil.example.org': [] })).reason, 'dns_empty');
  assert.equal((await r({ 'evil.example.org': new Error('x') })).reason, 'dns_error');
  assert.equal((await r({ 'evil.example.org': ['93.184.216.34'] })).ok, true);
});

test('SR-5: deny-list', async () => {
  for (const h of ['raceroster.com', 'www.raceroster.com', 'runsignup.com', 'a.b.runsignup.com', 'strava.com', 'www.strava.com', 'foo.workers.dev', 'bucket.r2.dev', 'RaceRoster.com.']) {
    assert.equal(isDenied(h), true, h);
  }
  for (const h of ['example.org', 'notraceroster.com', 'myworkers.dev.example.org']) assert.equal(isDenied(h), false, h);
  const resolve = makeResolve();
  assert.equal((await checkUrl('https://www.raceroster.com/events/1', { resolve })).reason, 'denied_domain');
  assert.equal(staticUrlCheck('https://x.workers.dev/').reason, 'denied_domain');
  assert.equal(resolve.looked.length, 0, 'deny-list runs before DNS');
});

test('m4: extra reserved IPv4 and IPv6 ranges, expanded IPv6 forms', () => {
  for (const ip of [
    '192.88.99.1', '192.31.196.5', '192.52.193.9', '192.175.48.200',
    '2001::1', '2001:1::1', '2001:1ff::1', '2001:db8::1', '3fff::1', '3fff:fff::1',
    '0:0:0:0:0:ffff:7f00:1', '0:0:0:0:0:0:0:1', '::127.0.0.1', '0000:0000:0000:0000:0000:ffff:7f00:0001', '[0:0:0:0:0:0:0:1]',
  ]) assert.equal(isBlockedIp(ip), true, `${ip} should be blocked`);
  for (const ip of ['192.88.100.1', '192.31.197.1', '2001:200::1', '3fff:1000::1', '2606:4700:4700::1111']) {
    assert.equal(isBlockedIp(ip), false, `${ip} should be allowed`);
  }
});

test('m4: localhost with a trailing dot is a local name', async () => {
  for (const u of ['http://localhost./', 'https://localhost.:443/x']) {
    const r = await checkUrl(u, { resolve: makeResolve() });
    assert.deepEqual([u, r.ok, r.reason], [u, false, 'local_name']);
  }
});

test('m3: pages.dev and URL shorteners are denied (suffix match, no false positives)', async () => {
  for (const d of ['pages.dev', 'x.pages.dev', 'bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'www.tinyurl.com', 'bit.ly.']) {
    assert.equal(isDenied(d), true, `${d} should be denied`);
  }
  for (const d of ['notbit.ly', 'great.co', 'example.org']) assert.equal(isDenied(d), false, `${d} should not be denied`);
  for (const d of ['pages.dev', 'bit.ly', 't.co', 'tinyurl.com', 'goo.gl']) {
    assert.deepEqual([d, staticUrlCheck(`https://${d}/x`).reason], [d, 'denied_domain']);
  }
});
