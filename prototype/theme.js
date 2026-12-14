/* Theme for the static pages (privacy, terms, not-found): reads the one saved setting the app writes (otr:theme, light or dark) and puts it on
   the body, where styles.css keys its colour tokens. Nothing saved means auto, which follows the system. Reads only; it never saves anything. */
(function () {
  try {
    var v = window.localStorage.getItem("otr:theme");
    if (v === "light" || v === "dark") document.body.setAttribute("data-theme", v);
  } catch (e) { /* storage off: auto */ }
})();
