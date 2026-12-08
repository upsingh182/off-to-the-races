// Test-only (gate 11 round 3): the shipped config has usage.enabled false until the D1 binding exists (tech panel
// round 2, finding 7). The real-browser header check needs send.js to send, so this page turns the switch on.
(function () {
  "use strict";
  window.OTR_CONFIG.usage.enabled = true;
})();
