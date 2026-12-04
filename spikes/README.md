# Spikes (throwaway)

Gate 5b experiments for the race-day planner. **Throwaway code: never promoted to the product without gates 6-10** (design, build, review, security, tech panel). Written without being run; nothing here has been executed yet.

- **No AI anywhere** (Option B). No API keys, no Cloudflare account, no secrets.
- Everything runs on U's Mac. Never `wrangler login`, never `wrangler deploy`.
- Output holds results only: counts, per-domain status, fact status and normalised values, source URL, checked date, text hash. No page copies, no person names, no emails or phone numbers.

## What is here
| Path | What |
|---|---|
| `sp1-cdx/query.js` | SP1: Common Crawl CDX **URL index** queries for candidate Canadian race URLs (Node built-ins only). Output: URLs only. |
| `sp2-fetch/src/` | SP2: fetcher Worker (`worker.js`), pipeline, schema.org + text parser, strict EN/FR date/time reader |
| `shared/` | Code both the Worker and the Node tests import (J3): `page-to-text.js`, `net-policy.js` (SR-1), `safe-fetch.js`, `robots.js`, `denylist.js` |
| `sp2-fetch/freeze-sample.js` | Picks 20 approved pages at random, records seed and SHA-256 (AM4) |
| `sp2-fetch/run-frozen.js` | Runs the frozen list through the local Worker, paced, writes results |
| `*/test/` | `node:test` tests, synthetic fixtures only (example.org) |

## Install (U, once Security's conditions are met)
Security's conditions are in the gate 5b dependency check (R8). In short:
1. `uname -m` shows `arm64`. Node 24 LTS (`brew install node@24`, keg-only: add `$(brew --prefix node@24)/bin` to PATH). `.nvmrc` says `24`.
2. `.npmrc` here sets `ignore-scripts=true`. `node_modules/` is gitignored. Only one dependency: `wrangler@4.171.0` (exact, devDependency). Skip `@cloudflare/workers-types`.
3. There is **no lockfile yet**. Generate it once, from `spikes/`:
   `npm install --save-dev --save-exact --ignore-scripts wrangler@4.171.0`
   Then **stop**. Security reviews `package-lock.json` before the first run: every `resolved` URL on registry.npmjs.org; `hasInstallScript` only on workerd, esbuild, fsevents; `npm audit signatures` passes; `npm audit` shows no high or critical findings.
4. From then on, only `npm ci --ignore-scripts`.
5. Check: `npx wrangler --version` and `npx workerd --version`.

## Run (after install and lockfile review)
All commands from `spikes/`. Always `WRANGLER_SEND_METRICS=false`.

```
npm test                                    # no network, no Worker needed
node sp1-cdx/query.js --dry-run             # prints planned CDX queries, no network
node sp1-cdx/query.js --max-pages 1         # SP1 live, FIRST run: one page per province (m8); out/sp1-candidates.json
WRANGLER_SEND_METRICS=false npx wrangler dev --local --ip 127.0.0.1 -c sp2-fetch/wrangler.toml   # = npm run sp2:dev
```

SP2 live run, in order:
1. Security reviews the fetcher's SSRF and deny-list behaviour (tests first) **before any live fetch**.
2. U hand-makes `approved-domains.json` (see `sp2-fetch/approved-domains.example.json`): approved domains with `terms_url` and `terms_date`, robots and terms checked first (R10). Gitignored until U reviews.
3. Freeze the list **before** running: `node sp2-fetch/freeze-sample.js --input approved-domains.json --demo <demo race URL>` (add `--seed N` to choose the seed; otherwise one is generated and recorded). Writes `out/sp2-frozen-sample.json` and `.sha256`. It refuses to overwrite. The demo race is named in the file; if it was not drawn it is added and excluded from the metrics.
4. Worker running (`npm run sp2:dev`), then `node sp2-fetch/run-frozen.js`. It verifies the SHA-256, runs pages one at a time, at least 5 s apart per domain, and writes `out/sp2-results.json` (summary and per-page results).

## Controls built in
SR-1/R17: http(s) only, ports 80 and 443 only, no credentials in URLs, DNS (DoH, A and AAAA) checked on **every hop**, reject loopback, private, link-local (incl. 169.254.169.254), CGNAT, IPv6 ULA/link-local/multicast, NAT64, 6to4, IPv4-mapped IPv6, odd IPv4 spellings; at most 3 manual redirects. SR-2: 2 MB, 10 s per request, `text/html` only, at least 5 s per domain. SR-3: User-Agent `OffToTheRacesSpike/0.1 (+https://github.com/upsingh182/off-to-the-races; research spike, honours robots.txt)`. SR-4: robots.txt before each fetch, on every hop (5xx, other 4xx or unreachable = disallow; 404/410 = no file). SR-5: deny-list (`shared/denylist.js`, starter list for U and Security to tune, U adds the alias and short-link domains from his private blocklist by hand (m3); none are invented here). SR-7/R23: results only. R24: Worker has no bindings, vars, secrets, routes or workers.dev; it refuses requests that carry an `Origin` header, a non-local host, a `sec-fetch-site` other than absent or `none`, a missing `x-otr-spike: 1` header or a content type other than `application/json` (`run-frozen.js` sends both headers; guards live in `sp2-fetch/src/handler.js`). SR-2/M1: a robots `Crawl-delay` longer than our 5 s gap skips the domain. m5: `source_url` and SP1 candidates keep origin and path only, no query or fragment.

**The HTTP guards are local-only (m8).** Production uses a service binding with no public route (R24), re-reviewed at G6.

Status rules (R20, R27): **confirmed** = schema.org value matches the visible text, or two organiser sources agree; **unconfirmed** = read by code from the visible text of one organiser page; **unknown** = unreadable, ambiguous, or disagreeing (including schema.org vs text). Invisible markup alone never confirms.

## Known gaps (honest limits)
- Local workerd egresses from U's home IP: "block rate" is a home-IP proxy, and a pass means "code logic passes", not "SR-1 proven on Cloudflare".
- DoH check plus the runtime's own DNS lookup is not IP pinning (rebinding window). Approved compensating controls only: no secrets or bindings, DNS check on every hop.
- Local workerd does not enforce the 10 ms CPU limit and the Worker has no usable clock. CPU per page is **not measured** by this code yet.
- `extract-structured.js` uses `HTMLRewriter`, which Node does not have, so it is exercised only by the live run. Tests use a small stand-in extractor (`test/helpers.js`).
- Text hidden by CSS classes (not inline style or `hidden`) is not detected by `page-to-text.js`.
- Location is free text from a label line; it could in principle contain a person's name. The date and time fields cannot.
- CDX `url:` regex filter syntax and `*.ca` whole-TLD queries are unverified: run `--dry-run`, then a small first run.
- The per-domain gap is kept in isolate memory; `run-frozen.js` paces too.
- Local workerd can reach U's LAN and localhost, so "no bindings" is weaker here than on Cloudflare (m6, accepted for the spike only because inputs are U-approved domains). Never run it against a URL outside the frozen list. A pass proves code logic, not SR-1 on Cloudflare.
- U spot-checks `out/sp2-results.json` for personal names (location free text, m7) before sharing it. Nothing from it goes in the repo.
- The first CDX run uses `--max-pages 1` (m8); `query.js` takes `--max-pages` already.
