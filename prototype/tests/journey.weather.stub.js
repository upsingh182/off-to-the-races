// Test-only stand-in for the Environment and Climate Change Canada service on the journey pages (never index.html).
// Answers from the saved samples (eccc.samples.js). ?eccc=fail makes every request fail; ?eccc=slow never answers.
// Every request is recorded in window.OTR_ECCC_CALLS so the journey can check what would have left the device.
(function () {
  "use strict";
  const mode = (/[?&]eccc=(\w+)/.exec(window.location.search) || [])[1] || "ok";
  const calls = (window.OTR_ECCC_CALLS = []);
  window.fetch = function (url, opts) {
    calls.push({ url: String(url), opts: opts || {} });
    if (mode === "fail") return Promise.reject(new TypeError("network down (test)"));
    if (mode === "slow") return new Promise(function () {});
    const u = new URL(String(url));
    let body = null;
    if (u.origin === "https://api.weather.gc.ca" && u.searchParams.get("NORMAL_ID") === "90") body = window.OTR_ECCC_SAMPLES.bbox;
    if (u.origin === "https://api.weather.gc.ca" && u.searchParams.get("STN_ID") === "118") body = window.OTR_ECCC_SAMPLES.station118;
    if (!body) return Promise.resolve({ ok: false, status: 404, json: function () { return Promise.resolve({}); } });
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(body))); } });
  };
})();
