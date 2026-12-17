// Off to the Races: one responsive page (phone, tablet and desktop share the same words; canvas f91b64df).
// Routes: #/ home, #/race/<id> race page. Later PRs add the planner and shared plans.
(function () {
  "use strict";
  const { h, s, clear } = window.OTR.dom;
  const core = window.OTR.core;
  const RACES = Array.isArray(window.OTR_RACES) ? window.OTR_RACES : [];
  const FLAGS = { planner: !!(window.OTR.views && window.OTR.views.plan) };
  const THEME_KEY = "otr:theme";
  const state = { dotPaused: false, carPaused: false, searchOpen: false, q: "" };

  // ---------- icons (decorative, hidden from screen readers) ----------
  const icon = {
    sun: () => s("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      s("circle", { cx: 12, cy: 12, r: 4 }), s("path", { d: "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" })),
    moon: () => s("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      s("path", { d: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" })),
    auto: () => s("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      s("circle", { cx: 12, cy: 12, r: 8 }), s("path", { d: "M12 4a8 8 0 0 1 0 16z", fill: "currentColor" })),
    chev: () => s("svg", { class: "chev", width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      s("path", { d: "M6 9l6 6 6-6" })),
    play: () => s("svg", { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": "true", fill: "currentColor" }, s("path", { d: "M3 1.5v9l7.5-4.5z" })),
    pause: () => s("svg", { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": "true", fill: "currentColor" },
      s("rect", { x: 2, y: 1, width: 3, height: 10, rx: 1 }), s("rect", { x: 7, y: 1, width: 3, height: 10, rx: 1 })),
  };

  // ---------- theme (saved only on this device: privacy page) ----------
  function readTheme() {
    try { const v = window.localStorage.getItem(THEME_KEY); return v === "light" || v === "dark" ? v : "auto"; } catch (e) { return "auto"; }
  }
  function setTheme(v) {
    document.body.setAttribute("data-theme", v);
    try { if (v === "auto") window.localStorage.removeItem(THEME_KEY); else window.localStorage.setItem(THEME_KEY, v); } catch (e) { /* storage off: theme still applies */ }
    document.querySelectorAll(".tp label").forEach((l) => l.classList.toggle("on", l.getAttribute("data-v") === v));
  }
  function themePicker() {
    const cur = readTheme();
    const opt = (v, label, ic) => h("label", { class: cur === v ? "on" : "", "data-v": v },
      h("input", { class: "vh", type: "radio", name: "theme", value: v, checked: cur === v, on: { change: () => setTheme(v) } }),
      h("span", { class: "vh" }, label), ic());
    return h("div", { class: "tp", role: "radiogroup", "aria-label": "Colour theme" },
      opt("light", "Light theme", icon.sun), opt("dark", "Dark theme", icon.moon), opt("auto", "Match my device", icon.auto));
  }

  // ---------- page shell ----------
  // The phone and desktop boards differ in structure (header, drawing, carousel), so the page is built for the width it is
  // opened at and rebuilt when the window crosses 1024 px.
  const mqDesk = typeof window.matchMedia === "function" ? window.matchMedia("(min-width:1024px)") : { matches: false };
  const desk = () => !!mqDesk.matches;
  const ROUTE_D = "M-30 -40 C -30 86, 330 114, 330 240 C 330 366, 60 394, 60 520 C 60 646, 350 674, 350 800 C 350 926, 40 954, 40 1080 C 40 1206, 300 1234, 300 1360";
  const D_RACE_P = ROUTE_D;
  const D_HOME_P = "M430 40 C 300 110, 380 250, 250 330 S 40 430, 110 580 S 360 700, 250 900";
  const D_RACE_D = "M1320 120 C 1000 260, 1180 520, 860 640 S 300 760, 520 1000 S 200 1180, -40 1240";
  const D_HOME_D = "M-40 640 C 180 560, 360 780, 620 720 S 980 560, 1320 740";
  const TOPO = ["M-40 150 C 80 120, 160 190, 280 150 S 420 120, 470 160", "M-40 190 C 90 160, 170 230, 290 190 S 430 160, 470 200",
    "M-40 640 C 70 610, 180 680, 300 640 S 420 610, 470 650", "M-40 680 C 80 650, 190 720, 310 680 S 430 650, 470 690"];
  // Plan screens (boards Plan, PlanResult, PlanActive, PlanTransit, DPlan): each has its own drawing.
  const PLAN_BG = {
    "plan-f": { d: "M420 -33 C 420 92, 40 120, 40 245 C 40 369, 360 398, 360 522 C 360 647, 30 675, 30 800 C 30 925, 370 953, 370 1078 C 370 1202, 60 1231, 60 1355 C 60 1480, 340 1508, 340 1633", w: 390, h: 2150, vb: "0 0 390 1600" },
    "plan-r": { d: "M200 -40 C 200 102, 370 134, 370 277 C 370 419, 20 451, 20 593 C 20 736, 360 768, 360 910 C 360 1052, 40 1084, 40 1227 C 40 1369, 380 1401, 380 1543 C 380 1686, 120 1718, 120 1860", w: 390, h: 2420, vb: "0 0 390 1820" },
    "plan-a": { d: "M420 -40 C 420 97, 90 127, 90 264 C 90 401, 360 431, 360 568 C 360 705, 10 735, 10 872 C 10 1009, 310 1039, 310 1176 C 310 1313, 60 1343, 60 1480", w: 390, h: 2050, vb: "0 0 390 1440" },
    "plan-t": { d: "M-30 -40 C -30 97, 300 127, 300 264 C 300 401, 30 431, 30 568 C 30 705, 380 735, 380 872 C 380 1009, 80 1039, 80 1176 C 80 1313, 330 1343, 330 1480", w: 390, h: 2150, vb: "0 0 390 1440" },
    "plan-d": { d: "M-40 220 C 300 120, 520 380, 760 300 S 1180 160, 1320 340", w: "100%", h: 1640, vb: "0 0 1280 1640", par: "xMidYMin slice" },
  };
  function background(isHome, planKind) {
    const d = desk(), kind = planKind || ((isHome ? "home" : "race") + (d ? "-d" : "-p"));
    const pb = PLAN_BG[kind];
    const dpath = pb ? pb.d : { "race-p": D_RACE_P, "home-p": D_HOME_P, "race-d": D_RACE_D, "home-d": D_HOME_D }[kind];
    const trail = s("path", { d: dpath, fill: "none", stroke: "#B93E0B", "stroke-opacity": ".14", "stroke-width": 2, "stroke-linecap": "round", "stroke-dasharray": "1 9" });
    const routeAttrs = { class: "route", d: dpath, fill: "none", stroke: "#B93E0B", "stroke-opacity": ".22", "stroke-width": 3, "stroke-linecap": "round" };
    if (/-d$/.test(kind)) routeAttrs.pathLength = 1000;
    const route = s("path", routeAttrs);
    const dot = s("circle", /-d$/.test(kind) ? { class: "dot", r: 7 } : { class: "dot", r: 6, fill: "#B93E0B", "fill-opacity": ".8" });
    const attrs = { class: "bgr " + kind, "aria-hidden": "true", "data-k": kind };
    if (pb) Object.assign(attrs, { width: pb.w, height: pb.h, viewBox: pb.vb, preserveAspectRatio: pb.par || "none" });
    if (kind === "race-p") Object.assign(attrs, { width: 390, height: 1420, viewBox: "0 0 390 1320", preserveAspectRatio: "none" });
    if (kind === "home-p") Object.assign(attrs, { width: 390, height: 844, viewBox: "0 0 390 844" });
    if (kind === "race-d") Object.assign(attrs, { width: "100%", height: 1180, viewBox: "0 0 1280 1180", preserveAspectRatio: "xMidYMin slice" });
    if (kind === "home-d") Object.assign(attrs, { width: "100%", height: "100%", viewBox: "0 0 1280 900", preserveAspectRatio: "xMidYMax slice" });
    const topo = kind === "home-p" ? s("g", { class: "topo", fill: "none", stroke: "#B93E0B", "stroke-opacity": ".07", "stroke-width": 1.2 }, TOPO.map((p) => s("path", { d: p }))) : null;
    return s("svg", attrs, topo, trail, route, dot);
  }
  function header(isHome) {
    const nav = (a) => h("nav", { "aria-label": "Main" }, a);
    if (desk()) {
      return h("header", { class: "wrap" }, h("div", { class: "bar" },
        h("a", { class: "brand", href: "#/" }, "Off to the Races"),
        h("div", null, nav(h("a", isHome ? { href: "#/", "aria-current": "page" } : { href: "#/" }, "Find a race")), themePicker())));
    }
    const brand = isHome ? h("span", { class: "brand" }, "Off to the Races") : h("a", { class: "brand", href: "#/" }, "Off to the Races");
    return [themePicker(), h("div", { class: "hdr" }, brand, nav(h("a", { href: "#/", class: "navl" }, "Find a race")))];
  }
  function footer() {
    const btn = h("button", { type: "button", class: "pz", on: { click: () => {
      state.dotPaused = !state.dotPaused;
      document.body.classList.toggle("paused", state.dotPaused);
      btn.replaceChild(state.dotPaused ? icon.play() : icon.pause(), btn.firstChild);
      btn.lastChild.textContent = state.dotPaused ? "Play my running dot" : "Pause my running dot";
    } } }, state.dotPaused ? icon.play() : icon.pause(), h("span", null, state.dotPaused ? "Play my running dot" : "Pause my running dot"));
    return h("footer", { class: "foot" },
      h("div", { class: "foot-row" }, h("a", { href: "privacy.html" }, "Privacy & terms"), h("span", { "aria-hidden": "true", class: "sep" }, "|"), btn),
      h("p", { class: "foot-note" }, "Not affiliated with race organizers."));
  }
  function render(view, opts) {
    // The drawing is kept (not redrawn from the start) when the same screen is drawn again, e.g. a choice changed on the desktop plan page.
    const oldBg = document.querySelector("#app > .bgr");
    const keepBg = opts.bg && oldBg && oldBg.getAttribute("data-k") === opts.bg ? oldBg : null;
    if (keepBg) keepBg.remove();
    const app = clear(document.getElementById("app"));
    document.body.classList.toggle("home", !!opts.home);
    document.body.classList.toggle("desk", desk());
    app.appendChild(keepBg || background(!!opts.home, opts.bg));
    if (desk()) app.appendChild(h("a", { href: "#main", class: "skip", on: { click: (e) => { e.preventDefault(); document.getElementById("main").focus(); } } }, "Skip to main content"));
    (opts.skip || []).forEach((k) => app.appendChild(h("a", { href: k.href, class: "skip", on: { click: (e) => { e.preventDefault(); const t = document.getElementById(k.href.slice(1)); if (t) t.focus(); } } }, k.text)));
    [].concat(header(!!opts.home)).forEach((n) => app.appendChild(n));
    const cls = opts.mainClass ? opts.mainClass(desk()) : "wrap";
    app.appendChild(h("main", { id: "main", tabindex: "-1", class: cls }, view));
    app.appendChild(footer());
    document.title = opts.title;
    const target = opts.focus ? document.getElementById(opts.focus) : null;
    if (target && opts.moveFocus) target.focus();
  }

  // ---------- home (Main / DMain) ----------
  const HOME_MAIN = (d) => (d ? "wrap" : "home-m");
  function homeView() {
    const today = core.todayPacific();
    const d = desk();
    const status = h("p", { class: "vh", role: "status" });
    const list = core.upcoming(RACES, today, 7);
    const pauseBtn = (upc) => h("button", { type: "button", class: "pz cz", on: { click: (e) => {
      state.carPaused = !state.carPaused;
      upc.classList.toggle("cpaused", state.carPaused);
      e.currentTarget.textContent = state.carPaused ? "Play races" : "Pause races";
    } } }, state.carPaused ? "Play races" : "Pause races");
    const bars = () => list.map(() => h("span"));
    let upc, resultsHost, resultsCard = null;
    if (d) {
      upc = h("section", { "aria-labelledby": "up", class: "upc-d" + (state.carPaused ? " cpaused" : "") },
        h("div", { class: "up-h" }, h("h2", { id: "up" }, "Upcoming races in BC"), pauseBtn(null)),
        h("ul", { class: "dcar", "aria-label": "Upcoming races, one at a time" },
          list.map((r) => h("li", null, h("a", { class: "dcar-a", href: "#/race/" + r.id }, h("span", { class: "dcar-n" }, r.name), h("span", { class: "dcar-m" }, r.meta))))),
        h("div", { class: "dbar", "aria-hidden": "true" }, bars()));
      resultsHost = h("ul", { class: "rlist" });
      resultsCard = h("section", { class: "card rcard", "aria-label": "Search results", hidden: true }, resultsHost);
    } else {
      upc = h("section", { "aria-labelledby": "up", class: "upcoming" + (state.carPaused ? " cpaused" : "") },
        h("div", { class: "up-h" }, h("h2", { id: "up" }, "Upcoming races in BC"), pauseBtn(null)),
        h("div", { class: "upc" },
          h("ul", { class: "car n" + list.length, "aria-label": "Upcoming races, one at a time" },
            list.map((r) => h("li", null, h("a", { class: "sug", href: "#/race/" + r.id }, h("span", { class: "sug-n" }, r.name), h("span", { class: "sug-m" }, r.meta))))),
          h("div", { class: "pbar n" + list.length, "aria-hidden": "true" }, bars())));
      resultsHost = h("div", { class: "results" });
    }
    const noRace = () => h("div", { class: "none" }, h("p", { class: "p none-b" }, core.NO_RACE), h("p", { class: "s" }, core.NO_RACE_HINT));
    function showResults() {
      clear(resultsHost);
      const q = state.q;
      const hits = core.search(RACES, q, today);
      const searching = q.trim().length > 0;
      upc.hidden = searching;
      if (resultsCard) resultsCard.hidden = !searching;
      if (!searching) { status.textContent = ""; return; }
      status.textContent = core.searchStatus(hits.length);
      if (!hits.length) { resultsHost.appendChild(noRace()); return; }
      hits.forEach((r) => resultsHost.appendChild(d
        ? h("li", null, h("a", { class: "rrow", href: "#/race/" + r.id }, h("span", { class: "rrow-t" }, h("span", { class: "sug-n" }, r.name), h("span", { class: "s" }, r.meta))))
        : h("a", { class: "sug", href: "#/race/" + r.id }, h("span", { class: "sug-n" }, r.name), h("span", { class: "sug-m" }, r.meta))));
    }
    const input = h("input", { id: "race", type: "search", "aria-describedby": "race-hint", placeholder: "e.g. Sun Run", autocomplete: "off", value: state.q,
      on: { input: (e) => { state.q = e.target.value; showResults(); } } });
    const find = h("div", { id: "find", class: "find", hidden: !state.searchOpen },
      h("label", { for: "race", class: "find-l" }, "Search for your race by name"), input,
      h("span", { id: "race-hint", class: "hint-s" }, "Races in BC only."), d ? null : resultsHost);
    const ready = h("button", { type: "button", class: "ready", hidden: state.searchOpen, on: { click: () => {
      state.searchOpen = true; ready.hidden = true; find.hidden = false; input.focus();
    } } }, "Ready, Set, Plan ", h("span", { class: "arw", "aria-hidden": "true" }, "→"));
    const h1 = h("h1", { id: "h1", tabindex: "-1" }, "Find your race,", h("br"), "we'll map the rest.");
    const ledes = [
      h("p", { class: "lede" }, "Don't let race-week logistics drain your energy before you even hit the start line."),
      h("p", { class: "lede" }, "We pull together travel routes, organizer details, and local dining spots into one effortless playbook— so you can save your focus for race day."),
      h("p", { class: "lede" }, "Pick your event, lace up, and focus on the kilometres; we've got the rest covered.")];
    setTimeout(showResults, 0);
    if (d) return h("div", { class: "home-grid" }, h("div", { class: "home-l" }, h1, ledes, ready, find), status, upc, resultsCard);
    return [h1, ledes, status, ready, find, upc];
  }

  // ---------- race page (Race / DRace) ----------
  function section(title, preview, body) {
    const pv = typeof preview === "string" ? h("span", { class: "pv" }, preview) : preview;
    return h("details", { class: "sec" },
      h("summary", null, h("span", { class: "shd" }, h("h2", null, title), pv), icon.chev()),
      h("div", { class: "body" }, body));
  }
  // Phone board: plain rows (span.k, span.v). Desktop board: a definition list (dt.k, dd).
  const kvRow = (k, v, muted, hidden) => (desk()
    ? [h("dt", { class: "k", hidden: hidden || null }, k), h("dd", { class: muted ? "muted" : null, hidden: hidden || null }, v)]
    : h("div", { class: "row", hidden: hidden || null }, h("span", { class: "k" }, k), h("span", { class: muted ? "v muted" : "v" }, v)));
  const kvWrap = (rows) => (desk() ? h("dl", { class: "kv" }, rows) : rows);
  function kv(rows) {
    return kvWrap(rows.filter(Boolean).map(([k, v, muted]) => kvRow(k, v, muted)));
  }
  const NA = "Not announced yet";
  const extLink = (href, text) => h("a", { href, rel: "noopener noreferrer", target: "_blank" }, text);

  // "Race-day weather": Forecast (held), Usually (Environment Canada normals, loaded when the page opens), Sunrise (worked out here).
  function weatherSection(r, today) {
    const W = window.OTR.weather;
    const pv = h("span", { class: "pv" }, core.weatherPreview(r, today));
    // The summary line may show Environment Canada normals ("usually ..."), so the credit sits beside it while the section is closed (issue #69).
    const pvc = h("span", { class: "pvc", hidden: true }, core.ECCC_CREDIT);
    const usuallyRow = kvRow("Usually", "", false, true);
    const usually = desk() ? usuallyRow[1] : usuallyRow.lastChild;
    const sunrise = W ? W.sunriseText(r) : null;
    const note = h("p", { class: "wnote", hidden: true });
    const body = [kvWrap([kvRow("Forecast", core.forecastRow(r, today)), usuallyRow, sunrise ? kvRow("Sunrise", sunrise) : null]), note,
      r.start_coords ? h("p", { class: "s osmc" }, core.osmCreditNodes(h)) : null]; // the coordinates come from OpenStreetMap (ODbL)
    if (W && r.start_coords) {
      W.load(r).then((sum) => {
        const text = W.usuallyText(sum, r.date);
        if (!text || !pv.isConnected) return;
        usually.textContent = text;
        [].concat(usuallyRow).forEach((n) => { n.hidden = false; });
        note.replaceChildren(...core.creditNodes(h, W.sourceNote(sum.station)));
        note.hidden = false;
        if (today < core.forecastOpens(r) && W.previewUsually(sum, r.date)) { pv.textContent = core.weatherPreview(r, today) + " · " + W.previewUsually(sum, r.date); pvc.hidden = false; }
      }).catch(() => { /* no weather service: the Usually row stays hidden */ });
    }
    return section("Race-day weather", [pv, pvc], body);
  }

  function raceView(r) {
    const today = core.todayPacific();
    const d = desk();
    const org = core.organizerLink(r);
    const details = section("Race details", core.detailsPreview(r), kv([
      ["Date", core.fmtMed(r.date)],
      ["Start time", core.startTimeText(r) || NA, !core.startTimeText(r)],
      ["Start area", core.startArea(r)],
      ["Terrain", core.terrain(r.surface)],
      ["Organizer", extLink(org.href, org.text)],
    ]));
    const weather = weatherSection(r, today);
    const dist = section("Distances", core.distancesPreview(r), r.distances.map((x) => {
      const row = core.distanceRow(x);
      if (row.soldOut) {
        return [h("div", { class: "row drow sold-row" }, h("span", { class: "dcol" }, h("strong", null, row.label)), h("span", { class: "sold" }, "Sold out")),
          h("p", { class: "s regline" }, core.registrationLine(x)),
          h("p", { class: "s" }, "Some races open a waitlist or allow bib transfers. ", extLink(r.registration_url, "Check the organizer's site"))];
      }
      return [h("div", { class: "row drow" },
        h("span", { class: "dcol" }, h("strong", null, row.label), h("span", { class: "dsub" }, row.sub)),
        h("a", { class: "enrol", href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "Click to enrol ›")),
        h("p", { class: "s regline" }, core.registrationLine(x))];
    }));
    let checkBody;
    if (core.mostDetailsMissing(r)) {
      checkBody = h("div", { class: "mm" }, h("p", { class: "p" }, core.MOST_MISSING_TEXT),
        extLink(r.registration_url, "See the organizer's latest updates ›"));
    } else {
      // One race-level "Bib pickup" row. (U, Dec 9: no distance-specific pickup rows for now.)
      const p = r.pickup;
      const where = core.bibWhere(p, r.date), note = core.pickupNote(p);
      checkBody = [kv([
        ["Bib pickup", note ? [where, h("span", { class: "s" }, note)] : where, where.indexOf(NA) === 0],
        core.pickupTime(p) ? ["Pickup time", core.pickupTime(p)] : null,
        ["Bag check", core.bagCheck(r) || NA, !core.bagCheck(r)],
        ["Getting there", core.gettingThere(r) || NA, !core.gettingThere(r)],
      ]), h("p", { class: "missing" }, "Missing something? ", extLink(r.registration_url, "Check the organizer's site"))];
    }
    const check = section("Race-week checklist", core.checklistPreview(r), checkBody);
    const side = h("section", { class: "side" + (FLAGS.planner ? " has-plan" : ""), "aria-label": FLAGS.planner ? "Plan my race" : "About this page" },
      FLAGS.planner ? [h("a", { href: "#/plan/" + r.id, class: "plan-btn" }, "Plan my race"),
        h("p", { class: "blurb" }, "When to leave, how to get there, a coffee stop, your warm-up and when to be at the start line, in one timeline."),
        h("hr")] : null,
      h("div", { class: "disc" },
        h("p", { class: "hint" }, "Race details are continually updated - please check your organizer's site before you go. No medical advice offered."),
        h("p", { class: "report-p" }, h("a", { class: "report", href: core.reportUrl(r), rel: "noopener noreferrer", target: "_blank" }, "Report a problem with this race"))));
    const secs = h("div", { class: "secs" }, details, weather, dist, check);
    const title = h("div", { class: "title" },
      h("span", { class: "eyebrow" }, core.fmtEyebrow(r.date)),
      h("h1", { id: "h1", tabindex: "-1" }, r.name),
      h("p", { class: "sub" }, core.startLine(r)));
    const back = h("a", { class: "back", href: "#/" }, "‹ Pick a different race");
    return d ? [back, title, h("div", { class: "race-grid" }, secs, side)] : [back, title, h("div", { class: "race-body" }, secs, side)];
  }
  const RACE_MAIN = (d) => (d ? "wrap" : "race-m");

  function loadFailView() {
    return h("div", { class: "load-fail" }, h("h1", { id: "h1", tabindex: "-1" }, "We couldn't load the race list."),
      h("p", { class: "sub" }, "Please try again later, or check the organizer's site."));
  }
  // States board "race cancelled or removed": one error line with the alert icon, in --err.
  function missingView() {
    return [h("a", { class: "back", href: "#/" }, "‹ Pick a different race"),
      h("div", { class: "box gone" }, h("p", { class: "err", id: "msg", role: "alert", tabindex: "-1" },
        s("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
          s("circle", { cx: 12, cy: 12, r: 9 }), s("path", { d: "M12 7v6M12 16v1" })),
        "This race is no longer listed. Check the organizer's site for news."))];
  }

  // ---------- router ----------
  let first = true;
  function route(ev) {
    const hash = window.location.hash || "#/";
    if (!RACES.length) { first = false; return render(loadFailView(), { title: "Off to the Races", focus: "h1", moveFocus: false, mainClass: RACE_MAIN }); }
    const m = /^#\/(race|plan)\/([a-z0-9-]{1,120})$/.exec(hash);
    const moveFocus = !first && !(ev && ev.type === "change");
    first = false;
    if (m && m[1] === "plan" && FLAGS.planner) {
      const r = core.findRace(RACES, m[2]);
      if (r) return window.OTR.views.plan(r, { render, h, s, core, icon, section, kv, moveFocus, desk });
    }
    if (m) {
      const r = core.findRace(RACES, m[2]);
      if (r) return render(raceView(r), { title: r.name + " · Off to the Races", focus: "h1", moveFocus, mainClass: RACE_MAIN });
      return render(missingView(), { title: "Race not listed · Off to the Races", focus: "msg", moveFocus, mainClass: RACE_MAIN });
    }
    if (window.OTR.views && window.OTR.views.route && window.OTR.views.route(hash, { render, h, s, core, icon, RACES, moveFocus })) return;
    render(homeView(), { home: true, title: "Off to the Races", focus: "h1", moveFocus, mainClass: HOME_MAIN });
  }
  window.OTR.app = { render, icon, section, kv, RACES, state };
  // The privacy notice promises old saved plans are deleted: drop every saved key except the theme choice.
  try {
    Object.keys(window.localStorage).filter((k) => k.indexOf("otr:") === 0 && k !== THEME_KEY).forEach((k) => window.localStorage.removeItem(k));
  } catch (e) { /* storage off: nothing to delete */ }
  document.body.setAttribute("data-theme", readTheme());
  window.addEventListener("hashchange", route);
  if (typeof mqDesk.addEventListener === "function") mqDesk.addEventListener("change", route);
  route();
})();
