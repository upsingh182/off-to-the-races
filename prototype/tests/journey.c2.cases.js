// Browser journey, part 2: the C2 Google panel (option B, U Dec 14; Legal LEG-2026-12-14-9 conditions 1 to 5). Split from journey.cases.js because the main journey
// has used its whole 60 s virtual-time budget. Same frame page (journey.plan.html), same pinned clock. Last line: "RESULT: N passed, M failed, 0 skipped".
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
  async function run() {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith("otr:")) window.localStorage.removeItem(k);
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
    const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); const v = m ? m[1].split(/[ ,\/]+/).filter(Boolean).map(Number) : [0, 0, 0, 0]; return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };
    // C2 option B (U, Dec 14; Legal LEG-2026-12-14-9 allows it with six conditions): the Google rows and the logo sit in one tinted, bordered panel.
    const GTINT = { light: "rgb(232, 238, 248)", dark: "rgb(27, 42, 71)" }, GLINE = { light: "rgb(111, 124, 153)", dark: "rgb(95, 119, 163)" };
    const GOOGLE_TITLE = /^(Leave|Bus |Get off near )/;
    // scheme: "light", "dark" or "auto" (auto follows this browser's own system setting, so the expectation is read from it).
    const panelOk = async (g, scheme, mode) => {
      const bad = [];
      const dark = scheme === "dark" || (scheme === "auto" && g.matchMedia("(prefers-color-scheme: dark)").matches), k = dark ? "dark" : "light";
      const root = g.document.querySelector(".root");
      if (root.getAttribute("data-theme") !== scheme) bad.push("theme " + root.getAttribute("data-theme"));
      const tl = Array.from(g.document.querySelectorAll(".tlc .gpanel")), sn = Array.from(g.document.querySelectorAll(".snap .gpanel"));
      if (tl.length !== (mode === "transit" ? 2 : 1)) bad.push("timeline panels: " + tl.length);
      if (sn.length !== 1) bad.push("snapshot panels: " + sn.length);
      // Condition 4: the panels hold only Google rows; every row outside is ours; every Google row is inside.
      const rowsIn = new Set(tl.flatMap((p) => Array.from(p.querySelectorAll(".trow"))));
      for (const r of g.document.querySelectorAll(".tlc .trow")) {
        const t = r.querySelector("strong").textContent, inside = rowsIn.has(r);
        if (inside !== GOOGLE_TITLE.test(t)) bad.push((inside ? "our row inside: " : "Google row outside: ") + t);
      }
      for (const p of tl) if (p.parentElement.tagName !== "OL" || !p.parentElement.classList.contains("tl")) bad.push("panel is not a direct child of the timeline list");
      for (const p of tl.concat(sn)) {
        const cs = g.getComputedStyle(p), c = rgba(cs.backgroundColor);
        // Condition 1: opaque, flat fill. Tokens match option B.
        if (c[3] !== 1 || cs.backgroundImage !== "none") bad.push("fill not opaque and flat: " + cs.backgroundColor + " " + cs.backgroundImage);
        if (cs.backgroundColor !== GTINT[k]) bad.push("fill " + cs.backgroundColor + " wanted " + GTINT[k]);
        if (g.getComputedStyle(root).getPropertyValue("--gtint").trim().toLowerCase() !== (dark ? "#1b2a47" : "#e8eef8")) bad.push("--gtint token");
        if (g.getComputedStyle(root).getPropertyValue("--gline").trim().toLowerCase() !== (dark ? "#5f77a3" : "#6f7c99")) bad.push("--gline token");
        for (const s of ["Top", "Right", "Bottom", "Left"]) if (cs["border" + s + "Width"] !== "1px" || cs["border" + s + "Style"] !== "solid" || cs["border" + s + "Color"] !== GLINE[k]) bad.push("border " + s + " " + cs["border" + s + "Width"] + " " + cs["border" + s + "Color"]);
        if (cs.borderTopLeftRadius !== "12px") bad.push("radius " + cs.borderTopLeftRadius);
        // Condition 2: grey logo on the light tint, white logo on the dark tint; one visible logo per panel.
        const imgs = Array.from(p.querySelectorAll(".gmp-attr img")), vis = imgs.filter((i) => g.getComputedStyle(i).display !== "none");
        if (vis.length !== 1) { bad.push("visible logos " + vis.length); continue; }
        const img = vis[0], want = dark ? "GoogleMaps_Logo_White.svg" : "GoogleMaps_Logo_Gray.svg";
        for (let i = 0; i < 40 && !img.complete; i++) await wait(50);
        if (img.src.split("/").pop() !== want) bad.push("logo " + img.src.split("/").pop() + " wanted " + want);
        if (imgs.length !== 2) bad.push("both theme files must be present, one hidden");
        // Condition 3: clear space measured on real boxes: 10 px left, right and top, 5 px below, to the panel's inner edge (inside its border)
        // and to every other piece of content in the panel.
        const r = img.getBoundingClientRect(), b = p.getBoundingClientRect(), bw = 1;
        const edge = [r.left - (b.left + bw), (b.right - bw) - r.right, r.top - (b.top + bw), (b.bottom - bw) - r.bottom];
        if (edge[0] < 10 || edge[1] < 10 || edge[2] < 10 || edge[3] < 5) bad.push("clear space to the panel edge " + edge.map((n) => n.toFixed(1)).join("/"));
        const zone = { l: r.left - 10, r: r.right + 10, t: r.top - 10, b: r.bottom + 5 };
        const others = [];
        const walker = g.document.createTreeWalker(p, 4); // text nodes
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent.trim() || n.parentElement.closest(".vh")) continue; // visually hidden text is not content on screen
          const range = g.document.createRange(); range.selectNodeContents(n);
          for (const q of range.getClientRects()) if (q.width > 0) { q.txt = n.textContent.trim().slice(0, 20); others.push(q); }
        }
        for (const q of others) if (q.left < zone.r && q.right > zone.l && q.top < zone.b && q.bottom > zone.t) bad.push("content inside the logo's clear space: \"" + q.txt + "\" logo " + [r.left, r.top, r.right, r.bottom].map((n) => n.toFixed(1)).join(",") + " text " + [q.left, q.top, q.right, q.bottom].map((n) => n.toFixed(1)).join(","));
        for (const ln of p.querySelectorAll(".step, .attr")) { // the rule above the credit line and the row borders are content edges too
          const q = ln.getBoundingClientRect();
          if (ln.classList.contains("attr") ? q.top > r.top - 10 : q.bottom > zone.t && q.top < zone.b && q.right > zone.l && q.left < zone.r) bad.push("a box edge inside the clear space: " + ln.className);
        }
      }
      // U (Dec 14): no full stop after the logo; the credit line reads "Trip times from [logo]" or "Trip and transit times from [logo]".
      for (const a of g.document.querySelectorAll(".tlc .gpanel .attr, .snap .gpanel .attr")) if (!/^Trip( and transit)? times from\s*$/.test(a.textContent) || a.lastChild.nodeType === 3) bad.push("credit line text: " + JSON.stringify(a.textContent));
      // Condition 4 again: every line inside a panel's rows is Google's (marked gtrip); our sub-lines (the Sunday schedule note and warning) are not inside it.
      for (const h of g.document.querySelectorAll(".tlc .gpanel .trow .hint")) if (!h.classList.contains("gtrip") || /Sunday/.test(h.textContent)) bad.push("our sub-line inside the panel: " + h.textContent.slice(0, 40));
      if (mode === "transit") {
        const notes = Array.from(g.document.querySelectorAll(".tlc .gpanel + .gnotes .hint"));
        if (notes.length !== 2 || notes[0].textContent !== "From the published Sunday schedule." || !notes[1].classList.contains("w") || notes.some((n) => n.classList.contains("gtrip"))) bad.push("Sunday note not right after the Bus panel: " + notes.length);
        // Round 5: the two notes are two separate blocks (one per line), the warning is in --warn, and both start in the row text column (where "Bus 95 ..." starts).
        if (notes.length === 2) {
          const r0 = notes[0].getBoundingClientRect(), r1 = notes[1].getBoundingClientRect();
          if (notes[0] === notes[1] || notes[0].parentElement.contains(notes[1]) && notes[0].contains(notes[1]) || getComputedStyle(notes[0]).display === "inline" && getComputedStyle(notes[1]).display === "inline" && Math.abs(r0.top - r1.top) < 2) bad.push("the two notes run together on one line");
          if (r1.top < r0.bottom - 1) bad.push("the notes overlap or share a line");
          const warnWant = g.getComputedStyle(root).getPropertyValue("--warn").trim().toLowerCase();
          const probe = g.document.createElement("span"); probe.style.color = warnWant; root.appendChild(probe); const wantRgb = g.getComputedStyle(probe).color; root.removeChild(probe);
          if (g.getComputedStyle(notes[1]).color !== wantRgb) bad.push("warning colour " + g.getComputedStyle(notes[1]).color + " wanted --warn " + wantRgb);
          const bus = Array.from(g.document.querySelectorAll(".tlc .trow strong")).find((x) => /^Bus /.test(x.textContent)), bl = bus && bus.getBoundingClientRect().left;
          for (const n of notes) if (!bus || Math.abs(n.getBoundingClientRect().left - bl) > 1) bad.push("note left edge " + n.getBoundingClientRect().left.toFixed(1) + " vs Bus title " + (bl === undefined ? "none" : bl.toFixed(1)));
        }
      }
      // The panel holds the rows' time and text only: no row of ours, and the credit line is inside, not after, the panel.
      for (const p of tl) if (!p.querySelector(".trow") || !p.querySelector(".attr .gmp-attr")) bad.push("panel without rows or logo");
      if (g.document.querySelectorAll(".tln .gmp-attr").length) bad.push("a second logo outside the panel");
      // Condition 5: the snapshot's Google lines (leave time and trip line) are inside the same kind of panel, with their logo.
      const s = sn[0];
      if (s && (!s.querySelector(".big") || !s.querySelector(".gtrip") || !s.querySelector(".attr.snapcredit .gmp-attr"))) bad.push("snapshot panel content");
      if (s && s.querySelector(".plain")) bad.push("our arrival line is inside the snapshot panel");
      if (g.document.querySelectorAll(".gmp-attr").length !== tl.length + sn.length) bad.push("logos in the plan: " + g.document.querySelectorAll(".gmp-attr").length);
      return bad.join("; ");
    };
    for (const [width, label] of [[390, "phone"], [1280, "desktop"]]) {
      for (const [mode, answer] of [["drive", trip35], ["transit", TRANSIT]]) {
        for (const scheme of ["light", "dark", "auto"]) {
          const g = await load(WIN, width, PG);
          for (let i = 0; i < 40 && !g.document.querySelector('.tp input[value="light"]'); i++) await wait(50);
          const pick = g.document.querySelector('.tp input[value="' + scheme + '"]');
          if (!pick) { check("c2_panel_theme_picker_" + label, false, "no picker"); continue; }
          pick.click(); await wait(450); await settle2(g);
          await finalizeG(g, answer, mode === "drive" ? null : "transit"); await settle2(g);
          const res = await panelOk(g, scheme, mode);
          check("c2_panel_" + mode + "_" + scheme + "_" + label, res === "", res);
        }
      }
    }
    // No trip time from Google (entered, manual): no panel and no logo, on the plan and the snapshot, phone and desktop.
    for (const [width, label] of [[390, "phone"], [1280, "desktop"]]) {
      const g = await load(WIN, width, PG);
      g.document.querySelector("input[name=m][value=drive]").click();
      const sv = g.document.getElementById("s"); sv.value = "Zzyzx Entered Origin"; sv.dispatchEvent(new g.Event("input", { bubbles: true }));
      g.turnstile = { render: (box, o) => { setTimeout(() => o.callback("stub-token"), 0); return "w"; }, remove: () => {} };
      for (const reason of ["paused", "region", "unavailable"]) {
        g.fetch = async () => ({ status: 200, json: async () => ({ status: "handoff", reason }) });
        g.document.querySelector("form button[type=submit]").click(); await wait(600);
        check("c2_no_panel_after_" + reason + "_" + label, !g.document.querySelector(".gpanel, .gmp-attr, .snapcredit"), reason);
      }
    }
    const pass = results.filter((r) => r.ok).length, fail = results.length - pass;
    out.textContent = "";
    for (const r of results) { const p = document.createElement("p"); p.textContent = (r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? " \u2014 " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + pass + " passed, " + fail + " failed, 0 skipped";
    out.appendChild(last);
  }
  run().catch((e) => {
    out.textContent = "";
    for (const r of results.filter((x) => !x.ok)) { const p = document.createElement("p"); p.textContent = "FAIL " + r.name + (r.detail ? " \u2014 " + r.detail : ""); out.appendChild(p); }
    const last = document.createElement("p");
    last.textContent = "RESULT: " + results.filter((x) => x.ok).length + " passed, " + (results.filter((x) => !x.ok).length + 1) + " failed, 0 skipped (" + e.message + ")";
    out.appendChild(last);
  });
})();
