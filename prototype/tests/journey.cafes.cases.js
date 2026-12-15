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
    creditText: (g) => { const a = g.document.querySelector(".cpanel .attr"); return !!a && Array.from(a.childNodes).some((n) => n.nodeType === 1 && n.classList.contains("gmt") && n.textContent === "Google Maps" && n.getAttribute("translate") === "no") && a.querySelectorAll("img.gmp-logo").length === 2; },
    noWords: (g) => !/best|recommend|top rated|rated|stars?\b|review/i.test(g.document.querySelector(".cafebox").textContent),
  };
  const tap = async (g) => { g.document.getElementById("cafe-go").click(); await wait(500); };
  const items = (g) => Array.from(g.document.querySelectorAll(".cafebox .cp"));
  const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); const v = m ? m[1].split(/[ ,\/]+/).filter(Boolean).map(Number) : [0, 0, 0, 0]; return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };

  async function run() {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith("otr:")) window.localStorage.removeItem(k);
    const TITLE = "Fuel Up. (Coffee / Breakfast)";

    // ----- C1: nothing until the tap; the human check and the search only after it -----
    {
      const g = await load(WIN, 390, PG);
      const st = stub(g, [okAnswer(FIVE)]);
      await wait(300);
      check("c1_zero_requests_before_tap", st.calls.length === 0 && st.widgets.length === 0 && !g.document.querySelector("script[src*=challenges]"), JSON.stringify(st.calls.map((c) => c.url)));
      check("c1_idle_box_has_title_and_button_only", g.document.querySelector(".cafebox h3").textContent === TITLE && g.document.getElementById("cafe-go").textContent === "Show cafés" && items(g).length === 0 && !g.document.querySelector(".cafebox .gmp-attr"),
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
      check("c17_provider_attribution_" + label, !!attr && attr.textContent.replace(/\s+/g, " ").trim() === "Places from \u00b7 Google Maps and Example Listings" && attr.querySelector("a").href === "https://listings.example.test/a", attr && attr.textContent);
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
      if (!/^Places from( \u00b7 Google Maps and .+)?$/.test(p.querySelector(".attr").textContent.replace(/\s+/g, " ").trim())) bad.push("credit text " + p.querySelector(".attr").textContent);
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
      check("c13_print_hides_the_cafe_box", hidden.some((sel) => g.document.querySelector(".cafebox") && g.document.querySelector(".cafebox").matches(sel)) || hidden.indexOf(".cafebox") >= 0, hidden.join(" | "));
      check("c20_tap_made_no_request_to_any_other_host", st.calls.every((c) => /\/api\/cafes$/.test(c.url)));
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
    }

    const pass = results.filter((r) => r.ok).length, fail = results.length - pass;
    out.textContent = "";
    for (const r of results) { const p = document.createElement("p"); p.textContent = (r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? " — " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + pass + " passed, " + fail + " failed, 0 skipped";
    out.appendChild(last);
  }
  function text(g, sel) { const e = g.document.querySelector(sel); return e ? e.textContent.trim() : null; }
  run().catch((e) => {
    out.textContent = "";
    for (const r of results.filter((x) => !x.ok)) { const p = document.createElement("p"); p.textContent = "FAIL " + r.name + (r.detail ? " — " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + results.filter((x) => x.ok).length + " passed, " + (results.filter((x) => !x.ok).length + 1) + " failed, 0 skipped (" + e.message + ")";
    out.appendChild(last);
  });
})();
