// The shared list of receipt names (shared/shared-names.ts): taking corrections in, and handing the list out. No sign-in is
// asked, so that the server can't tell whose a correction is. So little is taken, few from one address, and one address
// counts once a line in an hour. Kept in a file beside the error reports, in the order of the words, so that it doesn't say
// which came together; scripts/names.ts shows it and takes names out.
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import {
  add,
  asCorrection,
  asPrinted,
  forget,
  handedOut,
  inOrderOfWords,
  lastMonth,
  lineKey,
  type Line,
} from "../shared/shared-names.ts";
import { ERRORS_FILE } from "./errors.ts";
import { json, listOut, quota, readBody, visitor, WINDOW_MS } from "./http.ts";

export const NAMES_FILE = path.join(path.dirname(ERRORS_FILE), "names.json");
type Kept = { lines: Line[]; /** Names taken out, in lower case: not taken in again. */ never: string[] };
export const readNames = (file = NAMES_FILE): Kept => {
  if (!fs.existsSync(file)) return { lines: [], never: [] };
  const v = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Kept>;
  return { lines: v.lines ?? [], never: v.never ?? [] };
};
export function writeNames(all: Kept, file = NAMES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...all, lines: inOrderOfWords(all.lines) }), { mode: 0o600 });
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
/** Lines from one address that the language model has to read (names-model.ts), and lines asked about, read before or not. */
export const mayRead = quota(EACH, A_DAY),
  mayAsk = quota(5 * EACH, 20 * A_DAY);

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
    // Too many: the ones not seen for longest go
    if (lines.size > MAX_LINES)
      for (const l of [...lines.values()].sort((a, b) => (lastMonth(a) < lastMonth(b) ? 1 : -1)).slice(MAX_LINES))
        lines.delete(lineKey(l));
    return n > 0;
  });
  came.set(who, before);
  res.writeHead(204);
  res.end();
}

export const namesOut = listOut(NAMES_FILE, () => ({ names: handedOut(readNames().lines) }));

/** What was taken before the rules for it were what they are now goes. */
function outgrown(lines: Map<string, Line>) {
  for (const [k, l] of lines) if (!asPrinted(l)) lines.delete(k);
}
const tidyNames = () =>
  changeNames(lines => {
    const names = () => [...lines.values()].reduce((n, l) => n + l.names.length + (l.guess ? 1 : 0), 0),
      had = names();
    forget(lines, new Date());
    outgrown(lines);
    return names() < had;
  });
tidyNames();
/** Once a day too, as the privacy page says when a name goes, whether or not another comes in. */
setInterval(tidyNames, 24 * HOUR).unref();
setInterval(() => {
  const now = Date.now();
  for (const [who, all] of came) if (!all.some(c => now - c.at < HOUR)) came.delete(who);
}, WINDOW_MS).unref();
