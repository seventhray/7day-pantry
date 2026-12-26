/**
 * Whether two ways to write a product at a store are one product: what a receipt prints for it, and the name on the
 * store's own page. BJ's prints BJLIQDISH100 for Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.
 */
import { abbreviates } from "./item-words.ts";
import { codeKeys } from "./receipt-names.ts";

/** One product number, though one is printed with its check digit or zeros and the other without. */
export const sameCode = (a: string, b: string, store = "") => {
  const mine = new Set([a, ...codeKeys(a, store)]);
  return [b, ...codeKeys(b, store)].some(k => mine.has(k));
};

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
