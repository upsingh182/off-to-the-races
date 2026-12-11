// Browser journey for the new app (PR2+): drives prototype/tests/journey.app.html (the real scripts, pinned clock) in a
// same-origin frame. Last line: "RESULT: N passed, M failed, 0 skipped". Nothing is skipped; nothing leaves the machine.
(function () {
  "use strict";
  const results = [];
  const frame = document.getElementById("app-frame");
  const out = document.getElementById("result");
  let loads = 0, framesChecked = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? "" : String(detail || "") }); }

  function load(hash, width, page, extra) {
    return new Promise((resolve) => {
      frame.width = String(width || 390);
      // Cause of the old flake (plan_css_result_sub_phone and the like): the page fades colours over 0.3 s (a transition on body.root) when the theme
      // changes, and in headless Chrome with a virtual clock the fade can stop part-way, so a check read the old colour. Waiting longer cannot make that
      // certain. The page's CSP forbids an injected <style> (I tried that first: it had no effect), so each journey frame switches the fade off through
      // the style object (test-only; the app is unchanged), and a theme switch is instant.
      frame.onload = async () => {
        try { frame.contentDocument.body.style.setProperty("transition", "none", "important"); } catch (e) { /* not expected */ }
        // Wait for the first page to draw (up to 4 s). If it never does, say so by name; do not reload.
        const drawn = () => { try { const app = frame.contentDocument.getElementById("app"); const t = app ? app.textContent.trim() : ""; return t.length > 0 && !/^Loading/.test(t) && !!app.querySelector(".tp"); } catch (e) { return true; } };
        for (let i = 0; i < 80 && !drawn(); i++) await wait(50);
        if (!drawn()) check("frame_drew_first_page", false, url());
        // Resource check (Quality B2): journey.trap.js (first script of every frame page) records each script or stylesheet that failed to
        // load. A failed load is a failing check named "frame_resources_loaded" that lists the file; there is no retry. The two files
        // below are missing on purpose (the "no data" and "no public file" pages).
        try {
          const fw = frame.contentWindow, errs = fw.__loadErrors;
          framesChecked += 1;
          if (!Array.isArray(errs)) check("frame_resources_loaded", false, "journey.trap.js did not run in " + url());
          else {
            const bad = errs.filter((u) => !/\/journey\.missing\.(races|public)\.js$/.test(u));
            if (bad.length) check("frame_resources_loaded", false, bad.map((u) => u.replace(location.origin, "")).join(", ") + " failed to load in " + url());
          }
        } catch (e) { check("frame_resources_loaded", false, "could not read the frame: " + e.message); }
        await wait(150); resolve(frame.contentWindow);
      };
      const url = () => (page || "journey.app.html") + "?now=2026-12-09&n=" + loads + (extra || "") + (hash || "");
      loads += 1;
      frame.src = url();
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
    check("race_external_links_safe", Array.from(w.document.querySelectorAll('a[target="_blank"]')).every((a) => a.rel.includes("noopener") && /^https:\/\//.test(a.href)));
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
    check("plan_maps_links", gl && /^https:\/\/www\.google\.com\/maps\/dir\/\?/.test(gl.href) && w.document.querySelectorAll(".maps a").length === 1, gl && gl.href);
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
    check("eccc_licence_link_race_page", (() => { const a = w.document.querySelector(".wnote a"); return !!a && a.href === "https://eccc-msc.github.io/open-data/licence/readme_en/" && a.textContent === "Data Source: Environment and Climate Change Canada." && a.target === "_blank" && a.rel === "noopener noreferrer" && w.document.querySelectorAll(".wnote a").length === 1; })(), (w.document.querySelector(".wnote") || {}).innerHTML);
    check("f8p4_osm_credit_race_page", (() => { const p = w.document.querySelector(".osmc"); const a = p && p.querySelector("a"); return !!p && p.textContent === "Race start areas \u00a9 OpenStreetMap contributors" && !!a && a.textContent === "OpenStreetMap contributors" && a.href === "https://www.openstreetmap.org/copyright" && a.target === "_blank" && a.rel === "noopener noreferrer" && !p.closest("[hidden]"); })(), (w.document.querySelector(".osmc") || {}).innerHTML);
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
      check("plan_google_credit", !!g.document.querySelector(".gmp-attr") && /^Trip times from \.$/.test(g.document.querySelector(".gmp-attr").parentElement.textContent) && g.document.querySelector(".gmp-attr img").alt === "Google Maps", text(g, "h1"));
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

    // PR4 held items: the runner's own stop, race-day forecast (Environment Canada), transit rows (Google). Outside services are
    // stubbed (journey.weather.stub.js); what would leave the device is recorded and checked.
    {
      const HARR = "#/plan/harriers-pioneer-8k-2027", WIN = "#/plan/fixture-window-run-2026";
      const ownStop = (g, name) => { const c = g.document.getElementById("cs"); c.value = name; c.dispatchEvent(new g.Event("input", { bubbles: true })); };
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

      // No café list (the outside café service was removed, LEG-2 F1): the stop block has the hint and the own-stop box only.
      let g = await load(HARR, 390);
      check("cafes_no_list_no_credit", all(g, ".opts .opt").length === 0 && !g.document.querySelector(".opts") && noCredit(g) && !g.document.querySelector("a.osm"), "list or credit still drawn");
      check("cafes_hint_lines", /^A stop adds 30 minutes since cafés near start get busy on race days\.$/.test(shown(g, "A stop adds")), shown(g, "A stop adds"));
      check("cafes_own_stop_field_present", !!g.document.getElementById("cs"));
      check("cafes_none_on_page_load", g.OTR_ALL_CALLS.every((c) => /^https:\/\/api\.weather\.gc\.ca\//.test(c.url)), JSON.stringify(g.OTR_ALL_CALLS.map((c) => c.url)));

      // The runner's own stop: the plan shows its name; the trip request carries no stop and no café name.
      ownStop(g, "Sample Bean Cafe");
      let seen = await finalizeWith(g, trip34);
      check("cafe_open_plan_row", all(g, ".trow .tb strong").indexOf("Sample Bean Cafe") >= 0, all(g, ".trow .tb strong").join("|"));
      const cr = Array.from(g.document.querySelectorAll("p.hint")).find((p) => /^Trip times from/.test(p.textContent));
      check("cafe_plan_credit_google_only", cr && cr.textContent === "Trip times from ." && !!cr.querySelector(".gmp-attr img[alt=\"Google Maps\"]") && !cr.querySelector("a"), cr && cr.textContent);
      const body = JSON.parse(seen[0].opts.body);
      check("trip_request_has_no_stop_for_own_stop", seen.length === 1 && !body.stop && !/Sample/.test(seen[0].opts.body), seen[0] && seen[0].opts.body);
      // Nothing but the trip-time request carries the address.
      const leaks = g.OTR_ALL_CALLS.filter((c) => /Zzyzx/.test(c.url + c.body));
      check("only_trip_time_carries_address", leaks.length === 0 && seen.every((x) => x.url === "/api/trip-time") && /Zzyzx/.test(seen[0].opts.body) && g.OTR_ALL_CALLS.every((c) => /^https:\/\/api\.weather\.gc\.ca\//.test(c.url)), JSON.stringify(leaks.map((c) => c.url)));
      // Forecast not open yet (Harriers is Jan 10, today Dec 9): the board's line, with the long-term average.
      check("forecast_not_open_board_text", text(g, "#wx") === "Race-day weather" && /Forecast opens Jan 3\. Usually 6°C and often wet in early January\./.test(text(g, "section[aria-labelledby=wx]")), text(g, "section[aria-labelledby=wx]"));

      // Forecast inside the window (Dec 13, saved real city forecast), tips from the numbers.
      g = await load(WIN, 390, "journey.plan.html");
      seen = await finalizeWith(g, trip34);
      const wx = text(g, "section[aria-labelledby=wx]") || "";
      check("eccc_licence_link_plan_page", (() => { const a = g.document.querySelector("section[aria-labelledby=wx] p.hint a"); return !!a && a.href === "https://eccc-msc.github.io/open-data/licence/readme_en/" && a.textContent === "Data Source: Environment and Climate Change Canada." && a.target === "_blank" && a.rel === "noopener noreferrer" && a.parentElement.textContent === "Weather forecast. Data Source: Environment and Climate Change Canada."; })(), (g.document.querySelector("section[aria-labelledby=wx] p.hint:last-of-type") || {}).innerHTML);
      check("f8p4_osm_credit_plan_page", (() => { const p = g.document.querySelector("section[aria-labelledby=wx] .osmc"); const a = p && p.querySelector("a"); return !!p && p.textContent === "Race start areas \u00a9 OpenStreetMap contributors" && !!a && a.href === "https://www.openstreetmap.org/copyright"; })(), "plan page osm credit");
      check("forecast_in_window_shown", /At the 11:30 AM start/.test(wx) && /8°C · Chance of showers/.test(wx) && /60% chance of rain/.test(wx) && !/wind/.test(wx.replace(/Wind and rain feel colder/, "")), wx);
      check("f10_two_lines_exact", (() => { const ps = Array.from(g.document.querySelectorAll("section[aria-labelledby=wx] p.hint")).map((p) => p.textContent); const i = ps.indexOf("Tips are our own general suggestions, not medical advice."); return i >= 0 && ps[i + 1] === "Weather forecast. Data Source: Environment and Climate Change Canada." && g.document.querySelectorAll("section[aria-labelledby=wx] a.lic").length === 1; })(), "f10");
      check("forecast_tips_and_source", all(g, "section[aria-labelledby=wx] li").join("|") === "Rainy start. Wear a light rain jacket or a garbage bag until the start, and bring a dry layer for after.|Cool and wet. Wind and rain feel colder than 8°C. Stay covered until the start." && /Forecast updated Wed, Dec 9, 11:00 AM\.Tips are our own general suggestions, not medical advice\.Weather forecast\. Data Source: Environment and Climate Change Canada\./.test(all(g, "section[aria-labelledby=wx] p.hint").join("")), all(g, "section[aria-labelledby=wx] li").join("|"));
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

      // F9 on the shared plan page and the PDF sheet: the weather note's credit is a link to the ECCC licence.
      const gs = await load(WIN, 390, "journey.plan.html");
      gs.OTR_WEATHER = { "fixture-window-run-2026": { line: "8°C · Chance of showers" } };
      { const r = gs.OTR_RACES.find((x) => x.id === "fixture-window-run-2026");
        const el = gs.OTR.shareUi.sharedView(r, { raceId: r.id, mode: "drive", distanceKey: r.distances[0].key }, { planner: false });
        const a = el.querySelector(".s-wn a");  // F10: three lines, the tips line on its own
        check("eccc_licence_link_shared_plan", !!a && a.href === "https://eccc-msc.github.io/open-data/licence/readme_en/" && a.textContent === "Data Source: Environment and Climate Change Canada." && a.target === "_blank" && a.rel === "noopener noreferrer" && Array.from(el.querySelectorAll(".s-wn")).map((x) => x.textContent).join("|") === "Live forecast for the start.|Tips are our own general suggestions, not medical advice.|Weather forecast. Data Source: Environment and Climate Change Canada.", Array.from(el.querySelectorAll(".s-wn")).map((x) => x.innerHTML).join("|")); }

      // Transit from Google: bus rows, credit, request without a stop, print hides Google text.
      g = await load(HARR, 390);
      { const c = g.document.getElementById("cs"); c.value = "Sample Bean Cafe"; c.dispatchEvent(new g.Event("input", { bubbles: true })); } // an own stop typed first: switching to transit drops it
      seen = await finalizeWith(g, TRANSIT, "transit");
      const sent = JSON.parse(seen[0].opts.body);
      check("transit_request_has_no_stop", seen.length === 1 && sent.mode === "transit" && !("stop" in sent), seen[0] && seen[0].opts.body);
      check("transit_rows_from_google", all(g, ".trow .tt").slice(0, 5).join(",") === "9:57 AM,10:03 AM,10:13 AM,10:38 AM,10:40 AM" && all(g, ".trow .tb strong").slice(0, 5).join("|") === "Leave|At your stop|Bus 95 leaves Example Exchange Bay 3|Get off near Example Park Stop|At the start area", all(g, ".trow .tt").join(",") + " / " + all(g, ".trow .tb strong").join("|"));
      check("transit_summary_and_credit", /6 min walk, 10 min spare at your stop, 25 min bus, 2 min walk\. No stop \(not offered with transit\)\./.test(text(g, ".snap")) && (!!g.document.querySelector(".gmp-attr") && /^Trip and transit times from \.$/.test(g.document.querySelector(".gmp-attr").parentElement.textContent)), text(g, ".snap"));
      const hiddenSel = [];
      for (const sh of g.document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) if (r.media && /print/.test(r.media.mediaText)) for (const ir of r.cssRules) if (ir.style && ir.style.display === "none") hiddenSel.push(ir.selectorText); }
      const gone = (el) => hiddenSel.some((sel) => el.closest(sel));
      const gtext = [...g.document.querySelectorAll(".plan *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /Example Exchange Bay 3|Example Park Stop|\b25 min bus|\b2 min walk/.test(n.textContent)));
      check("print_hides_transit_google_text", gtext.length >= 3 && gtext.every(gone), gtext.filter((e) => !gone(e)).map((e) => e.textContent).join(" | "));
      check("transit_times_pacific_not_utc", !/18:05|18:30|T18/.test(g.document.body.textContent));
      // F4: transit agency attribution beside the bus row, linked only when Google sent a plain https link.
      g = await load(HARR, 390);
      seen = await finalizeWith(g, Object.assign({}, TRANSIT, { agencies: [{ name: "Example Transit Authority", uri: "https://transit.example.test/agency" }, { name: "Second Agency", uri: "http://transit.example.test/x" }, { name: "A & B Transit" }, { name: "Third Agency" }, { name: "Fourth Agency" }] }), "transit");
      check("transit_agency_text_and_links", (() => { const s = g.document.querySelector(".trow .agencies"); if (!s) return false; const a = s.querySelectorAll("a");
        return s.textContent === "Bus by Example Transit Authority, Second Agency, A & B Transit, Third Agency, Fourth Agency" && a.length === 1 && a[0].textContent === "Example Transit Authority" && a[0].href === "https://transit.example.test/agency" && a[0].target === "_blank" && a[0].rel === "noopener noreferrer"; })(), (g.document.querySelector(".trow .agencies") || {}).innerHTML);
      check("transit_agency_on_the_bus_row_only", all(g, ".trow .agencies").length === 1 && /^Bus 95 leaves/.test(g.document.querySelector(".trow .agencies").closest(".trow").querySelector("strong").textContent) && !g.document.querySelector(".trow .agencies img") && !/onerror/.test(g.document.body.innerHTML), all(g, ".trow .agencies").join("|"));
      check("transit_agency_hidden_in_print", (() => { const s = g.document.querySelector(".trow .agencies"); return !!s && s.classList.contains("gtrip"); })());
      // No agencies in the answer: no line.
      g = await load(HARR, 390);
      seen = await finalizeWith(g, TRANSIT, "transit");
      check("transit_no_agency_line_when_none", all(g, ".trow .agencies").length === 0 && !/Bus by/.test(g.document.body.textContent), "agency line shown without agencies");
      // LEG-4 C8: Google's names reach the page as written ("&" and quotes stay); "<" in any of them is the hand-off, never stripped and shown.
      g = await load(HARR, 390);
      await finalizeWith(g, Object.assign({}, TRANSIT, { fromStop: "Douglas St & Fort St", toStop: 'Tom\'s "Park" Stop', agencies: [{ name: "A & B Transit" }] }), "transit");
      check("c8_names_intact_in_the_page", all(g, ".trow strong").some((t) => t === "Bus 95 leaves Douglas St & Fort St") && /Get off near Tom's "Park" Stop/.test(g.document.body.textContent) && text(g, ".trow .agencies") === "Bus by A & B Transit", all(g, ".trow strong").join("|") + " / " + text(g, ".trow .agencies"));
      for (const [label, patch] of [["agency", { agencies: [{ name: "Good" }, { name: "A <b> Transit" }] }], ["stop", { fromStop: "Douglas <St" }], ["line", { line: "9>5" }]]) {
        g = await load(HARR, 390);
        await finalizeWith(g, Object.assign({}, TRANSIT, patch), "transit");
        check("c8_less_than_is_a_handoff_" + label, /We couldn't get trip times just now/.test(text(g, ".err")) && !/Douglas|A <b>|9>5|Good/.test(g.document.body.textContent), text(g, ".err"));
      }
      // Bad transit answer: treated as unavailable (the manual choice), never half-shown.
      g = await load(HARR, 390);
      await finalizeWith(g, Object.assign({}, TRANSIT, { line: "<b>95</b>" }), "transit");
      check("transit_bad_answer_is_handoff", /We couldn't get trip times just now/.test(text(g, ".err")) && text(g, "#trip-h") === "How long is the trip?", text(g, ".err"));
      // Race more than 100 days away: the board's line, nothing sent.
      g = await load("#/plan/fixture-far-run-2027", 390, "journey.plan.html");
      seen = await finalizeWith(g, TRANSIT, "transit");
      check("transit_far_board_text", text(g, ".trip, .pform section p.plain") === "Transit times open on Jan 8, 2027. Pick Drive, Bike or Walk for now, or come back then." && seen.length === 0, text(g, ".pform section p.plain") + " / " + seen.length);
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

    // LEG-2 F3 / obligations G4, G14: the text form of the Google Maps attribution (Routes policies), light and dark, phone and desktop.
    {
      const WIN = "#/plan/fixture-window-run-2026", PG = "journey.plan.html";
      const trip35 = { status: "ok", minutes: 35, km: 21, attribution: "Google Maps" };
      const TRANSIT = { status: "ok", minutes: 40, km: 15, walkToStop: 6, busMinutes: 25, walkToStart: 2, line: "95", fromStop: "Example Exchange Bay 3",
        toStop: "Example Park Stop", departAt: "2026-12-13T18:05:00.000Z", arriveAt: "2026-12-13T18:30:00.000Z", attribution: "Google Maps" };
      const settle2 = async (g) => { const r = () => { const q = (sel) => { const e = g.document.querySelector(sel); return e ? g.getComputedStyle(e).color + g.getComputedStyle(e).backgroundColor : ""; }; return q(".root") + q(".tlc") + q(".gmp-attr") + q("body") + q(".sub") + q("h1"); }; let a = r(); for (let i = 0; i < 30; i++) { await wait(60); const b = r(); if (b === a) return; a = b; } };
      const finalizeG = async (g, answer, mode) => {
        g.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "wg"; }, remove: () => {} };
        g.fetch = async () => ({ status: 200, json: async () => answer });
        const sv = g.document.getElementById("s"); sv.value = "Zzyzx Attribution Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
        if (mode) { g.document.querySelector("input[name=m][value=" + mode + "]").click(); await wait(60); }
        g.document.querySelector("form button[type=submit]").click(); await wait(500);
      };
      // LEG-3 point 5 (1): contrast of the credit text against its real background: translucent ancestors are blended from the page
      // down to the element (the decorative route line .bgr is aria-hidden and not part of this), then the WCAG 2 ratio is computed.
      const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); const v = m ? m[1].split(/[ ,\/]+/).filter(Boolean).map(Number) : [0, 0, 0, 0]; return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };
      const lum = (c) => { const f = (u) => { u /= 255; return u <= 0.03928 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const contrastOf = (g, el) => {
        // The page fades its background when the theme changes and a headless page can hold a frame of the fade, so the end state is read
        // from a fresh, empty copy of each ancestor (same classes and attributes, so the same rules; a new element has no fade).
        const endBg = (n) => { const c = n.cloneNode(false); c.removeAttribute("id"); n.parentNode.insertBefore(c, n); const v = g.getComputedStyle(c).backgroundColor; n.parentNode.removeChild(c); return v; };
        const chain = []; for (let n = el; n && n.parentNode && n.parentNode.nodeType === 1; n = n.parentElement) chain.unshift(n);
        let bg = [255, 255, 255];
        const seen = [];
        for (const n of chain) { const col = endBg(n), c = rgba(col); if (c[3] > 0) { seen.push(n.tagName + "." + n.className + "=" + col); bg = bg.map((u, i) => Math.round(c[i] * c[3] + u * (1 - c[3]))); } }
        const fg = rgba(g.getComputedStyle(el).color), l1 = lum(fg), l2 = lum(bg);
        return { ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), bg: bg.join(",") + " via " + seen.join(" > ") };
      };
      // The logo form (LEG-4 section 3): Google's own file for the theme, 16-19 px high, ratio kept, alt text, clear space, plain background, contrast.
      // The logo's own colour: Google's files fill #5E5E5E (grey) and #FFFFFF (white); tests/test_gmaps_logo.py pins the files and these fills.
      const fillOf = (url) => (/White/.test(url) ? "#FFFFFF" : "#5E5E5E");
      const attrOk = async (g, dark, prefix) => {
        const els = g.document.querySelectorAll(".gmp-attr");
        if (els.length !== 1) return "found " + els.length + " .gmp-attr";
        const el = els[0], bad = [];
        const vis = Array.from(el.querySelectorAll("img")).filter((i) => g.getComputedStyle(i).display !== "none");
        if (vis.length !== 1) return "visible logos: " + vis.length;
        const img = vis[0], want = dark ? "GoogleMaps_Logo_White.svg" : "GoogleMaps_Logo_Gray.svg";
        for (let i = 0; i < 40 && !img.complete; i++) await wait(50);
        if (!/\/img\/([A-Za-z_]+\.svg)$/.test(img.src) || RegExp.$1 !== want) bad.push("file " + img.src);
        if (img.alt !== "Google Maps") bad.push("alt " + img.alt);
        if (!img.complete || img.naturalWidth === 0) bad.push("logo did not load");
        const r = img.getBoundingClientRect(), w = el.getBoundingClientRect();
        if (!(r.height >= 16 && r.height <= 19)) bad.push("height " + r.height);
        if (Math.abs(r.width / r.height - 98 / 18) > 0.02) bad.push("aspect " + (r.width / r.height).toFixed(3));
        if (r.left - w.left < 10 - 0.5 || w.right - r.right < 10 - 0.5 || r.top - w.top < 10 - 0.5 || w.bottom - r.bottom < 5 - 0.5) bad.push("clear space " + [r.left - w.left, w.right - r.right, r.top - w.top, w.bottom - r.bottom].map((n) => n.toFixed(1)).join("/"));
        const bg = rgba(g.getComputedStyle(el).backgroundColor);
        if (bg[3] !== 1 || g.getComputedStyle(el).backgroundImage !== "none") bad.push("background is not plain and solid: " + g.getComputedStyle(el).backgroundColor);
        const fg = [1, 3, 5].map((i) => parseInt(fillOf(img.src).slice(i, i + 2), 16));
        const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
        if (!(ratio >= 4.5)) bad.push("contrast " + ratio.toFixed(2));
        const box = el.closest("section#tl"), tln = el.closest("p.hint");
        if (!box || !tln || box.lastElementChild !== tln || !box.querySelector("ol.tl")) bad.push("not at the bottom of the timeline container");
        if (tln && tln.textContent !== prefix + " .") bad.push("credit sentence: " + (tln && tln.textContent));
        if (!g.document.querySelector("#tl .gtrip")) bad.push("Google rows lost their marker class");
        return bad.join("; ");
      };
      for (const [width, label] of [[390, "phone"], [1280, "desktop"]]) {
        let g = await load(WIN, width, PG);
        for (let i = 0; i < 40 && !g.document.querySelector('.tp input[value="light"]'); i++) await wait(50);
        if (!g.document.querySelector('.tp input[value="light"]')) { check("gmp_attr_theme_picker_" + label, false, g.document.body.innerHTML.slice(0, 300)); continue; }
        g.document.querySelector('.tp input[value="light"]').click(); await wait(450); await settle2(g);
        await finalizeG(g, trip35);
        const l = await attrOk(g, false, "Trip times from");
        check("gmp_attr_light_" + label, l === "", l);
        g.document.querySelector('.tp input[value="dark"]').click(); await wait(450); await settle2(g);
        const d = await attrOk(g, true, "Trip times from");
        check("gmp_attr_dark_" + label, d === "", d);
        g = await load(WIN, width, PG);
        for (let i = 0; i < 40 && !g.document.querySelector('.tp input[value="light"]'); i++) await wait(50);
        const lt = g.document.querySelector('.tp input[value="light"]');
        if (!lt) { check("gmp_attr_theme_picker_second_" + label, false, g.location.href + " " + g.document.body.innerHTML.slice(0, 200)); continue; }
        lt.click(); await wait(450); await settle2(g);
        await finalizeG(g, TRANSIT, "transit");
        const t = await attrOk(g, false, "Trip and transit times from");
        check("gmp_attr_transit_" + label, t === "", t);
      }
    }

    // LEG-4 F2 (U's copy; obligations G12): the consent line is U's exact words, visible above the Finalize button on phone and desktop.
    {
      for (const [width, label] of [[390, "phone"], [1280, "desktop"]]) {
        const g = await load("#/plan/fixture-window-run-2026", width, "journey.plan.html");
        const c = g.document.getElementById("consent"), b = g.document.getElementById("fin");
        const rc = c && c.getBoundingClientRect(), rb = b && b.getBoundingClientRect();
        check("f2_consent_text_" + label, !!c && c.textContent === "Hitting 'Finalize' sends your starting point to Google Maps once to work out your trip times.", c && c.textContent);
        check("f2_consent_visible_above_button_" + label, !!c && !c.hidden && rc.width > 0 && rc.height > 0 && g.getComputedStyle(c).visibility === "visible" && rc.bottom <= rb.top + 1 && !c.closest("details") && !c.closest("[hidden]"), JSON.stringify(rc) + " " + JSON.stringify(rb));
      }
    }

    // LEG-4 F14 (U's copy): the hint sits directly under the starting-point box.
    {
      const g = await load("#/plan/fixture-window-run-2026", 390, "journey.plan.html");
      const h = g.document.getElementById("s-help"), box = g.document.getElementById("s");
      check("f14_hint_text", !!h && h.textContent === "A nearby intersection or neighbourhood works too.", h && h.textContent);
      check("f14_hint_under_the_box", !!h && h.getBoundingClientRect().top >= box.getBoundingClientRect().bottom - 1 && h.previousElementSibling === box && (box.getAttribute("aria-describedby") || "").split(" ").includes("s-help"), "placement");
    }

    check("frame_resources_all_loaded", !results.some((r) => r.name === "frame_resources_loaded" || r.name === "frame_drew_first_page") && framesChecked > 0, framesChecked + " frames checked");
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
  run().catch((e) => {
    // The run stopped with an exception. Show every check that had already failed (a script that did not load is named here), then the result line.
    out.textContent = "";
    for (const r of results.filter((x) => !x.ok)) { const p = document.createElement("p"); p.textContent = "FAIL " + r.name + (r.detail ? " \u2014 " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + results.filter((x) => x.ok).length + " passed, " + (results.filter((x) => !x.ok).length + 1) + " failed, 0 skipped (" + e.message + " @ " + String(e.stack || "").split("\n").slice(1, 3).join(" | ").trim() + ")";
    out.appendChild(last);
  });
})();
