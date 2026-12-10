// Off to the Races: planner and plan page (PR4; boards Plan, PlanResult, PlanActive, PlanTransit, States).
// Everything the runner types stays in this page's memory: no storage, no URL, no share, no log. The address leaves the
// device only (a) in the one trip-time request when they tap Finalize, and (b) in the Google/Apple Maps links they tap.
(function () {
  "use strict";
  window.OTR = window.OTR || {};
  const SITE_KEY = "0x4AAAAAAGnHt2thEXxv90Vi"; // public Turnstile site key (not a secret)
  const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  const LABELS = { drive: "Drive", transit: "Transit", bike: "Bike", walk: "Walk" };
  const EST = {
    drive: "Estimates use typical Sunday morning traffic and build in 20 extra minutes for road closures and parking. Re-check closer to race day for the latest timing.",
    transit: "Estimates use the Sunday schedule and build in a 6-minute walk to your stop and 10 spare minutes in case the bus is early or late. Re-check closer to race day for the latest timing.",
    bike: "Estimates use bike lanes where Google Maps has them and build in 10 spare minutes. Re-check closer to race day for the latest timing.",
    walk: "Estimates build in 10 spare minutes. That is a long walk before a race; transit or a ride for part of the way may suit you better.",
  };
  const CHIPS = [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 hr"]];
  // Lines from the States board (words are the board's).
  const TXT = {
    startMissing: "Add a starting point so we can work out your trip.",
    startNotFound: "We couldn't find that starting point. Try a street address, neighbourhood or postal code.",
    timeMissing: "Pick the trip time Google Maps shows so we can build your plan.",
    lookupFailed: "We couldn't get trip times just now. Check your connection and try again.",
    ferry: "This drive uses a ferry. Ferry waits aren't in our time, so check BC Ferries sailings.",
    human: "We couldn't check that you're human. Reload the page and try again.",
    noStart: "This race hasn't announced its start time, so we can't build a timeline yet.",
  };
  // Hand-offs that send the runner to Google or Apple Maps for the trip time (the warm box and the "How long is the trip?" block).
  const MANUAL = ["daily", "overnight", "paused", "limit"];

  window.OTR.views = window.OTR.views || {};
  window.OTR.views.plan = function (race, ctx) {
    const { render, h, core } = ctx;
    const desk = ctx.desk || (() => false);
    const plan = window.OTR.plan, tripApi = window.OTR.trip, cafeApi = window.OTR.cafes, W = window.OTR.weather, svg = window.OTR.dom.s;
    const dest = core.startArea(race) + ", BC";
    // In-memory only. Replaced every time the page opens.
    const st = { dist: race.distances[0].key, address: "", mode: "drive", stop: null, own: false, trip: null, handoff: null, manual: null, other: false,
      busy: false, err: null, errStart: null, errTime: false, noStart: false, changed: false, drawn: false, res: null, note: null, token: null, result: null,
      cafes: { state: cafeApi ? "loading" : "failed", list: [] } };
    const ui = { stop: null }; // the café parts of the form that can be filled in after the page is up
    // ODbL credit: kept a link to the copyright page, drawn as the boards draw it (plain text; see .osm in styles.css).
    const OSM = (what) => [what || cafeApi.CREDIT].map((t) => h("a", { class: "osm", href: cafeApi.OSM_COPYRIGHT_URL, rel: "noopener noreferrer", target: "_blank" }, t));
    const errIcon = () => svg("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      svg("circle", { cx: 12, cy: 12, r: 9 }), svg("path", { d: "M12 7v6M12 16v1" }));
    const startMin = () => core.parseClock(distance().start_time);
    const distance = () => race.distances.find((d) => d.key === st.dist) || race.distances[0];

    // Come-back time per States board: daily cap and kill switch say 12:00 AM; the 1-5 AM pause says 5:00 AM.
    const comeBack = () => (st.handoff === "overnight" ? "5:00 AM" : "12:00 AM");
    const mapsLinks = () => ({
      google: plan.mapsUrl({ mode: st.mode, from: st.address.trim(), destination: dest, stop: st.stop && st.stop.lat != null ? st.stop : null }),
      apple: "https://maps.apple.com/?" + [["saddr", st.address.trim()], ["daddr", dest], ["dirflg", { drive: "d", walk: "w", transit: "r", bike: "w" }[st.mode]]]
        .map((p) => encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1])).join("&"),
    });

    // Background drawing per board: the form, then the result by mode (drive, transit, bike or walk); one drawing on the desktop page.
    const bgKind = () => (desk() ? "plan-d" : st.result && st.res ? { drive: "plan-r", transit: "plan-t", bike: "plan-a", walk: "plan-a" }[st.res.mode] : "plan-f");
    const focusNow = () => { const a = document.activeElement; return a && a !== document.body ? { id: a.id, name: a.getAttribute("name"), value: a.getAttribute("value") } : null; };
    const focusBack = (k) => {
      let el = k.id ? document.getElementById(k.id) : null;
      if (!el && k.name) el = Array.from(document.querySelectorAll("input")).find((i) => i.getAttribute("name") === k.name && i.getAttribute("value") === k.value) || null;
      if (el) el.focus();
    };
    // opts.focusId: move focus there (desktop: the snapshot heading after Finalize). Otherwise the desktop page keeps the focus where it was.
    function redraw(opts) {
      const d = desk(), o = opts || {};
      const keep = d && st.drawn && !o.focusId ? focusNow() : null;
      const view = d ? deskView() : st.result ? resultView() : formView();
      render(view, { title: (d ? "Plan your race" : st.result ? "Your race plan" : "Plan your race") + " · Off to the Races", focus: o.focusId || "h1",
        moveFocus: d ? (!st.drawn || !!o.focusId) : true, mainClass: (dd) => (dd ? "wrap" : "race-m"), bg: bgKind(),
        skip: d ? [{ href: "#ps", text: "Skip to your plan" }] : null });
      st.drawn = true;
      if (keep) focusBack(keep);
      // Desktop, after Finalize ends without a plan: focus goes to the starting-point box on its error, else back to the button
      // (the button was disabled while busy, so the browser dropped its focus).
      if (d && !o.focusId && st.finFocus && !st.busy) {
        st.finFocus = false;
        const t = document.getElementById(st.errStart ? "s" : "fin");
        if (t && (!keep || document.activeElement === document.body || document.activeElement === document.getElementById("h1"))) t.focus();
      }
    }

    // ---------- Turnstile (loaded only when the runner taps Finalize) ----------
    function loadTurnstile() {
      return new Promise((resolve, reject) => {
        if (window.turnstile) return resolve(window.turnstile);
        const sc = document.createElement("script");
        sc.src = TURNSTILE_SRC; sc.async = true;
        sc.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no widget")));
        sc.onerror = () => reject(new Error("blocked"));
        document.head.appendChild(sc);
      });
    }
    // One widget per Finalize: removed once a token arrives, on error, or after 60 s with no answer (security-pr4 m4).
    async function humanToken(box) {
      const t = await loadTurnstile();
      const ms = window.OTR_TEST_TURNSTILE_MS > 0 ? window.OTR_TEST_TURNSTILE_MS : 60000;
      return new Promise((resolve, reject) => {
        let id = null, done = false, timer = null;
        const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { if (id !== null) t.remove(id); } catch (e) { /* widget already gone */ } fn(v); };
        id = t.render(box, { sitekey: SITE_KEY, action: "trip-time", callback: (tok) => finish(resolve, tok),
          "error-callback": () => finish(reject, new Error("check failed")), "expired-callback": () => finish(reject, new Error("expired")) });
        timer = setTimeout(() => finish(reject, new Error("timeout")), ms);
      });
    }

    // ---------- Finalize ----------
    const tooFar = () => st.mode === "transit" && core.todayPacific() < plan.transitOpens(race.date);
    // Builds the plan; a picked café that is still closed at the planned stop time sends the runner back (States board).
    function showResult() {
      const p = plan.buildPlan(planInput());
      if (st.stop && st.stop.spans && p.stopAt !== null) {
        const os = cafeApi.openState(st.stop.spans, p.stopAt);
        if (os.open === false && os.opensAt !== null) {
          st.note = plan.closedAtStop(st.stop.name, os.opensAt, p.stopAt);
          st.result = false; st.trip = null; st.err = null; st.handoff = null;
          return redraw();
        }
      }
      // The plan is kept as it was built, so a later change of mode on the desktop page cannot mix two plans (board DPlan: "changed").
      st.res = { p, l: mapsLinks(), d: distance(), mode: st.mode, trip: st.trip, stop: st.stop };
      st.note = null; st.result = true; st.changed = false;
      st.finFocus = false;
      redraw({ focusId: desk() ? "ps" : null });
    }
    async function finalize() {
      st.err = null; st.errStart = null; st.errTime = false; st.noStart = false; st.note = null;
      if (tooFar()) return redraw();
      // States board "start time not announced": nothing is looked up for a race with no start time (no trip-time request is spent).
      if (startMin() === null) { st.noStart = true; return redraw(); }
      const addr = tripApi.cleanAddress(st.address);
      const auto = !st.handoff;
      if (!addr) st.errStart = TXT.startMissing;
      if (!auto && !st.manual) st.errTime = true;
      if (st.errStart || st.errTime) return redraw();
      if (!auto) {
        st.trip = { minutes: st.manual, source: "entered" };
        return showResult();
      }
      st.busy = true; redraw();
      const box = document.getElementById("human");
      let out;
      try {
        const token = await humanToken(box);
        out = await tripApi.requestTrip({ address: st.address, mode: st.mode, race: race.id, distance: st.dist, token,
          stop: st.mode !== "transit" && st.stop && st.stop.lat != null ? st.stop : null });
      } catch (e) { out = { kind: "handoff", reason: "verify-ui" }; }
      st.busy = false;
      if (out.kind === "ok") {
        st.trip = { minutes: out.minutes, source: "google", transit: st.mode === "transit" ? { walkToStop: out.walkToStop, busMinutes: out.busMinutes, walkToStart: out.walkToStart,
          line: out.line, fromStop: out.fromStop, toStop: out.toStop, departAt: out.departAt, arriveAt: out.arriveAt } : null };
        st.handoff = null; return showResult();
      }
      // Each answer shows its own States line. Only the pause and cap answers send the runner to Google or Apple Maps.
      st.handoff = MANUAL.indexOf(out.reason) >= 0 ? out.reason : null;
      if (out.reason === "unavailable") st.err = { text: TXT.lookupFailed };
      if (out.reason === "ferry") st.err = { text: TXT.ferry };
      if (out.reason === "notfound") st.errStart = TXT.startNotFound;
      if (out.reason === "verify" || out.reason === "verify-ui") st.err = { text: TXT.human, hc: true };
      redraw();
    }
    const planInput = () => ({ race, distanceKey: st.dist, mode: st.mode, tripMinutes: st.trip.minutes, transit: st.trip.transit || undefined,
      stop: st.mode !== "transit" && st.stop && st.stop.name ? { name: st.stop.name, hours: plan.openLine(st.stop.hours, race.date) } : null });

    // ---------- form ----------
    function formEl() {
      const l = mapsLinks();
      const distSel = h("select", { id: "d", on: { change: (e) => { st.dist = e.target.value; } } },
        race.distances.map((d) => h("option", { value: d.key }, d.label + (d.start_time ? " · starts " + d.start_time : ""))));
      distSel.value = st.dist;
      const modes = h("div", { role: "radiogroup", "aria-labelledby": "mode", class: "segs" },
        Object.keys(LABELS).map((k) => h("label", { class: "seg" + (st.mode === k ? " on" : "") },
          h("input", { class: "vh", type: "radio", name: "m", value: k, checked: st.mode === k,
            on: { change: () => { st.mode = k; if (k === "transit") st.stop = null; if (st.result) st.changed = true; redraw(); } } }), LABELS[k])));
      const manual = MANUAL.indexOf(st.handoff) >= 0;
      return h("form", { class: "pform", on: { submit: (e) => { e.preventDefault(); st.finFocus = true; finalize(); } } },
        h("fieldset", null, h("legend", null, "Your distance"), h("label", { for: "d", class: "vh" }, "Distance"), distSel),
        h("fieldset", null, h("label", { for: "s", class: "lbl lg" }, "Where are you starting from?"),
          h("input", { id: "s", type: "text", placeholder: "Address, neighbourhood or postal code", autocomplete: "off", maxlength: "200", value: st.address,
            "aria-describedby": "s-hint s-err", "aria-invalid": st.errStart ? "true" : "false", on: { input: (e) => { st.address = e.target.value; } } }),
          st.errStart ? h("p", { id: "s-err", class: "err serr", role: "alert" }, errIcon(), st.errStart) : null,
          h("p", { id: "s-hint", class: "hint" }, "Read our privacy notice ", h("a", { href: "privacy.html" }, "here"), ".")),
        h("fieldset", null, h("legend", { id: "mode" }, "How are you getting there?"), modes),
        st.mode === "transit" ? h("p", { class: "plain note" }, "Stops aren't offered with transit.") : stopBlock(),
        h("section", { "aria-labelledby": "trip-h" },
          tooFar() ? transitFar() : manual ? manualBlock(l) : h("div", { class: "trip" }, h("h2", { id: "trip-h" }, "Your race-day trip"),
            h("span", { class: "t1" }, "Tap Finalize my plan to calculate your travel time (tap again if your plans change)."),
            h("span", { class: "t2" }, EST[st.mode]), h("span", { class: "t3" }, "Trip time via Google Maps"))),
        st.errTime ? h("p", { class: "s", role: "alert" }, TXT.timeMissing) : null,
        st.err ? (st.err.hc ? h("p", { class: "err hc", role: "alert" }, st.err.text) : h("p", { class: "err", role: "alert" }, errIcon(), st.err.text)) : null,
        st.noStart ? noStartBox() : null,
        st.note ? h("p", { class: "plain boxp", role: "alert" }, st.note) : null,
        h("div", { class: "pact" },
          h("button", { type: "submit", id: "fin", class: "btn pri fin", disabled: st.busy ? true : null }, "Finalize my plan"),
          h("div", { id: "human", class: "human" })));
    }
    function noStartBox() {
      const href = core.organizerLink(race).href;
      return h("div", { class: "box", role: "alert" }, h("p", { class: "p" }, TXT.noStart),
        href ? h("a", { class: "ns", href, rel: "noopener noreferrer", target: "_blank" }, "Check the organizer's site ›") : null);
    }
    const titleEl = () => h("div", { class: "title" }, h("h1", { id: "h1", tabindex: "-1" }, "Let's plan your race"),
      h("p", { class: "sub" }, "Add your starting point and we'll build your race-day plan from there:", h("br"), "When to warm up? When to get to the start line"));
    const backEl = () => h("a", { class: "back", href: "#/race/" + race.id }, "‹ " + race.name);
    const busyStatus = () => (st.busy ? h("p", { class: "vh", role: "status" }, "Getting your trip time.") : null);
    function formView() {
      return h("div", { class: "race plan" }, backEl(), titleEl(), h("div", { class: "pgrid" }, formEl()), busyStatus());
    }

    // ---------- desktop: the form stays on the left, the snapshot, timeline and weather on the right (board DPlan) ----------
    function panelState() {
      if (st.busy) return "updating";
      if (st.result && st.res) return st.changed ? "changed" : "ready";
      if (st.errStart) return "error";
      if (MANUAL.indexOf(st.handoff) >= 0) return "paused";
      return "empty";
    }
    const warnLine = (role) => h("p", { class: "plain warnbox", role: role || null }, h("strong", null, "Automatic trip times are paused."), " Come back at " + comeBack() + " Pacific Time.");
    // Board DPlan "changed": the travel rows drop (they need a new trip time); the timeline starts at the new mode's
    // arrive row, which depends only on the race start, and the credit is the new mode's.
    const ARRIVE = ["Parked", "At the start area", "Lock up your bike"];
    function changedRes(R) {
      const p = plan.buildPlan({ race, distanceKey: st.dist, mode: st.mode, tripMinutes: 1, stop: null }); // rows from the arrive row on do not use the trip time
      const at = p.rows.findIndex((r) => ARRIVE.indexOf(r.title) >= 0);
      return { p: Object.assign({}, p, { rows: p.rows.slice(at) }), l: R.l, d: R.d, mode: st.mode, stop: null, // no café row is shown, so no café credit
        trip: { source: "google", transit: st.mode === "transit" } };
    }
    function deskView() {
      const ps = panelState();
      const R = st.res, shown = ps === "ready" || ps === "changed";
      const head = h("h2", { id: "ps", tabindex: "-1" }, "Race-day snapshot");
      const body = {
        empty: () => [h("p", { class: "st" }, "Add a starting point, then click Finalize my plan."), h("p", { class: "s" }, "Your leave time appears here.")],
        updating: () => [h("p", { class: "st" }, "Getting your trip time…")],
        changed: () => [h("p", { class: "st" }, "You changed how you're getting there."), h("p", { class: "s" }, "Click Finalize my plan to get your new leave time.")],
        paused: () => [warnLine("alert")],
        error: () => [h("p", { class: "st" }, "Fix your starting point to get your leave time."), h("p", { class: "s" }, "See the message under the starting point box.")],
        ready: () => snapBody(R),
      }[ps]();
      const status = { updating: "Getting your trip time.", ready: "Plan ready. " + (R ? R.p.leaveHeadline + ". " + R.p.arriveLine : ""), changed: "Plan out of date. Click Finalize my plan to update." }[ps] || "";
      return h("div", { class: "race plan pd" }, backEl(), titleEl(),
        h("div", { class: "pgrid" }, formEl(),
          h("div", { class: "pcol" },
            h("section", { id: "summary", class: "snap", "aria-labelledby": "ps", "aria-busy": ps === "updating" ? "true" : "false" }, head, body),
            h("p", { class: "vh", role: "status" }, status),
            shown ? h("div", { class: "pbody" }, timelineEl(ps === "changed" ? changedRes(R) : R), weatherEl(R.d)) : null)));
    }

    // ---------- cafés ----------
    function stopOption(c) {
      const sub = c ? [c.where, c.hours].filter(Boolean).join(" \u00b7 ") : "";
      return h("label", { class: "opt" }, h("input", { type: "radio", name: "c", checked: (st.stop && !st.own ? st.stop.name === (c && c.name) : !c && !st.stop) ? true : null,
        on: { change: () => { st.stop = c ? { name: c.name, lat: c.lat, lng: c.lng, hours: c.hours, spans: c.spans, osm: true } : null; st.own = false; st.note = null; } } }),
        c ? h("span", { class: "oc" }, c.name, sub ? h("span", { class: "hint" }, sub) : null) : "No stop");
    }
    function fillStops(fresh) {
      const u = ui.stop;
      if (!u || (!fresh && !u.opts.isConnected)) return;
      const c = st.cafes, has = c.state === "ok";
      u.extra.replaceChildren(...(has ? [h("br"), "Hours for " + core.fmtFull(race.date) + ".", h("br"), "Places listed by opening hours, then distance."] : []));
      u.opts.replaceChildren(...(has ? [stopOption(null)].concat(c.list.map(stopOption)) : []));
      u.opts.hidden = !has;
      u.none.hidden = c.state !== "empty";
      u.credit.hidden = !has;
    }
    function stopBlock() {
      const u = ui.stop = {
        extra: h("span", null),
        opts: h("div", { class: "opts" }),
        none: h("p", { class: "plain boxp", role: "status", hidden: true }, "Please enter your own stop in the custom text box or skip stops to build your plan."),
        credit: h("p", { class: "hint", hidden: true }, "Places and hours from ", OSM(), ". They may be out of date."),
      };
      const out = h("fieldset", null, h("legend", null, "Stop for coffee or breakfast? ", h("span", { class: "muted" }, "(optional)")),
        h("p", { class: "hint" }, "A stop adds 30 minutes since cafés near start get busy on race days.", u.extra),
        u.opts, u.none,
        h("label", { for: "cs", class: "lbl" }, "Or add your own stop"),
        h("input", { id: "cs", type: "text", placeholder: "Café name or address", autocomplete: "off", maxlength: "100", value: st.own && st.stop ? st.stop.name : "",
          on: { input: (e) => { const v = e.target.value.replace(/\s+/g, " ").trim(); st.stop = v ? { name: v } : null; st.own = !!v; st.note = null; } } }),
        u.credit);
      fillStops(true);
      return out;
    }

    function transitFar() {
      const t = plan.transitText(race.date), cut = t.indexOf(". ") + 1;
      return h("p", { class: "plain boxp" }, h("strong", null, t.slice(0, cut)), t.slice(cut));
    }
    function manualBlock(l) {
      const reason = st.handoff;
      // States board: the daily-limit line is an error line with the icon; the paused lines sit in the warm box.
      const lead = reason === "limit"
        ? h("p", { class: "err", role: "alert" }, errIcon(), "You've used today's 10 trip plans on this internet connection. If you share Wi-Fi or a phone network, others' plans count too. They're back at 12:00 AM Pacific Time. You can still pick a trip time from Google Maps or Apple Maps.")
        : warnLine();
      const tab = () => (desk() ? h("span", { class: "vh" }, " (opens in a new tab)") : null); // board DPlan
      const chip = (m, label) => h("label", { class: "chip" },
        h("input", { class: "vh", type: "radio", name: "tt", checked: st.manual === m && !st.other, on: { change: () => { st.manual = m; st.other = false; const om = document.getElementById("om"); if (om) om.value = ""; } } }), label);
      const other = h("input", { class: "vh", type: "radio", name: "tt", checked: st.other,
        on: { change: () => { st.other = true; st.manual = null; const om = document.getElementById("om"); if (om) { om.value = ""; om.focus(); } } } });
      return h("fieldset", null, h("legend", { id: "trip-h" }, "How long is the trip?"),
        lead,
        h("p", { class: "hint" }, "Check your trip in Google Maps for race morning, then pick the time it shows. Your plan will say \"Trip time from Maps, entered by you.\""),
        h("div", { class: "maps" }, h("a", { class: "btn sec2", href: l.google, rel: "noreferrer", target: "_blank" }, "Open Google Maps", tab()),
          h("a", { class: "btn sec2", href: l.apple, rel: "noreferrer", target: "_blank" }, "Open Apple Maps", tab())),
        h("p", { class: "hint" }, "Apple Maps may show today's traffic, not race morning's. Both apps see your starting point."),
        h("div", { id: "tt", class: "lbl" }, "Trip time Maps shows"),
        h("div", { role: "radiogroup", "aria-labelledby": "tt", class: "chips" }, CHIPS.map((c) => chip(c[0], c[1])), h("label", { class: "chip" }, other, "Other…")),
        h("label", { for: "om", class: "lbl" }, "Other: minutes"),
        h("input", { id: "om", type: "number", inputmode: "numeric", min: "1", max: "300", placeholder: "e.g. 50", autocomplete: "off", value: st.other && st.manual ? String(st.manual) : "",
          on: { input: (e) => {
            st.other = true; st.manual = plan.validTripInput(e.target.value);
            document.querySelectorAll("input[name=tt]").forEach((r, i, all) => { r.checked = i === all.length - 1; });
          } } }));
    }

    function weatherEl(d) {
      const sec = h("section", { "aria-labelledby": "wx", hidden: true }, h("h2", { id: "wx" }, "Race-day weather"));
      const put = (...kids) => { sec.appendChild(h("div", { class: "wxb" }, kids)); sec.hidden = false; };
      const alertLine = (text) => h("p", { class: "err", role: "alert" }, errIcon(), text);
      const unavailable = () => put(alertLine("The forecast isn't available right now. Try again later."));
      // States board: "Forecast opens Jan 3. Usually 6\u00b0C and often wet in early January." (usually: the long-term average, if it loads)
      const notOpen = (opens) => {
        const base = "Forecast opens " + core.fmtMonthDay(opens) + ".";
        const txt = h("span", null, base);
        put(alertLine(txt));
        if (W && race.start_coords) {
          W.load(race).then((sum) => {
            const u = W.previewUsually(sum, race.date);
            if (u && txt.isConnected) txt.textContent = base + " " + u.charAt(0).toUpperCase() + u.slice(1) + ".";
          }).catch(() => { /* the line stays as it is */ });
        }
      };
      const show = (f) => {
        const wb = plan.weatherBlock(race, d, f);
        sec.firstChild.replaceWith(h("div", { class: "wxh" }, h("h2", { id: "wx" }, "Race-day weather"), h("span", { class: "hint" }, wb.atStart)));
        // Board PlanResult: a rain icon beside the headline when the forecast is wet (the only icon the boards show).
        const wet = /rain|shower|drizzle/i.test(wb.headline);
        const icon = wet ? svg("svg", { width: 40, height: 40, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "aria-hidden": "true" },
          svg("g", { class: "cloud" }, svg("path", { d: "M7 15a4 4 0 1 1 .9-7.9A5 5 0 0 1 17.5 9 3.5 3.5 0 0 1 17 16H7z" })),
          svg("path", { class: "drop d1", d: "M9 18l-1 2" }), svg("path", { class: "drop d2", d: "M13 18l-1 2" }), svg("path", { class: "drop d3", d: "M17 18l-1 2" })) : null;
        put(h("div", { class: "wxm" }, icon, h("div", { class: "wxt" }, h("p", { class: "big" }, wb.headline), wb.detail ? h("p", { class: "hint" }, wb.detail) : null)),
          wb.tips.length ? h("ul", { class: "tips" }, wb.tips.map((x) => h("li", null, typeof x === "string" ? x : [h("strong", null, x.title), " " + x.text]))) : null,
          h("p", { class: "hint" }, wb.source));
      };
      if (!W || !race.start_coords || startMin() === null) { unavailable(); return sec; }
      if (core.todayPacific() < core.forecastOpens(race)) { notOpen(core.forecastOpens(race)); return sec; }
      W.forecastFor(race, startMin()).then((r) => {
        if (r.kind === "ok") show(r.f); else if (r.kind === "outside") notOpen(r.opensOn); else unavailable();
      }).catch(unavailable);
      return sec;
    }

    // ---------- plan page ----------
    const TLID = () => (desk() ? "tl" : "timeline"); // boards: the heading carries the id (PlanResult "timeline", DPlan "tl")
    const toTimeline = (e) => { e.preventDefault(); const t = document.getElementById(TLID()); if (t) t.focus(); };
    // The snapshot card's content for a built plan (all boards).
    function snapBody(R) {
      const { p, trip } = R, g = trip.source === "google";
      return [h("p", { class: "big" }, p.leaveHeadline), h("p", { class: "plain" }, p.arriveLine),
        h("p", { class: "hint brk" + (g ? " gtrip" : "") }, p.summaryLine + " ", h("a", { href: desk() ? "#main" : "#/plan/" + race.id, on: { click: (e) => {
          e.preventDefault();
          if (desk()) { const sv = document.getElementById("s"); if (sv) sv.focus(); return; }
          st.result = false; st.trip = null; redraw();
        } } }, "Change")),
        h("p", { class: "hint" }, "We don't save your plan or your leave time. ", h("em", null, "Share it, Save it as a PDF, or screenshot it.")),
        h("a", { class: "tll", href: "#" + TLID(), on: { click: toTimeline } }, "See your full timeline ↓")];
    }
    function timelineEl(R) {
      const { p, l, trip, mode, stop } = R;
      // R90: text carrying the Google trip time gets "gtrip", hidden when printing (a runner's own entered time stays).
      const g = trip.source === "google";
      const gSub = (r) => g && (r.title === "Leave" || r.mapsMode === null && /^(Bus |Get off near )/.test(r.title));
      // Board: warm-coloured lines for the Sunday-service and pickup-not-announced notes; the last row (race start) is bold and accent.
      const isWarn = (x) => /^(Sunday service runs|Pickup time not announced)/.test(x);
      const d = desk();
      const dirLink = (r) => (d
        ? h("a", { href: l.google, rel: "noreferrer", target: "_blank" }, plan.dirLabel(r.mapsMode) + " in Google Maps\u00a0›", h("span", { class: "vh" }, " (opens in a new tab)"))
        : h("a", { href: l.google, rel: "noopener noreferrer", target: "_blank" }, plan.dirLabel(r.mapsMode) + " in Google Maps ›"));
      const rowEl = (r) => {
        const subs = r.sub.map((x) => h("span", { class: "hint" + (isWarn(x) ? " w" : "") + (gSub(r) ? " gtrip" : "") }, x));
        const link = r.mapsMode ? dirLink(r) : null;
        // Phone boards: the link ends the line of text. Desktop board: it stands under the text.
        if (link && subs.length && !d) subs[subs.length - 1].append(" ", link);
        return h("li", { class: "trow step" + (g && /^(Bus |Get off near )/.test(r.title) ? " gtrip" : "") + (r.title === "Race starts" ? " go" : "") }, h("span", { class: "tt t" }, r.time),
          h("span", { class: "tb d" }, h("strong", null, r.title), subs, d || !subs.length ? link : null));
      };
      const credit = trip.source === "google" ? (mode === "transit" && trip.transit ? "Trip and transit times from Google Maps." : "Trip times from Google Maps.") : "Trip time from Maps, entered by you.";
      const id = TLID();
      return h("section", { class: "tlc", "aria-labelledby": id }, h("h2", { id, tabindex: "-1" }, "Your timeline"),
        p.beforeRaceDay ? h("div", { class: "pre" }, h("h3", null, "Before race day"), h("p", { class: "plain" }, p.beforeRaceDay)) : null,
        h("ol", { class: "tl" }, p.rows.map(rowEl)),
        h("div", { class: "tln" }, h("p", { class: "hint" }, "Times are suggestions, not part of the organizer's schedules."),
          h("p", { class: "hint" }, credit, stop && stop.osm && stop.hours ? [" Caf\u00e9 hours from ", OSM(), "."] : null)));
    }
    // Phone: the plan is a page of its own (boards PlanResult, PlanTransit, PlanActive).
    function resultView() {
      const R = st.res, d = R.d;
      return h("div", { class: "race plan" },
        h("a", { class: "back", href: "#/plan/" + race.id, on: { click: (e) => { e.preventDefault(); st.result = false; st.trip = null; st.err = null; redraw(); } } }, "‹ Edit my answers"),
        h("div", { class: "title res" }, h("span", { class: "eyebrow" }, core.fmtFull(race.date)), h("h1", { id: "h1", tabindex: "-1" }, "Your race plan"),
          h("p", { class: "sub" }, race.name + " · starts " + d.start_time)),
        h("div", { class: "pcol" },
          h("section", { class: "snap", "aria-labelledby": "snap" }, h("h2", { id: "snap" }, "Race-day snapshot"), snapBody(R)),
          h("div", { class: "pbody" }, timelineEl(R), weatherEl(d))));
    }

    // Cafés near the start (Overpass) and the race-day forecast (Environment Canada) are fetched in this browser when the page
    // opens, held in memory only. A failure leaves the page working: the runner can still type their own stop.
    if (cafeApi && race.start_coords) {
      cafeApi.load(race).then((list) => { st.cafes = { state: list.length ? "ok" : "empty", list }; fillStops(); })
        .catch(() => { st.cafes = { state: "failed", list: [] }; fillStops(); });
    } else if (cafeApi) { st.cafes = { state: "failed", list: [] }; }
    if (W && race.start_coords && core.parseClock(race.distances[0].start_time) !== null && core.todayPacific() >= core.forecastOpens(race)) {
      W.forecastFor(race, core.parseClock(race.distances[0].start_time)).catch(() => { /* asked again when the plan is shown */ });
    } else if (W && race.start_coords) {
      W.load(race).catch(() => { /* the plan page's "usually" line is left out */ }); // kept in memory for the not-open line
    }
    redraw();
  };
})();
