// The one module that talks to our own server (usage counts and "Report a wrong fact"). Same-origin POSTs only, to
// two fixed paths. A call carries one fixed name, or one published race id and one fixed choice: nothing typed,
// no location, no saved-plan value. It sends nothing when the config switch is off or the page is opened from disk.
// A failed send is silent and never retried. report() returns a Promise of the real outcome (true only on 204).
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

  // Resolves true only when the server answers 204; any other answer, a network error or a thrown error resolves
  // false. One send, no retry (R61). track() ignores the result; the report control shows it.
  function post(path, payload) {
    try {
      return fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "omit",
        // strict-origin: a same-origin POST under no-referrer would carry "Origin: null" and be refused (S2, amended).
        referrerPolicy: "strict-origin",
        cache: "no-store",
        mode: "same-origin",
        keepalive: true,
      }).then(
        function (res) {
          return !!res && res.status === 204;
        },
        function () {
          return false;
        },
      );
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function track(name) {
    if (!active() || typeof name !== "string") return;
    if (!Array.isArray(U.events) || U.events.indexOf(name) === -1) return;
    post("/api/event", { event: name });
  }

  function report(raceId, choice) {
    if (!active() || typeof raceId !== "string" || typeof choice !== "string") return Promise.resolve(false);
    if (!RACE_OK.test(raceId) || choiceKeys().indexOf(choice) === -1) return Promise.resolve(false);
    return post("/api/report", { race: raceId, choice: choice });
  }

  window.OTR_USAGE = { track: track, report: report };
})();
