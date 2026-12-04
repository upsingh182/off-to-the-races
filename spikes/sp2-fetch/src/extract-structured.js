// Worker-only: pulls JSON-LD blocks and microdata properties with HTMLRewriter (built in, no dependency).
// HTMLRewriter does not exist in Node, so this file is exercised by the live SP2 run, not by node:test.
// Output feeds schemaFacts() in parser.js. Known properties only are used there.
const MAX_BLOCK = 200_000;
const MAX_ENTRIES = 200;

export async function extractStructured(html) {
  const jsonLd = [];
  const microdata = [];
  let ld = '';
  const stack = [];

  const rewriter = new HTMLRewriter()
    .on('script[type="application/ld+json"]', {
      element() {
        ld = '';
      },
      text(t) {
        if (ld.length < MAX_BLOCK) ld += t.text;
        if (t.lastInTextNode) {
          if (jsonLd.length < 20) jsonLd.push(ld.slice(0, MAX_BLOCK));
          ld = '';
        }
      },
    })
    .on('[itemprop]', {
      element(el) {
        if (microdata.length >= MAX_ENTRIES) return;
        const prop = el.getAttribute('itemprop');
        const attr = el.getAttribute('content') ?? el.getAttribute('datetime');
        const entry = { prop, value: attr ?? '' };
        microdata.push(entry);
        if (attr === null && el.onEndTag) {
          stack.push(entry);
          el.onEndTag(() => stack.pop());
        }
      },
      text(t) {
        const top = stack[stack.length - 1];
        if (top && top.value.length < 500) top.value += t.text;
      },
    });

  await rewriter.transform(new Response(html)).text(); // consume so handlers run
  return { jsonLd, microdata };
}
