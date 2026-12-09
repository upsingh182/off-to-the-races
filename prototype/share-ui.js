// Off to the Races: the shared plan page, the Share or save dialog, PDF (print) and calendar download.
// Everything runs in the browser: no network calls, no storage, no third-party services. Text goes in with
// textContent or createTextNode (through OTR.dom.h); there is no HTML-from-data anywhere. Wording comes from
// plan-view.js and edge-states.js, so phone and desktop read the same.
(function (root) {
  "use strict";

  const OTR = root.OTR;
  const { h } = OTR.dom;
  const core = OTR.core, share = OTR.share, view = OTR.planView, ics = OTR.ics, states = OTR.states;
  const MAPS_PREFIX = "https://www.google.com/maps/dir/";

  /** Only a Google Maps directions link, an organizer's https page, a page anchor or a downloaded file may be a link target. */
  function safeHref(u) {
    if (typeof u !== "string") return "#";
    if (u.indexOf(MAPS_PREFIX) === 0 || u.charAt(0) === "#" || u.indexOf("blob:") === 0) return u;
    if (/^https:\/\/[^\s"'<>]+$/.test(u)) return u;
    return "#";
  }

  function pickDistance(race) {
    const ds = Array.isArray(race.distances) ? race.distances : [];
    return ds.find((d) => d && d.start_time) || ds[0] || null;
  }
  function weatherOpts(race) {
    const opens = core.addDays(race.date, -7);
    return core.todayPacific() < opens ? { forecastOpens: { date: core.fmtMonthDay(opens), climate: "" } } : {};
  }

  // ---------- the friend's page (boards Share, DShared) ----------
  function timelineList(rows) {
    return h("ol", { class: "tl" }, rows.map((r, i) => h("li", { class: "step" + (r.tone === "warn" ? " warnrow" : "") },
      h("span", { class: "t" + (i === rows.length - 1 ? " go" : "") }, r.time),
      h("span", { class: "d" }, i === rows.length - 1 ? h("strong", null, r.label) : r.label,
        r.note ? h("span", { class: r.tone === "warn" ? "w" : "s" }, r.note) : null))));
  }

  function planBody(m) {
    return [
      m.beforeRaceDay ? h("div", { class: "before" }, h("h3", null, m.beforeRaceDay.heading), h("span", null, m.beforeRaceDay.text)) : null,
      timelineList(m.rows),
      h("section", { class: "wx", "aria-labelledby": "wx-h" }, h("h2", { id: "wx-h" }, m.weather.heading),
        m.weather.body ? h("span", null, m.weather.body) : null,
        m.weather.error ? h("span", null, m.weather.error) : null,
        m.weather.note ? h("span", { class: "hint" }, m.weather.note) : null),
    ];
  }

  function sharedView(race, plan, ctx) {
    const distance = race ? pickDistance(race) : null;
    const opts = Object.assign({ weather: null }, race ? weatherOpts(race) : {});
    const m = view.friendView(race, distance, plan, opts);
    if (m.error) {
      return h("div", { class: "race" }, h("a", { class: "back", href: "#/" }, "‹ Pick a different race"),
        h("div", { class: "title" }, h("h1", { id: "h1", tabindex: "-1" }, m.error),
          m.linkText && m.linkHref ? h("p", { class: "sub" }, h("a", { href: safeHref(m.linkHref), rel: "noopener noreferrer", target: "_blank" }, m.linkText)) : null));
    }
    const mine = ctx && ctx.planner ? "#/plan/" + race.id : "#/race/" + race.id;
    return h("div", { class: "race shared" },
      h("div", { class: "title" }, h("span", { class: "eyebrow" }, m.eyebrow), h("h1", { id: "h1", tabindex: "-1" }, m.heading), h("p", { class: "sub" }, m.subtitle)),
      h("div", { class: "cols" },
        h("div", { class: "secs" }, h("section", { class: "card", "aria-label": "Race-day timeline" }, planBody(m))),
        h("section", { class: "card side", "aria-label": "Directions and your own trip" },
          h("a", { class: "btn pri", href: safeHref(m.primary.href), rel: "noopener noreferrer", target: "_blank" }, m.primary.label, h("span", { class: "vh" }, " (opens in a new tab)")),
          h("span", { class: "hint ctr" }, m.primary.caption),
          h("a", { class: "btn sec2", href: mine }, m.secondary.label),
          h("span", { class: "hint ctr" }, m.secondary.caption),
          h("p", { class: "hint" }, m.footnote))));
  }

  // ---------- Share or save dialog (boards Share, DShare) ----------
  let opener = null;

  function closeDialog() {
    const d = document.getElementById("share-dlg");
    if (d) d.parentNode.removeChild(d);
    document.body.classList.remove("dlg-open");
    if (opener && opener.focus) opener.focus();
    opener = null;
  }

  function downloadCalendar(race, distance, plan, note) {
    let text;
    try { text = ics.buildIcs({ race: race, distance: distance, plan: plan, now: new Date() }); } catch (e) { note.textContent = states.startNotAnnounced().text; return; }
    const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.setAttribute("href", safeHref(url));
    a.setAttribute("download", ics.icsFilename(race));
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // PDF: the browser's own print dialog ("Save as PDF"), on a print-only copy of the friend's plan. It has no leave time.
  function printPlan(race, plan) {
    const distance = pickDistance(race);
    const m = view.friendView(race, distance, plan, Object.assign({ weather: null }, weatherOpts(race)));
    if (m.error) return false;
    const sheet = h("div", { id: "print-plan" }, h("h1", null, m.heading), h("p", null, m.subtitle), planBody(m), h("p", { class: "hint" }, m.footnote));
    document.body.appendChild(sheet);
    document.body.classList.add("printing");
    const done = () => { document.body.classList.remove("printing"); if (sheet.parentNode) sheet.parentNode.removeChild(sheet); root.removeEventListener("afterprint", done); };
    root.addEventListener("afterprint", done);
    root.print();
    return true;
  }

  function openDialog(race, plan, opts) {
    closeDialog();
    const o = Object.assign({ origin: root.location.origin }, opts || {});
    const distance = pickDistance(race);
    let includeCafe = false;
    const state = () => view.shareDialog(race, distance, plan, Object.assign({}, o, { includeCafe: includeCafe }));
    let m = state();
    const note = h("p", { class: "hint", role: "status" });
    note.setAttribute("aria-live", "polite");
    const fallback = h("div", { class: "fallback", hidden: true });
    const act = {
      send: () => {
        const t = share.shareText(race, plan);
        if (navigator.share) navigator.share({ title: t.title, text: t.text, url: state().url }).catch(() => {});
        else act.copy();
      },
      copy: () => {
        const url = state().url;
        const manual = () => {
          const f = h("input", { type: "text", value: url, "aria-label": m.fallback.heading });
          f.readOnly = true;
          while (fallback.firstChild) fallback.removeChild(fallback.firstChild);
          fallback.appendChild(h("label", null, m.fallback.heading, f));
          fallback.appendChild(h("span", { class: "hint" }, m.fallback.text));
          fallback.hidden = false;
          f.focus(); f.select();
        };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(() => { note.textContent = "Link copied."; }, manual);
        else manual();
      },
      pdf: () => { printPlan(race, plan); },
      calendar: () => { downloadCalendar(race, distance, plan, note); },
    };
    const icons = { send: "↑", copy: "🔗", pdf: "▤", calendar: "▦" };
    const rows = m.items.map((i) => h("div", { class: "row" }, h("span", { class: i.kind === "yes" ? "yes" : "no", "aria-hidden": "true" }, i.kind === "yes" ? "✓" : "–"), h("span", { class: i.kind === "no" ? "s" : null }, i.text)));
    const cafe = m.cafeCheckbox ? h("label", { class: "cafe" }, h("input", { type: "checkbox", on: { change: (e) => { includeCafe = e.target.checked; } } }), m.cafeCheckbox.label) : null;
    if (cafe) rows.splice(3, 0, cafe);
    const dlg = h("div", { id: "share-dlg", class: "dlg", role: "dialog", "aria-labelledby": "share-h" },
      h("div", { class: "sheet" },
        h("div", { class: "sheet-h" }, h("h2", { id: "share-h", tabindex: "-1" }, m.title),
          h("button", { type: "button", class: "closeb", on: { click: closeDialog } }, "Close")),
        h("div", { class: "card inner" }, h("h3", null, m.heading), rows),
        h("div", { class: "acts" }, m.actions.map((a) => h("button", { type: "button", class: "opt", on: { click: () => act[a.id]() } },
          h("span", { "aria-hidden": "true" }, icons[a.id]), a.label))),
        m.pickupNote ? h("p", { class: "hint" }, m.pickupNote) : null,
        h("p", { class: "hint" }, m.lastLine), note, fallback));
    dlg.setAttribute("aria-modal", "true");
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closeDialog(); return; }
      if (e.key !== "Tab") return;
      const f = dlg.querySelectorAll("button, input, a[href]");
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    opener = document.activeElement;
    document.body.appendChild(dlg);
    document.body.classList.add("dlg-open");
    document.getElementById("share-h").focus();
  }

  // ---------- router hook: a shared link opens the friend's page ----------
  function chainRoute() {
    OTR.views = OTR.views || {};
    const prev = OTR.views.route;
    OTR.views.route = function (hash, ctx) {
      if (typeof hash === "string" && hash.indexOf("#plan=") === 0) {
        const r = share.parseShareLink(hash, ctx.RACES);
        if (r.ok || r.reason === "removed") {
          const race = r.ok ? core.findRace(ctx.RACES, r.plan.raceId) : null;
          const plan = r.ok ? r.plan : { raceId: "x", mode: "drive", cafeId: null };
          ctx.render(sharedView(race, plan, { planner: !!OTR.views.plan }), {
            title: (race ? race.name : "Race not listed") + " · Off to the Races", focus: "h1", moveFocus: ctx.moveFocus });
          return true;
        }
      }
      return typeof prev === "function" ? prev(hash, ctx) : false;
    };
  }
  if (OTR.dom && OTR.share) chainRoute();

  OTR.shareUi = { safeHref, sharedView, openDialog, closeDialog, printPlan };
})(window);
