// SR-1/SR-2/SR-3: one guarded fetch used for pages and robots.txt.
import { checkUrl, USER_AGENT } from './net-policy.js';

/** SR-2 politeness: at least minGapMs between requests to the same host. Best effort inside one isolate. */
export class DomainLimiter {
  constructor({ minGapMs = 5000, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    Object.assign(this, { minGapMs, now, sleep, next: new Map() });
  }
  async wait(host) {
    const t = this.now();
    const at = Math.max(t, this.next.get(host) ?? 0);
    this.next.set(host, at + this.minGapMs);
    if (at > t) await this.sleep(at - t);
  }
}

/** Reads a body with a hard byte cap. */
export async function readCapped(res, maxBytes) {
  const len = Number(res.headers.get('content-length'));
  if (len > maxBytes) return { tooBig: true };
  if (!res.body) return { text: '', bytes: 0 };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      return { tooBig: true };
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  return { text: new TextDecoder('utf-8').decode(buf), bytes: total };
}

const REDIRECTS = [301, 302, 303, 307, 308];
const drop = async (res) => {
  try {
    await res.body?.cancel();
  } catch {}
};

/**
 * Guarded fetch. Every hop: SR-1 check (scheme, port, deny-list, DNS), optional beforeHop hook (robots),
 * rate limit, manual redirect handling (at most maxHops), type and size caps, per-request timeout.
 * Returns { ok, reason, status?, text?, bytes?, finalUrl, hops }. Never throws.
 */
export async function safeFetch(
  input,
  {
    fetchImpl = (...a) => fetch(...a),
    resolve,
    limiter,
    beforeHop,
    accept = 'text/html',
    allowTypes = ['text/html'],
    maxHops = 3,
    maxBytes = 2 * 1024 * 1024,
    timeoutMs = 10_000,
    ua = USER_AGENT,
  } = {},
) {
  let url = input;
  let hops = 0;
  for (;;) {
    const chk = await checkUrl(url, { resolve });
    if (!chk.ok) return { ok: false, reason: chk.reason, hops, finalUrl: url };
    if (beforeHop) {
      const h = await beforeHop(chk.url.href);
      if (!h.ok) return { ok: false, reason: h.reason, detail: h.detail, hops, finalUrl: url };
    }
    if (limiter) await limiter.wait(chk.host);
    let res;
    try {
      res = await fetchImpl(chk.url.href, {
        redirect: 'manual',
        headers: { 'user-agent': ua, accept },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, reason: 'fetch_error', hops, finalUrl: url };
    }
    if (REDIRECTS.includes(res.status)) {
      const loc = res.headers.get('location');
      await drop(res);
      if (!loc) return { ok: false, reason: 'redirect_no_location', status: res.status, hops, finalUrl: url };
      if (hops >= maxHops) return { ok: false, reason: 'too_many_redirects', status: res.status, hops, finalUrl: url };
      hops++;
      try {
        url = new URL(loc, chk.url).href;
      } catch {
        return { ok: false, reason: 'bad_redirect', hops, finalUrl: url };
      }
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      await drop(res);
      return { ok: false, reason: 'http_status', status: res.status, hops, finalUrl: chk.url.href };
    }
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!allowTypes.includes(type)) {
      await drop(res);
      return { ok: false, reason: 'bad_content_type', status: res.status, hops, finalUrl: chk.url.href };
    }
    let body;
    try {
      body = await readCapped(res, maxBytes);
    } catch {
      return { ok: false, reason: 'fetch_error', status: res.status, hops, finalUrl: chk.url.href };
    }
    if (body.tooBig) return { ok: false, reason: 'too_big', status: res.status, hops, finalUrl: chk.url.href };
    return { ok: true, status: res.status, text: body.text, bytes: body.bytes, hops, finalUrl: chk.url.href };
  }
}
