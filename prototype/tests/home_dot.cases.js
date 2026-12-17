// Home page running dot (desktop): the dot's whole route must stay inside the window and above the footer.
// The window size comes from the browser window; the frame fills it, so the page's media queries see the same size.
(function () {
  var out = document.getElementById("result"), f = document.getElementById("f"), fails = [], passed = 0;
  function check(name, ok, detail) { if (ok) { passed++; } else { fails.push("FAIL " + name + ": " + detail); } }
  function finish() {
    out.textContent = "";
    fails.concat(["RESULT: " + passed + " passed, " + fails.length + " failed, 0 skipped"]).forEach(function (l) {
      var p = document.createElement("p"); p.textContent = l; out.appendChild(p);
    });
  }
  var m = /^#(\d+)x(\d+)$/.exec(window.location.hash);
  if (m) { f.style.width = m[1] + "px"; f.style.height = m[2] + "px"; }
  function run() {
    var d = f.contentDocument, w = f.contentWindow;
    var dot = d.querySelector(".bgr.home-d .dot"), foot = d.querySelector("footer.foot");
    if (!dot || !foot) { return false; }
    var vh = w.innerHeight, footTop = foot.getBoundingClientRect().top, size = w.innerWidth + "x" + vh;
    var minTop = 1e9, maxBottom = -1e9, n = 0;
    dot.style.animation = "none";
    for (var p = 0; p <= 100; p += 2) {
      dot.style.offsetDistance = p + "%";
      var r = dot.getBoundingClientRect();
      if (r.width === 0) { continue; }
      n++; minTop = Math.min(minTop, r.top); maxBottom = Math.max(maxBottom, r.bottom);
    }
    check("dot_sampled_" + size, n > 40, "only " + n + " samples had a box");
    check("dot_inside_window_top_" + size, minTop >= 0, "dot top " + minTop);
    check("dot_inside_window_bottom_" + size, maxBottom <= vh, "dot bottom " + maxBottom + " window " + vh);
    check("dot_above_footer_" + size, maxBottom <= footTop, "dot bottom " + maxBottom + " footer top " + footTop);
    var rt = d.querySelector(".bgr.home-d .route").getBoundingClientRect();
    check("route_above_footer_" + size, rt.bottom <= footTop && rt.top >= 0, "route " + rt.top + ".." + rt.bottom + " footer top " + footTop);
    check("page_is_desktop_home_" + size, w.innerWidth >= 1024, "width " + w.innerWidth);
    return true;
  }
  var tries = 0;
  (function wait() {
    var done = false;
    try { done = f.contentDocument && f.contentDocument.readyState === "complete" && run(); } catch (e) { fails.push("FAIL error: " + e.message); done = true; }
    if (done || ++tries > 400) { if (!done) { var dd = f.contentDocument; fails.push("FAIL page_never_drew_the_dot: gave up; " + (dd ? dd.readyState + " " + dd.body.innerHTML.slice(0, 300) : "no doc")); } finish(); return; }
    setTimeout(wait, 25);
  })();
})();
