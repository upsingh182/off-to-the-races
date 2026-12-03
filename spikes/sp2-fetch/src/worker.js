// SP2 fetcher Worker. No bindings, no secrets, no vars, no public route (see wrangler.toml).
// Local dev only: POST /fetch {"url": "..."} on 127.0.0.1. Returns analysis results, never page content.
import { fetchAndAnalyse } from './pipeline.js';
import { extractStructured } from './extract-structured.js';
import { makeDohResolver } from '../../shared/net-policy.js';
import { DomainLimiter } from '../../shared/safe-fetch.js';

const limiter = new DomainLimiter({ minGapMs: 5000 }); // SR-2, best effort per isolate; the runner also paces
const resolve = makeDohResolver();
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default {
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method !== 'POST' || u.pathname !== '/fetch') return json({ error: 'not_found' }, 404);
    // A web page open in the browser must not be able to drive this local fetcher.
    if (req.headers.get('origin')) return json({ error: 'forbidden' }, 403);
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return json({ error: 'forbidden' }, 403);
    let body;
    try {
      const raw = await req.text();
      if (raw.length > 4096) return json({ error: 'too_large' }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'bad_request' }, 400);
    }
    if (typeof body?.url !== 'string' || body.url.length > 2048) return json({ error: 'bad_request' }, 400);
    const result = await fetchAndAnalyse(body.url, {
      fetchImpl: (...a) => fetch(...a), // wrapped: workerd rejects fetch called as a method of another object
      resolve,
      limiter,
      extractStructured,
    });
    return json(result);
  },
};
