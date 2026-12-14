// Test-only (Quality B2): records every script or stylesheet in this page that fails to load, so the journey run can name it.
// Loaded first in each journey frame page. Failed loads fire an "error" event on the element; it does not bubble, so listen while capturing.
window.__loadErrors = [];
window.addEventListener("error", function (e) {
  var t = e.target;
  if (t && t !== window && (t.src || t.href)) window.__loadErrors.push(t.src || t.href);
}, true);
