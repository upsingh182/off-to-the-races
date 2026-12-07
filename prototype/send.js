// The one module that talks to our own server (usage counts and "Report a wrong fact"). Same-origin POSTs only, to
// two fixed paths. A call carries one fixed name, or one published race id and one fixed choice: nothing typed,
// no location, no saved-plan value. It sends nothing when the config switch is off or the page is opened from disk.
// A failed send is silent and never retried.
(function () {
  "use strict";
  const U = (window.OTR_CONFIG && window.OTR_CONFIG.usage) || {};
  const RACE_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;

  function active() {
    const p = window.location && window.location.protocol;
    return U.enabled === true && (p === "https:" || p === "http:");
  }

  function choiceKeys() {
    return (Array.isArray(U.choices) ? U.choices : []).map((c) => (c && typeof c === "object" ? c.key : c));
  }

  function post(path, payload) {
    try {
      const p = fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        mode: "same-origin",
        keepalive: true,
      });
      if (p && typeof p.then === "function") p.then(null, function () {});
    } catch (e) {
      // silent by design
    }
  }

  function track(name) {
    if (!active() || typeof name !== "string") return;
    if (!Array.isArray(U.events) || U.events.indexOf(name) === -1) return;
    post("/api/event", { event: name });
  }

  function report(raceId, choice) {
    if (!active() || typeof raceId !== "string" || typeof choice !== "string") return;
    if (!RACE_OK.test(raceId) || choiceKeys().indexOf(choice) === -1) return;
    post("/api/report", { race: raceId, choice: choice });
  }

  window.OTR_USAGE = { track: track, report: report };
})();
