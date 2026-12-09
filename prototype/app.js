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
  function background() {
    const d = "M-30 -40 C -30 86, 330 114, 330 240 C 330 366, 60 394, 60 520 C 60 646, 350 674, 350 800 C 350 926, 40 954, 40 1080 C 40 1206, 300 1234, 300 1360";
    return s("svg", { class: "bgr", "aria-hidden": "true", viewBox: "0 0 390 1320", preserveAspectRatio: "none" },
      s("path", { d, class: "trail" }), s("path", { d, class: "route" }), s("circle", { class: "dot", r: 6 }));
  }
  function header(isHome) {
    const brand = isHome ? h("span", { class: "brand" }, "Off to the Races") : h("a", { class: "brand", href: "#/" }, "Off to the Races");
    return h("header", { class: "bar wrap" }, h("div", { class: "bar-l" }, brand,
      h("nav", { "aria-label": "Main" }, h("a", { href: "#/", class: "navl" }, "Find a race"))), themePicker());
  }
  function footer() {
    const btn = h("button", { type: "button", class: "pz", on: { click: () => {
      state.dotPaused = !state.dotPaused;
      document.body.classList.toggle("paused", state.dotPaused);
      btn.lastChild.textContent = state.dotPaused ? "Play my running dot" : "Pause my running dot";
    } } }, icon.pause(), h("span", null, state.dotPaused ? "Play my running dot" : "Pause my running dot"));
    return h("footer", { class: "foot" },
      h("div", { class: "foot-row" }, h("a", { href: "privacy.html" }, "Privacy & terms"), h("span", { "aria-hidden": "true", class: "sep" }, "|"), btn),
      h("p", { class: "foot-note" }, "Not affiliated with race organizers."));
  }
  function render(view, opts) {
    const app = clear(document.getElementById("app"));
    document.body.classList.toggle("home", !!opts.home);
    app.appendChild(background());
    app.appendChild(h("a", { href: "#main", class: "skip", on: { click: (e) => { e.preventDefault(); document.getElementById("main").focus(); } } }, "Skip to main content"));
    app.appendChild(header(!!opts.home));
    const main = h("main", { id: "main", tabindex: "-1", class: "wrap" }, view);
    app.appendChild(main);
    app.appendChild(footer());
    document.title = opts.title;
    const target = opts.focus ? document.getElementById(opts.focus) : null;
    if (target && opts.moveFocus) target.focus();
  }

  // ---------- home (Main / DMain) ----------
  function homeView() {
    const today = core.todayPacific();
    const status = h("p", { class: "vh", role: "status" });
    const results = h("div", { class: "results" });
    const list = core.upcoming(RACES, today, 7);
    const upc = h("section", { "aria-labelledby": "up", class: "upcoming" + (state.carPaused ? " cpaused" : "") },
      h("div", { class: "up-h" }, h("h2", { id: "up" }, "Upcoming races in BC"),
        h("button", { type: "button", class: "pz cz", on: { click: (e) => {
          state.carPaused = !state.carPaused;
          upc.classList.toggle("cpaused", state.carPaused);
          e.currentTarget.textContent = state.carPaused ? "Play races" : "Pause races";
        } } }, state.carPaused ? "Play races" : "Pause races")),
      h("div", { class: "upc" },
        h("ul", { class: "car n" + list.length, "aria-label": "Upcoming races, one at a time" },
          list.map((r) => h("li", null, h("a", { class: "sug", href: "#/race/" + r.id }, h("span", { class: "sug-n" }, r.name), h("span", { class: "sug-m" }, r.meta))))),
        h("div", { class: "pbar n" + list.length, "aria-hidden": "true" }, list.map(() => h("span")))));

    function showResults() {
      clear(results);
      const q = state.q;
      const hits = core.search(RACES, q, today);
      upc.hidden = q.trim().length > 0;
      if (!q.trim()) { status.textContent = ""; return; }
      status.textContent = core.searchStatus(hits.length);
      if (hits.length) hits.forEach((r) => results.appendChild(h("a", { class: "sug", href: "#/race/" + r.id }, h("span", { class: "sug-n" }, r.name), h("span", { class: "sug-m" }, r.meta))));
      else results.appendChild(h("p", { class: "hint none" }, core.searchStatus(0)));
    }
    const input = h("input", { id: "race", type: "search", "aria-describedby": "race-hint", placeholder: "e.g. Sun Run", autocomplete: "off", value: state.q,
      on: { input: (e) => { state.q = e.target.value; showResults(); } } });
    const find = h("div", { id: "find", class: "find", hidden: !state.searchOpen },
      h("label", { for: "race", class: "find-l" }, "Search for your race by name"), input,
      h("span", { id: "race-hint", class: "hint" }, "Races in BC only."), results);
    const ready = h("button", { type: "button", class: "ready", hidden: state.searchOpen, on: { click: () => {
      state.searchOpen = true; ready.hidden = true; find.hidden = false; input.focus();
    } } }, "Ready, Set, Plan ", h("span", { class: "arw", "aria-hidden": "true" }, "→"));
    const view = h("div", { class: "hero" },
      h("h1", { id: "h1", tabindex: "-1" }, "Find your race,", h("br"), "we'll map the rest."),
      h("p", { class: "lede" }, "Don't let race-week logistics drain your energy before you even hit the start line."),
      h("p", { class: "lede" }, "We pull together travel routes, organizer details, and local dining spots into one effortless playbook— so you can save your focus for race day."),
      h("p", { class: "lede" }, "Pick your event, lace up, and focus on the kilometres; we've got the rest covered."),
      status, ready, find, upc);
    setTimeout(showResults, 0);
    return view;
  }

  // ---------- race page (Race / DRace) ----------
  function section(title, preview, body) {
    return h("details", { class: "sec" },
      h("summary", null, h("span", { class: "shd" }, h("h2", null, title), h("span", { class: "pv" }, preview)), icon.chev()),
      h("div", { class: "body" }, body));
  }
  function kv(rows) {
    return h("dl", { class: "kv" }, rows.filter(Boolean).map(([k, v, muted]) => [h("dt", null, k), h("dd", { class: muted ? "muted" : null }, v)]));
  }
  const NA = "Not announced yet";

  function raceView(r) {
    const today = core.todayPacific();
    const details = section("Race details", core.detailsPreview(r), kv([
      ["Date", core.fmtMed(r.date)],
      ["Start time", core.startTimeText(r) || NA, !core.startTimeText(r)],
      ["Start area", core.startArea(r)],
      ["Terrain", core.terrain(r.surface)],
      ["Organizer", h("a", { href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "Organizer's site ›")],
    ]));
    const weather = section("Race-day weather", core.weatherPreview(r, today), kv([["Forecast", core.forecastRow(r, today)]]));
    const dist = section("Distances", core.distancesPreview(r), r.distances.map((d) => {
      const row = core.distanceRow(d);
      return h("div", { class: "drow" },
        h("span", { class: "dcol" }, h("strong", null, row.label), h("span", { class: row.soldOut ? "warnt" : "hint" }, row.soldOut ? "Sold out" : row.sub),
          row.soldOut ? h("span", { class: "hint" }, "Some races open a waitlist or allow bib transfers. ",
            h("a", { href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "Check the organizer's site")) : null),
        row.soldOut ? null : h("a", { class: "enrol", href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "Click to enrol ›"));
    }));
    let checkBody;
    if (core.mostDetailsMissing(r)) {
      checkBody = [h("p", { class: "plain" }, core.MOST_MISSING_TEXT),
        h("p", { class: "plain" }, h("a", { href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "See the organizer's latest updates ›"))];
    } else {
      const p = r.pickup;
      // Distances can have their own pickup (Royal Victoria Marathon 5K): show each when they differ, never the majority's.
      const differ = r.distances.length > 1 && r.distances.some((d) => d.pickup && JSON.stringify(d.pickup) !== JSON.stringify(r.distances[0].pickup));
      const pickRows = differ
        ? r.distances.map((d) => [d.label + " bib pickup", core.bibWhere(d.pickup, r.date) + (core.pickupTime(d.pickup) ? " · " + core.pickupTime(d.pickup) : "")])
        : [["Bib pickup", core.bibWhere(p, r.date), core.bibWhere(p, r.date) === NA], core.pickupTime(p) ? ["Pickup time", core.pickupTime(p)] : null];
      checkBody = [kv([
        ...pickRows,
        ["Bag check", core.bagCheck(r) || NA, !core.bagCheck(r)],
        ["Getting there", core.gettingThere(r) || NA, !core.gettingThere(r)],
      ]), h("p", { class: "plain" }, "Missing something? ", h("a", { href: r.registration_url, rel: "noopener noreferrer", target: "_blank" }, "Check the organizer's site"))];
    }
    const check = section("Race-week checklist", core.checklistPreview(r), checkBody);
    const side = h("section", { class: "card side", "aria-label": FLAGS.planner ? "Plan my race" : "About this page" },
      FLAGS.planner ? [h("a", { href: "#/plan/" + r.id, class: "btn pri" }, "Plan my race"),
        h("span", { class: "hint" }, "When to leave, how to get there, a coffee stop, your warm-up and when to be at the start line, in one timeline."),
        h("hr")] : null,
      h("span", { class: "hint" }, "Race details are continually updated - please check your organizer's site before you go. No medical advice offered."),
      h("a", { class: "report", href: core.reportUrl(r), rel: "noopener noreferrer", target: "_blank" }, "Report a problem with this race"));
    return h("div", { class: "race" },
      h("a", { class: "back", href: "#/" }, "‹ Pick a different race"),
      h("div", { class: "title" },
        h("span", { class: "eyebrow" }, core.fmtEyebrow(r.date)),
        h("h1", { id: "h1", tabindex: "-1" }, r.name),
        h("p", { class: "sub" }, core.startLine(r))),
      h("div", { class: "cols" }, h("div", { class: "secs" }, details, weather, dist, check), side));
  }

  function loadFailView() {
    return h("div", { class: "race" }, h("div", { class: "title" }, h("h1", { id: "h1", tabindex: "-1" }, "We couldn't load the race list."),
      h("p", { class: "sub" }, "Please try again later, or check the organizer's site.")));
  }
  function missingView() {
    return h("div", { class: "race" }, h("a", { class: "back", href: "#/" }, "‹ Pick a different race"),
      h("div", { class: "title" }, h("h1", { id: "h1", tabindex: "-1" }, "This race is no longer listed."),
        h("p", { class: "sub" }, "Check the organizer's site for news.")));
  }

  // ---------- router ----------
  let first = true;
  function route() {
    const hash = window.location.hash || "#/";
    if (!RACES.length) { first = false; return render(loadFailView(), { title: "Off to the Races", focus: "h1", moveFocus: false }); }
    const m = /^#\/(race|plan)\/([a-z0-9-]{1,120})$/.exec(hash);
    const moveFocus = !first;
    first = false;
    if (m && m[1] === "plan" && FLAGS.planner) {
      const r = core.findRace(RACES, m[2]);
      if (r) return window.OTR.views.plan(r, { render, h, s, core, icon, section, kv, moveFocus });
    }
    if (m) {
      const r = core.findRace(RACES, m[2]);
      if (r) return render(raceView(r), { title: r.name + " · Off to the Races", focus: "h1", moveFocus });
      return render(missingView(), { title: "Race not listed · Off to the Races", focus: "h1", moveFocus });
    }
    if (window.OTR.views && window.OTR.views.route && window.OTR.views.route(hash, { render, h, s, core, icon, RACES, moveFocus })) return;
    render(homeView(), { home: true, title: "Off to the Races", focus: "h1", moveFocus });
  }
  window.OTR.app = { render, icon, section, kv, RACES, state };
  // The privacy notice promises old saved plans are deleted: drop every saved key except the theme choice.
  try {
    Object.keys(window.localStorage).filter((k) => k.indexOf("otr:") === 0 && k !== THEME_KEY).forEach((k) => window.localStorage.removeItem(k));
  } catch (e) { /* storage off: nothing to delete */ }
  document.body.setAttribute("data-theme", readTheme());
  window.addEventListener("hashchange", route);
  route();
})();
