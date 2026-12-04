// SR-1 / R17: which URLs and addresses may be fetched. Pure functions, no I/O except the injected resolver.
import { isDenied } from './denylist.js';

// SR-3
export const USER_AGENT =
  'OffToTheRacesSpike/0.1 (+https://github.com/upsingh182/off-to-the-races; research spike, honours robots.txt)';

/** m5 / SR-7 / R23: keep origin + pathname only. Query strings and fragments can hold tokens or emails. */
export function stripUrl(input) {
  try {
    const u = new URL(input);
    return u.origin + u.pathname;
  } catch {
    return null;
  }
}

// ---------- IPv4 ----------
function parsePart(p) {
  if (/^0x[0-9a-f]+$/i.test(p)) return parseInt(p, 16);
  if (/^0[0-7]+$/.test(p)) return parseInt(p, 8);
  if (/^(0|[1-9]\d*)$/.test(p)) return parseInt(p, 10);
  return NaN;
}

/** inet_aton-style parsing (decimal, hex, octal, short forms). Returns 4 bytes or null. */
export function parseIPv4Loose(s) {
  const parts = s.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums = parts.map(parsePart);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const last = nums.pop();
  if (nums.some((n) => n > 255)) return null;
  if (last >= 256 ** (4 - nums.length)) return null;
  const bytes = [...nums];
  for (let i = 3 - nums.length; i >= 0; i--) bytes.push(Math.floor(last / 256 ** i) % 256);
  return bytes;
}

function cidr4(base, bits) {
  const b = parseIPv4Loose(base);
  const toInt = (x) => (((x[0] << 24) | (x[1] << 16) | (x[2] << 8) | x[3]) >>> 0);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  const net = toInt(b) & mask;
  return (bytes) => ((toInt(bytes) & mask) >>> 0) === (net >>> 0);
}

const BLOCKED_V4 = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, includes 169.254.169.254 metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24], // m4: AS112-v4
  ['192.52.193.0', 24], // m4: AMT
  ['192.88.99.0', 24], // m4: deprecated 6to4 relay anycast
  ['192.175.48.0', 24], // m4: AS112 direct delegation
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes broadcast
].map(([b, n]) => cidr4(b, n));

export function isBlockedIPv4(bytes) {
  return BLOCKED_V4.some((t) => t(bytes));
}

// ---------- IPv6 ----------
/** Returns 8 groups of 16 bits or null. Zone ids are rejected. */
export function parseIPv6(input) {
  let s = input;
  if (s.includes('%')) return null;
  if (s.includes('.')) {
    const i = s.lastIndexOf(':');
    const tail = s.slice(i + 1);
    if (tail.split('.').length !== 4) return null;
    const v4 = parseIPv4Loose(tail);
    if (!v4) return null;
    s = `${s.slice(0, i + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (halves.length === 2 && head.length + tail.length > 7) return null;
  const fill = halves.length === 2 ? Array(8 - head.length - tail.length).fill('0') : [];
  const groups = [...head, ...fill, ...tail];
  if (groups.length !== 8) return null;
  const out = groups.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN));
  return out.some(Number.isNaN) ? null : out;
}

const v4From = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255];

export function isBlockedIPv6(g) {
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isBlockedIPv4(v4From(g[6], g[7])); // ::ffff:a.b.c.d
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1, IPv4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return true; // NAT64: block outright
  if (g[0] === 0x2002) return true; // 6to4 embeds an IPv4 address: block outright
  if (g[0] === 0x2001 && (g[1] < 0x200 || g[1] === 0xdb8)) return true; // 2001::/23 (Teredo, IETF protocol assignments), documentation
  if (g[0] === 0x3fff && g[1] < 0x1000) return true; // 3fff::/20 documentation (m4)
  if ((g[0] & 0xe000) !== 0x2000) return true; // anything outside global unicast 2000::/3 (fc00::/7, fe80::/10, ff00::/8 ...)
  return false;
}

/** True if the address must not be fetched. Anything unparsable counts as blocked. */
export function isBlockedIp(str) {
  let s = String(str).trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.includes(':')) {
    const g = parseIPv6(s);
    return g ? isBlockedIPv6(g) : true;
  }
  const b = parseIPv4Loose(s);
  return b ? isBlockedIPv4(b) : true;
}

// ---------- URLs ----------
function ipLiteral(host) {
  if (host.startsWith('[')) return host.slice(1, -1);
  return parseIPv4Loose(host) ? host : null;
}

function isLocalName(host) {
  return (
    host === 'localhost' ||
    ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet'].some((s) => host.endsWith(s)) ||
    !host.includes('.')
  );
}

/** Checks that need no DNS: scheme, credentials, port, deny-list, local names. */
export function staticUrlCheck(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: 'bad_url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'bad_scheme' };
  if (url.username || url.password) return { ok: false, reason: 'credentials_in_url' };
  if (url.port && url.port !== '80' && url.port !== '443') return { ok: false, reason: 'bad_port' };
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  if (!host) return { ok: false, reason: 'no_host' };
  if (isDenied(host)) return { ok: false, reason: 'denied_domain' };
  const literal = ipLiteral(host);
  if (literal && isBlockedIp(literal)) return { ok: false, reason: 'blocked_address' };
  if (!literal && isLocalName(host)) return { ok: false, reason: 'local_name' };
  return { ok: true, url, host };
}

/**
 * Full SR-1 check for one hop. `resolve(host)` returns an array of IP strings (A and AAAA) or throws.
 * Every returned address must be public. Run this on the first URL and on every redirect target.
 */
export async function checkUrl(input, { resolve }) {
  const s = staticUrlCheck(input);
  if (!s.ok) return s;
  let ips;
  const literal = ipLiteral(s.host);
  if (literal) ips = [literal];
  else {
    try {
      ips = await resolve(s.host);
    } catch {
      return { ok: false, reason: 'dns_error' };
    }
  }
  if (!Array.isArray(ips) || ips.length === 0) return { ok: false, reason: 'dns_empty' };
  if (ips.some(isBlockedIp)) return { ok: false, reason: 'blocked_address' };
  return { ok: true, url: s.url, host: s.host, ips };
}

/**
 * DNS-over-HTTPS resolver for Workers (no raw DNS there). Compensating control, not IP pinning:
 * the runtime may resolve again when it connects. Documented gap, see README.
 */
export function makeDohResolver(fetchImpl = (...a) => fetch(...a)) {
  return async (host) => {
    const out = [];
    for (const [type, code] of [['A', 1], ['AAAA', 28]]) {
      const r = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error('doh_status');
      const j = await r.json();
      if (j.Status !== 0 && j.Status !== 3) throw new Error('doh_rcode'); // 3 = NXDOMAIN
      for (const a of j.Answer ?? []) if (a.type === code) out.push(a.data);
    }
    return out;
  };
}
