// Browser journey for the new app (PR2+): drives prototype/tests/journey.app.html (the real scripts, pinned clock) in a
// same-origin frame. Last line: "RESULT: N passed, M failed, 0 skipped". Nothing is skipped; nothing leaves the machine.
(function () {
  "use strict";
  const results = [];
  const frame = document.getElementById("app-frame");
  const out = document.getElementById("result");
  let loads = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? "" : String(detail || "") }); }

  function load(hash, width, page, extra) {
    return new Promise((resolve) => {
      frame.width = String(width || 390);
      frame.onload = async () => { await wait(150); resolve(frame.contentWindow); };
      loads += 1;
      frame.src = (page || "journey.app.html") + "?now=2026-12-09&n=" + loads + (extra || "") + (hash || "");
    });
  }
  const text = (w, sel) => { const el = w.document.querySelector(sel); return el ? el.textContent.trim() : null; };
  const all = (w, sel) => Array.from(w.document.querySelectorAll(sel)).map((e) => e.textContent.trim());
  const noSideScroll = (w) => w.document.documentElement.scrollWidth <= w.innerWidth + 1;

  async function run() {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith("otr:")) window.localStorage.removeItem(k);
    let errors = 0;

    // Home
    let w = await load("", 390);
    w.addEventListener("error", () => { errors++; });
    check("home_headline", text(w, "h1") === "Find your race,we'll map the rest.", text(w, "h1"));
    check("home_upcoming_first", all(w, ".car .sug-n")[0] === "Harriers Pioneer 8K", all(w, ".car .sug-n").join("|"));
    check("home_upcoming_meta", all(w, ".car .sug-m")[0] === "Sun, Jan 10, 2027 · Central Saanich · 8K", all(w, ".car .sug-m")[0]);
    check("home_search_hidden_first", w.document.getElementById("find").hidden === true);
    w.document.querySelector(".ready").click();
    await wait(50);
    check("ready_opens_search", w.document.getElementById("find").hidden === false && w.document.activeElement.id === "race");
    const input = w.document.getElementById("race");
    input.value = "sun run";
    input.dispatchEvent(new w.Event("input"));
    await wait(50);
    check("search_finds_sun_run", all(w, ".results .sug-n").join("|") === "Vancouver Sun Run", all(w, ".results .sug-n").join("|"));
    check("search_status", text(w, "[role=status]") === "1 race found", text(w, "[role=status]"));
    check("search_hides_upcoming", w.document.querySelector(".upcoming").hidden === true);
    input.value = "zzzz";
    input.dispatchEvent(new w.Event("input"));
    await wait(50);
    // States board: a bold line, then a separate muted line (U, Dec 9).
    check("search_none", all(w, ".results .none p").join("|") === "No BC race by that name.|Check the spelling or try a shorter name.", all(w, ".results .none p").join("|"));
    check("search_none_style", w.getComputedStyle(w.document.querySelector(".none .p")).fontWeight === "600" && w.getComputedStyle(w.document.querySelector(".none .p")).fontSize === "17px" && w.getComputedStyle(w.document.querySelector(".none .s")).fontSize === "15px");
    check("home_footer", text(w, ".foot-note") === "Not affiliated with race organizers." && !!w.document.querySelector('.foot a[href="privacy.html"]'));

    // Race page
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    check("race_title", text(w, "h1") === "Harriers Pioneer 8K", text(w, "h1"));
    check("race_eyebrow", text(w, ".eyebrow") === "SUNDAY · JANUARY 10, 2027", text(w, ".eyebrow"));
    check("race_start_line", text(w, ".title .sub") === "Starts 11:30 AM Pacific Time at Saanich Fairground, Central Saanich", text(w, ".title .sub"));
    check("race_sections", all(w, "details.sec h2").join("|") === "Race details|Race-day weather|Distances|Race-week checklist", all(w, "details.sec h2").join("|"));
    check("race_checklist_preview", all(w, "details.sec .pv")[3] === "Bib pickup on race day · parking on site · 2 details not announced yet", all(w, "details.sec .pv")[3]);
    const dts = all(w, "details.sec:nth-of-type(4) .k"), dds = all(w, "details.sec:nth-of-type(4) .v");
    check("race_bib_row", dts[0] === "Bib pickup" && dds[0] === "On race day at the start area · time not announced yet", dds[0]);
    check("race_disclaimer", all(w, ".side .hint").includes("Race details are continually updated - please check your organizer's site before you go. No medical advice offered."));
    const rep = w.document.querySelector(".report");
    check("race_report_link", rep && rep.href.startsWith("https://github.com/upsingh182/off-to-the-races/issues/new?template=correction.yml&title="), rep && rep.href);
    check("race_external_links_safe", Array.from(w.document.querySelectorAll('a[target="_blank"]')).every((a) => a.rel.includes("noopener") && a.href.startsWith("https://")));
    check("race_back_link", text(w, ".back") === "‹ Pick a different race");
    const det = w.document.querySelector("details.sec");
    det.open = true;
    await wait(30);
    check("race_details_open", all(w, "details.sec:first-of-type .k").join("|") === "Date|Start time|Start area|Terrain|Organizer");

    w = await load("#/race/not-a-race", 390);
    // States board: one error line in the error colour, with the alert icon (row 56).
    check("unknown_race", text(w, "p.err") === "This race is no longer listed. Check the organizer's site for news." && w.document.querySelector("p.err svg") !== null && w.document.querySelector("p.err").getAttribute("role") === "alert", text(w, "p.err"));
    w.document.body.setAttribute("data-theme", "light");
    check("unknown_race_style", w.getComputedStyle(w.document.querySelector("p.err")).fontSize === "15px" && w.getComputedStyle(w.document.querySelector("p.err")).color === "rgb(163, 38, 11)", w.getComputedStyle(w.document.querySelector("p.err")).color);
    w = await load("#/race/%3Cscript%3E", 390);
    check("hostile_hash_goes_home", text(w, "h1") === "Find your race,we'll map the rest.", text(w, "h1"));

    // Theme and running dot
    w = await load("#/race/kusam-klimb-2027", 390);
    const dark = w.document.querySelector('.tp input[value="dark"]');
    dark.click();
    await wait(30);
    check("theme_dark_applies", w.document.body.getAttribute("data-theme") === "dark");
    check("theme_saved_on_device_only", window.localStorage.getItem("otr:theme") === "dark");
    w = await load("", 390);
    check("theme_kept_on_next_visit", w.document.body.getAttribute("data-theme") === "dark");
    w.document.querySelector('.tp input[value="auto"]').click();
    await wait(30);
    check("theme_auto_clears_key", window.localStorage.getItem("otr:theme") === null);
    const pz = w.document.querySelector(".foot .pz");
    pz.click();
    await wait(30);
    check("dot_pause", w.document.body.classList.contains("paused") && pz.textContent.trim() === "Play my running dot", pz.textContent);

    // Planner (PR4)
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    const planLink = w.document.querySelector(".side a.plan-btn");
    check("plan_link_visible", planLink && planLink.textContent.trim() === "Plan my race" && planLink.getAttribute("href") === "#/plan/harriers-pioneer-8k-2027", planLink && planLink.outerHTML);
    w = await load("#/plan/harriers-pioneer-8k-2027", 390);
    check("plan_h1", text(w, "h1") === "Let's plan your race", text(w, "h1"));
    check("plan_distance_line", all(w, "#d option")[0] === "8K · starts 11:30 AM", all(w, "#d option").join("|"));
    const SENT = "Zzyzx Test Origin";
    const click = (el) => el.click();
    const setv = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
    const finalizeBtn = () => w.document.querySelector("form button[type=submit]");
    check("plan_finalize_label", finalizeBtn().textContent.trim() === "Finalize my plan");
    click(finalizeBtn()); await wait(100);
    check("plan_needs_address", text(w, ".err") === "Add a starting point so we can work out your trip.", text(w, ".err"));
    setv(w.document.getElementById("s"), SENT);
    check("plan_privacy_link", !!w.document.querySelector('.pform a[href="privacy.html"]'));
    click(w.document.querySelector('input[name=m][value=transit]')); await wait(100);
    check("plan_transit_no_stops", /Stops aren't offered with transit\./.test(w.document.body.textContent), "");
    check("plan_transit_is_automatic_first", text(w, "#trip-h") === "Your race-day trip", text(w, "#trip-h"));
    // Manual fallback: when the trip service hands off (paused), the runner picks the Maps time themselves.
    w.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "wm"; }, remove: () => {} };
    w.fetch = async () => ({ status: 200, json: async () => ({ status: "handoff", reason: "paused" }) });
    click(finalizeBtn()); await wait(300);
    check("plan_transit_how_long", text(w, "#trip-h") === "How long is the trip?", text(w, "#trip-h"));
    check("plan_transit_handoff_says_paused", /Automatic trip times are paused\./.test(w.document.body.textContent));
    const gl = w.document.querySelector(".maps a");
    check("plan_maps_links", gl && /^https:\/\/www\.google\.com\/maps\/dir\/\?/.test(gl.href) && w.document.querySelectorAll(".maps a")[1].href.startsWith("https://maps.apple.com/?"), gl && gl.href);
    check("plan_maps_new_tab_safe", gl.getAttribute("rel") === "noopener noreferrer" && gl.getAttribute("target") === "_blank");
    click(finalizeBtn()); await wait(100);
    check("plan_needs_time", text(w, ".err") === "Pick the trip time Google Maps shows so we can build your plan.", text(w, ".err"));
    click(w.document.querySelectorAll('input[name=tt]')[2]); await wait(50);
    click(finalizeBtn()); await wait(150);
    check("plan_result_h1", text(w, "h1") === "Your race plan", text(w, "h1"));
    check("plan_result_leave", text(w, ".snap .big") === "Leave at 9:45 AM", text(w, ".snap .big"));
    check("plan_result_arrive", /At the start area by 10:40 AM\. Race starts 11:30 AM\./.test(text(w, ".snap")), text(w, ".snap"));
    check("plan_result_rows", all(w, ".trow .tt").join(",") === "9:45 AM,10:40 AM,\u2014,10:50 AM,11:05 AM,11:20 AM,11:30 AM", all(w, ".trow .tt").join(","));
    check("plan_entered_credit", /Trip time from Maps, entered by you\./.test(w.document.body.textContent));
    check("plan_address_not_on_page", !w.document.body.textContent.includes("Zzyzx") && !w.location.href.includes("Zzyzx"), "address leaked into page text or URL");
    check("plan_nothing_saved", Object.keys(w.localStorage).every((k) => k === "otr:theme") && w.sessionStorage.length === 0, Object.keys(w.localStorage).join(","));
    click(w.document.querySelector(".back")); await wait(150);
    check("plan_edit_returns", text(w, "h1") === "Let's plan your race" && w.document.getElementById("s").value === SENT);
    w = await load("#/plan/harriers-pioneer-8k-2027", 390); // a fresh page: no hand-off remembered
    setv(w.document.getElementById("s"), SENT);
    click(w.document.querySelector('input[name=m][value=drive]')); await wait(100);
    check("plan_drive_est", /Estimates use typical Sunday morning traffic/.test(w.document.body.textContent));
    click(finalizeBtn()); await wait(1200);
    check("plan_human_check_blocked_is_handled", text(w, ".err") === "We couldn't check that you're human. Reload the page and try again.", text(w, ".err"));
    w = await load("#/plan/harriers-pioneer-8k-2027", 320);
    check("plan_no_side_scroll_320", noSideScroll(w), w.document.documentElement.scrollWidth + " > " + w.innerWidth);
    w = await load("#/plan/harriers-pioneer-8k-2027", 1280);
    check("plan_no_side_scroll_1280", noSideScroll(w));
    // PR2 review fixes: old saved plans are deleted, Royal Victoria 5K keeps its own pickup, data failure is said plainly
    window.localStorage.setItem("otr:race:old-2026", "{}");
    window.localStorage.setItem("otr:theme", "dark");
    w = await load("", 390);
    check("old_saved_plans_deleted", window.localStorage.getItem("otr:race:old-2026") === null && window.localStorage.getItem("otr:theme") === "dark");
    window.localStorage.removeItem("otr:theme");
    // U, Dec 9: one race-level "Bib pickup" row (no per-distance rows); out-of-town notes come from the data.
    w = await load("#/race/royal-victoria-marathon-2027", 390);
    const bibDt = all(w, ".k").filter((x) => /bib pickup/i.test(x));
    check("one_bib_pickup_row", bibDt.length === 1 && bibDt[0] === "Bib pickup", bibDt.join("|"));
    check("rvm_out_of_town_note", all(w, ".v .s").includes("Out-of-town runners: race-morning pickup from 6:00 AM") && all(w, ".v").some((x) => /^Fri, Oct 8, 2027/.test(x)), all(w, ".v .s").join("|"));
    w = await load("#/race/38th-annual-tc10k-2027", 390);
    check("tc10k_pickup_from_data", all(w, ".v").includes("Not announced yet (out-of-town runners: Legislative Building front lawn)"), all(w, ".v").join("|"));
    w = await load("#/race/harriers-pioneer-8k-2027", 390, "journey.loadfail.html");
    check("data_load_failure_said_plainly", text(w, "h1") === "We couldn't load the race list." && !/no longer listed/.test(w.document.body.textContent), text(w, "h1"));

    // Weather rows (rows 45-48): Usually from the saved Environment Canada sample, Sunrise worked out on the device.
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    const wsec = w.document.querySelectorAll("details.sec")[1];
    const wrows = Array.from(wsec.querySelectorAll(".row")).map((r) => r.querySelector(".k").textContent + "=" + r.querySelector(".v").textContent);
    check("weather_usually_row", wrows.includes("Usually=6°C · rain on about half of early-January days · light wind"), wrows.join("|"));
    check("weather_sunrise_row", wrows.some((x) => /^Sunrise=9:0[0-5] AM$/.test(x)), wrows.join("|"));
    check("weather_row_order", wrows.map((x) => x.split("=")[0]).join("|") === "Forecast|Usually|Sunrise", wrows.join("|"));
    check("weather_source_note", text(w, ".wnote") === "\"Usually\" is the long-term average for the nearest weather station (Victoria Airport). Data Source: Environment and Climate Change Canada.", text(w, ".wnote"));
    check("weather_preview", all(w, "details.sec .pv")[1] === "Forecast opens Jan 3 · usually 6°C and often wet in early January", all(w, "details.sec .pv")[1]);
    const calls = w.OTR_ECCC_CALLS.map((c) => new URL(c.url));
    check("weather_asks_only_about_the_start_area", calls.length === 2 && calls.every((u) => u.origin === "https://api.weather.gc.ca") && w.OTR_ECCC_CALLS.every((c) => c.opts.credentials === "omit" && c.opts.referrerPolicy === "no-referrer"), JSON.stringify(w.OTR_ECCC_CALLS.map((c) => c.url)));
    check("weather_nothing_stored", Object.keys(window.localStorage).every((k) => k === "otr:theme"));
    w = await load("#/race/harriers-pioneer-8k-2027", 390, undefined, "&eccc=fail");
    const frows = Array.from(w.document.querySelectorAll("details.sec")[1].querySelectorAll(".row")).filter((r) => !r.hidden).map((r) => r.querySelector(".k").textContent);
    check("weather_failure_hides_usually", frows.join("|") === "Forecast|Sunrise" && w.document.querySelector(".wnote").hidden === true && all(w, "details.sec .pv")[1] === "Forecast opens Jan 3", frows.join("|") + " / " + all(w, "details.sec .pv")[1]);
    w = await load("#/race/harriers-pioneer-8k-2027", 390, undefined, "&eccc=slow");
    check("weather_slow_shows_no_loading_text", Array.from(w.document.querySelectorAll("details.sec")[1].querySelectorAll(".row")).filter((r) => !r.hidden).length === 2);
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    check("organizer_is_a_named_link", text(w, "details.sec .row a") === "Vancouver Island Race Series" && w.document.querySelector("details.sec .row a").href === "https://www.islandseries.org/races/", text(w, "details.sec .row a"));
    w = await load("#/race/trio-race-series-up-the-creek-2027", 390);
    check("organizer_without_a_name_shows_the_site", text(w, "details.sec .row a") === "raceroster.com", text(w, "details.sec .row a"));

    // Phone header (row 1): the picker is first, pinned top right, and the header stays one row (52 px).
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    const tp = w.document.querySelector(".tp").getBoundingClientRect(), hdr = w.document.querySelector(".hdr").getBoundingClientRect();
    check("phone_header_one_row", hdr.height === 52 && tp.top === 4 && Math.round(tp.right) === w.document.documentElement.clientWidth - 12 && w.document.querySelector("#app > svg + .tp") !== null, hdr.height + " " + tp.top + " " + tp.right);
    check("phone_has_no_skip_link", w.document.querySelector(".skip") === null);

    // Desktop home (rows 31-42): two columns, carousel card on the right, results in their own card.
    w = await load("", 1280);
    const hl = w.document.querySelector(".home-l").getBoundingClientRect(), hc = w.document.querySelector(".upc-d").getBoundingClientRect();
    check("desktop_home_two_columns", hc.left > hl.right && w.getComputedStyle(w.document.querySelector(".home-grid")).gridTemplateColumns.split(" ").length === 2);
    check("desktop_home_carousel_seven", w.document.querySelectorAll(".dcar li").length === 7 && all(w, ".dcar-n")[0] === "Harriers Pioneer 8K");
    check("desktop_home_h1_style", w.getComputedStyle(w.document.querySelector("h1")).letterSpacing === "-1.8px");
    w.document.body.style.transition = "none";
    w.document.body.setAttribute("data-theme", "light");
    await wait(50);
    check("desktop_background_is_page_bg", w.getComputedStyle(w.document.body).backgroundColor === "rgb(245, 245, 243)", w.getComputedStyle(w.document.body).backgroundColor);
    w.document.querySelector(".ready").click();
    const dIn = w.document.getElementById("race");
    dIn.value = "har";
    dIn.dispatchEvent(new w.Event("input"));
    await wait(50);
    check("desktop_results_card", all(w, ".rcard .sug-n").join("|") === "Harriers Pioneer 8K" && w.document.querySelector(".upc-d").hidden === true && w.document.querySelector(".rcard").hidden === false);
    dIn.value = "zzzz";
    dIn.dispatchEvent(new w.Event("input"));
    await wait(50);
    check("desktop_results_none", all(w, ".rcard .none p").join("|") === "No BC race by that name.|Check the spelling or try a shorter name.");
    w = await load("#/race/harriers-pioneer-8k-2027", 1280);
    check("desktop_race_rows_no_dividers", w.getComputedStyle(w.document.querySelector("details.sec dt.k")).fontSize === "15px" && w.getComputedStyle(w.document.querySelector("dl.kv")).display === "grid");
    check("desktop_has_skip_link_and_header", w.document.querySelector(".skip") !== null && w.document.querySelector("header .tp") !== null);

    // PR4: planner on. Plan button, blurb, divider and the side card's accent border (DRace board) are on the page.
    { const sd = w.document.querySelector(".side");
      check("planner_on_plan_button_card", w.document.querySelector(".side .plan-btn") !== null && w.document.querySelector(".side .blurb") !== null && w.document.querySelector(".side hr") !== null && sd.classList.contains("has-plan") && (() => { const cs = w.getComputedStyle(sd), probe = w.document.createElement("span"); probe.style.color = "var(--accent)"; sd.appendChild(probe); const acc = w.getComputedStyle(probe).color; probe.remove();
        // 1.5px renders as 1px at device pixel ratio 1 (Chrome snaps borders), on the board too; style and colour must match.
        return cs.borderTopStyle === "solid" && parseFloat(cs.borderTopWidth) >= 1 && cs.borderTopColor === acc; })(), w.getComputedStyle(sd).borderTop); }

    // Google path (security-pr4 m7) and print (R90): stubbed Turnstile and trip-time answer, no network.
    {
      const g = await load("#/plan/harriers-pioneer-8k-2027", 390);
      const seen = [];
      const removed = [];
      g.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "w1"; }, remove: (id) => removed.push(id) };
      g.fetch = async (url, opts) => { seen.push({ url, opts }); return { status: 200, json: async () => ({ status: "ok", minutes: 34, km: 21, attribution: "Google Maps" }) }; };
      const sv = g.document.getElementById("s"); sv.value = "Zzyzx Google Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
      g.document.querySelector("form button[type=submit]").click(); await wait(300);
      check("plan_google_credit", /Trip times from Google Maps\./.test(g.document.body.textContent), text(g, "h1"));
      check("plan_google_one_post", seen.length === 1 && seen[0].url === "/api/trip-time" && seen[0].opts.method === "POST" && seen[0].opts.credentials === "omit", JSON.stringify(seen.map((x) => x.url)));
      check("plan_google_address_not_on_page", !g.document.body.textContent.includes("Zzyzx") && !g.location.href.includes("Zzyzx") && !g.document.title.includes("Zzyzx"));
      check("turnstile_widget_removed_after_token", removed.length === 1 && removed[0] === "w1", JSON.stringify(removed));
      check("plan_google_nothing_saved", Object.keys(g.localStorage).every((k) => k === "otr:theme") && g.sessionStorage.length === 0);
      // Print: every element showing the Google trip time, and every link carrying the address, is hidden by @media print.
      const hidden = [];
      for (const sh of g.document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; }
        for (const r of rules) if (r.media && /print/.test(r.media.mediaText)) for (const ir of r.cssRules) if (ir.style && ir.style.display === "none") hidden.push(ir.selectorText); }
      const isHidden = (el) => hidden.some((sel) => el.closest(sel));
      const dur = [...g.document.querySelectorAll(".plan *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /\b34 min\b/.test(n.textContent)));
      const addrLinks = [...g.document.querySelectorAll("a[href]")].filter((a) => /[?&](origin|saddr)=/.test(a.getAttribute("href")));
      check("print_hides_google_trip_time", dur.length > 0 && dur.every(isHidden), dur.filter((e) => !isHidden(e)).map((e) => e.textContent).join(" | "));
      check("print_hides_address_links", addrLinks.length > 0 && addrLinks.every(isHidden), addrLinks.length + " links");
      check("print_keeps_leave_time", !isHidden(g.document.querySelector(".snap .big")), text(g, ".snap .big"));
    }

    // security-pr4 m4: a human check that never answers gives up (timeout shortened for the test) and the widget is removed.
    {
      const g = await load("#/plan/harriers-pioneer-8k-2027", 390);
      const removed = [];
      g.OTR_TEST_TURNSTILE_MS = 50;
      g.turnstile = { render: () => "w2", remove: (id) => removed.push(id) };
      g.fetch = async () => { throw new Error("must not be called"); };
      const sv = g.document.getElementById("s"); sv.value = "Zzyzx Timeout Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
      g.document.querySelector("form button[type=submit]").click(); await wait(400);
      check("turnstile_timeout_says_plainly", text(g, ".err") === "We couldn't check that you're human. Reload the page and try again.", text(g, ".err"));
      check("turnstile_timeout_removes_widget", removed.length === 1 && removed[0] === "w2", JSON.stringify(removed));
    }

    // PR4 held items: cafés (Overpass), race-day forecast (Environment Canada), transit rows (Google). Outside services are
    // stubbed (journey.weather.stub.js); what would leave the device is recorded and checked.
    {
      const HARR = "#/plan/harriers-pioneer-8k-2027", WIN = "#/plan/fixture-window-run-2026";
      const opts = (g) => all(g, ".opts .opt");
      const shown = (g, start) => { const p = Array.from(g.document.querySelectorAll("p.hint")).find((x) => !x.hidden && x.textContent.indexOf(start) === 0); return p ? p.textContent : null; };
      const noCredit = (g) => Array.from(g.document.querySelectorAll("p.hint")).every((p) => p.hidden || !/OpenStreetMap/.test(p.textContent));
      const trip34 = { status: "ok", minutes: 35, km: 21, attribution: "Google Maps" };
      const TRANSIT = { status: "ok", minutes: 40, km: 15, walkToStop: 6, busMinutes: 25, walkToStart: 2, line: "95", fromStop: "Example Exchange Bay 3",
        toStop: "Example Park Stop", departAt: "2027-01-10T18:05:00.000Z", arriveAt: "2027-01-10T18:30:00.000Z", attribution: "Google Maps" };
      // Types the address, stubs the human check and the trip answer, taps Finalize; returns the recorded trip-time posts.
      async function finalizeWith(g, answer, mode) {
        const seen = [];
        g.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "wx"; }, remove: () => {} };
        g.fetch = async (url, o) => { seen.push({ url, opts: o }); return { status: 200, json: async () => answer }; };
        const sv = g.document.getElementById("s"); sv.value = "Zzyzx Cafe Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
        if (mode) { g.document.querySelector('input[name=m][value=' + mode + ']').click(); await wait(60); }
        g.document.querySelector("form button[type=submit]").click(); await wait(300);
        return seen;
      }

      // Cafés listed: sorted by opening time then distance, known hours first, closed-all-day left out; credit as on the board.
      let g = await load(HARR, 390);
      check("cafes_list_shown_and_sorted", opts(g).join("|") === "No stop|Sample Drive-Thru CoffeeSample Cross Road, Saanichton · Sun 5:00 AM–" + "11:00 PM|Sample Bean CafeSample Shore Drive, Saanichton · Sun 8:00 AM–4:00 PM|Sample Village CafeBrentwood Bay · Sun 9:00 AM–4:00 PM|Sample Late OpenerSample Island Road, Saanichton · Sun 10:00 AM–5:00 PM|Sample Odd Hours CafeSaanichton|Sample No Hours CafeSaanichton", opts(g).join("|"));
      check("cafes_hint_lines", /^A stop adds 30 minutes since cafés near start get busy on race days\.Hours for Sunday, January 10, 2027\.Places listed by opening hours, then distance\.$/.test(shown(g, "A stop adds")), shown(g, "A stop adds"));
      const credit = Array.from(g.document.querySelectorAll("p.hint")).find((p) => /Places and hours from/.test(p.textContent));
      check("cafes_credit_exact_and_linked", credit && credit.textContent === "Places and hours from © OpenStreetMap contributors. They may be out of date." && credit.querySelector("a").href === "https://www.openstreetmap.org/copyright" && credit.querySelector("a").rel === "noopener noreferrer" && credit.querySelector("a").textContent === "© OpenStreetMap contributors", credit && credit.outerHTML);
      const opCalls = g.OTR_ALL_CALLS.filter((c) => c.url.startsWith("https://overpass-api.de/"));
      check("cafes_one_request_start_area_only", opCalls.length === 1 && opCalls[0].opts.method === "POST" && opCalls[0].opts.credentials === "omit" && opCalls[0].opts.referrerPolicy === "no-referrer"
        && /around:1000,48\.58\d?,-123\.4\d*\)/.test(decodeURIComponent(opCalls[0].body)) && opCalls[0].url === "https://overpass-api.de/api/interpreter", JSON.stringify(opCalls.map((c) => c.body)));
      check("cafes_own_stop_field_present", !!g.document.getElementById("cs"));

      // Picked café still closed at the stop time: the board's sentence, back to the form (drive 35 min, stop about 9:33 AM).
      g.document.querySelectorAll(".opts input")[4].click();
      let seen = await finalizeWith(g, trip34);
      check("cafe_closed_at_stop_time", text(g, "p[role=alert].plain") === "Sample Late Opener opens at 10:00 AM, 27 min after you'd stop. Pick another stop and click Finalize my plan again.", text(g, "p[role=alert].plain") + " / " + text(g, "h1"));
      check("cafe_closed_stays_on_form", text(g, "h1") === "Let's plan your race" && g.document.getElementById("s").value === "Zzyzx Cafe Origin");
      // Pick one that is open, finalize again: the plan shows it with its hours and the OpenStreetMap credit.
      g.document.querySelectorAll(".opts input")[2].click();
      seen = await finalizeWith(g, trip34);
      check("cafe_open_plan_row", all(g, ".trow .tb strong").indexOf("Sample Bean Cafe") >= 0 && /Open Sundays 8:00 AM–4:00 PM\./.test(text(g, ".tl")), all(g, ".trow .tb strong").join("|"));
      const cr = Array.from(g.document.querySelectorAll("p.hint")).find((p) => /^Trip times from Google Maps\./.test(p.textContent));
      check("cafe_plan_credit_linked", cr && cr.textContent === "Trip times from Google Maps. Café hours from © OpenStreetMap contributors." && cr.querySelector("a").href === "https://www.openstreetmap.org/copyright", cr && cr.textContent);
      const body = JSON.parse(seen[0].opts.body);
      check("trip_request_sends_cafe_coordinates_only", seen.length === 1 && body.stop && body.stop.lat === 48.58 && body.stop.lng === -123.43 && !/Sample/.test(seen[0].opts.body), seen[0] && seen[0].opts.body);
      // Nothing but the trip-time request carries the address.
      const leaks = g.OTR_ALL_CALLS.filter((c) => /Zzyzx/.test(c.url + c.body));
      check("only_trip_time_carries_address", leaks.length === 0 && seen.every((x) => x.url === "/api/trip-time") && /Zzyzx/.test(seen[0].opts.body) && g.OTR_ALL_CALLS.every((c) => /^https:\/\/(overpass-api\.de|api\.weather\.gc\.ca)\//.test(c.url)), JSON.stringify(leaks));
      // Forecast not open yet (Harriers is Jan 10, today Dec 9): the board's line, with the long-term average.
      check("forecast_not_open_board_text", text(g, "#wx") === "Race-day weather" && /Forecast opens Jan 3\. Usually 6°C and often wet in early January\./.test(text(g, "section[aria-labelledby=wx]")), text(g, "section[aria-labelledby=wx]"));

      // No cafés: the board's line; own stop still works.
      g = await load(HARR, 390, "journey.app.html", "&overpass=empty");
      check("cafes_none_board_text", text(g, "p[role=status]") === "Please enter your own stop in the custom text box or skip stops to build your plan." && opts(g).length === 0 && noCredit(g), text(g, "p[role=status]"));
      g.document.getElementById("cs").value = "My Own Cafe"; g.document.getElementById("cs").dispatchEvent(new g.Event("input", { bubbles: true }));
      seen = await finalizeWith(g, trip34);
      check("cafes_none_own_stop_plans", all(g, ".trow .tb strong").indexOf("My Own Cafe") >= 0 && noCredit(g) && !JSON.parse(seen[0].opts.body).stop, all(g, ".trow .tb strong").join("|"));

      // Overpass failure (one retry, then give up): no list, no credit, own stop works.
      g = await load(HARR, 390, "journey.app.html", "&overpass=fail");
      await wait(2200);
      const failCalls = g.OTR_ALL_CALLS.filter((c) => c.url.startsWith("https://overpass-api.de/")).length;
      check("cafes_failure_one_retry_no_list", failCalls === 2 && opts(g).length === 0 && !!g.document.getElementById("cs") && noCredit(g) && g.document.querySelector("p[role=status]").hidden, failCalls + " calls");

      // Forecast inside the window (Dec 13, saved real city forecast), tips from the numbers.
      g = await load(WIN, 390, "journey.plan.html");
      seen = await finalizeWith(g, trip34);
      const wx = text(g, "section[aria-labelledby=wx]") || "";
      check("forecast_in_window_shown", /At the 11:30 AM start/.test(wx) && /8°C · Chance of showers/.test(wx) && /60% chance of rain/.test(wx) && !/wind/.test(wx.replace(/Wind and rain feel colder/, "")), wx);
      check("forecast_tips_and_source", all(g, "section[aria-labelledby=wx] li").join("|") === "Rainy start. Wear a light rain jacket or a garbage bag until the start, and bring a dry layer for after.|Cool and wet. Wind and rain feel colder than 8°C. Stay covered until the start." && /Forecast updated Wed, Dec 9, 11:00 AM\. Tips are general suggestions, not medical advice\. Data Source: Environment and Climate Change Canada\./.test(wx), all(g, "section[aria-labelledby=wx] li").join("|"));
      const cityCalls = g.OTR_ALL_CALLS.filter((c) => c.url.indexOf("citypageweather-realtime") > 0);
      check("forecast_asks_only_the_start_area", cityCalls.length >= 1 && cityCalls.every((c) => c.opts.credentials === "omit" && c.opts.referrerPolicy === "no-referrer" && !/Zzyzx/.test(c.url) && /bbox=-123\.\d\d,48\.\d\d,-123\.\d\d,48\.\d\d/.test(c.url)), cityCalls.map((c) => c.url).join(" "));
      // Forecast service down: the board's "unavailable" line.
      g = await load(WIN, 390, "journey.plan.html", "&cp=fail");
      await finalizeWith(g, trip34);
      check("forecast_unavailable_board_text", /The forecast isn't available right now\. Try again later\./.test(text(g, "section[aria-labelledby=wx]")) && !!g.document.querySelector("section[aria-labelledby=wx] .err svg"), text(g, "section[aria-labelledby=wx]"));
      // One day past the forecast's window although the week-before date has come: says when it opens.
      g = await load("#/plan/fixture-edge-run-2026", 390, "journey.plan.html");
      await finalizeWith(g, trip34);
      check("forecast_outside_window_says_when", /^Race-day weather\s*Forecast opens Dec 10\./.test(text(g, "section[aria-labelledby=wx]")), text(g, "section[aria-labelledby=wx]"));

      // Transit from Google: bus rows, credit, request without a stop, print hides Google text.
      g = await load(HARR, 390);
      g.document.querySelectorAll(".opts input")[2].click(); // a café picked first: switching to transit drops it
      seen = await finalizeWith(g, TRANSIT, "transit");
      const sent = JSON.parse(seen[0].opts.body);
      check("transit_request_has_no_stop", seen.length === 1 && sent.mode === "transit" && !("stop" in sent), seen[0] && seen[0].opts.body);
      check("transit_rows_from_google", all(g, ".trow .tt").slice(0, 5).join(",") === "9:57 AM,10:03 AM,10:13 AM,10:38 AM,10:40 AM" && all(g, ".trow .tb strong").slice(0, 5).join("|") === "Leave|At your stop|Bus 95 leaves Example Exchange Bay 3|Get off near Example Park Stop|At the start area", all(g, ".trow .tt").join(",") + " / " + all(g, ".trow .tb strong").join("|"));
      check("transit_summary_and_credit", /6 min walk, 10 min spare at your stop, 25 min bus, 2 min walk\. No stop \(not offered with transit\)\./.test(text(g, ".snap")) && /Trip and transit times from Google Maps\./.test(g.document.body.textContent), text(g, ".snap"));
      const hiddenSel = [];
      for (const sh of g.document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) if (r.media && /print/.test(r.media.mediaText)) for (const ir of r.cssRules) if (ir.style && ir.style.display === "none") hiddenSel.push(ir.selectorText); }
      const gone = (el) => hiddenSel.some((sel) => el.closest(sel));
      const gtext = [...g.document.querySelectorAll(".plan *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /Example Exchange Bay 3|Example Park Stop|\b25 min bus|\b2 min walk/.test(n.textContent)));
      check("print_hides_transit_google_text", gtext.length >= 3 && gtext.every(gone), gtext.filter((e) => !gone(e)).map((e) => e.textContent).join(" | "));
      check("transit_times_pacific_not_utc", !/18:05|18:30|T18/.test(g.document.body.textContent));
      // Bad transit answer: treated as unavailable (the manual choice), never half-shown.
      g = await load(HARR, 390);
      await finalizeWith(g, Object.assign({}, TRANSIT, { line: "<b>95</b>" }), "transit");
      check("transit_bad_answer_is_handoff", /We couldn't get trip times just now/.test(text(g, ".err")) && text(g, "#trip-h") === "How long is the trip?", text(g, ".err"));
      // Race more than 100 days away: the board's line, nothing sent.
      g = await load("#/plan/fixture-far-run-2027", 390, "journey.plan.html");
      seen = await finalizeWith(g, TRANSIT, "transit");
      check("transit_far_board_text", text(g, ".trip, .pform section p.plain") === "Transit times open on Jan 8, 2027. Pick Drive, Bike or Walk for now, or come back then." && seen.length === 0, text(g, ".pform section p.plain") + " / " + seen.length);
    }

    // Border widths of 1.5px (trip box, snapshot card, maps buttons) are drawn as 1px at 1x by Chrome; the 1.5px value is asserted in
    // tests/test_plan_styles.py. Plan page styling: computed styles against the Plan, PlanResult, PlanTransit and DPlan boards (U, Dec 9: style it exactly to
    // the boards). Phone 390 and desktop 1280, light and dark. Colours are the board tokens as the browser reports them.
    {
      const WIN = "#/plan/fixture-window-run-2026", PG = "journey.plan.html";
      const ACC = "rgb(185, 62, 11)", ACC_D = "rgb(255, 154, 102)", LINE = "rgb(236, 236, 238)", LINE_D = "rgb(34, 44, 64)", CARD = "rgba(255, 255, 255, 0.72)", CARD_D = "rgba(20, 28, 46, 0.74)";
      const trip35 = { status: "ok", minutes: 35, km: 21, attribution: "Google Maps" };
      // Compares computed values: want = { prop: expected }; returns "" when all match, else the mismatches.
      const css = (g, sel, want) => {
        const el = g.document.querySelector(sel);
        if (!el) return sel + " not found";
        const cs = g.getComputedStyle(el), bad = [];
        for (const k of Object.keys(want)) if (cs[k] !== want[k]) bad.push(sel + " " + k + "=" + cs[k] + " want " + want[k]);
        return bad.join("; ");
      };
      const styled = (name, g, sel, want) => { const bad = css(g, sel, want); check(name, bad === "", bad); };
      const toResult = async (g, withStop) => {
        g.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "ws"; }, remove: () => {} };
        g.fetch = async () => ({ status: 200, json: async () => trip35 });
        const sv = g.document.getElementById("s"); sv.value = "Zzyzx Style Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
        if (withStop) g.document.querySelectorAll(".opts input")[2].click();
        g.document.querySelector("form button[type=submit]").click(); await wait(500);
      };
      const darkOn = async (g) => { g.document.querySelector('.tp input[value="dark"]').click(); await wait(450); };
      const lightOn = async (g) => { g.document.querySelector('.tp input[value="light"]').click(); await wait(450); };

      // ---- phone 390, light: the form (board Plan) ----
      let g = await load(WIN, 390, PG);
      await lightOn(g);
      styled("plan_css_title_phone", g, ".plan .title h1", { fontSize: "34px", lineHeight: "38px", letterSpacing: "-0.4px" });
      styled("plan_css_sub_phone", g, ".plan .title .sub", { fontSize: "17px", lineHeight: "25px", color: "rgb(95, 95, 102)" });
      styled("plan_css_fieldset_card_phone", g, ".pform fieldset", { borderRadius: "18px", paddingTop: "20px", paddingLeft: "20px", backgroundColor: CARD, rowGap: "12px", display: "flex" });
      styled("plan_css_legend_phone", g, ".pform legend", { fontSize: "17px", fontWeight: "600", marginBottom: "12px" });
      styled("plan_css_address_field_phone", g, "#s", { height: "52px", borderRadius: "14px", borderTopWidth: "1px", borderTopColor: "rgb(95, 95, 102)", paddingLeft: "10px", fontSize: "16px" });
      styled("plan_css_distance_select_phone", g, "#d", { height: "52px", borderRadius: "14px", paddingLeft: "14px", fontSize: "17px" });
      styled("plan_css_mode_group_phone", g, ".segs", { backgroundColor: LINE, borderRadius: "12px", paddingTop: "4px", columnGap: "4px" });
      styled("plan_css_mode_selected_phone", g, ".seg.on", { fontWeight: "700", borderRadius: "10px", minHeight: "44px", backgroundColor: CARD, boxShadow: ACC + " 0px 0px 0px 2px inset" });
      styled("plan_css_mode_unselected_phone", g, ".seg:not(.on)", { fontWeight: "400", fontSize: "15px" });
      const optBox = g.document.querySelector(".opts .opt");
      styled("plan_css_cafe_option_phone", g, ".opts .opt", { minHeight: "56px", borderTopWidth: "1px", borderTopColor: LINE, columnGap: "12px", fontSize: "17px", paddingTop: "6px" });
      check("plan_css_cafe_radio_22_phone", !!optBox && (() => { const r = optBox.querySelector("input").getBoundingClientRect(); return Math.round(r.width) === 22 && Math.round(r.height) === 22; })(), "radio size");
      styled("plan_css_cafe_detail_phone", g, ".opts .opt .oc .hint", { fontSize: "15px", lineHeight: "21px", color: "rgb(95, 95, 102)" });
      styled("plan_css_own_stop_label_phone", g, "label[for=cs]", { fontSize: "15px", fontWeight: "600", marginTop: "6px" });
      styled("plan_css_trip_box_phone", g, ".trip", { borderTopWidth: "1px", borderTopColor: ACC, borderRadius: "18px", paddingTop: "20px", rowGap: "10px", backgroundColor: CARD });
      styled("plan_css_trip_heading_phone", g, ".trip h2", { fontSize: "13px", fontWeight: "700", letterSpacing: "0.6px", textTransform: "uppercase", color: ACC });
      styled("plan_css_trip_lead_phone", g, ".trip .t1", { fontSize: "22px", lineHeight: "28px", fontWeight: "800", letterSpacing: "-0.3px" });
      styled("plan_css_trip_note_phone", g, ".trip .t3", { fontSize: "15px", lineHeight: "20px", fontStyle: "italic", color: "rgb(95, 95, 102)" });
      styled("plan_css_finalize_phone", g, "form button[type=submit]", { minHeight: "56px", borderRadius: "28px", backgroundColor: ACC, color: "rgb(255, 255, 255)", fontSize: "17px", fontWeight: "600", display: "flex" });
      // error line (States board): icon + 15/22 error colour
      g.document.querySelector("form button[type=submit]").click(); await wait(120);
      styled("plan_css_error_line_phone", g, "p.err", { fontSize: "15px", lineHeight: "22px", color: "rgb(163, 38, 11)", display: "flex", columnGap: "8px" });
      { const r = g.document.querySelector("p.err svg").getBoundingClientRect(); check("plan_css_error_icon_20_phone", Math.round(r.width) === 20 && Math.round(r.height) === 20, r.width + "x" + r.height); }
      check("plan_css_no_side_scroll_phone", noSideScroll(g), g.document.documentElement.scrollWidth + " > " + g.innerWidth);

      // ---- phone 390, light: the paused trip box and the maps buttons (board Plan, paused) ----
      g = await load(WIN, 390, PG);
      await lightOn(g);
      g.turnstile = { render: (b, o) => { setTimeout(() => o.callback("t"), 0); return "wp"; }, remove: () => {} };
      g.fetch = async () => ({ status: 200, json: async () => ({ status: "handoff", reason: "paused" }) });
      { const sv = g.document.getElementById("s"); sv.value = "Zzyzx Style Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true })); }
      g.document.querySelector("form button[type=submit]").click(); await wait(400);
      styled("plan_css_paused_warm_box_phone", g, ".warnbox", { backgroundColor: "rgb(255, 241, 232)", color: "rgb(122, 42, 8)", borderRadius: "12px", paddingTop: "12px", paddingLeft: "14px", fontSize: "15px", lineHeight: "22px" });
      styled("plan_css_maps_buttons_phone", g, ".maps .btn", { minHeight: "48px", borderRadius: "14px", borderTopWidth: "1px", borderTopColor: ACC, fontSize: "15px", fontWeight: "600" });
      styled("plan_css_chip_phone", g, ".chip", { minHeight: "44px", borderRadius: "22px", borderTopWidth: "1px", borderTopColor: "rgb(95, 95, 102)", paddingLeft: "16px", fontSize: "15px", backgroundColor: CARD });
      g.document.querySelectorAll("input[name=tt]")[1].click(); await wait(80);
      styled("plan_css_chip_selected_phone", g, ".chip:has(input:checked)", { borderTopWidth: "2px", borderTopColor: ACC, fontWeight: "700" });
      check("plan_css_chip_selected_tick_phone", g.getComputedStyle(g.document.querySelector(".chip:has(input:checked)"), "::before").content === '"✓ "', g.getComputedStyle(g.document.querySelector(".chip:has(input:checked)"), "::before").content);
      g.document.querySelectorAll("input[name=tt]")[4].click(); await wait(80);
      styled("plan_css_other_minutes_phone", g, "#om", { width: "140px", height: "52px", borderRadius: "14px", fontSize: "17px" });

      // ---- phone 390, light: the plan page (boards PlanResult, PlanTransit) ----
      g = await load(WIN, 390, PG);
      await lightOn(g);
      await toResult(g, true);
      styled("plan_css_result_eyebrow_phone", g, ".title.res .eyebrow", { fontSize: "15px", fontWeight: "600", color: ACC, letterSpacing: "normal" });
      styled("plan_css_result_sub_phone", g, ".title.res .sub", { fontSize: "17px", lineHeight: "25px", color: "rgb(26, 26, 28)" });
      styled("plan_css_snapshot_card_phone", g, ".snap", { backgroundColor: LINE, borderRadius: "16px", paddingTop: "18px", paddingLeft: "18px", marginLeft: "20px", rowGap: "6px", display: "flex" });
      styled("plan_css_snapshot_heading_phone", g, ".snap h2", { fontSize: "15px", lineHeight: "20px", fontWeight: "700", color: ACC });
      styled("plan_css_snapshot_leave_phone", g, ".snap .big", { fontSize: "34px", lineHeight: "38px", fontWeight: "800", letterSpacing: "-0.6px" });
      styled("plan_css_snapshot_arrive_phone", g, ".snap .plain", { fontSize: "17px", lineHeight: "24px", fontWeight: "600" });
      styled("plan_css_snapshot_summary_phone", g, ".snap .brk", { fontSize: "15px", lineHeight: "22px", color: "rgb(26, 26, 28)" });
      styled("plan_css_snapshot_link_phone", g, ".snap .tll", { fontSize: "15px", fontWeight: "600", minHeight: "44px", display: "flex" });
      styled("plan_css_timeline_heading_phone", g, "#tlh", { fontSize: "19px" });
      styled("plan_css_timeline_card_phone", g, ".tl", { backgroundColor: CARD, borderRadius: "18px", paddingTop: "8px", paddingLeft: "20px", paddingBottom: "12px", listStyleType: "none" });
      styled("plan_css_timeline_row_phone", g, ".trow:nth-child(2)", { display: "flex", columnGap: "16px", paddingTop: "14px", borderTopWidth: "1px", borderTopColor: LINE });
      styled("plan_css_timeline_first_row_phone", g, ".trow:first-child", { borderTopWidth: "0px" });
      styled("plan_css_timeline_time_phone", g, ".trow .tt", { fontSize: "17px", fontWeight: "700", flexBasis: "84px", fontVariantNumeric: "tabular-nums" });
      styled("plan_css_timeline_body_phone", g, ".trow .tb", { display: "flex", flexDirection: "column", rowGap: "2px", fontSize: "17px", lineHeight: "24px" });
      styled("plan_css_timeline_title_plain_phone", g, ".trow .tb strong", { fontWeight: "400" });
      styled("plan_css_timeline_sub_phone", g, ".trow .tb .hint", { fontSize: "15px", lineHeight: "22px", color: "rgb(95, 95, 102)" });
      styled("plan_css_timeline_warn_phone", g, ".trow .tb .hint.w", { color: "rgb(143, 47, 7)", fontSize: "15px" });
      styled("plan_css_race_starts_row_phone", g, ".trow.go .tt", { color: ACC });
      styled("plan_css_race_starts_title_phone", g, ".trow.go .tb strong", { fontWeight: "700" });
      styled("plan_css_timeline_notes_phone", g, ".tln .hint", { fontSize: "15px", lineHeight: "20px", fontStyle: "italic", color: "rgb(95, 95, 102)" });
      check("plan_css_direction_link_in_text_phone", !!g.document.querySelector(".trow .tb .hint > a"), "link not inside the text line");
      styled("plan_css_weather_card_phone", g, "section[aria-labelledby=wx]", { backgroundColor: CARD, borderRadius: "18px", paddingTop: "16px", paddingLeft: "18px", rowGap: "10px", display: "flex" });
      styled("plan_css_weather_heading_row_phone", g, ".wxh", { display: "flex", justifyContent: "space-between", alignItems: "baseline", columnGap: "12px" });
      styled("plan_css_weather_heading_phone", g, "#wx", { fontSize: "19px" });
      styled("plan_css_weather_main_row_phone", g, ".wxm", { display: "flex", columnGap: "16px", alignItems: "center" });
      styled("plan_css_weather_headline_phone", g, ".wxt .big", { fontSize: "24px", fontWeight: "800" });
      { const v = g.document.querySelector(".wxm svg"), r = v ? v.getBoundingClientRect() : { width: 0, height: 0 }; check("plan_css_weather_rain_icon_phone", !!v && Math.round(r.width) === 40 && Math.round(r.height) === 40 && v.querySelectorAll(".drop").length === 3 && !!v.querySelector(".cloud"), r.width + "x" + r.height + " " + (v ? v.outerHTML.slice(0, 80) : "no svg")); }
      styled("plan_css_weather_drop_animation_phone", g, ".wxm .drop", { animationName: "fall", animationDuration: "1.2s", animationIterationCount: "infinite", animationTimingFunction: "linear" });
      styled("plan_css_weather_cloud_animation_phone", g, ".wxm .cloud", { animationName: "cdrift", animationDuration: "4s" });
      styled("plan_css_weather_tip_phone", g, ".tips li", { backgroundColor: LINE, borderRadius: "12px", paddingTop: "10px", paddingLeft: "12px", fontSize: "15px", lineHeight: "22px" });
      styled("plan_css_weather_source_phone", g, ".wxb > .hint", { fontSize: "15px", lineHeight: "20px", color: "rgb(95, 95, 102)" });
      styled("plan_css_pbody_phone", g, ".pbody", { paddingTop: "20px", paddingLeft: "20px", paddingBottom: "40px", rowGap: "16px" });
      check("plan_css_result_no_side_scroll_phone", noSideScroll(g), g.document.documentElement.scrollWidth + " > " + g.innerWidth);
      // dark, same page
      await darkOn(g);
      styled("plan_css_dark_snapshot_phone", g, ".snap", { backgroundColor: LINE_D });
      styled("plan_css_dark_snapshot_heading_phone", g, ".snap h2", { color: ACC_D });
      styled("plan_css_dark_timeline_card_phone", g, ".tl", { backgroundColor: CARD_D });
      styled("plan_css_dark_timeline_row_phone", g, ".trow:nth-child(2)", { borderTopColor: LINE_D });
      styled("plan_css_dark_timeline_warn_phone", g, ".trow .tb .hint.w", { color: "rgb(255, 179, 138)" });
      styled("plan_css_dark_tip_phone", g, ".tips li", { backgroundColor: LINE_D });
      styled("plan_css_dark_weather_card_phone", g, "section[aria-labelledby=wx]", { backgroundColor: CARD_D });
      styled("plan_css_dark_sub_muted_phone", g, ".trow .tb .hint", { color: "rgb(169, 177, 194)" });

      // dark form (board Plan, dark)
      g = await load(WIN, 390, PG);
      await darkOn(g);
      styled("plan_css_dark_fieldset_phone", g, ".pform fieldset", { backgroundColor: CARD_D });
      styled("plan_css_dark_trip_box_phone", g, ".trip", { borderTopColor: ACC_D, backgroundColor: CARD_D });
      styled("plan_css_dark_finalize_phone", g, "form button[type=submit]", { backgroundColor: ACC_D, color: "rgb(20, 17, 15)" });
      styled("plan_css_dark_mode_group_phone", g, ".segs", { backgroundColor: LINE_D });
      styled("plan_css_dark_field_border_phone", g, "#s", { borderTopColor: "rgb(169, 177, 194)" });
      g.document.querySelector("form button[type=submit]").click(); await wait(120);
      styled("plan_css_dark_error_line_phone", g, "p.err", { color: "rgb(255, 138, 122)" });
      g = await load(WIN, 390, PG);
      g.turnstile = { render: (b, o) => { setTimeout(() => o.callback("t"), 0); return "wd"; }, remove: () => {} };
      g.fetch = async () => ({ status: 200, json: async () => ({ status: "handoff", reason: "paused" }) });
      await darkOn(g);
      { const sv = g.document.getElementById("s"); sv.value = "Zzyzx Style Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true })); }
      g.document.querySelector("form button[type=submit]").click(); await wait(400);
      styled("plan_css_dark_warm_box_phone", g, ".warnbox", { backgroundColor: "rgb(42, 26, 18)", color: "rgb(255, 211, 186)" });

      // ---- desktop 1280, light: the form (board DPlan) ----
      g = await load(WIN, 1280, PG);
      await lightOn(g);
      styled("plan_css_title_desktop", g, ".plan .title h1", { fontSize: "44px", lineHeight: "48px", letterSpacing: "-1px", marginTop: "8px", marginBottom: "6px" });
      styled("plan_css_sub_desktop", g, ".plan .title .sub", { fontSize: "19px", lineHeight: "28px", maxWidth: "720px", marginBottom: "28px" });
      styled("plan_css_form_card_desktop", g, ".pform", { backgroundColor: CARD, borderRadius: "20px", paddingTop: "24px", paddingLeft: "24px", rowGap: "28px", display: "flex" });
      styled("plan_css_fieldset_plain_desktop", g, ".pform fieldset", { paddingTop: "0px", paddingLeft: "0px", rowGap: "10px", backgroundColor: "rgba(0, 0, 0, 0)" });
      styled("plan_css_legend_desktop", g, ".pform legend", { marginBottom: "10px", fontSize: "17px", fontWeight: "600" });
      styled("plan_css_address_field_desktop", g, "#s", { height: "52px", borderRadius: "14px", paddingLeft: "14px", fontSize: "17px" });
      styled("plan_css_mode_group_desktop", g, ".segs", { boxShadow: "rgb(210, 210, 215) 0px 0px 0px 1px inset", paddingTop: "4px" });
      styled("plan_css_trip_box_desktop", g, ".trip", { borderTopWidth: "1px", borderTopColor: ACC, borderRadius: "18px", backgroundColor: "rgba(0, 0, 0, 0)" });
      styled("plan_css_finalize_desktop", g, "form button[type=submit]", { minHeight: "52px", borderRadius: "26px", fontSize: "17px", fontWeight: "600", backgroundColor: ACC });
      check("plan_css_grid_two_columns_desktop", g.getComputedStyle(g.document.querySelector(".pgrid")).gridTemplateColumns.split(" ").length === 2 && g.getComputedStyle(g.document.querySelector(".pgrid")).columnGap === "40px", g.getComputedStyle(g.document.querySelector(".pgrid")).gridTemplateColumns);
      check("plan_css_no_side_scroll_form_desktop", noSideScroll(g), g.document.documentElement.scrollWidth + " > " + g.innerWidth);
      g.document.getElementById("s").value = ""; g.document.querySelector("form button[type=submit]").click(); await wait(120);
      styled("plan_css_error_line_desktop", g, "p.err", { fontSize: "15px", lineHeight: "22px", fontWeight: "600", color: "rgb(163, 38, 11)" });
      // desktop dark form
      await darkOn(g);
      styled("plan_css_dark_form_card_desktop", g, ".pform", { backgroundColor: CARD_D });
      styled("plan_css_dark_segs_ring_desktop", g, ".segs", { boxShadow: "rgb(58, 70, 96) 0px 0px 0px 1px inset" });

      // ---- desktop 1280: the plan page (board DPlan right-hand column) ----
      g = await load(WIN, 1280, PG);
      await lightOn(g);
      await toResult(g, true);
      styled("plan_css_snapshot_card_desktop", g, ".snap", { backgroundColor: CARD, borderRadius: "20px", paddingTop: "24px", paddingLeft: "24px", borderTopWidth: "1px", borderTopColor: ACC, rowGap: "6px" });
      styled("plan_css_snapshot_leave_desktop", g, ".snap .big", { fontSize: "36px", lineHeight: "40px", fontWeight: "800", letterSpacing: "-0.6px" });
      styled("plan_css_snapshot_arrive_desktop", g, ".snap .plain", { fontSize: "17px", fontWeight: "600" });
      check("plan_css_column_width_desktop", (() => { const w = g.document.querySelector(".pcol").getBoundingClientRect().width; return w >= 360 && w <= 460; })(), String(g.document.querySelector(".pcol").getBoundingClientRect().width));
      styled("plan_css_timeline_card_desktop", g, "#tl", { backgroundColor: CARD, borderRadius: "20px", paddingTop: "24px", paddingLeft: "24px" });
      styled("plan_css_timeline_heading_desktop", g, "#tlh", { fontSize: "19px", marginBottom: "4px" });
      styled("plan_css_timeline_list_plain_desktop", g, ".tl", { paddingTop: "0px", paddingLeft: "0px", backgroundColor: "rgba(0, 0, 0, 0)" });
      styled("plan_css_timeline_row_desktop", g, ".trow:nth-child(2)", { paddingTop: "12px", columnGap: "16px", borderTopWidth: "1px", borderTopColor: LINE });
      styled("plan_css_direction_link_desktop", g, ".trow .tb a", { fontSize: "15px", minHeight: "44px", display: "flex" });
      styled("plan_css_weather_card_desktop", g, "section[aria-labelledby=wx]", { backgroundColor: CARD, borderRadius: "20px", paddingTop: "24px", rowGap: "8px" });
      styled("plan_css_weather_headline_desktop", g, ".wxt .big", { fontSize: "22px", fontWeight: "800" });
      styled("plan_css_weather_no_icon_desktop", g, ".wxm svg", { display: "none" });
      styled("plan_css_weather_tips_bullets_desktop", g, ".tips", { listStyleType: "disc", paddingLeft: "18px", rowGap: "6px", marginTop: "4px" });
      styled("plan_css_weather_tip_plain_desktop", g, ".tips li", { backgroundColor: "rgba(0, 0, 0, 0)", paddingLeft: "0px", fontSize: "15px", lineHeight: "22px" });
      check("plan_css_result_no_side_scroll_desktop", noSideScroll(g), g.document.documentElement.scrollWidth + " > " + g.innerWidth);
      await darkOn(g);
      styled("plan_css_dark_snapshot_desktop", g, ".snap", { backgroundColor: CARD_D, borderTopColor: ACC_D });
      styled("plan_css_dark_timeline_card_desktop", g, "#tl", { backgroundColor: CARD_D });
      window.localStorage.removeItem("otr:theme");
    }

    // Widths: nothing scrolls sideways (canvas note n8: reflow at 320 px)
    for (const [hash, width] of [["", 320], ["#/race/royal-victoria-marathon-2027", 320], ["#/race/harriers-pioneer-8k-2027", 820], ["#/race/harriers-pioneer-8k-2027", 1280]]) {
      w = await load(hash, width);
      check("no_side_scroll_" + width + (hash ? "_race" : "_home"), noSideScroll(w), w.document.documentElement.scrollWidth + " > " + w.innerWidth);
    }
    w = await load("#/race/harriers-pioneer-8k-2027", 1280);
    const side = w.document.querySelector(".side"), secs = w.document.querySelector(".secs");
    check("desktop_two_columns", side.getBoundingClientRect().left > secs.getBoundingClientRect().right, "side box not in its own column");
    check("no_script_errors", errors === 0, errors + " errors");

    const pass = results.filter((r) => r.ok).length, fail = results.length - pass;
    out.textContent = "";
    for (const r of results) {
      const p = document.createElement("p");
      p.textContent = (r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? " — " + r.detail : "");
      out.appendChild(p);
    }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + pass + " passed, " + fail + " failed, 0 skipped";
    out.appendChild(last);
  }
  run().catch((e) => { out.textContent = "RESULT: 0 passed, 1 failed, 0 skipped (" + e.message + ")"; });
})();
