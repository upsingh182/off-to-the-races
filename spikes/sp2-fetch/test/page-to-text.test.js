import test from 'node:test';
import assert from 'node:assert/strict';
import { pageToText, sha256Hex } from '../../shared/page-to-text.js';

test('keeps visible text, one block per line', () => {
  const t = pageToText('<html><body><h1>Run</h1><p>Date:&nbsp;May 16, 2027</p><ul><li>A</li><li>B &amp; C</li></ul></body></html>');
  assert.equal(t, 'Run\nDate: May 16, 2027\nA\nB & C');
});

test('drops scripts, styles, head, comments and hidden elements', () => {
  const t = pageToText(
    '<html><head><title>T</title><script>var a="<p>x</p>";</script><style>p{}</style></head><body>' +
      '<!-- secret --><p>Shown</p><div hidden>H1</div><div style="color:red; display: none">H2</div>' +
      '<p aria-hidden="true">H3</p><noscript>H4</noscript><template><p>H5</p></template><p>Also shown</p></body></html>',
  );
  assert.equal(t, 'Shown\nAlso shown');
});

test('French entities, numeric entities and zero-width characters', () => {
  assert.equal(pageToText('<p>D&eacute;part &#224; 9&#x20;h​30</p>'), 'Départ à 9 h30');
});

test('hash is stable and changes with the text', async () => {
  assert.equal(await sha256Hex('a'), await sha256Hex('a'));
  assert.notEqual(await sha256Hex('a'), await sha256Hex('b'));
  assert.match(await sha256Hex('a'), /^[0-9a-f]{64}$/);
});
