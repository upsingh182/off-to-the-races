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

  window.OTR.views = window.OTR.views || {};
  window.OTR.views.plan = function (race, ctx) {
    const { render, h, core } = ctx;
    const plan = window.OTR.plan, tripApi = window.OTR.trip, W = window.OTR.weather, svg = window.OTR.dom.s;
    const dest = core.startArea(race) + ", BC";
    // In-memory only. Replaced every time the page opens.
    const st = { dist: race.distances[0].key, address: "", mode: "drive", stop: null, own: false, trip: null, handoff: null, manual: null, other: false,
      busy: false, err: null, note: null, token: null, result: null };
    const errIcon = () => svg("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true" },
      svg("circle", { cx: 12, cy: 12, r: 9 }), svg("path", { d: "M12 7v6M12 16v1" }));
    const startMin = () => core.parseClock(distance().start_time);
    const distance = () => race.distances.find((d) => d.key === st.dist) || race.distances[0];

    // Come-back time per States board: daily cap and kill switch say 12:00 AM; the 1-5 AM pause says 5:00 AM.
    const comeBack = () => (st.handoff === "overnight" ? "5:00 AM" : "12:00 AM");
    const mapsLinks = () => ({
      google: plan.mapsUrl({ mode: st.mode, from: st.address.trim(), destination: dest, stop: st.stop && st.stop.lat != null ? st.stop : null }),
    });

    function show(view, title) { render(view, { title, focus: "h1", moveFocus: true }); }
    const redraw = () => show(st.result ? resultView() : formView(), (st.result ? "Your race plan" : "Plan your race") + " · Off to the Races");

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
    function showResult() {
      const p = plan.buildPlan(planInput());
      st.note = null; st.result = true; return redraw();
    }
    async function finalize() {
      st.err = null; st.note = null;
      if (tooFar()) return redraw();
      const addr = tripApi.cleanAddress(st.address);
      const auto = !st.handoff;
      if (!addr) { st.err = "Add a starting point so we can work out your trip."; return redraw(); }
      if (!auto) {
        if (!st.manual) { st.err = "Pick the trip time Google Maps shows so we can build your plan."; return redraw(); }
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
          line: out.line, fromStop: out.fromStop, toStop: out.toStop, departAt: out.departAt, arriveAt: out.arriveAt, agencies: out.agencies || [] } : null };
        st.handoff = null; return showResult();
      }
      st.handoff = out.reason;
      if (out.reason === "unavailable") st.err = "We couldn't get trip times just now. Check your connection and try again.";
      if (out.reason === "verify" || out.reason === "verify-ui") { st.handoff = null; st.err = "We couldn't check that you're human. Reload the page and try again."; }
      redraw();
    }
    const planInput = () => ({ race, distanceKey: st.dist, mode: st.mode, tripMinutes: st.trip.minutes, transit: st.trip.transit || undefined,
      stop: st.mode !== "transit" && st.stop && st.stop.name ? { name: st.stop.name, hours: plan.openLine(st.stop.hours, race.date) } : null });

    // ---------- form ----------
    function formView() {
      const l = mapsLinks();
      const multi = race.distances.length > 1;
      const distSel = h("select", { id: "d", on: { change: (e) => { st.dist = e.target.value; } } },
        race.distances.map((d) => h("option", { value: d.key }, d.label + " · starts " + d.start_time)));
      distSel.value = st.dist;
      const modes = h("div", { role: "radiogroup", "aria-labelledby": "mode", class: "segs" },
        Object.keys(LABELS).map((k) => h("label", { class: "seg" + (st.mode === k ? " on" : "") },
          h("input", { class: "vh", type: "radio", name: "m", value: k, checked: st.mode === k, on: { change: () => { st.mode = k; if (k === "transit") st.stop = null; redraw(); } } }), LABELS[k])));
      const manual = ["daily", "overnight", "paused", "limit", "unavailable"].indexOf(st.handoff) >= 0;
      return h("div", { class: "race plan" },
        h("a", { class: "back", href: "#/race/" + race.id }, "‹ " + race.name),
        h("div", { class: "title" }, h("h1", { id: "h1", tabindex: "-1" }, "Let's plan your race"),
          h("p", { class: "sub" }, "Add your starting point and we'll build your race-day plan from there:", h("br"), "When to warm up? When to get to the start line")),
        h("form", { class: "pform", on: { submit: (e) => { e.preventDefault(); finalize(); } } },
          h("fieldset", null, h("legend", null, "Your distance"), h("label", { for: "d", class: "vh" }, "Distance"), distSel, multi ? null : null),
          h("fieldset", null, h("label", { for: "s", class: "lbl" }, "Where are you starting from?"),
            h("input", { id: "s", type: "text", placeholder: "Address, neighbourhood or postal code", autocomplete: "off", maxlength: "200", value: st.address,
              "aria-describedby": "s-help", on: { input: (e) => { st.address = e.target.value; } } }),
            // LEG-4 F14: U's exact words, directly under the starting-point box.
            h("p", { id: "s-help", class: "hint" }, "A nearby intersection or neighbourhood works too."),
            h("p", { class: "hint" }, "Read our privacy notice ", h("a", { href: "privacy.html" }, "here"), ".")),
          h("fieldset", null, h("legend", { id: "mode" }, "How are you getting there?"), modes),
          st.mode === "transit" ? h("p", { class: "plain note" }, "Stops aren't offered with transit.") : stopBlock(),
          h("section", { "aria-labelledby": "trip-h" },
            tooFar() ? transitFar() : manual ? manualBlock(l) : h("div", { class: "trip" }, h("h2", { id: "trip-h" }, "Your race-day trip"),
              h("span", { class: "hint" }, "Tap Finalize my plan to calculate your travel time (tap again if your plans change)."),
              h("span", { class: "hint" }, EST[st.mode]), h("span", { class: "hint" }, "Trip time via Google Maps"))),
          h("div", { id: "human", class: "human" }),
          st.err ? h("p", { class: "err", role: "alert" }, errIcon(), st.err) : null,
          st.note ? h("p", { class: "plain", role: "alert" }, st.note) : null,
          // Consent notice (LEG-4 F2, ToS 4.4(c)(iii)): U's exact words, shown above the button every time it is shown.
          h("p", { id: "consent", class: "hint consent" }, "Hitting 'Finalize' sends your starting point to Google Maps once to work out your trip times."),
          h("button", { type: "submit", id: "fin", class: "btn pri", disabled: st.busy ? true : null }, st.busy ? "Checking…" : "Finalize my plan")));
    }

    // ---------- the runner's own stop ----------
    function stopBlock() {
      return h("fieldset", null, h("legend", null, "Stop for coffee or breakfast? ", h("span", { class: "muted" }, "(optional)")),
        h("p", { class: "hint" }, "A stop adds 30 minutes since cafés near start get busy on race days."),
        h("label", { for: "cs", class: "lbl" }, "Or add your own stop"),
        h("input", { id: "cs", type: "text", placeholder: "Café name or address", autocomplete: "off", maxlength: "100", value: st.own && st.stop ? st.stop.name : "",
          on: { input: (e) => { const v = e.target.value.replace(/\s+/g, " ").trim(); st.stop = v ? { name: v } : null; st.own = !!v; st.note = null; } } }));
    }

    function transitFar() {
      const t = plan.transitText(race.date), cut = t.indexOf(". ") + 1;
      return h("p", { class: "plain" }, h("strong", null, t.slice(0, cut)), t.slice(cut));
    }
    function manualBlock(l) {
      const reason = st.handoff;
      const lead = reason === "limit"
        ? "You've used today's 10 trip plans on this internet connection. If you share Wi-Fi or a phone network, others' plans count too. They're back at 12:00 AM Pacific Time. You can still pick a trip time from Google Maps."
        : h("span", null, h("strong", null, "Automatic trip times are paused."), " Come back at " + comeBack() + " Pacific Time.");
      const chip = (m, label) => h("label", { class: "chip" + (st.manual === m && !st.other ? " on" : "") },
        h("input", { class: "vh", type: "radio", name: "tt", checked: st.manual === m && !st.other, on: { change: () => { st.manual = m; st.other = false; redraw(); } } }), label);
      return h("fieldset", null, h("legend", { id: "trip-h" }, "How long is the trip?"),
        lead ? h("p", { class: "plain" }, lead) : null,
        h("p", { class: "hint" }, "Check your trip in Google Maps for race morning, then pick the time it shows. Your plan will say \"Trip time from Maps, entered by you.\""),
        h("div", { class: "maps" }, h("a", { class: "btn sec2", href: l.google, rel: "noopener noreferrer", target: "_blank" }, "Open Google Maps")),
        h("div", { id: "tt", class: "lbl" }, "Trip time Maps shows"),
        h("div", { role: "radiogroup", "aria-labelledby": "tt", class: "chips" }, CHIPS.map((c) => chip(c[0], c[1])),
          h("label", { class: "chip" + (st.other ? " on" : "") }, h("input", { class: "vh", type: "radio", name: "tt", checked: st.other, on: { change: () => { st.other = true; st.manual = null; redraw(); } } }), "Other…")),
        st.other ? h("div", null, h("label", { for: "om", class: "lbl" }, "Other: minutes"),
          h("input", { id: "om", type: "text", inputmode: "numeric", maxlength: "3", autocomplete: "off", value: st.manual || "",
            on: { input: (e) => { st.manual = plan.validTripInput(e.target.value); } } })) : null);
    }

    function weatherEl(d) {
      const sec = h("section", { "aria-labelledby": "wx", hidden: true }, h("h2", { id: "wx" }, "Race-day weather"));
      const put = (...kids) => {
        sec.appendChild(h("div", null, kids)); sec.hidden = false;
        if (race.start_coords && !sec.querySelector(".osmc")) sec.appendChild(h("p", { class: "hint osmc" }, core.osmCreditNodes(h))); // OSM credit (ODbL), LEG-4 F8 part 4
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
        put(h("p", { class: "big" }, wb.headline), wb.detail ? h("p", { class: "hint" }, wb.detail) : null,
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
    function resultView() {
      const p = plan.buildPlan(planInput());
      const l = mapsLinks();
      const d = distance();
      // R90: text carrying the Google trip time gets "gtrip", hidden when printing (a runner's own entered time stays).
      const g = st.trip.source === "google";
      const gSub = (r) => g && (r.title === "Leave" || r.mapsMode === null && /^(Bus |Get off near )/.test(r.title));
      const rowEl = (r) => {
        const subs = r.sub.map((x) => h("span", { class: "hint" + (gSub(r) ? " gtrip" : "") }, x));
        // Transit agency attribution from Google (LEG-2 F4): "Bus by {agency}", each name linked when Google sent a plain https link.
        if (r.agencies && r.agencies.length) {
          const names = [];
          r.agencies.forEach((a, i) => {
            if (i) names.push(", ");
            names.push(a.uri ? h("a", { class: "agency", href: a.uri, target: "_blank", rel: "noopener noreferrer" }, a.name) : a.name);
          });
          subs.unshift(h("span", { class: "hint gtrip agencies" }, "Bus by ", names));
        }
        return h("li", { class: "trow" + (g && /^(Bus |Get off near )/.test(r.title) ? " gtrip" : "") }, h("span", { class: "tt" }, r.time),
          h("span", { class: "tb" }, h("strong", null, r.title), subs,
            r.mapsMode ? h("a", { href: l.google, rel: "noopener noreferrer", target: "_blank" }, plan.dirLabel(r.mapsMode) + " in Google Maps ›") : null));
      };
      // The attribution for Google Maps content: Google's own logo files, unmodified (img/, sha256 pinned by a test). The grey file shows on
      // light, the white file on dark (styles.css .gmp-logo). Height 18 px, width follows from the file's own ratio (98 x 18), clear space
      // 10 px left, right and top and 5 px below, on a plain solid background; alt text "Google Maps" (LEG-4 section 3, Routes policies).
      const gmpAttr = () => h("span", { class: "gmp-attr" },
        h("img", { class: "gmp-logo gl", src: "/img/GoogleMaps_Logo_Gray.svg", alt: "Google Maps", width: "98", height: "18" }),
        h("img", { class: "gmp-logo gd", src: "/img/GoogleMaps_Logo_White.svg", alt: "Google Maps", width: "98", height: "18" }));
      const credit = st.trip.source === "google" ? [st.mode === "transit" && st.trip.transit ? "Trip and transit times from " : "Trip times from ", gmpAttr(), "."] : "Trip time from Maps, entered by you.";
      return h("div", { class: "race plan" },
        h("a", { class: "back", href: "#/plan/" + race.id, on: { click: (e) => { e.preventDefault(); st.result = false; st.trip = null; st.err = null; redraw(); } } }, "‹ Edit my answers"),
        h("div", { class: "title" }, h("span", { class: "eyebrow" }, core.fmtFull(race.date)), h("h1", { id: "h1", tabindex: "-1" }, "Your race plan"),
          h("p", { class: "sub" }, race.name + " · starts " + d.start_time)),
        h("section", { class: "card snap", "aria-labelledby": "snap" }, h("h2", { id: "snap" }, "Race-day snapshot"),
          h("p", { class: "big" }, p.leaveHeadline), h("p", { class: "plain" }, p.arriveLine),
          h("p", { class: "hint" + (g ? " gtrip" : "") }, p.summaryLine + " ", h("a", { href: "#/plan/" + race.id, on: { click: (e) => { e.preventDefault(); st.result = false; st.trip = null; redraw(); } } }, "Change")),
          h("p", { class: "hint" }, "We don't save your plan or your leave time. Share it, Save it as a PDF, or screenshot it."),
          h("a", { href: "#tl" }, "See your full timeline ↓")),
        h("section", { id: "tl", "aria-labelledby": "tlh" }, h("h2", { id: "tlh" }, "Your timeline"),
          p.beforeRaceDay ? [h("h3", null, "Before race day"), h("p", { class: "plain" }, p.beforeRaceDay)] : null,
          h("ol", { class: "tl" }, p.rows.map(rowEl)),
          h("p", { class: "hint" }, "Times are suggestions, not part of the organizer's schedules."),
          h("p", { class: "hint" }, credit)),
        weatherEl(d),
        window.OTR && window.OTR.shareUi ? window.OTR.shareUi.entryBlock(race, { raceId: race.id, mode: st.mode, distanceKey: st.dist, cafeId: null }, { cafe: null }) : null);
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
