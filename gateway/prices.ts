// The shared list of prices (shared/shared-prices.ts): taking lines in, one to a request, and handing the list out. No
// sign-in is asked, so the server can't tell whose a line is. The file is in the order of the words, and lines go into
// it a few seconds after they came: it doesn't say which came together. scripts/prices.ts shows it.
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { inOrderOfWords, lineKey } from "../shared/shared-names.ts";
import {
  addPrice,
  asPriced,
  forgetPrices,
  pricesOut,
  type PricedLine,
  type PriceLine,
} from "../shared/shared-prices.ts";
import { ERRORS_FILE } from "./errors.ts";
import { json, listOut, quota, readBody, visitor, WINDOW_MS } from "./http.ts";
import { readNames } from "./names.ts";

export const PRICES_FILE = path.join(path.dirname(ERRORS_FILE), "prices.json");
export const readPrices = (file = PRICES_FILE): PriceLine[] =>
  fs.existsSync(file) ? ((JSON.parse(fs.readFileSync(file, "utf8")) as { lines?: PriceLine[] }).lines ?? []) : [];
export function writePrices(lines: Iterable<PriceLine>, file = PRICES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ lines: inOrderOfWords(lines) }), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

const MAX_LINES = 50_000,
  HOUR = 3600_000,
  SOON = 3000,
  mayAdd = quota(600, 20_000);
let waiting: PricedLine[] = [],
  timer: NodeJS.Timeout | undefined;
/** What came from an address in the last hour, only here in memory: one home counts once a line. */
const came = new Map<string, Map<string, number>>();

function keep() {
  timer = undefined;
  const fresh = waiting,
    never = new Set(readNames().never),
    lines = new Map(readPrices().map(l => [lineKey(l), l]));
  waiting = [];
  for (const p of fresh) if (!never.has(p.name.toLowerCase())) addPrice(lines, p);
  forgetPrices(lines, new Date());
  // Too many: the ones not seen for longest go
  const last = (l: PriceLine) => l.prices[0]?.month ?? "",
    all = [...lines.values()];
  writePrices(all.length > MAX_LINES ? all.sort((a, b) => (last(a) < last(b) ? 1 : -1)).slice(0, MAX_LINES) : all);
}

export async function priceIn(req: IncomingMessage, res: ServerResponse) {
  if (!mayAdd(req)) return json(res, 429, { error: "later" });
  let sent: PricedLine | null;
  try {
    sent = asPriced((JSON.parse((await readBody(req, 2048)).toString("utf8")) as { price?: unknown } | null)?.price);
  } catch {
    sent = null;
  }
  if (!sent) return json(res, 400, { error: "bad request" });
  const who = visitor(req) ?? "",
    now = Date.now(),
    same = `${lineKey(sent)}\n${sent.cents}`,
    mine = came.get(who) ?? new Map<string, number>();
  if (!who || now - (mine.get(same) ?? -HOUR) >= HOUR) {
    came.set(who, mine.set(same, now));
    waiting.push(sent);
    timer ??= setTimeout(() => {
      try {
        keep();
      } catch (e) {
        console.error("prices:", e instanceof Error ? e.message : e);
      }
    }, SOON);
  }
  res.writeHead(204);
  res.end();
}

export const pricesList = listOut(PRICES_FILE, () => ({ prices: pricesOut(readPrices()) }));

/** Once a day too, as the privacy page says when a price goes, whether or not another comes in. */
setInterval(() => {
  if (fs.existsSync(PRICES_FILE)) keep();
}, 24 * HOUR).unref();
setInterval(() => {
  const now = Date.now();
  for (const [who, mine] of came) {
    for (const [k, at] of mine) if (now - at >= HOUR) mine.delete(k);
    if (!mine.size) came.delete(who);
  }
}, WINDOW_MS).unref();
