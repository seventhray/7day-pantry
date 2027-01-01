// What to call the item a pasted product link is for.
import { WORD_END } from "./letters.ts";

const SIZE = new RegExp(
  `\\s+(?:\\d[\\d.,/]*\\s*-?\\s*(?:x\\s*\\d|(?:fl\\.?\\s?oz|ounces?|oz|lbs?|pounds?|grams?|g|kg|gallons?|gal|quarts?|qt|pints?|pt|lit(?:er|re)s?|l|ml|cl|count|ct|packs?|pk|dozen|rolls?|cans?|bottles?|bars?|pods?)${WORD_END})|pack of \\d|half gallon).*$`,
  "iu",
);
const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/**
 * A product's name without its size and what follows the first comma: "Folgers Classic Roast Coffee, Medium, 40.3 oz"
 * is "Folgers Classic Roast Coffee". A brand alone is no name ("Bounty, Paper Towels"), and keeps what comes next.
 */
export function itemName(product: string): string {
  const parts = product.split(/\s*[,|]\s+|\s+[-\u2013\u2014|]\s+|\s*[([]/).filter(p => p.trim());
  let name = (parts[0] ?? "").replace(SIZE, "");
  if (parts[1] && wordsOf(name).length < 2) name = `${name} ${parts[1]}`.replace(SIZE, "");
  return name.trim().slice(0, 80).trim();
}

/** The household's items a product may be, whose every word is in its name: Milk, for "Great Value Whole Milk". */
export function itemsIn(product: string, known: string[], most = 3): string[] {
  const one = (w: string) => (w.length > 3 ? w.replace(/s$/, "") : w),
    has = new Set(wordsOf(product).map(one));
  return known
    .map(name => ({ name, words: wordsOf(name) }))
    .filter(k => k.words.length && k.words.every(w => has.has(one(w))))
    .sort((a, b) => b.words.length - a.words.length || b.name.length - a.name.length)
    .slice(0, most)
    .map(k => k.name);
}
