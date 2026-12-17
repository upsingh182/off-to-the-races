// Round 9: privacy.html, terms.html and 404.html must wear the site theme. For each page and each saved setting (light, dark, nothing saved = auto)
// the computed body background must be the styles.css token value (--bg: #F5F5F3 light, #0B1220 dark), the text colour the --fg value, and the link
// colour the --accent value. "auto" follows the system, which the runner says with ?system=dark (Chrome started with a dark preferred colour scheme).
// Last line: "RESULT: N passed, M failed, 0 skipped".
(function () {
  "use strict";
  const results = [];
  const out = document.getElementById("result");
  const f = document.getElementById("f");
  const dark = /[?&]system=dark\b/.test(location.search);
  const T = {
    light: { bg: "rgb(245, 245, 243)", fg: "rgb(26, 26, 28)", accent: "rgb(185, 62, 11)" },   // .root in styles.css
    dark: { bg: "rgb(11, 18, 32)", fg: "rgb(242, 244, 248)", accent: "rgb(255, 154, 102)" },   // .root[data-theme=dark]
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? "" : String(detail || "") }); }
  // Resolves once the frame has loaded and its stylesheet has applied (the body background is no longer transparent), waiting up to 2 s. A page that
  // never gets a background (the original bug) still resolves, and then fails its checks by name.
  function load(src, width) {
    return new Promise((resolve) => {
      f.width = String(width);
      f.onload = async () => {
        const w = f.contentWindow;
        for (let i = 0; i < 80 && w.getComputedStyle(w.document.body).backgroundColor === "rgba(0, 0, 0, 0)"; i++) await wait(25);
        resolve(w);
      };
      f.src = src;
    });
  }
  async function run() {
    const names = ["privacy", "terms", "404"];
    const cases = [["light", "light"], ["dark", "dark"], [null, dark ? "dark" : "light"]];
    for (const name of names) {
      const page = "../" + name + ".html";
      for (const [saved, want] of cases) {
        const label = name + "_" + (saved || "auto") + (dark ? "_systemdark" : "_systemlight");
        try {
          if (saved) window.localStorage.setItem("otr:theme", saved); else window.localStorage.removeItem("otr:theme");
          const w = await load(page + "?n=" + label, 390);
          const b = w.document.body, cs = w.getComputedStyle(b), exp = T[want];
          // The real signal, read at once: no colour fade is still running (an earlier version of this test waited 30 ms and then read colours
          // from the middle of the 0.3 s fade when the saved setting differed from the system, under load), and the body carries the setting.
          check(label + "_no_fade_running", b.getAnimations().length === 0, b.getAnimations().length + " animation(s) running");
          check(label + "_setting_applied", b.getAttribute("data-theme") === (saved || "auto"), b.getAttribute("data-theme"));
          check(label + "_background", cs.backgroundColor === exp.bg, cs.backgroundColor + " wanted " + exp.bg);
          check(label + "_text", cs.color === exp.fg, cs.color + " wanted " + exp.fg);
          const a = w.document.querySelector("a");
          check(label + "_link", a && w.getComputedStyle(a).color === exp.accent, a ? w.getComputedStyle(a).color : "no link");
          check(label + "_font", /apple-system/.test(cs.fontFamily), cs.fontFamily);
          check(label + "_no_inline_style_or_script", !w.document.querySelector("style,[style]") && Array.from(w.document.scripts).every((s) => /\/theme\.js$/.test(s.src) && !s.text.trim()), "inline style or script");
        } catch (e) { check(label + "_ran", false, e.message); }
      }
    }
    // the race page's text column: phone padding 20px, h1 36px/40px; desktop 52px/56px
    for (const [w0, h1, lh] of [[390, "36px", "40px"], [1280, "52px", "56px"]]) {
      window.localStorage.removeItem("otr:theme");
      const w = await load("../privacy.html?n=col" + w0, w0);
      const m = w.document.querySelector("main"), cs = w.getComputedStyle(m), hh = w.getComputedStyle(w.document.querySelector("h1"));
      check("column_h1_" + w0, hh.fontSize === h1 && hh.lineHeight === lh, hh.fontSize + "/" + hh.lineHeight);
      check("column_padding_" + w0, w0 === 390 ? cs.paddingLeft === "20px" && cs.paddingRight === "20px" : cs.paddingLeft === "40px" && cs.maxWidth === "1120px", cs.paddingLeft + " " + cs.maxWidth);
    }
    window.localStorage.removeItem("otr:theme");
    const failed = results.filter((r) => !r.ok);
    out.innerHTML = "";
    failed.forEach((r) => { const p = document.createElement("p"); p.textContent = "FAIL " + r.name + ": " + r.detail; out.appendChild(p); });
    const last = document.createElement("p");
    last.textContent = "RESULT: " + (results.length - failed.length) + " passed, " + failed.length + " failed, 0 skipped";
    out.appendChild(last);
  }
  run().catch((e) => { out.textContent = "RESULT: 0 passed, 1 failed, 0 skipped (" + e.message + ")"; });
})();
