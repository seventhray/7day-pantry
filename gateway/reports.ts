import { execFileSync } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { addReport } from "./errors.ts";
import { type Times, visitor, json, readBody, WINDOW_MS } from "./http.ts";

// Error reports from phones (scripts/errors.ts), and this program's own. A phone needs no sign-in for one: it may be
// the sign-in that broke. So little is taken, few from one address, and only so many a day from all.
const errorTimes: Times = new Map(),
  ERRORS_EACH = 20,
  ERRORS_A_DAY = 500,
  ERROR_MS = 3600_000;

let errorDay = "",
  errorCount = 0;

export async function errorReport(req: IncomingMessage, res: ServerResponse) {
  const who = visitor(req) ?? "",
    now = Date.now(),
    times = (errorTimes.get(who) ?? []).filter(t => now - t < ERROR_MS),
    day = new Date(now).toISOString().slice(0, 10);
  if (day !== errorDay) {
    errorDay = day;
    errorCount = 0;
  }
  if (times.length >= ERRORS_EACH || errorCount >= ERRORS_A_DAY) return json(res, 429, { error: "later" });
  times.push(now);
  errorTimes.set(who, times);
  errorCount++;
  let body: unknown;
  try {
    body = JSON.parse((await readBody(req, 16 * 1024)).toString("utf8"));
  } catch {
    return json(res, 400, { error: "bad request" });
  }
  if ((body as { kind?: string } | null)?.kind === "server" || !addReport(body))
    return json(res, 400, { error: "bad request" });
  res.writeHead(204);
  res.end();
}

setInterval(() => {
  const now = Date.now();
  for (const [who, times] of errorTimes) if (!times.some(t => now - t < ERROR_MS)) errorTimes.delete(who);
}, WINDOW_MS).unref();

let gatewayVersion = "";

try {
  gatewayVersion = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  /* not a checkout */
}

export const ownError = (e: unknown) => {
  try {
    addReport({
      kind: "server",
      message: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
      stack: e instanceof Error ? e.stack : "",
      version: gatewayVersion,
      phone: "gateway",
      doing: "",
    });
  } catch {
    /* the log has it */
  }
};
