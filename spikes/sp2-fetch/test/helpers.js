// Test helpers. All data is synthetic (example.org); no real organiser pages.
export const PUBLIC_IP = '93.184.216.34';

/** Fake fetch: routes maps an exact URL to { status, headers, body } or a function returning that. Records calls. */
export function makeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    let r = routes[url];
    if (typeof r === 'function') r = r();
    if (r instanceof Error) throw r;
    r ??= { status: 404, body: 'not found' };
    const status = r.status ?? 200;
    const body = [204, 205, 304].includes(status) || (status >= 300 && status < 400) ? null : (r.body ?? '');
    return new Response(body, { status, headers: r.headers ?? { 'content-type': 'text/html' } });
  };
  fn.calls = calls;
  return fn;
}

/** Fake DNS: hosts maps host to an array of IPs; unknown hosts get one public address. Records lookups. */
export function makeResolve(hosts = {}) {
  const looked = [];
  const fn = async (host) => {
    looked.push(host);
    const v = hosts[host];
    if (v instanceof Error) throw v;
    return v ?? [PUBLIC_IP];
  };
  fn.looked = looked;
  return fn;
}

export const redirect = (to, status = 302) => ({ status, headers: { location: to } });
export const html = (body) => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body });
export const robotsTxt = (body, status = 200) => ({ status, headers: { 'content-type': 'text/plain' }, body });

/** Test-only stand-in for HTMLRewriter (Node has none): JSON-LD blocks and itemprop meta tags. */
export function extractStructuredLite(page) {
  const jsonLd = [...page.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const microdata = [...page.matchAll(/<meta[^>]*itemprop="([^"]+)"[^>]*content="([^"]*)"/gi)].map((m) => ({ prop: m[1], value: m[2] }));
  return { jsonLd, microdata };
}
