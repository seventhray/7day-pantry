/**
 * Which real products a printed line may be, by all of its words at once: BAR alone may be many things, and BAR WG SPAG is
 * Barilla's spaghetti. The words of 1.2 million products are searched for those that explain the line best, and what
 * most of these say of a printed word counts most in what it stands for. The list is made by scripts/product-numbers.ts
 * and is an extra of a server; a device loads it once.
 */
import { letters, oneOf, tokensOf, type Library, type Meant, type Reader } from "./product-words.ts";
import { readableName } from "./receipt-words.ts";

/** The words, the most common first, and each product as the numbers of its words, which go up. */
export type Products = { words: string[]; from: Uint32Array; of: Uint16Array };

// ---- the file: the words, and three rows of bytes for the lists, each part after its length in four bytes
/** Lists sorted, each written as what differs from the one before. */
function packProducts(words: string[], lists: number[][]): Uint8Array {
  const heads: number[] = [],
    low: number[] = [],
    high: number[] = [],
    sorted = [...lists].sort((a, b) => {
      for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
      return a.length - b.length;
    });
  let last: number[] = [];
  for (const list of sorted) {
    let same = 0;
    while (same < 15 && same < last.length && same < list.length && last[same] === list[same]) same++;
    heads.push(same * 16 + list.length - same);
    for (let i = same, before = same ? list[same - 1]! : -1; i < list.length; before = list[i++]!) {
      const step = list[i]! - before - 1;
      low.push(step & 255);
      high.push(step >> 8);
    }
    last = list;
  }
  const parts = [new TextEncoder().encode(words.join(" ")), ...[heads, low, high].map(p => Uint8Array.from(p))],
    out = new Uint8Array(parts.reduce((sum, p) => sum + 4 + p.length, 0));
  let at = 0;
  for (const p of parts) {
    new DataView(out.buffer).setUint32(at, p.length);
    out.set(p, at + 4);
    at += 4 + p.length;
  }
  return out;
}
export function unpackProducts(file: Uint8Array): Products {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength),
    parts: Uint8Array[] = [];
  for (let at = 0; at < file.length;) {
    const long = view.getUint32(at);
    parts.push(file.subarray(at + 4, at + 4 + long));
    at += 4 + long;
  }
  const [names, heads, low, high] = parts as [Uint8Array, Uint8Array, Uint8Array, Uint8Array],
    from = new Uint32Array(heads.length + 1);
  heads.forEach((h, i) => (from[i + 1] = from[i]! + (h >> 4) + (h & 15)));
  const of = new Uint16Array(from[heads.length]!);
  let next = 0;
  heads.forEach((h, i) => {
    const at = from[i]!,
      same = h >> 4;
    for (let k = 0; k < same; k++) of[at + k] = of[from[i - 1]! + k]!;
    for (let k = same; k < from[i + 1]! - at; k++, next++)
      of[at + k] = (k ? of[at + k - 1]! : -1) + 1 + low[next]! + 256 * high[next]!;
  });
  return { words: new TextDecoder().decode(names).split(" "), from, of };
}
/** The most words a product keeps in the file, and the fewest products a word needs. */
const MOST = 15,
  FEW = 4;
/** The file, from the brand and name of each product. */
export function listOf(names: Iterable<string>): Uint8Array {
  const all = new Map<string, string[]>(),
    count = new Map<string, number>();
  for (const name of names) {
    const its = [...new Set(tokensOf(name))].slice(0, MOST),
      key = [...its].sort().join(" ");
    if (all.has(key)) continue;
    all.set(key, its);
    for (const w of its) count.set(w, (count.get(w) ?? 0) + 1);
  }
  const words = [...count]
      .filter(([, n]) => n >= FEW)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, 65_535)
      .map(([w]) => w),
    at = new Map(words.map((w, i) => [w, i] as const)),
    lists = new Map<string, number[]>();
  for (const its of all.values()) {
    const list = its.flatMap(w => at.get(w) ?? []).sort((a, b) => a - b);
    if (list.length > 1) lists.set(list.join(), list);
  }
  return packProducts(words, [...lists.values()]);
}

// ---- the search
// Found by trying them on lines of receipts people had named, each time without the products like the line's own.
const MISSED = 5.5, // for a printed word the product explains, however badly
  FIT = 0.5, // how much worse for letters that fit less
  TWO = 0.5, // for a word of two letters, beside a longer one
  RARE = 0.1, // for a word few products have
  MORE = 0.7, // off for each word of the product that isn't printed
  SHARP = 0.9, // how much more a better product says than a worse one
  BEST = 100, // products that are asked
  WORDS = 9,
  MANY = 40; // words a token is held against
/** A letter misread, or broken in print, in a word that would be no word: CHEESO is cheese. Only where one common word is that near. */
const SLIP = 2, // how badly it fits
  SLIP_LONG = 5,
  SLIP_OFTEN = 1000,
  SLIP_CLEAR = 10;
/** Whether two words of one length are one letter apart. */
const slipped = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let n = 0;
  for (let i = 0; i < a.length && n < 2; i++) if (a[i] !== b[i]) n++;
  return n === 1;
};
const inside = (w: string) => w.slice(1).replace(/[^aeiou]/g, "").length;
/** Vowels a shortened word kept though it lost consonants before its end: CONAIR is no container. */
const kept = (t: string, word: string) =>
  word.startsWith(t) || word.replace(/[aeiou]/g, "").length === t.replace(/[aeiou]/g, "").length ? 0 : inside(t);
type Way = { word: number; fit: number };
/** What the products found say of one printed word: words with their share, and how well the best product fits. */
export type Says = { said: { word: number; share: number }[]; fit: number };

/** The clues to what a printed word stands for, and what each is worth: learned from lines of receipts that people named. */
export const CLUES = ["same", "one", "fit", "start", "common", "share", "first", "strong", "kept"] as const;
/** The same for leaving it as it is printed. */
export const LEFT = ["none", "noneBeside", "noneVowels"] as const;
export type Weights = Record<(typeof CLUES)[number] | (typeof LEFT)[number], number>;
export const WEIGHTS: Weights = {
  same: 0.991,
  one: 0.222,
  fit: 0.348,
  start: 0.762,
  common: 0.494,
  share: 1.07,
  first: 1.127,
  strong: 0.543,
  kept: -1.084,
  none: -0.768,
  noneBeside: -0.187,
  noneVowels: -0.698,
};
export type Option = { word: number; clues: number[] };

export function matcher(products: Products, library?: Library, like = WEIGHTS) {
  const { words, from, of } = products,
    n = from.length - 1,
    start = new Uint32Array(words.length + 1);
  for (const w of of) start[w + 1]!++;
  for (let i = 0; i < words.length; i++) start[i + 1]! += start[i]!;
  const posts = new Uint32Array(of.length),
    at = start.slice();
  for (let p = 0; p < n; p++) for (let j = from[p]!; j < from[p + 1]!; j++) posts[at[of[j]!]!++] = p;
  const times = (w: number) => start[w + 1]! - start[w]!,
    num = new Map(words.map((w, i) => [w, i] as const)),
    by = new Map<string, number[]>(),
    score = new Float32Array(n),
    seen = new Uint32Array(n),
    ways = new Map<string, Way[]>();
  words.forEach((w, i) => (by.get(w[0]!) ?? by.set(w[0]!, []).get(w[0]!)!).push(i));
  let clock = 1;
  /** The words a token can be short for, the best first. What is known to be shortened that way fits better than its letters. */
  const waysOf = (t: string): Way[] => {
    let all = ways.get(t);
    if (all) return all;
    const short = library?.short.get(t) ?? [],
      sum = short.reduce((a, [, c]) => a + c, 0),
      learned = new Map(short.filter(([, c]) => c > 1).map(([w, c]) => [library!.words[w]!, c / sum])),
      rule = readableName(t.toUpperCase()).toLowerCase();
    if (rule && rule !== t) learned.set(rule, 1);
    all = [];
    for (const word of by.get(t[0]!) ?? []) {
      const fit = letters(t, words[word]!),
        share = learned.get(words[word]!);
      if (fit !== null) all.push({ word, fit: share ? Math.max(fit, -0.3 - 1.2 * (1 - share)) : fit });
    }
    if (t.length >= SLIP_LONG && !num.has(t) && !learned.size) {
      const near = words
        .flatMap((w, word) => (times(word) >= SLIP_OFTEN && slipped(t, w) ? [word] : []))
        .sort((a, b) => times(b) - times(a));
      if (near.length && (near.length < 2 || times(near[0]!) > SLIP_CLEAR * times(near[1]!)))
        all.push({ word: near[0]!, fit: -SLIP });
    }
    all.sort((a, b) => b.fit - a.fit);
    ways.set(t, all);
    return all;
  };
  /** The products that explain the tokens best, with the share each has in the answer. leave: those not to look at. */
  function find(
    tokens: string[],
    leave?: (product: Uint16Array) => boolean,
  ): { product: number; share: number }[] & { fit?: number } {
    const first = clock,
      touched: number[] = [];
    clock += tokens.length;
    tokens.forEach((t, k) => {
      const now = first + k,
        weight = t.length === 2 ? TWO : 1;
      for (const { word, fit } of waysOf(t)) {
        const gain = weight * (FIT * fit + MISSED) + RARE * Math.log(n / times(word));
        if (gain <= 0) continue;
        for (let j = start[word]!; j < start[word + 1]!; j++) {
          const p = posts[j]!;
          if (seen[p] === now) continue; // explained by a better word
          if (seen[p]! < first) {
            score[p] = 0;
            touched.push(p);
          }
          seen[p] = now;
          score[p]! += gain;
        }
      }
    });
    let best: { product: number; worth: number }[] = [],
      least = -Infinity;
    const keep = () => {
      best.sort((a, b) => b.worth - a.worth);
      best = best.slice(0, BEST);
      if (best.length === BEST) least = best[BEST - 1]!.worth;
    };
    for (const p of touched) {
      if (score[p]! <= least) continue;
      const worth = score[p]! - MORE * Math.min(8, Math.max(0, from[p + 1]! - from[p]! - tokens.length));
      if (worth <= least || leave?.(of.subarray(from[p]!, from[p + 1]!))) continue;
      best.push({ product: p, worth });
      if (best.length > 4 * BEST) keep();
    }
    keep();
    const shares = best.map(b => Math.exp(SHARP * (b.worth - best[0]!.worth))),
      sum = shares.reduce((a, b) => a + b, 0);
    return Object.assign(
      best.map((b, i) => ({ product: b.product, share: shares[i]! / sum })),
      { fit: (best[0]?.worth ?? 0) / tokens.length },
    );
  }
  /** What each token stands for in the products found. */
  function says(tokens: string[], leave?: (product: Uint16Array) => boolean): Says[] {
    const found = find(tokens, leave);
    return tokens.map(t => {
      const fits = new Map(waysOf(t).map(w => [w.word, w.fit])),
        all = new Map<string, { word: number; share: number }>();
      for (const { product, share } of found) {
        let word = -1;
        for (let j = from[product]!; j < from[product + 1]!; j++) {
          const w = of[j]!;
          if (fits.has(w) && (word < 0 || fits.get(w)! > fits.get(word)!)) word = w;
        }
        if (word < 0) continue;
        const one = oneOf(words[word]!),
          had = all.get(one) ?? all.set(one, { word, share: 0 }).get(one)!;
        had.share += share;
      }
      return { said: [...all.values()].sort((a, b) => b.share - a.share), fit: found.fit! };
    });
  }
  /** The words a token may stand for, with their clues: the likeliest by their letters, and all the products say. */
  function options(t: string, { said, fit }: Says): Option[] {
    const shares = new Map(said.map(s => [oneOf(words[s.word]!), s.share])),
      all: (Option & { likely: number })[] = [];
    for (const { word, fit: by } of waysOf(t)) {
      const w = words[word]!,
        same = w === t,
        one = !same && oneOf(w) === oneOf(t),
        share = shares.get(oneOf(w)) ?? 0,
        common = Math.log(times(word) / 2000);
      // Two letters fit too many words: only what the products say.
      if (t.length === 2 && !same && share < 0.05) continue;
      all.push({
        word,
        likely: share ? Infinity : by + 0.6 * common,
        clues: [
          +same,
          +one,
          same || one ? 0 : (letters(t, w) ?? -SLIP),
          +(!same && !one && w.startsWith(t)),
          common,
          share,
          +(share > 0 && share === said[0]!.share),
          share * Math.max(0, fit - 2),
          same || one ? 0 : kept(t, w),
        ],
      });
    }
    return all.sort((a, b) => (a.likely === b.likely ? 0 : b.likely - a.likely)).slice(0, MANY);
  }
  /** What speaks for leaving a word as it is printed. */
  const left = (t: string, { said }: Says) => [1, said[0]?.share ?? 0, t.length < 3 ? 0 : inside(t)];
  const weights = CLUES.map(c => like[c]),
    leaving = LEFT.map(c => like[c]);
  /** A word that is on the paper in full stays: COLLEGE is not collagen, and CHIPS are not chip. MARIN is marinara. */
  const whole = (token: string, word: string) => {
    const at = num.get(token);
    if (at === undefined || word === token) return word;
    if (oneOf(word) === oneOf(token)) return token;
    const longer = word.startsWith(token) && times(num.get(word)!) > times(at);
    return token.length >= LONG && times(at) >= OFTEN && !longer ? token : word;
  };
  function read(text: string, leave?: (product: Uint16Array) => boolean): Meant[] {
    const tokens = [...new Set(tokensOf(text))].slice(0, WORDS),
      heard = says(tokens, leave);
    return tokens.map((token, k) => {
      const all = options(token, heard[k]!),
        worth = all.map(o => o.clues.reduce((sum, c, i) => sum + c * weights[i]!, 0)),
        none = left(token, heard[k]!).reduce((sum, c, i) => sum + c * leaving[i]!, 0),
        top = Math.max(none, ...worth),
        sum = [none, ...worth].reduce((a, w) => a + Math.exp(w - top), 0);
      let best = -1;
      worth.forEach((w, i) => (best = best < 0 || w > worth[best]! ? i : best));
      if (best < 0) return { token, word: "", sure: 0 };
      const word = whole(token, words[all[best]!.word]!),
        sure =
          all.reduce((a, o, i) => a + (oneOf(words[o.word]!) === oneOf(word) ? Math.exp(worth[i]! - top) : 0), 0) / sum;
      return { token, word, sure };
    });
  }
  return { read, says, options, left, num, words };
}
export type Matcher = ReturnType<typeof matcher>;

/** How long a printed word is, and on how many products, to be that word and short for no other. */
const LONG = 4,
  OFTEN = 50;
/** How sure it has to be of a word, and of one that two letters stand for. */
const SURE = 0.7,
  SURE_OF_TWO = 0.8;
/** Reads lines by the products, each line once; the reader of the words that come with the app does the rest. */
export function productReader(
  m: Pick<Matcher, "read">,
  { spelled, parted }: Pick<Reader, "spelled" | "parted">,
): Reader {
  const had = new Map<string, Meant[]>();
  return {
    spelled,
    parted,
    read: text => {
      const kept = had.get(text);
      if (kept) return kept;
      const all = m
        .read(text)
        .map(w => (w.sure >= (w.token.length === 2 ? SURE_OF_TWO : SURE) ? w : { ...w, word: "", maybe: w.word }));
      had.set(text, all);
      return all;
    },
  };
}
