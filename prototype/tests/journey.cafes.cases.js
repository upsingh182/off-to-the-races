// Browser journey, part 3: the café box near the start (Google Places; Legal, Dec 15, 2026, criteria C1 to C7, C13, C16 to C20, C24, C25). Same frame page
// as part 2 (journey.plan.html, synthetic races, pinned clock). Every answer is a synthetic fixture ("Example ..."); nothing leaves the page: fetch and the human
// check are stubbed per test, and the frame page's own CSP allows no outside connection. Last line: "RESULT: N passed, M failed, 0 skipped".
(function () {
  "use strict";
  const results = [];
  const frame = document.getElementById("app-frame");
  const out = document.getElementById("result");
  let loads = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? "" : String(detail || "") }); }
  function load(hash, width, page) {
    return new Promise((resolve) => {
      frame.width = String(width || 390);
      frame.onload = async () => {
        try { frame.contentDocument.body.style.setProperty("transition", "none", "important"); } catch (e) { /* not expected */ }
        const drawn = () => { try { const app = frame.contentDocument.getElementById("app"); const t = app ? app.textContent.trim() : ""; return t.length > 0 && !/^Loading/.test(t) && !!app.querySelector(".tp"); } catch (e) { return false; } };
        for (let i = 0; i < 80 && !drawn(); i++) await wait(50);
        if (!drawn()) check("frame_drew_first_page", false, frame.src);
        await wait(60); resolve(frame.contentWindow);
      };
      loads += 1;
      frame.src = (page || "journey.plan.html") + "?now=2026-12-09&n=" + loads + (hash || "");
    });
  }
  const WIN = "#/plan/fixture-window-run-2026", PG = "journey.plan.html";
  const MAPS = "https://maps.google.com/?cid=";
  const reg = (a, b) => ({ periods: [{ open: { day: 0, hour: a, minute: 0 }, close: { day: 0, hour: b, minute: 0 } }], weekdayDescriptions: ["Sunday: " + a + ":00 – " + b + ":00"] });
  const placeOf = (name, n, extra) => Object.assign({ id: "EXAMPLE_ID_" + n, name, mapsUri: MAPS + n, state: "unknown" }, extra || {});
  // Server answer shape (see functions/_lib/cafes-answer.js): open, closed, no hours, and one with a provider attribution.
  const FIVE = [
    placeOf("Example Open Cafe", "101", { address: "Unit 1 Example Plaza", state: "open", hoursKind: "regular", hours: ["Sunday: 6:30 AM – 5:00 PM"] }),
    placeOf("Example Closed Bakery", "102", { state: "closed", hoursKind: "regular", hours: ["Sunday: 12:00 PM – 5:00 PM"] }),
    placeOf("Example No Hours Bagels", "103"),
    placeOf("Café \"A & B\" Donuts", "104", { state: "open", hoursKind: "current", hours: ["Sunday, December 13: 6:00 AM – 2:00 PM"], attributions: [{ name: "Example Listings", uri: "https://listings.example.test/a" }] }),
    placeOf("Example Last Brunch", "105", { state: "closed", hoursKind: "regular" }),
  ];
  const okAnswer = (places) => ({ status: "ok", attribution: "Google Maps", places });
  // Installs the stubs on the frame. answers: a list of server answers, used in order for requests that carry a token; the first token-less request gets "check".
  function stub(g, answers, opts) {
    const o = opts || {}, calls = [], widgets = [];
    g.turnstile = { render: (box, cfg) => { widgets.push(cfg.action); setTimeout(() => cfg.callback("stub-token"), 0); return "wc"; }, remove: () => {} };
    if (o.noTurnstile) delete g.turnstile;
    let i = 0;
    g.fetch = async (url, init) => {
      const body = init && typeof init.body === "string" ? init.body : "";
      calls.push({ url: String(url), body, init: init || {} });
      if (!/\/api\/cafes$/.test(String(url))) throw new Error("unexpected request: " + url);
      const hasToken = /"token"/.test(body);
      const ans = !hasToken && !o.noCheck ? { status: "check" } : answers[Math.min(i++, answers.length - 1)];
      return { status: 200, json: async () => ans };
    };
    return { calls, widgets, cafeCalls: () => calls.filter((c) => /\/api\/cafes$/.test(c.url)) };
  }
  // The checks that carry the criteria, as functions, so a control below can run each on a deliberately broken box and see it fail.
  const P = {
    order: (g, want) => items(g).map((li) => li.querySelector(".cpn").textContent).join("|") === want.join("|"),
    allowedOnly: (g) => { const box = g.document.querySelector(".cafebox"); const tags = new Set(Array.from(box.querySelectorAll("*")).map((e) => e.tagName.toLowerCase()));
      return Array.from(tags).every((t) => ["h3", "div", "ol", "li", "a", "span", "details", "summary", "ul", "p", "img", "button"].indexOf(t) >= 0) && !box.querySelector("iframe, svg, canvas, video, picture, form, input, select, textarea, object, embed, script")
        && Array.from(box.querySelectorAll("img")).every((i) => i.classList.contains("gmp-logo") && i.alt === "Google Maps"); },
    noOsm: (g) => !g.document.querySelector(".cafebox .osmc, .cafebox a.osm") && !/OpenStreetMap|OSM/.test(g.document.querySelector(".cafebox").textContent),
    noStorage: (g) => Object.keys(g.localStorage).every((k) => k === "otr:theme") && g.sessionStorage.length === 0,
    usually: (g) => items(g).every((li, n) => { const t = li.querySelector(".clab").textContent, k = FIVE[n].hoursKind; return (k !== "regular" || /^Usually (open|closed) at /.test(t)) && (k !== "current" || /^(Open|Closed) at /.test(t)); }),
    creditText: (g) => { const a = g.document.querySelector(".cpanel .attr"); return !!a && Array.from(a.querySelectorAll(".gmt")).some((n) => n.textContent === "Google Maps" && n.getAttribute("translate") === "no") && a.querySelectorAll("img.gmp-logo").length === 2; },
    // S7: nothing is picked before the runner taps; every place (closed ones too) has an enabled pick button.
    nonePicked: (g) => items(g).length > 0 && items(g).every((li) => { const b = li.querySelector("button.cpick"); return !!b && !b.disabled && b.getAttribute("aria-pressed") === "false" && b.textContent === "Use as my stop"; }),
    // S3: the picked name is in the café panel and, in the plan, only inside a Google-credited panel (a .gpanel that holds the Google Maps logo); never in our own rows or sentences.
    nameOnlyInGoogle: (g, name) => {
      const w = g.document.createTreeWalker(g.document.body, 4), hits = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.indexOf(name) >= 0) hits.push(n.parentElement);
      return hits.length > 0 && hits.every((el) => { const gp = el.closest(".gpanel"); return !!gp && !!gp.querySelector(".gmp-attr img.gmp-logo"); });
    },
    // S4/L3/L8: nothing of the runner's starting point, no origin and no café name in what is sent or saved.
    cleanOut: (text, name, origin) => text.indexOf(name) < 0 && text.indexOf(origin) < 0 && !/origin=|saddr=/.test(text),
    noWords: (g) => !/best|recommend|top rated|rated|stars?\b|review/i.test(g.document.querySelector(".cafebox").textContent),
  };
  const tap = async (g) => { g.document.getElementById("cafe-go").click(); await wait(500); };
  const items = (g) => Array.from(g.document.querySelectorAll(".cafebox .cp"));
  const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); const v = m ? m[1].split(/[ ,\/]+/).filter(Boolean).map(Number) : [0, 0, 0, 0]; return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };

  async function run() {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith("otr:")) window.localStorage.removeItem(k);

    // ----- C1: nothing until the tap; the human check and the search only after it -----
    {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [okAnswer(FIVE)]);
      await wait(300);
      check("c1_zero_requests_before_tap", st.calls.length === 0 && st.widgets.length === 0 && !g.document.querySelector("script[src*=challenges]"), JSON.stringify(st.calls.map((c) => c.url)));
      check("c1_idle_box_has_no_heading_and_button_only", !g.document.querySelector(".cafebox h3") && !/Fuel Up/.test(g.document.body.textContent) && g.document.getElementById("cafe-go").textContent === "Show cafés" && items(g).length === 0 && !g.document.querySelector(".cafebox .gmp-attr"),
        g.document.querySelector(".cafebox").textContent);
      check("c1_box_sits_above_the_trip_card_in_the_stop_block", (() => { const b = g.document.querySelector(".cafebox"), t = g.document.querySelector(".trip, #trip-h"); return !!b && !!t && !!(b.compareDocumentPosition(t) & 4) && b.closest("fieldset").querySelector("legend").textContent.indexOf("Stop for coffee or breakfast?") === 0; })());
      await tap(g);
      const searches = st.cafeCalls().filter((c) => /"token"/.test(c.body));
      check("c1_one_search_after_one_tap", searches.length === 1 && st.cafeCalls().length === 2 && st.widgets.join() === "cafes", JSON.stringify(st.cafeCalls().map((c) => c.body)));
      check("c10_request_body_is_race_distance_token_only", searches.length === 1 && Object.keys(JSON.parse(searches[0].body)).join() === "race,distance,token" && JSON.parse(searches[0].body).race === "fixture-window-run-2026" && !/Zzyzx|lat|lng|address|from/.test(searches[0].body), searches[0] && searches[0].body);
      check("c1_request_options_private", st.cafeCalls().every((c) => c.init.method === "POST" && c.init.credentials === "omit" && c.init.cache === "no-store" && c.init.referrerPolicy === "strict-origin"));
    }

    // ----- C5, C4, C7: every place, in order, with our labels; closed is a label, never a removal -----
    for (const [width, label] of [[390, "phone"], [1280, "desktop"]]) {
      const g = await load(WIN, width, PG);
      const st = stub(g, [okAnswer(FIVE)]);
      await tap(g);
      const names = items(g).map((li) => li.querySelector(".cpn").textContent);
      check("c5_every_place_in_order_" + label, P.order(g, FIVE.map((p) => p.name)), names.join("|"));
      const labels = items(g).map((li) => li.querySelector(".clab").textContent);
      check("c4_c7_labels_" + label, labels.join("|") === ["Usually open at 11:30 AM start (Google Maps hours)", "Usually closed at 11:30 AM start (Google Maps hours)", "Hours unknown", "Open at 11:30 AM start (Google Maps hours)", "Usually closed at 11:30 AM start (Google Maps hours)"].join("|"), labels.join("|"));
      // R1: regular-hours labels say "Usually"; current-hours labels do not (the fixture's 4th place is the one current-hours place).
      check("r1_regular_hours_say_usually_and_current_hours_do_not_" + label, P.usually(g), labels.join("|"));
      check("c5_closed_place_keeps_its_name_and_is_not_greyed_" + label, (() => { const li = items(g)[1], a = li.querySelector(".cpn"), cs = g.getComputedStyle(a); return a.textContent === "Example Closed Bakery" && !li.hidden && cs.display !== "none" && cs.opacity === "1" && cs.visibility === "visible"; })());
      check("c7_hours_on_tap_" + label, (() => { const d = items(g)[0].querySelector("details"); return !!d && !d.open && d.querySelector("summary").textContent === "Hours from Google Maps" && d.querySelector("li").textContent === "Sunday: 6:30 AM – 5:00 PM" && !items(g)[2].querySelector("details"); })());
      check("c19_ranking_line_" + label, text(g, ".crank") === "Listed nearest first, in Google Maps' order.", text(g, ".crank"));
      check("c5_no_ranking_words_" + label, P.noWords(g), g.document.querySelector(".cafebox").textContent);
      // C3: only text, links, one list and the logo; each place links to Google Maps.
      check("c3_only_the_allowed_elements_" + label, P.allowedOnly(g), "");
      check("c3_images_are_only_the_google_logo_" + label, Array.from(g.document.querySelectorAll(".cafebox img")).every((i) => i.classList.contains("gmp-logo") && i.alt === "Google Maps"));
      check("c3_each_place_links_to_google_maps_" + label, items(g).every((li, n) => { const a = li.querySelector("a.cpn"); return a.href === FIVE[n].mapsUri && a.target === "_blank" && a.rel === "noopener noreferrer"; }));
      // Text only: the name with & and quotes is shown as typed, and no element was made from it.
      check("text_not_html_" + label, names[3] === FIVE[3].name && items(g)[3].querySelector(".cpn").children.length === 0, names[3]);
      // C17: the provider name shows beside the logo, linked.
      const attr = g.document.querySelector(".cpanel .attr");
      check("c17_provider_attribution_" + label, !!attr && Array.from(attr.children).map((c) => c.textContent.replace(/\s+/g, " ").trim()).join("|") === "Listed nearest first, in Google Maps' order.|Places from|Google Maps and Example Listings" && attr.querySelector("a").href === "https://listings.example.test/a", attr && attr.textContent);
      // R2: the credit carries the words "Google Maps" as text (not only the logo) when a provider is named; the logo stays.
      check("r2_credit_has_google_maps_as_text_and_the_logo_" + label, P.creditText(g), attr && attr.textContent);
      // C24: no OpenStreetMap text or credit inside the Google panel.
      check("c24_no_osm_in_the_cafe_panel_" + label, P.noOsm(g));
      // C13: nothing stored, URL unchanged, no café in the saved keys.
      check("c13_nothing_stored_" + label, P.noStorage(g) && g.location.hash === WIN && !g.location.search.match(/cafe/i));
    }

    // ----- C16: the Google panel (option B) holds the places and the logo credit -----
    for (const scheme of ["light", "dark"]) {
      const g = await load(WIN, 390, PG);
      for (let i = 0; i < 40 && !g.document.querySelector('.tp input[value="light"]'); i++) await wait(50);
      g.document.querySelector('.tp input[value="' + scheme + '"]').click(); await wait(450);
      stub(g, [okAnswer(FIVE)]); await tap(g);
      const p = g.document.querySelector(".cafebox .gpanel"), cs = g.getComputedStyle(p), bad = [];
      const GTINT = scheme === "dark" ? "rgb(27, 42, 71)" : "rgb(232, 238, 248)";
      if (cs.backgroundColor !== GTINT || rgba(cs.backgroundColor)[3] !== 1 || cs.backgroundImage !== "none") bad.push("fill " + cs.backgroundColor + " " + cs.backgroundImage);
      if (cs.borderTopWidth !== "1px" || cs.borderTopStyle !== "solid" || cs.borderTopLeftRadius !== "12px") bad.push("border " + cs.borderTopWidth + " " + cs.borderTopLeftRadius);
      const imgs = Array.from(p.querySelectorAll(".gmp-attr img")), vis = imgs.filter((i) => g.getComputedStyle(i).display !== "none");
      if (imgs.length !== 2 || vis.length !== 1) bad.push("logos " + imgs.length + "/" + vis.length);
      else {
        const img = vis[0], want = scheme === "dark" ? "GoogleMaps_Logo_White.svg" : "GoogleMaps_Logo_Gray.svg";
        for (let i = 0; i < 40 && !img.complete; i++) await wait(50);
        if (img.src.split("/").pop() !== want) bad.push("logo file " + img.src.split("/").pop());
        const r = img.getBoundingClientRect(), b = p.getBoundingClientRect();
        if (Math.round(r.height) < 16 || Math.round(r.height) > 19) bad.push("logo height " + r.height);
        const edge = [r.left - (b.left + 1), (b.right - 1) - r.right, r.top - (b.top + 1), (b.bottom - 1) - r.bottom];
        if (edge[0] < 10 || edge[1] < 10 || edge[2] < 10 || edge[3] < 5) bad.push("clear space " + edge.map((n) => n.toFixed(1)).join("/"));
        const attrBox = p.querySelector(".attr").getBoundingClientRect();
        if (attrBox.top > r.top - 10 + 0.5) bad.push("the rule above the credit sits inside the logo's top clear space");
      }
      if (!/^(Listed nearest first, in Google Maps' order\.\|)?Places from(\|Google Maps and .+)?$/.test(Array.from(p.querySelector(".attr").children).map((c) => c.textContent.replace(/\s+/g, " ").trim()).join("|"))) bad.push("credit text " + p.querySelector(".attr").textContent);
      if (p.querySelectorAll(".cp").length !== 5 || g.document.querySelectorAll(".gmp-attr").length !== 1) bad.push("one panel, one logo expected");
      check("c16_cafe_panel_" + scheme, bad.length === 0, bad.join("; "));
      // C18: our label is our type (italic, not Google's), the place name is a link; no other Google mark.
      check("c18_our_label_style_" + scheme, g.getComputedStyle(g.document.querySelector(".clab")).fontStyle === "italic" && g.document.querySelectorAll(".cafebox img").length === 2);
    }

    // ----- no cafés / empty and every stop signal -> the fallback with the Google Maps search link and "add your own stop" -----
    {
      const g = await load(WIN, 390, PG);
      stub(g, [okAnswer([])]); await tap(g);
      check("empty_answer_says_none_and_offers_the_search_link", text(g, ".cnone") === "No cafés found near the start." && !!g.document.querySelector(".cafebox a.cfall") && items(g).length === 0, g.document.querySelector(".cafebox").textContent);
    }
    for (const reason of ["paused", "daily", "limit", "verify", "unavailable", "region"]) {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [{ status: "handoff", reason }]); await tap(g);
      const a = g.document.querySelector(".cafebox a.cfall");
      const u = a ? new URL(a.href) : null;
      check("c25_fallback_after_" + reason, items(g).length === 0 && text(g, ".cafebox p.plain") === "Cafés aren't available right now." && !!u && u.origin === "https://www.google.com" && u.searchParams.get("query") === "coffee and breakfast near Saanich Fairground, Central Saanich, BC"
        && a.target === "_blank" && a.rel === "noopener noreferrer" && !!g.document.getElementById("cs") && !g.document.querySelector(".cafebox .gmp-attr"), g.document.querySelector(".cafebox").textContent);
      check("c25_no_retry_after_" + reason, st.cafeCalls().filter((c) => /"token"/.test(c.body)).length <= 1 && g.document.getElementById("cafe-go") === null);
    }
    // C20: switched off (the server answers "paused" to the first request): one request, no human check, no widget, no outside script.
    {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [], { noCheck: true, noTurnstile: true });
      g.fetch = async (url, init) => { st.calls.push({ url: String(url), body: init.body, init }); return { status: 200, json: async () => ({ status: "handoff", reason: "paused" }) }; };
      await tap(g);
      check("c20_off_state_one_request_no_human_check", st.calls.length === 1 && !/"token"/.test(st.calls[0].body) && st.widgets.length === 0 && !g.document.querySelector("script[src*=challenges]") && !g.document.getElementById("chuman").hasChildNodes(), JSON.stringify(st.calls.map((c) => c.body)));
      check("c20_off_state_shows_the_fallback", !!g.document.querySelector(".cafebox a.cfall") && items(g).length === 0);
    }
    // A bad answer from the server (markup in a name, a link off Google, too many places, a network failure): the fallback, never a repaired place.
    for (const [name, ans] of [["markup", okAnswer([placeOf("Example <b>x</b>", "1")])], ["offsite_link", okAnswer([Object.assign(placeOf("Example", "1"), { mapsUri: "https://evil.example.test/" })])],
      ["too_many", okAnswer(Array.from({ length: 21 }, (_, i) => placeOf("Example " + i, String(i))))], ["not_json", null]]) {
      const g = await load(WIN, 390, PG);
      stub(g, [ans]);
      if (ans === null) { const f = g.fetch; g.fetch = async (u, i) => { const r = await f(u, i); return /"token"/.test(i.body) ? { status: 200, json: async () => { throw new Error("bad json"); } } : r; }; }
      await tap(g);
      check("bad_answer_" + name + "_gives_the_fallback", items(g).length === 0 && !!g.document.querySelector(".cafebox a.cfall") && !g.document.querySelector(".cafebox b"), g.document.querySelector(".cafebox").textContent);
    }

    // ----- C13: the plan, the trip request, the share block and print carry no café -----
    {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [okAnswer(FIVE)]); await tap(g);
      const tripCalls = [];
      const base = g.fetch;
      g.fetch = async (u, i) => { if (/trip-time/.test(String(u))) { tripCalls.push({ u: String(u), body: i.body }); return { status: 200, json: async () => ({ status: "ok", minutes: 35, km: 21, attribution: "Google Maps" }) }; } return base(u, i); };
      const sv = g.document.getElementById("s"); sv.value = "Zzyzx Cafe Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
      g.document.querySelector("form button[type=submit]").click(); await wait(600);
      const page = g.document.body.textContent;
      check("c13_plan_and_trip_request_carry_no_google_cafe", tripCalls.length === 1 && !/Example (Open|Closed|No Hours|Last)|Donuts/.test(tripCalls[0].body) && !("stop" in JSON.parse(tripCalls[0].body)) && !/Example (Open|Closed|No Hours|Last)|Donuts/.test(Array.from(g.document.querySelectorAll(".trow")).map((r) => r.textContent).join(" ")), tripCalls[0] && tripCalls[0].body);
      check("c13_share_block_has_no_cafe_checkbox", !/Include .* in your friend's directions|Example Open Cafe/.test(page) && !g.document.querySelector("[href*=Example]"), (/Include .* in your friend's directions|Example Open Cafe/.exec(page) || ["no text hit"])[0] + " | " + Array.from(g.document.querySelectorAll("[href*=Example]")).map((x) => x.href).join(","));
      check("c13_nothing_stored_after_plan", Object.keys(g.localStorage).every((k) => k === "otr:theme") && g.sessionStorage.length === 0 && g.location.hash.indexOf("cafe") < 0);
      const hidden = [];
      for (const sh of g.document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) if (r.media && /print/.test(r.media.mediaText)) for (const ir of r.cssRules) if (ir.style && ir.style.display === "none") hidden.push(ir.selectorText); }
      check("c13_print_hides_the_cafe_box", hidden.some((rule) => rule.split(",").some((sel) => sel.trim() === ".cafebox")), hidden.join(" | "));
      check("c20_tap_made_no_request_to_any_other_host", st.calls.every((c) => /\/api\/cafes$/.test(c.url)));
    }

    // ----- S1-S8, L1-L9: a picked café as the timeline stop, and the Google Maps trip link -----
    const NAME = "Example Closed Bakery", PICK = "EXAMPLE_ID_102", ORIGIN = "Zzyzx Cafe Origin";
    const tripOk = { status: "ok", minutes: 35, km: 21, attribution: "Google Maps" };
    // Taps Show cafés, then stubs the trip endpoint (and records its calls); returns the recorders.
    async function openBox(width) {
      const g = await load(WIN, width || 390, PG);
      const st = stub(g, [okAnswer(FIVE)]); await tap(g);
      const tripCalls = [], base = g.fetch;
      g.fetch = async (u, i) => { if (/trip-time/.test(String(u))) { tripCalls.push({ u: String(u), body: i.body }); return { status: 200, json: async () => tripOk }; } return base(u, i); };
      return { g, st, tripCalls, all: () => st.calls.length + tripCalls.length };
    }
    const pressed = (g) => Array.from(g.document.querySelectorAll(".cafebox .cpick")).map((b) => b.getAttribute("aria-pressed") === "true");
    const typeStart = (g, v) => { const sv = g.document.getElementById("s"); sv.value = v; sv.dispatchEvent(new g.Event("input", { bubbles: true })); };
    const finalize = async (g) => { g.document.querySelector("form button[type=submit]").click(); await wait(700); };
    {
      // S7: every place pickable, none picked; closed place too; no ranking words.
      const { g } = await openBox();
      check("s7_every_place_has_an_enabled_pick_button_and_none_is_picked", P.nonePicked(g) && items(g).length === 5, pressed(g).join());
      check("s7_no_best_or_recommended_marker", P.noWords(g) && !/best|recommend/i.test(g.document.querySelector(".cafebox").textContent));
      // pick the closed bakery, then unpick, then pick again
      g.document.getElementById("cpick-1").click(); await wait(60);
      check("s7_a_closed_place_can_be_picked", pressed(g).join() === "false,true,false,false,false" && g.document.getElementById("cpick-1").textContent === "Your stop. Tap to remove." && g.document.activeElement === g.document.getElementById("cpick-1"), pressed(g).join());
      g.document.getElementById("cpick-3").click(); await wait(60);
      check("s7_picking_another_moves_the_pick_there_is_one_at_a_time", pressed(g).join() === "false,false,false,true,false", pressed(g).join());
      g.document.getElementById("cpick-3").click(); await wait(60);
      check("s7_tapping_the_pick_again_removes_it", P.nonePicked(g), pressed(g).join());
      check("s4_picking_stores_nothing_and_changes_no_url", P.noStorage(g) && g.location.hash === WIN && !/cafe|EXAMPLE_ID/i.test(g.location.href));
    }
    {
      // S8: a picked café and a typed stop are mutually exclusive, both ways.
      const { g } = await openBox();
      const own = g.document.getElementById("cs");
      own.value = "My Own Cafe"; own.dispatchEvent(new g.Event("input", { bubbles: true })); await wait(40);
      g.document.getElementById("cpick-0").click(); await wait(60);
      check("s8_picking_a_cafe_clears_a_typed_stop", own.value === "" && pressed(g)[0] === true, own.value + "|" + pressed(g).join());
      own.value = "Another Own Stop"; own.dispatchEvent(new g.Event("input", { bubbles: true })); await wait(60);
      check("s8_typing_a_stop_clears_a_picked_cafe", P.nonePicked(g), pressed(g).join());
      // a typed stop is still sent as before (no coordinates, so no stop in the request), and with no pick no place ID is sent
      const t = await openBox();
      const own2 = t.g.document.getElementById("cs"); own2.value = "My Own Cafe"; own2.dispatchEvent(new t.g.Event("input", { bubbles: true }));
      typeStart(t.g, ORIGIN); await finalize(t.g);
      check("s8_a_typed_stop_alone_sends_no_place_id", t.tripCalls.length === 1 && !/stopPlaceId/.test(t.tripCalls[0].body), t.tripCalls[0] && t.tripCalls[0].body);
    }
    {
      // S2, S3, S4, L1 to L8, with a pick on the phone.
      const { g, tripCalls, all } = await openBox();
      g.document.getElementById("cpick-1").click(); await wait(60);
      typeStart(g, ORIGIN); await finalize(g);
      const body = tripCalls.length === 1 ? JSON.parse(tripCalls[0].body) : null;
      check("s2_trip_request_carries_the_place_id_only", !!body && Object.keys(body).join() === "race,distance,mode,from,stopPlaceId,token" && body.stopPlaceId === PICK && !/Example|lat|lng|"stop"/.test(tripCalls[0].body), tripCalls[0] && tripCalls[0].body);
      const snap = g.document.querySelector(".snap"), tl = g.document.querySelector(".tlc");
      const rowTitles = Array.from(g.document.querySelectorAll(".tl > .trow strong")).map((e) => e.textContent);
      check("s3_our_stop_row_and_sentences_do_not_name_the_cafe", rowTitles.indexOf("Stop (30 min)") >= 0 && snap.textContent.indexOf(NAME) < 0 && !!snap.querySelector(".hint.brk") && /30 min stop[^a]/.test(snap.querySelector(".hint.brk").textContent), rowTitles.join("|") + " / " + (snap.querySelector(".hint.brk") || {}).textContent);
      check("s3_the_name_shows_only_inside_a_google_credited_panel", P.nameOnlyInGoogle(g, NAME) && g.document.querySelectorAll(".cstop .gpanel .gmp-attr img.gmp-logo").length === 2 && g.document.querySelector(".cstop .cstopn").textContent === NAME, "");
      check("s3_the_timeline_panel_has_no_other_text_than_the_name_and_the_credit", g.document.querySelector(".cstop .gpanel").textContent.replace(/\s+/g, " ").trim() === NAME + "Places from", g.document.querySelector(".cstop .gpanel").textContent);
      const mapsA = g.document.querySelector(".cmaps a");
      const mu = mapsA ? new URL(mapsA.href) : null;
      check("l4_runner_link_is_text_only_and_opens_google_maps_safely", !!mapsA && mapsA.textContent === "Open this trip in Google Maps" && mapsA.children.length === 0 && mapsA.target === "_blank" && mapsA.rel === "noopener noreferrer" && mu.origin === "https://www.google.com", mapsA && mapsA.outerHTML);
      check("l1_l3_runner_link_has_the_place_id_and_may_carry_the_runners_own_origin", !!mu && mu.searchParams.get("waypoint_place_ids") === PICK && mu.searchParams.get("origin") === ORIGIN && mu.searchParams.get("waypoints") === "Saanich Fairground, Central Saanich, BC" && mapsA.href.indexOf("Example") < 0 && mapsA.href.length <= 2048, mapsA && mapsA.href);
      check("s4_nothing_stored_and_url_unchanged_after_the_plan", P.noStorage(g) && g.location.hash.indexOf("cafe") < 0 && !/EXAMPLE_ID|Example/.test(g.location.href));
      // print: the name panel and the link are hidden; the row title stays "Stop (30 min)"
      const hidden = [];
      for (const sh of g.document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) if (r.media && /print/.test(r.media.mediaText)) for (const ir of r.cssRules) if (ir.style && ir.style.display === "none") hidden.push(ir.selectorText); }
      const printHides = (sel) => hidden.some((h2) => h2.split(",").map((x) => x.trim()).indexOf(sel) >= 0);
      check("s4_print_hides_the_name_panel_and_keeps_the_generic_row", printHides(".cstop") && printHides(".cafebox") && printHides(".cmaps") && rowTitles.indexOf("Stop (30 min)") >= 0, hidden.join(" | "));

      // L6/L7/L8: share, copy and calendar, all in the browser with no request
      const before = all();
      const sent = [], copied = [], blobs = [];
      Object.defineProperty(g.navigator, "share", { configurable: true, value: async (d) => { sent.push(d); } });
      Object.defineProperty(g.navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
      g.URL.createObjectURL = (b) => { blobs.push(b); return "blob:stub"; };
      g.HTMLAnchorElement.prototype.click = function () { /* no real download in the test */ };
      g.document.querySelector(".s-entry").click(); await wait(120);
      const acts = Array.from(g.document.querySelectorAll("#share-dlg .opt"));
      const byName = (n) => acts.find((b) => b.textContent === n);
      const gets = Array.from(g.document.querySelectorAll("#share-dlg .gets li")).map((li) => li.textContent.replace(/^[✓–]/, ""));
      check("l7_dialog_says_what_the_friend_gets", gets.indexOf("Includes a Google Maps link with your café stop; your starting point isn't included.") === 3 && gets.indexOf("Directions in Google Maps to the race") === 2, gets.join(" || "));
      byName("Send").click(); await wait(80);
      byName("Copy link").click(); await wait(80);
      byName("Calendar").click(); await wait(120);
      const ics = blobs.length ? await blobs[0].text() : "";
      const shareText = sent.length ? sent[0].text : "", ours = sent.length ? sent[0].url : "";
      const linkOf = (t) => { const m = /https:\/\/www\.google\.com\/maps\/dir\/\?[^\s]*/.exec(t.replace(/\r\n /g, "")); return m ? m[0] : ""; };
      check("l1_l3_l7_shared_text_has_a_maps_link_with_the_id_and_no_origin_or_name", sent.length === 1 && /waypoint_place_ids=EXAMPLE_ID_102/.test(linkOf(shareText)) && P.cleanOut(shareText, NAME, ORIGIN) && P.cleanOut(JSON.stringify(sent[0]), NAME, ORIGIN) && shareText.indexOf("Google Maps trip with a café stop:") >= 0, JSON.stringify(sent));
      check("l7_our_own_share_link_is_unchanged_it_never_holds_a_cafe", /^http:\/\/127\.0\.0\.1:\d+\/#plan=v1&race=fixture-window-run-2026&mode=drive&d=8K$/.test(ours), ours);
      check("l7_copy_carries_our_link_then_the_maps_link", copied.length === 1 && copied[0].split("\n")[0] === ours && /waypoint_place_ids=EXAMPLE_ID_102/.test(linkOf(copied[0])) && P.cleanOut(copied[0], NAME, ORIGIN), copied[0]);
      check("l8_calendar_has_the_id_link_and_no_cafe_name_origin_or_start", ics.length > 0 && /waypoint_place_ids=EXAMPLE_ID_102/.test(linkOf(ics)) && P.cleanOut(ics.replace(/\r\n /g, ""), NAME, ORIGIN) && !/Example|Zzyzx/.test(ics.replace(/EXAMPLE_ID_102/g, "")), ics.slice(0, 400));
      check("l6_building_and_sharing_made_no_request_and_stored_nothing", all() === before && P.noStorage(g), String(all() - before));
      // controls (planted): each predicate must fail on a broken input
      check("control_name_check_fails_when_the_name_is_in_our_own_row", (() => { const row = Array.from(g.document.querySelectorAll(".tl .trow strong")).find((e) => e.textContent === "Stop (30 min)"); const was = row.textContent; row.textContent = was + " " + NAME; const r = P.nameOnlyInGoogle(g, NAME); row.textContent = was; return r === false; })());
      check("control_clean_out_fails_on_an_origin_a_name_and_a_start", P.cleanOut(shareText + " origin=x", NAME, ORIGIN) === false && P.cleanOut(shareText + " " + NAME, NAME, ORIGIN) === false && P.cleanOut(shareText + " " + ORIGIN, NAME, ORIGIN) === false && P.cleanOut(shareText, NAME, ORIGIN) === true);
    }
    {
      // S4: the pick clears when the distance changes; S2: transit takes no stop and clears it.
      const { g } = await openBox();
      g.document.getElementById("cpick-2").click(); await wait(60);
      const sel = g.document.getElementById("d"); sel.value = ""; sel.dispatchEvent(new g.Event("change", { bubbles: true })); await wait(80);
      check("s4_the_pick_clears_when_the_distance_changes", !!g.document.getElementById("cafe-go") && !g.document.querySelector(".cpick[aria-pressed=true]") && items(g).length === 0);
      const t = await openBox();
      t.g.document.getElementById("cpick-2").click(); await wait(60);
      t.g.document.querySelector("input[name=m][value=transit]").click(); await wait(80);
      t.g.document.querySelector("input[name=m][value=drive]").click(); await wait(80);
      check("s2_transit_keeps_no_stop_and_clears_the_pick", P.nonePicked(t.g), pressed(t.g).join());
      typeStart(t.g, ORIGIN); await finalize(t.g);
      check("s2_after_transit_no_place_id_is_sent", t.tripCalls.length === 1 && !/stopPlaceId/.test(t.tripCalls[0].body), t.tripCalls[0] && t.tripCalls[0].body);
      check("s2_no_pick_means_no_maps_link_and_no_cafe_row", !t.g.document.querySelector(".cmaps, .cstop") && !t.g.document.querySelector(".snap").textContent.match(/Stop \(30 min\)/));
    }
    {
      // Desktop: the same pick, in the two-column page.
      const { g, tripCalls } = await openBox(1280);
      g.document.getElementById("cpick-0").click(); await wait(60);
      typeStart(g, ORIGIN); await finalize(g);
      check("s3_desktop_name_only_inside_google_panels", tripCalls.length === 1 && /stopPlaceId/.test(tripCalls[0].body) && P.nameOnlyInGoogle(g, "Example Open Cafe") && !!g.document.querySelector(".cstop .gpanel .gmp-attr") && g.document.querySelector(".snap").textContent.indexOf("Example Open Cafe") < 0);
    }
    {
      // A search with the pick: a Google answer whose place has no valid ID is refused, so nothing can be picked half-way.
      const g = await load(WIN, 390, PG);
      stub(g, [okAnswer([Object.assign(placeOf("Example No Id", "9"), { id: "x" })])]); await tap(g);
      check("s1_a_place_with_a_bad_id_gives_the_fallback_not_a_half_list", items(g).length === 0 && !!g.document.querySelector(".cafebox a.cfall") && !g.document.querySelector(".cpick"));
    }

    // Transit takes no stops: the box goes with the stop block, and back again.
    {
      const g = await load(WIN, 390, PG);
      stub(g, [okAnswer(FIVE)]); await tap(g);
      g.document.querySelector("input[name=m][value=transit]").click(); await wait(80);
      check("transit_hides_the_cafe_box", !g.document.querySelector(".cafebox"));
      g.document.querySelector("input[name=m][value=drive]").click(); await wait(80);
      check("results_survive_a_mode_change_in_memory_only", items(g).length === 5 && Object.keys(g.localStorage).every((k) => k === "otr:theme"), String(items(g).length));
    }

    // ----- C2: no café content on the home, race-list or race pages; no ranking or filter by cafés -----
    {
      const g = await load("", 390, "journey.app.html");
      check("c2_home_has_no_cafe_content", !g.document.querySelector(".cafebox, .cpanel, .gmp-attr, #cafe-go") && !/cafés?\b|coffee/i.test(g.document.querySelector("main").textContent.replace(/local dining spots/gi, "")), g.document.querySelector("main").textContent.slice(0, 200));
      const r = await load("#/race/harriers-pioneer-8k-2027", 390, "journey.app.html");
      check("c2_race_page_has_no_cafe_content", !r.document.querySelector(".cafebox, .cpanel, .gmp-attr, #cafe-go") && !/Show cafés|Coffee & breakfast/.test(r.document.body.textContent));
    }

    // ----- Board r6: loading, unavailable label, footer, picked card; no overflow at 320/375/390 and desktop, both themes -----
    // An element overflows when it pokes out of its container's box (or has more content than its own width) or the page scrolls sideways.
    const OVER_SEL = ".pform, fieldset, .cpanel, .cp, .cpn, .clab, .attr, .cred, .cred > span, .pair, .gmp-attr, .tlc, .tlc .tl, .cstop, .cstopp, .cstopn, .tlsrc, .tlsrc .foot-note, .cmaps, .tlpick, .tl > .gpanel, .tl > .gpanel .attr, .tl > .gpanel .step";
    const overflowing = (g) => {
      const bad = [], d = g.document, tol = 0.5;
      for (const e of d.querySelectorAll(OVER_SEL)) {
        const r = e.getBoundingClientRect(), c = e.parentElement && e.parentElement.closest(".gpanel, .tlc, .pform, .tlsrc, .cred, .pair, .cstop, .cp, section"), cr = c ? c.getBoundingClientRect() : null;
        if (r.width === 0) continue;
        if (cr && (r.right > cr.right + tol || r.left < cr.left - tol)) bad.push((e.className || e.tagName) + " leaves " + (c.className || c.tagName));
        if (e.tagName !== "FIELDSET" && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) bad.push((e.className || e.tagName) + " scrolls " + e.scrollWidth + ">" + e.clientWidth);
      }
      const root = d.documentElement;
      if (root.scrollWidth > g.innerWidth + 1) bad.push("page scrolls sideways " + root.scrollWidth + ">" + g.innerWidth);
      return bad;
    };
    // The headless frame draws a 15px classic scrollbar that phones do not have (they overlay); hide it so the widths match a phone.
    const noBar = (g) => { g.document.documentElement.style.setProperty("scrollbar-width", "none"); g.document.body.style.setProperty("scrollbar-width", "none"); };
    const setTheme = async (g, scheme) => { for (let i = 0; i < 40 && !g.document.querySelector('.tp input[value="light"]'); i++) await wait(50); g.document.querySelector('.tp input[value="' + scheme + '"]').click(); await wait(450); };
    {
      // Loading (board r6): visible "Getting cafés…" at .hint size and muted colour, opacity .55; the button is not dimmed.
      const g = await load(WIN, 390, PG);
      stub(g, [okAnswer(FIVE)]);
      g.fetch = () => new Promise(() => {}); // never answers: stays loading
      g.document.getElementById("cafe-go").click(); await wait(100);
      const l = g.document.querySelector(".cafebox .load"), cs = l && g.getComputedStyle(l), hs = g.getComputedStyle(g.document.querySelector(".hint"));
      check("r6_loading_text_size_colour_and_opacity", !!l && l.textContent === "Getting cafés…" && cs.fontSize === hs.fontSize && cs.color === hs.color && cs.opacity === "0.55" && g.getComputedStyle(g.document.getElementById("cafe-go")).opacity === "1", l && (l.textContent + "|" + cs.fontSize + "|" + cs.opacity));
    }
    {
      // Unavailable: the own-stop label is U's wording, and no Google logo.
      const g = await load(WIN, 390, PG);
      const before = g.document.querySelector("label[for=cs]").textContent;
      stub(g, [{ status: "handoff", reason: "unavailable" }]); await tap(g);
      check("r6_unavailable_own_stop_label_and_no_logo", before === "Or add your own stop" && g.document.querySelector("label[for=cs]").textContent === "Add your own cafe to stop at" && !g.document.querySelector(".cafebox .gmp-attr") && !g.document.querySelector(".cafebox img"), g.document.querySelector("label[for=cs]").textContent);
    }
    // Routes (Leave) panel in the timeline = the café sub-panel's box: flat --gtint, 1px --gline on all four sides, inner rules --line, never touching the card edge.
    const routesPanelBad = (g, scheme) => {
      const bad = [], gp = g.document.querySelector(".tlc .tl > .gpanel"), card = g.document.querySelector(".tlc");
      if (!gp) return ["no Routes panel"];
      const sc = g.getComputedStyle(gp), cr = card.getBoundingClientRect(), r = gp.getBoundingClientRect();
      const gline = scheme === "dark" ? "rgb(95, 119, 163)" : "rgb(111, 124, 153)", gtint = scheme === "dark" ? "rgb(27, 42, 71)" : "rgb(232, 238, 248)", line = scheme === "dark" ? "rgb(34, 44, 64)" : "rgb(236, 236, 238)";
      if (sc.backgroundColor !== gtint || sc.backgroundImage !== "none") bad.push("tint " + sc.backgroundColor);
      for (const side of ["Top", "Right", "Bottom", "Left"]) if (sc["border" + side + "Width"] !== "1px" || sc["border" + side + "Color"] !== gline) bad.push("outline " + side + " " + sc["border" + side + "Width"] + " " + sc["border" + side + "Color"]);
      if (sc.marginLeft !== "0px" || sc.marginRight !== "0px") bad.push("margins " + sc.marginLeft + "/" + sc.marginRight);
      if (r.left - cr.left < 20 || cr.right - r.right < 20) bad.push("too close to the card edge " + (r.left - cr.left) + "/" + (cr.right - r.right));
      const att = gp.querySelector(".attr"); if (g.getComputedStyle(att).borderTopColor !== line) bad.push("credit rule " + g.getComputedStyle(att).borderTopColor);
      const cafe = g.document.querySelector(".cstopp"); if (cafe) { const cs = g.getComputedStyle(cafe); if (cs.backgroundColor !== sc.backgroundColor || cs.borderTopColor !== sc.borderTopColor || cs.borderTopWidth !== sc.borderTopWidth || cs.borderRadius !== sc.borderRadius) bad.push("differs from the café panel"); }
      const steps = gp.querySelectorAll(".step"); for (let i = 1; i < steps.length; i++) if (g.getComputedStyle(steps[i]).borderTopColor !== line) bad.push("inner step rule");
      if (!gp.querySelector(".gmp-attr img.gmp-logo") || gp.querySelector(".gmp-attr").getBoundingClientRect().height < 33) bad.push("logo or clear space");
      return bad;
    };
    for (const width of [320, 375, 390, 1280]) for (const scheme of ["light", "dark"]) {
      const tag = width + "_" + scheme;
      // the list state
      const { g, tripCalls } = await openBox(width);
      await setTheme(g, scheme); noBar(g);
      const lst = overflowing(g);
      check("r6_no_overflow_list_" + tag, lst.length === 0, lst.join("; "));
      const cred = g.document.querySelector(".cpanel .attr.cred");
      check("r6_credit_lines_one_per_item_" + tag, !!cred && getComputedStyle0(g, cred, "flexDirection") === "column" && cred.querySelector(".pair") && getComputedStyle0(g, cred.querySelector(".pair"), "whiteSpace") === "nowrap" && Array.from(cred.children).every((c) => c.getBoundingClientRect().height > 0), "");
      if (width === 375 && scheme === "light") {
        // negative control: a planted wide element must make the overflow check fail by name
        const bump = g.document.createElement("span"); bump.className = "cred-plant"; bump.textContent = "x"; bump.style.cssText = "display:block;width:900px;white-space:nowrap";
        g.document.querySelector(".cpanel .attr.cred").appendChild(bump);
        check("control_overflow_check_fails_on_a_planted_wide_credit_item", overflowing(g).length > 0, "");
        bump.remove();
      }
      // the picked state
      g.document.getElementById("cpick-3").click(); await wait(60); // the place with a provider
      typeStart(g, ORIGIN); await finalize(g);
      const pk = overflowing(g);
      check("r6_no_overflow_picked_" + tag, pk.length === 0 && !!g.document.querySelector(".tlpick .cstopp"), pk.join("; "));
      { const rb = routesPanelBad(g, scheme); check("r6_routes_panel_matches_cafe_panel_picked_" + tag, rb.length === 0, rb.join("; ")); }
      const card = g.document.querySelector(".tlpick"), sub = g.document.querySelector(".cstopp");
      if (card && sub) {
        const cc = g.getComputedStyle(card), sc = g.getComputedStyle(sub), cr = card.getBoundingClientRect(), sr = sub.getBoundingClientRect(), row = g.document.querySelector(".cstop").previousElementSibling.querySelector(".d").getBoundingClientRect();
        const outline = scheme === "dark" ? "rgb(58, 70, 96)" : "rgb(95, 95, 102)", gline = scheme === "dark" ? "rgb(95, 119, 163)" : "rgb(111, 124, 153)", gtint = scheme === "dark" ? "rgb(27, 42, 71)" : "rgb(232, 238, 248)";
        const bad = [];
        if (cc.borderTopWidth !== "1px" || cc.borderTopColor !== outline || cc.borderLeftColor !== outline || cc.borderBottomColor !== outline || cc.borderRightColor !== outline) bad.push("card outline " + cc.borderTopWidth + " " + cc.borderTopColor);
        if (cc.backgroundColor === gtint || cc.borderTopColor === gline) bad.push("card uses gtint or gline");
        if (sc.backgroundColor !== gtint || sc.borderTopColor !== gline || sc.borderRightColor !== gline || sc.borderBottomColor !== gline || sc.borderLeftColor !== gline || sc.borderTopWidth !== "1px") bad.push("sub-panel " + sc.backgroundColor + " " + sc.borderTopColor);
        if (sr.left - cr.left < 20 || cr.right - sr.right < 20 || sr.bottom > cr.bottom) bad.push("sub-panel too close to the card edge " + (sr.left - cr.left) + "/" + (cr.right - sr.right));
        if (sc.getPropertyValue("margin-left") !== (width >= 1024 ? "100px" : "0px")) bad.push("sub-panel margin-left " + sc.marginLeft);
        if (width >= 1024 ? Math.abs(sr.left - row.left) > 1 : sr.right < row.right - 1) bad.push("sub-panel not aligned to the row text column");
        if (g.getComputedStyle(g.document.querySelector(".cstopn")).fontWeight !== "400" || g.getComputedStyle(g.document.querySelector(".cstopn")).fontSize !== "17px") bad.push("name style");
        if (g.getComputedStyle(sub.querySelector(".attr")).borderTopColor !== (scheme === "dark" ? "rgb(34, 44, 64)" : "rgb(236, 236, 238)")) bad.push("inner rule not --line");
        check("r6_picked_card_and_sub_panel_" + tag, bad.length === 0, bad.join("; "));
      }
      // the sources footer: one per line, .foot-note size, café line with the provider, OSM linked, weather wording kept
      const lines = Array.from(g.document.querySelectorAll(".tlc .tlsrc .foot-note"));
      const osm = lines[1] && lines[1].querySelector("a");
      const ys = lines.map((l) => Math.round(l.getBoundingClientRect().top));
      check("r6_sources_footer_" + tag, lines.length === 3 && lines[0].textContent === "Weather forecast. Data Source: Environment and Climate Change Canada." && lines[1].textContent === "Start areas: © OpenStreetMap contributors" && !!osm && new URL(osm.href).host === "www.openstreetmap.org" && new URL(osm.href).pathname === "/copyright"
        && lines[2].textContent === "Cafés: Google Maps and Example Listings" && lines[2].querySelector(".gmt").getAttribute("translate") === "no" && ys[0] < ys[1] && ys[1] < ys[2] && lines.every((l) => g.getComputedStyle(l).fontSize === "13px" && g.getComputedStyle(l).lineHeight === "18px") /* .foot-note [CSS 77] on phone and desktop; .tlsrc resets the desktop override [CSS 321] */ && !g.document.querySelector(".tlsrc .gmp-attr, .tlsrc .gpanel"), lines.map((l) => l.textContent + "@" + g.getComputedStyle(l).fontSize + "/" + g.getComputedStyle(l).lineHeight).join(" / ") + " ys " + ys);
      check("r6_one_osm_credit_" + tag, g.document.querySelectorAll("a.osm, .osmc").length === 1 && !!g.document.querySelector(".tlsrc a.osm") && !g.document.querySelector("section[aria-labelledby=wx] .osmc"), String(g.document.querySelectorAll("a.osm, .osmc").length));
      check("r6_share_note_not_in_the_timeline_" + tag, !/Includes a Google Maps link with your/.test(g.document.querySelector(".tlc").textContent), "");
    }
    {
      // No café shown or picked: no café line in the footer.
      const g = await load(WIN, 390, PG);
      stub(g, [okAnswer(FIVE)]);
      g.fetch = async (u, i) => { if (/trip-time/.test(String(u))) return { status: 200, json: async () => tripOk }; return { status: 200, json: async () => ({ status: "check" }) }; };
      typeStart(g, ORIGIN); await finalize(g);
      const lines = Array.from(g.document.querySelectorAll(".tlc .tlsrc .foot-note")).map((l) => l.textContent);
      await setTheme(g, "light"); { const rb = routesPanelBad(g, "light"), ov = overflowing(g); check("r6_routes_panel_matches_cafe_panel_result_390", rb.length === 0 && ov.length === 0, rb.concat(ov).join("; ")); }
      check("r6_no_cafe_line_when_no_cafes_shown_or_picked", lines.length === 2 && !/Caf/.test(lines.join("")) && !g.document.querySelector(".tlpick"), lines.join(" / "));
    }

    // ----- controls: each carrying check must FAIL, by name, on a deliberately broken box -----
    {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [okAnswer(FIVE)]); await tap(g);
      const want = FIVE.map((p) => p.name), box = g.document.querySelector(".cafebox"), ol = box.querySelector("ol");
      check("control_baseline_passes_before_tampering", P.order(g, want) && P.allowedOnly(g) && P.noOsm(g) && P.noStorage(g) && P.noWords(g) && P.usually(g) && P.creditText(g));
      const lab = items(g)[0].querySelector(".clab"), labWas = lab.textContent; lab.textContent = "Open at 11:30 AM start (Google Maps hours)";
      check("control_usually_fails_on_a_flat_label_for_regular_hours", P.usually(g) === false);
      lab.textContent = labWas;
      const gmt = box.querySelector(".attr .gmt"); gmt.className = "x";
      check("control_credit_text_fails_when_the_words_Google_Maps_are_missing", P.creditText(g) === false);
      gmt.className = "gmt";
      const first = ol.firstElementChild; ol.removeChild(first);
      check("control_order_fails_when_a_closed_or_first_place_is_dropped", P.order(g, want) === false);
      ol.insertBefore(first, ol.firstElementChild); ol.appendChild(ol.firstElementChild);
      check("control_order_fails_when_places_are_re_sorted", P.order(g, want) === false);
      const img = g.document.createElement("img"); img.className = "photo"; box.appendChild(img);
      check("control_allowed_elements_fails_on_a_planted_photo", P.allowedOnly(g) === false);
      box.removeChild(img);
      const iframe = g.document.createElement("iframe"); box.appendChild(iframe);
      check("control_allowed_elements_fails_on_a_planted_map_frame", P.allowedOnly(g) === false);
      box.removeChild(iframe);
      const osm = g.document.createElement("p"); osm.className = "osmc"; osm.textContent = "\u00a9 OpenStreetMap contributors"; box.appendChild(osm);
      check("control_no_osm_fails_on_a_planted_osm_credit", P.noOsm(g) === false);
      box.removeChild(osm);
      const rate = g.document.createElement("span"); rate.textContent = "4.5 stars, the best"; box.appendChild(rate);
      check("control_no_ranking_words_fails_on_a_planted_rating", P.noWords(g) === false);
      box.removeChild(rate);
      g.localStorage.setItem("otr:cafe", "Example"); 
      check("control_no_storage_fails_on_a_planted_key", P.noStorage(g) === false);
      g.localStorage.removeItem("otr:cafe");
      check("control_zero_requests_check_would_fail_after_a_tap", st.calls.length > 0);
      check("control_none_picked_passes_at_first_and_fails_on_a_pre_selected_place", P.nonePicked(g) === true && (() => { const b = g.document.getElementById("cpick-0"); b.setAttribute("aria-pressed", "true"); const r = P.nonePicked(g); b.setAttribute("aria-pressed", "false"); return r === false; })());
      check("control_none_picked_fails_when_a_closed_place_has_no_pick_button", (() => { const b = g.document.getElementById("cpick-1"); b.disabled = true; const r = P.nonePicked(g); b.disabled = false; return r === false; })());
    }

    {
      // Issue 84: "Share or save" is on the desktop plan page too (ready panel only), and still once on the phone result page.
      const plan = async (width) => {
        const g = await load(WIN, width, PG);
        g.turnstile = { render: (box, cfg) => { setTimeout(() => cfg.callback("stub-token"), 0); return "wd"; }, remove: () => {} };
        g.fetch = async (u) => ({ status: 200, json: async () => (/trip-time/.test(String(u)) ? tripOk : { status: "check" }) });
        typeStart(g, ORIGIN); await finalize(g);
        return g;
      };
      let g = await plan(1280);
      const entry = g.document.querySelectorAll(".s-entry"), wx = g.document.querySelector(".pbody .wx, .pbody");
      check("i84_desktop_ready_has_one_share_or_save_under_the_weather", entry.length === 1 && !!entry[0].closest(".pbody") && /Share or save/.test(entry[0].textContent) && !!g.document.querySelector(".pbody") && (entry[0].closest(".pbody").lastElementChild.contains(entry[0])), entry.length + "|" + (entry[0] && entry[0].textContent));
      entry[0].click(); await wait(150);
      check("i84_desktop_share_or_save_opens_the_dialog", !!g.document.getElementById("share-dlg") && g.document.querySelectorAll("#share-dlg .opt").length > 0, "no dialog");
      g = await plan(1280);
      const other = g.document.querySelector('input[name=m]:not(:checked)'); other.click(); await wait(150);
      check("i84_desktop_changed_plan_has_no_share_or_save", !!g.document.querySelector(".pbody") && g.document.querySelectorAll(".s-entry").length === 0, g.document.querySelectorAll(".s-entry").length);
      g = await plan(390);
      check("i84_phone_result_has_exactly_one_share_or_save", g.document.querySelectorAll(".s-entry").length === 1, g.document.querySelectorAll(".s-entry").length);
    }

    const pass = results.filter((r) => r.ok).length, fail = results.length - pass;
    out.textContent = "";
    for (const r of results) { const p = document.createElement("p"); p.textContent = (r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? " — " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + pass + " passed, " + fail + " failed, 0 skipped";
    out.appendChild(last);
  }
  const getComputedStyle0 = (g, e, prop) => g.getComputedStyle(e)[prop];
  function text(g, sel) { const e = g.document.querySelector(sel); return e ? e.textContent.trim() : null; }
  run().catch((e) => {
    out.textContent = "";
    for (const r of results.filter((x) => !x.ok)) { const p = document.createElement("p"); p.textContent = "FAIL " + r.name + (r.detail ? " — " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + results.filter((x) => x.ok).length + " passed, " + (results.filter((x) => !x.ok).length + 1) + " failed, 0 skipped (" + e.message + ")";
    out.appendChild(last);
  });
})();
