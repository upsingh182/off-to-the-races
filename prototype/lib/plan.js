// Off to the Races: race-day plan logic (PR4). Pure: no DOM, no network, no storage.
// Rules and wording come from the approved plan boards (canvas f91b64df: Plan, PlanResult, PlanActive, PlanTransit).
// The starting address and trip times are inputs only; nothing here stores or returns the address.
(function (root) {
  "use strict";

  const core = typeof require === "function" && typeof module !== "undefined" ? require("./core.js") : root.OTR.core;
  const MODES = ["drive", "bike", "walk", "transit"];
  const SPARE = 10, TRAFFIC = 10, PARK = 10, STOP = 30, BUFFER_BEFORE_START = 50;
  const WARM = 15, LINEUP = 10;

  function dur(n) {
    const h = Math.floor(n / 60), m = n % 60;
    if (!h) return m + " min";
    return h + " hr" + (m ? " " + m + " min" : "");
  }

  function validTripInput(str) {
    if (typeof str !== "string") return null;
    const t = str.trim();
    if (!/^\d{1,3}$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= 600 ? n : null;
  }

  const DIR = { drive: "driving", bike: "bicycling", walk: "walking", transit: "transit" };
  function mapsUrl(o) {
    const q = [["api", "1"]];
    const where = (p) => (p && typeof p.lat === "number" && typeof p.lng === "number" ? p.lat + "," + p.lng : String(p || ""));
    if (o.from) q.push(["origin", where(o.from)]);
    q.push(["destination", where(o.destination)]);
    q.push(["travelmode", DIR[o.mode] || "driving"]);
    if (o.stop && typeof o.stop.lat === "number" && typeof o.stop.lng === "number" && o.mode !== "transit") q.push(["waypoints", o.stop.lat + "," + o.stop.lng]);
    return "https://www.google.com/maps/dir/?" + q.map((p) => encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1])).join("&");
  }

  function buildPlan(o) {
    const trip = o.tripMinutes;
    if (!Number.isInteger(trip) || trip < 1 || trip > 600) throw new RangeError("tripMinutes must be a whole number from 1 to 600");
    const mode = o.mode;
    if (MODES.indexOf(mode) < 0) throw new RangeError("unknown mode");
    const race = o.race;
    const d = race.distances.find((x) => x.key === o.distanceKey) || race.distances[0];
    const start = core.parseClock(d.start_time);
    const stop = mode === "transit" ? null : o.stop || null;
    const arrive = start - BUFFER_BEFORE_START;
    const extra = stop ? STOP : 0;
    const drive = mode === "drive";
    const tr = mode === "transit" && o.transit ? o.transit : null;
    const leave = tr ? arrive - tr.walkToStart - tr.busMinutes - SPARE - tr.walkToStop
      : arrive - trip - (drive ? TRAFFIC + PARK : SPARE) - extra;
    const T = (m) => core.fmtClock(m);
    const rows = [];
    const raceLine = " Race starts " + T(start) + ".";
    const arriveLine = (drive ? "Park by " : mode === "bike" ? "Bike locked up by " : "At the start area by ") + T(arrive) + "." + raceLine;
    const verb = { drive: "drive", bike: "ride", walk: "walk", transit: "trip" }[mode];
    // S3: a picked Google café is "anon": its name never enters our own sentence or our own row (the page shows it only inside a Google-credited panel next to the row).
    const stopText = stop ? (stop.anon ? "30 min stop" : "30 min stop at " + stop.name) : null;
    const stopTitle = stop ? (stop.anon ? stop.title : stop.name) : null;
    const stopFlag = stop && stop.anon ? { cafeStop: true } : {};
    let summary;
    if (drive) {
      summary = [dur(trip) + " drive", "10 min for traffic and closures", stopText, "10 min to park"].filter(Boolean).join(", ") + ".";
    } else if (tr) {
      summary = tr.walkToStop + " min walk, 10 min spare at your stop, " + tr.busMinutes + " min bus, " + tr.walkToStart + " min walk. No stop (not offered with transit).";
    } else if (mode === "transit") {
      summary = dur(trip) + " trip, 10 min spare. No stop (not offered with transit).";
    } else {
      summary = dur(trip) + " " + verb + ", 10 min spare. " + (stop ? stopText + "." : "No café stop; with one, you leave 30 min earlier.");
    }

    let stopAt = null;
    const link = (sub) => sub;
    if (drive) {
      const first = stop ? Math.min(trip - 1 > 0 ? trip - 1 : trip, o.stopAfterMinutes != null ? o.stopAfterMinutes : Math.round(trip / 2)) : trip;
      if (stop) {
        rows.push({ time: T(leave), title: "Leave", sub: [dur(trip) + " drive, 10 min for traffic and closures, 30 min stop, 10 min to park."], mapsMode: "drive" });
        const cafe = leave + first;
        stopAt = cafe;
        rows.push(Object.assign({ time: T(cafe), title: stopTitle, sub: ["30 min. Cafés near the start get busy on race morning."].concat(stop.hours ? [stop.hours] : []), mapsMode: null }, stopFlag));
        rows.push({ time: T(cafe + STOP), title: "Head to the start", sub: ["Rest of the drive, with 10 min for traffic and closures."], mapsMode: "drive" });
        rows.push({ time: T(arrive - PARK), title: "Arrive and find a spot", sub: [race.transport && /parking/i.test(race.transport) ? "The organizer lists on-site parking; lots fill up." : "Check the organizer's site for parking."], mapsMode: null });
      } else {
        rows.push({ time: T(leave), title: "Leave", sub: [dur(trip) + " drive, 10 min for traffic and closures, 10 min to park."], mapsMode: "drive" });
        rows.push({ time: T(arrive - PARK), title: "Arrive and find a spot", sub: [race.transport && /parking/i.test(race.transport) ? "The organizer lists on-site parking; lots fill up." : "Check the organizer's site for parking."], mapsMode: null });
      }
      rows.push({ time: T(arrive), title: "Parked", sub: ["50 min before the start."], mapsMode: null });
    } else if (tr) {
      const off = arrive - tr.walkToStart, bus = off - tr.busMinutes;
      rows.push({ time: T(leave), title: "Leave", sub: [tr.walkToStop + " min walk to your stop."], mapsMode: "transit" });
      rows.push({ time: T(bus - SPARE), title: "At your stop", sub: ["10 min spare in case the bus is early or late."], mapsMode: null });
      rows.push({ time: T(bus), title: "Bus " + tr.line + " leaves " + tr.fromStop, sub: ["From the published Sunday schedule.", "Sunday service runs less often. Check the time in your transit app the night before."], mapsMode: null, agencies: tr.agencies && tr.agencies.length ? tr.agencies : null });
      rows.push({ time: T(off), title: "Get off near " + tr.toStop, sub: [tr.walkToStart + " min walk to the start area."], mapsMode: null });
      rows.push({ time: T(arrive), title: "At the start area", sub: ["50 min before the start."], mapsMode: null });
    } else {
      const long = mode === "walk" && trip >= 60;
      const leaveSub = dur(trip) + " " + (mode === "transit" ? "trip" : verb) + ", with 10 min spare." + (long ? " That's a long walk before a race." : mode === "bike" ? " Uses bike lanes where Google Maps has them." : "");
      rows.push({ time: T(leave), title: "Leave", sub: [leaveSub], mapsMode: mode });
      if (stop) {
        const cafe = leave + Math.min(trip, o.stopAfterMinutes != null ? o.stopAfterMinutes : Math.round(trip / 2));
        stopAt = cafe;
        rows.push(Object.assign({ time: T(cafe), title: stopTitle, sub: ["30 min. Cafés near the start get busy on race morning."].concat(stop.hours ? [stop.hours] : []), mapsMode: null }, stopFlag));
      }
      if (mode === "bike") rows.push({ time: T(arrive), title: "Lock up your bike", sub: ["Bike parking: check the organizer's site. 50 min before the start."], mapsMode: null });
      else rows.push({ time: T(arrive), title: "At the start area", sub: ["50 min before the start."], mapsMode: null });
    }

    const p = d.pickup || race.pickup;
    const before = p.type === "before";
    const wash = start - (before ? 45 : 40);
    const showPickup = p.type === "race-morning" || p.type === "either" || p.type === "not-announced";
    if (showPickup) {
      const sub = ["At the start area on race day."];
      if (p.type === "not-announced") sub.push("Pickup time not announced yet. Check back closer to race day.");
      if (p.type === "either" && p.early && p.early.length) sub.push("Or pick up early: " + p.early.map((w) => core.fmtMed(w.date) + (w.time ? ", " + w.time : "")).join(" or ") + ".");
      rows.push({ time: p.type === "not-announced" ? "—" : T(wash - 5), title: "Pick up your bib", sub, mapsMode: null });
    }
    rows.push({ time: T(wash), title: "Washroom break", sub: ["Washroom lines get long as the start gets close. We allow " + (before ? 20 : 15) + " min."], mapsMode: null });
    rows.push({ time: T(start - WARM - LINEUP), title: "Warm up", sub: ["15 min of easy running."], mapsMode: null });
    rows.push({ time: T(start - LINEUP), title: "Line up", sub: ["10 min before the start."], mapsMode: null });
    rows.push({ time: T(start), title: "Race starts", sub: [d.short + " · " + race.surface], mapsMode: null });

    let beforeRaceDay = null;
    if ((before || p.type === "either") && p.early && p.early.length) {
      beforeRaceDay = "Pick up your bib · " + p.early.map((w) => core.fmtMed(w.date) + (w.time ? ", " + w.time : "")).join(" or ") + (p.venue ? " · " + p.venue : "");
    }
    void link;
    return { stopAt, leaveTime: T(leave), leaveHeadline: "Leave at " + T(leave), arriveLine, summaryLine: summary, rows, beforeRaceDay };
  }

  // Race-day weather block text. f = forecast for this race {temp, cond, pop, wind, windDir, updated, tips[]}; null when none.
  // pop and wind may be null (the service did not give them): that part of the line is left out. tips: strings or {title, text}.
  function weatherBlock(race, d, f) {
    if (!f) return null;
    const detail = [typeof f.pop === "number" ? f.pop + "% chance of rain" : null,
      typeof f.wind === "number" && f.windDir ? "wind " + f.wind + " km/h from the " + f.windDir : null].filter(Boolean).join(" \u00b7 ");
    return { atStart: "At the " + d.start_time + " start", headline: f.temp + "\u00b0C \u00b7 " + f.cond, detail, tips: f.tips || [],
      // U's two lines (LEG-4 F10): the tips line stands alone, then the credit (its words stay exact so the licence link attaches, F9).
      updatedNote: "Forecast updated " + f.updated + ".",
      tipsNote: "Tips are our own general suggestions, not medical advice.",
      source: "Weather forecast. Data Source: Environment and Climate Change Canada." };
  }
  // States board: picked café closed at the stop time.
  const closedAtStop = (name, opensAt, stopAt) => name + " opens at " + core.fmtClock(opensAt) + ", " + (opensAt - stopAt) + " min after you'd stop. Pick another stop and click Finalize my plan again.";
  // States board: transit times open 100 days before the race.
  const TRANSIT_DAYS = 100;
  const transitOpens = (raceDate) => core.addDays(raceDate, -TRANSIT_DAYS);
  function transitText(raceDate) {
    const o = transitOpens(raceDate);
    return "Transit times open on " + core.fmtMed(o).replace(/^\w{3}, /, "") + ". Pick Drive, Bike or Walk for now, or come back then.";
  }
  // Board: "Open Sundays 8:00 AM-4:00 PM." from "Sun 8:00 AM-4:00 PM" (the weekday is the race's own).
  function openLine(hours, dateIso) {
    if (typeof hours !== "string" || !hours) return null;
    return "Open " + core.fmtFull(dateIso).split(",")[0] + "s " + hours.replace(/^\w{3} /, "") + ".";
  }
  const dirLabel = (m) => ({ drive: "Directions", bike: "Bike directions", walk: "Walking directions", transit: "Transit directions" }[m]);
  const api = { weatherBlock, closedAtStop, transitOpens, transitText, openLine, dirLabel, buildPlan, mapsUrl, validTripInput, dur, MODES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.OTR = root.OTR || {}; root.OTR.plan = api; }
})(typeof window !== "undefined" ? window : this);
