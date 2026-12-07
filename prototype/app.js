// Off to the Races prototype. Data text is untrusted: everything goes in through textContent, never innerHTML.
(function () {
  const C = window.OTR_CONFIG;
  const T = window.OTR_TIMELINE;
  // F11-2: the shipped page loads only the public data file. If it fails to load there is no race list at all (never
  // the sample races), and the list and race pages say so.
  const DATA = window.OTR_RACES || window.OTR_PUBLIC_RACES;
  const LOAD_FAILED = !Array.isArray(DATA);
  // Races taken off the site on an organiser's request (config). Only strings count (R43).
  const HIDDEN = new Set((Array.isArray(C.hiddenRaceIds) ? C.hiddenRaceIds : []).filter((x) => typeof x === "string"));
  const RACES = (LOAD_FAILED ? [] : DATA)
    .filter((r) => !HIDDEN.has(r.id))
    .sort((a, b) => (a.date_start || "").localeCompare(b.date_start || ""));
  // The public data file sets the saved-on global (the date its listings were saved, from the data build). A race
  // with no checked date of its own says that date instead of nothing. Only when the public file is the data in use, and
  // only a string in YYYY-MM-DD form (R43); anything else shows no date.
  const PUBLIC_SAVED_ON = (() => {
    // validIso is a hoisted function below: an impossible date such as 2027-02-30 shows neither line (issue #47).
    return !window.OTR_RACES && window.OTR_PUBLIC_RACES ? validIso(window.OTR_PUBLIC_SAVED_ON) : null;
  })();
  // Fact age (issue #47). A real calendar day written as ASCII YYYY-MM-DD, or null. No trimming or repair.
  function validIso(v) {
    if (typeof v !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return null;
    const y = +v.slice(0, 4), m = +v.slice(5, 7), d = +v.slice(8, 10);
    const t = new Date(Date.UTC(2000, m - 1, d));
    t.setUTCFullYear(y);
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : null;
  }
  const isoDays = (v) => {
    const t = new Date(Date.UTC(2000, +v.slice(5, 7) - 1, +v.slice(8, 10)));
    t.setUTCFullYear(+v.slice(0, 4)); // not Date.UTC(y, ...): it maps years 0 to 99 to 1900 to 1999
    return t.getTime() / 864e5;
  };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const app = document.getElementById("app");
  const store = {
    get(k, f) {
      try {
        const v = localStorage.getItem("otr:" + k);
        return v === null ? f : JSON.parse(v);
      } catch {
        return f;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem("otr:" + k, JSON.stringify(v));
      } catch {}
    },
    remove(k) {
      try {
        localStorage.removeItem("otr:" + k);
      } catch {}
    },
    // Removes every key this app wrote, whatever its name (R55).
    clearAll() {
      try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith("otr:")) keys.push(k);
        }
        for (const k of keys) localStorage.removeItem(k);
      } catch {}
    },
    // Keys of every saved race plan, without the "otr:race:" prefix.
    planIds() {
      const ids = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith("otr:race:")) ids.push(k.slice(9));
        }
      } catch {}
      return ids;
    },
  };

  // A saved plan is read field by field. Anything of the wrong type or outside its range counts as "no value".
  function readPlan(key, nDists) {
    const raw = store.get(key, null);
    const out = {};
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
    const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);
    if (has("distIdx") && Number.isInteger(raw.distIdx) && raw.distIdx >= 0 && raw.distIdx < nDists) out.distIdx = raw.distIdx;
    if (has("trip") && Number.isInteger(raw.trip) && raw.trip >= 0 && raw.trip <= 600) out.trip = raw.trip;
    if (has("firstRace") && typeof raw.firstRace === "boolean") out.firstRace = raw.firstRace;
    // Typed start times are kept per distance: { "0": "7:30 AM", "2": "9:00 AM" }.
    if (has("userStart") && raw.userStart !== null && typeof raw.userStart === "object" && !Array.isArray(raw.userStart)) {
      const u = {};
      for (const k of Object.keys(raw.userStart)) {
        const v = raw.userStart[k];
        if (/^\d{1,3}$/.test(k) && Number(k) < nDists && typeof v === "string" && v.length <= 20) u[k] = v;
      }
      out.userStart = u;
    }
    return out;
  }

  // Local calendar day as YYYY-MM-DD (the test clock replaces Date when the page URL carries ?now=).
  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // SR-25: a race's saved plan is deleted the day after the race.
  function purgeOldPlans() {
    store.remove("q"); // the search box is no longer saved; drop what older versions stored
    store.remove("month"); // the month filter is no longer saved either (F11-1)
    // N3: with no races (empty list, or the data script failed to load) a dropped race can't be told from missing data: delete nothing.
    if (!RACES.length) return;
    const today = todayIso();
    // A saved plan whose race is not in the data can never be shown or expire: delete it.
    const known = new Set(RACES.map((r) => r.id));
    for (const id of store.planIds()) if (!known.has(id)) store.remove("race:" + id);
    for (const r of RACES) {
      const last = r.date_end || r.date_start;
      if (typeof last === "string" && /^\d{4}-\d{2}-\d{2}$/.test(last) && last < today) store.remove("race:" + r.id);
    }
  }

  // The "Last checked on" line for a race whose facts were last checked more than 14 whole days before the viewer's
  // local today. The date is the race's checked_on, else the public saved-on date; with neither, no line.
  function staleLine(race) {
    const date = validIso(race.checked_on) || PUBLIC_SAVED_ON;
    if (!date || isoDays(todayIso()) - isoDays(date) <= 14) return null;
    const label = `${MONTHS[+date.slice(5, 7) - 1]} ${+date.slice(8, 10)}, ${date.slice(0, 4)}`;
    const u = safeUrl(race.official_site);
    const tail = u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, "organiser's website") : "the organiser's website.";
    return el("p", { class: "fact-age" }, `Last checked on ${label}. Details on `, tail);
  }

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : String(k));
    return n;
  }

  // Usage counts (send.js, gate 11). Each call sends one fixed event name and nothing else; the module itself checks the
  // list and the config switch, and a failure is silent. Sends happen on real page views and taps only.
  function countEvent(name) {
    try {
      if (window.OTR_USAGE && typeof window.OTR_USAGE.track === "function") window.OTR_USAGE.track(name);
    } catch {
      // counting never breaks the page
    }
  }
  let searchCounted = false; // search_text_used: the first committed search of a page load only

  function safeUrl(u) {
    try {
      const x = new URL(u);
      return x.protocol === "https:" && !x.username && !x.password ? x.href : null;
    } catch {
      return null;
    }
  }

  function chip(statusKey) {
    const s = C.status[statusKey];
    return el(
      "span",
      { class: `chip chip-${statusKey}`, title: s.help },
      el("span", { "aria-hidden": "true" }, s.shape + " "),
      s.word,
      el("span", { class: "sr-only" }, ". " + s.help),
    );
  }

  function tag(sourceKey) {
    const s = C.sourceTags[sourceKey];
    return el("span", { class: `tag tag-${sourceKey}` }, el("span", { "aria-hidden": "true" }, s.shape + " "), s.word);
  }

  function fmtDate(iso, isoEnd) {
    if (!iso) return null;
    const opt = { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" };
    const a = new Date(iso + "T00:00:00Z").toLocaleDateString("en-CA", opt);
    if (!isoEnd || isoEnd === iso) return a;
    return a + " to " + new Date(isoEnd + "T00:00:00Z").toLocaleDateString("en-CA", opt);
  }

  function officialLink(race, text) {
    const u = safeUrl(race.official_site);
    return u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer", onclick: () => countEvent("organiser_link_click") }, text || "organiser's site") : null;
  }

  function factRow(label, value, race) {
    const found = value !== null && value !== undefined && value !== "";
    return el(
      "div",
      { class: "fact" },
      el("div", { class: "fact-label" }, label),
      el(
        "div",
        { class: "fact-value" },
        found ? value : el("span", null, C.notFoundLine.split(":")[0] + ": check the ", officialLink(race) || "organiser's site"),
      ),
      el("div", { class: "fact-status" }, chip(found ? "unconfirmed" : "notFound")),
    );
  }

  function clearLink() {
    return el("a", { href: "#/my-data", class: "clear-link" }, "Clear my data");
  }

  // The two fixed site pages, linked from every view's footer (R63).
  function policyLinks() {
    return el("span", { class: "policy-links" }, el("a", { href: "privacy.html" }, "Privacy"), " · ", el("a", { href: "terms.html" }, "Terms"));
  }
  function footerLinks() {
    return el("footer", { class: "privacy" }, clearLink(), " · ", policyLinks());
  }

  // ---------- Clear my data ----------
  function renderMyData() {
    const ids = store.planIds();
    const nameOf = (id) => (RACES.find((r) => r.id === id) || {}).name || id;
    const list = el("ul", { class: "plans" });
    for (const id of ids) {
      list.append(
        el(
          "li",
          null,
          el("span", null, nameOf(id) + " "),
          el("button", {
            type: "button",
            class: "button",
            "aria-label": "Delete the saved plan for " + nameOf(id),
            onclick: () => {
              store.remove("race:" + id);
              renderMyData();
              focusHeading();
            },
          }, "Delete"),
        ),
      );
    }
    app.replaceChildren(
      el("a", { href: "#/", class: "back" }, "← Back to the list"),
      el("h1", null, "Clear my data"),
      el("p", { class: "lede" }, "Plans are saved only in this browser: your trip time, distance, first-race choice and any start time you typed. A plan is deleted the next time you open the site after race day."),
      ids.length ? list : el("p", null, "No saved plans."),
      ids.length
        ? el("p", null, el("button", {
            type: "button",
            class: "button",
            onclick: () => {
              store.clearAll();
              countEvent("plans_cleared");
              renderMyData();
              focusHeading();
            },
          }, "Delete all my saved plans"))
        : null,
      el("footer", { class: "privacy" }, policyLinks()),
    );
    document.title = "Clear my data | Off to the Races";
  }

  function focusHeading() {
    const h = app.querySelector("h1");
    if (h) {
      h.setAttribute("tabindex", "-1");
      h.focus();
    }
  }

  // ---------- List ----------
  // Surface allowlist (exact match, CEO decision Dec 6 2026). Anything else counts as no surface.
  const SURFACES = ["Road", "Trail", "Track", "Mixed"];
  const cleanSurface = (v) => (typeof v === "string" && SURFACES.includes(v) ? v : "");

  function renderLoadError() {
    app.replaceChildren(el("h1", null, "Off to the Races"), el("p", { role: "alert" }, C.loadError), footerLinks());
    document.title = "Off to the Races";
  }

  function renderList() {
    if (LOAD_FAILED) return renderLoadError();
    const months = [...new Set(RACES.map((r) => (r.date_start || "").slice(0, 7)).filter(Boolean))];
    const list = el("ul", { class: "race-list" });

    function refresh() {
      list.replaceChildren();
      const qq = search.value.trim().toLowerCase();
      const mm = sel.value;
      const ss = cleanSurface(surfSel.value); // R43: checked against the allowlist; not stored
      const hits = RACES.filter(
        (r) => (!qq || (r.name + " " + (r.location || "")).toLowerCase().includes(qq)) && (!mm || (r.date_start || "").startsWith(mm)) && (!ss || cleanSurface(r.surface) === ss),
      );
      count.textContent = `${hits.length} race${hits.length === 1 ? "" : "s"}`;
      for (const r of hits) {
        const dists = (r.distances || []).map((d) => d.name || (d.km ? d.km + " km" : null)).filter(Boolean);
        list.append(
          el(
            "li",
            null,
            el(
              "a",
              { href: "#/race/" + encodeURIComponent(r.id), class: "race-card" },
              el("span", { class: "race-date" }, fmtDate(r.date_start) || "Date not found"),
              el("span", { class: "race-name" }, r.name),
              el("span", { class: "race-meta" }, [r.location, dists.slice(0, 4).join(" · ")].filter(Boolean).join(" — ")),
            ),
          ),
        );
      }
    }

    const search = el("input", { type: "search", placeholder: "Search race or town", value: "", "aria-label": "Search races",
      oninput: refresh,
      onchange: () => {
        if (!searchCounted) {
          searchCounted = true;
          countEvent("search_text_used");
        }
      },
    });
    const sel = el(
      "select",
      { "aria-label": "Month", onchange: refresh },
      el("option", { value: "" }, "All months"),
      months.map((m) =>
        el("option", { value: m }, new Date(m + "-01T00:00:00Z").toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" })),
      ),
    );
    const surfSel = el(
      "select",
      {
        id: "surface-filter",
        onchange: () => {
          if (cleanSurface(surfSel.value)) countEvent("filter_surface_used");
          refresh();
        },
      },
      el("option", { value: "" }, "Any surface"),
      SURFACES.map((v) => el("option", { value: v }, v)),
    );
    const count = el("p", { class: "count", "aria-live": "polite" });
    app.replaceChildren(
      el("h1", null, "Off to the Races"),
      el("p", { class: "lede" }, "BC races in 2027. Every fact shows where it came from. Plan your race morning."),
      el("div", { class: "filters" }, search, sel, el("label", { for: "surface-filter" }, "Surface "), surfSel),
      count,
      list,
      footerLinks(),
    );
    refresh();
  }

  // ---------- Race page ----------
  function faqFind(race, re) {
    return (race.faq || []).find((f) => f.a && re.test(f.q));
  }

  function icsTime(dateIso, minutes) {
    const base = new Date(dateIso + "T00:00:00Z");
    base.setUTCMinutes(base.getUTCMinutes() + minutes);
    const p = (n) => String(n).padStart(2, "0");
    return `${base.getUTCFullYear()}${p(base.getUTCMonth() + 1)}${p(base.getUTCDate())}T${p(base.getUTCHours())}${p(base.getUTCMinutes())}00`;
  }

  function raceDayIso(race, dist) {
    // A distance's own day ("Sat, May 1") wins over the race's first date.
    const m = dist && dist.day && dist.day.match(/([A-Z][a-z]{2}) (\d{1,2})$/);
    if (m && race.date_start) {
      const mon = "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(m[1]) / 3 + 1;
      if (mon > 0) return `${race.date_start.slice(0, 4)}-${String(mon).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
    }
    return race.date_start;
  }

  function calendarButton(race, dist, leaveMin) {
    const day = raceDayIso(race, dist);
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    // Control characters (CR, LF, tab and the rest) become spaces first, so no field can add a line; then RFC 5545 escaping.
    const esc = (t) => String(t).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/[\\;,]/g, (c) => "\\" + c);
    const sid = String(race.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "race";
    const site = safeUrl(race.official_site);
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Off to the Races//prototype//EN", "BEGIN:VEVENT",
      "UID:" + sid + "-" + day + "@offtotheraces.invalid",
      "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
      // Floating local time: the runner's calendar shows it in their own time zone (BC races, BC runners).
      "DTSTART:" + icsTime(day, leaveMin),
      "DTEND:" + icsTime(day, leaveMin + 15),
      "SUMMARY:" + esc("Leave for " + race.name),
      "DESCRIPTION:" + esc("Start time from a race listing; confirm on the organiser's site." + (site ? " " + site : "")),
      "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:" + esc("Leave for " + race.name + " in 15 minutes"), "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ];
    // Free the previous calendar file before making a new one (this runs on every re-render).
    if (icsUrl) URL.revokeObjectURL(icsUrl);
    const href = (icsUrl = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" })));
    return el("p", null, el("a", { href, download: sid + "-leave-home.ics", class: "button", onclick: () => countEvent("calendar_download") }, "Add leave-home time to calendar"));
  }

  let icsUrl = null;

  const TIPS = [
    "Lay out your bib, shoes and kit the night before.",
    "Pin your bib on the front, where volunteers can see it.",
    "Find the toilets, gear check and your start corral as soon as you arrive. Lines get long close to the start.",
    "Start slower than feels natural. The first kilometre is crowded.",
    "Wear something you've already run in. Race day isn't the time to try new gear.",
    "Read your race's rules on headphones, strollers and pets.",
  ];
  function tipsBlock() {
    return el(
      "div",
      { class: "tips", "aria-label": "First-race tips" },
      el("h3", null, "First race? A few tips"),
      el("p", { class: "tip-label" }, C.tipLabel),
      el("ul", null, TIPS.map((t) => el("li", null, t))),
    );
  }

  // ---------- Report a wrong fact ----------
  // Shown only when counting is on and send.js is loaded. A fixed list of choices (config), no text box. One send per page
  // view: every choice is disabled at the first tap. Nothing is saved on the device. The message is fixed text chosen by
  // the real outcome of the send (true only when the server answered 204).
  function reportBlock(race) {
    const U = C.usage;
    if (!U || U.enabled !== true || !window.OTR_USAGE || typeof window.OTR_USAGE.report !== "function") return null;
    const choices = (Array.isArray(U.choices) ? U.choices : []).filter((c) => c && typeof c.key === "string" && typeof c.label === "string");
    if (!choices.length) return null;
    const note = el("p", { class: "report-note", tabindex: "-1", role: "status" });
    const buttons = [];
    let sent = false;
    let openedCounted = false;
    const send = (key) => {
      if (sent) return;
      sent = true;
      for (const b of buttons) b.disabled = true;
      // Neutral text and focus at the tap, so a screen reader hears that something is happening (no claim yet).
      note.textContent = "Sending…";
      note.focus();
      let outcome;
      try {
        outcome = Promise.resolve(window.OTR_USAGE.report(race.id, key));
      } catch {
        outcome = Promise.resolve(false);
      }
      outcome.then(
        (ok) => finish(ok === true),
        () => finish(false),
      );
    };
    const finish = (ok) => {
      note.textContent = ok ? C.reportThanks : C.reportFailed;
      note.focus();
    };
    // The choices are built when the control is first opened, so a closed control adds nothing to the page text.
    const list = el("div", { class: "report-choices", role: "group", "aria-labelledby": "report-question" });
    const build = () => {
      if (buttons.length) return;
      for (const c of choices) buttons.push(el("button", { type: "button", class: "button", onclick: () => send(c.key) }, c.label));
      list.replaceChildren(...buttons);
    };
    const box = el(
      "details",
      {
        class: "report",
        ontoggle: (e) => {
          if (!e.target.open) return;
          build();
          if (!openedCounted) {
            openedCounted = true;
            countEvent("report_opened");
          }
        },
      },
      el("summary", null, C.reportLabel),
      el("p", { class: "help", id: "report-question" }, "Which fact looks wrong?"),
      list,
      note,
    );
    return el("section", { class: "report-block" }, box);
  }

  function renderRace(id) {
    if (LOAD_FAILED) return renderLoadError();
    const race = RACES.find((r) => r.id === id);
    if (!race) {
      app.replaceChildren(el("h1", null, "Race not found"), el("p", null, "Race not found. ", el("a", { href: "#/" }, "Back to all races")), el("footer", { class: "privacy" }, policyLinks()));
      document.title = "Race not found | Off to the Races";
      return;
    }
    countEvent("race_open");
    let planShown = false; // plan_shown: the first leave-by time on this page view only
    const dists = race.distances && race.distances.length ? race.distances : [{ name: "Main race", start_time: null }];
    const key = "race:" + race.id;
    const saved = readPlan(key, dists.length);
    let distIdx = saved.distIdx || 0;
    // What the runner just typed in the start field when it did not parse (shown so the warning follows the field, never storage).
    let draft = null;

    const where = race.address || race.venue || race.location;
    const dest = where ? encodeURIComponent(where) : null;

    const header = el(
      "header",
      { class: "race-head" },
      el("a", { href: "#/", class: "back" }, "← All races"),
      el("h1", null, race.name),
      el("p", { class: "source-line" }, "Facts from a ", el("a", { href: "https://therunningdirectory.ca/", target: "_blank", rel: "noopener noreferrer" }, "The Running Directory"), " listing", race.source_checked ? ` checked ${race.source_checked}` : PUBLIC_SAVED_ON ? ` saved from the listing on ${PUBLIC_SAVED_ON} (listing shows no checked date)` : "", ". Confirm on the ", officialLink(race) || "organiser's site", " before you go."),
    );

    const facts = el(
      "section",
      { class: "facts", "aria-label": "Race facts" },
      el("h2", null, "Race facts"),
      factRow("Date", fmtDate(race.date_start, race.date_end), race),
      factRow("Start area", where, race),
      factRow("Organiser", race.organizer, race),
      cleanSurface(race.surface) ? el("p", { class: "surface" }, "Surface: " + cleanSurface(race.surface)) : null,
      factRow("Registration", race.registration_url && safeUrl(race.registration_url) ? el("a", { href: safeUrl(race.registration_url), target: "_blank", rel: "noopener noreferrer", onclick: () => countEvent("registration_link_click") }, race.registration_platform || "Register") : null, race),
      el("p", { class: "help" }, "What do these labels mean? ", C.status.unconfirmed.word + ": " + C.status.unconfirmed.help + " ", C.status.notFound.word + ": " + C.status.notFound.help),
    );

    const distTable = el(
      "section",
      { class: "dists", "aria-label": "Distances" },
      el("h2", null, "Distances"),
      el(
        "table",
        null,
        el("thead", null, el("tr", null, el("th", null, "Distance"), el("th", null, "Start"), el("th", null, "Price"), el("th", null, "Status"))),
        el(
          "tbody",
          null,
          dists.map((d) =>
            el(
              "tr",
              null,
              el("td", null, d.name || (d.km ? d.km + " km" : "—")),
              el("td", null, d.start_time ? [d.start_time, " ", chip("unconfirmed")] : chip("notFound")),
              el("td", null, d.price || "—"),
              el("td", { class: (C.distanceStatuses || []).includes(d.status) ? "status-known" : null }, d.status || "—"),
            ),
          ),
        ),
      ),
      dists.some((d) => !d.start_time) ? el("p", { class: "help" }, "Missing start times: check the ", officialLink(race) || "organiser's site", ".") : null,
    );

    // ---------- Plan my morning ----------
    // Controls and the headline's live region are built once. Typing only updates the output below them in place,
    // so keyboard focus stays where it is.
    const plan = el("section", { class: "plan", "aria-label": "Plan my morning" });
    const arriveFaq = faqFind(race, /arrive|early/i);
    const listingLead = T.arrivalLeadFromText(arriveFaq && arriveFaq.a);
    const gearFaq = faqFind(race, /gear|bag/i);
    // Gear check is a race-morning step only when it happens at the start, not at a pre-race expo.
    const gear = gearFaq && !(/expo/i.test(gearFaq.a) && !/\b(at|near) the start\b/i.test(gearFaq.a)) ? gearFaq : null;

    const merge = (patch) => store.set(key, { ...readPlan(key, dists.length), ...patch });
    const st0 = readPlan(key, dists.length);
    const distSel = el(
      "select",
      {
        id: "dist",
        onchange: (e) => {
          distIdx = Number(e.target.value);
          draft = null;
          merge({ distIdx });
          renderPlan();
        },
      },
      dists.map((x, i) => el("option", { value: i, selected: i === distIdx }, (x.name || (x.km ? x.km + " km" : "Race")) + (x.start_time ? " — " + x.start_time : ""))),
    );
    // An empty field means "no trip entered" (null), never 0 minutes.
    const readTrip = (raw) => {
      if (String(raw).trim() === "") return null;
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(0, Math.min(600, Math.round(n))) : null;
    };
    const onTrip = (e) => {
      merge({ trip: readTrip(e.target.value) });
      renderPlan();
    };
    const tripIn = el("input", {
      id: "trip",
      type: "number",
      min: "0",
      max: "600",
      inputmode: "numeric",
      value: Number.isFinite(st0.trip) ? String(st0.trip) : "",
      placeholder: "minutes",
      oninput: onTrip,
      onchange: onTrip,
    });
    const firstRace = el("input", {
      id: "first",
      type: "checkbox",
      checked: !!st0.firstRace,
      onchange: (e) => {
        merge({ firstRace: e.target.checked });
        renderPlan();
      },
    });
    const dirLinks = dest
      ? el(
          "p",
          { class: "dirs" },
          "Find your trip time: ",
          el("a", { href: "https://www.google.com/maps/dir/?api=1&destination=" + dest, target: "_blank", rel: "noopener noreferrer", onclick: () => countEvent("directions_open") }, "Google Maps"),
          " · ",
          el("a", { href: "https://maps.apple.com/?daddr=" + dest, target: "_blank", rel: "noopener noreferrer", onclick: () => countEvent("directions_open") }, "Apple Maps"),
          el("span", { class: "help" }, " Opens your maps app with only the start area filled in. Roads near the course may be closed on race day."),
        )
      : null;
    const controls = el(
      "div",
      { class: "controls" },
      el("label", { for: "dist" }, "Your distance"),
      distSel,
      el("label", { for: "trip" }, "How long is your trip to the start?"),
      el("div", { class: "row" }, tripIn, el("span", null, " min "), tag("yourEntry")),
      dirLinks,
      el("label", { class: "check" }, firstRace, " First race? Add ", String(C.defaults.firstRaceExtraMin), " min and show tips"),
    );
    // One persistent live region: its text changes, the element is never recreated.
    const headlineEl = el("p", { class: "headline", id: "headline", "aria-live": "polite", "aria-atomic": "true" });
    const bodyEl = el("div", { class: "plan-body" });
    plan.append(el("h2", null, "Plan my morning"), controls, headlineEl, bodyEl);

    function renderPlan() {
      const st = readPlan(key, dists.length);
      const d = dists[distIdx];
      const listingStart = T.parseTime(d.start_time);
      const typed = draft && draft.idx === distIdx ? draft.text : (st.userStart && st.userStart[String(distIdx)]) || "";
      const userStart = T.parseTime(typed);
      // A start time the runner typed wins over the listing's (the organiser may have changed it).
      const usingUser = userStart !== null;
      const startMin = usingUser ? userStart : listingStart;
      // No trip entered: no leave time is shown (no silent default).
      const trip = Number.isFinite(st.trip) ? st.trip : null;
      const hadFocus = document.activeElement && document.activeElement.id === "ustart";

      const parts = [];
      let headline = "";
      // The runner's start-time field is always visible (prefilled) so they can enter or correct a start time.
      {
        const userIn = el("input", {
          id: "ustart",
          type: "text",
          placeholder: "e.g. 7:30 AM",
          value: typed,
          onchange: (e) => {
            // Only the canonical parsed time is saved ("7:30 AM"). Empty, over-long or unreadable text saves nothing.
            const text = e.target.value.trim();
            const mins = text.length <= 20 ? T.parseTime(text) : null;
            const next = { ...(readPlan(key, dists.length).userStart || {}) };
            if (mins !== null) next[String(distIdx)] = T.formatTime(mins).label;
            else delete next[String(distIdx)];
            draft = mins === null && text !== "" ? { idx: distIdx, text: e.target.value.slice(0, 200) } : null;
            merge({ userStart: next });
            renderPlan();
          },
        });
        parts.push(
          el(
            "div",
            { class: "nostart" },
            listingStart === null
              ? el("p", null, "Start time not found. Enter it from the ", officialLink(race) || "organiser's site", ".")
              : el("p", { class: "help" }, `The listing says ${T.formatTime(listingStart).label}. If the organiser has changed it, type the new time.`),
            el("label", { for: "ustart" }, listingStart === null ? "Start time" : "Start time (optional)"),
            el("div", { class: "row" }, userIn, " ", usingUser ? tag("yourEntry") : null),
            typed && userStart === null ? el("p", { class: "warn", role: "alert" }, "Use a time like 7:30 AM.") : null,
          ),
        );
      }
      if (startMin !== null && trip === null) {
        parts.push(el("p", { class: "help" }, "Enter your trip time to see when to leave."));
      } else if (startMin !== null) {
        const arriveLead = listingLead || C.defaults.arriveBeforeStartMin;
        const tl = T.buildTimeline({
          startMin,
          startSource: usingUser ? "yourEntry" : "organiser",
          tripMin: trip,
          arriveLeadMin: arriveLead,
          arriveSource: listingLead ? "organiser" : "defaultBuffer",
          hasGearCheck: !!gear,
          firstRace: !!st.firstRace,
          d: C.defaults,
        });
        if (!planShown) {
          planShown = true;
          countEvent("plan_shown");
        }
        const leave = T.formatTime(tl.leave);
        const startLabel = T.formatTime(startMin).label;
        headline =
          `Leave home by ${leave.label}` +
          (leave.dayOffset < 0 ? " the night before" : "") +
          (!usingUser ? ` if the ${startLabel} start holds` : "");
        parts.push(
          el(
            "div",
            null,
            el(
              "ol",
              { class: "timeline" },
              tl.rows.map((r) => {
                const t = T.formatTime(r.at);
                return el(
                  "li",
                  null,
                  el("span", { class: "t" }, t.label + (t.dayOffset < 0 ? " (day before)" : "")),
                  el("span", { class: "what" }, r.label, r.note ? el("small", null, " " + r.note) : null),
                  tag(r.source),
                );
              }),
            ),
            calendarButton(race, d, tl.leave),
            el("p", { class: "help" }, "Buffers are defaults; change your trip time or distance and the times update."),
          ),
        );
      }
      // Tips don't depend on the trip or the start time: they show as soon as the first-race box is ticked.
      if (st.firstRace) parts.push(tipsBlock());
      headlineEl.textContent = headline;
      bodyEl.replaceChildren(...parts);
      if (hadFocus) {
        const again = document.getElementById("ustart");
        if (again) again.focus();
      }
    }
    renderPlan();

    // ---------- Race-week checklist from the listing ----------
    const items = [
      ["Pick up your race kit", /pick ?up|package|kit/i],
      ["Gear check", /gear|bag/i],
      ["Getting to the start", /parking|start line|get to|shuttle|transit/i],
      ["When to arrive", /arrive|early/i],
      ["Time limits", /time limit|cut-?off/i],
      ["Transfers and refunds", /transfer|refund/i],
    ];
    const found = items.map(([label, re]) => [label, faqFind(race, re)]).filter(([, f]) => f);
    const checklist = el(
      "section",
      { class: "checklist", "aria-label": "Race-week checklist" },
      el("h2", null, "Race-week checklist"),
      found.length
        ? el(
            "ul",
            null,
            found.map(([label, f]) => el("li", null, el("strong", null, label + ": "), f.a, " ", tag("organiser"))),
          )
        : el("p", null, "Kit pickup, gear check and transport details not found. Check the ", officialLink(race) || "organiser's site", "."),
    );

    const report = reportBlock(race); // null when counting is off: replaceChildren would print "null"
    app.replaceChildren(...[header, facts, staleLine(race), distTable, plan, checklist, report, el("p", { class: "disclaimer" }, C.disclaimer), el("footer", { class: "privacy" }, C.privacyLine, " ", clearLink(), " · ", policyLinks())].filter(Boolean));
    document.title = race.name + " | Off to the Races";
  }

  function route(moveFocus) {
    const m = location.hash.match(/^#\/race\/(.+)$/);
    if (location.hash === "#/my-data") {
      renderMyData();
    } else if (m) {
      let id = null;
      try {
        id = decodeURIComponent(m[1]);
      } catch {
        // Malformed escape such as %E0: treat as an unknown race, never throw.
      }
      renderRace(id);
    }
    else {
      document.title = "Off to the Races";
      renderList();
    }
    window.scrollTo(0, 0);
    // On a page change (not the first load) focus goes to the new page's heading, so screen readers announce it.
    if (moveFocus === true) focusHeading();
  }
  window.addEventListener("hashchange", () => route(true));
  purgeOldPlans();
  countEvent("site_open");
  route();
})();
