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

    // Plan button, blurb, side-card border and divider are for PR4 (planner flag off): none are on the page, and the CSS is ready.
    check("planner_flag_off_no_plan_button", w.document.querySelector(".plan-btn") === null && w.document.querySelector(".side hr") === null && !w.document.querySelector(".side").classList.contains("has-plan"));

    // Widths: nothing scrolls sideways (canvas note n8: reflow at 320 px)
    for (const [hash, width] of [["", 320], ["#/race/royal-victoria-marathon-2027", 320], ["#/race/harriers-pioneer-8k-2027", 820], ["#/race/harriers-pioneer-8k-2027", 1280]]) {
      w = await load(hash, width);
      check("no_side_scroll_" + width + (hash ? "_race" : "_home"), noSideScroll(w), w.document.documentElement.scrollWidth + " > " + w.innerWidth);
    }
    w = await load("#/race/harriers-pioneer-8k-2027", 1280);
    const side = w.document.querySelector(".side"), secs = w.document.querySelector(".secs");
    check("desktop_two_columns", side.getBoundingClientRect().left > secs.getBoundingClientRect().right, "side box not in its own column");
    check("no_script_errors", errors === 0, errors + " errors");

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
