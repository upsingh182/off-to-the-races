// J3: the one page-to-text module. The Worker and the Node test harness both import this file.
// Output is the VISIBLE text only, one block per line. Removed: scripts, styles, head, comments,
// elements marked hidden (hidden attribute, aria-hidden, inline display:none / visibility:hidden).
// Limit: text hidden by a CSS class or stylesheet cannot be detected, so R27 still needs a second source.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);
const SKIP = new Set(['head', 'title', 'script', 'style', 'noscript', 'template', 'svg', 'iframe']);
const BLOCK = new Set([
  'p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'tr', 'td', 'th', 'table', 'thead', 'tbody', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'dt', 'dd', 'dl', 'pre', 'blockquote', 'form', 'figure', 'figcaption',
]);
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  eacute: 'é', Eacute: 'É', egrave: 'è', agrave: 'à', ecirc: 'ê', ocirc: 'ô', ccedil: 'ç', acirc: 'â',
  icirc: 'î', ucirc: 'û', ugrave: 'ù', euml: 'ë', iuml: 'ï', laquo: '«', raquo: '»',
};

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ' ';
    }
    return NAMED[e] ?? m;
  });
}

function looksHidden(attrs) {
  if (/(^|\s)hidden(\s|=|$)/i.test(attrs)) return true;
  if (/aria-hidden\s*=\s*["']?true/i.test(attrs)) return true;
  const st = /style\s*=\s*("[^"]*"|'[^']*')/i.exec(attrs);
  return !!st && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(st[1]);
}

export function pageToText(html, maxChars = 200_000) {
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<[^>]*>|[^<]+|</g;
  const stack = [];
  let hidden = 0;
  let out = '';
  let m;
  while ((m = re.exec(html))) {
    if (!m[2]) {
      if (m[0][0] !== '<' && !hidden) out += decode(m[0]);
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    if (m[1] === '/') {
      const i = stack.map((s) => s.tag).lastIndexOf(tag);
      if (i >= 0) for (const s of stack.splice(i)) if (s.hidden) hidden--;
      if (BLOCK.has(tag)) out += '\n';
      continue;
    }
    if (VOID.has(tag) || attrs.trimEnd().endsWith('/')) {
      if (BLOCK.has(tag)) out += '\n';
      continue;
    }
    if (RAW.has(tag)) {
      const close = new RegExp('</' + tag + '\\b', 'ig');
      close.lastIndex = re.lastIndex;
      const c = close.exec(html);
      re.lastIndex = c ? c.index : html.length;
      continue;
    }
    const h = SKIP.has(tag) || looksHidden(attrs);
    stack.push({ tag, hidden: h });
    if (h) hidden++;
    if (BLOCK.has(tag)) out += '\n';
    if (out.length > maxChars * 2) break;
  }
  return out
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f​-‏⁠﻿]/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, maxChars);
}

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
