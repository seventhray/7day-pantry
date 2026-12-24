/**
 * A receipt's lines, with what each is: put together from the rows read (receipt-ocr.ts), what the household has
 * taught, and what the text model has said so far. The server does it for a photo it reads (gateway/receipts.ts), a
 * phone for one it reads itself (web/src/scans.ts).
 */
import { apart } from "./item-match.ts";
import {
  candidates,
  matchKnown,
  oneEach,
  parseOcr,
  plainName,
  saysOnly,
  textKey,
  type RawLine,
  type RawReceipt,
  type ReadReceipt,
  type Receipt,
  type Ocr,
} from "./receipt-ocr.ts";
import { digitsOf, minorOf, usualTax } from "./money.ts";

/** What a line is said to be, by its words (textKey). taught: by the household, so it is not doubted. */
export type Said = { name: string; item: string; taught?: boolean };
export type Taught = {
  known: string[];
  /** Printed words to items. */ names?: Map<string, string>;
  /** Barcode numbers to items. */ codes?: Map<string, string>;
  /** Other names, in lower case, to the item each is for. */ also?: Map<string, string>;
  currency?: string;
};

/**
 * A barcode number as printed, digits only; a produce code padded with zeros (Walmart prints 000000004011) becomes
 * 4011.
 */
const codeOf = (c: unknown) => {
  const d = String(c ?? "").replace(/\s/g, "");
  if (!/^\d{4,14}$/.test(d)) return "";
  const plu = d.match(/^0{6,}([3-9]\d{3}|9\d{4})$/);
  return plu ? plu[1] : d;
};
const centsIn = (currency: string) => (n: unknown) => Math.max(0, minorOf(typeof n === "number" ? n : NaN, currency));
export const clean = (s: unknown, max: number) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/**
 * The model's copied numbers, turned into lines: arithmetic done here, misplaced quantity lines moved. Exported for
 * tests.
 */
export function tidy(out: ReadReceipt, items: string[], currency = "USD", { unpriced = false } = {}): Receipt {
  const cents = centsIn(currency);
  const known = new Map(items.map(n => [n.toLowerCase(), n])); // capitals never matter
  const raw = (Array.isArray(out.lines) ? out.lines : [])
    .slice(0, 120)
    .map(l => ({
      text: clean(l.text, 80),
      name: clean(l.name, 80),
      match: known.get(String(l.match ?? "").toLowerCase()) ?? "",
      price: cents(l.price),
      qty: typeof l.qty === "number" && l.qty >= 1 && l.qty < 1000 ? Math.round(l.qty) : 1,
      each: cents(l.each),
      discount: cents(l.discount),
      size: clean(l.size, 24),
      weight: clean(l.weight, 24),
      perWeight: cents(l.perWeight),
      // Only digits, as printed: 4 or 5 for produce codes, up to 14 for barcodes.
      code: codeOf(l.code),
      fee: !!l.fee,
    }))
    .filter(l => l.name && (l.price > 0 || unpriced)); // unpriced: kept, for the person to fill in
  // A quantity line explains a line price: qty × each = price. One that explains another line instead goes there.
  for (const l of raw) {
    if (l.qty < 2 || !l.each || Math.abs(l.qty * l.each - l.price) <= 1) continue;
    const home = raw.find(x => x !== l && x.qty < 2 && Math.abs(l.qty * l.each - x.price) <= 1);
    if (home) {
      home.qty = l.qty;
      home.each = l.each;
    }
    l.qty = 1;
    l.each = 0;
  }
  const lines = raw.map(l => {
    const total = Math.max(0, l.price - l.discount);
    const weighed = !!(l.weight && l.perWeight);
    // The price of one: the quantity line's, else the line price over the quantity. Weighed food keeps its price per
    // pound.
    const each = weighed ? l.perWeight : l.qty > 1 ? l.each || Math.round(l.price / l.qty) : l.price;
    return {
      text: l.text,
      name: l.name,
      match: l.match,
      qty: l.qty,
      total,
      each,
      size: l.size,
      weight: weighed ? l.weight : "",
      code: l.code,
      ...(l.discount > 0 ? { discount: Math.min(l.discount, l.price) } : {}),
      ...(l.fee ? { fee: true } : {}),
    };
  });
  // The lines should add up to the subtotal, or, where there is none, to what was paid less a tax added on top; when
  // they do not, a line was missed or misread, and the phone says so.
  const sum = lines.reduce((a, l) => a + l.total, 0),
    subtotal = cents(out.subtotal),
    rounding = Math.sign(out.rounding ?? 0) * cents(Math.abs(out.rounding ?? 0)),
    total = cents(out.total);
  const due = total - rounding; // before cash was rounded
  const taxed = out.taxed ?? (subtotal && due > subtotal + 2 ? "added" : usualTax(currency));
  // The picture model does not give the tax: what the total has over the subtotal, unless that is too much to be one.
  const tax =
    cents(out.tax) ||
    (taxed === "added" && subtotal && due > subtotal && due - subtotal < subtotal * 0.3 ? due - subtotal : 0);
  const goal =
    taxed === "added"
      ? subtotal || (total ? due - tax : 0)
      : subtotal && Math.abs(sum - subtotal) <= 2
        ? subtotal
        : (total && due) || subtotal;
  return {
    currency,
    store: clean(out.store, 60),
    date: out.date && /^\d{4}-\d{2}-\d{2}$/.test(out.date) ? out.date : "",
    total: total || -1,
    subtotal: subtotal || -1,
    tax,
    taxed,
    rounding,
    sum,
    adds: !goal || Math.abs(sum - goal) <= 2,
    lines,
  };
}

/**
 * The items to tell the model of: all, or of a long list those a line shares a word with, and the first ones, which are
 * on the list now.
 */
export const shortList = (texts: string[], known: string[]) =>
  known.length <= 150 ? known : [...new Set([...texts.flatMap(t => candidates(t, known)), ...known])].slice(0, 150);
/** The item a line is by its barcode number or its printed words, if the household has taught it. */
export const toldOf = (l: { text: string; code: string }, { names, codes }: Pick<Taught, "names" | "codes">) =>
  (l.code ? (codes?.get(l.code) ?? codes?.get(l.code.replace(/^0+/, ""))) : undefined) ??
  (names && nearly(textKey(l.text), names));
/**
 * What the words were learned as, or words one letter off: what is misread is one letter, the same way each time
 * (BANARAS for BANANAS). Never a number apart, short words, or where two items are as near.
 */
const looked = new WeakMap<Map<string, string>, Map<string, string | undefined>>();
function nearly(key: string, names: Map<string, string>): string | undefined {
  const exact = names.get(key);
  if (exact !== undefined || key.replace(/[^\p{L}]/gu, "").length < 7) return exact;
  let kept = looked.get(names);
  if (!kept) looked.set(names, (kept = new Map()));
  if (kept.has(key)) return kept.get(key);
  const digits = key.replace(/\D+/g, " ").trim(),
    items = new Set<string>();
  for (const [k, item] of names)
    if (Math.abs(k.length - key.length) <= 1 && k.replace(/\D+/g, " ").trim() === digits && apart(k, key, 1) <= 1)
      items.add(item);
  const found = items.size === 1 ? [...items][0] : undefined;
  kept.set(key, found);
  return found;
}
/**
 * The rows of a receipt, read in its store's currency: yen have no cents, dinars have three places. With nothing found,
 * the others are tried.
 */
export function readRows(
  ocr: Ocr,
  {
    stores = [],
    currency = "USD",
    money,
  }: {
    stores?: string[];
    currency?: string;
    /** Stores whose prices are in another. */ money?: ReadonlyMap<string, string>;
  },
): { raw: RawReceipt; currency: string } {
  const read = (c: string) => parseOcr(ocr, stores, { digits: digitsOf(c), usual: usualTax(c) }),
    raw = read(currency);
  const other =
    currencyOf(raw.store, money) ??
    (raw.lines.length
      ? undefined
      : [...new Set(money?.values())].find(c => digitsOf(c) !== digitsOf(currency) && read(c).lines.length));
  return other && other !== currency ? { raw: read(other), currency: other } : { raw, currency };
}

/** The receipt as far as it is known, and the lines nobody has said anything about yet. */
export function composeReceipt(
  raw: RawReceipt,
  { known, names = new Map(), codes = new Map(), also = new Map(), currency = "USD" }: Taught,
  said: ReadonlyMap<string, Said>,
): { receipt: Receipt; open: RawLine[] } {
  // As the household writes them: capitals never tell two items apart.
  const written = new Map(known.map(n => [n.toLowerCase(), n])),
    asKnown = (n: string) => written.get(n.toLowerCase()) ?? "",
    taught = new Set<RawLine>(),
    is = new Map<RawLine, { name: string; item: string }>(),
    open: RawLine[] = [];
  const lines = raw.lines.map(l => ({ ...l, name: plainName(l.text), match: "" }));
  for (const l of lines) {
    if (l.fee) continue;
    const a = said.get(textKey(l.text)),
      told = toldOf(l, { names, codes }) ?? (a?.taught ? a.item : undefined);
    if (told) {
      l.name = also.get(told.toLowerCase()) ?? told;
      l.match = asKnown(l.name);
      l.name = l.match || l.name;
      taught.add(l);
      continue;
    }
    // Words that say an item and nothing more are that item; with more, it may be another ("ALMOND MLK"), and the model
    // says.
    const own = matchKnown(l.text, known);
    if (own && saysOnly(l.text, own)) is.set(l, { name: own, item: own });
    else if (a)
      is.set(l, { name: textKey(a.name) === textKey(l.text) ? plainName(l.text) : a.name, item: asKnown(a.item) });
    else open.push(l);
  }
  // Another name for an item is the item; and an item with several names may well be several lines.
  const main = (n: string) => {
      const m = also.get(n.toLowerCase());
      return m ? asKnown(m) || m : n;
    },
    several = new Set(also.values());
  const mine = lines.filter(l => !l.fee && !taught.has(l));
  for (const l of mine) l.match = main(is.get(l)?.item ?? "");
  oneEach(lines, l => taught.has(l) || several.has(l.match));
  // Two different lines with one name would be one product: the second goes by its own words.
  const used = new Map(lines.filter(l => l.match || taught.has(l)).map(l => [(l.match || l.name).toLowerCase(), ""]));
  for (const l of mine) {
    const says = is.get(l)?.name || plainName(l.text),
      words = textKey(l.text),
      had = used.get(says.toLowerCase());
    l.name = l.match || (had !== undefined && had !== words ? plainName(l.text) : says);
    if (!l.match) used.set(l.name.toLowerCase(), words);
  }
  return { receipt: tidy({ ...raw, lines }, known, currency, { unpriced: true }), open };
}

/**
 * A receipt counted in another currency's coins: the numbers printed stay the numbers (398 is 398 yen, or 398.00
 * dollars).
 */
export function countedIn(r: Receipt, from: string, to: string): Receipt {
  const by = 10 ** (digitsOf(to) - digitsOf(from)),
    c = (n: number) => (n < 0 ? n : Math.round(n * by));
  if (by === 1) return r.currency === to ? r : { ...r, currency: to };
  return {
    ...r,
    currency: to,
    subtotal: c(r.subtotal),
    tax: c(r.tax),
    rounding: Math.round(r.rounding * by),
    total: c(r.total),
    sum: c(r.sum),
    lines: r.lines.map(l => ({
      ...l,
      total: c(l.total),
      each: c(l.each),
      ...(l.discount ? { discount: c(l.discount) } : {}),
    })),
  };
}
/** The currency of the household's store a receipt names, where it is not the household's own. */
export const currencyOf = (store: string, money?: ReadonlyMap<string, string>): string | undefined => {
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
    said = flat(store);
  return said.length < 3
    ? undefined
    : [...(money ?? [])].find(([n]) => flat(n).length >= 3 && (said.includes(flat(n)) || flat(n).includes(said)))?.[1];
};
/**
 * One receipt, whoever reads it and however its words come out: its day, total, tax and prices. "" when there is too
 * little to tell.
 */
export function receiptPrint(r: Receipt): string {
  if (!(r.total > 0) || !r.lines.length) return "";
  const s = [r.date, r.total, r.tax, ...r.lines.map(l => l.total).sort((a, b) => a - b)].join("|");
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}
