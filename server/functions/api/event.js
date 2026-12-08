// POST /api/event  body {"event":"<fixed name>"}  ->  204, counts one event. No parameters, no identifiers.
import { handle } from "../_lib/handle.js";

export const onRequestPost = (context) => handle(context, "event");
export const onRequest = (context) => handle(context, "event"); // any other method: 405
