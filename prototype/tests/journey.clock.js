// Test-only clock for the journey test pages (public-data, fixture and hostile pages; never index.html). When the page URL carries ?now=YYYY-MM-DD, the app
// sees that day (noon, local time) as "today". ?now=YYYY-MM-DDTHH:MM pins that local time of day instead (issue #47 round 2:
// late-evening cases where the UTC date is already the next day). Without the parameter, or with a malformed one, this
// file does nothing (and the journey's pinned-clock check then fails the step).
// Loaded before app.js so the app never sees the real clock on those runs.
(function () {
  "use strict";
  const m = /[?&]now=(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?(?:&|$)/.exec(window.location.search);
  if (!m) return;
  if (m[2] !== undefined && (+m[2] > 23 || +m[3] > 59)) return;
  const RealDate = window.Date;
  // A date-time string with no offset is read as local time.
  const fixed = new RealDate(m[1] + "T" + (m[2] !== undefined ? m[2] + ":" + m[3] : "12:00") + ":00").getTime();
  if (fixed !== fixed) return;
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
