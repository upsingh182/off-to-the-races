// Browser runner for the shared timeline case table. Renders a PASS/FAIL table and
// "RESULT: N passed, M failed, K skipped" into #result (the same result line as the journey page; this
// table has no way to skip a case, so K is always 0). Same comparison as the Node test (deep equality).
(function () {
  "use strict";
  const cases = window.OTR_TIMELINE_CASES.timelineCases(window.OTR_TIMELINE);
  let pass = 0;
  let fail = 0;
  const skipped = 0;
  const out = document.getElementById("result");
  out.textContent = "";
  const table = document.createElement("table");
  table.setAttribute("border", "1");
  const head = document.createElement("tr");
  ["#", "Result", "Case", "Expected", "Actual"].forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    head.appendChild(th);
  });
  table.appendChild(head);
  cases.forEach(([name, actualFn, expected], i) => {
    let actual;
    try {
      actual = actualFn();
    } catch (e) {
      actual = "threw: " + e.message;
    }
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    ok ? pass++ : fail++;
    const tr = document.createElement("tr");
    [String(i + 1), ok ? "PASS" : "FAIL", name, JSON.stringify(expected), JSON.stringify(actual)].forEach((v) => {
      const td = document.createElement("td");
      td.textContent = v;
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  out.appendChild(table);
  const line = document.createElement("p");
  line.textContent = "RESULT: " + pass + " passed, " + fail + " failed, " + skipped + " skipped";
  out.appendChild(line);
})();
