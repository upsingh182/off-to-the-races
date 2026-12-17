// Off to the Races: planner and plan page (PR4; boards Plan, PlanResult, PlanActive, PlanTransit, States).
// Everything the runner types stays in this page's memory: no storage, no URL, no share, no log. The address leaves the
// device only (a) in the one trip-time request when they tap Finalize, and (b) in the Google Maps links they tap.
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
  // U's placeholder wording (one constant): shown instead of the planner form for a race with no start coordinates.
  const NO_TRIP_TIMES_LINE = "Trip times aren't available for this race yet.";
  // Hand-offs that send the runner to Google Maps for the trip time (the warm box and the "How long is the trip?" block).
  const MANUAL = ["daily", "overnight", "paused", "limit", "region"];

  window.OTR.views = window.OTR.views || {};
  window.OTR.views.plan = function (race, ctx) {
    const { render, h, core } = ctx;
    const desk = ctx.desk || (() => false);
    const plan = window.OTR.plan, tripApi = window.OTR.trip, cafeApi = window.OTR.cafes, W = window.OTR.weather, svg = window.OTR.dom.s;
    const dest = core.startArea(race) + ", BC";
    const COPY = cafeApi.COPY; // the owner's words live in lib/cafes.js, one constant each
    // In-memory only. Replaced every time the page opens.
    const st = { dist: race.distances[0].key, address: "", mode: "drive", stop: null, own: false, trip: null, handoff: null, manual: null, other: false,
      cafe: { state: "idle", places: [], dist: null }, pick: null, busy: false, err: null, errStart: null, errTime: false, noStart: false, changed: false, drawn: false, res: null, note: null, token: null, result: null };
    const errIcon = () => svg("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      svg("circle", { cx: 12, cy: 12, r: 9 }), svg("path", { d: "M12 7v6M12 16v1" }));
    const startMin = () => core.parseClock(distance().start_time);
    const distance = () => race.distances.find((d) => d.key === st.dist) || race.distances[0];

    // Come-back time per States board: daily cap and kill switch say 12:00 AM; the 1-5 AM pause says 5:00 AM.
    const comeBack = () => (st.handoff === "overnight" ? "5:00 AM" : "12:00 AM");
    const mapsLinks = () => ({
      google: plan.mapsUrl({ mode: st.mode, from: st.address.trim(), destination: dest, stop: st.stop && st.stop.lat != null ? st.stop : null }),
      // L1-L4: the runner's own "Open this trip in Google Maps" link for a picked café: place ID only from Places, our start-area text, and the runner's starting point (their own tap).
      cafe: st.pick && st.mode !== "transit" && window.OTR.share ? window.OTR.share.mapsTripRunnerUrl({ destination: dest, area: dest, placeId: st.pick.id, mode: st.mode, origin: st.address.trim() }) : null,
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
      const view = !race.start_coords ? noTripView() : d ? deskView() : st.result ? resultView() : formView();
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
    async function humanToken(box, action) {
      const t = await loadTurnstile();
      const ms = window.OTR_TEST_TURNSTILE_MS > 0 ? window.OTR_TEST_TURNSTILE_MS : 60000;
      return new Promise((resolve, reject) => {
        let id = null, done = false, timer = null;
        const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { if (id !== null) t.remove(id); } catch (e) { /* widget already gone */ } fn(v); };
        const cfg = { sitekey: SITE_KEY, action: "trip-time", callback: (tok) => finish(resolve, tok),
          "error-callback": () => finish(reject, new Error("check failed")), "expired-callback": () => finish(reject, new Error("expired")) };
        if (action) cfg.action = action; // the café search asks for its own action ("cafes"); the server checks it
        id = t.render(box, cfg);
        timer = setTimeout(() => finish(reject, new Error("timeout")), ms);
      });
    }

    // ---------- Finalize ----------
    const tooFar = () => st.mode === "transit" && core.todayPacific() < plan.transitOpens(race.date);
    function showResult() {
      const p = plan.buildPlan(planInput());
      // The plan is kept as it was built, so a later change of mode on the desktop page cannot mix two plans (board DPlan: "changed").
      st.res = { p, l: mapsLinks(), d: distance(), mode: st.mode, trip: st.trip, stop: st.stop,
        pick: st.mode !== "transit" && st.pick ? { id: st.pick.id, name: st.pick.name, attributions: st.pick.attributions } : null }; // in memory only (S4)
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
      // C10: a European time zone on this device shows the "region" hand-off box and sends nothing (no human check, no request).
      if (tripApi.inEuropeZone(tripApi.browserZone())) { st.handoff = "region"; st.err = null; return redraw(); }
      st.busy = true; redraw();
      const box = document.getElementById("human");
      let out;
      try {
        const token = await humanToken(box);
        out = await tripApi.requestTrip({ address: st.address, mode: st.mode, race: race.id, distance: st.dist, token,
          stop: st.mode !== "transit" && st.stop && st.stop.lat != null ? st.stop : null,
          placeId: st.mode !== "transit" && st.pick ? st.pick.id : null }); // S2: the picked café goes as its place ID only
      } catch (e) { out = { kind: "handoff", reason: "verify-ui" }; }
      st.busy = false;
      if (out.kind === "ok") {
        st.trip = { minutes: out.minutes, source: "google", transit: st.mode === "transit" ? { walkToStop: out.walkToStop, busMinutes: out.busMinutes, walkToStart: out.walkToStart,
          line: out.line, fromStop: out.fromStop, toStop: out.toStop, departAt: out.departAt, arriveAt: out.arriveAt, agencies: out.agencies || [] } : null };
        st.handoff = null; return showResult();
      }
      // Each answer shows its own States line. Only the pause and cap answers send the runner to Google Maps.
      st.handoff = MANUAL.indexOf(out.reason) >= 0 ? out.reason : null;
      if (out.reason === "unavailable") st.err = { text: TXT.lookupFailed };
      if (out.reason === "ferry") st.err = { text: TXT.ferry };
      if (out.reason === "notfound") st.errStart = TXT.startNotFound;
      if (out.reason === "verify" || out.reason === "verify-ui") st.err = { text: TXT.human, hc: true };
      redraw();
    }
    const planInput = () => ({ race, distanceKey: st.dist, mode: st.mode, tripMinutes: st.trip.minutes, transit: st.trip.transit || undefined,
      stop: st.mode === "transit" ? null : st.pick ? { anon: true, name: "", title: COPY.stopTitle } // S3: the café's name stays out of our own rows and sentences
        : st.stop && st.stop.name ? { name: st.stop.name, hours: plan.openLine(st.stop.hours, race.date) } : null });

    // ---------- form ----------
    function formEl() {
      const l = mapsLinks();
      const distSel = h("select", { id: "d", on: { change: (e) => { st.dist = e.target.value; st.pick = null; if (st.cafe.state !== "idle") { st.cafe = { state: "idle", places: [], dist: null }; fillCafe(); } } } },
        race.distances.map((d) => h("option", { value: d.key }, d.label + (d.start_time ? " · starts " + d.start_time : ""))));
      distSel.value = st.dist;
      const modes = h("div", { role: "radiogroup", "aria-labelledby": "mode", class: "segs" },
        Object.keys(LABELS).map((k) => h("label", { class: "seg" + (st.mode === k ? " on" : "") },
          h("input", { class: "vh", type: "radio", name: "m", value: k, checked: st.mode === k,
            on: { change: () => { st.mode = k; if (k === "transit") { st.stop = null; st.pick = null; } if (st.result) st.changed = true; redraw(); } } }), LABELS[k])));
      const manual = MANUAL.indexOf(st.handoff) >= 0;
      return h("form", { class: "pform", on: { submit: (e) => { e.preventDefault(); st.finFocus = true; finalize(); } } },
        h("fieldset", null, h("legend", null, "Your distance"), h("label", { for: "d", class: "vh" }, "Distance"), distSel),
        h("fieldset", null, h("label", { for: "s", class: "lbl lg" }, "Where are you starting from?"),
          h("input", { id: "s", type: "text", placeholder: "Address, neighbourhood or postal code", autocomplete: "off", maxlength: "200", value: st.address,
            "aria-describedby": "s-help s-hint s-err", "aria-invalid": st.errStart ? "true" : "false", on: { input: (e) => { st.address = e.target.value; } } }),
          st.errStart ? h("p", { id: "s-err", class: "err serr", role: "alert" }, errIcon(), st.errStart) : null,
          h("p", { id: "s-help", class: "hint" }, "A nearby intersection or neighbourhood works too."),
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
        // Consent notice (LEG-4 F2, ToS 4.4(c)(iii)): U's exact words, shown above the button every time it is shown.
        h("p", { id: "consent", class: "hint consent" }, "Hitting 'Finalize' sends your starting point to Google Maps once to work out your trip times."),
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
    const noTripView = () => h("div", { class: "race plan" }, backEl(), h("p", { class: "plain notrip", role: "status" }, NO_TRIP_TIMES_LINE));
    function formView() {
      return h("div", { class: "race plan" }, backEl(), titleEl(), h("div", { class: "pgrid" }, formEl()), busyStatus());
    }

    // ---------- desktop: the form stays on the left, the snapshot, timeline and weather on the right (board DPlan) ----------
    function panelState() {
      if (st.busy) return "updating";
      if (st.result && st.res) return st.changed ? "changed" : "ready";
      if (st.errStart) return "error";
      if (st.handoff === "region") return "empty"; // Europe: no "paused" message, the manual box on the left is the hand-off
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
        trip: { source: "changed", transit: false } }; // not a Google answer: the rows here use no Google trip time, so no Google Maps credit (LEG-3 C1)
    }
    // The "Share or save" block, under the weather (phone result page and desktop ready panel).
    function shareBlock(R) {
      return window.OTR && window.OTR.shareUi ? window.OTR.shareUi.entryBlock(race, { raceId: race.id, mode: st.mode, distanceKey: st.dist, cafeId: null }, { cafe: null, placeId: R.pick ? R.pick.id : undefined }) : null;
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
            shown ? h("div", { class: "pbody" }, timelineEl(ps === "changed" ? changedRes(R) : R), weatherEl(R.d), ps === "ready" ? shareBlock(R) : null) : null)));
    }

    // ---------- cafés near the start (Google Places; Legal Dec 15, 2026) ----------
    // Shown above the trip card, inside the stop block. Nothing is asked of Google until the runner taps "Show cafés" (C1); the answer is
    // held in this page's memory only (C13). Every place Google returned is listed in Google's order, with our own label for the race's start
    // time (C4, C5, C7). Google's text goes in as text nodes only. A place is information with a link to Google Maps: it is not picked as a stop,
    // so no Google café reaches the plan rows, the share link or the calendar file.
    const ui = { cafe: null, own: null };
    const fallbackLink = () => h("a", { class: "cfall", href: cafeApi.fallbackUrl(dest.replace(/, BC$/, "")), rel: "noopener noreferrer", target: "_blank" },
      "Search coffee and breakfast near the start in Google Maps \u203a");
    const startOf = (key) => { const d = race.distances.find((x) => x.key === key); return d ? d.start_time : ""; };
    // The Google credit (Legal panel-subtle ruling, board r6): one item per line. [order line, list panel only] / "Places from [logo]" (nowrap pair) /
    // "Google Maps and {provider}" (only when Google returns attributions; translate="no"; provider linked when Google gives a link).
    function providerNames(lists) {
      const seen = [], names = [];
      for (const list of lists) for (const a of list) {
        const k = a.name + "|" + (a.uri || "");
        if (seen.indexOf(k) >= 0) continue;
        seen.push(k);
        if (names.length) names.push(", ");
        names.push(a.uri ? h("a", { class: "agency", href: a.uri, target: "_blank", rel: "noopener noreferrer" }, a.name) : a.name);
      }
      return names;
    }
    function creditFor(lists, order) {
      const names = providerNames(lists);
      return h("div", { class: "attr cred" }, order ? h("span", { class: "crank" }, COPY.orderLine) : null,
        h("span", { class: "pair" }, COPY.creditLead, gmpAttr()),
        names.length ? h("span", null, h("span", { class: "gmt", translate: "no" }, "Google Maps"), COPY.creditAnd, names) : null);
    }
    const cafeAttr = (places, order) => creditFor(places.map((p) => p.attributions), order);
    function cafeRow(p, start, idx) {
      const label = h("span", { class: "clab " + p.state }, cafeApi.hoursLabel(p.state, start, p.hoursKind));
      const hours = p.hours ? h("details", { class: "chrs" }, h("summary", null, "Hours from Google Maps"), h("ul", null, p.hours.map((l) => h("li", null, l)))) : null;
      // S7: every place can be picked, closed ones too; nothing is picked until the runner taps, and no place is marked "best" or "recommended".
      const on = !!st.pick && st.pick.id === p.id;
      const pickBtn = h("button", { type: "button", class: "btn sec2 cpick", id: "cpick-" + idx, "aria-pressed": on ? "true" : "false", on: { click: () => pickCafe(p, idx) } },
        on ? COPY.pickedLabel : COPY.pickLabel);
      return h("li", { class: "cp" }, h("a", { class: "cpn", href: p.mapsUri, rel: "noopener noreferrer", target: "_blank" }, p.name),
        p.address ? h("span", { class: "hint" }, p.address) : null, label, hours, pickBtn);
    }
    // The pick lives in this page's memory only (S4): nothing stored, no URL, no log. Picking a café clears a typed stop and the other way round (S8).
    function pickCafe(p, idx) {
      if (st.pick && st.pick.id === p.id) st.pick = null;
      else {
        st.pick = { id: p.id, name: p.name, attributions: p.attributions, dist: st.cafe.dist };
        st.stop = null; st.own = false; st.note = null;
        const own = document.getElementById("cs");
        if (own) own.value = "";
      }
      fillCafe();
      const b = document.getElementById("cpick-" + idx);
      if (b) b.focus();
    }
    function cafeKids() {
      const c = st.cafe;
      if (!cafeApi || !cafeApi.canSearch(race, distance())) return [fallbackLink()];
      if (c.state === "idle") return [h("button", { type: "button", id: "cafe-go", class: "btn sec2", on: { click: showCafes } }, COPY.showLabel)];
      if (c.state === "busy") return [h("button", { type: "button", id: "cafe-go", class: "btn sec2", disabled: true }, COPY.showLabel), h("p", { class: "hint load", role: "status" }, COPY.loadingText)];
      if (c.state === "fallback") return [h("p", { class: "plain", role: "status" }, "Caf\u00e9s aren't available right now."), fallbackLink()];
      const start = startOf(c.dist);
      if (c.state === "empty") return [h("div", { class: "gpanel cpanel" }, h("p", { class: "plain cnone", role: "status" }, "No caf\u00e9s found near the start."), cafeAttr([], false)), fallbackLink()];
      return [h("div", { class: "gpanel cpanel" }, h("ol", { class: "cpl" }, c.places.map((p, i) => cafeRow(p, start, i))),
        cafeAttr(c.places, true))];
    }
    function fillCafe() {
      const u = ui.cafe;
      if (u && u.body.isConnected) u.body.replaceChildren(...cafeKids());
      if (ui.own) ui.own.textContent = st.cafe.state === "fallback" ? COPY.ownLabelUnavailable : COPY.ownLabel; // board r6: own-stop label in the unavailable state
    }
    async function showCafes() {
      if (st.cafe.state === "busy") return;
      const dist = st.dist, base = { race: race.id, distance: dist };
      st.cafe = { state: "busy", places: [], dist };
      fillCafe();
      let out = await cafeApi.requestCafes(base);
      // The server answers "check" only when cafés are on and nothing is blocking: the human check loads then and not before (C20).
      if (out.kind === "check") {
        try {
          const token = await humanToken(document.getElementById("chuman"), "cafes");
          out = await cafeApi.requestCafes(Object.assign({ token }, base));
        } catch (e) { out = { kind: "handoff", reason: "verify" }; }
      }
      if (st.cafe.state !== "busy" || st.cafe.dist !== dist) return; // the runner changed the distance meanwhile
      st.cafe = out.kind === "ok" ? { state: out.places.length ? "ok" : "empty", places: out.places, dist } : { state: "fallback", places: [], dist };
      fillCafe();
    }
    function cafeBox() {
      const u = ui.cafe = { body: h("div", { class: "cbody" }) };
      const box = h("div", { class: "cafebox" }, u.body, h("div", { id: "chuman", class: "human" })); // board r6: no heading; the legend above starts the section
      u.body.replaceChildren(...cafeKids()); // not attached yet, so fillCafe() would skip it
      return box;
    }

    // ---------- the runner's own stop ----------
    function stopBlock() {
      return h("fieldset", null, h("legend", null, "Stop for coffee or breakfast? ", h("span", { class: "muted" }, "(optional)")),
        h("p", { class: "hint" }, "A stop adds 30 minutes since caf\u00e9s near start get busy on race days."),
        cafeBox(),
        (ui.own = h("label", { for: "cs", class: "lbl" }, st.cafe.state === "fallback" ? COPY.ownLabelUnavailable : COPY.ownLabel)),
        h("input", { id: "cs", type: "text", placeholder: "Caf\u00e9 name or address", autocomplete: "off", maxlength: "100", value: st.own && st.stop ? st.stop.name : "",
          on: { input: (e) => { const v = e.target.value.replace(/\s+/g, " ").trim(); st.stop = v ? { name: v } : null; st.own = !!v; st.note = null;
          if (v && st.pick) { st.pick = null; fillCafe(); } } } })); // a typed stop and a picked café are mutually exclusive (S8)
    }

    function transitFar() {
      const t = plan.transitText(race.date), cut = t.indexOf(". ") + 1;
      return h("p", { class: "plain boxp" }, h("strong", null, t.slice(0, cut)), t.slice(cut));
    }
    function manualBlock(l) {
      const reason = st.handoff;
      // States board: the daily-limit line is an error line with the icon; the paused lines sit in the warm box.
      // "region" (the visitor is in Europe, so no trip time is requested from Google): the box keeps its Google Maps button, chips and hint
      // and drops the lead line, because "come back at ..." and the daily-limit line would not be true for this visitor. No new words.
      const lead = reason === "region" ? null : reason === "limit"
        ? h("p", { class: "err", role: "alert" }, errIcon(), "You've used today's 10 trip plans on this internet connection. If you share Wi-Fi or a phone network, others' plans count too. They're back at 12:00 AM Pacific Time. You can still pick a trip time from Google Maps.")
        : warnLine();
      const tab = () => (desk() ? h("span", { class: "vh" }, " (opens in a new tab)") : null); // board DPlan
      const chip = (m, label) => h("label", { class: "chip" },
        h("input", { class: "vh", type: "radio", name: "tt", checked: st.manual === m && !st.other, on: { change: () => { st.manual = m; st.other = false; const om = document.getElementById("om"); if (om) om.value = ""; } } }), label);
      const other = h("input", { class: "vh", type: "radio", name: "tt", checked: st.other,
        on: { change: () => { st.other = true; st.manual = null; const om = document.getElementById("om"); if (om) { om.value = ""; om.focus(); } } } });
      return h("fieldset", null, h("legend", { id: "trip-h" }, "How long is the trip?"),
        lead,
        h("p", { class: "hint" }, "Check your trip in Google Maps for race morning, then pick the time it shows. Your plan will say \"Trip time from Maps, entered by you.\""),
        h("div", { class: "maps" }, h("a", { class: "btn sec2", href: l.google, rel: "noreferrer", target: "_blank" }, "Open Google Maps", tab()),),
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
      const put = (...kids) => {
        sec.appendChild(h("div", { class: "wxb" }, kids)); sec.hidden = false;
        // The OSM credit (ODbL, LEG-4 F8 part 4) is not repeated here: weatherEl is only ever drawn beside timelineEl, whose sources footer always carries the linked credit.
      };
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
          h("p", { class: "hint" }, wb.updatedNote),
          h("p", { class: "hint tipsnote" }, wb.tipsNote),
          h("p", { class: "hint" }, core.creditNodes(h, wb.source)));
      };
      if (!W || !race.start_coords || startMin() === null) { unavailable(); return sec; }
      if (core.todayPacific() < core.forecastOpens(race)) { notOpen(core.forecastOpens(race)); return sec; }
      W.forecastFor(race, startMin()).then((r) => {
        if (r.kind === "ok") show(r.f); else if (r.kind === "outside") notOpen(r.opensOn); else unavailable();
      }).catch(unavailable);
      return sec;
    }

    // ---------- plan page ----------
    // The attribution for Google Maps content: Google's own logo files, unmodified (img/, sha256 pinned by a test). The grey file shows on
    // light, the white file on dark (styles.css .gmp-logo). Height 18 px, width follows from the file's own ratio (98 x 18), clear space
    // 10 px left, right and top and 5 px below, on a plain solid background; alt text "Google Maps" (LEG-4 section 3, Routes policies).
    const gmpAttr = () => h("span", { class: "gmp-attr" },
      h("img", { class: "gmp-logo gl", src: "/img/GoogleMaps_Logo_Gray.svg", alt: "Google Maps", width: "98", height: "18" }),
      h("img", { class: "gmp-logo gd", src: "/img/GoogleMaps_Logo_White.svg", alt: "Google Maps", width: "98", height: "18" }));
    const OUR_SUB = /^(From the published Sunday schedule\.|Sunday service runs less often\.)/;
    const GOOGLE_ROW = /^(Leave$|Bus |Get off near )/;
    const TLID = () => (desk() ? "tl" : "timeline"); // boards: the heading carries the id (PlanResult "timeline", DPlan "tl")
    const toTimeline = (e) => { e.preventDefault(); const t = document.getElementById(TLID()); if (t) t.focus(); };
    // The snapshot card's content for a built plan (all boards).
    function snapBody(R) {
      const { p, trip } = R, g = trip.source === "google";
      const big = h("p", { class: "big" }, p.leaveHeadline);
      const summary = h("p", { class: "hint brk" + (g ? " gtrip" : "") }, p.summaryLine + " ", h("a", { href: desk() ? "#main" : "#/plan/" + race.id, on: { click: (e) => {
        e.preventDefault();
        if (desk()) { const sv = document.getElementById("s"); if (sv) sv.focus(); return; }
        st.result = false; st.trip = null; redraw();
      } } }, "Change"));
      const arrive = h("p", { class: "plain" }, p.arriveLine);
      // C2 (option B): when the trip time came from Google, the leave time and the trip line (Google's content) and the logo credit are one panel;
      // our own arrival line stays outside it. Gap 1 (Legal LEG-2026-12-11-7): the credit has the same words as the timeline credit.
      // Nothing for entered or changed plans: no panel, no logo.
      const lead = g
        ? [h("div", { class: "gpanel" }, h("div", { class: "sgl" }, big, summary),
          h("div", { class: "attr snapcredit" }, R.mode === "transit" && trip.transit ? "Trip and transit times from " : "Trip times from ", gmpAttr())), arrive]
        : [big, arrive, summary];
      return lead.concat([
        h("p", { class: "hint" }, "We don't save your plan or your leave time. ", h("em", null, "Share it, Save it as a PDF, or screenshot it.")),
        h("a", { class: "tll", href: "#" + TLID(), on: { click: toTimeline } }, "See your full timeline ↓")]);
    }
    function timelineEl(R) {
      const { p, l, trip, mode, stop } = R;
      // S3: the picked café's name shows here and nowhere else in the plan: inside its own Google panel with the Google credit, right under our "Stop (30 min)" row. Hidden when printing (S4).
      const cafeNameRow = (pk) => h("li", { class: "step gnotes cstop" }, h("span", { class: "t" }),
        h("span", { class: "d" }, h("div", { class: "gpanel cstopp" }, h("p", { class: "cstopn" }, pk.name), creditFor([pk.attributions || []], false))));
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
        // C2 (Legal condition 4): our own sub-lines of a Google row (the Sunday schedule note and warning) are not Google content, so they are not
        // rendered in the row; panelRows puts them right after the panel. Same classes as before, and no gtrip: that mark is for Google text only.
        const ours = (x) => isGoogleRow(r) && OUR_SUB.test(x);
        const subs = r.sub.filter((x) => !ours(x)).map((x) => h("span", { class: "hint" + (isWarn(x) ? " w" : "") + (gSub(r) ? " gtrip" : "") }, x));
        // Transit agency attribution from Google (LEG-2 F4): "Bus by {agency}", each name linked when Google sent a plain https link.
        if (r.agencies && r.agencies.length) {
          const names = [];
          r.agencies.forEach((a, i) => {
            if (i) names.push(", ");
            names.push(a.uri ? h("a", { class: "agency", href: a.uri, target: "_blank", rel: "noopener noreferrer" }, a.name) : a.name);
          });
          subs.unshift(h("span", { class: "hint gtrip agencies" }, "Bus by ", names));
        }
        const link = r.mapsMode ? dirLink(r) : null;
        // Phone boards: the link ends the line of text. Desktop board: it stands under the text.
        if (link && subs.length && !d) subs[subs.length - 1].append(" ", link);
        return h("li", { class: "trow step" + (g && /^(Bus |Get off near )/.test(r.title) ? " gtrip" : "") + (r.title === "Race starts" ? " go" : "") }, h("span", { class: "tt t" }, r.time),
          h("span", { class: "tb d" }, h("strong", null, r.title), subs, d || !subs.length ? link : null));
      };
      // Google Maps attribution (LEG-2 F3; Routes policies, text form). The one place to swap for the Google Maps logo later: gmpAttr().
      const creditG = () => [mode === "transit" && trip.transit ? "Trip and transit times from " : "Trip times from ", gmpAttr()]; // fresh nodes for each panel
      const credit = trip.source === "changed" ? null : trip.source === "google" ? creditG() : "Trip time from Maps, entered by you.";
      const id = TLID();
      // C2 (option B): each run of consecutive Google rows (Leave, Bus, Get off) is one panel, with the logo credit as its last line; our rows
      // (At your stop, At the start area, Race starts and the rest) stay outside. A transit plan has two runs, split by our "At your stop" row.
      const isGoogleRow = (r) => g && GOOGLE_ROW.test(r.title);
      const panelRows = (rows, mk) => {
        const out = []; let run = [];
        const flush = () => { if (run.length) out.push(h("li", { class: "gpanel" }, h("ol", null, run.map(mk)), h("div", { class: "attr" }, creditG())));
          const notes = run.flatMap((r) => r.sub.filter((x) => OUR_SUB.test(x)).map((x) => h("span", { class: "hint" + (isWarn(x) ? " w" : "") }, x)));
          if (notes.length) out.push(h("li", { class: "step gnotes" }, h("span", { class: "t" }), h("span", { class: "d" }, notes))); // same grid as a row: empty time cell, text column
          run = []; };
        for (const r of rows) { if (isGoogleRow(r)) run.push(r); else { flush(); out.push(mk(r)); if (r.cafeStop && R.pick) out.push(cafeNameRow(R.pick)); } }
        flush();
        return out;
      };
      // Board r6: with a picked café the whole timeline sits in one plain outlined card. The sources footer closes every timeline, one source per line.
      const hasPick = !!(R.pick && p.rows.some((r) => r.cafeStop));
      const cafesShown = hasPick || st.cafe.state === "ok" || st.cafe.state === "empty";
      const cafeNames = hasPick ? providerNames([R.pick.attributions || []]) : providerNames(st.cafe.places.map((x) => x.attributions));
      const sources = h("div", { class: "tlsrc" },
        h("p", { class: "foot-note" }, core.creditNodes(h, "Weather forecast. " + core.ECCC_CREDIT)), // the weather credit exactly as shipped (lib/plan.js source), licence link included
        h("p", { class: "foot-note" }, COPY.footOsm, h("a", { class: "osm", href: core.OSM_COPYRIGHT_URL, target: "_blank", rel: "noopener noreferrer" }, "\u00a9 OpenStreetMap contributors")),
        cafesShown ? h("p", { class: "foot-note" }, COPY.footCafes, h("span", { class: "gmt", translate: "no" }, "Google Maps"), cafeNames.length ? [COPY.creditAnd, cafeNames] : null) : null);
      return h("section", { class: "tlc" + (hasPick ? " tlpick" : ""), "aria-labelledby": id }, h("h2", { id, tabindex: "-1" }, "Your timeline"),
        p.beforeRaceDay ? h("div", { class: "pre" }, h("h3", null, "Before race day"), h("p", { class: "plain" }, p.beforeRaceDay)) : null,
        h("ol", { class: "tl" }, panelRows(p.rows, rowEl)),
        h("div", { class: "tln" },
          R.pick && l.cafe ? h("p", { class: "hint cmaps" }, h("a", { href: l.cafe, rel: "noopener noreferrer", target: "_blank" }, COPY.mapsLinkText)) : null,
          h("p", { class: "hint" }, "Times are suggestions, not part of the organizer's schedules."),
          credit && !g ? h("p", { class: "hint" }, credit) : null),
        sources);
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
          h("div", { class: "pbody" }, timelineEl(R), weatherEl(d),
            // PR5 share hook: the "share your plan" block, under the weather.
            shareBlock(R))));
    }

    // The race-day forecast (Environment Canada) is fetched in this browser when the page opens, held in memory only.
    if (W && race.start_coords && core.parseClock(race.distances[0].start_time) !== null && core.todayPacific() >= core.forecastOpens(race)) {
      W.forecastFor(race, core.parseClock(race.distances[0].start_time)).catch(() => { /* asked again when the plan is shown */ });
    } else if (W && race.start_coords) {
      W.load(race).catch(() => { /* the plan page's "usually" line is left out */ }); // kept in memory for the not-open line
    }
    redraw();
  };
})();
