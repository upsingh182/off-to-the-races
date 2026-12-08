// Test-only recording OTR_USAGE for journey.usage.html (gate 11 round 2; the design's "recording OTR_USAGE before
// app.js"). It sends nothing. Every call is kept with its arguments in window.__otrUsageCalls.
// report() returns what the real send.js must return (F11B-4): a Promise of true (sent, 204) or false. The journey
// picks the outcome with window.__otrReportMode: "ok" (default), "fail", or "pending" (never settles).
(function () {
  "use strict";
  const calls = [];
  window.__otrUsageCalls = calls;
  window.__otrReportMode = "ok";
  window.OTR_USAGE = {
    track: function () {
      calls.push({ fn: "track", args: Array.prototype.slice.call(arguments) });
    },
    report: function () {
      calls.push({ fn: "report", args: Array.prototype.slice.call(arguments) });
      const mode = window.__otrReportMode;
      if (mode === "pending") return new Promise(function () {});
      return Promise.resolve(mode === "ok");
    },
  };
})();
