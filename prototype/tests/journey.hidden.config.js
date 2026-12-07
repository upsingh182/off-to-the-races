// Test-only (gate 11): hide one synthetic race the way an organiser removal request would, through the config list.
// ?hide=none leaves the list empty, so the same page also checks that an empty list hides nothing.
(function () {
  "use strict";
  const none = /[?&]hide=none(?:&|$)/.test(window.location.search);
  window.OTR_CONFIG.hiddenRaceIds = none ? [] : ["hidden-trail-2027"];
})();
