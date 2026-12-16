// The one Google Places (New) Nearby Search request for the box "Fuel Up. (Coffee / Breakfast)" (Legal: legal-places-cafes-refresh-2026-12-15).
// Everything that decides what leaves our server is a constant here, with a test that pins it exactly:
//   C11  FIELD_MASK is a fixed list, never "*". No rating, review, photo, summary, serves* or other Atmosphere field (those move the
//        call to a dearer SKU and add display duties). Opening hours put the call in the Enterprise SKU: that is the price we budget for.
//   C10  the body holds only the race's start coordinate (from RACE_COORDS), a radius, the types, the ranking and the result count.
//        The headers hold only the content type, the key and the field mask. Nothing about the visitor is ever added.
//   C5   rankPreference DISTANCE and a fixed maxResultCount; the answer is shown whole and in Google's order.
//   C8   exactly one call per accepted tap: the mask is never split across calls.
export const NEARBY_URL = "https://places.googleapis.com/v1/places:searchNearby";

// Pending the owner's OK. One constant. No restaurant (dinner places), no bars (Legal section 4).
export const CAFE_TYPES = ["cafe", "coffee_shop", "bakery", "breakfast_restaurant", "brunch_restaurant", "bagel_shop", "donut_shop"];

// The owner decides the words. One constant, read by the page and a test. Never "best" or "recommended" (Legal section 4, item 4).
export const BOX_TITLE = "Fuel Up. (Coffee / Breakfast)";

// S1 (Legal, Dec 15 round 2): places.id joins the mask. It is in the IDs Only group, so the call stays in the SKU it is already in. Place IDs are the one
// Places value Google lets us keep, and the only one that may travel to Routes or into a Google Maps link. places.location stays out: no coordinates ever.
export const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.googleMapsUri",
  "places.regularOpeningHours",
  "places.currentOpeningHours",
  "places.attributions",
].join(",");

// The form of a place ID (S2): letters, digits, "_" and "-", 8 to 200 characters. Read by the answer reader, and the trip Function checks the same form.
export const PLACE_ID = /^[A-Za-z0-9_-]{8,200}$/;

export const RADIUS_METERS = 1000;
export const MAX_RESULTS = 8; // Legal C5: a fixed count of 20 or fewer, 5 to 10 suggested
export const TIMEOUT_MS = 8000; // Legal C25: 10 seconds at most, and no retry

// Daily caps (Legal section 3: 1,000 free Enterprise calls a month, so 25 a day keeps a 31-day month at 775).
// Constants the owner can change; FinOps numbers, not legal rules.
export const CAFE_CAPS = { cafe_all: 25, cafe_visitor: 3 };

// Returns { url, init } for fetch. The key is passed in and is never stored here.
export function buildNearbyRequest(key, center) {
  const body = {
    includedTypes: CAFE_TYPES.slice(),
    maxResultCount: MAX_RESULTS,
    rankPreference: "DISTANCE",
    locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: RADIUS_METERS } },
  };
  return {
    url: NEARBY_URL,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELD_MASK },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  };
}
