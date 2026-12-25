/**
 * An item by its price: a line that costs exactly what one of the household's products costs at this store, and whose
 * letters fit that product, is that product. Neither says enough alone: many things cost 3.99, and many words fit CHS.
 */
import { letters, oneOf, tokensOf, type Reader } from "./product-words.ts";

/** What an item costs at a store. */
export type Priced = { store: string; item: string; /** What it is called there. */ product: string; cents: number };

const MISS = -4.5, // a printed word that nothing in the name explains
  LEAST = -1, // for a printed word, taken over all of them
  SPARE = 0.05; // for a word of the name that isn't printed: only to tell two apart

/** Of stores' own brands: on hundreds of their products, so they tell none apart. */
const BRANDS = new Set(
  "great value equate kirkland signature members mark market pantry good gather favorite day simply nature specially selected bowl basket".split(
    " ",
  ),
);

/** How well a name explains the printed words, or null when it leaves too much open. */
function explains(tokens: { t: string; word: string }[], name: string): number | null {
  const words = tokensOf(name),
    used = new Set<string>();
  let sum = 0;
  for (const { t, word } of tokens) {
    let best = MISS,
      its = "";
    for (const w of words) {
      const fit = word && oneOf(w) === word ? 0 : letters(t, w);
      if (fit !== null && fit > best) [best, its] = [fit, w];
    }
    if (its && !BRANDS.has(its)) used.add(its);
    sum += best;
  }
  const spare = new Set(words.filter(w => !BRANDS.has(w))).size - used.size;
  // One short word of a longer name is too little to go by: MILK, for almond milk.
  if (sum / tokens.length < LEAST || !used.size || (used.size < 2 && spare > 0)) return null;
  return sum / tokens.length - SPARE * spare;
}

/** The item of a line that came to one of these amounts, or "" when none fits or two fit as well. */
export function byPrice(text: string, cents: number[], offers: Priced[], library?: Reader): string {
  const same = offers.filter(o => o.cents > 0 && cents.includes(o.cents));
  if (!same.length) return "";
  const line = library?.spelled(text) ?? text,
    read = library?.read(line) ?? [],
    tokens = [...new Set(tokensOf(line))].map(t => ({
      t,
      word: oneOf(read.find(m => m.token === t)?.word ?? ""),
    }));
  if (!tokens.length) return "";
  const best = new Map<string, number>();
  for (const o of same) {
    const fit = Math.max(...[o.item, o.product].map(n => explains(tokens, n) ?? -Infinity));
    if (fit > (best.get(o.item) ?? -Infinity)) best.set(o.item, fit);
  }
  const [first, second] = [...best].sort((a, b) => b[1] - a[1]);
  return first && first[1] !== second?.[1] ? first[0] : "";
}
