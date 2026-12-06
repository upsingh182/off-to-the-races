// Timeline test cases. Expected values are worked out by hand from the requirements,
// not copied from program output. Minutes after midnight: 7:00 AM = 420.
(function () {
  const T = window.OTR_TIMELINE;
  // Defaults as stated in the requirements (written here, not read from config.js).
  const D = { arriveBeforeStartMin: 45, corralBeforeStartMin: 10, gearCheckMin: 15, firstRaceExtraMin: 15, tripMin: 30 };
  const cases = [];
  function add(name, actual, expected) { cases.push({ name, actual, expected }); }
  function rows(opts) {
    return T.buildTimeline(Object.assign({ d: D, startSource: "organiser", arriveSource: "defaultBuffer", arriveLeadMin: 45, tripMin: 30 }, opts));
  }
  function keyAt(tl) { return tl.rows.map((r) => r.key + "@" + r.at); }

  // parseTime accepts
  add("parseTime '7:00 AM' = 420", T.parseTime("7:00 AM"), 420);
  add("parseTime '12:00 PM' (noon) = 720", T.parseTime("12:00 PM"), 720);
  add("parseTime '12:30 AM' = 30", T.parseTime("12:30 AM"), 30);
  add("parseTime '9:05 pm' = 1265", T.parseTime("9:05 pm"), 1265);
  add("parseTime '7:00 a.m.' = 420", T.parseTime("7:00 a.m."), 420);
  add("parseTime '11:59 PM' = 1439", T.parseTime("11:59 PM"), 1439);
  add("parseTime '12:00 AM' = 0 (valid to parse)", T.parseTime("12:00 AM"), 0);
  add("parseTime ' 7:00 AM ' trims", T.parseTime(" 7:00 AM "), 420);
  // parseTime rejects
  add("parseTime '13:00 PM' null", T.parseTime("13:00 PM"), null);
  add("parseTime '7:60 AM' null", T.parseTime("7:60 AM"), null);
  add("parseTime '0:30 AM' null", T.parseTime("0:30 AM"), null);
  add("parseTime '' null", T.parseTime(""), null);
  add("parseTime '7 AM' null", T.parseTime("7 AM"), null);
  add("parseTime null null", T.parseTime(null), null);
  add("parseTime undefined null", T.parseTime(undefined), null);
  add("parseTime number 420 null", T.parseTime(420), null);

  // formatTime
  add("formatTime 345 = 5:45 AM day 0", T.formatTime(345), { label: "5:45 AM", dayOffset: 0 });
  add("formatTime 0 = 12:00 AM day 0", T.formatTime(0), { label: "12:00 AM", dayOffset: 0 });
  add("formatTime 720 = 12:00 PM day 0", T.formatTime(720), { label: "12:00 PM", dayOffset: 0 });
  add("formatTime -45 = 11:15 PM previous day", T.formatTime(-45), { label: "11:15 PM", dayOffset: -1 });
  add("formatTime -1 = 11:59 PM previous day", T.formatTime(-1), { label: "11:59 PM", dayOffset: -1 });

  // arrivalLeadFromText
  add("lead 'at least 60 minutes early' = 60", T.arrivalLeadFromText("Please arrive at least 60 minutes early."), 60);
  add("lead 'At least 90 min' = 90", T.arrivalLeadFromText("At least 90 min before the gun"), 90);
  add("lead 240 allowed", T.arrivalLeadFromText("at least 240 minutes"), 240);
  add("lead 241 rejected", T.arrivalLeadFromText("at least 241 minutes"), null);
  add("lead 0 rejected", T.arrivalLeadFromText("at least 0 minutes"), null);
  add("lead 1 allowed", T.arrivalLeadFromText("at least 1 minutes"), 1);
  add("lead no phrase null", T.arrivalLeadFromText("Arrive early and have fun"), null);
  add("lead null input null", T.arrivalLeadFromText(null), null);

  // buildTimeline
  let tl = rows({ startMin: 420 });
  add("default: leave = 7:00 - 45 - 30 = 345", tl.leave, 345);
  add("default rows in time order, no gear", keyAt(tl), ["leave@345", "arrive@375", "corral@410", "start@420"]);
  tl = rows({ startMin: 420, hasGearCheck: true });
  add("gear check row = start - 25 = 395", keyAt(tl), ["leave@345", "arrive@375", "gear@395", "corral@410", "start@420"]);
  tl = rows({ startMin: 420, arriveLeadMin: 60 });
  add("organiser lead 60: leave = 420-60-30 = 330", tl.leave, 330);
  tl = rows({ startMin: 420, firstRace: true });
  add("first race adds 15: leave = 420-60-30 = 330", tl.leave, 330);
  add("first race rows", keyAt(tl), ["leave@330", "arrive@360", "corral@410", "start@420"]);
  tl = rows({ startMin: 420, firstRace: true, arriveLeadMin: T.arrivalLeadFromText("Be there at least 60 minutes early") });
  add("first race + organiser 60: leave = 420-75-30 = 315", tl.leave, 315);
  tl = rows({ startMin: 420, tripMin: 0 });
  add("zero trip: leave equals arrive", tl.leave, 375);
  tl = rows({ startMin: 420, tripMin: 90 });
  add("90 min trip: leave = 420-45-90 = 285", tl.leave, 285);
  tl = rows({ startMin: 30 });
  add("midnight crossing: leave = 30-45-30 = -45", tl.leave, -45);
  add("midnight crossing: leave shows 11:15 PM previous day", T.formatTime(tl.leave), { label: "11:15 PM", dayOffset: -1 });
  add("midnight crossing: rows in time order", keyAt(tl), ["leave@-45", "arrive@-15", "corral@20", "start@30"]);
  add("midnight crossing: arrive 11:45 PM previous day", T.formatTime(tl.rows[1].at), { label: "11:45 PM", dayOffset: -1 });
  add("midnight crossing: corral 12:20 AM same day", T.formatTime(tl.rows[2].at), { label: "12:20 AM", dayOffset: 0 });
  tl = rows({ startMin: 420, arriveLeadMin: 20, hasGearCheck: true });
  add("short lead 20: gear row sorts before arrive", keyAt(tl), ["leave@370", "gear@395", "arrive@400", "corral@410", "start@420"]);
  tl = rows({ startMin: 420, startSource: "yourEntry" });
  add("start row keeps start source", tl.rows[tl.rows.length - 1].source, "yourEntry");
  add("rows ascending by 'at'", tl.rows.every((r, i) => i === 0 || tl.rows[i - 1].at <= r.at), true);
  add("first-race note mentions extra minutes", rows({ startMin: 420, firstRace: true }).rows.find((r) => r.key === "arrive").note.indexOf("15") >= 0, true);
  add("end to end: '7:00 AM' text -> leave label 5:45 AM", T.formatTime(rows({ startMin: T.parseTime("7:00 AM") }).leave).label, "5:45 AM");
  add("end to end: '12:30 AM' -> leave 11:15 PM, -1", T.formatTime(rows({ startMin: T.parseTime("12:30 AM") }).leave), { label: "11:15 PM", dayOffset: -1 });

  // Run
  let pass = 0, fail = 0;
  const out = document.getElementById("result");
  out.textContent = "";
  const table = document.createElement("table");
  table.setAttribute("border", "1");
  const head = document.createElement("tr");
  ["#", "Result", "Case", "Expected", "Actual"].forEach((h) => { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); });
  table.appendChild(head);
  cases.forEach((c, i) => {
    const actual = c.actual;
    const ok = JSON.stringify(actual) === JSON.stringify(c.expected);
    ok ? pass++ : fail++;
    const tr = document.createElement("tr");
    [String(i + 1), ok ? "PASS" : "FAIL", c.name, JSON.stringify(c.expected), JSON.stringify(actual)].forEach((v) => {
      const td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  out.appendChild(table);
  const line = document.createElement("p");
  line.textContent = "RESULT: " + pass + " passed, " + fail + " failed";
  out.appendChild(line);
})();
