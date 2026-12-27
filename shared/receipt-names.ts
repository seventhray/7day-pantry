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
import { elsewhere } from "./known-stores.ts";
import { digitsOf, minorOf, monthFirst, usualTax } from "./money.ts";
import type { Meant, Reader } from "./product-words.ts";
import { boughtOnce } from "./receipt-goods.ts";
import { byPrice, type Priced } from "./receipt-prices.ts";
import { plainWords, readableName } from "./receipt-words.ts";

/** What a line that was ignored is learned as, in place of an item: it starts as ignored the next time. */
export const IGNORED = "-";

export type Taught = {
  known: string[];
  /** Printed words to items. */ names?: Map<string, string>;
  /** Product numbers to items (codesOf). */ codes?: Map<string, string>;
  /** Other names, in lower case, to the item each is for. */ also?: Map<string, string>;
  /** What its items cost at its stores. */ offers?: Priced[];
  /** What other households call a line, and what a shortened word stands for (shared-names.ts). */
  shared?: {
    names: (l: { text: string; code: string }, store: string) => string[];
    word: (short: string, store: string) => string;
  };
  /** What products cost at a chain, from other households' receipts (shared-prices.ts). */
  paid?: (store: string, currency: string, weighed: boolean) => Priced[];
  /** The words of real products a line is short for (product-words.ts). */ library?: Reader;
  /** Products of the public libraries, by the number as printed (product-numbers.ts). */
  numbers?: Record<string, string>;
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
      aside: !!l.aside,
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
      ...(l.aside ? { aside: true } : {}),
    };
  });
  // The lines should add up to the subtotal, or, where there is none, to what was paid less a tax added on top; when
  // they do not, a line was missed or misread, and the phone says so.
  const sum = lines.reduce((a, l) => a + l.total, 0),
    subtotal = cents(out.subtotal),
    rounding = Math.sign(out.rounding ?? 0) * cents(Math.abs(out.rounding ?? 0)),
    off = cents(out.off),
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
    ...(off ? { off } : {}),
    sum,
    adds: !goal || Math.abs(sum - goal) <= 2 || (off > 0 && Math.abs(sum - off - goal) <= 2),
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
 * barcodes that start with a 2, which a store prints itself, with the price of what it weighed in the last digits. A
 * maker's that starts with 02 (028400694353) looks like one when its zero is gone, but its check digit is right.
 */
export const codeKeys = (code: string, store: string): string[] => {
  const own = code.replace(/^0+/, ""),
    here = (n: string) => (store ? [`${store.toLowerCase()} ${n}`] : []);
  if (code.length < 10) return [...here(own), ...(/^(?:[34]\d{3}|[89]\d{4})$/.test(own) ? [own] : [])];
  if (own.length === 11 && own.startsWith("2") && checks(own) && !own.endsWith("00000")) return [own.slice(0, -1)];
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
  const read = (c: string) =>
      parseOcr(ocr, stores, { digits: digitsOf(c), usual: usualTax(c), monthFirst: monthFirst(c) }),
    raw = read(currency);
  const other =
    currencyOf(raw.store, money) ??
    (raw.lines.length
      ? undefined
      : [...new Set(money?.values())].find(c => digitsOf(c) !== digitsOf(currency) && read(c).lines.length));
  return other && other !== currency ? { raw: read(other), currency: other } : { raw, currency };
}

/** How well a reading of a receipt holds together: whether its sums agree, then how many lines have a price. */
export function holds({ raw, currency }: { raw: RawReceipt; currency: string }): { adds: boolean; worth: number } {
  const r = composeReceipt(raw, { known: [], currency }),
    priced = r.lines.filter(l => l.total > 0).length,
    adds = r.adds && (r.total > 0 || r.subtotal > 0);
  return { adds, worth: (adds ? 1000 : 0) + (r.total > 0 ? 1 : 0) + priced - (r.lines.length - priced) / 2 };
}

/** Who says what a line is. aside: nobody has to, for it starts as ignored. */
type Way = "taught" | "item" | "price" | "list" | "number" | "words" | "model" | "";
const ENGLISH = new Set(["USD", "CAD", "GBP", "AUD", "NZD"]);
/**
 * What a line is, by the first that knows: the household, by number or words; its item of just that name; its item at
 * just this price here, if the letters fit; the shared list, by number or words; the public libraries, by number, and
 * what others paid just this for, if the letters fit, both unless the words written out are all grocery words; the
 * words written out; the server's language model. By "" when none does, and then the name is the words as printed.
 */
function naming(store: string, t: Taught) {
  const {
      known,
      names = new Map(),
      codes = new Map(),
      also = new Map(),
      shared,
      library,
      numbers,
      said,
      currency = "USD",
      paid = () => [],
    } = t,
    here = (t.offers ?? []).filter(o => o.store.toLowerCase() === store.toLowerCase()),
    minor = centsIn(currency),
    // As the household writes them: capitals never tell two items apart.
    written = new Map(known.map(n => [n.toLowerCase(), n])),
    asKnown = (n: string) => written.get(n.toLowerCase()) ?? "",
    printed = new Map(known.map(n => [textKey(n), n]));
  /** A name, and the household's item it says and nothing more ("ALMOND MLK" may be another than Milk). */
  const as = (name: string, by: "list" | "number" | "words" | "model" | "") => {
    const like = matchKnown(name.toUpperCase(), known);
    return { name, item: asKnown(name) || (like && saysOnly(name.toUpperCase(), like) ? like : ""), by };
  };
  const named = (l: RawLine): { name: string; item: string; by: Way } => {
    const told = toldOf(l, { names, codes }, store);
    if (told && told !== IGNORED) {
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
    const cost = (l.weight ? [l.perWeight] : [l.each, (l.price - l.discount) / l.qty, l.price / l.qty]).map(minor),
      same = byPrice(l.text, cost, here, library);
    if (same) return { name: asKnown(same) || same, item: asKnown(same), by: "price" };
    if (theirs[0]) return as(theirs[0], "list");
    // The words are English, so only where receipts mostly are.
    const english = (part = false) =>
        ENGLISH.has(currency) && writtenOut(l.text, store, w => shared?.word(w, store) ?? "", library, part),
      words = english(),
      product = l.code && numbers?.[l.code];
    if (product && !(words && plainWords(words))) return as(product, "number");
    const others = words && plainWords(words) ? "" : byPrice(l.text, cost, paid(store, currency, !!l.weight), library);
    if (others) return as(others, "list");
    if (words) return as(words, "words");
    const model = said?.[textKey(l.text)];
    // The words that could be read, and the others as printed: still a line to ask about.
    return model ? as(model, "model") : as(english(true) || plainName(l.text), "");
  };
  return (l: RawLine): { name: string; item: string; by: Way; aside: boolean } => {
    const n = named(l);
    return {
      ...n,
      aside:
        !n.item &&
        n.by !== "taught" &&
        (toldOf(l, { names, codes }, store) === IGNORED ||
          boughtOnce(l.text, n.by ? n.name : plainName(l.text), l.heading)),
    };
  };
}
function writtenOut(
  text: string,
  store: string,
  taught: (short: string) => string,
  library: Taught["library"],
  part = false,
): string {
  if (!library) return readableName(text, taught, undefined, part);
  const line = asPrinted(unlettered(text), library);
  let real: Map<string, Meant> | undefined;
  // No store sells another's own brand: at Sainsbury's, PUB is not Publix.
  const meant = () =>
    new Map(library.read(line).flatMap(m => (elsewhere(m.word, store) ? [] : [[m.token, m] as const])));
  const here = (w: string) => (real ??= meant()).get(w.toLowerCase());
  return readableName(
    line,
    w => taught(w) || (here(w)?.word ?? ""),
    w => {
      const m = here(w);
      return { word: m && m.sure >= 0.8 ? m.word : "", maybe: m?.maybe };
    },
    part,
  );
}
/**
 * Trader Joe's marks its fruit and vegetables: R-GRAPES, A-APPLES. Others mark food and taxes at the end: PANKOCOD F at
 * Sam's Club, GRAPES FW at H-E-B, TOFU MRJ at Canadian stores.
 */
const unlettered = (text: string) =>
  text.replace(/^[AR]-(?=\p{L}{3})|(?<=\p{L}{3}) (?:[FNT]|FW|[GH]?P?(?:MRJ|RQ))$/gu, "");
/** A line with its letters and spaces as they were meant. A word that is known here is never taken apart: COTTONELLE. */
const asPrinted = (text: string, { spelled, parted }: Reader): string =>
  spelled(text)
    // Sizes and counts that touch the word: CREAM1L, BANANASX5
    .replace(/(?<=\p{L}{3})(?=\d+(?:G|KG|ML|CL|L)\b)|(?<=\p{L}{3})(?=X\d{1,2}\b)/giu, " ")
    .replace(/(?<![\p{L}\d])[A-Za-z]{7,}(?![\p{L}\d])/gu, w => (plainWords(w) ? w : parted(w)));
/** The lines of a receipt as a library is asked about them. */
export const asRead = (raw: RawReceipt, library: Reader): string[] => [
  ...new Set(
    raw.lines.filter(l => !l.fee).flatMap(l => [l.text, unlettered(l.text)].map(text => asPrinted(text, library))),
  ),
];
/** Lines whose number may say more than is known here: nobody has named them, and not all their words are plain. */
export const numberedLines = (raw: RawReceipt, taught: Taught): RawLine[] => {
  const name = naming(raw.store, { ...taught, numbers: undefined });
  return raw.lines.filter(l => {
    if (l.fee || !l.code) return false;
    const { by, name: is, aside } = name(l);
    return !aside && (!by || (by === "words" && !plainWords(is)));
  });
};
/** The lines nothing here can name: what the server's language model may be asked about. */
export const unreadLines = (raw: RawReceipt, taught: Taught): RawLine[] => {
  const name = naming(raw.store, taught);
  return raw.lines.filter(l => {
    if (l.fee) return false;
    const { by, aside } = name(l);
    return !by && !aside;
  });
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
    if (n.aside) line.aside = true;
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
    ...(r.off ? { off: c(r.off) } : {}),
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
