// Fictional races for the hostile fixture page. Every value here is synthetic and written to be hostile:
// markup, script URLs, line breaks, odd ids. Links point only at example.org or .example/.invalid hosts.
// The journey test (journey.cases.js) checks the app renders all of it as inert text.
(function () {
  "use strict";
  // Three markup strings, each tries a different way to run code if it ever reached an HTML sink.
  const MARKUP = [
    "<img src=x onerror=window.__x=1>",
    "<script>window.__x=1</script>",
    "\"><svg onload=window.__x=1>",
  ];
  const base = (over) =>
    Object.assign(
      {
        date_start: "2027-03-07",
        date_end: null,
        location: "Exampleville, BC",
        venue: "Example Park",
        address: null,
        organizer: "Example Running Club",
        surface: "Road",
        registration_platform: "example.org",
        official_site: "https://example.org/hostile",
        registration_url: "https://example.org/hostile/register",
        source_checked: null,
        distances: [{ km: 10, name: "10K", day: "Sun, Mar 7", start_time: "8:00 AM", price: "CAD $40", status: "Open" }],
        faq: [],
      },
      over,
    );

  const races = [];

  // Markup in every text field the app can show (SR-14).
  ["a", "b", "c"].forEach((tag, i) => {
    const p = MARKUP[i];
    races.push(
      base({
        id: "hostile-markup-" + tag,
        name: "Markup " + tag + " " + p,
        date_start: "2027-02-0" + (i + 1),
        location: "Loc " + p,
        venue: "Venue " + p,
        address: "Addr " + p,
        organizer: "Org " + p,
        surface: "Surf " + p,
        registration_platform: "Plat " + p,
        source_checked: "Checked " + p,
        distances: [{ km: 10, name: "Dist " + p, day: "Day " + p, start_time: "Start " + p, price: "Price " + p, status: "Status " + p }],
      }),
    );
  });

  // Unsafe or loose link values in both link fields (SR-12).
  const URLS = [
    ["js", "javascript:window.__x=1"],
    ["js-mixed-case", "\t JaVaScRiPt:window.__x=1"],
    ["data", "data:text/html,<b>x"],
    ["vbscript", "vbscript:x"],
    ["protocol-relative", "//evil.example/"],
    ["plain-http", "http://example.org/plain"],
    ["userinfo", "https://u:p@example.org/"],
  ];
  URLS.forEach(([label, u]) => {
    races.push(base({ id: "hostile-url-" + label, name: "Link test " + label, official_site: u, registration_url: u }));
  });

  // Address that tries to add extra query parameters to the maps links.
  races.push(base({ id: "hostile-maps", name: "Maps test", address: "Example Park&daddr=evil.example#x?q=1" }));

  // Calendar file (.ics) injection through line breaks in the name and the site.
  races.push(
    base({
      id: "hostile-ics-breaks",
      name: "Breaks Run\r\nATTACH:https://evil.example/a\rX-EVIL:1\nX-EVIL-TWO:2",
      official_site: "https://example.org/b\r\nURL:https://evil.example",
    }),
  );
  // Backslash, semicolon and comma in the name; a plain https site for the DESCRIPTION check.
  races.push(base({ id: "hostile-ics-escape", name: "P\\Q;R,S", official_site: "https://example.org/desc-ok" }));
  // A script URL as the site: DESCRIPTION must not carry it.
  races.push(base({ id: "hostile-ics-desc-js", name: "Desc script test", official_site: "javascript:alert(1)" }));
  // Ids that would break the UID line or the download file name.
  races.push(base({ id: "x\r\nATTACH:evil", name: "Id with line break" }));
  races.push(base({ id: "../../evil", name: "Id with path" }));

  // Storage robustness: three distances, all with start times.
  races.push(
    base({
      id: "hostile-store",
      name: "Store test",
      distances: [
        { km: 21.1, name: "Half", day: "Sun, Mar 7", start_time: "7:30 AM", price: "CAD $90", status: "Open" },
        { km: 10, name: "10K", day: "Sun, Mar 7", start_time: "8:00 AM", price: "CAD $50", status: "Open" },
        { km: 5, name: "5K", day: "Sun, Mar 7", start_time: "8:30 AM", price: "CAD $30", status: "Open" },
      ],
    }),
  );

  // Retention: one race on Mar 7 2027 and a later one on May 2 2027.
  races.push(base({ id: "hostile-purge", name: "Purge test", date_start: "2027-03-07" }));
  races.push(
    base({
      id: "hostile-purge-later",
      name: "Purge later test",
      date_start: "2027-05-02",
      distances: [{ km: 10, name: "10K", day: "Sun, May 2", start_time: "8:00 AM", price: "CAD $40", status: "Open" }],
    }),
  );

  window.OTR_RACES = races;
})();
