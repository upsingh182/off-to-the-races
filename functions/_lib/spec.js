// The fixed lists and caps for /api/report and /api/event. A pure JSON literal, so tests and the client config
// can read it. Keep the lists equal to OTR_CONFIG.usage in prototype/config.js (a test checks this).
export const SPEC = {
  "events": [
    "site_open", "race_open", "search_text_used", "search_postal_used", "postal_no_match", "filter_surface_used",
    "plan_shown", "calendar_download", "directions_open", "organiser_link_click", "registration_link_click",
    "report_opened", "plans_cleared"
  ],
  "choices": ["date", "start_time", "distance", "start_area", "registration_link", "organiser_link", "surface"],
  "maxBodyBytes": 256,
  "caps": { "report": 10, "event": 5000 }
};
