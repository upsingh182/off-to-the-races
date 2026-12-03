import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, makeDohResolver } from '../../shared/net-policy.js';

// SR-1: the DoH resolver is a compensating control, so it must fail closed. Synthetic hosts only.
const A = 'type=A';
const AAAA = 'type=AAAA';
const reply = (j, status = 200) => new Response(JSON.stringify(j), { status });

/** Stub DoH server: handlers.A / handlers.AAAA return a Response (or throw). Records URLs. */
function stub(handlers) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const h = url.includes(AAAA) ? handlers.AAAA : handlers.A;
    return h();
  };
  fn.calls = calls;
  return fn;
}
const ok4 = () => reply({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] });
const empty6 = () => reply({ Status: 0 });

test('DoH: asks A then AAAA, encodes the name, returns only A and AAAA data', async () => {
  const f = stub({
    A: () => reply({ Status: 0, Answer: [{ type: 5, data: 'alias.example.org.' }, { type: 1, data: '93.184.216.34' }] }),
    AAAA: () => reply({ Status: 0, Answer: [{ type: 28, data: '2606:4700:4700::1111' }] }),
  });
  const ips = await makeDohResolver(f)('example.org');
  assert.deepEqual(ips, ['93.184.216.34', '2606:4700:4700::1111']);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[0].includes('name=example.org') && f.calls[0].includes(A));
  assert.ok(f.calls[1].includes(AAAA));
});

test('DoH: Status 0 without answers and Status 3 (NXDOMAIN) give an empty list, which checkUrl rejects as dns_empty', async () => {
  for (const r of [() => reply({ Status: 0 }), () => reply({ Status: 3 })]) {
    const resolve = makeDohResolver(stub({ A: r, AAAA: r }));
    assert.deepEqual(await resolve('example.org'), []);
    assert.deepEqual((await checkUrl('https://example.org/', { resolve })).reason, 'dns_empty');
  }
});

test('DoH failures fail closed as dns_error through checkUrl', async () => {
  const bad = {
    'A returns non-200': { A: () => reply({}, 502), AAAA: empty6 },
    'A succeeds, AAAA returns non-200': { A: ok4, AAAA: () => reply({}, 500) },
    'A SERVFAIL (Status 2)': { A: () => reply({ Status: 2 }), AAAA: empty6 },
    'A succeeds, AAAA SERVFAIL': { A: ok4, AAAA: () => reply({ Status: 2 }) },
    'A succeeds, AAAA network error': { A: ok4, AAAA: () => { throw new Error('network'); } },
    'A network error': { A: () => { throw new Error('network'); }, AAAA: empty6 },
    'A body is not JSON': { A: () => new Response('<html>', { status: 200 }), AAAA: empty6 },
  };
  for (const [name, handlers] of Object.entries(bad)) {
    const resolve = makeDohResolver(stub(handlers));
    await assert.rejects(resolve('example.org'), undefined, name);
    const r = await checkUrl('https://example.org/', { resolve });
    assert.deepEqual([name, r.ok, r.reason], [name, false, 'dns_error']);
  }
});

test('DoH answers feed the address check: a private AAAA beside a public A is blocked', async () => {
  const mixed = makeDohResolver(stub({ A: ok4, AAAA: () => reply({ Status: 0, Answer: [{ type: 28, data: '::1' }] }) }));
  assert.equal((await checkUrl('https://example.org/', { resolve: mixed })).reason, 'blocked_address');
  const good = makeDohResolver(stub({ A: ok4, AAAA: empty6 }));
  assert.equal((await checkUrl('https://example.org/', { resolve: good })).ok, true);
});
