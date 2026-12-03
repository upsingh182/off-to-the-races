// Request guards and handler factory for the SP2 fetcher Worker. Kept free of HTMLRewriter so Node tests can load it.
// Local dev only: POST /fetch {"url": "..."} on 127.0.0.1. Returns analysis results, never page content.
// These HTTP guards are local-only. Production uses a service binding with no public route (R24, m8).
import { fetchAndAnalyse } from './pipeline.js';

// m1: the runner sends both. A cross-origin web page cannot set a custom header without a CORS preflight, which this Worker never grants.
export const CLIENT_HEADERS = { 'content-type': 'application/json', 'x-otr-spike': '1' };

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function createHandler({ extractStructured, fetchImpl, resolve, limiter }) {
  return async function handle(req) {
    const u = new URL(req.url);
    if (req.method !== 'POST' || u.pathname !== '/fetch') return json({ error: 'not_found' }, 404);
    // A web page open in the browser must not be able to drive this local fetcher.
    if (req.headers.get('origin')) return json({ error: 'forbidden' }, 403);
    const site = req.headers.get('sec-fetch-site'); // m1: only absent (non-browser) or 'none' (user typed it)
    if (site !== null && site !== 'none') return json({ error: 'forbidden' }, 403);
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return json({ error: 'forbidden' }, 403); // DNS rebinding
    if (req.headers.get('x-otr-spike') !== '1') return json({ error: 'forbidden' }, 403); // m1
    const ctype = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ctype !== 'application/json') return json({ error: 'unsupported_media_type' }, 415); // m1
    let body;
    try {
      const raw = await req.text();
      if (raw.length > 4096) return json({ error: 'too_large' }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'bad_request' }, 400);
    }
    if (typeof body?.url !== 'string' || body.url.length > 2048) return json({ error: 'bad_request' }, 400);
    const result = await fetchAndAnalyse(body.url, { fetchImpl, resolve, limiter, extractStructured });
    return json(result);
  };
}
