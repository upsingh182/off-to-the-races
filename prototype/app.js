// Off to the Races prototype. Data text is untrusted: everything goes in through textContent, never innerHTML.
(function () {
  const C = window.OTR_CONFIG;
  const T = window.OTR_TIMELINE;
  const RACES = (window.OTR_RACES || window.OTR_SAMPLE_RACES || []).slice().sort((a, b) =>
    (a.date_start || "").localeCompare(b.date_start || ""),
  );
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
  };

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

  function safeUrl(u) {
    try {
      const x = new URL(u);
      return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
    } catch {
      return null;
    }
  }

  function chip(statusKey) {
    const s = C.status[statusKey];
    return el("span", { class: `chip chip-${statusKey}`, title: s.help }, el("span", { "aria-hidden": "true" }, s.shape + " "), s.word);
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
    return u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, text || "organiser's site") : null;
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

  // ---------- List ----------
  function renderList() {
    const q = store.get("q", "");
    const month = store.get("month", "");
    const months = [...new Set(RACES.map((r) => (r.date_start || "").slice(0, 7)).filter(Boolean))];
    const list = el("ul", { class: "race-list" });

    function refresh() {
      list.replaceChildren();
      const qq = search.value.trim().toLowerCase();
      const mm = sel.value;
      store.set("q", search.value);
      store.set("month", mm);
      const hits = RACES.filter(
        (r) => (!qq || (r.name + " " + (r.location || "")).toLowerCase().includes(qq)) && (!mm || (r.date_start || "").startsWith(mm)),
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

    const search = el("input", { type: "search", placeholder: "Search race or town", value: q, "aria-label": "Search races", oninput: refresh });
    const sel = el(
      "select",
      { "aria-label": "Month", onchange: refresh },
      el("option", { value: "" }, "All months"),
      months.map((m) =>
        el("option", { value: m, selected: m === month }, new Date(m + "-01T00:00:00Z").toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" })),
      ),
    );
    const count = el("p", { class: "count", "aria-live": "polite" });
    app.replaceChildren(
      el("h1", null, "Off to the Races"),
      el("p", { class: "lede" }, "BC races in 2027. Every fact shows where it came from. Plan your race morning."),
      el("div", { class: "filters" }, search, sel),
      count,
      list,
    );
    refresh();
  }

  // ---------- Race page ----------
  function faqFind(race, re) {
    return (race.faq || []).find((f) => f.a && re.test(f.q));
  }

  function renderRace(id) {
    const race = RACES.find((r) => r.id === id);
    if (!race) {
      app.replaceChildren(el("p", null, "Race not found. ", el("a", { href: "#/" }, "Back to all races")));
      return;
    }
    const dists = race.distances && race.distances.length ? race.distances : [{ name: "Main race", start_time: null }];
    const key = "race:" + race.id;
    const saved = store.get(key, {});
    let distIdx = Math.min(saved.distIdx || 0, dists.length - 1);

    const where = race.address || race.venue || race.location;
    const dest = where ? encodeURIComponent(where) : null;

    const header = el(
      "header",
      { class: "race-head" },
      el("a", { href: "#/", class: "back" }, "← All races"),
      el("h1", null, race.name),
      el("p", { class: "source-line" }, "Facts from a race listing", race.source_checked ? ` checked ${race.source_checked}` : "", ". Confirm on the ", officialLink(race) || "organiser's site", " before you go."),
    );

    const facts = el(
      "section",
      { class: "facts", "aria-label": "Race facts" },
      el("h2", null, "Race facts"),
      factRow("Date", fmtDate(race.date_start, race.date_end), race),
      factRow("Start area", where, race),
      factRow("Organiser", race.organizer, race),
      factRow("Registration", race.registration_url && safeUrl(race.registration_url) ? el("a", { href: safeUrl(race.registration_url), target: "_blank", rel: "noopener noreferrer" }, race.registration_platform || "Register") : null, race),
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
              el("td", null, d.status || "—"),
            ),
          ),
        ),
      ),
      dists.some((d) => !d.start_time) ? el("p", { class: "help" }, "Missing start times: check the ", officialLink(race) || "organiser's site", ".") : null,
    );

    // ---------- Plan my morning ----------
    const plan = el("section", { class: "plan", "aria-label": "Plan my morning" });
    const arriveFaq = faqFind(race, /arrive|early/i);
    const listingLead = T.arrivalLeadFromText(arriveFaq && arriveFaq.a);
    const gear = faqFind(race, /gear|bag/i);

    function renderPlan() {
      const st = store.get(key, {});
      const d = dists[distIdx];
      const listingStart = T.parseTime(d.start_time);
      const userStart = T.parseTime(st.userStart || "");
      const startMin = listingStart !== null ? listingStart : userStart;
      const trip = Number.isFinite(st.trip) ? st.trip : null;

      const distSel = el(
        "select",
        {
          id: "dist",
          onchange: (e) => {
            distIdx = Number(e.target.value);
            store.set(key, { ...store.get(key, {}), distIdx });
            renderPlan();
          },
        },
        dists.map((x, i) => el("option", { value: i, selected: i === distIdx }, (x.name || (x.km ? x.km + " km" : "Race")) + (x.start_time ? " — " + x.start_time : ""))),
      );
      const tripIn = el("input", {
        id: "trip",
        type: "number",
        min: "0",
        max: "600",
        inputmode: "numeric",
        value: trip === null ? "" : String(trip),
        placeholder: "minutes",
        onchange: (e) => {
          const v = Math.max(0, Math.min(600, Math.round(Number(e.target.value))));
          store.set(key, { ...store.get(key, {}), trip: Number.isFinite(v) ? v : null });
          renderPlan();
        },
      });
      const firstRace = el("input", {
        id: "first",
        type: "checkbox",
        checked: !!st.firstRace,
        onchange: (e) => {
          store.set(key, { ...store.get(key, {}), firstRace: e.target.checked });
          renderPlan();
        },
      });
      const dirLinks = dest
        ? el(
            "p",
            { class: "dirs" },
            "Find your trip time: ",
            el("a", { href: "https://www.google.com/maps/dir/?api=1&destination=" + dest, target: "_blank", rel: "noopener noreferrer" }, "Google Maps"),
            " · ",
            el("a", { href: "https://maps.apple.com/?daddr=" + dest, target: "_blank", rel: "noopener noreferrer" }, "Apple Maps"),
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

      let body;
      if (startMin === null) {
        const userIn = el("input", {
          id: "ustart",
          type: "text",
          placeholder: "e.g. 7:30 AM",
          value: st.userStart || "",
          onchange: (e) => {
            store.set(key, { ...store.get(key, {}), userStart: e.target.value });
            renderPlan();
          },
        });
        body = el(
          "div",
          { class: "nostart" },
          el("p", null, "Start time not found. Enter it from the ", officialLink(race) || "organiser's site", "."),
          el("label", { for: "ustart" }, "Start time"),
          el("div", { class: "row" }, userIn, " ", tag("yourEntry")),
          st.userStart && userStart === null ? el("p", { class: "warn", role: "alert" }, "Use a time like 7:30 AM.") : null,
        );
      } else if (trip === null) {
        body = el("p", { class: "help" }, "Enter your trip time to see when to leave.");
      } else {
        const arriveLead = listingLead || C.defaults.arriveBeforeStartMin;
        const tl = T.buildTimeline({
          startMin,
          startSource: listingStart !== null ? "organiser" : "yourEntry",
          tripMin: trip,
          arriveLeadMin: arriveLead,
          arriveSource: listingLead ? "organiser" : "defaultBuffer",
          hasGearCheck: !!gear,
          firstRace: !!st.firstRace,
          d: C.defaults,
        });
        const leave = T.formatTime(tl.leave);
        const startLabel = T.formatTime(startMin).label;
        const headline =
          `Leave home by ${leave.label}` +
          (leave.dayOffset < 0 ? " the night before" : "") +
          (listingStart !== null ? ` if the ${startLabel} start holds` : "");
        body = el(
          "div",
          null,
          el("p", { class: "headline", "aria-live": "polite" }, headline),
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
          el("p", { class: "help" }, "Buffers are defaults; change your trip time or distance and the times update. Add to calendar comes next."),
        );
      }
      plan.replaceChildren(el("h2", null, "Plan my morning"), controls, body);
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

    app.replaceChildren(header, facts, distTable, plan, checklist, el("footer", { class: "privacy" }, C.privacyLine));
    document.title = race.name + " | Off to the Races";
  }

  function route() {
    const m = location.hash.match(/^#\/race\/(.+)$/);
    if (m) renderRace(decodeURIComponent(m[1]));
    else {
      document.title = "Off to the Races";
      renderList();
    }
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  route();
})();
