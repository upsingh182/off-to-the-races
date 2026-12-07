// Test-only (gate 11 round 2): hide one synthetic race through the config list, so the journey can check that a
// hidden race never shows the report control (W5). Round 3: the shipped config has usage.enabled false until the D1
// binding exists (tech panel round 2, finding 7); this fixture turns it on so the wiring can be checked against the
// recording stub (which sends nothing).
(function () {
  "use strict";
  window.OTR_CONFIG.hiddenRaceIds = ["usage-hidden-2027"];
  window.OTR_CONFIG.usage.enabled = true;
})();
