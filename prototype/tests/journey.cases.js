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
    errors = [];
    wrapCall(w, "fetch", "fetch");
    wrapCall(w.navigator, "sendBeacon", "sendBeacon");
    wrapCall(w.XMLHttpRequest && w.XMLHttpRequest.prototype, "open", "XMLHttpRequest");
    w.addEventListener("error", (e) => errors.push(String(e.message || e)));
    w.addEventListener("unhandledrejection", (e) => errors.push("unhandled rejection: " + String(e.reason)));
    const orig = w.URL.createObjectURL.bind(w.URL);
    w.URL.createObjectURL = function (b) {
      blobs.push(b);
      return orig(b);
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

  function load(src) {
    collectResources();
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timed out loading " + src)), 10000);
      frame.onload = () => {
        clearTimeout(to);
        win = frame.contentWindow;
        instrument(win);
        resolve(win);
      };
      frame.src = src;
    });
  }
  function reload() {
    collectResources();
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timed out reloading")), 10000);
      frame.onload = () => {
        clearTimeout(to);
        win = frame.contentWindow;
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
  async function icsText() {
    const cal = blobs.filter((b) => /calendar/i.test(b.type || ""));
    if (!cal.length) return null;
    return cal[cal.length - 1].text();
  }
  async function clickCalendarAndRead() {
    const before = blobs.length;
    const a = [...doc().querySelectorAll("#app a")].find((x) => /calendar/i.test(x.textContent));
    if (!a) return { link: false, text: null };
    a.click();
    await waitFor(() => blobs.length > before || blobs.some((b) => /calendar/i.test(b.type || "")), 1000);
    return { link: true, text: await icsText() };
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
    "h1 h2 h3 p a span div section header footer ul ol li table thead tbody tr th td strong small label input select option".split(" "),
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
  const show = (s) => JSON.stringify(s).slice(0, 160);
  // A link is fine if it stays in the app (#/), is the .ics blob, or is https to a known host.
  const DATA_HOSTS = ["example.org"]; // the organiser and registration host used by the fixture data
  function hrefProblem(h) {
    if (h.startsWith("#/")) return null;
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

  // ---------- Steps ----------
  const RR = "running-room-new-year-s-run-victoria-2027"; // public race: 1K Kids Walk/Run, 9:30 AM, Sun Jan 10 2027
  const HATLEY = "hatley-castle-8k-2027"; // public race with no organiser listed
  const RFW = "2027-run-for-water-5k"; // public race with a distance that has no start time

  const steps = [
    async function listLoads() {
      for (const k of storedKeys()) if (k && k.indexOf("otr:") === 0) localStorage.removeItem(k);
      await load("../index.html");
      const n = await waitFor(() => raceLinks().length || null);
      // CI has only the public file (30 races). A local private races.js, if present, takes priority.
      const expected = win.OTR_RACES ? win.OTR_RACES.length : 30;
      record(`list shows ${expected} races` + (win.OTR_RACES ? " (local private data loaded)" : " (public data)"), n === expected, "links: " + n);
      if (!win.OTR_RACES) record("public data file has 30 races", (win.OTR_PUBLIC_RACES || []).length === 30, (win.OTR_PUBLIC_RACES || []).length);
      const countLine = [...doc().querySelectorAll("#app p, #app [aria-live]")].map((x) => x.textContent.trim()).find((t) => /^\d+ races?$/.test(t));
      record("race count line says the same number", countLine === expected + " races", countLine);
    },
    async function searchFilters() {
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
      go("#/race/" + HATLEY);
      await waitFor(() => /Hatley Castle 8K/.test(h1Text()));
      const official = "https://www.islandseries.org/product/hatley-castle-8k/";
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
      go("#/race/" + RFW);
      await waitFor(() => /Run for Water/i.test(h1Text()));
      const data = win.OTR_RACES || win.OTR_PUBLIC_RACES || [];
      const race = data.find((r) => r.id === RFW);
      const idx = race ? race.distances.findIndex((d) => !d.start_time) : -1;
      record("test data: race has a distance with no start time", idx >= 0, idx);
      if (idx < 0) return;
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
      record("fetch, sendBeacon and XMLHttpRequest were never called", netCalls.length === 0, netCalls.join(", "));
    },
    skip("pending CEO decision on saving search text", async function storageAllowlist() {
      // SR-25: after the journey, only plan keys for published races (plus approved UI-state keys) exist,
      // and each plan holds only the agreed fields. The approved UI-state list waits on the same decision.
      const APPROVED_UI_KEYS = ["otr:month"];
      const PLAN_FIELDS = ["distIdx", "trip", "firstRace", "userStart"];
      const ids = new Set((win.OTR_RACES || win.OTR_PUBLIC_RACES || []).map((r) => r.id));
      const keys = storedKeys().filter((k) => k && k.indexOf("otr:") === 0);
      const badKeys = keys.filter((k) => !APPROVED_UI_KEYS.includes(k) && !(k.indexOf("otr:race:") === 0 && ids.has(k.slice(9))));
      const badFields = [];
      for (const k of keys.filter((x) => x.indexOf("otr:race:") === 0)) {
        let v = null;
        try {
          v = JSON.parse(localStorage.getItem(k));
        } catch (e) {
          badFields.push(k + " unreadable");
          continue;
        }
        for (const f of Object.keys(v || {})) if (!PLAN_FIELDS.includes(f)) badFields.push(k + "." + f);
      }
      record("stored keys are only plans for published races and approved UI keys", badKeys.length === 0, badKeys.join(", "));
      record("each stored plan holds only distance, trip, first race and typed start", badFields.length === 0, badFields.join(", "));
    }),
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
        checkAll("hostile link value (" + label + "): every link is https to a known host, #/ or the .ics blob", [
          ["race page opened", h1Text() === r.name, h1Text()],
          ["no unsafe link", bad.length === 0, bad.join(" | ")],
          ["falls back to plain organiser's site text", appText().indexOf("organiser's site") >= 0],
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
      // A race id can't break the UID line or the download file name; refusing the race also passes.
      for (const [label, id] of [["line break", "x\r\nATTACH:evil"], ["path", "../../evil"]]) {
        const r = await raceIcs(id);
        const refused = /Race not found/i.test(appText()) || !r.link;
        const dl = r.a ? r.a.getAttribute("download") : null;
        const strict = r.text ? icsStrict(r.text) : [];
        const uid = strict.filter((l) => /^UID:/.test(l));
        const lenientAttach = r.text ? icsLenient(r.text).filter((l) => /^ATTACH/i.test(l)) : [];
        checkAll("hostile race id (" + label + "): safe file name and UID, or the race is refused", [
          ["download name is letters, digits and dashes + -leave-home.ics", refused || /^[a-z0-9-]+-leave-home\.ics$/.test(dl || ""), show(dl)],
          ["one UID line with no line break", refused || (uid.length === 1 && !/[\r\n]/.test(uid[0])), uid.map(show).join(" | ")],
          ["no ATTACH line, even for a lenient reader", refused || lenientAttach.length === 0, lenientAttach.map(show).join(" | ")],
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
      await toList();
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
      const rowFor = (name) => [...doc().querySelectorAll("#app li")].find((li) => li.textContent.indexOf(name) >= 0) || null;
      const storeRow = rowFor("Store test");
      const laterRow = rowFor("Purge later test");
      record("'Clear my data' lists each saved plan by race name", !!storeRow && !!laterRow);
      const del = storeRow ? storeRow.querySelector("button, a") : null;
      if (del) del.click();
      await sleep(100);
      record("deleting one plan removes only that plan", !has("hostile-store") && has("hostile-purge-later"));
      const all = [...doc().querySelectorAll("#app button, #app a")].find((n) => /\ball\b/i.test(n.textContent)) || null;
      if (all) all.click();
      await sleep(100);
      record("deleting all removes every saved plan", !!all && storedKeys().filter((k) => k && k.indexOf("otr:race:") === 0).length === 0);
      clearOtr("otr:");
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
