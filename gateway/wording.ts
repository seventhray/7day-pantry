// Better wordings for the app's translations (shared/wording.ts): taking them in. No sign-in is asked, so the server can't
// tell whose one is. They are kept in a file beside the error reports until somebody has read them, a year at most;
// scripts/wording.ts shows them and puts the good ones into the languages' files.
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { addWording, asWording, type Suggested } from "../shared/wording.ts";
import { ERRORS_FILE } from "./errors.ts";
import { json, quota, readBody } from "./http.ts";

export const WORDING_FILE = path.join(path.dirname(ERRORS_FILE), "wording.json");
export const readWordings = (file = WORDING_FILE): Suggested[] =>
  fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Suggested[]) : [];
export function writeWordings(all: Suggested[], file = WORDING_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // By language and text, so that it doesn't say which came together
  const inOrder = [...all].sort((a, b) =>
    [a.language, a.key, String(a.text)].join("\n") < [b.language, b.key, String(b.text)].join("\n") ? -1 : 1,
  );
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(inOrder), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

const MOST = 5000,
  AT_ONCE = 50,
  may = quota(120, 2000);
const month = (d = new Date()) => d.toISOString().slice(0, 7);

export async function wordingIn(req: IncomingMessage, res: ServerResponse) {
  let sent: unknown;
  try {
    sent = (JSON.parse((await readBody(req, 64 * 1024)).toString("utf8")) as { wordings?: unknown } | null)?.wordings;
  } catch {
    return json(res, 400, { error: "bad request" });
  }
  if (!Array.isArray(sent)) return json(res, 400, { error: "bad request" });
  const good = sent.slice(0, AT_ONCE).flatMap(v => asWording(v) ?? []);
  if (good.length) {
    if (!may(req, good.length)) return json(res, 429, { error: "later" });
    let all = readWordings();
    for (const w of good) all = addWording(all, w, month());
    if (all.length > MOST) all = all.sort((a, b) => (a.month < b.month ? 1 : -1)).slice(0, MOST);
    writeWordings(all);
  }
  res.writeHead(204);
  res.end();
}

/** Those nobody has read within a year go. */
function forgetOld() {
  const all = readWordings(),
    now = new Date(),
    since = month(new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth() + 1, 1))),
    left = all.filter(s => s.month >= since);
  if (left.length < all.length) writeWordings(left);
}
forgetOld();
setInterval(forgetOld, 86_400_000).unref();
