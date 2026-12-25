/**
 * A receipt's lines, with what each is: put together from the rows read (receipt-ocr.ts), what the household has
 * taught, and the shared list of names. The server does it for a photo it reads (gateway/receipts.ts), a
 * phone for one it reads itself (web/src/scans.ts).
 */
import { apart } from "./item-match.ts";
import {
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
import { readableName } from "./receipt-words.ts";

export type Taught = {
  known: string[];
  /** Printed words to items. */ names?: Map<string, string>;
  /** Product numbers to items (codesOf). */ codes?: Map<string, string>;
  /** Other names, in lower case, to the item each is for. */ also?: Map<string, string>;
  /** What other households call a line, and what a shortened word stands for (shared-names.ts). */
  shared?: {
    names: (l: { text: string; code: string }, store: string) => string[];
    word: (short: string, store: string) => string;
  };
  /** What the server's language model said, by the printed words (textKey). */ said?: Record<string, string>;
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

/** Whether a number ends in the check digit of a barcode (UPC, EAN). */
const checks = (d: string) => [...d].reverse().reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;
/**
 * What a product's number is looked up by: first as this store's own, then as one that is the same everywhere. That is a
 * produce code, or a barcode, however it is printed: Walmart puts a zero more in front and leaves out the check digit, so
 * 078742351865 is 007874235186 there, and BJ's leaves out the zeros too. Whether a check digit is there can't be told
 * for sure, so both are looked up. Any other number is the store's own, and another product's at the next store; so are
 * barcodes that start with a 2, which a store prints itself, with the price of what it weighed in the last digits.
 */
export const codeKeys = (code: string, store: string): string[] => {
  const own = code.replace(/^0+/, ""),
    here = (n: string) => (store ? [`${store.toLowerCase()} ${n}`] : []);
  if (code.length < 10) return [...here(own), ...(/^(?:[34]\d{3}|[89]\d{4})$/.test(own) ? [own] : [])];
  if (own.length > 10 && own.startsWith("2")) return here(own.slice(0, own.length > 12 ? 7 : 6));
  return checks(code) ? [own.slice(0, -1), own] : [own];
};
/** The product numbers of the household's offers, each with its store's name and its item. */
export function codesOf(offers: Iterable<{ code: string; store: string; item: string }>): Map<string, string> {
  const codes = new Map<string, string>();
  for (const o of offers) if (o.code) for (const k of codeKeys(o.code, o.store)) codes.set(k, o.item);
  return codes;
}
/** The item a line is by its product number or its printed words, if the household has taught it. */
export function toldOf(
  l: { text: string; code: string },
  { names, codes }: Pick<Taught, "names" | "codes">,
  store = "",
): string | undefined {
  for (const k of l.code ? codeKeys(l.code, store) : []) if (codes?.has(k)) return codes.get(k);
  return names && nearly(textKey(l.text), names);
}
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

const ENGLISH = new Set(["USD", "CAD", "GBP", "AUD", "NZD"]);
/**
 * What a line is, by the first that knows: the household, by number or words; its item of just that name; the shared list,
 * by number or words; the item the words are short for; the words written out; the server's language model. By "" when
 * none does, and then the name is the words as printed.
 */
function naming(store: string, t: Taught) {
  const { known, names = new Map(), codes = new Map(), also = new Map(), shared, said, currency = "USD" } = t,
    // As the household writes them: capitals never tell two items apart.
    written = new Map(known.map(n => [n.toLowerCase(), n])),
    asKnown = (n: string) => written.get(n.toLowerCase()) ?? "",
    printed = new Map(known.map(n => [textKey(n), n]));
  /** A name, and the household's item it says and nothing more ("ALMOND MLK" may be another than Milk). */
  const as = (name: string, by: "list" | "words" | "model" | "") => {
    const like = matchKnown(name.toUpperCase(), known);
    return { name, item: asKnown(name) || (like && saysOnly(name.toUpperCase(), like) ? like : ""), by };
  };
  return (l: RawLine): { name: string; item: string; by: "taught" | "item" | "list" | "words" | "model" | "" } => {
    const told = toldOf(l, { names, codes }, store);
    if (told) {
      const name = also.get(told.toLowerCase()) ?? told,
        item = asKnown(name);
      return { name: item || name, item, by: "taught" };
    }
    const exact = printed.get(textKey(l.text));
    if (exact) return { name: exact, item: exact, by: "item" };
    const theirs = shared?.names(l, store) ?? [],
      mine = theirs.map(n => as(n, "list")).find(n => n.item);
    if (mine) return mine;
    const own = matchKnown(l.text, known);
    if (own && saysOnly(l.text, own)) return { name: own, item: own, by: "item" };
    if (theirs[0]) return as(theirs[0], "list");
    // The words are English, so only where receipts mostly are.
    const words = ENGLISH.has(currency) && readableName(l.text, w => shared?.word(w, store) ?? "");
    if (words) return as(words, "words");
    const model = said?.[textKey(l.text)];
    return model ? as(model, "model") : as(plainName(l.text), "");
  };
}
/** The lines nothing here can name: what the server's language model may be asked about. */
export const unreadLines = (raw: RawReceipt, taught: Taught): RawLine[] => {
  const name = naming(raw.store, taught);
  return raw.lines.filter(l => !l.fee && !name(l).by);
};
/** A receipt with a name on every line, and the household's item where that is known. */
export function composeReceipt(raw: RawReceipt, t: Taught): Receipt {
  const { known, also = new Map<string, string>(), currency = "USD" } = t,
    asKnown = (n: string) => known.find(k => k.toLowerCase() === n.toLowerCase()) ?? "",
    name = naming(raw.store, t),
    is = new Map<RawLine, ReturnType<typeof name>>(),
    taught = new Set<RawLine>();
  const lines = raw.lines.map(l => {
    const n = name(l),
      line = { ...l, name: n.name, match: "" };
    if (l.fee) return line;
    if (n.by === "taught") {
      line.match = n.item;
      taught.add(line);
    } else is.set(line, n);
    return line;
  });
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
    const says = is.get(l)!.name,
      words = textKey(l.text),
      had = used.get(says.toLowerCase());
    l.name = l.match || (had !== undefined && had !== words ? plainName(l.text) : says);
    if (!l.match) used.set(l.name.toLowerCase(), words);
  }
  return tidy({ ...raw, lines }, known, currency, { unpriced: true });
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
