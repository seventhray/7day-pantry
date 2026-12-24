import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { LINK_RE, DAYS_BACK, type CalendarMeal, mealsCalendar } from "../shared/calendar.ts";
import { sql } from "./database.ts";
import { type Times, visitor, WINDOW_MS, deny } from "./http.ts";

// The meal plan for calendar apps: GET /calendar/<secret>.ics. The secret is the only key, so an unknown one and one
// taken away get the same answer. Calendar services fetch it from their own servers, now and then, for many people from
// one address; the limit is only there to stop a loop.
const calendarTimes: Times = new Map(),
  CALENDAR_LIMIT = 300;

export async function calendar(req: IncomingMessage, res: ServerResponse, token: string) {
  const who = visitor(req) ?? "",
    now = Date.now(),
    times = (calendarTimes.get(who) ?? []).filter(t => now - t < WINDOW_MS);
  if (times.length >= CALENDAR_LIMIT) {
    res.writeHead(429, { "content-type": "text/plain", "retry-after": "60" });
    return res.end("Too many requests. Try again in a minute.");
  }
  times.push(now);
  calendarTimes.set(who, times);
  const [link] = LINK_RE.test(token)
    ? await sql(`SELECT household_id FROM calendar_link WHERE token = '${token}'`)
    : [];
  if (!link) return deny(res);
  const from = new Date(now - DAYS_BACK * 86_400_000).toISOString().slice(0, 10);
  const hh = String(link[0]).replace(/\D/g, ""),
    [plan] = await sql(`SELECT meals FROM sealed_plan WHERE household_id = ${hh}`);
  // An encrypted household's phones hand in the days and names while the link is on (docs/ENCRYPTION.md).
  const meals: CalendarMeal[] = plan
    ? (JSON.parse(String(plan[0])) as CalendarMeal[]).filter(m => m.day >= from)
    : (await sql(`SELECT uid, day, text, at FROM meal WHERE household_id = ${hh} AND day >= '${from}'`)).map(
        ([uid, day, text, at]) => ({ uid: String(uid), day: String(day), text: String(text), at: Number(at) }),
      );
  const body = mealsCalendar(
    meals.map(m => ({ uid: String(m.uid), day: String(m.day), text: String(m.text), at: Number(m.at) || 0 })),
    "7day Pantry meals",
  );
  const tag = `"${crypto.createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  const head = {
    etag: tag,
    "cache-control": "private, max-age=300",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
  };
  if (req.headers["if-none-match"] === tag) {
    res.writeHead(304, head);
    return res.end();
  }
  res.writeHead(200, {
    ...head,
    "content-type": "text/calendar; charset=utf-8",
    "content-disposition": 'inline; filename="meals.ics"',
    "content-length": Buffer.byteLength(body),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

setInterval(() => {
  const now = Date.now();
  for (const [who, times] of calendarTimes) if (!times.some(t => now - t < WINDOW_MS)) calendarTimes.delete(who);
}, WINDOW_MS).unref();
