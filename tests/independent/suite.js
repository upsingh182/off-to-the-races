// Independent, requirement-based browser tests for Off to the Races (P1).
// Written from the requirement documents, not from the app code. See README.md for the rules and the mapping.
// Runs black-box against a built site served on 127.0.0.1, driving real headless Chrome over the DevTools protocol.
// Node built-ins only. Prints one line per test, then exactly one "RESULT: N passed, F failed, S skipped" line.
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const { launchChrome, sleep } = require("./cdp");
const { Page } = require("./harness");

// ---------- arguments ----------
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : dflt; };
const BASE = arg("base");
const CHROME = arg("chrome");
const ONLY = arg("only"); // optional regex on test id
const JSON_OUT = arg("json");
if (!BASE || !CHROME) { console.error("usage: suite.js --base http://127.0.0.1:PORT/ --chrome PATH [--only RE] [--json FILE]"); process.exit(2); }

// ---------- expectations taken from the requirements (see README "Constants") ----------
// PRD L5 / flows 1.5: times count back from the start. PRD L7 and flows 2.3: "+15 min, first race".
// The arrive and corral buffer values are written in no requirement doc; the only written values are the
// fixed defaults in prototype/config.js (key names read, values recorded here). the owner cut buffer editing (Dec 6).
const ARRIVE_BEFORE_START = 45;
const CORRAL_BEFORE_START = 10;
const FIRST_RACE_EXTRA = 15;
const TZ = "America/Vancouver"; // wireframes W5: "Time zone is the start's (PT)". All races are in BC.
// Pinned clock for every test unless a test sets its own. Clock instants avoid the hour around midnight because
// tz databases disagree on BC's winter offset (Chrome: UTC-7 all year; older tzdata: UTC-8). See README.
const TODAY = "2026-12-07T18:00:00Z";
const BANNED_WORDS = /\b(verified|safe|approved)\b/i; // wireframes, flows 4, success def S2/S3

// ---------- the published data (ground truth for "facts match the data") ----------
let DATA, SAVED_ON;
async function loadData() {
  const res = await fetch(new URL("data/races.public.js", BASE));
  const src = await res.text();
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  DATA = ctx.window.OTR_PUBLIC_RACES;
  SAVED_ON = ctx.window.OTR_PUBLIC_SAVED_ON;
  if (!Array.isArray(DATA) || DATA.length === 0) throw new Error("public data did not load");
}
const raceById = (id) => DATA.find((r) => r.id === id);

// ---------- time helpers (independent of the app) ----------
function parseClock(s) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AP])M\s*$/i.exec(s || "");
  if (!m) return null;
  let h = Number(m[1]) % 12; if (m[3].toUpperCase() === "P") h += 12;
  return h * 60 + Number(m[2]);
}
function fmtClock(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60), mm = m % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}
function expectedPlan(startStr, trip, first = false) {
  const start = parseClock(startStr);
  const arrive = start - ARRIVE_BEFORE_START - (first ? FIRST_RACE_EXTRA : 0);
  const leave = arrive - trip;
  return { start, arrive, leave, corral: start - CORRAL_BEFORE_START,
    leaveText: fmtClock(leave), leaveDayBefore: leave < 0, arriveText: fmtClock(arrive),
    corralText: fmtClock(start - CORRAL_BEFORE_START), startText: fmtClock(start) };
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(iso) { // "Sat, May 1, 2027"
  const d = new Date(iso + "T12:00:00Z");
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  return `${wd}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}
// Race day for a distance: its own "day" ("Sun, May 2") within the race's date range, else date_start.
function distanceDate(race, dist) {
  if (dist && dist.day) {
    const m = /([A-Z][a-z]{2}) (\d{1,2})$/.exec(dist.day);
    if (m) {
      const y = race.date_start.slice(0, 4);
      return `${y}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
    }
  }
  return race.date_start;
}
function addDays(iso, n) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// ---------- .ics helpers ----------
function parseIcs(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/).filter((l) => l.length);
  const events = [];
  let cur = null, depth = [];
  for (const line of lines) {
    const idx = line.indexOf(":");
    const left = line.slice(0, idx), value = line.slice(idx + 1);
    const [name, ...params] = left.split(";");
    if (name === "BEGIN") { depth.push(value); if (value === "VEVENT") cur = { props: {}, alarms: [] }; if (value === "VALARM" && cur) cur.alarm = {}; continue; }
    if (name === "END") { depth.pop(); if (value === "VEVENT") { events.push(cur); cur = null; } if (value === "VALARM" && cur) { cur.alarms.push(cur.alarm); cur.alarm = null; } continue; }
    if (cur && cur.alarm) { cur.alarm[name] = value; continue; }
    if (cur) cur.props[name] = { value, params };
  }
  return { lines, events };
}
// Returns { date: "YYYY-MM-DD", minutes, form: "utc"|"tzid"|"floating", tzid }, as wall time in PT.
function icsStartAsPacific(prop) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(prop.value);
  if (!m) return null;
  const tzid = (prop.params.find((p) => p.startsWith("TZID=")) || "").slice(5);
  if (m[7] === "Z") {
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const p = Object.fromEntries(f.formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute, form: "utc" };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, minutes: +m[4] * 60 + +m[5], form: tzid ? "tzid" : "floating", tzid };
}

// ---------- page-side helpers (installed on every new document) ----------
const PAGE_HELPERS = `(() => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const T = {
    norm,
    byText(sel, re) { re = new RegExp(re, "i"); return [...document.querySelectorAll(sel)].find((e) => re.test(norm(e.innerText || e.textContent))); },
    control(labelRe) {
      const re = new RegExp(labelRe, "i");
      for (const l of document.querySelectorAll("label")) {
        if (!re.test(norm(l.textContent))) continue;
        if (l.htmlFor) return document.getElementById(l.htmlFor);
        const c = l.querySelector("input,select,textarea"); if (c) return c;
      }
      return [...document.querySelectorAll("input,select,textarea")].find((e) => re.test(e.getAttribute("aria-label") || ""));
    },
    planRegion() { const h = [...document.querySelectorAll("h2")].find((x) => /plan my morning/i.test(x.textContent)); return h ? (h.closest("section") || h.parentElement) : null; },
    rows() {
      const r = T.planRegion(); if (!r) return [];
      const ol = r.querySelector("ol"); if (!ol) return [];
      return [...ol.querySelectorAll("li")].map((li) => {
        const t = norm(li.innerText);
        const m = /^(\\d{1,2}:\\d{2} [AP]M)( \\((day before|night before)\\))?/.exec(t);
        return { text: t, time: m ? m[1] : null, dayBefore: !!(m && m[2]) };
      });
    },
    headline() { const r = T.planRegion(); if (!r) return ""; const h = r.querySelector("[aria-live]"); return h ? norm(h.innerText) : ""; },
    calLink() { return [...document.querySelectorAll("a")].find((a) => /calendar/i.test(a.textContent) && a.hasAttribute("download")); },
    setSelectByText(labelRe, optRe) {
      const s = T.control(labelRe); if (!s) return false;
      const re = new RegExp(optRe, "i");
      const o = [...s.options].find((x) => re.test(norm(x.textContent))); if (!o) return false;
      s.value = o.value; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    cards() { return [...document.querySelectorAll("main a[href^='#/race/']")]; },
    storage() { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; },
  };
  Object.defineProperty(globalThis, "__T", { value: T, enumerable: false });
})();`;

// ---------- tiny runner ----------
const tests = [];
const HARNESS_NOTES = [];
function test(id, req, name, fn, meta = {}) { tests.push({ id, req, name, fn, meta }); }
class Check {
  constructor() { this.failures = []; }
  ok(cond, msg) { if (!cond) this.failures.push(msg); return !!cond; }
  eq(a, b, msg) { return this.ok(a === b, `${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
}

let chrome;
async function newPage(opts = {}) {
  const p = await new Page(chrome.browser, { clock: TODAY, ...opts }).init();
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HELPERS });
  p.fixture = null; p.blockData = false;
  p.off2 = chrome.browser.on(async (msg) => {
    if (msg.sessionId !== p.sid || msg.method !== "Fetch.requestPaused") return;
    const id = msg.params.requestId;
    try {
      if (p.blockData) await p.send("Fetch.failRequest", { requestId: id, errorReason: "Failed" });
      else if (p.fixture != null) await p.send("Fetch.fulfillRequest", { requestId: id, responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/javascript; charset=utf-8" }],
        body: Buffer.from(p.fixture, "utf8").toString("base64") });
      else await p.send("Fetch.continueRequest", { requestId: id });
    } catch (e) { /* page closed */ }
  });
  p.useFixture = async (races, savedOn = "2026-12-05") => {
    p.fixture = `window.OTR_PUBLIC_SAVED_ON = ${JSON.stringify(savedOn)};\nwindow.OTR_PUBLIC_RACES = ${JSON.stringify(races)};\n`;
    await p.send("Fetch.enable", { patterns: [{ urlPattern: "*data/races.public.js*" }] });
  };
  p.failData = async () => { p.blockData = true; await p.send("Fetch.enable", { patterns: [{ urlPattern: "*data/races.public.js*" }] }); };
  p.restoreData = async () => { p.blockData = false; p.fixture = null; await p.send("Fetch.disable"); };
  p.setClock = async (iso) => {
    // Replace the pinned clock for the next document load.
    if (p.clockId) await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: p.clockId });
    const { clockScript } = require("./harness");
    const r = await p.send("Page.addScriptToEvaluateOnNewDocument", { source: clockScript(iso) });
    p.clockId = r.identifier;
  };
  p.open = async (hash = "") => { await p.goto(new URL(hash, BASE).toString()); await p.waitFor(() => !/Loading…/.test(document.body.innerText), 5000); await sleep(100); };
  p.reload = async () => { await p.send("Page.reload", { ignoreCache: false }); await sleep(300); await p.waitFor(() => document.readyState === "complete" && !/Loading…/.test(document.body.innerText), 5000); await sleep(150); };
  p.type = (labelRe, text) => p.focusAndType((re) => __T.control(re), text, "Tab", labelRe);
  p.pick = async (labelRe, optRe) => { const r = await p.eval((a, b) => __T.setSelectByText(a, b), labelRe, optRe); await sleep(200); return r; };
  p.rows = () => p.eval(() => __T.rows());
  p.headline = () => p.eval(() => __T.headline());
  p.storage = () => p.eval(() => __T.storage());
  p.downloadIcs = async () => {
    const clicked = await p.click(() => __T.calLink());
    if (!clicked) return null;
    const dl = await p.waitDownload(2000);
    if (dl) return dl;
    // Harness note: in one fixture case Chrome ignored the synthetic mouse click on the link. Fall back to the
    // element's own click() and count it, so a missed click never hides or fakes a result.
    HARNESS_NOTES.push("download needed element.click() fallback");
    const again = await p.eval(() => { const a = __T.calLink(); if (!a) return false; a.click(); return true; });
    return again ? p.waitDownload(4000) : null;
  };
  const close = p.close.bind(p);
  p.close = async () => { if (p.missedClicks) HARNESS_NOTES.push("click target covered by another element"); if (p.off2) p.off2(); await close(); };
  return p;
}

// Plan a race: open its page, choose the distance by visible name, enter the trip, optional typed start and first race.
async function plan(p, raceId, { dist, trip, start, first } = {}) {
  await p.open(`#/race/${raceId}`);
  if (dist) await p.pick("your distance", "^" + dist.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (start != null) await p.type("start time", start);
  if (trip != null) await p.type("trip to the start", String(trip));
  if (first) await p.click(() => __T.control("first race"));
  await sleep(150);
}

// =====================================================================================
// 1. Race-morning timeline (PRD L5; flows 1.5, 2.3, 3; wireframes W5; success def P1; terms "estimate")
// =====================================================================================
const TIMELINE_CASES = [
  // [raceId, distance name, trip, why]
  ["bmo-vancouver-marathon-2027", "BMO Vancouver Marathon", 35, "regular morning start"],
  ["bmo-vancouver-marathon-2027", "BMO Vancouver Half Marathon", 35, "the gate 8 hand check: 7:00 - 45 - 35 = 5:40"],
  ["running-room-new-year-s-run-victoria-2027", "5K Walk/Run", 30, "January"],
  ["2027-finlayson-arm-trail-races", "50 Mile", 90, "early start, leave before 3 AM"],
  ["brita-night-run-vancouver-2027", "Brita Night Run 10K", 25, "evening start"],
  ["dirty-feet-heartbreak-2027", "25K Night", 60, "night start, 9 PM"],
  ["hypothermic-half-marathon-2027-kelowna", "5K", 0, "zero-minute trip"],
];
TIMELINE_CASES.forEach(([id, dist, trip, why], i) => {
  test(`TL-0${i + 1}`, "PRD L5; flows 1.5; wireframes W5; success P1", `count-back times: ${id} / ${dist}, trip ${trip} (${why})`, async (c) => {
    const race = raceById(id);
    const d = race.distances.find((x) => x.name.startsWith(dist));
    const e = expectedPlan(d.start_time, trip);
    const p = await newPage();
    try {
      await plan(p, id, { dist, trip });
      const rows = await p.rows();
      const head = await p.headline();
      c.ok(rows.length >= 4, `timeline should have leave, arrive, corral and start rows; got ${rows.length}`);
      const leave = rows.find((r) => /leave home/i.test(r.text));
      const arrive = rows.find((r) => /arrive/i.test(r.text));
      const corral = rows.find((r) => /corral/i.test(r.text));
      const start = rows.find((r) => /\bstart\b$|^\S+ \S+ start\b|start (◆|▲|■)|\bStart\b/.test(r.text) && !/leave|arrive|corral/i.test(r.text));
      c.eq(leave && leave.time, e.leaveText, "leave-home row");
      c.eq(arrive && arrive.time, e.arriveText, "arrive row");
      c.eq(corral && corral.time, e.corralText, "corral row");
      c.eq(start && start.time, e.startText, "start row");
      c.ok(new RegExp(`leave home by ${e.leaveText.replace(" ", "\\s")}`, "i").test(head), `headline should say "Leave home by ${e.leaveText}"; got "${head}"`);
      // Start is Unconfirmed in this data, so the headline is conditional (flows 1: "if the 8:00 start holds").
      c.ok(new RegExp(`if the ${d.start_time.replace(" ", "\\s")} start holds`, "i").test(head), `unconfirmed start: headline should add "if the ${d.start_time} start holds"; got "${head}"`);
      c.ok(rows.every((r) => !r.dayBefore), "no row should be marked day before for this case");
    } finally { await p.close(); }
  });
});

test("TL-08", "PRD L5 (never a silent default); flows 1.5; wireframes W5 step 1", "no trip entered: no leave-home time, no headline time, no calendar file", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    const head = await p.headline();
    const rows = await p.rows();
    c.ok(!/leave home by \d/i.test(head), `headline must not show a leave time before the trip is entered; got "${head}"`);
    c.ok(!rows.some((r) => /leave home/i.test(r.text) && r.time), "no leave-home row time before a trip is entered");
    c.ok(!(await p.eval(() => !!__T.calLink())), "no calendar download before a trip is entered");
    c.ok(await p.eval(() => !!__T.control("trip to the start")), 'the trip question "How long is your trip to the start?" is shown');
  } finally { await p.close(); }
});

test("TL-09", "PRD L5 (edits recalculate); success P1", "changing the trip recalculates leave home only", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const a = await p.rows();
    await p.type("trip to the start", "50");
    const b = await p.rows();
    const t = (rows, re) => (rows.find((r) => re.test(r.text)) || {}).time;
    c.eq(t(b, /leave home/i), fmtClock(parseClock(t(a, /leave home/i)) - 15), "leave moves 15 min earlier");
    c.eq(t(b, /arrive/i), t(a, /arrive/i), "arrive unchanged");
    c.eq(t(b, /corral/i), t(a, /corral/i), "corral unchanged");
  } finally { await p.close(); }
});

test("TL-10", "PRD L7; flows 2.3; wireframes W5 (first race +15, tagged Default buffer)", "first race adds 15 min, shown and tagged as a default buffer; unticking restores", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const e0 = expectedPlan("8:30 AM", 35, false), e1 = expectedPlan("8:30 AM", 35, true);
    await p.click(() => __T.control("first race"));
    let rows = await p.rows();
    const leave = rows.find((r) => /leave home/i.test(r.text));
    c.eq(leave && leave.time, e1.leaveText, "leave with first race");
    const extra = rows.find((r) => /\+ ?15 min/i.test(r.text) && /first race/i.test(r.text));
    c.ok(!!extra, 'a row shows "+15 min" for first race');
    c.ok(extra && /default buffer/i.test(extra.text), "the +15 min is tagged Default buffer");
    c.ok(new RegExp(`leave home by ${e1.leaveText}`, "i").test(await p.headline()), "headline updated for first race");
    await p.click(() => __T.control("first race"));
    rows = await p.rows();
    c.eq((rows.find((r) => /leave home/i.test(r.text)) || {}).time, e0.leaveText, "leave after unticking");
  } finally { await p.close(); }
});

test("TL-11", "PRD L5 (unconfirmed start: runner can enter it); flows 1.5 (Your entry); wireframes W5", "typed start time overrides the listing and is tagged Your entry", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35, start: "7:45 AM" });
    const e = expectedPlan("7:45 AM", 35);
    const rows = await p.rows();
    const start = rows[rows.length - 1];
    c.eq((rows.find((r) => /leave home/i.test(r.text)) || {}).time, e.leaveText, "leave from typed start");
    c.eq(start && start.time, "7:45 AM", "start row shows the typed time");
    c.ok(start && /your entry/i.test(start.text), "typed start row tagged Your entry");
    const head = await p.headline();
    c.ok(new RegExp(`leave home by ${e.leaveText}`, "i").test(head), `headline uses the typed start; got "${head}"`);
    c.ok(!/8:30 AM start holds/i.test(head), "headline no longer hedges on the listing's 8:30 AM");
  } finally { await p.close(); }
});

test("TL-12", "success P1 (midnight cases); wireframes W5 ('(day before)')", "start just after midnight: earlier rows marked day before", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35, start: "12:15 AM" });
    const e = expectedPlan("12:15 AM", 35);
    const rows = await p.rows();
    const leave = rows.find((r) => /leave home/i.test(r.text));
    const arrive = rows.find((r) => /arrive/i.test(r.text));
    const corral = rows.find((r) => /corral/i.test(r.text));
    c.eq(leave && leave.time, e.leaveText, "leave time (12:15 AM - 45 - 35 = 10:55 PM)");
    c.ok(leave && leave.dayBefore, "leave row marked (day before)");
    c.eq(arrive && arrive.time, e.arriveText, "arrive time (11:30 PM)");
    c.ok(arrive && arrive.dayBefore, "arrive row marked (day before)");
    c.ok(corral && !corral.dayBefore && corral.time === e.corralText, "corral 12:05 AM is on race day");
    c.ok(/day before|night before/i.test(await p.headline()), "headline says the leave time is the day/night before");
  } finally { await p.close(); }
});

test("TL-13", "success P1 (midnight cases)", "early start with a long trip wraps to the evening before", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "2027-finlayson-arm-trail-races", { dist: "50 Mile", trip: 360 });
    const e = expectedPlan("5:00 AM", 360);
    const leave = (await p.rows()).find((r) => /leave home/i.test(r.text));
    c.eq(leave && leave.time, e.leaveText, "leave 10:15 PM");
    c.ok(leave && leave.dayBefore, "marked day before");
  } finally { await p.close(); }
});

test("TL-14", "flows 1 + 3 ('Start time not found. Enter it from the organiser's site.'); PRD L5; owner decision Dec 7 (unchecked start times show Not found)", "unknown start: exact prompt, no headline, organiser link; typed start then plans", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/whistler-half-marathon-2027");
    await p.pick("your distance", "^Half Marathon");
    const region = await p.eval(() => __T.norm(__T.planRegion().innerText));
    c.ok(/Start time not found\. Enter it from the organiser's site\./.test(region), "exact unknown-start prompt from flows 3");
    await p.type("trip to the start", "30");
    c.ok(!/leave home by \d/i.test(await p.headline()), "no leave time while the start is unknown");
    c.ok(!(await p.eval(() => !!__T.calLink())), "no calendar file while the start is unknown");
    const org = raceById("whistler-half-marathon-2027").official_site;
    c.ok(await p.eval((u) => [...document.querySelectorAll("a")].some((a) => a.href === u), org), "organiser link is on the page");
    await p.type("start time", "7:00 AM");
    const e = expectedPlan("7:00 AM", 30);
    const rows = await p.rows();
    c.eq((rows.find((r) => /leave home/i.test(r.text)) || {}).time, e.leaveText, "leave from the typed start");
    c.ok(/your entry/i.test((rows[rows.length - 1] || {}).text || ""), "start row tagged Your entry");
  } finally { await p.close(); }
});

test("TL-15", "PRD L5 (never a guess); R43 (range-checked input)", "invalid typed start never produces a time", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/whistler-half-marathon-2027");
    await p.pick("your distance", "^Half Marathon");
    await p.type("trip to the start", "30");
    for (const bad of ["25:99", "noon-ish", "99"]) {
      await p.type("start time", bad);
      const txt = await p.eval(() => __T.norm(__T.planRegion().innerText));
      c.ok(!/leave home by \d/i.test(await p.headline()), `no leave time for "${bad}"`);
      c.ok(!/NaN|Invalid|undefined/.test(txt), `no NaN/Invalid/undefined text for "${bad}"`);
    }
  } finally { await p.close(); }
});

test("TL-16", "PRD L5; R43 (range-checked input)", "negative trip never puts leave-home after arrival", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: "-20" });
    const rows = await p.rows();
    const txt = await p.eval(() => __T.norm(__T.planRegion().innerText));
    c.ok(!/NaN|Invalid|undefined/.test(txt), "no NaN/Invalid text");
    const leave = rows.find((r) => /leave home/i.test(r.text)), arrive = rows.find((r) => /arrive/i.test(r.text));
    if (leave && leave.time && arrive && arrive.time) c.ok(parseClock(leave.time) <= parseClock(arrive.time), `leave ${leave.time} must not be after arrive ${arrive.time}`);
  } finally { await p.close(); }
});

test("TL-17", "wireframes W5 ('Time zone is the start's (PT)')", "a phone set to another time zone shows the same race-local times", async (c) => {
  const p = await newPage({ timezone: "Asia/Tokyo" });
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const leave = (await p.rows()).find((r) => /leave home/i.test(r.text));
    c.eq(leave && leave.time, "7:10 AM", "leave time on a Tokyo-zone device");
  } finally { await p.close(); }
});

test("TL-18", "decision Dec 6 (buffers stay fixed defaults); terms ('default buffers')", "the same fixed buffers apply to every race with a listed start", async (c) => {
  const p = await newPage();
  try {
    let checked = 0;
    for (const race of DATA) {
      const d = race.distances.find((x) => x.start_time);
      if (!d) continue;
      await plan(p, race.id, { dist: d.name || undefined, trip: 30 });
      const leave = (await p.rows()).find((r) => /leave home/i.test(r.text));
      const e = expectedPlan(d.start_time, 30);
      c.eq(leave && leave.time, e.leaveText, `${race.id} / ${d.name || "(unnamed)"} leave`);
      checked++;
    }
    c.ok(checked >= 25, `checked ${checked} races`);
  } finally { await p.close(); }
});

test("TL-19", "wireframes 'Source tags' and flows 4 (every row has a word-and-shape source tag)", "every timeline row carries a source tag with a word and a shape", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const rows = await p.rows();
    c.ok(rows.length >= 4, "rows present");
    for (const r of rows) c.ok(/[◆■▲●◐○\[]\s*(Your entry|Default buffer|From the listing|Organiser)/.test(r.text), `row "${r.text}" lacks a word-and-shape tag`);
    const leave = rows.find((r) => /leave home/i.test(r.text));
    c.ok(leave && /your entry/i.test(leave.text), "leave-home row (trip) tagged Your entry");
    const arrive = rows.find((r) => /arrive/i.test(r.text));
    c.ok(arrive && /default buffer/i.test(arrive.text), "arrive row tagged Default buffer");
    const start = rows[rows.length - 1];
    c.ok(start && /(from the listing|organiser)/i.test(start.text), "listed start tagged as from the listing/organiser");
  } finally { await p.close(); }
});

// =====================================================================================
// 2. Facts match the data, never invented (PRD L2; flows 3-4; SR-10; success E1/E2/E5, S3; owner decision Dec 7)
// =====================================================================================
const factsSection = () => { const m = document.querySelector("main"); return __T.norm(m.innerText); };

test("FA-01", "PRD L2; SR-10; success E1/E5", "every race page shows name, date, start area, organiser and registration exactly as in the data (or Not found)", async (c) => {
  const p = await newPage();
  try {
    for (const r of DATA) {
      await p.open(`#/race/${r.id}`);
      const info = await p.eval(() => ({
        h1: __T.norm((document.querySelector("h1") || {}).innerText),
        text: __T.norm(document.querySelector("main").innerText),
        hrefs: [...document.querySelectorAll("main a")].map((a) => ({ href: a.href, text: __T.norm(a.innerText) })),
      }));
      c.eq(info.h1, r.name, `${r.id}: heading`);
      const dateText = r.date_end ? `${fmtDate(r.date_start)} to ${fmtDate(r.date_end)}` : fmtDate(r.date_start);
      c.ok(info.text.includes(dateText), `${r.id}: date "${dateText}" shown`);
      const places = [r.address, r.location, r.venue].filter(Boolean);
      const area = /Start area (.+?) (◐|●|○) /.exec(info.text);
      if (places.length) c.ok(area && places.includes(area[1]), `${r.id}: start area "${area && area[1]}" is not one of the data's place fields`);
      else c.ok(/Start area\s+Not found/i.test(info.text) || !/Start area/.test(info.text), `${r.id}: no start area in the data, so Not found`);
      if (r.organizer) c.ok(info.text.includes(r.organizer), `${r.id}: organiser "${r.organizer}" shown`);
      if (r.registration_url) c.ok(info.hrefs.some((h) => h.href === r.registration_url), `${r.id}: registration link ${r.registration_url}`);
      else c.ok(/Registration\s+Not found/i.test(info.text), `${r.id}: registration shows Not found`);
      if (r.official_site) c.ok(info.hrefs.some((h) => h.href === r.official_site), `${r.id}: organiser link ${r.official_site}`);
      // Every link on the page points only at the data's own URLs or the allowed fixed hosts (no invented links).
      const allowed = new Set([r.official_site, r.registration_url].filter(Boolean));
      for (const h of info.hrefs) {
        const u = new URL(h.href);
        const ok = allowed.has(h.href) || u.origin === new URL(BASE).origin || u.protocol === "blob:" ||
          u.hostname === "therunningdirectory.ca" || u.hostname === "www.google.com" || u.hostname === "maps.apple.com";
        c.ok(ok, `${r.id}: unexpected link ${h.href}`);
      }
    }
  } finally { await p.close(); }
});

test("FA-02", "flows 1.5 / 3 ('We never guess a time'); owner decision Dec 7 (unchecked start times show Not found with organiser link); success E5", "distances table: listed start time, or Not found, for every distance", async (c) => {
  const p = await newPage();
  try {
    for (const r of DATA) {
      await p.open(`#/race/${r.id}`);
      const rows = await p.eval(() => [...document.querySelectorAll("main table tr")].slice(1).map((tr) => [...tr.cells].map((td) => __T.norm(td.innerText))));
      c.eq(rows.length, r.distances.length, `${r.id}: one table row per distance`);
      r.distances.forEach((d, i) => {
        const row = rows[i] || [];
        const startCell = row[1] || "";
        if (d.start_time) c.ok(startCell.startsWith(d.start_time), `${r.id} / ${d.name}: start "${d.start_time}", got "${startCell}"`);
        else c.ok(/^Not found/.test(startCell) || /○ Not found/.test(startCell), `${r.id} / ${d.name || "(unnamed)"}: unknown start must read "Not found", got "${startCell}"`);
        const rowText = row.join(" | ");
        if (d.price) c.ok(rowText.includes(d.price), `${r.id} / ${d.name}: price ${d.price}`);
        else c.ok(!/\$/.test(rowText), `${r.id} / ${d.name}: no price invented`);
        if (d.status) c.ok(rowText.includes(d.status), `${r.id} / ${d.name}: status ${d.status}`);
      });
      if (r.distances.some((d) => !d.start_time) && r.official_site)
        c.ok(await p.eval((u) => [...document.querySelectorAll("main a")].some((a) => a.href === u), r.official_site), `${r.id}: organiser link present for unknown start`);
    }
  } finally { await p.close(); }
});

test("FA-03", "SR-10 ('0 invented values'); success code-only bar; PRD L2 ('never a guess')", "no time, price or date appears on a race page that the data doesn't contain", async (c) => {
  const p = await newPage();
  try {
    for (const r of DATA) {
      await p.open(`#/race/${r.id}`);
      const text = await p.eval(factsSection);
      const times = new Set(r.distances.map((d) => d.start_time).filter(Boolean));
      for (const t of text.match(/\b\d{1,2}:\d{2} [AP]M\b/g) || []) c.ok(times.has(t), `${r.id}: time "${t}" is not in the data`);
      const prices = new Set(r.distances.map((d) => d.price).filter(Boolean));
      for (const pr of text.match(/CAD \$[\d.,]+/g) || []) c.ok(prices.has(pr), `${r.id}: price "${pr}" is not in the data`);
      const dates = new Set([r.date_start, r.date_end].filter(Boolean).map(fmtDate));
      for (const dt of text.match(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}, \d{4}\b/g) || []) c.ok(dates.has(dt), `${r.id}: date "${dt}" is not in the data`);
      const surf = /Surface:\s*(\w+)/.exec(text);
      if (r.surface) c.ok(surf && surf[1] === r.surface, `${r.id}: surface "${r.surface}" shown`);
      else c.ok(!surf, `${r.id}: no surface shown when the data has none (got "${surf && surf[1]}")`);
    }
  } finally { await p.close(); }
});

test("FA-04", "PRD L2 (source link, checked date); success E5; owner decision Dec 6 ('checked on' date)", "every race page names its source with a link and the checked or saved date", async (c) => {
  const p = await newPage();
  try {
    for (const r of DATA) {
      await p.open(`#/race/${r.id}`);
      const info = await p.eval(() => ({ text: __T.norm(document.querySelector("main").innerText),
        src: [...document.querySelectorAll("main a")].some((a) => /therunningdirectory\.ca/.test(a.href)) }));
      c.ok(info.src, `${r.id}: link to the listing source`);
      const date = r.source_checked || SAVED_ON;
      c.ok(info.text.includes(date), `${r.id}: date ${date} shown`);
      c.ok(/confirm on the organiser's site/i.test(info.text), `${r.id}: tells the runner to confirm on the organiser's site`);
    }
  } finally { await p.close(); }
});

test("FA-05", "wireframes status labels; success E2 (no unchecked 'confirmed'), S2/S3 (no verified/safe/approved)", "status chips: Unconfirmed or Not found only; never Confirmed for single-source data; no banned words anywhere", async (c) => {
  const p = await newPage();
  try {
    const pages = ["", "#/my-data", ...DATA.map((r) => `#/race/${r.id}`)];
    for (const h of pages) {
      await p.open(h);
      const text = await p.eval(() => document.body.innerText);
      c.ok(!BANNED_WORDS.test(text), `${h || "home"}: contains verified/safe/approved`);
      // The data holds one source per race (a listing) so nothing passes the two-source rule.
      c.ok(!/●\s*Confirmed|\bConfirmed\b(?! on)/.test(text.replace(/Unconfirmed/g, "")), `${h || "home"}: shows "Confirmed" for single-source data`);
    }
    for (const u of ["privacy.html", "terms.html", "404.html"]) {
      await p.goto(new URL(u, BASE).toString());
      c.ok(!BANNED_WORDS.test(await p.text()), `${u}: contains verified/safe/approved`);
    }
  } finally { await p.close(); }
});

test("FA-06", "PRD L2 ('Unconfirmed is neutral (never red, no warning icon)'); flows 4", "Unconfirmed and Not found chips are not red and use no warning icon", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/the-alpenglow-100-2027");
    const chips = await p.eval(() => {
      const out = [];
      const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_ELEMENT);
      while (walker.nextNode()) {
        const el = walker.currentNode;
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
        if (/Unconfirmed|Not found/.test(own) || (/^(◐|○)/.test(__T.norm(el.textContent)) && el.children.length <= 2)) {
          const cs = getComputedStyle(el);
          out.push({ text: __T.norm(el.textContent).slice(0, 40), color: cs.color, bg: cs.backgroundColor, border: cs.borderColor });
        }
      }
      return out;
    });
    c.ok(chips.length > 0, "found status chips");
    const red = (s) => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(s); if (!m) return false; if (m[4] !== undefined && +m[4] === 0) return false; return +m[1] > 150 && +m[2] < 110 && +m[3] < 110; };
    for (const ch of chips) c.ok(!red(ch.color) && !red(ch.bg) && !red(ch.border), `chip "${ch.text}" is red (${ch.color} / ${ch.bg} / ${ch.border})`);
    const text = await p.text();
    c.ok(!/[⚠❗❌⛔]/.test(text), "no warning icons");
  } finally { await p.close(); }
});

test("FA-07", "flows 3 (race not in our list)", "an id that isn't in the list shows a not-found view with no facts", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/not-a-real-race-2027");
    const text = await p.eval(() => __T.norm(document.querySelector("main").innerText));
    c.ok(/not found|isn't in our list/i.test(text), `says the race isn't found; got "${text.slice(0, 80)}"`);
    c.ok(!/\d{1,2}:\d{2} [AP]M|CAD \$/.test(text), "no facts shown");
    c.ok(await p.eval(() => [...document.querySelectorAll("main a")].some((a) => /#\/?$/.test(a.getAttribute("href")) || a.getAttribute("href") === "/")), "link back to the list");
  } finally { await p.close(); }
});

test("FA-08", "R54 (never fall back to sample data; say so); flows 3 (list won't load); privacy notice (plans deleted only after race day or removal)", "data fails to load: error message, no races, saved plans kept", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    await p.type("trip to the start", "35");
    const before = Object.keys(await p.storage());
    c.ok(before.includes("otr:race:bmo-vancouver-marathon-2027"), "plan saved before the failure");
    await p.failData();
    await p.open("");
    const text = await p.eval(() => __T.norm(document.body.innerText));
    c.ok(/couldn't load the race list/i.test(text), `load error shown; got "${text.slice(0, 120)}"`);
    c.eq(await p.eval(() => __T.cards().length), 0, "no race cards");
    c.ok(!/\b[1-9]\d* races?\b/.test(text), "no race count");
    c.ok(Object.keys(await p.storage()).includes("otr:race:bmo-vancouver-marathon-2027"), "plan not deleted when the data failed to load");
    await p.open("#/race/bmo-vancouver-marathon-2027");
    const t2 = await p.eval(() => __T.norm(document.body.innerText));
    c.ok(!/7:10 AM|8:30 AM/.test(t2), "race page shows no facts when data is missing");
  } finally { await p.close(); }
});

// FA-09 oracle (owner decision Dec 7, #47 wording): more than 14 days after the race's checked date
// (`checked_on`, else the public saved-on date) the race page shows
// "Last updated on <Mon D, YYYY>. Details on organiser's website" with "organiser's website" linked to the race's
// https organiser site (plain text if there's no safe link). Facts stay visible. Within 14 days: no line.
// The verb ("updated"/"checked") and "the organiser's website." vs "organiser's website" are pending, so both pass.
const AGE_LINE = /Last (updated|checked) on ([A-Z][a-z]{2} \d{1,2}, \d{4})\.? Details on (the )?organiser's website/;
const ageDate = (race) => race.checked_on || SAVED_ON; // per the decision; see README Q5
const fmtShort = (iso) => fmtDate(iso).replace(/^[A-Z][a-z]{2}, /, ""); // "Dec 5, 2026"
const noonPT = (iso) => `${iso}T19:00:00Z`; // noon or 11 AM in BC whichever offset the tz data uses
async function ageInfo(p) {
  return p.eval((src) => {
    const re = new RegExp(src);
    const main = document.querySelector("main");
    const text = __T.norm(main.innerText);
    const m = re.exec(text);
    let link = null;
    if (m) {
      const el = [...main.querySelectorAll("*")].find((e) => re.test(__T.norm(e.innerText)) && ![...e.children].some((ch) => re.test(__T.norm(ch.innerText))));
      const a = el && [...el.querySelectorAll("a")].find((x) => /organiser's website/i.test(x.textContent));
      link = a ? { href: a.href, rel: a.getAttribute("rel") || "", target: a.getAttribute("target") } : null;
    }
    return { text, line: m ? m[0] : null, date: m ? m[2] : null, link };
  }, AGE_LINE.source);
}

test("FA-09", "R29/R48 (every fact has a maximum age); owner decision Dec 7 #5 and #47 wording ('Last updated on <date>. Details on organiser's website')", "older than 14 days: dated 'Last updated/checked on' line linking to the organiser; facts stay; none within 14 days", async (c) => {
  const id = "hypothermic-half-marathon-2027-vancouver";
  const race = raceById(id);
  const d0 = ageDate(race);
  // (a)-(c): 15 days and 6 weeks after the checked date.
  for (const days of [15, 46]) {
    const p = await newPage({ clock: noonPT(addDays(d0, days)) });
    try {
      await p.open(`#/race/${id}`);
      const info = await ageInfo(p);
      c.ok(!!info.line, `day +${days}: a "Last updated on <Mon D, YYYY>. Details on organiser's website" line is shown`);
      if (info.line) c.eq(info.date, fmtShort(d0), `day +${days}: the date in the line is the race's checked date (checked_on, else saved-on)`);
      c.ok(info.link && info.link.href === race.official_site, `day +${days}: "organiser's website" links to ${race.official_site} (got ${info.link && info.link.href})`);
      c.ok(info.link && /\bnoopener\b/.test(info.link.rel) && /\bnoreferrer\b/.test(info.link.rel), `day +${days}: link rel has noopener noreferrer (got "${info.link && info.link.rel}")`);
      c.ok(info.text.includes(fmtDate(race.date_start)), `day +${days}: date fact still shown`);
      c.ok(info.text.includes(race.distances[0].start_time), `day +${days}: start time fact still shown`);
    } finally { await p.close(); }
  }
  // (d): within 14 days (7 days, and exactly 14 days) no line.
  for (const days of [7, 14]) {
    const p = await newPage({ clock: noonPT(addDays(d0, days)) });
    try {
      await p.open(`#/race/${id}`);
      const info = await ageInfo(p);
      c.ok(!info.line && !/Last (updated|checked) on/.test(info.text), `day +${days}: no "Last updated/checked on" line within 14 days (got "${info.line}")`);
    } finally { await p.close(); }
  }
  // Plain text when there's no safe link (synthetic fixtures: no organiser site; an http:// site).
  for (const site of [null, "http://example.org/insecure"]) {
    const p = await newPage({ clock: noonPT(addDays("2026-12-05", 46)) });
    try {
      await p.useFixture([{ ...SYNTH[0], id: "synthetic-aged-race-2027", official_site: site }], "2026-12-05");
      await p.open("#/race/synthetic-aged-race-2027");
      const info = await ageInfo(p);
      c.ok(!!info.line, `organiser site ${site}: line still shown`);
      c.ok(!info.link, `organiser site ${site}: "organiser's website" is plain text, not a link (got ${info.link && info.link.href})`);
    } finally { await p.close(); }
  }
});

test("FA-10", "owner decision Dec 6 ('Not medical advice' note); terms 'Not medical advice'", "race page states Not medical advice", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    c.ok(/not medical advice/i.test(await p.text()), "Not medical advice shown");
  } finally { await p.close(); }
});

const SYNTH = [
  { id: "synthetic-track-meet-2027", name: "Synthetic Track Meet 2027", date_start: "2027-04-10", date_end: null, source_checked: "2026-12-01",
    registration_platform: null, official_site: "https://example.org/track", registration_url: "https://example.org/track/register",
    location: "Example Track, Exampletown, BC", venue: "Example Track", address: null, organizer: "Example Club", surface: "Track",
    distances: [{ km: 5, name: "5000m", day: "Sat, Apr 10", start_time: "6:30 PM", price: null, status: null }], faq: [] },
  { id: "synthetic-mixed-run-2027", name: "Synthetic Mixed Run 2027", date_start: "2027-04-17", date_end: null, source_checked: null,
    registration_platform: null, official_site: "https://example.org/mixed", registration_url: null,
    location: "Example Park, Exampletown, BC", venue: null, address: null, organizer: null, surface: "Mixed",
    distances: [{ km: 10, name: "10K", day: "Sat, Apr 17", start_time: "9:00 AM", price: null, status: null }], faq: [] },
  { id: "synthetic-unknown-race-2027", name: "Synthetic Unknown Race 2027", date_start: "2027-04-24", date_end: null, source_checked: null,
    registration_platform: null, official_site: "https://example.org/unknown", registration_url: null,
    location: null, venue: null, address: null, organizer: null, surface: null,
    distances: [{ km: null, name: "10K", day: null, start_time: null, price: null, status: null }], faq: [] },
];

test("FA-11", "flows 3 (all facts unknown: 'Plan with your own times', entries tagged Your entry); SR-10; synthetic fixture", "a race with every fact unknown shows Not found for each, invents nothing, and plans from typed times", async (c) => {
  const p = await newPage();
  try {
    await p.useFixture(SYNTH);
    await p.open("#/race/synthetic-unknown-race-2027");
    const text = await p.eval(() => __T.norm(document.querySelector("main").innerText));
    c.ok(/Start area\s+Not found/i.test(text) || /Start area.{0,40}Not found/i.test(text), "start area Not found");
    c.ok(/Registration.{0,40}Not found/i.test(text), "registration Not found");
    c.ok(!/\d{1,2}:\d{2} [AP]M|CAD \$|Surface:/.test(text), "no time, price or surface invented");
    c.ok(/Start time not found/i.test(text), "asks for the start time");
    await p.type("trip to the start", "20");
    await p.type("start time", "9:00 AM");
    const rows = await p.rows();
    c.eq((rows.find((r) => /leave home/i.test(r.text)) || {}).time, expectedPlan("9:00 AM", 20).leaveText, "leave from own times");
    c.ok(/your entry/i.test((rows[rows.length - 1] || {}).text || ""), "start tagged Your entry");
  } finally { await p.close(); }
});

// =====================================================================================
// 3. Calendar export (flows 1.6; privacy notice "Calendar files"; wireframes W5; R44)
// =====================================================================================
test("CAL-01", "flows 1.6; privacy notice 'Calendar files' (race name, leave-home time, 15-minute reminder, organiser address)", "BMO marathon .ics: one event, leave-home date and time, title, 15-min alarm, organiser link", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const dl = await p.downloadIcs();
    c.ok(!!dl, "calendar file downloaded");
    if (!dl) return;
    c.ok(/\.ics$/.test(dl.name), `file name ends .ics (${dl.name})`);
    const ics = parseIcs(dl.body);
    c.eq(ics.events.length, 1, "exactly one VEVENT");
    const ev = ics.events[0] || { props: {}, alarms: [] };
    const st = ev.props.DTSTART && icsStartAsPacific(ev.props.DTSTART);
    // The marathon is on Sun May 2 (the distance's day), not the race's first day (Sat May 1).
    c.eq(st && st.date, "2027-05-02", "event date is the marathon's day");
    c.eq(st && fmtClock(st.minutes), "7:10 AM", "event time is the leave-home time");
    c.ok(ev.props.SUMMARY && ev.props.SUMMARY.value.includes("BMO Vancouver Marathon 2027"), "SUMMARY has the race name");
    c.ok(ev.alarms.some((a) => /^-PT15M$/.test(a.TRIGGER || "")), "a 15-minute reminder");
    c.ok(ev.props.DESCRIPTION && ev.props.DESCRIPTION.value.includes("https://bmovanmarathon.ca/"), "DESCRIPTION has the organiser's web address");
  } finally { await p.close(); }
});

test("CAL-03", "task brief + flows 1.6 (one plan per race; re-download replaces, not duplicates)", "re-downloading after changing trip, distance and start keeps the same UID", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const uids = [];
    const grab = async (label) => { const dl = await p.downloadIcs(); const ev = dl && parseIcs(dl.body).events[0]; uids.push(ev && ev.props.UID && ev.props.UID.value); c.ok(!!(ev && ev.props.UID), `${label}: UID present`); };
    await grab("first");
    await p.type("trip to the start", "50"); await grab("after trip change");
    await p.pick("your distance", "^BMO Vancouver Half Marathon"); await grab("after distance change");
    await p.type("start time", "6:45 AM"); await grab("after typed start");
    c.ok(uids.every((u) => u && u === uids[0]), `UIDs differ: ${JSON.stringify(uids)}`);
    // A second race gets a different UID.
    await plan(p, "running-room-new-year-s-run-victoria-2027", { trip: 30 });
    const dl = await p.downloadIcs(); const ev = dl && parseIcs(dl.body).events[0];
    c.ok(ev && ev.props.UID && ev.props.UID.value !== uids[0], "another race has its own UID");
  } finally { await p.close(); }
});

test("CAL-04", "success P1 (midnight); wireframes W5 '(day before)'", "after-midnight start: the .ics leave-home is on the day before", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35, start: "12:15 AM" });
    const dl = await p.downloadIcs();
    const ev = dl && parseIcs(dl.body).events[0];
    const st = ev && ev.props.DTSTART && icsStartAsPacific(ev.props.DTSTART);
    c.eq(st && st.date, "2027-05-01", "date is the day before the marathon");
    c.eq(st && fmtClock(st.minutes), expectedPlan("12:15 AM", 35).leaveText, "time 10:55 PM (12:15 AM - 45 - 35)");
  } finally { await p.close(); }
});

test("CAL-05", "flows 1.5 / wireframes (typed values are 'Your entry'); tenet 2 (honest labels)", "with a typed start, the .ics doesn't say the start came from a race listing", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35, start: "7:45 AM" });
    const dl = await p.downloadIcs();
    const ev = dl && parseIcs(dl.body).events[0];
    const desc = (ev && ev.props.DESCRIPTION && ev.props.DESCRIPTION.value) || "";
    c.ok(!!ev, "downloaded");
    c.ok(!/from a race listing/i.test(desc), `DESCRIPTION says "${desc.slice(0, 80)}" although the start was typed by the runner`);
  } finally { await p.close(); }
});

test("CAL-06", "flows 1.6; success P1", "a distance on a later day of a multi-day race uses that day (Alpenglow 65K, Sat Jul 3, 6:00 AM)", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "the-alpenglow-100-2027", { dist: "65K", trip: 20 });
    const dl = await p.downloadIcs();
    const ev = dl && parseIcs(dl.body).events[0];
    const st = ev && ev.props.DTSTART && icsStartAsPacific(ev.props.DTSTART);
    c.eq(st && st.date, "2027-07-03", "event date");
    c.eq(st && fmtClock(st.minutes), "4:55 AM", "event time");
  } finally { await p.close(); }
});

test("CAL-07", "flows 1.6 (made on the device, no server); privacy notice ('never sent to us'); R18", "making the calendar file sends no network request", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const n = p.requests.length;
    const dl = await p.downloadIcs();
    c.ok(!!dl, "downloaded");
    const extra = p.requests.slice(n).filter((r) => !/^(blob|data):/.test(r.url));
    c.eq(extra.length, 0, `requests during download: ${extra.map((r) => r.method + " " + r.url).join(", ")}`);
  } finally { await p.close(); }
});

test("CAL-08", "R44 (generated files strip CR, LF and control characters; fixed property list); synthetic fixture", "hostile race name can't add lines or properties to the .ics [SECURITY-SENSITIVE]", async (c) => {
  const p = await newPage();
  try {
    const hostile = { ...SYNTH[0], id: "synthetic-hostile-name-2027", name: "Evil, Run; 2027\r\nATTACH:https://example.invalid/x\r\nX-EVIL:1\u0007" };
    await p.useFixture([hostile]);
    await plan(p, hostile.id, { trip: 30 });
    await p.restoreData(); // Chrome doesn't start downloads while Fetch interception is on; the fixture is already loaded.
    const dl = await p.downloadIcs();
    c.ok(!!dl, "downloaded");
    if (!dl) return;
    const ics = parseIcs(dl.body);
    const allowed = /^(BEGIN|END|VERSION|PRODID|CALSCALE|METHOD|UID|DTSTAMP|DTSTART|DTEND|DURATION|SUMMARY|DESCRIPTION|URL|LOCATION|SEQUENCE|STATUS|TRIGGER|ACTION|TZID|TZOFFSETFROM|TZOFFSETTO|TZNAME|RRULE|X-WR-TIMEZONE|TRANSP)$/;
    for (const l of ics.lines) c.ok(allowed.test(l.split(/[;:]/)[0]), `unexpected .ics line "${l.slice(0, 40)}"`);
    c.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(dl.body), "no control characters");
    const sum = (ics.events[0] && ics.events[0].props.SUMMARY && ics.events[0].props.SUMMARY.value) || "";
    c.ok(!/(^|[^\\]),|(^|[^\\]);/.test(sum), `SUMMARY commas/semicolons are escaped (RFC 5545 TEXT): "${sum}"`);
  } finally { await p.close(); }
});

test("CAL-09", "flows 1.6 (calendar file); RFC 5545 basics", ".ics is well formed: CRLF line ends, VERSION 2.0, PRODID, UID, DTSTAMP", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const dl = await p.downloadIcs();
    c.ok(!!dl, "downloaded");
    if (!dl) return;
    c.ok(/^BEGIN:VCALENDAR\r\n/.test(dl.body) && !/[^\r]\n/.test(dl.body), "CRLF line endings");
    for (const k of ["VERSION:2.0", "PRODID:", "UID:", "DTSTAMP:"]) c.ok(dl.body.includes(k), `${k} present`);
    const ev = parseIcs(dl.body).events[0];
    c.eq(ev && ev.props.DTSTAMP && ev.props.DTSTAMP.value, "20261207T180000Z", "DTSTAMP is the (pinned) time of download in UTC");
  } finally { await p.close(); }
});

// =====================================================================================
// 4. Find and list (PRD L1 as built: search, month, surface; flows 3 empty state; owner decision Dec 6 surface list)
// =====================================================================================
const cardIds = (p) => p.eval(() => __T.cards().map((a) => decodeURIComponent(a.getAttribute("href").replace("#/race/", ""))));
const countText = (p) => p.eval(() => { const m = /(\d+) races?/.exec(document.querySelector("main").innerText); return m ? +m[1] : null; });

test("FL-01", "PRD L1/L2 (list of races); task", "home lists every published race once, in date order, with count", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    const ids = await cardIds(p);
    c.eq(ids.length, DATA.length, "card count");
    c.eq(new Set(ids).size, ids.length, "no duplicates");
    c.eq(await countText(p), DATA.length, "count text");
    const dates = ids.map((id) => (raceById(id) || {}).date_start);
    c.ok(dates.every((d, i) => i === 0 || dates[i - 1] <= d), "sorted by date");
    const card0 = await p.eval(() => __T.norm(__T.cards()[0].innerText));
    c.ok(card0.includes(DATA.find((r) => r.id === ids[0]).name) && card0.includes(fmtDate(raceById(ids[0]).date_start)), "card shows name and date");
  } finally { await p.close(); }
});

test("FL-02", "task (search)", "search by name, case-insensitive", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.type("search", "HYPOTHERMIC");
    await sleep(200);
    const ids = (await cardIds(p)).sort();
    const exp = DATA.filter((r) => /hypothermic/i.test(r.name)).map((r) => r.id).sort();
    c.eq(JSON.stringify(ids), JSON.stringify(exp), "matching races");
    c.eq(await countText(p), exp.length, "count updates");
  } finally { await p.close(); }
});

test("FL-03", "task (month filter)", "month filter lists only that month; options are the months that have races", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    const opts = await p.eval(() => [...__T.control("month").options].map((o) => __T.norm(o.textContent)));
    const months = [...new Set(DATA.map((r) => r.date_start.slice(0, 7)))].sort().map((m) => new Date(m + "-15T12:00:00Z").toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }));
    c.eq(JSON.stringify(opts.slice(1)), JSON.stringify(months), "month options");
    await p.pick("month", "^March 2027");
    const ids = await cardIds(p);
    c.eq(JSON.stringify(ids), JSON.stringify(DATA.filter((r) => r.date_start.startsWith("2027-03")).map((r) => r.id)), "March races");
    await p.pick("month", "^All months");
    c.eq((await cardIds(p)).length, DATA.length, "All months restores the list");
  } finally { await p.close(); }
});

test("FL-04", "owner decision Dec 6 (surface filter: Road, Trail, Track, Mixed)", "surface filter: options exactly Road/Trail/Track/Mixed; each returns the matching races", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    const opts = await p.eval(() => [...__T.control("surface").options].map((o) => __T.norm(o.textContent)));
    c.eq(JSON.stringify(opts.slice(1)), JSON.stringify(["Road", "Trail", "Track", "Mixed"]), "surface options");
    for (const s of ["Road", "Trail", "Track", "Mixed"]) {
      await p.pick("surface", "^" + s + "$");
      const ids = (await cardIds(p)).sort();
      const exp = DATA.filter((r) => r.surface === s).map((r) => r.id).sort();
      c.eq(JSON.stringify(ids), JSON.stringify(exp), `${s} races`);
    }
  } finally { await p.close(); }
});

test("FL-05", "owner decision Dec 6 (surface filter); synthetic fixture", "Track and Mixed filters find races with those surfaces (synthetic data)", async (c) => {
  const p = await newPage();
  try {
    await p.useFixture(SYNTH);
    await p.open("");
    await p.pick("surface", "^Track$");
    c.eq(JSON.stringify(await cardIds(p)), JSON.stringify(["synthetic-track-meet-2027"]), "Track");
    await p.pick("surface", "^Mixed$");
    c.eq(JSON.stringify(await cardIds(p)), JSON.stringify(["synthetic-mixed-run-2027"]), "Mixed");
  } finally { await p.close(); }
});

test("FL-06", "task (filters combine)", "month and surface combine (May 2027 + Trail)", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.pick("month", "^May 2027");
    await p.pick("surface", "^Trail$");
    const ids = (await cardIds(p)).sort();
    const exp = DATA.filter((r) => r.date_start.startsWith("2027-05") && r.surface === "Trail").map((r) => r.id).sort();
    c.eq(JSON.stringify(ids), JSON.stringify(exp), "intersection");
  } finally { await p.close(); }
});

test("FL-07", "flows 3 (no results: say so, and that 'Our list covers only some organiser sites, so a race you know may be missing')", "no matches: an empty-state message beyond a bare count, with the partial-list caveat", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.type("search", "zzqx-no-such-race");
    await sleep(200);
    c.eq((await cardIds(p)).length, 0, "no cards");
    const text = await p.eval(() => __T.norm(document.querySelector("main").innerText));
    c.ok(/no races|nothing (matches|found)|no matches/i.test(text), `explains that nothing matched; got "${text.slice(0, 200)}"`);
    c.ok(/may be missing|only some|covers only/i.test(text), "says the list is partial (a race you know may be missing)");
  } finally { await p.close(); }
});

test("FL-08", "privacy notice ('The search box and the filters aren't saved')", "search and filters are not saved across reloads and not stored", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.type("search", "bmo");
    await p.pick("month", "^May 2027");
    await p.pick("surface", "^Road$");
    const st = await p.storage();
    c.eq(Object.keys(st).length, 0, `storage after searching: ${JSON.stringify(st)}`);
    await p.reload();
    const v = await p.eval(() => ({ q: __T.control("search").value, m: __T.control("month").selectedIndex, s: __T.control("surface").selectedIndex }));
    c.ok(v.q === "" && v.m === 0 && v.s === 0, `controls reset after reload: ${JSON.stringify(v)}`);
  } finally { await p.close(); }
});

test("FL-09", "flows 1.3; task", "clicking a race card opens that race's page", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.click(() => __T.cards().find((a) => /bmo-vancouver/.test(a.getAttribute("href"))));
    await sleep(200);
    c.eq(await p.eval(() => __T.norm(document.querySelector("h1").innerText)), "BMO Vancouver Marathon 2027", "race heading");
    c.ok(await p.eval(() => /#\/race\/bmo-vancouver-marathon-2027$/.test(location.hash)), "URL is the race route");
  } finally { await p.close(); }
});

// =====================================================================================
// 5. Privacy promises (privacy notice final; SR-16, SR-25, R18, R31, R51, R55, R63; owner decisions)
// =====================================================================================
async function fullJourney(p) {
  await p.open("");
  await p.type("search", "marathon");
  await p.pick("month", "^May 2027");
  await p.pick("surface", "^Road$");
  await p.pick("surface", "^Any");
  await p.pick("month", "^All months");
  await p.open("#/race/bmo-vancouver-marathon-2027");
  await p.pick("your distance", "^BMO Vancouver Half Marathon");
  await p.type("trip to the start", "35");
  await p.click(() => __T.control("first race"));
  await p.type("start time", "6:45 AM");
  await p.downloadIcs();
  await p.open("#/race/the-alpenglow-100-2027");
  await p.type("trip to the start", "20");
  await p.open("#/my-data");
  await p.open("privacy.html");
  await p.open("terms.html");
  await p.open("#/race/not-a-real-race-2027");
}

test("PR-01", "privacy notice ('no cookies set by us'); SR-26", "no cookies after a full journey", async (c) => {
  const p = await newPage();
  try {
    await fullJourney(p);
    await p.open("");
    c.eq(await p.eval(() => document.cookie), "", "document.cookie");
    c.eq((await p.cookies()).length, 0, "browser cookie jar");
  } finally { await p.close(); }
});

test("PR-02", "privacy notice ('That's the only thing we save': otr:race:<id> with distance, trip, first race, typed start); SR-25; R31; R51", "only otr:race:<id> keys, holding only the four plan fields; no search, filters or location", async (c) => {
  const p = await newPage();
  try {
    await fullJourney(p);
    const st = await p.storage();
    const keys = Object.keys(st);
    c.ok(keys.length > 0, "a plan was saved");
    for (const k of keys) c.ok(/^otr:race:[a-z0-9-]+$/.test(k) && raceById(k.slice(9)), `unexpected storage key "${k}"`);
    for (const [k, v] of Object.entries(st)) {
      let obj = null; try { obj = JSON.parse(v); } catch (e) { /* not JSON */ }
      c.ok(obj && typeof obj === "object", `${k} holds a JSON object`);
      if (obj) c.ok(Object.keys(obj).length <= 4, `${k} holds ${Object.keys(obj).length} fields (notice lists 4): ${Object.keys(obj).join(", ")}`);
      c.ok(!/marathon|May 2027|Road|lat|lon|postal|fsa/i.test(v.replace(/"(dist|distance)[^,}]*/gi, "")), `${k} holds search, filter or location text: ${v}`);
    }
    c.eq(await p.eval(() => sessionStorage.length), 0, "sessionStorage empty");
    const idb = await p.eval(async () => (indexedDB.databases ? (await indexedDB.databases()).length : 0));
    c.eq(idb, 0, "no IndexedDB databases");
  } finally { await p.close(); }
});

test("PR-03", "privacy notice ('A plan is only saved when you change something on a race page')", "viewing pages saves nothing", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    for (const r of DATA.slice(0, 6)) await p.open(`#/race/${r.id}`);
    await p.open("#/my-data");
    c.eq(Object.keys(await p.storage()).length, 0, "storage after browsing");
  } finally { await p.close(); }
});

test("PR-04", "SR-25 ('Clear my data' lists every saved plan by race and deletes one or all); R55; wireframes W6", "Clear my data lists plans by race, deletes one, then all", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    await plan(p, "the-alpenglow-100-2027", { trip: 20 });
    await p.open("");
    await p.click(() => [...document.querySelectorAll("a")].find((a) => /clear my data/i.test(a.textContent)));
    await sleep(200);
    const text = await p.eval(() => __T.norm(document.querySelector("main").innerText));
    c.ok(text.includes("BMO Vancouver Marathon 2027") && text.includes("The Alpenglow 100 2027"), "both plans listed by race name");
    await p.click(() => document.querySelector("button[aria-label*='BMO Vancouver Marathon 2027']") ||
      [...document.querySelectorAll("li")].find((li) => /BMO Vancouver Marathon 2027/.test(li.textContent)).querySelector("button"));
    let keys = Object.keys(await p.storage());
    c.ok(!keys.includes("otr:race:bmo-vancouver-marathon-2027"), "BMO plan deleted");
    c.ok(keys.includes("otr:race:the-alpenglow-100-2027"), "Alpenglow plan kept");
    await p.click(() => __T.byText("button", "delete all|clear all|remove all"));
    keys = Object.keys(await p.storage()).filter((k) => k.startsWith("otr:"));
    c.eq(keys.length, 0, "all otr: keys removed");
  } finally { await p.close(); }
});

test("PR-05", "privacy notice ('deleted the next time you open the site after that race's last day'); SR-25 (clock = race date + 1, reload, plan gone)", "day-after purge for single-day and multi-day races", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "running-room-new-year-s-run-victoria-2027", { trip: 30 }); // Jan 10
    await plan(p, "the-alpenglow-100-2027", { trip: 20 }); // Jul 2 to Jul 4
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 }); // May 1 to May 2
    const has = async (id) => Object.keys(await p.storage()).includes("otr:race:" + id);
    const at = async (iso) => { await p.setClock(iso); await p.open(""); await sleep(150); };
    await at("2027-01-10T20:00:00-08:00");
    c.ok(await has("running-room-new-year-s-run-victoria-2027"), "kept on race day (Jan 10, evening)");
    await at("2027-01-11T09:00:00-08:00");
    c.ok(!(await has("running-room-new-year-s-run-victoria-2027")), "gone the day after (Jan 11, morning)");
    c.ok(await has("bmo-vancouver-marathon-2027") && await has("the-alpenglow-100-2027"), "other plans untouched");
    await at("2027-05-02T22:00:00-07:00");
    c.ok(await has("bmo-vancouver-marathon-2027"), "multi-day: kept on the last day (May 2)");
    await at("2027-05-03T08:00:00-07:00");
    c.ok(!(await has("bmo-vancouver-marathon-2027")), "multi-day: gone the day after the last day (May 3)");
    await at("2027-07-04T12:00:00-07:00");
    c.ok(await has("the-alpenglow-100-2027"), "Alpenglow kept on Jul 4 (last day)");
    await at("2027-07-05T07:00:00-07:00");
    c.ok(!(await has("the-alpenglow-100-2027")), "Alpenglow gone Jul 5");
  } finally { await p.close(); }
});

test("PR-06", "privacy notice ('Also deleted ... if the race has been taken off our list')", "a plan for a race not in the list is deleted on the next open", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.eval(() => { localStorage.setItem("otr:race:synthetic-removed-race-2027", JSON.stringify({ trip: 30 })); });
    await p.reload();
    c.ok(!Object.keys(await p.storage()).includes("otr:race:synthetic-removed-race-2027"), "orphan plan deleted");
  } finally { await p.close(); }
});

test("PR-07", "privacy notice ('Older versions ... saved your last search and month filter; those are deleted the next time you open the site'); owner decision Dec 6 (stop saving otr:q)", "the old saved-search key is deleted on open", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.eval(() => { localStorage.setItem("otr:q", "synthetic search"); });
    await p.reload();
    c.ok(!Object.keys(await p.storage()).includes("otr:q"), "otr:q removed");
  } finally { await p.close(); }
});

test("PR-08", "R18/SR-16 (no third-party requests); owner decision (usage counting OFF at launch: no /api/ requests); privacy notice ('loads nothing from other companies')", "full journey: every request is same-origin, no /api/, no POST", async (c) => {
  const p = await newPage();
  try {
    await fullJourney(p);
    await p.open("#/my-data");
    await p.click(() => __T.byText("button", "delete all|clear all|remove all"));
    await sleep(300);
    const origin = new URL(BASE).origin;
    const bad = p.requests.filter((r) => !/^(blob|data):/.test(r.url) && new URL(r.url).origin !== origin);
    c.eq(bad.length, 0, `third-party requests: ${bad.map((r) => r.url).join(", ")}`);
    const api = p.requests.filter((r) => /\/api\//.test(r.url));
    c.eq(api.length, 0, `/api/ requests while usage is off: ${api.map((r) => r.method + " " + r.url).join(", ")}`);
    const posts = p.requests.filter((r) => r.method !== "GET");
    c.eq(posts.length, 0, `non-GET requests: ${posts.map((r) => r.method + " " + r.url).join(", ")}`);
    const leaky = p.requests.filter((r) => /trip|35|6%3A45|marathon/i.test(new URL(r.url).search));
    c.eq(leaky.length, 0, "no plan or search values in any request URL");
  } finally { await p.close(); }
});

test("PR-09", "R63 (every view links to the privacy page); task (Privacy and Terms links on every view)", "Privacy and Terms links on every view", async (c) => {
  const p = await newPage();
  try {
    const views = ["", "#/race/bmo-vancouver-marathon-2027", "#/my-data", "#/race/not-a-real-race-2027", "privacy.html", "terms.html", "404.html"];
    for (const v of views) {
      await p.open(v);
      const links = await p.eval(() => [...document.querySelectorAll("a")].map((a) => ({ t: __T.norm(a.textContent), h: a.href })));
      c.ok(links.some((l) => /^privacy$/i.test(l.t) && /privacy\.html$/.test(l.h)), `${v || "home"}: Privacy link`);
      c.ok(links.some((l) => /^terms/i.test(l.t) && /terms\.html$/.test(l.h)), `${v || "home"}: Terms link`);
    }
  } finally { await p.close(); }
});

test("PR-10", "privacy notice ('Links ... open in a new tab. We tell your browser not to send those sites the page you came from'); SR-15 as amended (no-referrer)", "external links open in a new tab with noopener noreferrer; pages set no-referrer", async (c) => {
  const p = await newPage();
  try {
    for (const v of ["", "#/race/bmo-vancouver-marathon-2027", "#/race/the-alpenglow-100-2027", "privacy.html", "terms.html", "404.html"]) {
      await p.open(v);
      if (v.includes("race/")) await p.type("trip to the start", "30");
      const info = await p.eval((origin) => ({
        meta: (document.querySelector("meta[name=referrer]") || {}).content,
        ext: [...document.querySelectorAll("a[href]")].filter((a) => /^https?:/.test(a.href) && new URL(a.href).origin !== origin)
          .map((a) => ({ h: a.href, rel: (a.getAttribute("rel") || ""), target: a.getAttribute("target") })),
      }), new URL(BASE).origin);
      c.eq(info.meta, "no-referrer", `${v || "home"}: meta referrer`);
      for (const e of info.ext) {
        c.ok(/\bnoreferrer\b/.test(e.rel) && /\bnoopener\b/.test(e.rel), `${v || "home"}: ${e.h} rel="${e.rel}"`);
        c.eq(e.target, "_blank", `${v || "home"}: ${e.h} target`);
      }
    }
  } finally { await p.close(); }
});

test("PR-11", "owner decision (usage counting OFF at launch); terms release note ('If the release ships with usage.enabled: false ... change the first Corrections bullet ... remove the Usage counts and Reporting blocks'); R1; R67 (proposed)", "with counting off and no report control, no page describes counting or tells users to use 'Report a wrong fact'", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    const hasReport = await p.eval(() => !!__T.byText("button,a", "report a wrong fact"));
    const raceText = await p.text();
    await p.open("privacy.html"); const priv = await p.text();
    await p.open("terms.html"); const terms = await p.text();
    if (!hasReport) {
      c.ok(!/Use "Report a wrong fact" on the race page/i.test(terms), 'Terms tell users to use "Report a wrong fact" on the race page, but the race page has no such control');
      c.ok(!/If you report a wrong fact/i.test(raceText), 'Race page privacy line describes reporting a wrong fact, which the page does not offer');
      c.ok(!/Reporting a wrong fact/i.test(priv), "Privacy page has a 'Reporting a wrong fact' section for a control that isn't shown");
    }
    // Counting is off at launch, so pages shouldn't say "we count".
    c.ok(!/We count a few actions/i.test(raceText), 'Race page says "We count a few actions" while counting is off');
    c.ok(!/we count these actions|We count a few actions/i.test(priv), "Privacy page describes usage counting while counting is off");
  } finally { await p.close(); }
});

test("PR-12", "R43 (every value read from storage is type- and range-checked, safe default) [SECURITY-SENSITIVE]", "hostile or malformed saved plans don't break the page or inject markup", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    await p.eval(() => {
      localStorage.setItem("otr:race:bmo-vancouver-marathon-2027", JSON.stringify({ trip: "<img src=x onerror=window.__pwn=1>", firstRace: "yes", userStart: { 0: "<b id=pwn>9:00 AM</b>" }, dist: 999, distance: -4 }));
      localStorage.setItem("otr:race:the-alpenglow-100-2027", "{not json");
      localStorage.setItem("otr:race:running-room-new-year-s-run-victoria-2027", JSON.stringify({ trip: 1e12 }));
    });
    for (const id of ["bmo-vancouver-marathon-2027", "the-alpenglow-100-2027", "running-room-new-year-s-run-victoria-2027"]) {
      p.consoleErrors.length = 0;
      await p.open(`#/race/${id}`);
      const r = await p.eval(() => ({ pwn: !!window.__pwn || !!document.getElementById("pwn") || !!document.querySelector("main img"),
        text: __T.norm(document.querySelector("main").innerText), h1: !!document.querySelector("h1") }));
      c.ok(!r.pwn, `${id}: stored markup was rendered as HTML`);
      c.ok(r.h1, `${id}: page still renders`);
      c.ok(!/NaN|Invalid Date|undefined|\[object Object\]/.test(r.text), `${id}: NaN/Invalid/undefined shown`);
      c.eq(p.consoleErrors.length, 0, `${id}: uncaught exceptions ${p.consoleErrors.join("; ")}`);
    }
  } finally { await p.close(); }
});

test("PR-13", "privacy notice ('your maps app opens with only the race's start area filled in'); R51", "maps links carry only the race's start area, never trip or plan values", async (c) => {
  const p = await newPage();
  try {
    for (const r of DATA) {
      await p.open(`#/race/${r.id}`);
      await p.type("trip to the start", "37");
      const maps = await p.eval(() => [...document.querySelectorAll("a")].filter((a) => /google\.com\/maps|maps\.apple\.com/.test(a.href)).map((a) => a.href));
      const places = [r.location, r.address, r.venue].filter(Boolean);
      if (!places.length) { c.eq(maps.length, 0, `${r.id}: maps links with no start area in the data`); continue; }
      for (const m of maps) {
        const u = new URL(m);
        const dest = u.searchParams.get("destination") || u.searchParams.get("daddr");
        c.ok(places.includes(dest), `${r.id}: maps destination "${dest}" is not the race's start area`);
        const extra = [...u.searchParams.keys()].filter((k) => !["api", "destination", "daddr"].includes(k));
        c.eq(extra.length, 0, `${r.id}: extra maps parameters ${extra.join(",")}`);
        c.ok(!/37/.test(u.search.replace(dest ? encodeURIComponent(dest) : "", "").replace(dest || "", "")), `${r.id}: trip value in maps link`);
      }
    }
  } finally { await p.close(); }
});

// =====================================================================================
// 6. Accessibility basics (success P5; wireframes; flows; gate 10 usability/a11y retest scope)
// =====================================================================================
test("A11Y-01", "success P5 (WCAG 2.2 AA: 1.3.1, 2.4.6); task (headings per view)", "each view has exactly one h1 and the page title names the view", async (c) => {
  const p = await newPage();
  try {
    const views = [["", /Off to the Races/], ["#/race/bmo-vancouver-marathon-2027", /BMO Vancouver Marathon 2027/], ["#/my-data", /Clear my data/],
      ["#/race/not-a-real-race-2027", /not found/i], ["privacy.html", /Privacy/], ["terms.html", /Terms/], ["404.html", /Not found/]];
    for (const [v, titleRe] of views) {
      await p.open(v);
      const r = await p.eval(() => ({ n: document.querySelectorAll("h1").length, title: document.title, lang: document.documentElement.lang }));
      c.eq(r.n, 1, `${v || "home"}: h1 count`);
      c.ok(titleRe.test(r.title), `${v || "home"}: title "${r.title}"`);
      c.eq(r.lang, "en", `${v || "home"}: html lang`);
    }
  } finally { await p.close(); }
});

test("A11Y-02", "success P5 (WCAG 2.4.3 focus order); task (focus on route change)", "focus moves to the new view's heading on every in-app route change", async (c) => {
  const p = await newPage();
  try {
    await p.open("");
    const focusedH1 = () => p.eval(() => { const a = document.activeElement; return !!a && (a.tagName === "H1" || (a.tagName === "MAIN") || !!a.querySelector && a === document.querySelector("h1")); });
    await p.click(() => __T.cards().find((a) => /bmo-vancouver/.test(a.getAttribute("href"))));
    await sleep(200);
    c.ok(await focusedH1(), "home -> race: focus on the heading");
    await p.click(() => __T.byText("a", "clear my data"));
    await sleep(200);
    c.ok(await focusedH1(), "race -> Clear my data: focus on the heading");
    await p.click(() => __T.byText("a", "back|all races"));
    await sleep(200);
    c.ok(await focusedH1(), "Clear my data -> list: focus on the heading");
    await p.click(() => __T.cards()[0]);
    await sleep(200);
    await p.click(() => __T.byText("a", "all races"));
    await sleep(200);
    c.ok(await focusedH1(), "race -> back to list: focus on the heading");
  } finally { await p.close(); }
});

test("A11Y-03", "success P5 (WCAG 1.3.1, 4.1.2: labelled controls)", "every input, select and button has an accessible name", async (c) => {
  const p = await newPage();
  try {
    const views = ["", "#/race/bmo-vancouver-marathon-2027", "#/race/whistler-half-marathon-2027"];
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 30 }); // also creates a plan so Clear my data shows buttons
    views.push("#/my-data");
    for (const v of views) {
      await p.open(v);
      const unnamed = await p.eval(() => [...document.querySelectorAll("input,select,textarea,button")].filter((el) => {
        if (el.type === "hidden") return false;
        if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) return false;
        if (el.id && document.querySelector(`label[for="${el.id}"]`)) return false;
        if (el.closest("label")) return false;
        if (el.tagName === "BUTTON" && __T.norm(el.textContent)) return false;
        return true;
      }).map((el) => el.outerHTML.slice(0, 80)));
      c.eq(unnamed.length, 0, `${v || "home"}: unnamed controls ${unnamed.join(" | ")}`);
    }
  } finally { await p.close(); }
});

test("A11Y-04", "success P5 (toggle announces state); PRD L7 (off by default, announces state)", "first-race control is a real checkbox/switch, off by default, and tips carry the guidance label", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    const r = await p.eval(() => { const el = __T.control("first race"); return el && { type: el.type, role: el.getAttribute("role"), checked: el.checked, aria: el.getAttribute("aria-checked") }; });
    c.ok(r && (r.type === "checkbox" || r.role === "switch"), "native checkbox or role=switch");
    c.ok(r && !r.checked && r.aria !== "true", "off by default");
    const before = await p.text();
    c.ok(!/General guidance: check your race's rules/i.test(before), "no tips while off");
    await p.click(() => __T.control("first race"));
    const after = await p.text();
    c.ok(/General guidance: check your race's rules/i.test(after), 'tips show "General guidance: check your race\'s rules"');
    c.ok(!/hydrat|nutrition|calorie|caffeine|electrolyte|medicat|ibuprofen|\bgels?\b|injur/i.test(after.replace(/Not medical advice/i, "")), "tips give no health or nutrition advice");
  } finally { await p.close(); }
});

test("A11Y-05", "success P5 (WCAG 4.1.3 status messages)", "the leave-home headline is announced (live region) when it changes", async (c) => {
  const p = await newPage();
  try {
    await plan(p, "bmo-vancouver-marathon-2027", { trip: 35 });
    const live = await p.eval(() => { const r = __T.planRegion(); const el = [...r.querySelectorAll("[aria-live],[role=status]")].find((e) => /leave home by/i.test(e.innerText)); return !!el; });
    c.ok(live, "headline sits in an aria-live or role=status region");
  } finally { await p.close(); }
});

test("A11Y-06", "success P5 (WCAG 2.4.3 focus order, 3.2.2 on input)", "committing a plan field doesn't drop keyboard focus to the page body", async (c) => {
  const p = await newPage();
  try {
    await p.open("#/race/bmo-vancouver-marathon-2027");
    await p.type("trip to the start", "35");
    const a1 = await p.eval(() => document.activeElement && document.activeElement.tagName);
    c.ok(a1 && a1 !== "BODY", `after entering trip and Tab, focus is on ${a1}`);
    await p.type("start time", "7:45 AM");
    const a2 = await p.eval(() => document.activeElement && document.activeElement.tagName);
    c.ok(a2 && a2 !== "BODY", `after entering start and Tab, focus is on ${a2}`);
  } finally { await p.close(); }
});

// ---------- main ----------
(async () => {
  await loadData();
  chrome = await launchChrome(CHROME);
  let pass = 0, fail = 0, skip = 0;
  const rows = [];
  const re = ONLY ? new RegExp(ONLY) : null;
  for (const t of tests) {
    if (re && !re.test(t.id)) continue;
    const c = new Check();
    const t0 = Date.now();
    try { await t.fn(c); } catch (e) { c.failures.push("error: " + (e && e.message)); }
    const ms = Date.now() - t0;
    const sec = t.name.includes("[SECURITY-SENSITIVE]") ? " [security]" : "";
    if (c.failures.length === 0) { pass++; console.log(`PASS ${t.id}${sec} ${t.name} (${ms} ms)`); }
    else {
      fail++;
      console.log(`FAIL ${t.id}${sec} ${t.name} (${ms} ms)`);
      for (const f of c.failures.slice(0, 8)) console.log(`     - ${f}`);
      if (c.failures.length > 8) console.log(`     - ... ${c.failures.length - 8} more`);
    }
    rows.push({ id: t.id, req: t.req, name: t.name, ok: c.failures.length === 0, failures: c.failures });
  }
  await chrome.close();
  if (HARNESS_NOTES.length) console.log(`NOTE: ${HARNESS_NOTES.length} harness fallback(s): ${[...new Set(HARNESS_NOTES)].join("; ")}`);
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(rows, null, 2));
  console.log(`RESULT: ${pass} passed, ${fail} failed, ${skip} skipped`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error("suite error:", e); try { await chrome.close(); } catch (x) { /* ignore */ } console.log("RESULT: 0 passed, 1 failed, 0 skipped"); process.exit(1); });
