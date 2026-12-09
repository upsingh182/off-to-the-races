# off-to-the-races

Part of a public portfolio sprint. This repo is public: no personal data, no keys, no real user data.

## Commands
- Run locally: `cd prototype && python3 -m http.server 8765 --bind 127.0.0.1`, then open http://localhost:8765/
- Tests: `python3 -m unittest discover -s tests` (from the repo root); `node --test --test-reporter=tap tests/*.node.test.js` (race page text, timeline.js, the parked Functions, send.js); `python3 tests/browser_header_check.py` (real Chrome, 127.0.0.1); browser pages (with the server above running): http://localhost:8765/tests/journey.test.html and http://localhost:8765/tests/timeline.test.html
- Lint / typecheck: none yet
- Evals: rule-based extraction, checked against a golden set kept in the private workspace (no LLM evals: no model is used)

## Rules
- Run git from inside this folder, never `git -C`. Never commit with `--no-verify`.
- Real secrets live only in `.env` (gitignored). `.env.example` lists variable names with no values.
- Test and sample data are synthetic. Interviewees are P1, P2, and so on.
- Done means the test and eval commands above pass. Show the command you ran and its output.

## Gotchas
- The full province name is blocked by the commit hook; write BC. Province normalisation lives in the private parser.
