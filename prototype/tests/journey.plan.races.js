// Synthetic races for the planner journey page (journey.plan.html). Fictional, example.org links, start coordinates rounded to 2 decimals.
// 2026-12-13: inside the saved city forecast's window (Dec 9 to Dec 15). 2026-12-16: one day past it. 2027-04-18: more than 100 days after the pinned test day.
window.OTR_RACES_SAVED_ON = "2026-12-08";
window.OTR_RACES = [
 {
  "id": "fixture-window-run-2026",
  "name": "Fixture Window Run",
  "date": "2026-12-13",
  "city": "Central Saanich",
  "province": "BC",
  "location": "Saanich Fairground",
  "surface": "Road",
  "registration_url": "https://example.org/register",
  "bag_check": null,
  "transport": "On-site parking; arrive 45-90 min early",
  "pickup": {
   "type": "not-announced",
   "at_start": true,
   "venue": null,
   "race_day_time": null,
   "early": []
  },
  "distances": [
   {
    "key": "8K",
    "label": "8K",
    "short": "8K",
    "km": 8,
    "start_time": "11:30 AM",
    "price": "$40",
    "status": "Open",
    "pickup": {
     "type": "not-announced",
     "at_start": true,
     "venue": null,
     "race_day_time": null,
     "early": []
    }
   }
  ],
  "organizer": {
   "name": "Example Running Club",
   "host": "example.org"
  },
  "start_coords": {
   "lat": 48.58,
   "lng": -123.44,
   "osm": "Synthetic test start area",
   "precision": "place"
  }
 },
 {
  "id": "fixture-edge-run-2026",
  "name": "Fixture Edge Run",
  "date": "2026-12-16",
  "city": "Central Saanich",
  "province": "BC",
  "location": "Saanich Fairground",
  "surface": "Road",
  "registration_url": "https://example.org/register",
  "bag_check": null,
  "transport": "On-site parking; arrive 45-90 min early",
  "pickup": {
   "type": "not-announced",
   "at_start": true,
   "venue": null,
   "race_day_time": null,
   "early": []
  },
  "distances": [
   {
    "key": "8K",
    "label": "8K",
    "short": "8K",
    "km": 8,
    "start_time": "11:30 AM",
    "price": "$40",
    "status": "Open",
    "pickup": {
     "type": "not-announced",
     "at_start": true,
     "venue": null,
     "race_day_time": null,
     "early": []
    }
   }
  ],
  "organizer": {
   "name": "Example Running Club",
   "host": "example.org"
  },
  "start_coords": {
   "lat": 48.58,
   "lng": -123.44,
   "osm": "Synthetic test start area",
   "precision": "place"
  }
 },
 {
  "id": "fixture-far-run-2027",
  "name": "Fixture Far Run",
  "date": "2027-04-18",
  "city": "Central Saanich",
  "province": "BC",
  "location": "Saanich Fairground",
  "surface": "Road",
  "registration_url": "https://example.org/register",
  "bag_check": null,
  "transport": "On-site parking; arrive 45-90 min early",
  "pickup": {
   "type": "not-announced",
   "at_start": true,
   "venue": null,
   "race_day_time": null,
   "early": []
  },
  "distances": [
   {
    "key": "8K",
    "label": "8K",
    "short": "8K",
    "km": 8,
    "start_time": "11:30 AM",
    "price": "$40",
    "status": "Open",
    "pickup": {
     "type": "not-announced",
     "at_start": true,
     "venue": null,
     "race_day_time": null,
     "early": []
    }
   }
  ],
  "organizer": {
   "name": "Example Running Club",
   "host": "example.org"
  },
  "start_coords": {
   "lat": 48.58,
   "lng": -123.44,
   "osm": "Synthetic test start area",
   "precision": "place"
  }
 }
];
// No start time announced (States board "start time not announced"): the planner must not build a timeline for it.
window.OTR_RACES.push(Object.assign(JSON.parse(JSON.stringify(window.OTR_RACES[0])), { id: "fixture-nostart-run-2026", name: "Fixture No Start Run" }));
window.OTR_RACES[window.OTR_RACES.length - 1].distances[0].start_time = null;
// No start area (the race has no coordinates): the planner offers no trip times and no cafes, only the one line.
window.OTR_RACES.push(Object.assign(JSON.parse(JSON.stringify(window.OTR_RACES[0])), { id: "fixture-nocoords-run-2026", name: "Fixture No Coords Run" }));
delete window.OTR_RACES[window.OTR_RACES.length - 1].start_coords;
