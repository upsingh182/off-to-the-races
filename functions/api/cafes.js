// POST /api/cafes  ->  200 {"status":"check"} | {"status":"ok","places":[...]} | {"status":"handoff","reason":...}. See docs/cafes-contract.md.
import { cafes } from "../_lib/cafes.js";

export const onRequestPost = (context) => cafes(context);
export const onRequest = (context) => cafes(context); // any other method: 405
