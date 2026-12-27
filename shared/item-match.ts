import { unmarked } from "./letters.ts";

/**
 * Items the household likely has twice under two names: "Egg" and "Eggs", "Tortilla chips" and "Chips, tortilla",
 * "Brocoli" and "Broccoli", "Baby carrots" and "Carrots". Only found, never joined: the person says which are one.
 */
export type Twin<T> = {
  a: T;
  b: T;
  /** same: the same words. typo: a letter or two apart. more: one says more than the other. */ how:
    "same" | "typo" | "more";
};
const SMALL = new Set(["of", "and", "the", "a", "an", "with", "for"]);
const one = (w: string) =>
  w.length > 3 && /ies$/.test(w)
    ? `${w.slice(0, -3)}y`
    : w.length > 3 && /(?:oes|ches|shes|sses|xes)$/.test(w)
      ? w.slice(0, -2)
      : w.length > 2 && /[^s]s$/.test(w)
        ? w.slice(0, -1)
        : w;
const wordsOf = (n: string) =>
  unmarked(n.toLowerCase().normalize("NFKC"))
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(w => w && !SMALL.has(w))
    .map(one);

/** Letters to change, add, drop or swap to make one word the other, up to max. */
export function apart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [],
    last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

export function itemTwins<T extends { name: string }>(items: T[]): Twin<T>[] {
  const all = items
    .map(it => {
      const words = wordsOf(it.name);
      return {
        it,
        words,
        set: [...words].sort().join(" "),
        flat: words.join(""),
        digits: it.name.replace(/\D+/g, " ").trim(),
      };
    })
    .filter(x => x.words.length);
  const out: Twin<T>[] = [];
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!,
        b = all[j]!;
      if (a.set === b.set || a.flat === b.flat) {
        out.push({ a: a.it, b: b.it, how: "same" });
        continue;
      }
      const short = Math.min(a.flat.length, b.flat.length),
        max = short >= 9 ? 2 : short >= 5 ? 1 : 0;
      if (max && a.digits === b.digits && a.flat[0] === b.flat[0] && apart(a.flat, b.flat, max) <= max) {
        out.push({ a: a.it, b: b.it, how: "typo" });
        continue;
      }
      const [few, many] = a.words.length < b.words.length ? [a, b] : [b, a];
      if (
        few.words.length < many.words.length &&
        few.words.at(-1) === many.words.at(-1) &&
        few.words.every(w => many.words.includes(w))
      )
        out.push({ a: few.it, b: many.it, how: "more" });
    }
  const rank = { same: 0, typo: 1, more: 2 };
  return out.sort((x, y) => rank[x.how] - rank[y.how]);
}
