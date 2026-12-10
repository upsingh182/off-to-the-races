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
    check("race_start_line", text(w, ".title .sub") === "Starts 11:30 AM Pacific Standard Time at Saanich Fairground, Central Saanich", text(w, ".title .sub"));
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
    check("plan_transit_how_long", text(w, "#trip-h") === "How long is the trip?", text(w, "#trip-h"));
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
    check("weather_sunrise_row", wrows.some((x) => /^Sunrise=8:0[0-5] AM$/.test(x)), wrows.join("|"));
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
