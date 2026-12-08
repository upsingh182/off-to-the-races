// POST /api/report  body {"race":"<published id>","choice":"<fixed choice>"}  ->  204, counts one report.
import { handle } from "../_lib/handle.js";

export const onRequestPost = (context) => handle(context, "report");
export const onRequest = (context) => handle(context, "report"); // any other method: 405
