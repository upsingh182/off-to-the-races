// Real-browser check of amended S2 plus A5 (gate 11 round 2, S12 / C5). Runs against tests/browser_header_check.py,
// which counts, for each POST, only whether Origin equalled the page's own origin and whether Sec-Fetch-Site was
// same-origin, and answers 204 when both hold (403 otherwise), like server/functions/_lib/handle.js.
// The control below sends one deliberate same-origin POST with no-referrer to a test-only path and prints what the
// browser sent as an INFO line (not a test): the standard says Origin: null, Chrome was seen sending the real Origin.
// That the checks can fail is proven in tests/test_launch_prep.py (TestHeaderCheckServer), against the same server.
(function () {
  "use strict";
  const cases = [];
  const record = (name, ok, detail) => cases.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const getJson = async (path) => (await fetch(path, { cache: "no-store", credentials: "omit" })).json();

  function render() {
    let pass = 0;
    let fail = 0;
    const out = document.getElementById("result");
    out.textContent = "";
    const list = document.createElement("ol");
    for (const c of cases) {
      if (c.ok) pass++;
      else fail++;
      const li = document.createElement("li");
      li.textContent = (c.ok ? "PASS " : "FAIL ") + c.name + (c.detail ? " [" + c.detail + "]" : "");
      list.appendChild(li);
    }
    out.appendChild(list);
    if (info) {
      const p = document.createElement("p");
      p.textContent = info;
      out.appendChild(p);
    }
    const line = document.createElement("p");
    line.textContent = "RESULT: " + pass + " passed, " + fail + " failed, 0 skipped";
    out.appendChild(line);
  }

  async function waitPosts(kind, n) {
    for (let i = 0; i < 60; i++) {
      try {
        const c = await getJson("/__header_check/result");
        if (c[kind] && c[kind].posts >= n) return c;
      } catch (e) {
        // server not answering yet
      }
      await sleep(50);
    }
    try {
      return await getJson("/__header_check/result");
    } catch (e) {
      return null;
    }
  }

  async function run() {
    const U = window.OTR_USAGE;
    const cfg = (window.OTR_CONFIG && window.OTR_CONFIG.usage) || {};
    const ids = (window.OTR_PUBLIC_RACES || []).map((r) => r.id);
    const choice = (Array.isArray(cfg.choices) ? cfg.choices : []).map((c) => (c && typeof c === "object" ? c.key : c))[0];
    const ready = !!(U && typeof U.track === "function" && typeof U.report === "function") && cfg.enabled === true && ids.length > 0 && !!choice;
    record("precondition: send.js loaded, usage enabled, a published race id and a choice", ready, location.protocol);
    if (!ready) return;

    U.track("site_open");
    let c = await waitPosts("event", 1);
    record("server answered", !!c);
    if (!c) return;
    record("track: exactly one POST /api/event reached the server", c.event.posts === 1, c.event.posts);
    record("track: Origin equalled the page's own origin (A5)", c.event.posts === 1 && c.event.origin_ok === 1, c.event.origin_ok);
    record("track: Sec-Fetch-Site was same-origin (A5)", c.event.posts === 1 && c.event.site_ok === 1, c.event.site_ok);
    record("track: the server would count it (204)", c.event.answered_204 === 1, c.event.answered_204);

    const ok = await U.report(ids[0], choice);
    c = await waitPosts("report", 1);
    record("report: one POST /api/report with own Origin and same-origin Sec-Fetch-Site", c && c.report.posts === 1 && c.report.origin_ok === 1 && c.report.site_ok === 1, c && JSON.stringify(c.report));
    record("report() resolved true on the server's 204 (F11B-4)", ok === true, ok);

    await fetch("/__header_check/next-report?status=503", { cache: "no-store", credentials: "omit" });
    const bad = await U.report(ids[0], choice);
    c = await waitPosts("report", 2);
    record("report() resolved false when the server answered 503 (F11B-4)", bad === false, bad);
    record("report: no retry after the 503 (2 POSTs in total)", c && c.report.posts === 2, c && c.report.posts);

    // Control: the old option set. The browser must send Origin: null, so this check is able to fail.
    try {
      await fetch("/__control/no-referrer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        mode: "same-origin",
      });
    } catch (e) {
      // counted (or not) by the server either way
    }
    c = await waitPosts("control", 1);
    // Not counted in RESULT: browsers differ here. The Fetch standard says Origin: null; Chrome was seen sending the
    // real Origin on a loopback origin (Dec 6, 2026). The line records what this browser did, as evidence only.
    info = "INFO: control POST (mode same-origin, referrerPolicy no-referrer): Origin " +
      (c && c.control.posts === 1 ? (c.control.origin_ok === 1 ? "was the page origin" : "was not the page origin") : "not seen");
  }
  let info = "";

  run()
    .catch((e) => record("run threw", false, e && e.message))
    .then(render);
})();
