// Off to the Races: sunrise from a date and a place, worked out on the device (no network, no DOM, no storage).
// The NOAA solar calculator method (Meeus): equation of time and declination from the Julian century, then the hour
// angle for the sun's upper edge at the horizon (zenith 90.833 degrees, which allows for refraction). Loaded in the
// browser as window.OTR.solar and in Node tests with require().
(function (root) {
  "use strict";
  const RAD = Math.PI / 180;
  const DEG = 180 / Math.PI;

  function julianDay0(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d) / 86400000 + 2440587.5; // Julian day at 0:00 UTC on that calendar day
  }
  function sun(jd) {
    const T = (jd - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const Mr = M * RAD;
    const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T)
      + Math.sin(3 * Mr) * 0.000289;
    const omega = 125.04 - 1934.136 * T;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
    const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
    const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
    const y = Math.tan((eps * RAD) / 2) ** 2;
    const L0r = L0 * RAD;
    const eqTime = 4 * DEG * (y * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r)
      - 0.5 * y * y * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
    return { decl, eqTime };
  }
  function riseUtcMinutes(lat, lng, jd) {
    const { decl, eqTime } = sun(jd);
    const phi = lat * RAD;
    const cosH = Math.cos(90.833 * RAD) / (Math.cos(phi) * Math.cos(decl)) - Math.tan(phi) * Math.tan(decl);
    if (cosH < -1 || cosH > 1) return null; // sun does not rise or set that day (not possible in BC)
    return 720 - 4 * (lng + Math.acos(cosH) * DEG) - eqTime;
  }
  // Sunrise as minutes after local midnight, for a calendar day (YYYY-MM-DD), a place (degrees, east positive) and the
  // local offset from UTC in minutes. Null when the inputs are not usable.
  function sunriseLocalMinutes(lat, lng, iso, offsetMin) {
    if (typeof lat !== "number" || typeof lng !== "number" || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const jd0 = julianDay0(iso);
    const first = riseUtcMinutes(lat, lng, jd0 + (720 - 4 * lng) / 1440);
    if (first === null) return null;
    const second = riseUtcMinutes(lat, lng, jd0 + first / 1440);
    if (second === null) return null;
    return Math.round(second + offsetMin);
  }

  const api = { sunriseLocalMinutes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.solar = api; }
})(typeof window !== "undefined" ? window : this);
