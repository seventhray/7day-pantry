/**
 * Shortened words written out as words of real products: ORG ARGLA is organic arugula. Three things decide which word a
 * token is short for: its letters, what makers shorten that way in their own short texts, and which words stand together
 * on real products (CRM is cream beside CHS, and creamer beside COFF). What isn't clear stays as printed, and no word
 * comes from anywhere but the library, which scripts/product-library.ts makes from public data. English only.
 */
export type Library = {
  /** The most common first. */ words: string[];
  /** How many products have each. */ counts: number[];
  /** How much oftener than by chance two words stand together, in steps (worthOf), by pairKey, which go up. */
  pairs: { keys: Uint32Array; levels: Uint8Array };
  /** What makers' short texts stand for: how often each word, by the short form. */
  short: Map<string, [word: number, times: number][]>;
  /** How many products there are in all. */ products: number;
};
export const pairKey = (a: number, b: number, words: number) => Math.min(a, b) * words + Math.max(a, b);
// Natural logarithms from LOW up, in steps that fit four bits
const LEVELS = 15,
  LOW = -2.5,
  STEP = 6.5 / LEVELS;
export const levelOf = (worth: number) => Math.max(0, Math.min(LEVELS, Math.round((worth - LOW) / STEP)));
function worthOf({ keys, levels }: Library["pairs"], key: number): number | undefined {
  let from = 0,
    to = keys.length - 1;
  while (from <= to) {
    const i = (from + to) >> 1,
      k = keys[i]!;
    if (k === key) return LOW + STEP * levels[i]!;
    if (k < key) from = i + 1;
    else to = i - 1;
  }
}

/** The words of a text, without sizes and numbers. */
export const tokensOf = (text: string): string[] =>
  text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/\d+(?:[.,/]\d+)*\s*(?:OZ|LBS?|CT|PK|Z|G|KG|ML|L|FL|GAL|QT|PT|PCS?|IN)\b/giu, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\p{M}'’]/gu, "")
    .split(/[^a-z]+/)
    .filter(w => w.length > 1);
/** One tomato and several are one word. */
export const oneOf = (w: string) =>
  w
    .replace(/ies?$/, "y")
    .replace(/(?<=[osxh])es$/, "")
    .replace(/(?<=[^s])s$/, "");

const consonants = (w: string) => w.replace(/[aeiou]/g, "").replace(/(.)\1/g, "$1");
const inOrder = (t: string, word: string) => {
  let i = 0;
  for (const c of word) if (c === t[i]) i++;
  return i === t.length;
};
/** How well the letters of a token fit a word it may be short for: 0 at best, null when they don't. */
export function letters(t: string, word: string): number | null {
  if (t === word) return 0;
  if (oneOf(t) === oneOf(word)) return -0.3;
  if (t[0] !== word[0] || t.length > word.length || !inOrder(t, word)) return null;
  const has = consonants(t),
    all = consonants(word),
    gone = word.length - t.length;
  if (has === all) return -0.8 - 0.05 * gone;
  if (has === consonants(oneOf(word))) return -1 - 0.05 * gone;
  if (word.startsWith(t)) return t.length < 3 ? -4 : -1.4 - 0.12 * gone;
  return -2.2 - 0.45 * (all.length - has.length) - 0.1 * gone - (t.at(-1) === oneOf(word).at(-1) ? 0 : 0.6);
}

/** Found by trying them on the short texts of makers that nothing was learned from. */
const COMMON = 0.6, // for a word many products have
  BESIDE = 0.8, // for words that stand together
  KEPT = -4, // for leaving a token as it is
  ITSELF = 2, // for a token that is a word already
  TWICE = 3, // makers' texts a form of two letters needs
  WORDS = 9,
  EACH = 14,
  WAYS = 80;
export type Meant = {
  token: string;
  /** "" when it isn't clear. */ word: string;
  /** From 0 to 1. */ sure: number;
  /** What real products say it is, where that isn't sure: enough to doubt another guess. */ maybe?: string;
};

// Words printed as one (GREATGRAINS), taken apart where every part is a word of products and together they are likelier
// than some name that isn't known. Tried on the lines of receipts that people had named.
const JOINED = 7, // letters
  PART = 3,
  PER_LETTER = 2, // how unlikely the parts may be, for each letter
  CUT = 2, // for a last word that is cut off
  MARK = 5, // for a letter that is left over
  PAIR = 1, // how much two words go together, for the last to be only two letters
  NEAR = -3, // how well a single word may fit
  FORM = 5, // for a short form
  OF_STORE = 6,
  LEFT_OUT = -2; // no word: the store's letters, or a mark
/** Letters of a store's own brand, in front of the word: KSPLANTDISH */
const OWN_LETTERS = new Set(["gv", "mm", "ks", "dc", "js"]);
/** Digits a photo can make of letters. */
const LOOKS: Record<string, string[]> = { "0": ["o"], "1": ["i", "l"], "2": ["z"], "5": ["s"], "8": ["b"] };
export type Reader = {
  /** What the words of a line are short for. */ read: (text: string) => Meant[];
  /** The line with letters where they were read as digits: P12ZA is PIZZA. Only where that makes a word. */
  spelled: (text: string) => string;
  /** The words a printed one is joined of, or itself: GREATGRAINS is GREAT GRAINS. */
  parted: (word: string) => string;
};
/** What was read before, by the line as `spelled` has it; any other line is read now. */
export const readBefore = (had: Record<string, Meant[]>, r: Reader): Reader => ({
  spelled: r.spelled,
  parted: r.parted,
  read: text => (Object.hasOwn(had, text) ? had[text]! : r.read(text)),
});
/** Reads lines by a library. sure: how sure it has to be of a word. */
export function reader(lib: Library, sure = 0.6): Reader {
  const at = new Map(lib.words.map((w, i) => [w, i] as const)),
    by = new Map<string, number[]>(),
    can = new Map<string, [word: number, worth: number][]>(),
    n = lib.words.length;
  lib.words.forEach((w, i) => (by.get(w[0]!) ?? by.set(w[0]!, []).get(w[0]!)!).push(i));
  /** Two words no product has together count against each other, the more so the more common they are. */
  const beside = (a: number, b: number) =>
    a === b
      ? -2
      : (worthOf(lib.pairs, pairKey(a, b, n)) ??
        Math.max(-2.5, Math.log((0.3 * lib.products) / (lib.counts[a]! * lib.counts[b]! + 0.3 * lib.products))));
  const options = (t: string) => {
    let all = can.get(t);
    if (all) return all;
    const learned = new Map(lib.short.get(t)),
      times = [...learned.values()].reduce((a, b) => a + b, 0);
    all = [];
    for (const i of by.get(t[0]!) ?? []) {
      const word = lib.words[i]!,
        fit = letters(t, word),
        seen = learned.get(i) ?? 0;
      if (fit === null || (t.length === 2 && t !== word && seen < TWICE)) continue;
      all.push([
        i,
        (seen ? Math.max(fit, -0.2) + Math.log(1 + seen) * (seen / times) : fit) +
          COMMON * Math.log(lib.counts[i]! / 2000) +
          (t === word ? ITSELF : 0),
      ]);
    }
    all = all.sort((a, b) => b[1] - a[1]).slice(0, EACH);
    can.set(t, all);
    return all;
  };
  const joined = new Map<string, string>();
  const parted = (printed: string): string => {
    const t = printed.toLowerCase();
    if (t.length < JOINED || !/^[a-z]+$/.test(t) || at.has(t) || at.has(oneOf(t)) || lib.short.has(t)) return printed;
    const had = joined.get(t);
    if (had !== undefined) return had || printed;
    joined.set(t, "");
    // BLACKBRY is one word with letters gone.
    if (by.get(t[0]!)?.some(i => (letters(t, lib.words[i]!) ?? -9) > NEAR)) return printed;
    type Way = { cost: number; from: number; word: number };
    const best: (Way | undefined)[] = [{ cost: 0, from: 0, word: -1 }],
      rare = (word: number) => Math.log(lib.products / lib.counts[word]!),
      most = PER_LETTER * t.length,
      add = (from: number, end: number, word: number, more: number) => {
        const before = best[from]!,
          fit = before.word < 0 ? 0 : beside(before.word, word),
          cost = before.cost + rare(word) + more - BESIDE * fit;
        if (cost < (best[end]?.cost ?? most) && (end - from >= PART || fit > PAIR)) best[end] = { cost, from, word };
      };
    if (OWN_LETTERS.has(t.slice(0, 2))) best[2] = { cost: OF_STORE, from: 0, word: LEFT_OUT };
    for (let end = PART; end <= t.length; end++)
      for (let from = 0; from <= end - 2; from++) {
        if (!best[from] || (!from && end === t.length)) continue;
        const last = end >= t.length - 1; // a letter behind it may be a mark: BLUEBERRIES I
        const part = t.slice(from, end),
          i = part.length < PART ? undefined : at.get(part),
          one = at.get(oneOf(part)),
          short = t.length > JOINED && lib.short.get(part);
        if (part.length < PART) {
          // Fewer letters than that only at the end, for what goes with the word before: ASIANSTIRFR
          if (!last) continue;
        } else if (i !== undefined) add(from, end, i, 0);
        else if (one !== undefined) add(from, end, one, 1);
        else if (short) {
          const [word, times] = short.reduce((a, b) => (b[1] > a[1] ? b : a));
          if (times >= TWICE) add(from, end, word, FORM);
        }
        if (i === undefined && (end === t.length || (last && from && part.length > PART)))
          for (const word of by.get(part[0]!) ?? []) if (lib.words[word]!.startsWith(part)) add(from, end, word, CUT);
      }
    const mark = best[t.length - 1];
    if (mark && mark.cost + MARK < (best[t.length]?.cost ?? most))
      best[t.length] = { cost: 0, from: t.length - 1, word: LEFT_OUT };
    const parts: string[] = [];
    if (best[t.length])
      for (let end = t.length; end > 0; end = best[end]!.from) {
        const { from, word } = best[end]!;
        if (word === LEFT_OUT) continue;
        parts.unshift(end - from < PART ? lib.words[word]!.toUpperCase() : printed.slice(from, end));
      }
    joined.set(t, parts.join(" "));
    return parts.join(" ") || printed;
  };
  const spelled = (text: string) =>
    text.replace(/[\p{L}\d]+/gu, t => {
      if (t.length < 3 || !/\p{L}.*\d|\d\p{L}/u.test(t) || /^[1-9]\d*\p{L}{1,3}$|^\p{L}\d+$/u.test(t)) return t;
      let ways = [""];
      for (const c of t.toLowerCase()) {
        ways = ways.flatMap(w => (LOOKS[c] ?? [c]).map(x => w + x));
        if (ways.length > 16) return t;
      }
      const word = ways.find(w => at.has(w));
      return word ? word.toUpperCase() : t;
    });
  const read = (text: string): Meant[] => {
    const tokens = tokensOf(text).slice(0, WORDS);
    let ways: { words: number[]; worth: number }[] = [{ words: [], worth: 0 }];
    for (const t of tokens)
      ways = ways
        .flatMap(way =>
          [...options(t), [-1, KEPT] as const].map(([i, worth]) => {
            const others = i < 0 ? [] : way.words.filter(o => o >= 0),
              fit = others.reduce((sum, o) => sum + beside(i, o), 0);
            return {
              words: [...way.words, i],
              worth: way.worth + worth + (others.length ? (BESIDE * fit) / Math.sqrt(others.length) : 0),
            };
          }),
        )
        .sort((a, b) => b.worth - a.worth)
        .slice(0, WAYS);
    const best = ways[0]!,
      share = ways.map(w => Math.exp(w.worth - best.worth)),
      all = share.reduce((a, b) => a + b, 0);
    return tokens.map((token, k) => {
      const i = best.words[k]!;
      if (i < 0) return { token, word: at.has(token) ? token : "", sure: 0 };
      const word = lib.words[i]!,
        same = ways.reduce(
          (sum, w, j) => sum + (w.words[k]! >= 0 && oneOf(lib.words[w.words[k]!]!) === oneOf(word) ? share[j]! : 0),
          0,
        );
      return { token, word: word === token || same / all >= sure ? word : "", sure: same / all };
    });
  };
  return { read, spelled, parted };
}

/**
 * Whether every word of a name can be what the printed words are short for, and not by two letters alone. A name that says
 * more is a guess.
 */
export function saidBy(text: string, name: string): boolean {
  const tokens = tokensOf(text),
    // OSCARMAYER
    flat = tokens.join(""),
    words = tokensOf(name),
    long = (w: string) => flat.includes(w) || tokens.some(t => t.length > 2 && letters(t, w) !== null),
    // SL for salad, and BE for Birds Eye
    two = (w: string, i: number) =>
      tokens.some(
        t =>
          t.length === 2 &&
          (letters(t, w) !== null || t === w[0]! + words[i + 1]?.[0] || t === words[i - 1]?.[0] + w[0]!),
      );
  return words.every((w, i) => long(w) || two(w, i)) && (words.some(long) || !tokens.some(t => t.length > 2));
}

// ---- the file: five parts, each after its length in four bytes
export function pack(lib: Library): Uint8Array {
  const text = (s: string) => new TextEncoder().encode(s),
    { keys, levels } = lib.pairs,
    steps: number[] = [],
    halves = new Uint8Array(Math.ceil(keys.length / 2));
  let last = 0;
  keys.forEach((key, i) => {
    for (let d = key - last; ; d = Math.floor(d / 128)) {
      steps.push(d > 127 ? (d % 128) + 128 : d);
      if (d <= 127) break;
    }
    last = key;
    halves[i >> 1]! |= levels[i]! << (i % 2 ? 4 : 0);
  });
  const parts = [
    text([lib.products, ...lib.words].join(" ")),
    Uint8Array.from(lib.counts, n => Math.round(Math.log2(n) * 12)),
    Uint8Array.from(steps),
    halves,
    text([...lib.short].map(([t, all]) => `${t} ${all.map(a => a.join(" ")).join(" ")}`).join("\n")),
  ];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + 4 + p.length, 0));
  let at = 0;
  for (const p of parts) {
    new DataView(out.buffer).setUint32(at, p.length);
    out.set(p, at + 4);
    at += 4 + p.length;
  }
  return out;
}
export function unpack(file: Uint8Array): Library {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength),
    parts: Uint8Array[] = [];
  for (let at = 0; at < file.length;) {
    const long = view.getUint32(at);
    parts.push(file.subarray(at + 4, at + 4 + long));
    at += 4 + long;
  }
  const [names, sizes, steps, halves, shorts] = parts as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array],
    text = (b: Uint8Array) => new TextDecoder().decode(b),
    [products, ...words] = text(names).split(" "),
    many = steps.reduce((n, b) => n + (b > 127 ? 0 : 1), 0),
    pairs = { keys: new Uint32Array(many), levels: new Uint8Array(many) };
  let key = 0,
    i = 0,
    step = 0,
    by = 1;
  for (const b of steps) {
    step += (b & 127) * by;
    by *= 128;
    if (b > 127) continue;
    pairs.keys[i] = key += step;
    pairs.levels[i] = (halves[i >> 1]! >> (i % 2 ? 4 : 0)) & 15;
    i++;
    step = 0;
    by = 1;
  }
  return {
    products: Number(products),
    words,
    counts: [...sizes].map(n => 2 ** (n / 12)),
    pairs,
    short: new Map(
      text(shorts)
        .split("\n")
        .filter(Boolean)
        .map(line => {
          const [t, ...rest] = line.split(" ");
          return [
            t!,
            rest.flatMap((x, k): [number, number][] => (k % 2 ? [] : [[Number(x), Number(rest[k + 1])]])),
          ] as const;
        }),
    ),
  };
}
