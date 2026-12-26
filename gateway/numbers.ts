// Product numbers that the libraries (scripts/product-numbers.ts) don't have, looked up at UPCitemdb: an extra of a server.
// They are the numbers of lines that devices sent for the shared lists or for the model, so no device sends anything for
// this, and UPCitemdb hears nothing but a number, from this server. It answers 100 questions a day for free, with two
// numbers each. So one goes out every quarter of an hour, and what is found is kept: the list catches up by and by.
import fs from "node:fs";
import path from "node:path";
import { keysOf, LIBRARIES, packOf, productRow, type Numbered } from "../shared/product-numbers.ts";
import { likePhone, namesOf } from "../shared/shared-names.ts";
import { ERRORS_FILE } from "./errors.ts";
import { readNames } from "./names.ts";
import { readPrices } from "./prices.ts";
import { PRODUCTS, UPCITEMDB } from "./settings.ts";

export const NUMBERS_FILE = path.join(path.dirname(ERRORS_FILE), "numbers.json");
/** By the key of a number (keysOf): what it is, or nothing where nobody knew, and the day it was asked. */
type Kept = Record<string, { name?: string; brand?: string; day: string }>;
const EVERY_MS = 15 * 60_000,
  HOUR = 3600_000,
  AGAIN_MS = 180 * 24 * HOUR, // until a number nobody knew is asked again
  AT_ONCE = 2;

let kept: Kept | null = null;
const all = (): Kept =>
  (kept ??= fs.existsSync(NUMBERS_FILE) ? (JSON.parse(fs.readFileSync(NUMBERS_FILE, "utf8")) as Kept) : {});
function keep() {
  fs.mkdirSync(path.dirname(NUMBERS_FILE), { recursive: true });
  fs.writeFileSync(`${NUMBERS_FILE}.tmp`, JSON.stringify(all()), { mode: 0o600 });
  fs.renameSync(`${NUMBERS_FILE}.tmp`, NUMBERS_FILE);
}
export const lookedPack = (pack: string): Numbered[] =>
  UPCITEMDB
    ? Object.entries(all()).flatMap(([k, v]): Numbered[] =>
        v.name && packOf(k) === pack ? [[k, v.name, v.brand ?? ""]] : [],
      )
    : [];

/** Numbers a library has, once found there. */
const there = new Set<string>();
const inLibrary = (key: string): boolean => {
  if (there.has(key)) return true;
  const found = LIBRARIES.some(l => {
    const f = path.join(PRODUCTS, l, `${packOf(key)}.json`);
    return fs.existsSync(f) && (JSON.parse(fs.readFileSync(f, "utf8")) as Numbered[]).some(p => p[0] === key);
  });
  if (found) there.add(key);
  return found;
};
/** The numbers to ask for next, at most so many: first those of lines that have no name yet. */
export function toLookUp(most = AT_ONCE, now = Date.now()): string[] {
  const names = readNames().lines,
    unnamed = (l: (typeof names)[number]) => !namesOf(l).length,
    // Not in the order they came in: two that are asked together would often be from one receipt.
    mixed = (all: { code: string }[]) => all.map(l => l.code).sort((a, b) => (packOf(a) < packOf(b) ? -1 : 1)),
    codes = [...mixed(names.filter(unnamed)), ...mixed([...names.filter(l => !unnamed(l)), ...readPrices()])],
    out = new Set<string>();
  for (const code of codes) {
    if (likePhone(code)) continue;
    const keys = keysOf(code).filter(k => k.length < 13);
    if (keys.some(inLibrary) || keys.some(k => all()[k]?.name)) continue;
    // Whether the last digit is a check digit can't always be told: then both are asked, together.
    const open = keys.filter(k => !(now - Date.parse(all()[k]?.day ?? "") < AGAIN_MS));
    if (out.size && out.size + open.length > most) continue;
    for (const k of open) out.add(k);
    if (out.size >= most) break;
  }
  return [...out].slice(0, most);
}
/** A key as the barcode it is from, with its check digit. */
export const barcodeOf = (key: string): string => {
  const sum = [...key].reverse().reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0);
  return (key + ((10 - (sum % 10)) % 10)).padStart(12, "0");
};

let quietUntil = 0;
/** One question. How many numbers it was about; 0 when there is nothing to ask, or it has to wait. */
export async function lookUp(now = Date.now()): Promise<number> {
  if (now < quietUntil) return 0;
  const keys = toLookUp(AT_ONCE, now);
  if (!keys.length) return 0;
  const r = await fetch(`${UPCITEMDB}?upc=${keys.map(barcodeOf).join(",")}`, {
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (r?.status === 429) {
    // Asking on would only push the time back.
    const reset = Number(r.headers.get("x-ratelimit-reset")) * 1000;
    quietUntil = Math.min(now + 24 * HOUR, Math.max(now + HOUR, reset || 0));
  }
  if (r?.status === 401 || r?.status === 403) {
    // They want no more questions from here. Their terms say not to go on asking then.
    quietUntil = Infinity;
    console.error(
      `numbers: UPCitemdb refused (${r.status}). Not asked again until a restart; LIST_UPCITEMDB turns it off.`,
    );
  }
  // 404: neither is known. 400: they are no barcodes.
  if (!r || !(r.ok || r.status === 404 || r.status === 400)) return 0;
  const said = (await r.json().catch(() => null)) as { items?: unknown } | null,
    items = (Array.isArray(said?.items) ? said.items : []) as Record<string, unknown>[],
    day = new Date(now).toISOString().slice(0, 10),
    text = (v: unknown) => (typeof v === "string" ? v.replace(/[<>\p{Cc}]/gu, " ").slice(0, 200) : "");
  if (r.ok && !said) return 0;
  for (const k of keys) {
    const own = barcodeOf(k).replace(/^0+/, ""),
      it = items.find(i => [i["upc"], i["ean"]].some(v => text(v).replace(/^0+/, "") === own)),
      // Its titles have two spaces where a comma was.
      row = it && productRow(own, text(it["title"]).replace(/\s{2,}/g, ", "), text(it["brand"]));
    all()[k] = row ? { name: row[1], brand: row[2], day } : { day };
  }
  keep();
  return keys.length;
}
export function startLooking() {
  if (!UPCITEMDB) return;
  setInterval(() => void lookUp().catch(e => console.error("numbers:", e)), EVERY_MS).unref();
}
