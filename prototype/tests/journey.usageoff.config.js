// Test-only (gate 11 round 2, W8): the client kill switch. With usage.enabled false nothing may be sent and the
// report control is hidden.
(function () {
  "use strict";
  window.OTR_CONFIG.usage.enabled = false;
})();
