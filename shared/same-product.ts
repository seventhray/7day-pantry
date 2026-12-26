/**
 * Whether two ways to write a product at a store are one product: what a receipt prints for it, and the name on the
 * store's own page. BJ's prints BJLIQDISH100 for Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.
 */
import { abbreviates } from "./item-words.ts";
import { codeKeys } from "./receipt-names.ts";
import { baseOf, printedOf, unlike, type Pack, type Size } from "./sizes.ts";

/** One product number, though one is printed with its check digit or zeros and the other without. */
export const sameCode = (a: string, b: string, store = "") => {
  const mine = new Set([a, ...codeKeys(a, store)]);
  return [b, ...codeKeys(b, store)].some(k => mine.has(k));
};

/** Two barcodes, and not of one product. A store's own number beside a barcode says nothing. */
export const otherBarcode = (a: string, b: string, store = "") =>
  [a, b].every(c => /^\d{11,14}$/.test(c)) && !sameCode(a, b, store);

export type Sized = { sizeQty: number; sizeUnit: string; pack?: Pack | null };
/** Whether two measures are one, or null when they don't compare, as 12 ct and 50 oz. */
function equal(a: Size, b: Size): boolean | null {
  const [m, n] = [baseOf(a), baseOf(b)];
  if (!m || !n || m.family !== n.family || unlike(a, b)) return null;
  // An ounce is 28.3 g on one label and 28.35 on another
  return Math.abs(m.amount - n.amount) <= (m.family === "oz" ? Math.max(m.amount, n.amount) * 0.01 : 0);
}
/**
 * Whether two sizes are of one package. "unknown": one has none, or they don't compare. "maybe": one is what each piece
 * in the other has, so 12 oz can be the pack of twelve cans or a single can. What was paid for one size is never the
 * price of another, so nothing is put together by itself after "maybe" or "no".
 */
export function sizesAgree(a: Sized, b: Sized): "yes" | "maybe" | "no" | "unknown" {
  const [x, y] = [a, b].map(s => ({ qty: s.sizeQty, unit: s.sizeUnit })) as [Size, Size],
    whole = equal(x, y);
  if (whole) return "yes";
  if (a.pack && b.pack) {
    if (a.pack.count !== b.pack.count) return "no";
    const each = equal(printedOf(x, a.pack), printedOf(y, b.pack));
    return each ? "yes" : each === null ? "unknown" : "no";
  }
  const pack = a.pack ?? b.pack;
  if (pack) {
    const [packed, other] = a.pack ? [x, y] : [y, x],
      count = equal({ qty: pack.count, unit: "ct" }, other);
    if (count !== null) return count ? "yes" : "no";
    if (equal(printedOf(packed, pack), other)) return "maybe";
  }
  return whole === null ? "unknown" : "no";
}

const SMALL = /^(?:THE|AND|OF|WITH|FOR|IN|OZ|FL|LBS?|CT|PK|PACK|COUNT|EACH|EA|GAL|QT|ML|KG?|G|L)$/;
/**
 * Every part of the printed words is in the product's name: a word, the start of one or one shortened, the first letters
 * of several, or its number. That takes two of its words at least, or a word and the number, and no number it hasn't.
 */
export function sameProduct(printed: string, name: string, size: { qty: number } | null = null): boolean {
  const clean = (s: string) => s.toUpperCase().replace(/['’]/g, "").normalize("NFD").replace(/\p{M}/gu, ""),
    parts = clean(printed).match(/[A-Z]+|\d+(?:\.\d+)?/g) ?? [],
    words = (clean(name).match(/[A-Z]+/g) ?? []).filter(w => !SMALL.test(w)),
    numbers = new Set([...(clean(name).match(/\d+(?:\.\d+)?/g) ?? []), ...(size?.qty ? [String(size.qty)] : [])]);
  const said = new Set<string>();
  let number = false;
  for (const part of parts) {
    if (/\d/.test(part)) {
      if (!numbers.has(part)) return false;
      number = true;
    } else if (!SMALL.test(part)) {
      const found = apart(part, words);
      if (!found) return false;
      for (const w of found) said.add(w);
    }
  }
  return said.size >= (number ? 1 : 2);
}
/** The words that letters printed as one stand for, or null when some of them stand for none. */
function apart(letters: string, words: string[]): string[] | null {
  const ways: (string[] | null)[] = [[]];
  for (let end = 1; end <= letters.length; end++) {
    ways[end] = null;
    for (let from = 0; from < end; from++) {
      const before = ways[from],
        found = before && standsFor(letters.slice(from, end), words);
      if (found && (!ways[end] || before.length + found.length < ways[end]!.length)) ways[end] = [...before, ...found];
    }
  }
  return ways[letters.length] ?? null;
}
function standsFor(piece: string, words: string[]): string[] | null {
  if (piece.length > 2) {
    const word = words.find(w => w === piece) ?? words.find(w => w.startsWith(piece) || abbreviates(piece, w));
    if (word) return [word];
  }
  if (piece.length < 2) return null;
  for (let i = 0; i + piece.length <= words.length; i++)
    if ([...piece].every((c, j) => words[i + j]![0] === c)) return words.slice(i, i + piece.length);
  return null;
}
