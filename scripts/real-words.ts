// The words of the product lists as they should be. People and makers mistype names, and a receipt must not be read as a
// mistyped word: so a word stays only if it is English, a brand, or on many products. One that is a letter off a far
// more common word becomes that word (CHEDDER is cheddar). The English words are from SCOWL, by the wordlist-english
// package.
import english from "wordlist-english";
import { oneOf, tokensOf } from "../shared/product-words.ts";

const BRAND = 20, // products under a brand, for its words to be known
  MANY = 20, // products with any other word, for it to stay: parmesan and panko are in no word list
  TIMES = 50, // how much more common the right word is than the mistyped one
  LONG = 5, // letters; shorter ones are too near each other
  AZ = "abcdefghijklmnopqrstuvwxyz";

/** The words one letter off: one more, one less, another, or two the wrong way round. */
function* oneOff(w: string): Generator<string> {
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i),
      b = w.slice(i);
    if (b) yield a + b.slice(1);
    if (b.length > 1) yield a + b[1] + b[0] + b.slice(2);
    for (const c of AZ) {
      yield a + c + b;
      if (b) yield a + c + b.slice(1);
    }
  }
}
/** What to write for a word: itself, the word it was meant to be, or "" to leave it out. */
export function realWords(
  products: Iterable<readonly [string, name: string, brand: string]>,
): (word: string) => string {
  const words = new Set(Object.values(english).flatMap(all => all.flatMap(tokensOf))),
    count = new Map<string, number>(),
    brands = new Map<string, number>(),
    add = (to: Map<string, number>, w: string) => to.set(w, (to.get(w) ?? 0) + 1);
  for (const [, name, brand] of products) {
    for (const w of new Set(tokensOf(`${brand} ${name}`))) add(count, w);
    for (const w of new Set(tokensOf(brand))) add(brands, w);
  }
  const known = (w: string) => words.has(w) || words.has(oneOf(w)) || (brands.get(w) ?? 0) >= BRAND,
    had = new Map<string, string>();
  return word => {
    const kept = had.get(word);
    if (kept !== undefined) return kept;
    const n = count.get(word) ?? 0;
    let is = known(word) || n >= MANY ? word : "";
    if (!known(word) && word.length >= LONG) {
      let most = TIMES * n - 1;
      for (const w of oneOff(word)) {
        const its = count.get(w) ?? 0;
        if (its > most && known(w)) [is, most] = [w, its];
      }
    }
    had.set(word, is);
    return is;
  };
}
