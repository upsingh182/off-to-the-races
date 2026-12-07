// Test-only (gate 11 round 2): hide one synthetic race through the config list, so the journey can check that a
// hidden race never shows the report control (W5).
(function () {
  "use strict";
  window.OTR_CONFIG.hiddenRaceIds = ["usage-hidden-2027"];
})();
