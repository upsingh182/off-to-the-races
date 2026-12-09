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

  function load(hash, width, page) {
    return new Promise((resolve) => {
      frame.width = String(width || 390);
      frame.onload = async () => { await wait(150); resolve(frame.contentWindow); };
      loads += 1;
      frame.src = (page || "journey.app.html") + "?now=2026-12-09&n=" + loads + (hash || "");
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
    check("search_none", text(w, ".results .none") === "No BC race by that name. Check the spelling or try a shorter name.", text(w, ".results .none"));
    check("home_footer", text(w, ".foot-note") === "Not affiliated with race organizers." && !!w.document.querySelector('.foot a[href="privacy.html"]'));

    // Race page
    w = await load("#/race/harriers-pioneer-8k-2027", 390);
    check("race_title", text(w, "h1") === "Harriers Pioneer 8K", text(w, "h1"));
    check("race_eyebrow", text(w, ".eyebrow") === "SUNDAY · JANUARY 10, 2027", text(w, ".eyebrow"));
    check("race_start_line", text(w, ".title .sub") === "Starts 11:30 AM Pacific Standard Time at Saanich Fairground, Central Saanich", text(w, ".title .sub"));
    check("race_sections", all(w, "details.sec h2").join("|") === "Race details|Race-day weather|Distances|Race-week checklist", all(w, "details.sec h2").join("|"));
    check("race_checklist_preview", all(w, "details.sec .pv")[3] === "Bib pickup on race day · parking on site · 2 details not announced yet", all(w, "details.sec .pv")[3]);
    const dts = all(w, "details.sec:nth-of-type(4) dt"), dds = all(w, "details.sec:nth-of-type(4) dd");
    check("race_bib_row", dts[0] === "Bib pickup" && dds[0] === "On race day at the start area · time not announced yet", dds[0]);
    check("race_disclaimer", all(w, ".side .hint").includes("Race details are continually updated - please check your organizer's site before you go. No medical advice offered."));
    const rep = w.document.querySelector(".report");
    check("race_report_link", rep && rep.href.startsWith("https://github.com/upsingh182/off-to-the-races/issues/new?template=correction.yml&title="), rep && rep.href);
    check("race_external_links_safe", Array.from(w.document.querySelectorAll('a[target="_blank"]')).every((a) => a.rel.includes("noopener") && a.href.startsWith("https://")));
    check("race_back_link", text(w, ".back") === "‹ Pick a different race");
    const det = w.document.querySelector("details.sec");
    det.open = true;
    await wait(30);
    check("race_details_open", all(w, "details.sec:first-of-type dt").join("|") === "Date|Start time|Start area|Terrain|Organizer");

    w = await load("#/race/not-a-race", 390);
    check("unknown_race", text(w, "h1") === "This race is no longer listed.", text(w, "h1"));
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
    const planLink = w.document.querySelector(".side a.btn.pri");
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
    w = await load("#/race/royal-victoria-marathon-2027", 390);
    const bib = all(w, "dt").filter((x) => /bib pickup$/.test(x));
    check("per_distance_pickup", bib.length >= 2 && all(w, "dd").some((x) => /Willows Beach/.test(x)), bib.join("|"));
    w = await load("#/race/harriers-pioneer-8k-2027", 390, "journey.loadfail.html");
    check("data_load_failure_said_plainly", text(w, "h1") === "We couldn't load the race list." && !/no longer listed/.test(w.document.body.textContent), text(w, "h1"));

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
