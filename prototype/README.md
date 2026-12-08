# Prototype: race page and race-morning timeline

Static, no build step, no dependencies, no third-party requests. Open `index.html` in a browser.

- Without local data it shows two **fictional** sample races (`data/races.sample.js`).
- With local data: `python3 build-data.py /path/to/races.json` writes `data/races.js`, which is **gitignored**. Real race data never goes in this repo.

What it shows:
- Race list with search and month filter.
- Race page: each fact carries a status (Unconfirmed / Not found) and links to the organiser's site when something is missing.
- Plan my morning: pick a distance, enter your trip time, see when to leave home. Rows are tagged From the listing / Default buffer / Your entry. Unknown start time asks the runner to enter it from the organiser's site.
- "Open directions" links open the runner's own maps app with only the start area filled in.
- Race-week checklist from the listing's details (kit pickup, gear check, getting to the start).

All label strings live in `config.js`. Data text is inserted with `textContent` only.
