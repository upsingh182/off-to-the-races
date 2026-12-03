// SR-4: robots.txt before each fetch. Conservative: only 404/410 count as "no robots file".
import { safeFetch } from './safe-fetch.js';

const PRODUCT = 'offtotheracesspike';

export function parseRobots(text, product = PRODUCT) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/.exec(raw.replace(/#.*$/, ''));
    if (!m) continue;
    const field = m[1].toLowerCase();
    const val = m[2];
    if (field === 'user-agent') {
      if (!lastWasAgent) groups.push((cur = { agents: [], rules: [], delay: null }));
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if ((field === 'allow' || field === 'disallow') && val) cur.rules.push({ allow: field === 'allow', path: val });
    if (field === 'crawl-delay' && Number.isFinite(Number(val))) cur.delay = Number(val);
  }
  let chosen = groups.filter((g) => g.agents.includes(product));
  if (!chosen.length) chosen = groups.filter((g) => g.agents.includes('*'));
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelay: chosen.map((g) => g.delay).find((d) => d !== null) ?? null,
  };
}

function toRegex(pattern) {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + body + (anchored ? '$' : ''));
}

/** Longest matching rule wins; a tie goes to Allow. No match means allowed. */
export function isAllowedByRules(rules, pathWithQuery) {
  let best = null;
  for (const r of rules) {
    if (!toRegex(r.path).test(pathWithQuery)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

/** Loads robots.txt for an origin through the same guarded fetch. Returns { state: 'ok'|'none'|'disallow', ... }. */
export async function loadRobots(origin, deps) {
  const r = await safeFetch(`${origin}/robots.txt`, {
    ...deps,
    beforeHop: undefined,
    accept: 'text/plain',
    allowTypes: ['text/plain', 'text/html'],
    maxBytes: 512 * 1024,
  });
  if (r.ok) return { state: 'ok', ...parseRobots(r.text) };
  if (r.status === 404 || r.status === 410) return { state: 'none', rules: [], crawlDelay: null };
  if (r.status >= 500) return { state: 'disallow', why: '5xx' };
  if (r.status >= 400) return { state: 'disallow', why: '4xx' };
  return { state: 'disallow', why: r.reason };
}

/** Builds the beforeHop hook for safeFetch: checks robots for every hop's origin (cached per run). */
export function robotsHook(deps, log = []) {
  const cache = new Map();
  return async (hopUrl) => {
    const u = new URL(hopUrl);
    if (!cache.has(u.origin)) cache.set(u.origin, loadRobots(u.origin, deps));
    const entry = await cache.get(u.origin);
    const allowed = entry.state === 'disallow' ? false : isAllowedByRules(entry.rules, u.pathname + u.search);
    log.push({ host: u.hostname, allowed, why: entry.why ?? entry.state });
    return allowed ? { ok: true } : { ok: false, reason: 'robots_disallowed', detail: entry.why ?? 'rule' };
  };
}
