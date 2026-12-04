// One page: guarded fetch (robots on every hop) -> page text -> facts. Results only (SR-7, R23).
import { safeFetch } from '../../shared/safe-fetch.js';
import { robotsHook } from '../../shared/robots.js';
import { stripUrl } from '../../shared/net-policy.js';
import { analyse } from './parser.js';

const statusClass = (s) => (s ? `${Math.floor(s / 100)}xx` : 'none');

export async function fetchAndAnalyse(url, { fetchImpl, resolve, limiter, extractStructured, now = () => new Date() }) {
  const deps = { fetchImpl, resolve, limiter };
  const robotsLog = [];
  const r = await safeFetch(url, { ...deps, beforeHop: robotsHook(deps, robotsLog) });
  const checkedAt = now().toISOString().slice(0, 10);
  let domain = null;
  try {
    domain = new URL(url).hostname;
  } catch {}
  const robots = { allowed: !robotsLog.some((e) => !e.allowed), checks: robotsLog.length };
  if (!r.ok) {
    return {
      ok: false,
      reason: r.reason,
      detail: r.detail ?? null,
      domain,
      status_class: statusClass(r.status),
      hops: r.hops,
      robots,
      blocked_by_site: [401, 403, 429, 503].includes(r.status),
      checked_at: checkedAt,
    };
  }
  const structured = await extractStructured(r.text);
  const a = await analyse({ html: r.text, sourceUrl: stripUrl(r.finalUrl), // m5: no query or fragment in output, checkedAt, structured });
  return {
    ok: true,
    domain,
    status_class: statusClass(r.status),
    hops: r.hops,
    robots,
    blocked_by_site: false,
    bytes: r.bytes,
    token_estimate: Math.ceil(a.text_chars / 4),
    schema_event_found: a.schema_event_found,
    text_hash: a.text_hash,
    facts: a.facts,
    checked_at: checkedAt,
  };
}
