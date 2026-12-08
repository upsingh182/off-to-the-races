// Journey tests: load the real app (../index.html) in a same-origin frame and drive it
// through the DOM and hash changes, the way a runner would.
// Expected values are worked out by hand from the requirements, never copied from app output.
// Defaults from the requirements: arrive 45 min before the start, first race +15 min,
// corral 10 min, gear check 15 min, trip default 30 min.
(function () {
  "use strict";

  const frame = document.getElementById("app-frame");
  const cases = [];
  let win = null; // the app's window
  let blobs = []; // Blobs the app handed to URL.createObjectURL
  let blobUrls = new Map(); // blob: URL -> the Blob it was made from, so a link's own file can be read
  let errors = []; // uncaught errors inside the app's window

  function record(name, ok, detail) {
    cases.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  }
  // One case made of several checks: passes only if all pass; the detail names each check that failed.
  function checkAll(name, checks) {
    const failed = checks.filter((c) => !c[1]);
    record(name, failed.length === 0, failed.map((c) => c[0] + (c[2] === undefined ? "" : " [" + String(c[2]).slice(0, 160) + "]")).join("; "));
  }
  // A step marked this way is listed as SKIP with its reason and never counts as a pass.
  function skip(reason, fn) {
    fn.skipReason = reason;
    return fn;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms) {
    const t0 = Date.now();
    const limit = ms || 3000;
    for (;;) {
      let v = null;
      try {
        v = fn();
      } catch (e) {
        v = null;
      }
      if (v) return v;
      if (Date.now() - t0 > limit) return null;
      await sleep(25);
    }
  }

  // Network calls and resource loads seen in any app window. Never reset, so a whole run can be checked.
  // The wrappers go in on frame load, after app.js has run; a request made earlier still shows up in the
  // resource list collected below.
  const netCalls = [];
  const fetchCalls = []; // gate 11: { url, method, body, credentials, mode, referrerPolicy } for every fetch seen in an app window
  const resources = [];
  function collectResources() {
    try {
      if (win) for (const e of win.performance.getEntriesByType("resource")) resources.push(e.name);
    } catch (e) {
      // frame not ready yet
    }
  }
  function wrapCall(obj, prop, label) {
    if (!obj || typeof obj[prop] !== "function") return;
    const orig = obj[prop];
    obj[prop] = function (...args) {
      netCalls.push(label);
      return orig.apply(this, args);
    };
  }

  function instrument(w) {
    blobs = [];
    blobUrls = new Map();
    errors = [];
    // Gate 11: fetch is allowed only from send.js, as a same-origin POST to /api/report or /api/event (S2).
    // Each call is recorded with its options so the network step can check them.
    if (typeof w.fetch === "function") {
      const origFetch = w.fetch;
      w.fetch = function (input, init) {
        const o = init || {};
        fetchCalls.push({ url: String(input && input.url ? input.url : input), method: o.method, body: o.body, credentials: o.credentials, mode: o.mode, referrerPolicy: o.referrerPolicy });
        return origFetch.apply(this, arguments);
      };
    }
    wrapCall(w.navigator, "sendBeacon", "sendBeacon");
    wrapCall(w.XMLHttpRequest && w.XMLHttpRequest.prototype, "open", "XMLHttpRequest");
    w.addEventListener("error", (e) => errors.push(String(e.message || e)));
    w.addEventListener("unhandledrejection", (e) => errors.push("unhandled rejection: " + String(e.reason)));
    const orig = w.URL.createObjectURL.bind(w.URL);
    w.URL.createObjectURL = function (b) {
      blobs.push(b);
      const u = orig(b);
      blobUrls.set(u, b);
      return u;
    };
    // Never let a click start a download or leave the page.
    w.document.addEventListener(
      "click",
      (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a") : null;
        if (a && (a.hasAttribute("download") || a.target === "_blank")) e.preventDefault();
      },
      true,
    );
  }

  // ---------- Test clock ----------
  // The app deletes a plan the day after its race (SR-25), using the real date. Every test page load is
  // pinned to CLOCK through ?now= (journey.clock.js), so the journey gives the same result on any day.
  // CLOCK is before the earliest 2027 race in every data set used here; listLoads checks that for the
  // public data. A load that names its own ?now= (retention checks) keeps it.
  const CLOCK = "2026-12-15";
  function pin(src) {
    const i = src.indexOf("#");
    const path = i >= 0 ? src.slice(0, i) : src;
    const hash = i >= 0 ? src.slice(i) : "";
    if (/[?&]now=/.test(path)) return src;
    return path + (path.indexOf("?") >= 0 ? "&" : "?") + "now=" + CLOCK + hash;
  }
  // Fail the step (it throws) if the app's window doesn't see the pinned day, so a missing clock script
  // can never let a test silently run on the real date.
  function assertPinned(w, src) {
    // ?now=YYYY-MM-DD pins noon local time; ?now=YYYY-MM-DDTHH:MM pins that local time (issue #47 round 2).
    const m = /[?&]now=(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?(?:&|$)/.exec(w.location.search);
    if (!m) throw new Error("test clock: no ?now= on " + src);
    const want = new w.Date(m[1] + "T" + (m[2] || "12:00") + ":00").getTime();
    if (want !== want) throw new Error("test clock: malformed ?now= on " + src);
    if (w.Date.now() !== want || new w.Date().getTime() !== want) throw new Error("test clock not active on " + src + " (journey.clock.js missing?)");
  }
  // unpinned: only for the index.html smoke load, which has no clock script and stores no plan.
  function load(src, unpinned) {
    collectResources();
    const url = unpinned ? src : pin(src);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timed out loading " + url)), 10000);
      frame.onload = () => {
        clearTimeout(to);
        win = frame.contentWindow;
        try {
          if (!unpinned) assertPinned(win, url);
        } catch (e) {
          return reject(e);
        }
        instrument(win);
        resolve(win);
      };
      frame.src = url;
    });
  }
  function reload() {
    collectResources();
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timed out reloading")), 10000);
      frame.onload = () => {
        clearTimeout(to);
        win = frame.contentWindow;
        try {
          assertPinned(win, "reload of " + win.location.pathname);
        } catch (e) {
          return reject(e);
        }
        instrument(win);
        resolve(win);
      };
      win.location.reload();
    });
  }

  // ---------- DOM helpers ----------
  const doc = () => win.document;
  const appEl = () => doc().getElementById("app");
  const appText = () => (appEl() ? appEl().textContent : "");
  const raceLinks = () => [...doc().querySelectorAll('#app a[href^="#/race/"]')];
  const h1Text = () => {
    const h = doc().querySelector("#app h1");
    return h ? h.textContent.trim() : "";
  };
  function leaveLabel() {
    const m = appText().match(/Leave home by (\d{1,2}:\d{2} [AP]M)/);
    return m ? m[1] : null;
  }
  function inputByLabel(re) {
    for (const lab of doc().querySelectorAll("#app label")) {
      if (!re.test(lab.textContent)) continue;
      if (lab.htmlFor) {
        const x = doc().getElementById(lab.htmlFor);
        if (x) return x;
      }
      const inner = lab.querySelector("input, select");
      if (inner) return inner;
    }
    return null;
  }
  const tripInput = () => doc().getElementById("trip") || inputByLabel(/trip/i);
  const distSelect = () => doc().getElementById("dist") || inputByLabel(/distance/i);
  const firstRaceBox = () => doc().getElementById("first") || inputByLabel(/first race/i);
  const startInput = () => doc().getElementById("ustart") || inputByLabel(/^\s*start time/i);
  function fire(el, type) {
    el.dispatchEvent(new win.Event(type, { bubbles: true }));
  }
  // Set a whole value the way a finished edit does: input, then change.
  function setValue(el, v) {
    el.focus();
    el.value = v;
    fire(el, "input");
    fire(el, "change");
  }
  // Type character by character: input events only, no change (the field keeps focus while typing).
  function typeChars(el, s) {
    el.focus();
    el.value = "";
    for (const ch of s) {
      el.value += ch;
      fire(el, "input");
    }
  }
  function go(hash) {
    win.location.hash = hash;
  }
  function timelineRow(re) {
    return [...doc().querySelectorAll("#app li")].find((li) => re.test(li.textContent)) || null;
  }
  function visibleText(node) {
    const c = node.cloneNode(true);
    c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    return c.textContent.trim();
  }
  function storedKeys() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i));
    return out;
  }
  // Reads the file behind the calendar link's own href (the blob that URL was made from), never just the
  // latest blob the app made. The href is read again after the click, in case the app builds it on click.
  async function clickCalendarAndRead() {
    const a = [...doc().querySelectorAll("#app a")].find((x) => /calendar/i.test(x.textContent));
    if (!a) return { link: false, text: null, a: null };
    a.click();
    const b = await waitFor(() => blobUrls.get(a.getAttribute("href") || "") || null, 1000);
    const text = b && /calendar/i.test(b.type || "") ? await b.text() : null;
    return { link: true, text, a };
  }
  function icsLines(t) {
    return t.split(/\r?\n/);
  }
  function notFoundShown(label) {
    const t = appText();
    const backLink = [...doc().querySelectorAll("#app a")].find((a) => {
      const h = a.getAttribute("href") || "";
      return (h === "#/" || h === "#" || h === "" || h === "./" || h === "index.html") && /back|all races|list/i.test(a.textContent);
    });
    record(label + ": shows 'Race not found'", /Race not found/i.test(t), t.slice(0, 120));
    record(label + ": has a link back to the race list", !!backLink, backLink ? backLink.getAttribute("href") : "no link");
    return backLink;
  }

  // ---------- Security helpers (hostile input, SR-12, SR-14, SR-16, SR-25) ----------
  // Tags the app is allowed to build inside #app. Anything else means data reached the DOM as markup.
  const ALLOWED_TAGS = new Set(
    // button: the Clear my data delete controls (tech panel gate 10, finding 13). No data text becomes a button.
    "h1 h2 h3 p a span div section header footer ul ol li table thead tbody tr th td strong small label input select option button".split(" "),
  );
  function domAudit() {
    const badTags = new Set();
    const onAttrs = [];
    for (const n of doc().querySelectorAll("#app *")) {
      const t = n.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(t)) badTags.add(t);
      for (const a of n.attributes) if (/^on/i.test(a.name)) onAttrs.push(t + "[" + a.name + "]");
    }
    return { badTags: [...badTags], onAttrs };
  }
  // The page policy would block a payload even if a sink existed, so the flag alone proves little:
  // every markup check also audits the DOM.
  const flagUnset = () => win.__x === undefined && window.__x === undefined;
  const listShown = () => !!doc().querySelector('#app input[type="search"]');
  async function toList() {
    go("#/");
    return waitFor(listShown, 800);
  }
  // Open a race from the list, so a stale race page can't pass for the new one.
  async function openRace(id) {
    await toList();
    go("#/race/" + encodeURIComponent(id));
    return waitFor(() => (doc().getElementById("dist") || /Race not found/i.test(appText()) ? true : null), 800);
  }
  async function raceIcs(id) {
    await openRace(id);
    const t = tripInput();
    if (!t) return { link: false, text: null, a: null };
    setValue(t, "30");
    await waitFor(() => leaveLabel(), 800);
    const a = [...doc().querySelectorAll("#app a")].find((x) => /calendar/i.test(x.textContent)) || null;
    const r = await clickCalendarAndRead();
    return Object.assign(r, { a });
  }
  // RFC 5545: a CRLF followed by a space or tab continues the line. Unfold first, then judge lines.
  const icsUnfold = (t) => t.replace(/\r\n[ \t]/g, "");
  function icsStrict(t) {
    const l = icsUnfold(t).split("\r\n");
    if (l[l.length - 1] === "") l.pop();
    return l;
  }
  // How a lenient calendar app reads it: any CR or LF ends a line.
  const icsLenient = (t) => icsUnfold(t).split(/\r\n|\r|\n/).filter(Boolean);
  const ICS_PROPS = /^(BEGIN|END|VERSION|PRODID|UID|DTSTAMP|DTSTART|DTEND|SUMMARY|DESCRIPTION|TRIGGER|ACTION):/;
  const show = (s) => String(JSON.stringify(s)).slice(0, 160); // String(): JSON.stringify(undefined) is undefined
  // A link is fine if it stays in the app (#/), is the .ics blob, or is https to a known host.
  const DATA_HOSTS = ["example.org"]; // the organiser and registration host used by the fixture data
  function hrefProblem(h) {
    if (h.startsWith("#/")) return null;
    // Gate 11 round 3 (F11B-12): the footer's two fixed site pages, exact values only.
    if (/^(?:\/|\.\/)?(?:privacy|terms)\.html$/.test(h)) return null;
    if (h.startsWith("blob:" + win.location.origin + "/")) return null;
    let u;
    try {
      u = new URL(h);
    } catch (e) {
      return "unparsable " + h.slice(0, 60);
    }
    if (u.protocol !== "https:") return "not https: " + h.slice(0, 60);
    const host = u.hostname;
    const ok =
      DATA_HOSTS.includes(host) ||
      host === "therunningdirectory.ca" ||
      host === "maps.apple.com" ||
      (host === "www.google.com" && u.pathname.startsWith("/maps/dir/"));
    return ok ? null : "host not allowed: " + host;
  }
  const appHrefs = () => [...doc().querySelectorAll("#app a[href]")].map((a) => a.getAttribute("href"));
  function clearOtr(prefix) {
    for (const k of storedKeys()) if (k && k.indexOf(prefix || "otr:") === 0) localStorage.removeItem(k);
  }

  // ---------- UX-fix helpers ----------
  const FIX = "fixture-run-2027"; // synthetic race: 0 = 10K at 7:00 AM, 1 = Midnight 5K at 12:30 AM, 2 = 3K Walk, no start
  const headlineText = () => {
    const h = doc().getElementById("headline") || doc().querySelector("#app [aria-live]");
    return h ? h.textContent.trim() : "";
  };
  // The timeline row for the start: "<time>[ (day before)]Start<tag>", not "Arrive at the start area".
  function startRow() {
    for (const li of doc().querySelectorAll("#app li")) {
      const m = li.textContent.match(/^\s*(\d{1,2}:\d{2} [AP]M)(?: \(day before\))?\s*Start(?!\s*area)/);
      if (m) return { li, time: m[1], text: li.textContent };
    }
    return null;
  }
  const labelFor = (id) => {
    const l = doc().querySelector('#app label[for="' + id + '"]');
    return l ? l.textContent.trim() : "";
  };
  // WCAG 2.x relative luminance and contrast ratio, written from the WCAG definition.
  function parseRgb(s) {
    const m = /^rgba?\(([^)]+)\)$/.exec(String(s).trim());
    if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function luminance(c) {
    const lin = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }
  const contrastOnWhite = (c) => 1.05 / (luminance(c) + 0.05);
  function borderProblems(el, label) {
    if (!el) return [label + ": control missing"];
    const cs = win.getComputedStyle(el);
    const out = [];
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const c = parseRgb(cs["border" + side + "Color"]);
      const w = parseFloat(cs["border" + side + "Width"]);
      const style = cs["border" + side + "Style"];
      if (!c) out.push(label + " " + side + ": unreadable colour " + cs["border" + side + "Color"]);
      else if (c.a !== 1) out.push(label + " " + side + ": colour not opaque");
      else if (!(w >= 1) || style === "none" || style === "hidden") out.push(label + " " + side + ": no visible border");
      else {
        const r = contrastOnWhite(c);
        if (!(r >= 3)) out.push(label + " " + side + ": " + r.toFixed(2) + ":1");
      }
    }
    return out;
  }

  // ---------- Steps ----------
  // The public-data steps run on journey.public.html: the real app, the committed public data and the test
  // clock. They use three real public races. The data file is rebuilt from time to time, so each step that
  // relies on a race's values checks them first ("test data precondition") and stops if they changed.
  const PUBLIC_PAGE = "journey.public.html";
  const RR = "running-room-new-year-s-run-victoria-2027"; // public race: 1K Kids Walk/Run, 9:30 AM, Sun Jan 10 2027
  const HATLEY = "hatley-castle-8k-2027"; // public race with no organiser listed
  const HATLEY_SITE = "https://www.islandseries.org/product/hatley-castle-8k/";
  const RFW = "2027-run-for-water-5k"; // public race (outside-link checks)
  const raceData = () => win.OTR_RACES || win.OTR_PUBLIC_RACES || [];
  const raceById = (id) => raceData().find((r) => r.id === id) || null;
  function precondition(what, ok, detail) {
    record("test data precondition: " + what, ok, detail);
    return !!ok;
  }
  // The index.html scripts, in order, for comparison with the public test page.
  const scriptSrcs = () => [...doc().querySelectorAll("script[src]")].map((x) => x.getAttribute("src").replace(/^\.\.\//, "").replace(/^tests\//, ""));

  // ---------- Surface helpers (CEO decision Dec 6 2026) ----------
  const SURF_PAGE = "journey.surface.html";
  // Fixture races whose surface is not one of Road, Trail, Track, Mixed: null, "Gravel", "trail", no key, markup.
  const NO_SURFACE = ["surf-null-mar", "surf-gravel-apr", "surf-lower-apr", "surf-missing-may", "surf-markup-may"];
  // #app text with a space between text nodes, so "Surface" in one element and "Trail" in the next read as "Surface Trail".
  function spacedText(node) {
    if (!node) return "";
    const w = doc().createTreeWalker(node, 4); // NodeFilter.SHOW_TEXT
    const out = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.nodeValue);
    return out.join(" ").replace(/\s+/g, " ").trim();
  }
  // The deepest element whose text starts with "Surface" (the label or the whole line).
  function surfaceNode() {
    let best = null;
    for (const n of doc().querySelectorAll("#app *")) if (/^\s*Surface\b/.test(n.textContent) && !n.querySelector("select")) best = n;
    return best;
  }
  function labelOf(ctrl) {
    if (ctrl.id) {
      const l = doc().querySelector('#app label[for="' + ctrl.id + '"]');
      if (l) return l;
    }
    return ctrl.closest("label");
  }
  // Found only through a visible <label> that names "surface" (an aria-label alone does not count).
  const surfaceSelect = () => {
    const x = inputByLabel(/surface/i);
    return x && x.tagName === "SELECT" ? x : null;
  };
  const monthSelect = () => doc().querySelector('#app select[aria-label="Month"]') || inputByLabel(/month/i);
  const countEl = () => [...doc().querySelectorAll("#app [aria-live], #app [role=status], #app p")].find((x) => /^\d+ races?$/.test(x.textContent.trim())) || null;
  // Choose an option by its visible text, then fire input and change (what a keyboard or mouse choice does).
  function pickSurface(sel, text) {
    const i = [...sel.options].findIndex((o) => o.textContent.trim() === text);
    sel.focus();
    sel.selectedIndex = i;
    fire(sel, "input");
    fire(sel, "change");
  }
  const listIds = () => raceLinks().map((a) => decodeURIComponent(a.getAttribute("href").slice("#/race/".length))).sort();


  // ---------- Gate 11 round 2: usage wiring helpers ----------
  const USAGE_PAGE = "journey.usage.html";
  const UR = "usage-run-2027";
  const UT = "usage-trail-2027";
  const UH = "usage-hidden-2027"; // hidden by journey.usage.config.js
  const REPORT_THANKS = "Thanks. A person will check this against the organiser's site.";
  // Tech panel r2 finding 7: the buttons stay disabled after a failure, so the message says to reload.
  const REPORT_FAILED = "Couldn't send. Reload the page to try again.";
  // Events with a call site in this build (design section 3); the two postal events wait for postal search.
  const USAGE_WIRED = ["site_open", "race_open", "search_text_used", "filter_surface_used", "plan_shown", "calendar_download",
    "directions_open", "organiser_link_click", "registration_link_click", "report_opened", "plans_cleared"];
  const usageSeen = []; // every recorded call from every usage step, for the shape check at the end
  const ucalls = () => (win && Array.isArray(win.__otrUsageCalls) ? win.__otrUsageCalls.slice() : []);
  const tracks = (name) => ucalls().filter((c) => c.fn === "track" && c.args[0] === name).length;
  const reports = () => ucalls().filter((c) => c.fn === "report");
  let harvested = null;
  function harvest() {
    // Adds this window's calls not yet harvested (a window's list only grows).
    const list = win && win.__otrUsageCalls;
    if (!Array.isArray(list)) return;
    const start = harvested && harvested.list === list ? harvested.n : 0;
    for (const c of list.slice(start)) usageSeen.push({ fn: c.fn, args: c.args.slice() });
    harvested = { list, n: list.length };
  }
  function reportTrigger() {
    return [...doc().querySelectorAll("#app summary, #app button")].find((x) => x.textContent.trim() === "Report a wrong fact") || null;
  }
  function choiceButtons() {
    const labels = ((win.OTR_CONFIG.usage || {}).choices || []).map((c) => c.label);
    return [...doc().querySelectorAll("#app button")].filter((b) => labels.includes(b.textContent.trim()));
  }
  // checkVisibility() is false inside a closed <details> (content-visibility); getClientRects() is not.
  const visible = (el) => !!el && (typeof el.checkVisibility === "function" ? el.checkVisibility() : el.getClientRects().length > 0);
  const otrSnapshot = () => JSON.stringify(storedKeys().filter((k) => k && k.indexOf("otr:") === 0).sort().map((k) => [k, localStorage.getItem(k)]));
  // ---------- Fact age helpers (issue #47, CEO decision Dec 7 2026, option B; written test-first) ----------
  // Contract: a race's per-race date is checked_on ("YYYY-MM-DD", a real calendar day); missing or malformed means
  // "absent" and the date falls back to window.OTR_PUBLIC_SAVED_ON (same validity rule). A race is stale when the
  // viewer's local today is more than 14 days after that date (day 14 fresh, day 15 stale). When stale, the race page
  // shows one line beneath the fact rows and above "Plan my morning", with every fact still shown:
  //   https organiser link: "Last checked on Dec 5, 2026. Details on organiser's website" ("organiser's website" is the link)
  //   no usable https link: "Last checked on Dec 5, 2026. Details on the organiser's website." (no link)
  // Wording: CEO decision Dec 7 2026 (round 3): "Last checked on", never "Last updated on". "Checked" is the maintainer's
  // own re-check (checked_on, else the public saved-on date); the listing's source_checked never counts.
  // Fresh, or no valid date at all: no such line. List pages unchanged. Expected dates below are written by hand.
  const STALE_PAGE = "journey.stale.html";
  let staleLoadN = 0; // every load gets its own query string, so a load never differs from the last only by its hash
  let staleCur = null; // "extra|now" of the fact-age page in the frame; same day and mode: move by hash, no reload
  const normText = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const staleWithLink = (date) => "Last checked on " + date + ". Details on organiser's website";
  const staleNoLink = (date) => "Last checked on " + date + ". Details on the organiser's website.";
  // The deepest elements in #app whose text starts with "Last checked on", or with the retired "Last updated on" (so a
  // line in the old wording is found and fails the text check instead of passing as "no line").
  const OLD_WORDING = "Last updated on";
  function staleLines() {
    const starts = (n) => /^Last (?:checked|updated) on\b/.test(normText(n.textContent));
    return [...doc().querySelectorAll("#app *")].filter((n) => starts(n) && ![...n.children].some(starts));
  }
  // Fewer page loads keep the run inside CI's virtual-time budget: one load per day and mode, then the race is opened
  // from the list by hash (openRace), which renders it afresh. fresh: always load the page again.
  async function openStale(id, now, extra, fresh) {
    const key = (extra || "") + "|" + now;
    const here = win && /\/journey\.stale\.html$/.test(win.location.pathname) && new RegExp("[?&]now=" + now + "(?:&|$)").test(win.location.search);
    if (fresh || staleCur !== key || !here) {
      staleLoadN++;
      await load(STALE_PAGE + "?" + (extra ? extra + "&" : "") + "n=" + staleLoadN + "&now=" + now + "#/");
      staleCur = key;
      await waitFor(listShown, 1500);
    }
    return openRace(id);
  }
  // The checks for a page that must show the stale line. href null: the no-link wording, with no link in the line.
  function staleChecks(id, date, href) {
    const lines = staleLines();
    const line = lines[0] || null;
    const t = line ? normText(line.textContent) : "";
    const links = line ? [...line.querySelectorAll("a")] : [];
    const a = links[0] || null;
    const rel = a ? (a.getAttribute("rel") || "").split(/\s+/) : [];
    const facts = doc().querySelector('#app section[aria-label="Race facts"]');
    const factRows = facts ? [...facts.querySelectorAll(".fact")] : [];
    const lastFact = factRows[factRows.length - 1] || null;
    const planH2 = [...doc().querySelectorAll("#app h2")].find((h) => /Plan my morning/.test(h.textContent)) || null;
    const F = 4; // Node.DOCUMENT_POSITION_FOLLOWING
    const checks = [
      ["race page shown", h1Text() === "Fact Age " + id, h1Text()],
      ["exactly one 'Last checked on' line", lines.length === 1, lines.length],
      ["the retired wording 'Last updated on' appears nowhere", appText().indexOf(OLD_WORDING) < 0, normText(t)],
      ["line visible", !!line && visible(line)],
    ];
    if (href) {
      checks.push(["text is '" + staleWithLink(date) + "'", t === staleWithLink(date) || t === staleWithLink(date) + ".", t]);
      checks.push(["one link in the line", links.length === 1, links.length]);
      checks.push(["link text is exactly \"organiser's website\"", !!a && normText(a.textContent) === "organiser's website", a && a.textContent]);
      checks.push(["link href is the organiser URL " + href, !!a && a.getAttribute("href") === href, a && a.getAttribute("href")]);
      checks.push(["link opens a new tab with rel noopener noreferrer (like every outside link)", !!a && a.getAttribute("target") === "_blank" && rel.includes("noopener") && rel.includes("noreferrer"), a && a.getAttribute("target") + " / " + rel.join(" ")]);
    } else {
      checks.push(["text is '" + staleNoLink(date) + "'", t === staleNoLink(date), t]);
      checks.push(["no link in the line", links.length === 0, links.map((x) => x.getAttribute("href")).join(",")]);
    }
    checks.push(["line comes after the last fact row", !!lastFact && !!line && !lastFact.contains(line) && !!(lastFact.compareDocumentPosition(line) & F), factRows.length]);
    checks.push(["line comes before 'Plan my morning'", !!planH2 && !!line && !!(line.compareDocumentPosition(planH2) & F)]);
    checks.push(["facts still shown (organiser, start area, 5K, 9:00 AM, CAD $30)", ["Example Running Club", "Example Park", "5K", "9:00 AM", "CAD $30"].every((s) => appText().indexOf(s) >= 0)]);
    checks.push(["no 'null', 'undefined', 'NaN' or 'Invalid Date' shown", !/\bnull\b|undefined|NaN|Invalid Date/.test(appText()), appText().slice(0, 160)]);
    return checks;
  }
  function freshChecks(id) {
    return [
      ["race page shown", h1Text() === "Fact Age " + id, h1Text()],
      ["no 'Last checked on' line (nor the retired 'Last updated on')", staleLines().length === 0 && appText().indexOf("Last checked on") < 0 && appText().indexOf(OLD_WORDING) < 0, normText((staleLines()[0] || {}).textContent)],
      ["no 'null', 'undefined', 'NaN' or 'Invalid Date' shown", !/\bnull\b|undefined|NaN|Invalid Date/.test(appText()), appText().slice(0, 160)],
    ];
  }
  async function expectStale(label, id, now, date, href, extra) {
    await openStale(id, now, extra);
    checkAll(label, staleChecks(id, date, href));
  }
  async function expectFresh(label, id, now, extra) {
    await openStale(id, now, extra);
    checkAll(label, freshChecks(id));
  }
  // #app text with the stale line removed (from a copy), for "nothing else changed" comparisons.
  function textWithoutStaleLine(root) {
    const r = root || appEl();
    if (!r) return "";
    const lines = staleLines();
    const c = r.cloneNode(true);
    const all = [...r.querySelectorAll("*")];
    const call = [...c.querySelectorAll("*")];
    for (const l of lines) {
      const i = all.indexOf(l);
      if (i >= 0) call[i].remove();
    }
    return normText(c.textContent);
  }

  const steps = [
    async function indexSmoke() {
      // index.html, as shipped (no test clock). Storage is empty, so the real date can't change anything here.
      clearOtr("otr:");
      await load("../index.html", true);
      const n = await waitFor(() => raceLinks().length || null);
      // CI has only the public file (30 races). A local private races.js, if present, takes priority.
      const expected = win.OTR_RACES ? win.OTR_RACES.length : 30;
      record(`index.html: list shows ${expected} races` + (win.OTR_RACES ? " (local private data loaded)" : " (public data)"), n === expected, "links: " + n);
      record("index.html loads no test clock", scriptSrcs().every((x) => !/clock/i.test(x)) && !/[?&]now=/.test(win.location.search), scriptSrcs().join(","));
      const shipped = scriptSrcs().filter((x) => x !== "data/races.js");
      await load(PUBLIC_PAGE);
      const tested = scriptSrcs().filter((x) => x !== "journey.clock.js");
      record("the public test page loads index.html's scripts (minus the private data file) plus the clock, in order", JSON.stringify(shipped) === JSON.stringify(tested), shipped.join(",") + " vs " + tested.join(","));
    },
    async function listLoads() {
      clearOtr("otr:");
      await load(PUBLIC_PAGE);
      const n = await waitFor(() => raceLinks().length || null);
      record("public test page: list shows 30 races", n === 30 && !win.OTR_RACES, "links: " + n);
      record("public data file has 30 races", (win.OTR_PUBLIC_RACES || []).length === 30, (win.OTR_PUBLIC_RACES || []).length);
      const late = raceData().filter((r) => !(String(r.date_end || r.date_start) > CLOCK)).map((r) => r.id);
      precondition("the test clock (" + CLOCK + ") is before every race's last day", late.length === 0, late.join(", "));
      const countLine = [...doc().querySelectorAll("#app p, #app [aria-live]")].map((x) => x.textContent.trim()).find((t) => /^\d+ races?$/.test(t));
      record("race count line says the same number", countLine === "30 races", countLine);
    },
    async function searchFilters() {
      const hits = raceData().filter((r) => (r.name + " " + (r.location || "")).toLowerCase().indexOf("hatley castle") >= 0).map((r) => r.id);
      if (!precondition("exactly one race matches 'Hatley Castle', and it is " + HATLEY, hits.length === 1 && hits[0] === HATLEY, hits.join(", "))) return;
      const s = doc().querySelector('#app input[type="search"]');
      record("search box present", !!s);
      if (!s) return;
      setValue(s, "Hatley Castle");
      const one = await waitFor(() => raceLinks().length === 1);
      record("search 'Hatley Castle' leaves 1 race", !!one, "links: " + raceLinks().length);
      const link = raceLinks()[0];
      record("the hit links to the Hatley Castle race", !!link && link.getAttribute("href") === "#/race/" + HATLEY, link && link.getAttribute("href"));
      setValue(s, "zzzz-no-such-race");
      const none = await waitFor(() => raceLinks().length === 0);
      record("search with no match shows 0 races", !!none, "links: " + raceLinks().length);
      setValue(s, "Hatley Castle");
      await waitFor(() => raceLinks().length === 1);
      if (link) {
        raceLinks()[0].click();
        const opened = await waitFor(() => /Hatley Castle 8K/.test(h1Text()));
        record("clicking the hit opens the race page", !!opened, h1Text());
      }
      // Leave the list unfiltered for later steps.
      go("#/");
      await waitFor(() => doc().querySelector('#app input[type="search"]'));
      const s2 = doc().querySelector('#app input[type="search"]');
      setValue(s2, "");
      await waitFor(() => raceLinks().length > 1);
    },
    async function notFoundLinks() {
      const h = raceById(HATLEY);
      if (!precondition(HATLEY + " has no organiser and its official site is " + HATLEY_SITE, !!h && !h.organizer && h.official_site === HATLEY_SITE, h ? show([h.organizer, h.official_site]) : "race missing")) return;
      go("#/race/" + HATLEY);
      await waitFor(() => /Hatley Castle 8K/.test(h1Text()));
      const official = HATLEY_SITE;
      const links = [...doc().querySelectorAll("#app a")].filter((a) => a.href === official);
      const inNotFound = links.filter((a) => a.parentElement && /Not found/.test(a.parentElement.textContent));
      record("missing organiser shows 'Not found' with a link to the organiser's site", inNotFound.length > 0, links.length + " links to the official site");
      record(
        "organiser links open safely (rel noopener noreferrer)",
        links.length > 0 && links.every((a) => /noopener/.test(a.rel) && /noreferrer/.test(a.rel)),
        links.map((a) => a.rel).join(" | "),
      );
    },
    async function happyPath() {
      // Used by this step and the ones after it (calendar date, leave times, reload).
      const rr = raceById(RR);
      const d1 = rr && rr.distances && rr.distances[1];
      if (
        !precondition(
          RR + ": distance #1 is the 1K at 9:30 AM on Sun, Jan 10 2027, no listed arrival advice",
          !!d1 && d1.start_time === "9:30 AM" && /1K/.test(d1.name || "") && rr.date_start === "2027-01-10" && (!d1.day || /Jan 10$/.test(d1.day)) && !(rr.faq || []).length,
          rr ? show([rr.date_start, d1, (rr.faq || []).length]) : "race missing",
        )
      )
        return;
      go("#/race/" + RR);
      const opened = await waitFor(() => /New Year's Run/.test(h1Text()));
      record("open a race by id", !!opened, h1Text());
      const sel = distSelect();
      record("distance picker present", !!sel);
      if (!sel) return;
      setValue(sel, "1");
      await waitFor(() => distSelect() && distSelect().value === "1");
      const opt = distSelect().options[distSelect().selectedIndex];
      record("picked the 1K (9:30 AM)", !!opt && /9:30 AM/.test(opt.textContent), opt && opt.textContent);
      record("no leave time before a trip is entered", leaveLabel() === null, leaveLabel());
      const trip = tripInput();
      record("trip field present", !!trip);
      if (!trip) return;
      setValue(trip, "30");
      const got = await waitFor(() => leaveLabel());
      // 9:30 AM - 45 min arrive lead - 30 min trip = 8:15 AM
      record("trip 30 min: leave home by 8:15 AM", got === "8:15 AM", got);
      record("headline names the 9:30 AM start", /9:30 AM start/.test(appText()));
      const leaveRow = timelineRow(/Leave home/);
      record("leave row is tagged 'Your entry' (trip typed by the runner)", !!leaveRow && /Your entry/.test(leaveRow.textContent), leaveRow && leaveRow.textContent);
      record("no uncaught errors so far", errors.length === 0, errors.join(" | "));
    },
    async function accessibility() {
      const live = [...doc().querySelectorAll("#app [aria-live]")];
      record("exactly one aria-live region on the race page", live.length === 1, live.length);
      record("the aria-live region holds the headline", live.length === 1 && /Leave home by/.test(live[0].textContent), live[0] && live[0].textContent);
      const chips = [...doc().querySelectorAll('#app [class~="chip"], #app [class*="chip-"]')].filter((c) => /\bchip\b/.test(c.className));
      record("status chips are on the page", chips.length > 0, chips.length);
      const bad = chips.filter((c) => !visibleText(c) && !(c.getAttribute("aria-label") || "").trim());
      record("every status chip has visible text or an aria-label (not title only)", chips.length > 0 && bad.length === 0, bad.length + " title-only");
      // The live region must stay the same node when the plan updates, or screen readers miss the change.
      const node = live[0];
      setValue(tripInput(), "45");
      const got = await waitFor(() => (leaveLabel() === "8:00 AM" ? leaveLabel() : null));
      // 9:30 AM - 45 - 45 = 8:00 AM
      record("trip 45 min: leave home by 8:00 AM", got === "8:00 AM", leaveLabel());
      const live2 = [...doc().querySelectorAll("#app [aria-live]")];
      record("still exactly one aria-live region after an update", live2.length === 1, live2.length);
      record("the aria-live region is kept, not rebuilt, on update", !!node && node.isConnected && live2[0] === node);
    },
    async function focusStays() {
      const t = tripInput();
      if (!t) return record("trip field present for focus test", false);
      typeChars(t, "20");
      await sleep(150);
      const a1 = doc().activeElement;
      record("typing in the trip field keeps focus there", !!a1 && a1 === tripInput(), a1 && (a1.id || a1.tagName));
      fire(doc().activeElement === tripInput() ? tripInput() : t, "change"); // Enter / commit
      await sleep(150);
      const a2 = doc().activeElement;
      record("committing the trip value keeps focus in the trip field", !!a2 && a2 === tripInput(), a2 && (a2.id || a2.tagName));
      const got = await waitFor(() => (leaveLabel() === "8:25 AM" ? leaveLabel() : null));
      // 9:30 AM - 45 - 20 = 8:25 AM
      record("trip 20 min: leave home by 8:25 AM", got === "8:25 AM", leaveLabel());
    },
    async function calendarFile() {
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel() === "8:15 AM");
      const r = await clickCalendarAndRead();
      record("calendar link present", r.link);
      record(".ics content captured", !!r.text);
      if (!r.text) return;
      const lines = icsLines(r.text);
      const vevents = lines.filter((l) => l === "BEGIN:VEVENT").length;
      record(".ics has exactly one VEVENT", vevents === 1, vevents);
      const dt = lines.filter((l) => /^DTSTART/.test(l));
      // Leave 8:15 AM on race day, Sun Jan 10 2027, floating local time.
      record(".ics DTSTART is 20270110T081500 floating (no Z, no TZID)", dt.length === 1 && dt[0] === "DTSTART:20270110T081500", dt.join(" | "));
      const a0 = lines.indexOf("BEGIN:VALARM");
      const a1 = lines.indexOf("END:VALARM");
      const alarm = a0 >= 0 && a1 > a0 ? lines.slice(a0, a1) : [];
      record(".ics VALARM fires 15 minutes before", alarm.indexOf("TRIGGER:-PT15M") >= 0, alarm.join(" | "));
    },
    async function firstRaceTips() {
      const label = win.OTR_CONFIG && win.OTR_CONFIG.tipLabel;
      record("config tipLabel present", typeof label === "string" && label.length > 0, label);
      const box = firstRaceBox();
      record("first-race toggle present", !!box);
      if (!box) return;
      if (box.checked) {
        box.click();
        await waitFor(() => !firstRaceBox().checked);
      }
      record("first race off: no tips block", appText().indexOf(label) < 0 && !/A few tips/i.test(appText()));
      firstRaceBox().click();
      const shown = await waitFor(() => appText().indexOf(label) >= 0);
      record("first race on: tips appear", !!shown);
      const labelEl = [...doc().querySelectorAll("#app *")].find((n) => n.children.length === 0 && n.textContent.trim() === label);
      const block = labelEl ? labelEl.parentElement : null;
      const tips = block ? block.querySelectorAll("li").length : 0;
      record("tips sit under the config tipLabel", !!labelEl && tips >= 3, tips + " tips");
      // 9:30 AM - (45 + 15) - 30 = 8:00 AM
      const got = await waitFor(() => (leaveLabel() === "8:00 AM" ? leaveLabel() : null));
      record("first race adds 15 min: leave home by 8:00 AM", got === "8:00 AM", leaveLabel());
    },
    async function reloadKeepsState() {
      // State now: distance 1K (index 1), trip 30, first race on.
      await reload();
      await waitFor(() => /New Year's Run/.test(h1Text()));
      const sel = distSelect();
      const t = tripInput();
      const box = firstRaceBox();
      record("reload keeps the distance", !!sel && sel.selectedIndex === 1, sel && sel.selectedIndex);
      record("reload keeps the trip time", !!t && t.value === "30", t && t.value);
      record("reload keeps the first-race choice", !!box && box.checked);
      record("reload shows the same leave time (8:00 AM)", leaveLabel() === "8:00 AM", leaveLabel());
      if (box && box.checked) {
        box.click();
        await waitFor(() => !firstRaceBox().checked);
      }
    },
    async function clearTrip() {
      // First race off, 1K at 9:30 AM. Trip cleared = no trip entered.
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel() === "8:15 AM");
      setValue(tripInput(), "");
      await sleep(200);
      const check = (when) => {
        const got = leaveLabel();
        // A cleared trip is "no trip entered": no leave time at all (never 8:45 AM from a 0-minute trip).
        record(`cleared trip ${when}: no leave time shown`, got === null, got);
      };
      check("now");
      await reload();
      await waitFor(() => /New Year's Run/.test(h1Text()));
      check("after reload");
    },
    async function noStartTime() {
      // Any loaded race with a distance that has no start time (the data file is rebuilt from time to time,
      // so the race isn't fixed; Run for Water is preferred when it still has one).
      const data = win.OTR_RACES || win.OTR_PUBLIC_RACES || [];
      const noStart = (r) => (r.distances || []).findIndex((d) => !d.start_time);
      const race = [data.find((r) => r.id === RFW && noStart(r) >= 0), data.find((r) => noStart(r) >= 0)].find(Boolean);
      const idx = race ? noStart(race) : -1;
      record("test data: a race has a distance with no start time", idx >= 0, race ? race.id + " #" + idx : "none in the loaded data");
      if (idx < 0) return;
      await openRace(race.id);
      setValue(distSelect(), String(idx));
      const msg = await waitFor(() => /Start time not found/i.test(appText()));
      record("no start time: says 'Start time not found'", !!msg);
      const si = startInput();
      record("no start time: offers a start-time field", !!si);
      if (!si) return;
      setValue(tripInput(), "30");
      await sleep(100);
      setValue(startInput(), "8:00 AM");
      const got = await waitFor(() => leaveLabel());
      // 8:00 AM - 45 - 30 = 6:45 AM
      record("typed start 8:00 AM + trip 30: leave home by 6:45 AM", got === "6:45 AM", got);
      const startRow = timelineRow(/^\s*8:00 AM/);
      record("start row is tagged 'Your entry'", !!startRow && /Your entry/.test(startRow.textContent), startRow && startRow.textContent);
      record("headline doesn't claim a listed start ('if the ... start holds')", !/start holds/.test(appText()));
      const si2 = startInput();
      if (si2) {
        setValue(si2, "8 o'clock");
        await sleep(150);
        record("unreadable start time: no leave time shown", leaveLabel() === null, leaveLabel());
        record("unreadable start time: asks for a time like 7:30 AM", /like 7:30 AM/i.test(appText()));
      } else {
        record("start-time field stays so the runner can correct a typed time", false, "field gone once a valid time is typed");
      }
    },
    async function unknownId() {
      errors = [];
      go("#/race/does-not-exist");
      await waitFor(() => /Race not found/i.test(appText()), 2000);
      const back = notFoundShown("unknown id");
      record("unknown id: no uncaught errors", errors.length === 0, errors.join(" | "));
      if (back) {
        back.click();
        const listed = await waitFor(() => raceLinks().length > 0);
        record("unknown id: the back link returns to the list", !!listed);
      }
    },
    async function notFoundPage() {
      // Tech panel gate 10, finding 8: the Race not found page has its own h1 and title; the title no longer
      // shows the race that was open before.
      await openRace(RR);
      const prev = (raceById(RR) || {}).name || "";
      record("not-found setup: a race page was open first", !!prev && h1Text() === prev, h1Text());
      go("#/race/does-not-exist");
      await waitFor(() => /Race not found/i.test(appText()), 2000);
      const h1 = doc().querySelector("#app h1");
      checkAll("Race not found page: has an h1 and a title of its own", [
        ["h1 present and says the race was not found", !!h1 && /not found/i.test(h1.textContent), h1 ? h1.textContent : "no h1"],
        ["document.title doesn't name the race open before", doc().title.indexOf(prev) < 0, doc().title],
        ["document.title is not empty", doc().title.trim().length > 0, doc().title],
      ]);
    },
    async function checkedOnFallback() {
      // Tech panel gate 10, finding 7 (round 2 wording condition): a race with no "checked" date (source_checked
      // null) says when the listing was saved, and that no checked date is shown. It must never say "checked"
      // for that date. Expected text, by hand from the condition:
      //   "saved from the listing on 2026-12-05 (listing shows no checked date)"
      const rr = raceById(RR);
      if (!precondition(RR + " has no source_checked date", !!rr && rr.source_checked === null, rr ? show(rr.source_checked) : "race missing")) return;
      await openRace(RR);
      const line = doc().querySelector("#app .source-line");
      const t = line ? line.textContent.replace(/\s+/g, " ") : "";
      checkAll("race with no checked date: the source line says 'saved from the listing on 2026-12-05 (listing shows no checked date)'", [
        ["source line present", !!line],
        ["exact wording", t.indexOf("saved from the listing on 2026-12-05 (listing shows no checked date)") >= 0, t.slice(0, 200)],
        ["never 'checked 2026-12-05' or 'checked on 2026-12-05'", !/checked(?: on)? 2026-12-05/i.test(t), t.slice(0, 200)],
        ["no 'null' or 'undefined' shown", !/null|undefined/.test(t), t.slice(0, 200)],
      ]);
      // A race with its own date keeps it: 2027 Run for Water 5K, checked 2026-10-07, and gets no "saved from" text.
      const rfw = raceById(RFW);
      if (!precondition(RFW + " has source_checked 2026-10-07", !!rfw && rfw.source_checked === "2026-10-07", rfw ? show(rfw.source_checked) : "race missing")) return;
      await openRace(RFW);
      const l2 = doc().querySelector("#app .source-line");
      const t2 = l2 ? l2.textContent.replace(/\s+/g, " ") : "";
      // CEO decision (issue #47): the source line says "listing dated <date>", never "checked", which is reserved for
      // the maintainer's own check on the fact-age line ("Last checked on <date>").
      checkAll("race with its own listing date still shows it ('listing dated 2026-10-07') and no saved-from text", [
        ["says 'listing dated 2026-10-07'", t2.indexOf("listing dated 2026-10-07") >= 0, t2.slice(0, 200)],
        ["no 'checked' anywhere in the source line", !/checked/i.test(t2), t2.slice(0, 200)],
        ["no 'saved from the listing' text", !/saved from the listing/i.test(t2), t2.slice(0, 200)],
      ]);
    },
    async function savedOnFromData() {
      // F7 coupling (round 2): the saved-on date comes from the data build, never from a constant in app.js.
      // Contract: the public data file sets a top-level window.OTR_PUBLIC_SAVED_ON = "YYYY-MM-DD" (build argument),
      // and the app shows that value. The committed public file was saved on 2026-12-05 (its header comment).
      // A fresh load (its own query string), so a hash-only change can't leave the frame without a load event.
      await load(PUBLIC_PAGE + "?step=savedon");
      const so = win.OTR_PUBLIC_SAVED_ON;
      record("public data sets window.OTR_PUBLIC_SAVED_ON to 2026-12-05", so === "2026-12-05", show(so));
      // Synthetic page with a different saved-on date (2026-11-20): the app must show that date, not 2026-12-05.
      await load("journey.savedon.html#/race/savedon-no-check-2027");
      await waitFor(() => doc().querySelector("#app .source-line"), 800);
      const line = () => {
        const l = doc().querySelector("#app .source-line");
        return l ? l.textContent.replace(/\s+/g, " ") : "";
      };
      const t = line();
      checkAll("saved-on date follows window.OTR_PUBLIC_SAVED_ON (synthetic 2026-11-20)", [
        ["test data precondition: OTR_PUBLIC_SAVED_ON is 2026-11-20", win.OTR_PUBLIC_SAVED_ON === "2026-11-20", show(win.OTR_PUBLIC_SAVED_ON)],
        ["says 'saved from the listing on 2026-11-20 (listing shows no checked date)'", t.indexOf("saved from the listing on 2026-11-20 (listing shows no checked date)") >= 0, t.slice(0, 200)],
        ["no hard-coded 2026-12-05", t.indexOf("2026-12-05") < 0, t.slice(0, 200)],
      ]);
      // Saved-on date missing, or not a YYYY-MM-DD date: no date is invented and nothing says "checked".
      for (const [mode, what] of [["none", "missing"], ["bad", "not YYYY-MM-DD ('Dec 5 2026')"]]) {
        await load("journey.savedon.html?savedon=" + mode + "#/race/savedon-no-check-2027");
        await waitFor(() => doc().querySelector("#app .source-line"), 800);
        const t3 = line();
        checkAll("saved-on date " + what + ": the source line shows no date and never 'checked'", [
          ["source line present", !!doc().querySelector("#app .source-line")],
          ["no 2026-12-05 fallback", t3.indexOf("2026-12-05") < 0, t3.slice(0, 200)],
          ["no 'checked'", !/checked/i.test(t3), t3.slice(0, 200)],
          ["no 'saved from the listing on' with a date", !/saved from the listing on/i.test(t3), t3.slice(0, 200)],
          ["no raw value, 'null' or 'undefined'", !/null|undefined|Dec 5 2026/.test(t3), t3.slice(0, 200)],
        ]);
      }
      // A race with its own checked date on the same page keeps it.
      await load("journey.savedon.html#/race/savedon-checked-2027");
      await waitFor(() => doc().querySelector("#app .source-line"), 800);
      const t4 = line();
      checkAll("synthetic race with its own listing date shows 'listing dated 2026-10-01', no 'checked' and no saved-from text", [
        ["says 'listing dated 2026-10-01'", t4.indexOf("listing dated 2026-10-01") >= 0, t4.slice(0, 200)],
        ["no 'checked' anywhere in the source line", !/checked/i.test(t4), t4.slice(0, 200)],
        ["no 'saved from the listing' text", !/saved from the listing/i.test(t4), t4.slice(0, 200)],
      ]);
      await load(PUBLIC_PAGE + "#/");
    },
    async function badHash() {
      errors = [];
      go("#/race/%E0");
      await waitFor(() => /Race not found/i.test(appText()), 2000);
      notFoundShown("malformed hash %E0");
      record("malformed hash: page isn't stuck on Loading", !/Loading/.test(appText()), appText().slice(0, 80));
      record("malformed hash: no uncaught errors", errors.length === 0, errors.join(" | "));
    },
    async function externalLinksIsolated() {
      // SR-14: links that open a new tab can't reach back into the app or leak the page address.
      const missing = [RR, HATLEY, RFW].filter((id) => !raceById(id));
      if (!precondition("the three public races used here are in the data", missing.length === 0, missing.join(", "))) return;
      const pages = [["list page", null], ["race " + RR, RR], ["race " + HATLEY, HATLEY], ["race " + RFW, RFW]];
      for (const [label, id] of pages) {
        if (id) await openRace(id);
        else await toList();
        const ext = [...doc().querySelectorAll("#app a[target=_blank]")];
        const bad = ext.filter((a) => !/\bnoopener\b/.test(a.rel) || !/\bnoreferrer\b/.test(a.rel));
        const enough = id ? ext.length > 0 : true; // a race page always has outside links
        record(`new-tab links on the ${label} carry noopener and noreferrer`, enough && bad.length === 0, ext.length + " links, " + bad.length + " without both");
      }
    },
    async function noRequestsLeaveOrigin() {
      // SR-16 / R18: after the journey above (and clicking every outside link on a race page), nothing
      // was requested from another origin and no network API was called.
      await openRace(RR);
      for (const a of [...doc().querySelectorAll("#app a[target=_blank]")]) a.click();
      await sleep(100);
      collectResources();
      const origin = win.location.origin;
      const offsite = [...new Set(resources)].filter((n) => {
        try {
          return new URL(n).origin !== origin;
        } catch (e) {
          return true;
        }
      });
      record("no resource was loaded from another origin during the journey", resources.length > 0 && offsite.length === 0, resources.length + " loads; offsite: " + offsite.slice(0, 3).join(" | "));
      record("sendBeacon and XMLHttpRequest were never called", netCalls.length === 0, netCalls.join(", "));
      // Gate 11 (S2, R18): the only requests the app makes itself are same-origin POSTs to /api/report or /api/event,
      // with credentials omitted and a body of exactly one allowlisted event, or one published race id and report choice.
      const U = (win.OTR_CONFIG && win.OTR_CONFIG.usage) || {};
      const events = Array.isArray(U.events) ? U.events : [];
      const choices = (Array.isArray(U.choices) ? U.choices : []).map((c) => (c && typeof c === "object" ? c.key : c));
      const published = new Set(raceData().map((r) => r.id));
      const badFetch = fetchCalls.filter((c) => {
        let u = null;
        try {
          u = new URL(c.url, win.location.href);
        } catch (e) {
          return true;
        }
        // Amended S2 (F11B-0): referrerPolicy "strict-origin", so the browser sends the page's real Origin.
        if (u.origin !== origin || u.search || u.hash || c.method !== "POST" || c.credentials !== "omit" || c.mode !== "same-origin" || c.referrerPolicy !== "strict-origin") return true;
        let b = null;
        try {
          b = JSON.parse(c.body);
        } catch (e) {
          return true;
        }
        const keys = b && typeof b === "object" && !Array.isArray(b) ? Object.keys(b).sort().join(",") : "";
        if (u.pathname === "/api/event") return !(keys === "event" && events.includes(b.event));
        if (u.pathname === "/api/report") return !(keys === "choice,race" && published.has(b.race) && choices.includes(b.choice));
        return true;
      });
      record("fetch is used only for same-origin POSTs to /api/event or /api/report with an allowlisted body and strict-origin", badFetch.length === 0, fetchCalls.length + " calls; bad: " + show(badFetch.slice(0, 2)));
      // Gate 11 round 2 (tech panel finding 2): the wiring is live on the shipped script list. The clicks above (race
      // pages, outside links) must have sent at least one count through the real send.js.
      // Round 3 (tech panel r2 finding 7): config.js ships usage.enabled false until the D1 binding exists, so on the
      // shipped script list nothing is sent; shippedConfigSendsNothing pins that. When the switch is flipped (one commit,
      // at binding time) this check again requires that at least one count went through the real send.js.
      if (U.enabled === true) record("the journey on the shipped script list sent at least one count through send.js (wiring is live)", fetchCalls.length > 0, fetchCalls.length + " calls");
      else record("usage is off in the shipped config, so the journey on the shipped script list sent nothing", fetchCalls.length === 0, fetchCalls.length + " calls");
      const apiLoads = [...new Set(resources)].filter((n) => {
        try {
          return new URL(n).pathname.indexOf("/api/") === 0;
        } catch (e) {
          return false;
        }
      });
      const badApi = apiLoads.filter((n) => !["/api/event", "/api/report"].includes(new URL(n).pathname) || new URL(n).search !== "");
      record("every request under /api/ is /api/event or /api/report, with no query string", badApi.length === 0, badApi.slice(0, 3).join(" | "));
    },
    async function storageAllowlist() {
      // SR-25 / R31, CEO decision Dec 6 2026: the free-text search is not saved. After the journey above
      // (a search typed, a start time typed for a distance with none), the only keys are
      // otr:race:<published id>; a plan holds only distIdx, trip, firstRace and userStart, and userStart
      // is an object keyed by distance index.
      // Type a start time here too, so the userStart shape is checked whatever the data holds.
      await openRace(RR);
      if (startInput()) setValue(startInput(), "9:00 AM");
      await sleep(50);
      // Gate 11, F11-1: the month filter is no longer saved, so no UI key is approved at all.
      const APPROVED_UI_KEYS = [];
      const PLAN_FIELDS = ["distIdx", "trip", "firstRace", "userStart"];
      const ids = new Set((win.OTR_RACES || win.OTR_PUBLIC_RACES || []).map((r) => r.id));
      const keys = storedKeys().filter((k) => k && k.indexOf("otr:") === 0);
      const badKeys = keys.filter((k) => !APPROVED_UI_KEYS.includes(k) && !(k.indexOf("otr:race:") === 0 && ids.has(k.slice(9))));
      const badFields = [];
      const badShape = [];
      let typedStarts = 0;
      for (const k of keys.filter((x) => x.indexOf("otr:race:") === 0)) {
        let v = null;
        try {
          v = JSON.parse(localStorage.getItem(k));
        } catch (e) {
          badFields.push(k + " unreadable");
          continue;
        }
        for (const f of Object.keys(v || {})) if (!PLAN_FIELDS.includes(f)) badFields.push(k + "." + f);
        if (v && Object.prototype.hasOwnProperty.call(v, "userStart")) {
          const u = v.userStart;
          const race = (win.OTR_RACES || win.OTR_PUBLIC_RACES || []).find((r) => "otr:race:" + r.id === k);
          const n = race && race.distances ? race.distances.length : 0;
          if (u === null || typeof u !== "object" || Array.isArray(u)) badShape.push(k + ".userStart is " + (Array.isArray(u) ? "an array" : typeof u));
          else for (const [i, t] of Object.entries(u)) if (!/^\d+$/.test(i) || Number(i) >= n || typeof t !== "string") badShape.push(k + ".userStart[" + i + "]");
          typedStarts++;
        }
      }
      record("stored keys are only plans for published races and approved UI keys", badKeys.length === 0, badKeys.join(", "));
      record("each stored plan holds only distance, trip, first race and typed start", badFields.length === 0, badFields.join(", "));
      record("the typed search text is not saved (no otr:q key)", localStorage.getItem("otr:q") === null);
      record("a typed start is saved as an object keyed by distance index", typedStarts > 0 && badShape.length === 0, typedStarts + " plans with a typed start; " + badShape.join(", "));
    },
    async function oldSearchKeyRemoved() {
      // CEO decision Dec 6 2026: a search text saved by an older version is deleted when the app loads.
      localStorage.setItem("otr:q", JSON.stringify("hatley"));
      await reload();
      await waitFor(() => doc().getElementById("app") && !/Loading/.test(appText()), 2000);
      record("an old saved search (otr:q) is removed on load", localStorage.getItem("otr:q") === null, localStorage.getItem("otr:q"));
      await toList();
      const s = doc().querySelector('#app input[type="search"]');
      record("the search box starts empty, never restored", !!s && s.value === "", s && s.value);
    },
    async function fixtureCalendar() {
      // Synthetic race (fixture page) whose name has a comma and a semicolon.
      await load("journey.fixture.html");
      go("#/race/fixture-run-2027");
      await waitFor(() => /Fixture Run/.test(h1Text()));
      setValue(tripInput(), "30");
      const got = await waitFor(() => leaveLabel());
      // 7:00 AM - 45 - 30 = 5:45 AM
      record("fixture: 10K at 7:00 AM, trip 30: leave home by 5:45 AM", got === "5:45 AM", got);
      const r = await clickCalendarAndRead();
      record("fixture: .ics captured", !!r.text);
      if (r.text) {
        const lines = icsLines(r.text);
        const summary = lines.find((l) => /^SUMMARY[:;]/.test(l)) || "";
        record(".ics escapes the comma and semicolon in the race name", summary.indexOf("Fixture Run\\, Phase 1\\; Test 2027") >= 0, summary);
        const bare = summary.replace(/^SUMMARY[^:]*:/, "").replace(/\\[\\,;nN]/g, "");
        record(".ics SUMMARY has no unescaped comma or semicolon", !/[,;]/.test(bare), summary);
        record("fixture .ics DTSTART is 20270307T054500", lines.indexOf("DTSTART:20270307T054500") >= 0, lines.filter((l) => /^DTSTART/.test(l)).join(" | "));
      }
      // Midnight crossing: 12:30 AM start, trip 30 -> leave 11:15 PM the night before (Sat Mar 6).
      setValue(distSelect(), "1");
      const late = await waitFor(() => (leaveLabel() === "11:15 PM" ? leaveLabel() : null));
      record("12:30 AM start, trip 30: leave home by 11:15 PM", late === "11:15 PM", leaveLabel());
      record("midnight crossing says 'the night before'", /night before/i.test(appText()));
      const r2 = await clickCalendarAndRead();
      if (r2.text) {
        record("midnight crossing .ics DTSTART is the day before: 20270306T231500", icsLines(r2.text).indexOf("DTSTART:20270306T231500") >= 0, icsLines(r2.text).filter((l) => /^DTSTART/.test(l)).join(" | "));
      } else {
        record("midnight crossing .ics captured", false);
      }
      for (const k of storedKeys()) if (k && k.indexOf("otr:race:fixture") === 0) localStorage.removeItem(k);
    },
    // ---------- UX fixes (synthetic fixture page) ----------
    async function focusOnRouteChange() {
      // WCAG 2.4.3: after a page change by hash, focus is on the new page's h1. On first load it is not moved.
      clearOtr("otr:race:fixture");
      // A query string forces a real page load (a hash-only change of the frame src would not reload).
      await load("journey.fixture.html?first-load#/race/" + FIX);
      await waitFor(() => /Fixture Run/.test(h1Text()));
      await sleep(100);
      const ae = () => doc().activeElement;
      const h1 = () => doc().querySelector("#app h1");
      record("first load: focus is not moved (stays on the page body)", ae() === doc().body, ae() && (ae().id || ae().tagName));
      const after = async (hash, ready, label) => {
        go(hash);
        await waitFor(ready, 1000);
        await sleep(50);
        record("after a hash change to " + label + ": focus is on the page h1", !!h1() && ae() === h1(), ae() && (ae().id || ae().tagName) + " " + (ae().textContent || "").slice(0, 40));
      };
      await after("#/", listShown, "the list");
      await after("#/race/" + FIX, () => /Fixture Run/.test(h1Text()), "a race page");
      await after("#/my-data", () => /Clear my data/.test(h1Text()), "Clear my data");
    },
    async function typedStartOverridesListing() {
      // Runner-typed start wins over the listed start (the organiser may have moved it).
      clearOtr("otr:race:fixture");
      await openRace(FIX);
      record("listed start: start-time field offered", !!startInput());
      record("listed start: the field is labelled optional", /optional/i.test(labelFor("ustart")), labelFor("ustart"));
      setValue(tripInput(), "30");
      // 7:00 AM - 45 - 30 = 5:45 AM, with no start typed: the field is not required.
      const base = await waitFor(() => (leaveLabel() === "5:45 AM" ? leaveLabel() : null));
      record("listed 7:00 AM, nothing typed, trip 30: leave home by 5:45 AM", base === "5:45 AM", leaveLabel());
      record("listed start: headline is conditional on the 7:00 AM start", /if the 7:00 AM start holds/.test(headlineText()), headlineText());
      const r0 = startRow();
      record("listed start: the start row is not tagged 'Your entry'", !!r0 && r0.time === "7:00 AM" && !/Your entry/.test(r0.text), r0 && r0.text);
      setValue(startInput(), "7:30 AM");
      // 7:30 AM - 45 - 30 = 6:15 AM
      const got = await waitFor(() => (leaveLabel() === "6:15 AM" ? leaveLabel() : null));
      record("typed 7:30 AM over the listed 7:00 AM: leave home by 6:15 AM", got === "6:15 AM", leaveLabel());
      record("typed start: headline no longer says 'if the ... start holds'", /Leave home by 6:15 AM/.test(headlineText()) && !/start holds/.test(headlineText()), headlineText());
      const r1 = startRow();
      record("typed start: the start row shows 7:30 AM tagged 'Your entry'", !!r1 && r1.time === "7:30 AM" && /Your entry/.test(r1.text), r1 && r1.text);
      setValue(startInput(), "");
      const back = await waitFor(() => (leaveLabel() === "5:45 AM" ? leaveLabel() : null));
      record("typed start cleared: back to the listed start (5:45 AM, conditional headline)", back === "5:45 AM" && /if the 7:00 AM start holds/.test(headlineText()), headlineText());
    },
    async function typedStartsPerDistance() {
      // A typed start belongs to one distance; each survives a reload.
      setValue(startInput(), "7:30 AM");
      await waitFor(() => leaveLabel() === "6:15 AM");
      setValue(distSelect(), "1");
      // Listed 12:30 AM - 45 - 30 = 11:15 PM the night before: the 10K's typed time must not carry over.
      const l1 = await waitFor(() => (leaveLabel() === "11:15 PM" ? leaveLabel() : null));
      checkAll("switching distance: the other distance's typed start doesn't carry over", [
        ["leave home by 11:15 PM from the listed 12:30 AM", l1 === "11:15 PM", leaveLabel()],
        ["start field empty", !!startInput() && startInput().value === "", startInput() && startInput().value],
        ["headline conditional on the 12:30 AM start", /if the 12:30 AM start holds/.test(headlineText()), headlineText()],
      ]);
      setValue(startInput(), "1:00 AM");
      // 1:00 AM - 45 - 30 = 11:45 PM the night before
      const l2 = await waitFor(() => (leaveLabel() === "11:45 PM" ? leaveLabel() : null));
      record("typed 1:00 AM for the 5K: leave home by 11:45 PM the night before", l2 === "11:45 PM" && /night before/.test(headlineText()), headlineText());
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem("otr:race:" + FIX)).userStart;
      } catch (e) {
        saved = null;
      }
      record("both typed starts saved, keyed by distance index", !!saved && JSON.stringify(Object.keys(saved).sort()) === '["0","1"]' && saved["0"] === "7:30 AM" && saved["1"] === "1:00 AM", JSON.stringify(saved));
      await reload();
      await waitFor(() => /Fixture Run/.test(h1Text()) && distSelect());
      checkAll("after a reload: the 5K keeps its typed 1:00 AM", [
        ["distance still the 5K", distSelect().value === "1", distSelect().value],
        ["start field holds 1:00 AM", !!startInput() && startInput().value === "1:00 AM", startInput() && startInput().value],
        ["leave home by 11:45 PM", leaveLabel() === "11:45 PM", leaveLabel()],
      ]);
      setValue(distSelect(), "0");
      const l3 = await waitFor(() => (leaveLabel() === "6:15 AM" ? leaveLabel() : null));
      checkAll("after a reload: the 10K keeps its own typed 7:30 AM", [
        ["start field holds 7:30 AM", !!startInput() && startInput().value === "7:30 AM", startInput() && startInput().value],
        ["leave home by 6:15 AM", l3 === "6:15 AM", leaveLabel()],
      ]);
      clearOtr("otr:race:fixture");
    },
    async function typedStartCanonical() {
      // Tech panel gate 10, finding 6: a typed start is saved only as the canonical parsed time. Unparseable
      // or over-long text (more than 20 characters) saves nothing for that distance.
      clearOtr("otr:race:fixture");
      await openRace(FIX);
      const saved = () => {
        try {
          const v = JSON.parse(localStorage.getItem("otr:race:" + FIX));
          return v && v.userStart && typeof v.userStart === "object" ? v.userStart : {};
        } catch (e) {
          return {};
        }
      };
      setValue(tripInput(), "30");
      setValue(startInput(), " 7:30am ");
      // 7:30 AM - 45 - 30 = 6:15 AM
      const got = await waitFor(() => (leaveLabel() === "6:15 AM" ? leaveLabel() : null), 1000);
      checkAll("typed ' 7:30am ' is saved as the canonical '7:30 AM'", [
        ["leave home by 6:15 AM", got === "6:15 AM", leaveLabel()],
        ["saved userStart[0] is exactly '7:30 AM'", saved()["0"] === "7:30 AM", JSON.stringify(saved())],
      ]);
      // Distance 2 (3K Walk) has no listed start, so nothing typed there before.
      setValue(distSelect(), "2");
      await waitFor(() => /Start time not found/i.test(appText()), 1000);
      setValue(startInput(), "8 o'clock");
      await sleep(100);
      record("unparseable '8 o'clock' saves nothing for that distance", !Object.prototype.hasOwnProperty.call(saved(), "2"), JSON.stringify(saved()));
      const LONG = "7:30 AM sharp, see you"; // 22 characters
      setValue(startInput(), LONG);
      await sleep(100);
      checkAll("text over 20 characters saves nothing for that distance", [
        ["test value is over 20 characters", LONG.length > 20, LONG.length],
        ["no userStart[2] saved", !Object.prototype.hasOwnProperty.call(saved(), "2"), JSON.stringify(saved())],
        ["the 10K's saved 7:30 AM is untouched", saved()["0"] === "7:30 AM", JSON.stringify(saved())],
      ]);
      clearOtr("otr:race:fixture");
    },
    async function firstRaceTipsWithoutTrip() {
      // Tips depend only on the first-race toggle: no trip needed, and no start time needed.
      clearOtr("otr:race:fixture");
      await openRace(FIX);
      const label = win.OTR_CONFIG && win.OTR_CONFIG.tipLabel;
      const tipsShown = () => {
        const l = [...doc().querySelectorAll("#app *")].find((n) => n.children.length === 0 && n.textContent.trim() === label);
        return !!l && l.parentElement.querySelectorAll("li").length >= 3;
      };
      record("tips check setup: no trip entered", !!tripInput() && tripInput().value === "", tripInput() && tripInput().value);
      firstRaceBox().click();
      const on = await waitFor(tipsShown, 1000);
      record("toggle on, no trip: tips show (and no leave time)", !!on && leaveLabel() === null, leaveLabel());
      setValue(distSelect(), "2");
      await waitFor(() => /Start time not found/i.test(appText()), 1000);
      record("toggle on, no trip, distance with no start time: tips still show", /Start time not found/i.test(appText()) && tipsShown() && leaveLabel() === null, leaveLabel());
      clearOtr("otr:race:fixture");
    },
    async function disclaimerNote() {
      // The race page carries a visible note: not medical advice, confirm on the organiser's site.
      await openRace(FIX);
      const note = [...doc().querySelectorAll("#app p, #app div, #app footer, #app small, #app span")].find(
        (n) => /not medical advice/i.test(n.textContent) && n.textContent.length < 300,
      );
      const vis = note ? win.getComputedStyle(note) : null;
      checkAll("race page shows the 'not medical advice / confirm on the organiser's site' note", [
        ["note present", !!note],
        ["note says to confirm on the organiser's site", !!note && /confirm on the organi[sz]er['’]s site/i.test(note.textContent), note && note.textContent],
        ["note is visible (not hidden or screen-reader only)", !!vis && vis.display !== "none" && vis.visibility !== "hidden" && note.getBoundingClientRect().width > 1],
      ]);
    },
    async function controlBorderContrast() {
      // WCAG 1.4.11: the borders of text inputs and selects reach 3:1 against white (their background).
      await openRace(FIX);
      const race = [].concat(borderProblems(tripInput(), "trip input"), borderProblems(distSelect(), "distance select"), borderProblems(startInput(), "start input"));
      await toList();
      const month = doc().querySelector("#app select");
      const list = [].concat(borderProblems(doc().querySelector('#app input[type="search"]'), "search input"), borderProblems(month, "month select"));
      record("race page: input and select borders are at least 3:1 against white", race.length === 0, race.join("; "));
      record("list page: input and select borders are at least 3:1 against white", list.length === 0, list.join("; "));
    },
    // ---------- Hostile fixture page (journey.hostile.html: the real app code, fictional hostile races) ----------
    async function hostileHash() {
      // SR-14: odd or hostile race ids in the address bar give "Race not found" and nothing else.
      await load("journey.hostile.html");
      await waitFor(() => raceLinks().length > 0);
      const HASHES = [
        ["raw script tag", "#/race/<script>window.__x=1</script>", "window.__x"],
        ["encoded img tag", "#/race/%3Cimg%20src%3Dx%20onerror%3Dwindow.__x%3D1%3E", "onerror"],
        ["__proto__", "#/race/__proto__", "__proto__"],
        ["constructor", "#/race/constructor", "constructor"],
        ["toString", "#/race/toString", "toString"],
        ["NUL byte", "#/race/%00", "\u0000"],
        ["path climb", "#/race/..%2F..%2Findex.html", "index.html"],
        ["100 000 characters", "#/race/" + "a".repeat(100000), "a".repeat(40)],
        ["cut-off escape", "#/race/%E0%A4%A", "%A4"],
      ];
      for (const [label, hash, marker] of HASHES) {
        await toList();
        errors = [];
        go(hash);
        await waitFor(() => /Race not found/i.test(appText()), 800);
        const L = "hostile hash (" + label + ")";
        notFoundShown(L);
        const tags = doc().querySelectorAll("#app script, #app img, #app iframe, #app object, #app svg").length;
        checkAll(L + ": nothing from the hash runs or is echoed", [
          ["no script/img/iframe/object/svg in #app", tags === 0, tags],
          ["hash text not in the page", appText().indexOf(marker) < 0],
          ["hash text not in the title", doc().title.indexOf(marker) < 0, doc().title.slice(0, 60)],
          ["flag never set", flagUnset()],
          ["no uncaught errors", errors.length === 0, errors.join(" | ")],
        ]);
      }
    },
    async function markupInEveryField() {
      // SR-14: markup in any data field shows as literal text on the list and race pages, through the
      // whole planner (first race on, trip entered, start typed, calendar link).
      const races = win.OTR_RACES.filter((r) => /^hostile-markup-/.test(r.id));
      errors = [];
      await toList();
      const a0 = domAudit();
      checkAll("markup in data: list page shows it as text and builds no live tags", [
        ["every hostile name shown literally", races.every((r) => appText().indexOf(r.name) >= 0)],
        ["every hostile place shown literally", races.every((r) => appText().indexOf(r.location) >= 0)],
        ["tags only from the allowlist", a0.badTags.length === 0, a0.badTags.join(",")],
        ["no on* attributes", a0.onAttrs.length === 0, a0.onAttrs.join(",")],
        ["flag never set", flagUnset()],
      ]);
      for (const r of races) {
        errors = [];
        await openRace(r.id);
        const opened = h1Text() === r.name;
        const d = r.distances[0];
        const shown = [
          ["name", r.name], ["address", r.address], ["organizer", r.organizer], ["registration_platform", r.registration_platform],
          ["source_checked", r.source_checked], ["distance name", d.name], ["distance start", d.start_time],
          ["distance price", d.price], ["distance status", d.status],
        ].filter(([, v]) => appText().indexOf(v) < 0).map(([f]) => f);
        const a1 = domAudit();
        let leave = null;
        if (opened) {
          const box = firstRaceBox();
          if (box && !box.checked) box.click();
          if (tripInput()) setValue(tripInput(), "30");
          await sleep(50);
          if (startInput()) setValue(startInput(), "7:00 AM");
          leave = await waitFor(() => leaveLabel(), 800);
          await clickCalendarAndRead();
        }
        const a2 = domAudit();
        checkAll("markup in data (" + r.id + "): race page and planner show it as text, no live tags", [
          ["race page opened, h1 is the literal name", opened, h1Text().slice(0, 60)],
          ["fields shown literally", shown.length === 0, "missing: " + shown.join(",")],
          // typed start 7:00 AM - (45 + 15 first race) - 30 trip = 5:30 AM
          ["planner reached: leave home by 5:30 AM", leave === "5:30 AM", leave],
          ["tags only from the allowlist", a1.badTags.length + a2.badTags.length === 0, a1.badTags.concat(a2.badTags).join(",")],
          ["no on* attributes", a1.onAttrs.length + a2.onAttrs.length === 0, a1.onAttrs.concat(a2.onAttrs).join(",")],
          ["flag never set", flagUnset()],
          ["no uncaught errors", errors.length === 0, errors.join(" | ")],
        ]);
        clearOtr("otr:race:hostile-markup-");
      }
    },
    async function hostileUrls() {
      // SR-12: only https links to known hosts, in-app #/ links or the .ics blob. Unsafe values show as
      // plain "organiser's site" text.
      await toList();
      const listBad = appHrefs().map(hrefProblem).filter(Boolean);
      record("hostile links: list page links are all safe", listBad.length === 0, listBad.join(" | "));
      for (const r of win.OTR_RACES.filter((x) => /^hostile-url-/.test(x.id))) {
        await openRace(r.id);
        const hrefs = appHrefs();
        const bad = hrefs.map(hrefProblem).filter(Boolean);
        const label = r.id.replace("hostile-url-", "");
        // The unsafe value itself, as written and as the browser resolves it, must not be in any link.
        const unsafe = [r.official_site, r.registration_url].map((u) => String(u).trim().toLowerCase());
        const carries = [...doc().querySelectorAll("#app a[href]")].filter((a) => {
          const raw = (a.getAttribute("href") || "").trim().toLowerCase();
          const abs = String(a.href || "").toLowerCase();
          return unsafe.some((u) => raw === u || raw.indexOf(u) >= 0 || abs.indexOf(u) >= 0);
        });
        // Both link fields hold the unsafe value, so the Registration fact has no link at all: it shows
        // "Not found: check the organiser's site" as plain text. Judged on that row only, not on page-wide
        // text (the source line and the disclaimer also say "organiser's site").
        const regRow = [...doc().querySelectorAll("#app .fact")].find((f) => {
          const l = f.querySelector(".fact-label");
          return !!l && l.textContent.trim() === "Registration";
        });
        const regVal = regRow ? regRow.querySelector(".fact-value") : null;
        checkAll("hostile link value (" + label + "): every link is https to a known host, #/ or the .ics blob", [
          ["race page opened", h1Text() === r.name, h1Text()],
          ["no unsafe link", bad.length === 0, bad.join(" | ")],
          ["no a[href] equals or contains the unsafe value", carries.length === 0, carries.map((a) => a.getAttribute("href")).join(" | ")],
          ["Registration fact row present", !!regVal],
          ["Registration fact holds no link", !!regVal && regVal.querySelectorAll("a").length === 0, regVal && regVal.querySelectorAll("a").length],
          ["Registration fact shows plain 'organiser's site' text", !!regVal && /Not found/.test(regVal.textContent) && /organiser's site/.test(regVal.textContent), regVal && regVal.textContent],
        ]);
        if (label === "userinfo") {
          const withCreds = hrefs.filter((h) => {
            try {
              const u = new URL(h);
              return !!(u.username || u.password);
            } catch (e) {
              return false;
            }
          });
          record("hostile link value (userinfo): no link carries a user name or password", withCreds.length === 0, withCreds.join(" | "));
        }
      }
    },
    async function mapsLinkVenueOnly() {
      // SR-23 / R12 spirit: the maps links carry the start area only, as one parameter, whatever it contains.
      const ADDRESS = "Example Park&daddr=evil.example#x?q=1";
      await openRace("hostile-maps");
      const read = () => {
        const g = doc().querySelector('#app a[href^="https://www.google.com/maps/dir/"]');
        const ap = doc().querySelector('#app a[href^="https://maps.apple.com/"]');
        return { g: g ? g.getAttribute("href") : null, a: ap ? ap.getAttribute("href") : null };
      };
      const before = read();
      const gu = before.g ? new URL(before.g) : null;
      const au = before.a ? new URL(before.a) : null;
      checkAll("maps links hold only the start area, as a single parameter", [
        ["Google link present", !!gu],
        ["Google params are exactly api, destination", !!gu && [...gu.searchParams.keys()].sort().join(",") === "api,destination", gu && [...gu.searchParams.keys()].join(",")],
        ["Google destination decodes to the full address", !!gu && gu.searchParams.get("destination") === ADDRESS, gu && gu.searchParams.get("destination")],
        ["Apple link present", !!au],
        ["Apple params are exactly daddr", !!au && [...au.searchParams.keys()].join(",") === "daddr", au && [...au.searchParams.keys()].join(",")],
        ["Apple daddr decodes to the full address", !!au && au.searchParams.get("daddr") === ADDRESS, au && au.searchParams.get("daddr")],
        ["no fragment on either link", !!gu && !!au && gu.hash === "" && au.hash === ""],
      ]);
      // A distinctive trip value; it must never show up in a maps link, now or after a reload.
      if (tripInput()) setValue(tripInput(), "487");
      if (firstRaceBox()) firstRaceBox().click();
      await sleep(100);
      const after = read();
      await reload();
      await waitFor(() => doc().getElementById("dist"), 800);
      const reloaded = read();
      checkAll("maps links carry no trip, start or saved value", [
        ["unchanged after entering a trip", after.g === before.g && after.a === before.a],
        ["unchanged after a reload", reloaded.g === before.g && reloaded.a === before.a],
        ["trip value absent", [after.g, after.a, reloaded.g, reloaded.a].every((h) => !h || h.indexOf("487") < 0)],
      ]);
      clearOtr("otr:race:hostile-maps");
    },
    async function icsLineBreaks() {
      // SR-14: CR, LF or CRLF in a name or site can't add lines to the calendar file.
      const r = await raceIcs("hostile-ics-breaks");
      record("ics line breaks: calendar file captured", !!r.text);
      if (!r.text) return;
      const strict = icsStrict(r.text);
      const lenient = icsLenient(r.text);
      const badProp = strict.filter((l) => !ICS_PROPS.test(l));
      const inner = strict.filter((l) => /[\r\n]/.test(l));
      const injected = lenient.filter((l) => /^(ATTACH|URL|X-)/i.test(l));
      checkAll("ics line breaks: every line is a known property, no stray CR or LF, nothing injected", [
        ["every line starts with a known property", badProp.length === 0, badProp.map(show).join(" | ")],
        ["no bare CR or LF inside a line", inner.length === 0, inner.map(show).join(" | ")],
        ["exactly one VEVENT", strict.filter((l) => l === "BEGIN:VEVENT").length === 1],
        ["exactly one VALARM", strict.filter((l) => l === "BEGIN:VALARM").length === 1],
        ["no ATTACH, URL or X- line, even for a lenient reader", injected.length === 0, injected.map(show).join(" | ")],
      ]);
    },
    async function icsEscapes() {
      // RFC 5545 text escaping: backslash, semicolon and comma.
      const r = await raceIcs("hostile-ics-escape");
      const summary = r.text ? icsStrict(r.text).find((l) => /^SUMMARY:/.test(l)) : null;
      // Name P\Q;R,S -> each of \ ; , gets a backslash in front.
      record("ics escapes backslash, semicolon and comma in the name", summary === "SUMMARY:Leave for P\\\\Q\\;R\\,S", show(summary));
    },
    async function icsHostileIds() {
      // A race id can't break the UID line or the download file name. One expected outcome (tech panel gate 10
      // round 2, condition on F3): these races are in the page's data and listed, so their pages open, and the
      // calendar file behind the link's own href has a safe UID and download name. "Race not found" for a
      // listed race is a failure, not an accepted alternative. (The build refuses such ids, ST-17; this checks
      // the app's own escaping, ST-8.)
      for (const [label, id, name] of [["line break", "x\r\nATTACH:evil", "Id with line break"], ["path", "../../evil", "Id with path"]]) {
        const r = await raceIcs(id);
        const dl = r.a ? r.a.getAttribute("download") : null;
        const strict = r.text ? icsStrict(r.text) : [];
        const uid = strict.filter((l) => /^UID:/.test(l));
        const lenientAttach = r.text ? icsLenient(r.text).filter((l) => /^ATTACH/i.test(l)) : [];
        checkAll("hostile race id (" + label + "): race page opens with a safe calendar file name and UID", [
          ["not refused ('Race not found' is not the expected outcome for a listed race)", !/Race not found/i.test(appText()), appText().slice(0, 80)],
          ["race page opened", h1Text() === name, h1Text()],
          ["calendar link present", r.link && !!r.a],
          ["calendar file read from the link's own href", !!r.text],
          ["download name is letters, digits and dashes + -leave-home.ics", /^[a-z0-9-]+-leave-home\.ics$/.test(dl || ""), show(dl)],
          ["one UID line with no line break", uid.length === 1 && !/[\r\n]/.test(uid[0]), uid.map(show).join(" | ")],
          ["no ATTACH line, even for a lenient reader", r.text !== null && lenientAttach.length === 0, lenientAttach.map(show).join(" | ")],
        ]);
      }
    },
    async function icsDescriptionLink() {
      // SR-12 in the calendar file: DESCRIPTION carries the site only when it is a safe https link.
      const desc = (t) => (t ? icsStrict(t).find((l) => /^DESCRIPTION:/.test(l)) || "" : null);
      const bad = await raceIcs("hostile-ics-desc-js");
      const d1 = desc(bad.text);
      record("ics DESCRIPTION drops a script URL site", d1 !== null && !/javascript:/i.test(d1) && d1.indexOf("alert(1)") < 0, show(d1));
      const good = await raceIcs("hostile-ics-escape");
      const d2 = desc(good.text);
      record("ics DESCRIPTION keeps a plain https site", d2 !== null && d2.indexOf("https://example.org/desc-ok") >= 0, show(d2));
      clearOtr("otr:race:");
    },
    async function garbledStorage() {
      // SR-25 / R31: a damaged or hand-edited saved plan never breaks the race page.
      const id = "hostile-store";
      const key = "otr:race:" + id;
      const VALUES = [
        ["null", "null"], ["a string", '"str"'], ["an array", "[]"], ["a number", "42"],
        ["distIdx -1", '{"distIdx":-1}'], ["distIdx text", '{"distIdx":"x"}'], ["distIdx 1.5", '{"distIdx":1.5}'],
        ["distIdx 1e9", '{"distIdx":1e9}'], ["trip markup", '{"trip":"<b>x"}'], ["trip -5", '{"trip":-5}'],
        ["userStart object", '{"userStart":{"a":1}}'], ["broken JSON", "{"], ["1 MB of text", "a".repeat(1 << 20)],
      ];
      const START_BY_INDEX = ["7:30 AM", "8:00 AM", "8:30 AM"]; // from the fixture's three distances
      for (const [label, raw] of VALUES) {
        await toList();
        let setOk = true;
        try {
          localStorage.setItem(key, raw);
          localStorage.setItem("otr:q", '{"a":1}');
          localStorage.setItem("otr:month", '{"a":1}');
        } catch (e) {
          setOk = false;
        }
        errors = [];
        go("#/race/" + id);
        await waitFor(() => (/Store test/.test(h1Text()) && doc().getElementById("dist") ? true : null), 800);
        const sel = distSelect();
        const planner = /Store test/.test(h1Text()) && !!sel && !!doc().getElementById("headline");
        const idx = sel ? sel.selectedIndex : -1;
        const tv = tripInput() ? tripInput().value : null;
        const tripOk = tv === "" || (tv !== null && /^\d+$/.test(tv) && Number(tv) <= 600);
        let headline = "";
        if (planner) {
          setValue(tripInput(), "30");
          await waitFor(() => leaveLabel(), 800);
          headline = (doc().getElementById("headline") || {}).textContent || "";
        }
        const shownStart = idx >= 0 && idx < 3 ? START_BY_INDEX[idx] : null;
        checkAll("saved plan holding " + label + ": race page still works", [
          ["test value stored", setOk],
          ["planner rendered", planner, h1Text().slice(0, 40)],
          ["distance picker on a real option", sel && idx >= 0 && idx < sel.options.length, idx],
          ["plan uses the distance the picker shows", !planner || (shownStart && headline.indexOf(shownStart + " start") >= 0), show(headline)],
          ["trip field empty or 0-600", tripOk, show(tv)],
          ["no uncaught errors", errors.length === 0, errors.join(" | ")],
        ]);
        localStorage.removeItem(key);
      }
      // The list reads the saved search and month: an object there must not break it either.
      localStorage.setItem("otr:q", '{"a":1}');
      localStorage.setItem("otr:month", '{"a":1}');
      errors = [];
      go("#/race/" + id);
      await sleep(100);
      await toList();
      checkAll("saved search and month holding an object: list page still works", [
        ["list rendered", listShown()],
        ["no uncaught errors", errors.length === 0, errors.join(" | ")],
      ]);
      clearOtr("otr:");
    },
    async function prototypePollution() {
      // R31 / R43 proposal: a saved plan can't change the prototype of plain objects.
      const key = "otr:race:hostile-store";
      for (const [label, raw] of [
        ["a __proto__ key", '{"__proto__":{"polluted":1,"distIdx":1}}'],
        ["a constructor.prototype key", '{"constructor":{"prototype":{"polluted":1}}}'],
      ]) {
        await toList();
        localStorage.setItem(key, raw);
        errors = [];
        go("#/race/hostile-store");
        await waitFor(() => (/Store test/.test(h1Text()) && doc().getElementById("dist") ? true : null), 800);
        const firstIdx = distSelect() ? distSelect().selectedIndex : null;
        if (distSelect()) setValue(distSelect(), "2");
        if (tripInput()) setValue(tripInput(), "25");
        await sleep(50);
        await reload();
        await waitFor(() => doc().getElementById("dist"), 800);
        const P = win.Object.prototype;
        checkAll("saved plan with " + label + " doesn't pollute objects", [
          ["first load stays on distance 0", firstIdx === 0, firstIdx],
          ["app window: plain objects have no polluted or distIdx property", P.polluted === undefined && P.distIdx === undefined],
          ["test window: plain objects have no polluted property", ({}).polluted === undefined],
          ["no uncaught errors", errors.length === 0, errors.join(" | ")],
        ]);
        localStorage.removeItem(key);
      }
      go("#/");
    },
    async function purgeAndClear() {
      // SR-25 / R31: a plan is deleted after its race day, and "Clear my data" lists plans by race and
      // deletes one or all. The fixture's clock (journey.clock.js) sets "today" through ?now=.
      clearOtr("otr:");
      await load("journey.hostile.html");
      for (const id of ["hostile-purge", "hostile-purge-later"]) {
        await openRace(id);
        if (tripInput()) setValue(tripInput(), "30");
        await sleep(50);
      }
      const has = (id) => localStorage.getItem("otr:race:" + id) !== null;
      record("retention setup: plans saved for the Mar 7 and May 2 races", has("hostile-purge") && has("hostile-purge-later"));
      await load("journey.hostile.html?now=2027-03-06#/");
      await waitFor(listShown, 800);
      record("the day before the race, both plans are kept", has("hostile-purge") && has("hostile-purge-later"));
      await load("journey.hostile.html?now=2027-03-08#/");
      await waitFor(listShown, 800);
      checkAll("the day after the race, its plan is deleted on load", [
        ["Mar 7 plan gone", !has("hostile-purge")],
        ["May 2 plan kept", has("hostile-purge-later")],
      ]);
      // Clear my data: two plans saved, then delete one, then all.
      await load("journey.hostile.html");
      win.confirm = () => true;
      for (const id of ["hostile-store", "hostile-purge-later"]) {
        await openRace(id);
        if (tripInput()) setValue(tripInput(), "20");
        await sleep(50);
      }
      // Tech panel gate 10, finding 2: a plan for a race id that isn't in the data (e.g. a race dropped from
      // a later data file) is deleted when the app loads, since its race day can't be checked. Plans for
      // known races still ahead of the clock (Mar 7 and May 2, clock Dec 15 2026) are kept.
      const GHOST = "ghost-race-2099";
      localStorage.setItem("otr:race:" + GHOST, JSON.stringify({ trip: 20 }));
      await reload();
      await waitFor(() => !/Loading/.test(appText()), 800);
      checkAll("on load, a plan for a race id not in the data is deleted; known future plans are kept", [
        ["unknown-id plan gone", !has(GHOST), localStorage.getItem("otr:race:" + GHOST)],
        ["Store test plan (Mar 7) kept", has("hostile-store")],
        ["Purge later plan (May 2) kept", has("hostile-purge-later")],
      ]);
      await toList();
      const rowFor = (name) => [...doc().querySelectorAll("#app li")].find((li) => li.textContent.indexOf(name) >= 0) || null;
      const findControl = () =>
        [...doc().querySelectorAll("#app button, #app a, #app summary")].find((n) => /clear my data/i.test(n.textContent)) || null;
      let ctl = findControl();
      if (!ctl) {
        await openRace("hostile-store");
        ctl = findControl();
      }
      record("a 'Clear my data' control is on the page", !!ctl);
      if (!ctl) return clearOtr("otr:");
      ctl.click();
      await sleep(100);
      record("'Clear my data' doesn't list the deleted unknown-id plan", !rowFor(GHOST), appText().slice(0, 160));
      const storeRow = rowFor("Store test");
      const laterRow = rowFor("Purge later test");
      record("'Clear my data' lists each saved plan by race name", !!storeRow && !!laterRow);
      // Finding 13: the delete controls are real buttons, not links acting as buttons.
      const rowCtls = [storeRow, laterRow].map((r) => (r ? r.querySelector("button, a") : null));
      record("each plan's delete control is a <button>", rowCtls.every((c) => !!c && c.tagName === "BUTTON"), rowCtls.map((c) => (c ? c.tagName : "none")).join(","));
      const del = rowCtls[0];
      if (del) del.click();
      await sleep(100);
      checkAll("deleting one plan removes only that plan", [
        ["Store test plan gone", !has("hostile-store")],
        ["Purge later plan kept", has("hostile-purge-later")],
        ["page lists the kept plan and not the deleted one", !rowFor("Store test") && !!rowFor("Purge later test")],
      ]);
      const all = [...doc().querySelectorAll("#app button, #app a")].find((n) => /\ball\b/i.test(n.textContent)) || null;
      record("the 'delete all' control is a <button>", !!all && all.tagName === "BUTTON", all ? all.tagName : "none");
      if (all) all.click();
      await sleep(100);
      checkAll("deleting all removes every saved plan", [
        ["'delete all' control present", !!all],
        ["no otr:race: keys left", storedKeys().filter((k) => k && k.indexOf("otr:race:") === 0).length === 0, storedKeys().join(",")],
        ["page lists no plans", doc().querySelectorAll("#app li").length === 0, doc().querySelectorAll("#app li").length],
      ]);
      clearOtr("otr:");
    },
    async function emptyDataKeepsPlans() {
      // Tech panel gate 10 round 2, N3: if the race list is empty or the data file fails to load, the app can't
      // tell a dropped race from missing data, so the load-time purge must delete NO saved plan. Plans below are
      // for a known public race, a hostile-fixture race and an id in no data set; all must survive, even with the
      // clock far past every race (2028-01-01). Clear my data must still list them.
      const plans = {
        "running-room-new-year-s-run-victoria-2027": JSON.stringify({ distIdx: 0, trip: 30 }),
        "hostile-store": JSON.stringify({ trip: 20 }),
        "ghost-race-2099": JSON.stringify({ trip: 15 }),
      };
      const ids = Object.keys(plans);
      for (const [page, label] of [["journey.empty.html", "empty race list"], ["journey.nodata.html", "race data file fails to load"]]) {
        for (const now of ["2026-12-15", "2028-01-01"]) {
          clearOtr("otr:");
          for (const id of ids) localStorage.setItem("otr:race:" + id, plans[id]);
          await load(page + "?now=" + now + "#/");
          await waitFor(() => !/Loading/.test(appText()), 800);
          const n = (win.OTR_RACES || win.OTR_PUBLIC_RACES || win.OTR_SAMPLE_RACES || []).length;
          if (!precondition(label + " (" + page + "): the page has no races", n === 0, "races: " + n)) continue;
          checkAll(label + ", clock " + now + ": no saved plan is deleted on load", ids.map((id) =>
            [id + " kept unchanged", localStorage.getItem("otr:race:" + id) === plans[id], show(localStorage.getItem("otr:race:" + id))]));
        }
        go("#/my-data");
        await waitFor(() => /Clear my data/.test(h1Text()), 800);
        const listed = [...doc().querySelectorAll("#app li")].map((li) => li.textContent);
        record(label + ": Clear my data still lists all 3 saved plans", ids.every((id) => listed.some((x) => x.indexOf(id) >= 0)), listed.join(" | ").slice(0, 200));
      }
      clearOtr("otr:");
    },

    // ---------- Surface (CEO decision Dec 6 2026, written test-first) ----------
    // journey.surface.html: 10 synthetic races. Allowed surfaces are Road, Trail, Track, Mixed (exact match). Null, a
    // missing key, "Gravel", "trail" and a markup value all count as no surface: nothing is shown on the race page and
    // the race appears only under "Any surface". Expected ids below are worked out by hand from the fixture file.
    async function surfaceOnRacePage() {
      clearOtr("otr:");
      await load(SURF_PAGE + "?step=surfaceOnRacePage#/"); // own query string: a hash-only change fires no load event
      if (!precondition("surface fixture has 10 races", (win.OTR_RACES || []).length === 10, (win.OTR_RACES || []).length)) return;
      for (const [id, want] of [["surf-road-mar", "Road"], ["surf-trail-mar", "Trail"], ["surf-track-apr", "Track"], ["surf-mixed-may", "Mixed"]]) {
        await openRace(id);
        const t = spacedText(appEl());
        const m = /\bSurface:?\s+(\S+)/.exec(t);
        checkAll(`race page of a ${want} race shows 'Surface: ${want}' as text`, [
          ["the page says Surface followed by " + want, !!m && m[1] === want, m ? m[0] : t.slice(0, 160)],
          ["the surface is plain text, not a link or control", !surfaceNode() || !surfaceNode().closest("a, button, select, input"), surfaceNode() && surfaceNode().outerHTML.slice(0, 120)],
        ]);
      }
      for (const id of NO_SURFACE) {
        await openRace(id);
        const t = spacedText(appEl());
        const audit = domAudit();
        checkAll(`race page of ${id} (no allowed surface) shows no surface line`, [
          ["race page open", h1Text().indexOf("Fixture ") === 0, h1Text()],
          ["no 'Surface' label", !/surface/i.test(t), t.slice(0, 200)],
          ["no 'null', 'undefined' or 'unknown'", !/\bnull\b|\bundefined\b|\bunknown\b/i.test(t), t.slice(0, 200)],
          ["the raw value is not shown ('Gravel', 'trail', markup)", !/Gravel|\btrail\b|<img|onerror/i.test(t), t.slice(0, 200)],
          ["markup stays inert (tag allowlist, no on* attributes, flag unset)", audit.badTags.length === 0 && audit.onAttrs.length === 0 && flagUnset(), show(audit)],
        ]);
      }
    },
    async function surfaceFilterControl() {
      clearOtr("otr:");
      await load(SURF_PAGE + "?step=surfaceFilterControl#/"); // own query string: a hash-only change fires no load event
      await toList();
      const sel = surfaceSelect();
      const lab = sel ? labelOf(sel) : null;
      const r = lab ? lab.getBoundingClientRect() : null;
      const cs = lab ? win.getComputedStyle(lab) : null;
      checkAll("list has a surface filter: a native select with a visible label", [
        ["a select found through a <label> naming 'surface'", !!sel && sel.tagName === "SELECT", sel ? sel.tagName : "none"],
        ["the label is visible (not sr-only, not hidden, has size)", !!lab && r.width > 1 && r.height > 1 && cs.display !== "none" && cs.visibility !== "hidden" && !lab.classList.contains("sr-only") && cs.clip !== "rect(0px, 0px, 0px, 0px)", lab ? lab.outerHTML.slice(0, 120) + " " + (r && r.width + "x" + r.height) : "no label"],
      ]);
      if (!sel) return;
      const opts = [...sel.options].map((o) => o.textContent.trim());
      checkAll("surface filter options are exactly Any surface, Road, Trail, Track, Mixed", [
        ["option texts in order", JSON.stringify(opts) === JSON.stringify(["Any surface", "Road", "Trail", "Track", "Mixed"]), opts.join(", ")],
        ["'Any surface' is selected on load", sel.selectedIndex === 0],
        ["'Any surface' has an empty value", sel.options[0] && sel.options[0].value === "", sel.options[0] && show(sel.options[0].value)],
      ]);
      sel.focus();
      checkAll("surface filter is keyboard-usable", [
        ["takes focus", doc().activeElement === sel],
        ["not disabled, in the tab order", !sel.disabled && sel.tabIndex >= 0, "tabIndex " + sel.tabIndex],
      ]);
      const cnt = countEl();
      const live = cnt && (/^(polite|assertive)$/.test(cnt.getAttribute("aria-live") || "") || cnt.getAttribute("role") === "status");
      const before = cnt ? cnt.textContent.trim() : "";
      pickSurface(sel, "Trail");
      const changed = await waitFor(() => (cnt && cnt.isConnected && cnt.textContent.trim() === "2 races" ? true : null), 800);
      checkAll("choosing Trail announces the new count in the same live region", [
        ["count line is a live region", !!live, cnt ? cnt.outerHTML.slice(0, 120) : "no count line"],
        ["count said 10 races before", before === "10 races", before],
        ["the same element now says 2 races", !!changed, cnt ? cnt.textContent.trim() + (cnt.isConnected ? "" : " (element replaced)") : ""],
      ]);
      pickSurface(sel, "Any surface");
    },
    async function surfaceFilterResults() {
      clearOtr("otr:");
      await load(SURF_PAGE + "?step=surfaceFilterResults#/"); // own query string: a hash-only change fires no load event
      await toList();
      const sel = surfaceSelect();
      record("surface filter present for the results checks", !!sel);
      if (!sel) return;
      const ALL = (win.OTR_RACES || []).map((r) => r.id).sort();
      const want = {
        "Any surface": ALL,
        Road: ["surf-road-mar"],
        Trail: ["surf-trail-apr", "surf-trail-mar"].sort(),
        Track: ["surf-track-apr"],
        Mixed: ["surf-mixed-may"],
      };
      const seen = {};
      for (const [opt, ids] of Object.entries(want)) {
        pickSurface(sel, opt);
        await waitFor(() => (JSON.stringify(listIds()) === JSON.stringify(ids) ? true : null), 800);
        seen[opt] = listIds();
        const c = countEl();
        checkAll(`surface '${opt}' lists exactly ${ids.length} race${ids.length === 1 ? "" : "s"}`, [
          ["ids", JSON.stringify(seen[opt]) === JSON.stringify(ids), seen[opt].join(", ")],
          ["count line", !!c && c.textContent.trim() === `${ids.length} race${ids.length === 1 ? "" : "s"}`, c && c.textContent.trim()],
        ]);
      }
      checkAll("races with no allowed surface show under 'Any surface' only", NO_SURFACE.map((id) => [
        id, (seen["Any surface"] || []).includes(id) && ["Road", "Trail", "Track", "Mixed"].every((o) => !(seen[o] || []).includes(id)),
      ]));
      // AND with the month filter, in both orders.
      const month = monthSelect();
      record("month filter present", !!month);
      if (!month) return;
      const combos = [
        ["2027-03", "Trail", ["surf-trail-mar"]],
        ["2027-04", "Trail", ["surf-trail-apr"]],
        ["2027-05", "Trail", []],
        ["2027-04", "Track", ["surf-track-apr"]],
        ["2027-03", "Track", []],
        ["2027-04", "Any surface", ["surf-gravel-apr", "surf-lower-apr", "surf-trail-apr", "surf-track-apr"].sort()],
      ];
      for (const [m, s, ids] of combos) {
        for (const order of ["month first", "surface first"]) {
          setValue(month, "");
          pickSurface(sel, "Any surface");
          if (order === "month first") {
            setValue(month, m);
            pickSurface(sel, s);
          } else {
            pickSurface(sel, s);
            setValue(month, m);
          }
          await waitFor(() => (JSON.stringify(listIds()) === JSON.stringify(ids) ? true : null), 800);
          const got = listIds();
          record(`month ${m} AND surface '${s}' (${order}) lists ${JSON.stringify(ids)}`, JSON.stringify(got) === JSON.stringify(ids), got.join(", "));
        }
      }
      setValue(month, "");
      pickSurface(sel, "Any surface");
      // Real public data: Trail shows exactly the public races whose surface is "Trail".
      await load(PUBLIC_PAGE + "?step=surface#/");
      await toList();
      const trailIds = raceData().filter((r) => r.surface === "Trail").map((r) => r.id).sort();
      if (!precondition("public data has at least one Trail race", trailIds.length > 0, trailIds.length)) return;
      const psel = surfaceSelect();
      record("public page: surface filter present", !!psel);
      if (!psel) return;
      pickSurface(psel, "Trail");
      await waitFor(() => (JSON.stringify(listIds()) === JSON.stringify(trailIds) ? true : null), 800);
      record(`public page: Trail lists the ${trailIds.length} public races with surface "Trail"`, JSON.stringify(listIds()) === JSON.stringify(trailIds), listIds().join(", "));
      pickSurface(psel, "Any surface");
    },
    async function surfaceFilterValidated() {
      // R43: the filter value is checked against the allowlist before use. A value outside it (planted as an extra
      // option, the way a tampered page or old state could supply one) is treated as "Any surface": all 10 races,
      // never a match on the raw value (so "Gravel" must not list the Gravel race), no error, nothing stored.
      clearOtr("otr:");
      await load(SURF_PAGE + "?step=surfaceFilterValidated#/"); // own query string: a hash-only change fires no load event
      await toList();
      const sel = surfaceSelect();
      record("surface filter present for the allowlist checks", !!sel);
      if (!sel) return;
      const ALL = (win.OTR_RACES || []).map((r) => r.id).sort();
      for (const v of ["Gravel", "trail", "Trail ", '<img src=x onerror="__x=1">Trail', "__proto__", "constructor"]) {
        errors = [];
        const o = doc().createElement("option");
        o.value = v;
        o.textContent = "planted";
        sel.append(o);
        setValue(sel, v);
        await sleep(60);
        const got = listIds();
        const stored = storedKeys().filter((k) => k && k.indexOf("otr:") === 0).map((k) => k + "=" + localStorage.getItem(k));
        const audit = domAudit();
        checkAll(`surface value ${show(v)} outside the allowlist is treated as 'Any surface'`, [
          ["test setup: the select holds the planted value", sel.value === v, show(sel.value)],
          ["all 10 races listed", JSON.stringify(got) === JSON.stringify(ALL), got.join(", ")],
          ["no uncaught error", errors.length === 0, errors.join(" | ")],
          ["the value is not stored", stored.every((s) => s.indexOf(JSON.stringify(v).slice(1, -1)) < 0 && !/surface/i.test(s)), stored.join(" | ")],
          ["markup stays inert", audit.badTags.length === 0 && audit.onAttrs.length === 0 && flagUnset(), show(audit)],
        ]);
        o.remove();
        pickSurface(sel, "Any surface");
      }
    },
    async function surfaceNotStored() {
      // Like the search box (otr:q decision, Dec 6), the surface choice is not saved: no key, no value, not restored.
      clearOtr("otr:");
      await load(SURF_PAGE + "?step=surfaceNotStored#/"); // own query string: a hash-only change fires no load event
      await toList();
      const sel = surfaceSelect();
      const month = monthSelect();
      record("surface and month filters present for the storage check", !!sel && !!month);
      if (!sel || !month) return;
      setValue(month, "2027-04");
      pickSurface(sel, "Trail");
      await waitFor(() => (JSON.stringify(listIds()) === JSON.stringify(["surf-trail-apr"]) ? true : null), 800);
      const APPROVED_UI_KEYS = []; // gate 11, F11-1: the month filter is not saved either
      const ids = new Set((win.OTR_RACES || []).map((r) => r.id));
      const keys = storedKeys().filter((k) => k && k.indexOf("otr:") === 0);
      const vals = keys.map((k) => localStorage.getItem(k) || "");
      checkAll("the surface choice is not stored", [
        ["only approved keys (otr:race:<id>)", keys.every((k) => APPROVED_UI_KEYS.includes(k) || (k.indexOf("otr:race:") === 0 && ids.has(k.slice(9)))), keys.join(", ")],
        ["no key mentions surface", keys.every((k) => !/surface/i.test(k)), keys.join(", ")],
        ["no stored value holds a surface name", vals.every((v) => !/Road|Trail|Track|Mixed/i.test(v)), vals.join(" | ")],
        ["no otr:month key (F11-1)", localStorage.getItem("otr:month") === null, localStorage.getItem("otr:month")],
      ]);
      await reload();
      await toList();
      const sel2 = surfaceSelect();
      const month2 = monthSelect();
      const all = raceData().map((r) => r.id).sort();
      await waitFor(() => (JSON.stringify(listIds()) === JSON.stringify(all) ? true : null), 800);
      checkAll("after a reload both filters are back to their defaults (gate 11, F11-1: the month is not kept)", [
        ["surface shows 'Any surface'", !!sel2 && sel2.selectedIndex === 0 && sel2.options[0].textContent.trim() === "Any surface", sel2 && sel2.selectedIndex],
        ["month shows 'All months'", !!month2 && month2.value === "" && month2.selectedIndex === 0, month2 && month2.value],
        ["all 10 races are listed", all.length === 10 && JSON.stringify(listIds()) === JSON.stringify(all), listIds().join(", ")],
      ]);
      clearOtr("otr:");
    },

    // ---------- Gate 11 launch prep (written test-first) ----------
    async function monthFilterNotSaved() {
      // F11-1 (fix A10): the month filter resets on reload and is never written to storage.
      clearOtr("otr:");
      await load(PUBLIC_PAGE + "?step=monthFilterNotSaved#/");
      await toList();
      const month = monthSelect();
      const opt = month ? [...month.options].map((o) => o.value).find((v) => /^\d{4}-\d{2}$/.test(v)) : null;
      record("month filter present with at least one month", !!month && !!opt, month && month.options.length);
      if (!month || !opt) return;
      setValue(month, opt);
      const want = raceData().filter((r) => (r.date_start || "").indexOf(opt) === 0).length;
      await waitFor(() => (raceLinks().length === want ? true : null), 800);
      record("choosing " + opt + " filters the list to " + want + " races", raceLinks().length === want, raceLinks().length);
      checkAll("the month choice is not stored", [
        ["no otr:month key", localStorage.getItem("otr:month") === null, localStorage.getItem("otr:month")],
        ["no stored value holds the month", storedKeys().filter((k) => k && k.indexOf("otr:") === 0).every((k) => (localStorage.getItem(k) || "").indexOf(opt) < 0), storedKeys().join(", ")],
      ]);
      await reload();
      await toList();
      await waitFor(() => (raceLinks().length === 30 ? true : null), 800);
      const m2 = monthSelect();
      checkAll("after a reload the month filter is back to 'All months'", [
        ["month shows 'All months'", !!m2 && m2.value === "" && m2.selectedIndex === 0, m2 && m2.value],
        ["all 30 races listed", raceLinks().length === 30, raceLinks().length],
      ]);
      clearOtr("otr:");
    },
    async function oldMonthKeyRemoved() {
      // F11-1: an otr:month left by an older version is removed on load, as otr:q is, and is not applied.
      clearOtr("otr:");
      await load(PUBLIC_PAGE + "?step=oldMonthKeyRemoved#/");
      await toList();
      const months = [...new Set(raceData().map((r) => (r.date_start || "").slice(0, 7)).filter(Boolean))];
      if (!precondition("the public data has a month to plant", months.length > 0, months.length)) return;
      localStorage.setItem("otr:month", JSON.stringify(months[0]));
      await reload();
      await toList();
      await waitFor(() => (raceLinks().length === 30 ? true : null), 800);
      const m = monthSelect();
      checkAll("an old saved month (otr:month) is removed on load and not applied", [
        ["otr:month removed", localStorage.getItem("otr:month") === null, localStorage.getItem("otr:month")],
        ["month shows 'All months'", !!m && m.value === "", m && m.value],
        ["all 30 races listed", raceLinks().length === 30, raceLinks().length],
      ]);
      clearOtr("otr:");
    },
    async function clearMyDataRemovesEveryKey() {
      // Proposed rule R55 (F11-1): "Delete all" removes every otr: key, including an otr:month written after the page loaded.
      clearOtr("otr:");
      localStorage.setItem("otr:race:" + RR, JSON.stringify({ distIdx: 0, trip: 30 }));
      await load(PUBLIC_PAGE + "?step=clearMyDataRemovesEveryKey#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      localStorage.setItem("otr:month", JSON.stringify("2027-04"));
      const btn = [...doc().querySelectorAll("#app button")].find((b) => /delete all/i.test(b.textContent));
      record("Clear my data shows 'Delete all' with a saved plan", !!btn);
      if (!btn) return;
      btn.click();
      await sleep(50);
      const left = storedKeys().filter((k) => k && k.indexOf("otr:") === 0);
      record("after 'Delete all' no otr: key is left (plans and otr:month)", left.length === 0, left.join(", "));
      clearOtr("otr:");
    },
    async function purgeWordingMatchesBehaviour() {
      // F11-3 (fix A11): the copy says a plan is deleted the next time the site is opened after race day,
      // which is what the load-time purge does; never "the day after its race".
      const WORDS = "deleted the next time you open the site after race day";
      clearOtr("otr:");
      await load(PUBLIC_PAGE + "?step=purgeWording#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      const t = appText();
      checkAll("Clear my data says when a plan is really deleted", [
        ["says '" + WORDS + "'", t.indexOf(WORDS) >= 0, t.slice(0, 240)],
        ["no 'day after its race' promise", !/day after (its|the) race/i.test(t), t.slice(0, 240)],
      ]);
      await openRace(RR);
      const footer = [...doc().querySelectorAll("#app footer")].map((f) => f.textContent).join(" ");
      checkAll("the race page privacy line says the same", [
        ["says '" + WORDS + "'", footer.indexOf(WORDS) >= 0, footer.slice(0, 240)],
        ["no 'day after its race' promise", !/day after (its|the) race/i.test(footer), footer.slice(0, 240)],
      ]);
      clearOtr("otr:");
    },
    async function publicDataMissingShowsError() {
      // F11-2 (fix A12, proposed rule R54): with the public file missing, the page says it couldn't load the race
      // list and never shows the fictional sample races, even when the sample file is on the page.
      clearOtr("otr:");
      await load("journey.publicmissing.html?step=publicDataMissing#/");
      await waitFor(() => !/Loading/.test(appText()), 1500);
      const sample = win.OTR_SAMPLE_RACES || [];
      if (!precondition("the sample races are loaded on this page and the public file is not", sample.length > 0 && !win.OTR_PUBLIC_RACES && !win.OTR_RACES, sample.length)) return;
      const t = appText();
      checkAll("public data missing: error state, no sample races", [
        ["says 'We couldn't load the race list'", t.indexOf("We couldn't load the race list") >= 0, t.slice(0, 200)],
        ["no '(fictional)' text", !/fictional/i.test(t), t.slice(0, 200)],
        ["no sample race name shown", sample.every((r) => t.indexOf(r.name) < 0), t.slice(0, 200)],
        ["no race links", raceLinks().length === 0, raceLinks().length],
        ["not stuck on Loading", !/Loading/.test(t), t.slice(0, 80)],
        ["no uncaught errors", errors.length === 0, errors.join(" | ")],
      ]);
      go("#/race/" + encodeURIComponent(sample[0].id));
      await waitFor(() => (/Race not found|couldn't load/i.test(appText()) ? true : null), 800);
      const t2 = appText();
      record("public data missing: a sample race id does not open a race page", t2.indexOf(sample[0].name) < 0 && !doc().getElementById("dist"), t2.slice(0, 160));
      clearOtr("otr:");
    },
    async function hiddenRaceIsHidden() {
      // Design section 5: a race id in OTR_CONFIG.hiddenRaceIds is dropped from the list, search and route, and
      // its saved plan is deleted on load like any race that is not in the data. Synthetic page and races.
      const HID = "hidden-trail-2027";
      const VIS = ["visible-road-2027", "visible-track-2027"];
      clearOtr("otr:");
      localStorage.setItem("otr:race:" + HID, JSON.stringify({ distIdx: 0, trip: 20 }));
      localStorage.setItem("otr:race:" + VIS[0], JSON.stringify({ distIdx: 0, trip: 25 }));
      await load("journey.hidden.html?step=hiddenRace#/");
      await toList();
      if (!precondition("hidden fixture: 3 races, " + HID + " in hiddenRaceIds", raceData().length === 3 && (win.OTR_CONFIG.hiddenRaceIds || []).join() === HID, raceData().length)) return;
      await waitFor(() => (listIds().length === 2 ? true : null), 800);
      checkAll("a hidden race is not in the list", [
        ["list shows exactly the two visible races", JSON.stringify(listIds()) === JSON.stringify(VIS), listIds().join(", ")],
        ["count line says 2 races", !!countEl() && countEl().textContent.trim() === "2 races", countEl() && countEl().textContent],
        ["the hidden name is nowhere on the page", appText().indexOf("Hidden Trail") < 0, appText().slice(0, 200)],
      ]);
      const s = doc().querySelector('#app input[type="search"]');
      if (s) {
        setValue(s, "Fixture");
        await waitFor(() => (listIds().length === 2 ? true : null), 800);
        record("search 'Fixture' lists the two visible races only", JSON.stringify(listIds()) === JSON.stringify(VIS), listIds().join(", "));
        setValue(s, "Hidden");
        await waitFor(() => (listIds().length === 0 ? true : null), 800);
        record("search 'Hidden' lists nothing", listIds().length === 0, listIds().join(", "));
        setValue(s, "");
      } else record("search box present", false);
      go("#/race/" + HID);
      await waitFor(() => (/Race not found/i.test(appText()) ? true : null), 800);
      record("#/race/" + HID + " shows 'Race not found'", /Race not found/i.test(h1Text()) && appText().indexOf("Hidden Trail") < 0, h1Text());
      checkAll("saved plans after load with a hidden race", [
        ["the hidden race's plan is deleted", localStorage.getItem("otr:race:" + HID) === null, localStorage.getItem("otr:race:" + HID)],
        ["a visible race's plan is kept", localStorage.getItem("otr:race:" + VIS[0]) === JSON.stringify({ distIdx: 0, trip: 25 }), localStorage.getItem("otr:race:" + VIS[0])],
      ]);
      // An empty hiddenRaceIds changes nothing.
      await load("journey.hidden.html?step=hiddenRaceNone&hide=none#/");
      await toList();
      await waitFor(() => (listIds().length === 3 ? true : null), 800);
      record("with hiddenRaceIds empty all 3 fixture races are listed", JSON.stringify(listIds()) === JSON.stringify([VIS[0], HID, VIS[1]].sort()), listIds().join(", "));
      clearOtr("otr:");
    },

    // ---------- Gate 11 round 2: usage counts and "Report a wrong fact" wiring (W1 to W12, F11B-4) ----------
    // journey.usage.html: real config and app code, three synthetic races (one hidden), and a recording OTR_USAGE
    // in place of send.js (journey.usage.stub.js). Expected call sites come from the design's event table and the
    // build review's W rules; nothing is copied from app output.
    async function usageOpenEvents() {
      clearOtr("otr:");
      await load(USAGE_PAGE + "?step=usageOpen#/");
      await toList();
      if (!precondition("usage fixture: the recording stub is on the page and 2 of 3 races are listed", Array.isArray(win.__otrUsageCalls) && listIds().length === 2, listIds().join(", "))) return;
      checkAll("list page load: exactly one call, site_open with no argument but its name (W2, W3)", [
        ["one call", ucalls().length === 1, show(ucalls())],
        ["it is site_open", tracks("site_open") === 1, show(ucalls())],
      ]);
      harvest();
      await openRace(UR);
      checkAll("opening a race page from the list: race_open once, no second site_open (W2)", [
        ["race_open 1", tracks("race_open") === 1, show(ucalls())],
        ["site_open still 1", tracks("site_open") === 1, show(ucalls())],
        ["no plan_shown before a trip is entered", tracks("plan_shown") === 0, show(ucalls())],
      ]);
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel(), 800);
      record("a leave-by time shown for the first time sends plan_shown once", tracks("plan_shown") === 1, show(ucalls()));
      setValue(tripInput(), "40");
      if (firstRaceBox()) {
        firstRaceBox().click();
        firstRaceBox().click();
      }
      await sleep(50);
      checkAll("re-renders (trip changed, first-race box toggled) send no more race_open or plan_shown (W2)", [
        ["race_open 1", tracks("race_open") === 1, show(ucalls())],
        ["plan_shown 1", tracks("plan_shown") === 1, show(ucalls())],
        ["site_open 1", tracks("site_open") === 1, show(ucalls())],
      ]);
      harvest();
      await openRace(UT);
      record("a second race page view sends a second race_open", tracks("race_open") === 2, show(ucalls()));
      harvest();
      // A direct load of a race page with a saved trip: site_open and race_open once each, plan_shown once.
      await load(USAGE_PAGE + "?step=usageDirect#/race/" + UR);
      await waitFor(() => leaveLabel(), 1500);
      checkAll("direct race-page load with a saved trip: site_open 1, race_open 1, plan_shown 1", [
        ["site_open 1", tracks("site_open") === 1, show(ucalls())],
        ["race_open 1", tracks("race_open") === 1, show(ucalls())],
        ["plan_shown 1", tracks("plan_shown") === 1, show(ucalls())],
      ]);
      harvest();
      clearOtr("otr:");
    },
    async function usageSearchAndFilterEvents() {
      clearOtr("otr:");
      await load(USAGE_PAGE + "?step=usageSearch#/");
      await toList();
      const s = doc().querySelector('#app input[type="search"]');
      if (!precondition("search box present", !!s)) return;
      typeChars(s, "Usage Tr");
      await sleep(50);
      record("typing in the search box (keystrokes only) sends no search event (W3)", tracks("search_text_used") === 0, show(ucalls()));
      fire(s, "change");
      await sleep(50);
      record("a committed search (change) sends search_text_used once", tracks("search_text_used") === 1, show(ucalls()));
      setValue(s, "Usage Run");
      await sleep(50);
      record("a second search on the same page load sends no second search_text_used (first per page load)", tracks("search_text_used") === 1, show(ucalls()));
      setValue(s, "");
      const sel = surfaceSelect();
      if (!precondition("surface filter present", !!sel)) return;
      pickSurface(sel, "Trail");
      await sleep(50);
      record("choosing a surface (input and change fire) sends filter_surface_used once", tracks("filter_surface_used") === 1, show(ucalls()));
      pickSurface(sel, "Road");
      await sleep(50);
      record("choosing another surface sends a second filter_surface_used", tracks("filter_surface_used") === 2, show(ucalls()));
      const before = ucalls().length;
      const m = monthSelect();
      if (m && m.options.length > 1) {
        m.selectedIndex = 1;
        fire(m, "change");
      }
      await sleep(50);
      record("the month filter sends nothing", ucalls().length === before, show(ucalls().slice(before)));
      const texts = ucalls().flatMap((c) => c.args).filter((a) => typeof a === "string" && /usage|trail|road/i.test(a));
      record("no call carries the search text or the surface value (W3)", texts.length === 0, show(texts));
      harvest();
      clearOtr("otr:");
    },
    async function usageLinkEvents() {
      clearOtr("otr:");
      await load(USAGE_PAGE + "?step=usageLinks#/race/" + UR);
      await waitFor(() => doc().getElementById("dist"), 1500);
      const race = raceById(UR);
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel(), 800);
      const clickOne = async (pick, label, ev) => {
        const a = pick();
        if (!a) return record(label + ": link present", false);
        const n0 = ucalls().length;
        const e0 = tracks(ev);
        a.click();
        await sleep(30);
        checkAll(label, [
          ["sends " + ev + " once", tracks(ev) === e0 + 1, show(ucalls().slice(n0))],
          ["and nothing else", ucalls().length === n0 + 1, show(ucalls().slice(n0))],
        ]);
      };
      const links = () => [...doc().querySelectorAll("#app a[href]")];
      await clickOne(() => links().find((a) => a.getAttribute("href") === race.official_site), "tapping the organiser's site link", "organiser_link_click");
      await clickOne(() => links().find((a) => a.getAttribute("href") === race.registration_url), "tapping the registration link", "registration_link_click");
      await clickOne(() => links().find((a) => /^https:\/\/www\.google\.com\/maps\//.test(a.getAttribute("href"))), "tapping Google Maps directions", "directions_open");
      await clickOne(() => links().find((a) => /^https:\/\/maps\.apple\.com\//.test(a.getAttribute("href"))), "tapping Apple Maps directions", "directions_open");
      await clickOne(() => links().find((a) => /calendar/i.test(a.textContent)), "tapping the calendar link", "calendar_download");
      const n0 = ucalls().length;
      const dir = links().find((a) => /therunningdirectory/.test(a.getAttribute("href")));
      if (dir) dir.click();
      await sleep(30);
      record("tapping the listing source link sends nothing (no event for it)", !!dir && ucalls().length === n0, show(ucalls().slice(n0)));
      harvest();
      clearOtr("otr:");
    },
    async function usageReportControl() {
      clearOtr("otr:");
      await load(USAGE_PAGE + "?step=usageReportList#/");
      await toList();
      record("the list page has no report control (W4)", !reportTrigger() && appText().indexOf("Report a wrong fact") < 0);
      go("#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      record("Clear my data has no report control (W4)", !reportTrigger() && appText().indexOf("Report a wrong fact") < 0);
      harvest();
      await load(USAGE_PAGE + "?step=usageReport#/race/" + UR);
      await waitFor(() => doc().getElementById("dist"), 1500);
      const keysBefore = otrSnapshot();
      const trig = reportTrigger();
      const triggers = [...doc().querySelectorAll("#app summary, #app button")].filter((x) => x.textContent.trim() === "Report a wrong fact");
      record("the race page has exactly one 'Report a wrong fact' control (W4)", triggers.length === 1, triggers.length);
      if (!trig) return;
      checkAll("before it is opened: no choice visible, no report_opened sent", [
        ["no visible choice", choiceButtons().filter(visible).length === 0, choiceButtons().filter(visible).length],
        ["report_opened 0", tracks("report_opened") === 0, show(ucalls())],
      ]);
      trig.click();
      await waitFor(() => (choiceButtons().filter(visible).length === 7 && tracks("report_opened") > 0 ? true : null), 800);
      const labels = win.OTR_CONFIG.usage.choices.map((c) => c.label);
      const shown = choiceButtons().filter(visible).map((b) => b.textContent.trim());
      checkAll("opening it shows the 7 fixed choices in config order and sends report_opened once", [
        ["7 choices, config labels in order", JSON.stringify(shown) === JSON.stringify(labels), shown.join(" | ")],
        ["report_opened 1", tracks("report_opened") === 1, show(ucalls())],
        ["no report sent by opening", reports().length === 0, show(reports())],
      ]);
      // The control is one group (trigger plus choices) with no text box, email, name or contact field (W4, R32).
      let root = trig.parentElement;
      while (root && !choiceButtons().every((b) => root.contains(b))) root = root.parentElement;
      const fields = root ? root.querySelectorAll("input, textarea, select, [contenteditable]") : [];
      checkAll("the report control is one group with no text box or other field (W4, R32)", [
        ["grouped below #app", !!root && root !== appEl() && appEl().contains(root), root && root.tagName],
        ["no input, textarea, select or contenteditable", fields.length === 0, fields.length],
      ]);
      const pick = choiceButtons().find((b) => b.textContent.trim() === "Start time");
      pick.click();
      await waitFor(() => (appText().indexOf(REPORT_THANKS) >= 0 ? true : null), 800);
      const r = reports();
      checkAll("tapping 'Start time' sends one report: the published race id and the choice key, nothing else (W5, A3)", [
        ["one report", r.length === 1, show(r)],
        ["exactly [race id, 'start_time']", r.length === 1 && JSON.stringify(r[0].args) === JSON.stringify([raceById(UR).id, "start_time"]), show(r)],
      ]);
      checkAll("after a 204 the page says the fixed thanks message, and only that (W7)", [
        ["thanks shown", appText().indexOf(REPORT_THANKS) >= 0, appText().slice(-300)],
        ["no failure message", appText().indexOf(REPORT_FAILED) < 0],
      ]);
      const other = choiceButtons().find((b) => b.textContent.trim() === "Date");
      if (other) other.click();
      await sleep(50);
      checkAll("after one send the control is disabled for the rest of the page view (W6)", [
        ["every choice disabled", choiceButtons().every((b) => b.disabled), choiceButtons().map((b) => b.disabled).join(",")],
        ["a second tap sends nothing", reports().length === 1, show(reports())],
      ]);
      record("nothing was written to localStorage by the report (W6, R31)", otrSnapshot() === keysBefore, otrSnapshot());
      const footer = [...doc().querySelectorAll("#app footer")].map((f) => f.textContent).join(" ");
      // Issue #48: this page turns usage on at runtime, but the line is the committed text, which follows the committed
      // switch; whether it says we count is checked statically (TestNoticeMatchesShippedFeatures, TestNoticeSwitchGuard).
      record("the race page footer carries the config privacy line (R1, W10)", footer.indexOf(win.OTR_CONFIG.privacyLine) >= 0, footer.slice(0, 200));
      harvest();
      clearOtr("otr:");
    },
    async function usageReportOutcomes() {
      // F11B-4 / W7: the message follows the outcome report() returns. Failure says so; while pending, no thanks.
      const tapDate = async (mode, step) => {
        await load(USAGE_PAGE + "?step=" + step + "#/race/" + UR);
        await waitFor(() => doc().getElementById("dist"), 1500);
        win.__otrReportMode = mode;
        const trig = reportTrigger();
        if (!trig) return false;
        trig.click();
        await waitFor(() => (choiceButtons().filter(visible).length === 7 ? true : null), 800);
        const b = choiceButtons().find((x) => x.textContent.trim() === "Date");
        if (!b) return false;
        b.click();
        return true;
      };
      clearOtr("otr:");
      if (await tapDate("fail", "usageReportFail")) {
        await waitFor(() => (appText().indexOf(REPORT_FAILED) >= 0 ? true : null), 800);
        checkAll("when report() resolves false the page says '" + REPORT_FAILED + "' and never thanks (W7)", [
          ["failure message shown", appText().indexOf(REPORT_FAILED) >= 0, appText().slice(-300)],
          ["no thanks", appText().indexOf(REPORT_THANKS) < 0],
          ["one report, no retry", reports().length === 1, show(reports())],
          ["control disabled", choiceButtons().every((b) => b.disabled)],
        ]);
      } else record("report control present (failure case)", false);
      harvest();
      if (await tapDate("pending", "usageReportPending")) {
        await sleep(300);
        checkAll("while report() has not settled the page claims nothing (no thanks, no failure)", [
          ["no thanks", appText().indexOf(REPORT_THANKS) < 0],
          ["no failure message", appText().indexOf(REPORT_FAILED) < 0],
          ["one report", reports().length === 1, show(reports())],
          ["control disabled, so a second tap can't send", choiceButtons().every((b) => b.disabled)],
        ]);
      } else record("report control present (pending case)", false);
      harvest();
      clearOtr("otr:");
    },
    async function usageReportNotOnHiddenOrMissing() {
      clearOtr("otr:");
      await load(USAGE_PAGE + "?step=usageHidden#/race/" + UH);
      await waitFor(() => (/Race not found/i.test(appText()) ? true : null), 1500);
      record("a hidden race shows 'Race not found' and no report control (W5)", /Race not found/i.test(h1Text()) && !reportTrigger(), h1Text());
      go("#/race/usage-unknown-2027");
      await waitFor(() => (/Race not found/i.test(appText()) ? true : null), 800);
      record("an unknown race id shows no report control", !reportTrigger());
      checkAll("no report and no race_open for a race that isn't shown", [
        ["no report", reports().length === 0, show(reports())],
        ["no race_open", tracks("race_open") === 0, show(ucalls())],
      ]);
      harvest();
      clearOtr("otr:");
    },
    async function usagePlansCleared() {
      clearOtr("otr:");
      localStorage.setItem("otr:race:" + UR, JSON.stringify({ distIdx: 0, trip: 30 }));
      await load(USAGE_PAGE + "?step=usageCleared#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      const btn = [...doc().querySelectorAll("#app button")].find((b) => /delete all/i.test(b.textContent));
      if (!precondition("'Delete all my saved plans' shown with a saved plan", !!btn)) return;
      const n0 = ucalls().length;
      btn.click();
      await sleep(50);
      checkAll("'Delete all my saved plans' sends plans_cleared once and nothing else", [
        ["plans_cleared 1", tracks("plans_cleared") === 1, show(ucalls())],
        ["one new call", ucalls().length === n0 + 1, show(ucalls().slice(n0))],
      ]);
      // W2: no timers. Idle on the page: nothing more is sent.
      const n1 = ucalls().length;
      await sleep(1500);
      record("1.5 s idle on the page sends nothing (no timers, W2)", ucalls().length === n1, show(ucalls().slice(n1)));
      harvest();
      clearOtr("otr:");
    },
    async function usageCallShapes() {
      // Over every usage step above: each call has exactly the allowed arguments, names are on the list, every event
      // with a call site in this build was seen, and the two postal events (no postal search on this branch) never were.
      const events = win.OTR_CONFIG.usage.events;
      const badTrack = usageSeen.filter((c) => c.fn === "track" && !(c.args.length === 1 && events.includes(c.args[0])));
      const badReport = usageSeen.filter((c) => c.fn === "report" && c.args.length !== 2);
      const other = usageSeen.filter((c) => c.fn !== "track" && c.fn !== "report");
      checkAll("every usage call has its fixed shape: track(name on the list), report(race, choice) (W1, W3)", [
        ["calls seen", usageSeen.length > 0, usageSeen.length],
        ["track: one listed name only", badTrack.length === 0, show(badTrack.slice(0, 3))],
        ["report: two arguments only", badReport.length === 0, show(badReport.slice(0, 3))],
        ["no other function", other.length === 0, show(other.slice(0, 3))],
      ]);
      const seen = new Set(usageSeen.filter((c) => c.fn === "track").map((c) => c.args[0]));
      const missing = USAGE_WIRED.filter((e) => !seen.has(e));
      record("each of the 11 events with a call site in this build fired at its call site", missing.length === 0, "missing: " + missing.join(", "));
      const postal = ["search_postal_used", "postal_no_match"].filter((e) => seen.has(e));
      record("the postal-search events are never sent (no postal search on this branch)", postal.length === 0, postal.join(", "));
    },
    async function usageOffSendsNothing() {
      // W8: with usage.enabled false (real send.js), the report control is hidden and no request is made.
      clearOtr("otr:");
      const f0 = fetchCalls.length;
      await load("journey.usageoff.html?step=usageOff#/race/" + UR);
      await waitFor(() => doc().getElementById("dist"), 1500);
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel(), 800);
      const org = [...doc().querySelectorAll("#app a[href]")].find((a) => a.getAttribute("href") === raceById(UR).official_site);
      if (org) org.click();
      await sleep(100);
      const api = win.performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.indexOf("/api/") >= 0);
      checkAll("usage switched off: no report control and no request at all (W8)", [
        ["precondition: usage.enabled is false here", win.OTR_CONFIG.usage.enabled === false],
        ["no report control", !reportTrigger() && appText().indexOf("Report a wrong fact") < 0],
        ["no fetch", fetchCalls.length === f0, show(fetchCalls.slice(f0))],
        ["no /api/ request in this window", api.length === 0, api.join(" | ")],
      ]);
      clearOtr("otr:");
    },
    // ---------- Gate 11 round 3 (tech panel r2 fixes 5, 6, 7; build security review r2 F11B-12; proposed R63) ----------
    // Written test-first on Dec 6, 2026; they fail until the round 3 build lands.
    async function footerLinksEveryView() {
      // F11B-12 (2) / R63: every view's footer links to Privacy and Terms. App views on the real app code; the static
      // pages (404, privacy, terms) loaded as they ship. 404.html is served at any path, so its links are root-relative.
      const linkOk = (a, page, rootOnly) => {
        const h = a.getAttribute("href") || "";
        return rootOnly ? h === "/" + page : /^(?:\/|\.\/)?$/.test(h.slice(0, h.length - page.length)) && h.endsWith(page);
      };
      const check = (label, footers, rootOnly) => {
        const links = footers.flatMap((f) => [...f.querySelectorAll("a[href]")]);
        const has = (page, text) => links.some((a) => a.textContent.trim() === text && linkOk(a, page, rootOnly));
        checkAll(label + ": the footer has 'Privacy' and 'Terms' links (F11B-12, R63)", [
          ["a footer", footers.length > 0, footers.length],
          ["Privacy -> " + (rootOnly ? "/" : "") + "privacy.html", has("privacy.html", "Privacy"), show(links.map((a) => a.getAttribute("href")))],
          ["Terms -> " + (rootOnly ? "/" : "") + "terms.html", has("terms.html", "Terms"), show(links.map((a) => a.getAttribute("href")))],
        ]);
      };
      const appFooters = () => [...doc().querySelectorAll("#app footer")];
      clearOtr("otr:");
      await load(PUBLIC_PAGE + "?step=footerList#/");
      await toList();
      check("list view", appFooters());
      await openRace(RR);
      check("race page", appFooters());
      go("#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      check("Clear my data", appFooters());
      go("#/race/no-such-race-2027");
      await waitFor(() => (/Race not found/i.test(appText()) ? true : null), 800);
      check("Race not found", appFooters());
      await load("journey.publicmissing.html?step=footerLoadError#/");
      await waitFor(() => (/couldn't load the race list/i.test(appText()) ? true : null), 1500);
      check("load error", appFooters());
      for (const [page, word, rootOnly] of [["404.html", "Not found", true], ["privacy.html", "Privacy", false], ["terms.html", "Terms", false]]) {
        await load("../" + page, true);
        const h1 = doc().querySelector("h1");
        const isPage = !!h1 && h1.textContent.indexOf(word) >= 0;
        record(page + " loads as a page with its own heading", isPage, h1 ? h1.textContent : "no h1");
        if (!isPage) continue;
        check(page, [...doc().querySelectorAll("footer")], rootOnly);
      }
      clearOtr("otr:");
    },
    async function shippedConfigSendsNothing() {
      // Tech panel r2 finding 7: config.js ships usage.enabled false until the D1 binding exists. On the shipped script
      // list (real config.js, real send.js) nothing is sent and the report control is hidden.
      clearOtr("otr:");
      const f0 = fetchCalls.length;
      await load(PUBLIC_PAGE + "?step=shippedOff#/");
      await toList();
      const s = doc().querySelector('#app input[type="search"]');
      if (s) {
        setValue(s, "run");
        setValue(s, "");
      }
      await openRace(RR);
      setValue(tripInput(), "30");
      await waitFor(() => leaveLabel(), 800);
      for (const a of [...doc().querySelectorAll("#app a[target=_blank]")]) a.click();
      go("#/my-data");
      await waitFor(() => /Clear my data/.test(h1Text()), 800);
      await sleep(100);
      const api = win.performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.indexOf("/api/") >= 0);
      checkAll("shipped config: usage.enabled is false, so no request and no report control (tech panel r2 finding 7)", [
        ["the committed config has usage.enabled === false", win.OTR_CONFIG.usage.enabled === false, String(win.OTR_CONFIG.usage.enabled)],
        ["the real send.js is loaded", !!(win.OTR_USAGE && typeof win.OTR_USAGE.track === "function")],
        ["no fetch", fetchCalls.length === f0, show(fetchCalls.slice(f0))],
        ["no /api/ request in this window", api.length === 0, api.join(" | ")],
      ]);
      await openRace(RR);
      record("shipped config: the race page has no 'Report a wrong fact' control", !reportTrigger() && appText().indexOf("Report a wrong fact") < 0);
      // Issue #48: with usage off, the privacy line as rendered on the race page says nothing about counting or reporting.
      const shippedFooter = [...doc().querySelectorAll("#app footer")].map((f) => f.textContent).join(" ");
      record("shipped config: the race page privacy line says nothing about counting or reporting (#48)",
        shippedFooter.length > 0 && !/\bcount|\breport/i.test(shippedFooter), shippedFooter.slice(0, 300));
      clearOtr("otr:");
    },
    async function usageReportA11y() {
      // Tech panel r2 finding 6: the result note is a status region; at the tap, focus moves to the note, which says a
      // neutral "Sending…" (no claim) until the outcome; the choices are a group labelled by the question; the section
      // doesn't repeat the summary text as an aria-label.
      const open = async (mode, step) => {
        await load(USAGE_PAGE + "?step=" + step + "#/race/" + UR);
        await waitFor(() => doc().getElementById("dist"), 1500);
        win.__otrReportMode = mode;
        const trig = reportTrigger();
        if (!trig) return null;
        trig.click();
        await waitFor(() => (choiceButtons().filter(visible).length === 7 ? true : null), 800);
        return trig;
      };
      clearOtr("otr:");
      const trig = await open("pending", "usageA11yPending");
      if (!trig) return record("report control present (a11y)", false);
      const buttons = choiceButtons();
      const groups = [...doc().querySelectorAll('#app [role="group"]')].filter((g) => buttons.every((b) => g.contains(b)));
      const g = groups[groups.length - 1] || null; // the innermost group holding all 7
      const ids = g ? (g.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean) : [];
      const labelEls = ids.map((id) => doc().getElementById(id)).filter(Boolean);
      const labelText = labelEls.map((x) => x.textContent.trim()).join(" ");
      checkAll("the 7 choices sit in one role=\"group\" labelled (aria-labelledby) by the visible question", [
        ["a group holds all 7 buttons", !!g, groups.length],
        ["aria-labelledby points at an element on the page", ids.length > 0 && labelEls.length === ids.length, show(ids)],
        ["that element is the visible question", labelEls.length > 0 && labelEls.every(visible) && /\?$/.test(labelText), labelText],
      ]);
      const summary = doc().querySelector("#app details.report > summary") || trig;
      const dup = [];
      for (let n = summary.parentElement; n && n !== appEl(); n = n.parentElement) {
        if ((n.getAttribute("aria-label") || "").trim() === summary.textContent.trim()) dup.push(n.tagName);
      }
      record("no ancestor of the summary repeats its text as an aria-label (no duplicate name)", dup.length === 0, dup.join(","));
      const statusEls = [...doc().querySelectorAll('#app [role="status"]')].filter((x) => {
        let root = trig.parentElement;
        while (root && !(root.contains(x) && buttons.every((b) => root.contains(b)))) root = root.parentElement;
        return !!root && root !== appEl();
      });
      const note = statusEls[0] || null;
      record("the report control has a role=\"status\" result note, empty before a tap", !!note && note.textContent.trim() === "", note ? note.textContent : "none");
      const date = buttons.find((b) => b.textContent.trim() === "Date");
      date.click();
      await sleep(50);
      checkAll("at the tap (send pending): focus is on the note, which says 'Sending…' and claims nothing", [
        ["focus on the note", !!note && doc().activeElement === note, doc().activeElement && doc().activeElement.tagName + "." + doc().activeElement.className],
        ["the note says 'Sending…'", !!note && note.textContent.trim() === "Sending…", note && note.textContent],
        ["no thanks", appText().indexOf(REPORT_THANKS) < 0],
        ["no failure message", appText().indexOf(REPORT_FAILED) < 0],
      ]);
      harvest();
      for (const [mode, msg] of [["ok", REPORT_THANKS], ["fail", REPORT_FAILED]]) {
        const t = await open(mode, "usageA11y_" + mode);
        if (!t) {
          record("report control present (a11y, " + mode + ")", false);
          continue;
        }
        choiceButtons().find((b) => b.textContent.trim() === "Date").click();
        await waitFor(() => (appText().indexOf(msg) >= 0 ? true : null), 800);
        const n = [...doc().querySelectorAll('#app [role="status"]')].find((x) => x.textContent.indexOf(msg) >= 0) || null;
        checkAll("after the outcome (" + mode + "): the status note holds the message and keeps focus", [
          ["message in a role=status element", !!n, appText().slice(-200)],
          ["no 'Sending…' left", !n || n.textContent.indexOf("Sending…") < 0, n && n.textContent],
          ["focus on the note", !!n && doc().activeElement === n, doc().activeElement && doc().activeElement.tagName],
        ]);
        harvest();
      }
      clearOtr("otr:");
    },
    // ---------- Fact age (issue #47, CEO decision Dec 7 2026, option B; written test-first, fails until built) ----------
    async function staleBoundary() {
      clearOtr("otr:");
      const S = "https://example.org/age-boundary";
      await expectFresh("fact age: checked_on 2026-12-01 viewed the same day (day 0) is fresh", "age-boundary", "2026-12-01");
      await expectFresh("fact age: checked_on 2026-12-01 viewed 2026-12-15 (day 14) is fresh", "age-boundary", "2026-12-15");
      await expectStale("fact age: checked_on 2026-12-01 viewed 2026-12-16 (day 15) is stale: 'Last checked on Dec 1, 2026' with the organiser link", "age-boundary", "2026-12-16", "Dec 1, 2026", S);
      await expectStale("fact age: checked_on 2026-12-01 viewed 2027-03-01 (long stale) still shows the line", "age-boundary", "2027-03-01", "Dec 1, 2026", S);
    },
    async function staleRollover() {
      clearOtr("otr:");
      const pairs = [
        ["month rollover (Nov 24 to Dec 8/9)", "age-month", "2026-12-08", "2026-12-09", "Nov 24, 2026"],
        ["year rollover (Dec 25 to Jan 8/9)", "age-year", "2027-01-08", "2027-01-09", "Dec 25, 2026"],
        ["leap year (Feb 20 2028 to Mar 5/6)", "age-leap", "2028-03-05", "2028-03-06", "Feb 20, 2028"],
        ["day-14/15 boundary across Nov 1 (Oct 25 to Nov 8/9; BC has no clock change)", "age-dst", "2026-11-08", "2026-11-09", "Oct 25, 2026"],
      ];
      for (const [what, id, lastFresh, firstStale, date] of pairs) {
        await expectFresh("fact age, " + what + ": day 14 (" + lastFresh + ") is fresh", id, lastFresh);
        await expectStale("fact age, " + what + ": day 15 (" + firstStale + ") is stale, 'Last checked on " + date + "'", id, firstStale, date, "https://example.org/" + id);
      }
      await expectStale("fact age: a September date reads 'Sep 5, 2026' (short month, no period, no leading zero)", "age-sep", "2026-12-15", "Sep 5, 2026", "https://example.org/age-sep");
      await expectFresh("fact age: checked_on after today (2027-01-10 viewed 2026-12-15) is fresh", "age-future", "2026-12-15");
    },
    async function staleMissingDate() {
      clearOtr("otr:");
      // No checked_on key, or checked_on null: the saved-on date (2026-11-03 on this page) is used instead.
      for (const id of ["age-no-key", "age-null"]) {
        await expectFresh("fact age, " + id + ": falls back to saved-on 2026-11-03; day 14 (2026-11-17) is fresh", id, "2026-11-17");
        await expectStale("fact age, " + id + ": falls back to saved-on 2026-11-03; day 15 (2026-11-18) is stale, 'Last checked on Nov 3, 2026'", id, "2026-11-18", "Nov 3, 2026", "https://example.org/" + id);
      }
    },
    async function staleMalformedDate() {
      clearOtr("otr:");
      // Choice (Quality, stated for the Engineer): a malformed per-race checked_on counts as absent, so the saved-on date
      // (2026-11-03) is used. Each value below would read as fresh (or impossible) if parsed loosely.
      const bad = (await openStale("bad-1", "2026-12-15"), win.OTR_STALE_BAD_VALUES || []);
      if (!precondition("the fact-age fixture lists 20 malformed checked_on values", bad.length === 20, bad.length)) return;
      const staleRes = [];
      for (let i = 0; i < bad.length; i++) {
        const id = "bad-" + (i + 1);
        await openStale(id, "2026-12-15");
        const stale = staleChecks(id, "Nov 3, 2026", "https://example.org/" + id);
        const audit = domAudit();
        stale.push(["no markup from the value reached the page", audit.badTags.length === 0 && audit.onAttrs.length === 0 && flagUnset(), audit.badTags.concat(audit.onAttrs).join(",")]);
        staleRes.push(stale);
      }
      for (let i = 0; i < bad.length; i++) {
        const id = "bad-" + (i + 1);
        const stale = staleRes[i];
        await openStale(id, "2026-11-17");
        const fresh = freshChecks(id);
        checkAll("fact age: malformed checked_on " + show(bad[i]) + " is treated as absent: falls back to saved-on 2026-11-03 (stale on 2026-12-15 with 'Nov 3, 2026'; fresh on 2026-11-17)",
          stale.map((c) => ["on 2026-12-15: " + c[0], c[1], c[2]]).concat(fresh.map((c) => ["on 2026-11-17: " + c[0], c[1], c[2]])));
      }
    },
    async function staleLinkRules() {
      clearOtr("otr:");
      await expectStale("fact age: https organiser link is used as-is (query string kept)", "link-https", "2026-12-15", "Nov 1, 2026", "https://example.org/organiser?a=1&b=2");
      for (const [id, what] of [["link-http", "http:// site"], ["link-none", "no site (null)"], ["link-creds", "https link with user:password"], ["link-js", "javascript: link"], ["link-relative", "relative path"], ["link-number", "a number, not text"]]) {
        await expectStale("fact age: organiser " + what + " gives the no-link wording 'Details on the organiser's website.'", id, "2026-12-15", "Nov 1, 2026", null);
        const hrefs = appHrefs().filter((h) => /organiser|alert|user:pw|^42$/.test(h));
        record("fact age: organiser " + what + ": no link to that value anywhere on the page", hrefs.length === 0, hrefs.join(","));
      }
    },
    async function staleFactsStillShown() {
      // "No other behaviour changes": the stale page is the fresh page plus the one line. Same race, day 14 vs day 15.
      const view = async (now) => {
        clearOtr("otr:");
        await openStale("age-boundary", now, null, true);
        const before = otrSnapshot();
        const text = textWithoutStaleLine();
        const factsText = textWithoutStaleLine(doc().querySelector('#app section[aria-label="Race facts"]'));
        const distText = textWithoutStaleLine(doc().querySelector('#app section[aria-label="Distances"]'));
        const lines = staleLines().length;
        const t = tripInput();
        if (t) setValue(t, "30");
        const leave = await waitFor(() => leaveLabel(), 800);
        const head = normText((doc().getElementById("headline") || {}).textContent);
        clearOtr("otr:");
        return { text, factsText, distText, lines, leave, head, before };
      };
      const fresh = await view("2026-12-15");
      const stale = await view("2026-12-16");
      checkAll("fact age: a stale race page is the fresh page plus the one line (all facts, distances and the plan unchanged)", [
        ["precondition: the day-15 page has the line", stale.lines === 1, stale.lines],
        ["precondition: the day-14 page has no line", fresh.lines === 0, fresh.lines],
        ["page text without the line is identical", stale.text === fresh.text, stale.text.slice(0, 80) + " vs " + fresh.text.slice(0, 80)],
        ["race facts text identical once the line is removed", stale.factsText === fresh.factsText && fresh.factsText !== "", stale.factsText.slice(-120)],
        ["distances text identical once the line is removed", stale.distText === fresh.distText && fresh.distText !== "", stale.distText],
        ["plan still works: a leave-home time is shown on the stale page", !!stale.leave, stale.head],
        ["same leave-home time and headline as on the fresh page", stale.leave === fresh.leave && stale.head === fresh.head, stale.head + " vs " + fresh.head],
        ["headline keeps the listing start ('if the 9:00 AM start holds')", /if the 9:00 AM start holds/.test(stale.head), stale.head],
        ["the stale line stores nothing (no otr: key before any input)", stale.before === "[]", stale.before],
      ]);
    },
    async function staleListUnchanged() {
      const list = async (now) => {
        staleLoadN++;
        staleCur = null;
        await load(STALE_PAGE + "?n=" + staleLoadN + "&now=" + now + "#/");
        await waitFor(() => raceLinks().length || null, 1500);
        return { text: normText(appText()), n: raceLinks().length };
      };
      const fresh = await list("2026-11-17");
      const stale = await list("2027-03-01"); // every fixture race but age-leap, age-future and age-dst-spring is stale by then
      checkAll("fact age: list page is unchanged when races are stale (no 'Last checked' or 'Last updated' text, same races, same text)", [
        ["same number of races listed", fresh.n === stale.n && stale.n > 0, fresh.n + " vs " + stale.n],
        ["no 'Last checked' or 'Last updated' on the list", stale.text.indexOf("Last checked") < 0 && stale.text.indexOf("Last updated") < 0, stale.text.slice(0, 120)],
        ["list text identical", stale.text === fresh.text],
      ]);
    },
    async function staleSavedOnModes() {
      // No valid date at all (no checked_on and the saved-on date missing or malformed): nothing to show, so no line and
      // nothing invented. A race with its own valid checked_on still works.
      for (const [mode, what] of [["none", "missing"], ["bad", "'Nov 3 2026' (not YYYY-MM-DD)"], ["badday", "'2026-02-30' (not a real day)"]]) {
        for (const id of ["age-no-key", "bad-1"]) {
          await openStale(id, "2026-12-15", "savedon=" + mode);
          checkAll("fact age: saved-on date " + what + ", " + id + " has no valid date: no line, nothing invented", freshChecks(id).concat([
            ["no date built from the bad value ('Mar 2, 2026', 'Mar 1, 2026')", !/Mar [12], 2026/.test(appText()), appText().slice(0, 160)],
          ]));
        }
        await expectStale("fact age: saved-on date " + what + ", a race with its own checked_on 2026-12-01 is still stale on 2026-12-16", "age-boundary", "2026-12-16", "Dec 1, 2026", "https://example.org/age-boundary", "savedon=" + mode);
      }
    },
    async function stalePublicData() {
      // The committed public data (saved 2026-12-05, no checked_on yet): fresh on the test clock, stale from 2026-12-20.
      await load(PUBLIC_PAGE + "?step=stale1");
      const rfw = raceById(RFW);
      const withDate = raceData().filter((r) => r && Object.prototype.hasOwnProperty.call(r, "checked_on") && r.checked_on !== null).map((r) => r.id);
      const ok =
        precondition("public saved-on date is 2026-12-05", win.OTR_PUBLIC_SAVED_ON === "2026-12-05", show(win.OTR_PUBLIC_SAVED_ON)) &&
        precondition("no public race has a checked_on date yet (all fall back to the saved-on date)", withDate.length === 0, withDate.join(", ")) &&
        precondition(RFW + " official_site is https://runforwater.ca/run", !!rfw && rfw.official_site === "https://runforwater.ca/run", rfw ? show(rfw.official_site) : "race missing");
      if (!ok) return;
      for (const id of [RFW, HATLEY, RR]) {
        await openRace(id);
        record("fact age, public data on the test clock (2026-12-15, day 10): " + id + " shows no 'Last checked on' line", staleLines().length === 0 && appText().indexOf("Last checked on") < 0 && appText().indexOf(OLD_WORDING) < 0, normText((staleLines()[0] || {}).textContent));
      }
      await load(PUBLIC_PAGE + "?step=stale2&now=2026-12-19#/race/" + encodeURIComponent(RFW));
      await waitFor(() => doc().getElementById("dist"), 1500);
      record("fact age, public data on 2026-12-19 (day 14): " + RFW + " is fresh", staleLines().length === 0 && appText().indexOf("Last checked on") < 0 && appText().indexOf(OLD_WORDING) < 0, normText((staleLines()[0] || {}).textContent));
      await load(PUBLIC_PAGE + "?step=stale3&now=2026-12-20#/race/" + encodeURIComponent(RFW));
      await waitFor(() => doc().getElementById("dist"), 1500);
      const lines = staleLines();
      const line = lines[0] || null;
      const a = line ? line.querySelector("a") : null;
      const t = line ? normText(line.textContent) : "";
      checkAll("fact age, public data on 2026-12-20 (day 15): " + RFW + " shows 'Last checked on Dec 5, 2026. Details on organiser's website' with its organiser link", [
        ["exactly one line", lines.length === 1, lines.length],
        ["text", t === staleWithLink("Dec 5, 2026") || t === staleWithLink("Dec 5, 2026") + ".", t],
        ["link to https://runforwater.ca/run", !!a && a.getAttribute("href") === "https://runforwater.ca/run" && normText(a.textContent) === "organiser's website", a && a.getAttribute("href")],
        ["the source line is unchanged (still 'listing dated 2026-10-07', no 'checked')", (() => { const s = normText((doc().querySelector("#app .source-line") || {}).textContent); return s.indexOf("listing dated 2026-10-07") >= 0 && !/checked/i.test(s); })(), normText((doc().querySelector("#app .source-line") || {}).textContent)],
      ]);
      await load(PUBLIC_PAGE + "#/");
    },
    // ---------- Fact age round 2 (issue #47; Security and Tech panel review; written test-first) ----------
    async function staleSavedOnOneValidator() {
      // One validator: the saved-on date passes the same full-date check as checked_on (a real calendar day), keeps its
      // public-data guard, and the fact-age line and the source line both use that one checked value.
      clearOtr("otr:");
      const srcLine = () => normText((doc().querySelector("#app .source-line") || {}).textContent);
      // Control: a valid saved-on date reaches the source line.
      await openStale("age-no-key", "2026-11-17");
      record("fact age r2 control: valid saved-on 2026-11-03 shows 'saved from the listing on 2026-11-03' on the source line", /saved from the listing on 2026-11-03\b/.test(srcLine()), srcLine());
      for (const [mode, value] of [["badday", "2026-02-30"], ["badmonth", "2026-13-01"], ["notleap", "2027-02-29"]]) {
        await openStale("age-no-key", "2026-12-15", "savedon=" + mode);
        if (!precondition("fact-age fixture sets saved-on " + value + " for savedon=" + mode, win.OTR_PUBLIC_SAVED_ON === value, show(win.OTR_PUBLIC_SAVED_ON))) continue;
        checkAll("fact age r2: impossible saved-on date " + value + " is rejected everywhere: no fact-age line and no saved-on source line", freshChecks("age-no-key").concat([
          ["source line does not say 'saved from the listing on'", srcLine() !== "" && !/saved from the listing on/.test(srcLine()), srcLine()],
          ["the impossible date is not shown anywhere", appText().indexOf(value) < 0, srcLine()],
        ]));
      }
    },
    async function staleSavedOnPrivateData() {
      // With private data in use (window.OTR_RACES), the public saved-on date is not the date of these facts: the
      // fact-age line must not use it. A race's own checked_on still works.
      clearOtr("otr:");
      await openStale("age-no-key", "2026-12-15", "private=1");
      const ok =
        precondition("private mode: window.OTR_RACES is the data in use", Array.isArray(win.OTR_RACES) && win.OTR_RACES.length > 0, show(typeof win.OTR_RACES)) &&
        precondition("private mode: window.OTR_PUBLIC_SAVED_ON is still set to 2026-11-03", win.OTR_PUBLIC_SAVED_ON === "2026-11-03", show(win.OTR_PUBLIC_SAVED_ON));
      if (!ok) return;
      for (const now of ["2026-11-18", "2026-12-15", "2027-03-01"]) {
        for (const id of ["age-no-key", "age-null", "bad-1"]) {
          await openStale(id, now, "private=1");
          checkAll("fact age r2: private data in use, " + id + " (no valid checked_on) on " + now + ": the public saved-on date 2026-11-03 is not used, so no line", freshChecks(id).concat([
            ["no 'Nov 3, 2026' anywhere", appText().indexOf("Nov 3, 2026") < 0, appText().slice(0, 160)],
          ]));
        }
      }
      await expectStale("fact age r2 control: private data in use, a race with its own checked_on 2026-12-01 is still stale on 2026-12-16", "age-boundary", "2026-12-16", "Dec 1, 2026", "https://example.org/age-boundary", "private=1");
      const src = normText((doc().querySelector("#app .source-line") || {}).textContent);
      record("fact age r2 control: private data in use, the source line does not say 'saved from the listing on'", src !== "" && !/saved from the listing on/.test(src), src);
    },
    async function staleTimezone() {
      // The journey runs in TZ=America/Vancouver (README, section 4). The line uses the viewer's LOCAL date: at 23:30
      // local on Dec 15 the UTC date is already Dec 16, and the race must still be fresh (day 14).
      clearOtr("otr:");
      await openStale("age-boundary", "2026-12-15T23:30");
      const tz = (() => { try { return win.Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return String(e); } })();
      const d = new win.Date();
      const p = (n) => String(n).padStart(2, "0");
      const local = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
      const utcDay = d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate());
      record("journey runs in TZ America/Vancouver (run Chrome with TZ=America/Vancouver)", tz === "America/Vancouver", tz);
      const ok =
        precondition("test clock pins local time 2026-12-15T23:30", local === "2026-12-15T23:30", local) &&
        precondition("at that moment the UTC date is already 2026-12-16", utcDay === "2026-12-16", utcDay);
      if (!ok) return;
      checkAll("fact age r2: checked_on 2026-12-01 viewed at 23:30 local on 2026-12-15 (UTC already Dec 16) is fresh: the local date counts", freshChecks("age-boundary"));
      await expectStale("fact age r2: checked_on 2026-12-01 viewed at 00:30 local on 2026-12-16 is stale (day 15)", "age-boundary", "2026-12-16T00:30", "Dec 1, 2026", "https://example.org/age-boundary");
      await expectFresh("fact age r2: checked_on 2026-11-24 viewed at 23:30 local on 2026-12-08 (UTC Dec 9) is fresh (day 14)", "age-month", "2026-12-08T23:30");
    },
    async function staleSourceCheckedIgnored() {
      // Round 3 (CEO decision Dec 7 2026): "Last checked on" is the maintainer's own re-check: checked_on, else the
      // public saved-on date. The listing's source_checked never counts.
      clearOtr("otr:");
      await expectStale("fact age r3: source_checked 2026-12-10 with no checked_on is ignored: falls back to saved-on, stale on 2026-12-15 with 'Nov 3, 2026'", "src-only", "2026-12-15", "Nov 3, 2026", "https://example.org/src-only");
      record("fact age r3: src-only: the age line never uses the source_checked date (no 'Dec 10, 2026'; the source line shows it only as 2026-12-10)", appText().indexOf("Dec 10, 2026") < 0, normText((staleLines()[0] || {}).textContent));
      await expectFresh("fact age r3: source_checked with no checked_on and no saved-on date gives no line", "src-only", "2026-12-15", "savedon=none");
      await expectFresh("fact age r3: checked_on 2026-12-01 wins over an old source_checked 2026-09-01: fresh on 2026-12-15 (day 14)", "src-and-checked", "2026-12-15");
      await expectStale("fact age r3: checked_on 2026-12-01 wins over source_checked: stale on 2026-12-16 with 'Dec 1, 2026', never 'Sep 1, 2026'", "src-and-checked", "2026-12-16", "Dec 1, 2026", "https://example.org/src-and-checked");
    },
    async function staleSpringDst() {
      // Day-14/15 boundary in March: checked_on 2027-03-01 is fresh on 2027-03-15 (day 14), stale on 2027-03-16. BC has no
      // clock change (UTC-7 all year, CEO confirmed Dec 7 2026), so under TZ=America/Vancouver no offset change is crossed;
      // only a zone that still changes (America/Los_Angeles, issue #52) exercises one. The detail records the offsets.
      clearOtr("otr:");
      const S = "https://example.org/age-dst-spring";
      await openStale("age-dst-spring", "2027-03-15");
      // Detail text only, no assertion (Tech panel r2, m3): the browser version and the zone's offsets either side of
      // 2027-03-14, so a CI log shows whether this run crossed a real offset change (equal offsets: no change).
      const chrome = (/Chrome\/([0-9.]+)/.exec(win.navigator.userAgent) || [])[1] || "unknown";
      const env = "Chrome " + chrome + "; getTimezoneOffset 2027-03-13 12:00 = " + new win.Date(2027, 2, 13, 12).getTimezoneOffset() + ", 2027-03-15 12:00 = " + new win.Date(2027, 2, 15, 12).getTimezoneOffset();
      const fc = freshChecks("age-dst-spring");
      const failedFc = fc.filter((c) => !c[1]).map((c) => c[0] + (c[2] === undefined ? "" : " [" + String(c[2]).slice(0, 160) + "]"));
      record("fact age r2, March day-14/15 boundary (BC has no clock change): checked_on 2027-03-01 viewed 2027-03-15 (day 14) is fresh", failedFc.length === 0, [env].concat(failedFc).join("; "));
      await expectStale("fact age r2, March day-14/15 boundary (BC has no clock change): checked_on 2027-03-01 viewed 2027-03-16 (day 15) is stale, 'Mar 1, 2027'", "age-dst-spring", "2027-03-16", "Mar 1, 2027", S);
      await expectFresh("fact age r2, March day-14/15 boundary (BC has no clock change): viewed 23:30 local on 2027-03-15 (day 14) is fresh", "age-dst-spring", "2027-03-15T23:30");
      await expectStale("fact age r2, March day-14/15 boundary (BC has no clock change): viewed 00:30 local on 2027-03-16 (day 15) is stale", "age-dst-spring", "2027-03-16T00:30", "Mar 1, 2027", S);
      await expectFresh("fact age r2, March day-14/15 boundary (BC has no clock change): viewed 03:30 local on 2027-03-14 (day 13) is fresh", "age-dst-spring", "2027-03-14T03:30");
    },
  ];

  // ---------- Run ----------
  function render() {
    let pass = 0;
    let fail = 0;
    let skipped = 0;
    const out = document.getElementById("result");
    out.textContent = "";
    const table = document.createElement("table");
    table.setAttribute("border", "1");
    const head = document.createElement("tr");
    ["#", "Result", "Case", "Detail"].forEach((h) => {
      const th = document.createElement("th");
      th.textContent = h;
      head.appendChild(th);
    });
    table.appendChild(head);
    cases.forEach((c, i) => {
      if (c.skipped) skipped++;
      else if (c.ok) pass++;
      else fail++;
      const tr = document.createElement("tr");
      [String(i + 1), c.skipped ? "SKIP" : c.ok ? "PASS" : "FAIL", c.name, c.detail].forEach((v) => {
        const td = document.createElement("td");
        td.textContent = v;
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });
    out.appendChild(table);
    const line = document.createElement("p");
    line.textContent = "RESULT: " + pass + " passed, " + fail + " failed, " + skipped + " skipped";
    out.appendChild(line);
  }

  (async function run() {
    for (const step of steps) {
      if (step.skipReason) {
        cases.push({ name: "step " + step.name, ok: false, skipped: true, detail: step.skipReason });
        continue;
      }
      try {
        await step();
      } catch (e) {
        record("step " + step.name + " threw", false, e && e.stack ? e.stack.split("\n")[0] : e);
      }
    }
    render();
  })();
})();
