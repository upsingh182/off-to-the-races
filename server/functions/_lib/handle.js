// Shared request handling for /api/report and /api/event. Every check runs against a fixed list; nothing from the
// request is echoed, stored beyond an allowlisted value, or logged. The only request fields read are Origin,
// Sec-Fetch-Site, Content-Type and Content-Length, plus the method, the URL and the body.
import { SPEC } from "./spec.js";
import { RACE_IDS } from "./race-ids.js";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};
const RACE_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;
const RACES = new Set(RACE_IDS);

// One capped write per request. The count stops rising at the cap (WHERE n < cap) and nothing tells the caller.
const SQL = "INSERT INTO counts (kind, name, race, day, n) VALUES (?, ?, ?, strftime('%Y-%m-%d', 'now'), 1) ON CONFLICT (kind, name, race, day) DO UPDATE SET n = n + 1 WHERE n < ?";

function reply(status, extra) {
  return new Response(null, { status, headers: Object.assign({}, HEADERS, extra || {}) });
}

// Reads the body up to the cap. Returns the text, "big" when it is over the cap, or null when empty or not UTF-8.
async function readBody(request, cap) {
  const stream = request.body;
  if (!stream) return null;
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > cap) {
      try {
        await reader.cancel();
      } catch (e) {
        // the body is being refused anyway
      }
      return "big";
    }
    chunks.push(part.value);
  }
  if (total === 0) return null;
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(all);
  } catch (e) {
    return null;
  }
}

// kind is "report" or "event". Returns a Response.
export async function handle(context, kind) {
  const request = context.request;
  if (request.method !== "POST") return reply(405, { Allow: "POST" });
  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return reply(400);
  }
  if (request.headers.get("origin") !== url.origin) return reply(403);
  if (request.headers.get("sec-fetch-site") !== "same-origin") return reply(403);
  if (url.search !== "" || url.hash !== "") return reply(400);
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return reply(415);
  const cap = SPEC.maxBodyBytes;
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^[0-9]{1,9}$/.test(declared)) return reply(400);
    if (Number(declared) > cap) return reply(413);
  }
  let text;
  try {
    text = await readBody(request, cap);
  } catch (e) {
    return reply(400);
  }
  if (text === "big") return reply(413);
  if (text === null) return reply(400);

  // Exact keys, each once. Escapes are refused so a key cannot hide a duplicate; the values are checked below.
  const keys = kind === "report" ? ["race", "choice"] : ["event"];
  if (text.indexOf("\\") !== -1) return reply(400);
  for (const k of keys) {
    if (text.split('"' + k + '"').length !== 2) return reply(400);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return reply(400);
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return reply(400);
  const have = Object.keys(body);
  if (have.length !== keys.length || !keys.every((k) => have.indexOf(k) !== -1)) return reply(400);
  if (!keys.every((k) => typeof body[k] === "string")) return reply(400);

  let name;
  let race = "";
  let limit;
  if (kind === "report") {
    if (!RACE_OK.test(body.race) || !RACES.has(body.race)) return reply(400);
    if (SPEC.choices.indexOf(body.choice) === -1) return reply(400);
    name = body.choice;
    race = body.race;
    limit = SPEC.caps.report;
  } else {
    if (SPEC.events.indexOf(body.event) === -1) return reply(400);
    name = body.event;
    limit = SPEC.caps.event;
  }

  const db = context.env && context.env.DB;
  if (!db) return reply(503); // kill switch: no D1 binding, no counting (checked last, so a bad request is refused first)
  try {
    await db.prepare(SQL).bind(kind, name, race, limit).run();
  } catch (e) {
    return reply(503);
  }
  return reply(204); // the same answer whether the count rose or the cap was reached
}
