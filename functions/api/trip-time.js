// POST /api/trip-time  ->  200 {"status":"ok",...} or {"status":"handoff","reason":...}. See docs/trip-time-contract.md.
import { tripTime } from "../_lib/trip.js";

export const onRequestPost = (context) => tripTime(context);
export const onRequest = (context) => tripTime(context); // any other method: 405
