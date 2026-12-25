// The shared list of receipt names (shared/shared-names.ts): taking corrections in, and handing the list out. No sign-in is
// asked, so that the server can't tell whose a correction is. So little is taken, few from one address, and one address
// counts once a line in an hour. Kept in a file beside the error reports; scripts/names.ts shows it and takes names out.
import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { add, asCorrection, forget, handedOut, lineKey, type Line } from "../shared/shared-names.ts";
import { ERRORS_FILE } from "./errors.ts";
import { dropOldest, json, readBody, visitor, WINDOW_MS } from "./http.ts";

export const NAMES_FILE = path.join(path.dirname(ERRORS_FILE), "names.json");
type Kept = { lines: Line[]; /** Names taken out, in lower case: not taken in again. */ never: string[] };
export const readNames = (file = NAMES_FILE): Kept => {
  if (!fs.existsSync(file)) return { lines: [], never: [] };
  const v = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Kept>;
  return { lines: v.lines ?? [], never: v.never ?? [] };
};
export function writeNames(all: Kept, file = NAMES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
/** Change the list, as it is now; false: nothing has changed. */
export function changeNames(change: (lines: Map<string, Line>, never: Set<string>) => boolean) {
  const kept = readNames(),
    lines = new Map(kept.lines.map(l => [lineKey(l), l]));
  if (change(lines, new Set(kept.never))) writeNames({ lines: [...lines.values()], never: kept.never });
}

const MAX_LINES = 50_000,
  EACH = 240, // corrections from one address an hour
  A_DAY = 5000,
  AT_ONCE = 120,
  HOUR = 3600_000;
let day = "",
  today = 0;
/** What came from an address in the last hour, only here in memory. */
const came = new Map<string, { at: number; line: string }[]>();
let answer: { of: string; text: string; tag: string } | null = null;
const changedAt = () => {
  try {
    const s = fs.statSync(NAMES_FILE);
    return `${s.mtimeMs}|${s.size}`;
  } catch {
    return "";
  }
};

/** Lines from one address for the language model (names-model.ts): so many an hour, and so many a day in all. */
const asked = new Map<string, { at: number; n: number }[]>();
let askedDay = "",
  askedToday = 0;
export function mayAsk(req: IncomingMessage, n: number): boolean {
  const who = visitor(req) ?? "",
    now = Date.now(),
    date = new Date(now).toISOString().slice(0, 10),
    before = (asked.get(who) ?? []).filter(a => now - a.at < HOUR);
  if (date !== askedDay) {
    askedDay = date;
    askedToday = 0;
  }
  if (before.reduce((sum, a) => sum + a.n, 0) + n > EACH || askedToday + n > A_DAY) return false;
  askedToday += n;
  asked.set(who, [...before, { at: now, n }]);
  return true;
}

export async function namesIn(req: IncomingMessage, res: ServerResponse) {
  const who = visitor(req) ?? "",
    now = Date.now(),
    before = (came.get(who) ?? []).filter(c => now - c.at < HOUR),
    date = new Date(now).toISOString().slice(0, 10);
  if (date !== day) {
    day = date;
    today = 0;
  }
  if (before.length >= EACH || today >= A_DAY) return json(res, 429, { error: "later" });
  let sent: unknown;
  try {
    sent = (JSON.parse((await readBody(req, 64 * 1024)).toString("utf8")) as { names?: unknown } | null)?.names;
  } catch {
    return json(res, 400, { error: "bad request" });
  }
  if (!Array.isArray(sent)) return json(res, 400, { error: "bad request" });
  changeNames((lines, never) => {
    let n = 0;
    for (const v of sent.slice(0, AT_ONCE)) {
      const c = asCorrection(v);
      if (!c || never.has(c.name.toLowerCase()) || today >= A_DAY || before.length >= EACH) continue;
      const line = lineKey(c);
      today++;
      // One home counts once: at the same address, the second to say the same thing adds nothing.
      const again = who && before.some(b => b.line === line);
      before.push({ at: now, line });
      if (again) continue;
      add(lines, c, date.slice(0, 7));
      n++;
    }
    forget(lines, new Date(now));
    dropOldest(lines, MAX_LINES);
    return n > 0;
  });
  came.set(who, before);
  res.writeHead(204);
  res.end();
}

export function namesOut(req: IncomingMessage, res: ServerResponse) {
  const of = changedAt();
  if (answer?.of !== of) {
    const text = JSON.stringify({ names: handedOut(readNames().lines) });
    answer = { of, text, tag: `"${crypto.createHash("sha256").update(text).digest("hex").slice(0, 16)}"` };
  }
  const head = { etag: answer.tag, "cache-control": "no-cache" };
  if (req.headers["if-none-match"] === answer.tag) {
    res.writeHead(304, head);
    return res.end();
  }
  res.writeHead(200, { ...head, "content-type": "application/json" });
  res.end(answer.text);
}

/** Once a day too, as the privacy page says when a name goes, whether or not another comes in. */
setInterval(
  () =>
    changeNames(lines => {
      const names = () => [...lines.values()].reduce((n, l) => n + l.names.length + (l.guess ? 1 : 0), 0),
        had = names();
      forget(lines, new Date());
      return names() < had;
    }),
  24 * HOUR,
).unref();
setInterval(() => {
  const now = Date.now();
  for (const [who, all] of came) if (!all.some(c => now - c.at < HOUR)) came.delete(who);
  for (const [who, all] of asked) if (!all.some(a => now - a.at < HOUR)) asked.delete(who);
}, WINDOW_MS).unref();
