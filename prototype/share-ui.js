// Off to the Races: the shared plan page, the Share or save dialog, PDF (print) and calendar download.
// Built from boards Share, DShare, DShared and PlanResult (canvas f91b64df). Everything runs in the browser: no network
// calls, no storage, no third-party services. Text goes in through OTR.dom.h (text nodes and a short list of attributes);
// there is no HTML-from-data anywhere. Wording comes from share-model.js and ics.js, so phone and desktop read the same.
(function (root) {
  "use strict";

  const OTR = root.OTR;
  const { h, s } = OTR.dom;
  const core = OTR.core, share = OTR.share, model = OTR.shareModel, ics = OTR.ics;
  const MAPS_PREFIX = "https://www.google.com/maps/dir/";

  /** Only a Google Maps directions link, an organizer's https page, a page anchor or a downloaded file may be a link target. */
  function safeHref(u) {
    if (typeof u !== "string") return "#";
    if (u.indexOf(MAPS_PREFIX) === 0 || u.charAt(0) === "#" || u.indexOf("blob:") === 0) return u;
    if (/^https:\/\/[^\s"'<>]+$/.test(u)) return u;
    return "#";
  }

  const distanceOf = (race, key) => (Array.isArray(race.distances) ? race.distances.find((d) => d && d.key === key) || race.distances[0] : null) || null;
  const cafesOf = () => (root.OTR_CAFES && typeof root.OTR_CAFES === "object" ? root.OTR_CAFES : null);

  // Weather: shown only from a snapshot the site ships (window.OTR_WEATHER[raceId] = { line }); the live source is an open owner question.
  function weatherOpts(race) {
    const snap = root.OTR_WEATHER && root.OTR_WEATHER[race.id];
    if (snap && typeof snap.line === "string") return { weather: { line: snap.line } };
    const opens = core.addDays(race.date, -7);
    return core.todayPacific() < opens ? { weather: null, forecastOpens: { date: core.fmtMonthDay(opens), climate: "" } } : { weather: null };
  }

  // Icons: the boards' own paths (Share board, PlanResult board).
  const ICON_PATHS = {
    entry: "M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6",
    send: "M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6",
    copy: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
    pdf: "M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6",
    calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  };
  const icon = (name, size) => s("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "aria-hidden": "true" },
    s("path", { d: ICON_PATHS[name] }));

  // ---------- the friend's page (boards Share lower half, DShared) ----------
  function timelineList(rows) {
    return h("ol", { class: "s-tl" }, rows.map((r, i) => h("li", { class: "s-step" },
      h("span", { class: "s-t" + (i === rows.length - 1 ? " go" : "") }, r.time),
      h("span", { class: "s-d" }, i === rows.length - 1 ? h("strong", null, r.label) : r.label,
        r.note ? h("span", { class: r.tone === "warn" ? "s-w" : "s-s" }, r.note) : null))));
  }
  function weatherCard(m, id) {
    return h("section", { class: "s-card s-wx", "aria-labelledby": id }, h("h2", { id: id }, m.weather.heading),
      m.weather.body ? h("span", { class: "s-wl" }, m.weather.body) : null,
      m.weather.error ? h("span", { class: "s-wl" }, m.weather.error) : null,
      m.weather.updatedNote ? h("span", { class: "s-wn" }, m.weather.updatedNote) : null,
      m.weather.tipsNote ? h("span", { class: "s-wn s-wt" }, m.weather.tipsNote) : null,
      m.weather.note ? h("span", { class: "s-wn" }, core.creditNodes(h, m.weather.note)) : null);
  }
  const beforeBlock = (m) => (m.beforeRaceDay ? h("div", { class: "s-before" }, h("h3", null, m.beforeRaceDay.heading), h("span", null, m.beforeRaceDay.text)) : null);

  const alertIcon = () => s("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true" },
    s("circle", { cx: 12, cy: 12, r: 9 }), s("path", { d: "M12 7v6M12 16v1" }));
  function errorView(text, link) {
    const inner = link && link.href
      ? [h("p", { class: "s-p" }, text), h("a", { class: "s-link", href: safeHref(link.href), rel: "noopener noreferrer", target: "_blank" }, link.text)]
      : [h("p", { class: "s-err", role: "alert" }, alertIcon(), text)];
    return h("div", { class: "race" }, h("a", { class: "back", href: "#/" }, "‹ Pick a different race"),
      h("h1", { id: "h1", tabindex: "-1", class: "vh" }, "Shared race plan"), h("div", { class: "s-box" }, inner));
  }

  function sharedView(race, plan, ctx) {
    if (!race) return errorView(model.friendView(null).error);
    const distance = distanceOf(race, plan.distanceKey);
    const cafe = plan.cafeId ? model.cafeById(cafesOf(), race.id, plan.cafeId) : null;
    const m = model.friendView(race, distance, plan, Object.assign({ cafe: cafe }, weatherOpts(race)));
    if (m.error) return errorView(m.error, { href: m.linkHref, text: m.linkText });
    const mine = ctx && ctx.planner ? "#/plan/" + race.id : "#/race/" + race.id;
    return h("div", { class: "shared" },
      h("div", { class: "s-head" }, h("span", { class: "s-eyebrow" }, m.eyebrow), h("h1", { id: "h1", tabindex: "-1" }, m.heading),
        h("p", { class: "s-sub" }, m.subtitle), m.distanceLine ? h("p", { class: "s-sub" }, m.distanceLine) : null),
      h("div", { class: "s-grid" },
        h("div", { class: "s-left" },
          h("section", { class: "s-card s-tlc", "aria-label": "Race-day timeline" }, beforeBlock(m), timelineList(m.rows)),
          weatherCard(m, "fw")),
        h("section", { class: "s-card s-side", "aria-label": "Directions and your own trip" },
          h("a", { class: "btn pri", href: safeHref(m.primary.href), rel: "noopener noreferrer", target: "_blank" }, m.primary.label, h("span", { class: "vh" }, " (opens in a new tab)")),
          h("span", { class: "s-cap" }, m.primary.caption),
          h("a", { class: "btn sec2", href: mine }, m.secondary.label),
          h("span", { class: "s-cap" }, m.secondary.caption),
          h("p", { class: "s-foot" }, m.footnote))));
  }

  // ---------- entry block on the plan page (PlanResult board) ----------
  function entryBlock(race, plan, opts) {
    const btn = h("button", { type: "button", class: "s-entry", on: { click: () => openDialog(race, plan, Object.assign({ opener: btn }, opts || {})) } },
      icon("entry", 20), "Share or save");
    return h("div", { class: "s-entrywrap" }, btn,
      h("span", { class: "s-entryhint" }, "Send a link, save a PDF or add it to your calendar. These never include your address or your leave time."));
  }

  // ---------- Share or save dialog (boards Share, DShare) ----------
  let opener = null;
  const appEl = () => document.getElementById("app");

  function closeDialog() {
    const d = document.getElementById("share-dlg");
    if (d) d.parentNode.removeChild(d);
    const a = appEl();
    if (a) { a.removeAttribute("inert"); a.removeAttribute("aria-hidden"); }
    document.body.classList.remove("dlg-open");
    if (opener && opener.focus) opener.focus();
    opener = null;
  }

  function downloadCalendar(race, distance, plan, placeId) {
    const text = ics.buildIcs({ race: race, distance: distance, plan: plan, placeId: placeId, now: new Date() });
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
    const distance = distanceOf(race, plan.distanceKey);
    const m = model.friendView(race, distance, plan, weatherOpts(race));
    if (m.error) return false;
    const old = document.getElementById("print-plan");
    if (old) old.parentNode.removeChild(old);
    const sheet = h("div", { id: "print-plan" }, h("h1", null, m.heading), h("p", null, m.subtitle), m.distanceLine ? h("p", null, m.distanceLine) : null,
      beforeBlock(m), timelineList(m.rows), weatherCard(m, "pw"), h("p", { class: "s-foot" }, m.footnote));
    document.body.appendChild(sheet);
    document.body.classList.add("printing");
    const done = () => { document.body.classList.remove("printing"); if (sheet.parentNode) sheet.parentNode.removeChild(sheet); root.removeEventListener("afterprint", done); };
    root.addEventListener("afterprint", done);
    root.print();
    return true;
  }

  // Board "Every page: running dot paused": a play triangle when paused, two bars when running.
  const pauseIcon = (paused) => s("svg", { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": "true", fill: "currentColor" },
    paused ? s("path", { d: "M3 1.5v9l7.5-4.5z" }) : [s("rect", { x: 2, y: 1, width: 3, height: 10, rx: 1 }), s("rect", { x: 7, y: 1, width: 3, height: 10, rx: 1 })]);

  function openDialog(race, plan, opts) {
    closeDialog();
    const o = Object.assign({ origin: root.location.origin }, opts || {});
    const distance = distanceOf(race, plan.distanceKey);
    let includeCafe = false;
    const state = () => model.shareDialog(race, distance, plan, Object.assign({}, o, { includeCafe: includeCafe }));
    let m;
    try { m = state(); } catch (e) { return; }
    if (m.error) return;
    const note = h("p", { class: "okline", role: "status" });
    note.setAttribute("aria-live", "polite");
    const fallback = h("div", { class: "fallback", hidden: true });
    const say = (t) => { note.textContent = t; };
    const act = {
      send: () => {
        const t = share.shareText(race, plan);
        const sent = state();
        // L7: with a picked café the text also carries the Google Maps trip link (place ID only, no starting point). Our own link (sent.url) never holds a café.
        const text = sent.mapsUrl ? t.text + "\n" + sent.mapsText + " " + sent.mapsUrl : t.text;
        if (navigator.share) navigator.share({ title: t.title, text: text, url: sent.url }).catch(() => {});
        else act.copy();
      },
      copy: () => {
        const sent = state();
        // Our own link, then (with a picked café) the Google Maps trip link on the next line, so a pasted message carries what the dialog says it does.
        const url = sent.url;
        const payload = sent.mapsUrl ? url + "\n" + sent.mapsText + " " + sent.mapsUrl : url;
        const manual = () => {
          say(m.messages.copyFailed);
          const f = h("input", { id: "lnk", class: "field", type: "text", value: payload.split("\n").join(" ") });
          f.readOnly = true;
          while (fallback.firstChild) fallback.removeChild(fallback.firstChild);
          fallback.appendChild(h("label", { for: "lnk" }, m.fallback.heading));
          fallback.appendChild(f);
          fallback.appendChild(h("span", { class: "hint" }, m.fallback.text));
          fallback.hidden = false;
          f.focus(); f.select();
        };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(payload).then(() => { fallback.hidden = true; say(m.messages.copied); }, manual);
        else manual();
      },
      pdf: () => { if (printPlan(race, plan)) say(m.messages.pdf); },
      calendar: () => { downloadCalendar(race, distance, plan, o.placeId); say(m.messages.calendar); },
    };
    const mark = (i) => h("span", { class: i.kind === "yes" ? "ok" : "no", "aria-hidden": "true" }, i.kind === "yes" ? "✓" : "–");
    const items = m.items.map((i) => h("li", null, mark(i), i.kind === "no" ? h("span", { class: "muted" }, i.text) : i.text));
    if (m.cafeCheckbox) {
      items.splice(3, 0, h("li", { class: "cafe" }, h("label", null,
        h("input", { type: "checkbox", on: { change: (e) => { includeCafe = e.target.checked; } } }), m.cafeCheckbox.label)));
    }
    const pause = h("button", { type: "button", class: "pz", on: { click: () => {
      const on = document.body.classList.toggle("paused");
      pause.replaceChild(pauseIcon(on), pause.firstChild);
      pause.lastChild.textContent = on ? "Play my running dot" : "Pause my running dot";
    } } }, pauseIcon(document.body.classList.contains("paused")),
    h("span", null, document.body.classList.contains("paused") ? "Play my running dot" : "Pause my running dot"));
    const heading = h("h2", { id: "share-h", tabindex: "-1" }, m.title);
    const box = h("div", { class: "sheet", role: "dialog", "aria-labelledby": "share-h" },
      h("span", { class: "grab", "aria-hidden": "true" }),
      h("div", { class: "sheet-h" }, heading, h("button", { type: "button", class: "closeb", on: { click: closeDialog } }, "Close")),
      h("section", { class: "gets-card", "aria-labelledby": "fg" }, h("h3", { id: "fg" }, m.heading), h("ul", { class: "gets" }, items)),
      h("div", { class: "acts" }, m.actions.map((a) => h("button", { type: "button", class: "opt", on: { click: () => act[a.id]() } }, icon(a.id, 22), a.label))),
      m.pickupNote ? h("p", { class: "hint" }, m.pickupNote) : null,
      h("p", { class: "hint" }, m.lastLine), note, fallback, pause);
    box.setAttribute("aria-modal", "true");
    const dlg = h("div", { id: "share-dlg", class: "dlg" }, box);
    dlg.addEventListener("click", (e) => { if (e.target === dlg) closeDialog(); });
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closeDialog(); return; }
      if (e.key !== "Tab") return;
      const f = [heading].concat(Array.prototype.slice.call(dlg.querySelectorAll("button, input, a[href]")).filter((x) => !x.closest("[hidden]")));
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    opener = o.opener || document.activeElement;
    const a = appEl();
    if (a) { a.setAttribute("inert", ""); a.setAttribute("aria-hidden", "true"); }
    document.body.appendChild(dlg);
    document.body.classList.add("dlg-open");
    heading.focus();
  }

  // ---------- router hook: a shared link opens the friend's page ----------
  function chainRoute() {
    OTR.views = OTR.views || {};
    const prev = OTR.views.route;
    OTR.views.route = function (hash, ctx) {
      if (typeof hash === "string" && hash.indexOf("#plan=") === 0) {
        const r = share.parseShareLink(hash, ctx.RACES);
        const race = r.ok ? core.findRace(ctx.RACES, r.plan.raceId) : null;
        ctx.render(sharedView(race, r.ok ? r.plan : { mode: "drive" }, { planner: !!OTR.views.plan }), {
          title: (race ? race.name : "Race not listed") + " · Off to the Races", focus: "h1", moveFocus: ctx.moveFocus });
        return true;
      }
      return typeof prev === "function" ? prev(hash, ctx) : false;
    };
  }
  if (OTR.dom && OTR.share && OTR.shareModel) chainRoute();

  OTR.shareUi = { safeHref, sharedView, entryBlock, openDialog, closeDialog, printPlan };
})(window);
