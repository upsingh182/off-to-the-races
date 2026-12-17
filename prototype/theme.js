/* Theme for the static pages (privacy, terms, not-found): reads the one saved setting the app writes (otr:theme, light or dark) and puts it on
   the body, where styles.css keys its colour tokens. Nothing saved means auto, which follows the system. Reads only; it never saves anything.
   styles.css fades the body colours over 0.3 s. When the saved setting differs from the system setting, the page has usually been styled once as auto,
   so the change would fade from the wrong colours (a visible flash, and a wrong colour for 0.3 s). So the change is applied at once: the style is
   read to start any fade, then the fade is finished. */
(function () {
  try {
    var v = window.localStorage.getItem("otr:theme");
    if (v === "light" || v === "dark") {
      var b = document.body;
      b.setAttribute("data-theme", v);
      if (typeof b.getAnimations === "function") {
        window.getComputedStyle(b).backgroundColor; // style is recalculated here, which starts the fade
        b.getAnimations().forEach(function (a) { a.finish(); });
      }
    }
  } catch (e) { /* storage off: auto */ }
})();
