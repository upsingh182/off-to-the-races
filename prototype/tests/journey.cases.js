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

  function instrument(w) {
    blobs = [];
    errors = [];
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
        const leaveRow = timelineRow(/Leave home/);
        // Either no leave time, or the 30-minute default (8:15 AM) tagged "Default buffer". Never 8:45 AM (0 min trip).
        const ok = got === null || (got === "8:15 AM" && !!leaveRow && /Default buffer/.test(leaveRow.textContent));
        record(`cleared trip ${when}: no leave time from a 0-minute trip`, ok, got + (leaveRow ? " | " + leaveRow.textContent : ""));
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
  ];

  // ---------- Run ----------
  function render() {
    let pass = 0;
    let fail = 0;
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
      c.ok ? pass++ : fail++;
      const tr = document.createElement("tr");
      [String(i + 1), c.ok ? "PASS" : "FAIL", c.name, c.detail].forEach((v) => {
        const td = document.createElement("td");
        td.textContent = v;
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });
    out.appendChild(table);
    const line = document.createElement("p");
    line.textContent = "RESULT: " + pass + " passed, " + fail + " failed";
    out.appendChild(line);
  }

  (async function run() {
    for (const step of steps) {
      try {
        await step();
      } catch (e) {
        record("step " + step.name + " threw", false, e && e.stack ? e.stack.split("\n")[0] : e);
      }
    }
    render();
  })();
})();
