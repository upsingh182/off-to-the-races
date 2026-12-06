// Test-only clock for the journey test pages (public-data, fixture and hostile pages; never index.html). When the page URL carries ?now=YYYY-MM-DD, the app
// sees that day (noon, local time) as "today". Without the parameter this file does nothing.
// Loaded before app.js so the app never sees the real clock on those runs.
(function () {
  "use strict";
  const m = /[?&]now=(\d{4}-\d{2}-\d{2})(?:&|$)/.exec(window.location.search);
  if (!m) return;
  const RealDate = window.Date;
  const fixed = new RealDate(m[1] + "T12:00:00").getTime();
  function TestDate(...args) {
    if (!new.target) return new RealDate(fixed).toString();
    return args.length ? new RealDate(...args) : new RealDate(fixed);
  }
  TestDate.prototype = RealDate.prototype;
  TestDate.now = () => fixed;
  TestDate.parse = RealDate.parse;
  TestDate.UTC = RealDate.UTC;
  window.Date = TestDate;
})();
