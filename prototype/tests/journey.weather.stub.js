// Test-only stand-in for the outside services on the journey pages (never index.html): Environment and Climate Change
// Canada (normals and city forecast) and OpenStreetMap Overpass. Answers come from saved samples (eccc.samples.js,
// eccc.citypage.samples.js, overpass.samples.js). Modes on the page URL: ?eccc=fail|slow (normals), ?cp=fail (city forecast),
// ?overpass=fail|empty|slow. Every request is recorded: OTR_ECCC_CALLS (Environment Canada only) and OTR_ALL_CALLS (all,
// with the body), so the journey can check what would have left the device.
(function () {
  "use strict";
  const q = (k) => (new RegExp("[?&]" + k + "=(\\w+)").exec(window.location.search) || [])[1] || "ok";
  const eccc = q("eccc"), cp = q("cp"), op = q("overpass");
  const calls = (window.OTR_ECCC_CALLS = []);
  const all = (window.OTR_ALL_CALLS = []);
  const reply = (body) => Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(body))); } });
  window.fetch = function (url, opts) {
    const u = new URL(String(url));
    all.push({ url: String(url), opts: opts || {}, body: opts && typeof opts.body === "string" ? opts.body : "" });
    if (u.origin === "https://overpass-api.de") {
      if (op === "fail") return Promise.reject(new TypeError("network down (test)"));
      if (op === "slow") return new Promise(function () {});
      return reply(op === "empty" ? { version: 0.6, elements: [] } : window.OTR_OVERPASS_SAMPLE);
    }
    calls.push({ url: String(url), opts: opts || {} });
    const forecast = u.origin === "https://api.weather.gc.ca" && u.pathname.indexOf("/citypageweather-realtime/") > 0;
    if (forecast) return cp === "fail" ? Promise.reject(new TypeError("network down (test)")) : reply({ type: "FeatureCollection", features: window.OTR_CITYPAGE_SAMPLE.features });
    if (eccc === "fail") return Promise.reject(new TypeError("network down (test)"));
    if (eccc === "slow") return new Promise(function () {});
    let body = null;
    if (u.origin === "https://api.weather.gc.ca" && u.searchParams.get("NORMAL_ID") === "90") body = window.OTR_ECCC_SAMPLES.bbox;
    if (u.origin === "https://api.weather.gc.ca" && u.searchParams.get("STN_ID") === "118") body = window.OTR_ECCC_SAMPLES.station118;
    if (!body) return Promise.resolve({ ok: false, status: 404, json: function () { return Promise.resolve({}); } });
    return reply(body);
  };
})();
