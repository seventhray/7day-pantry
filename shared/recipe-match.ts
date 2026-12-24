/**
 * Whether two recipes are the same one, by the words a receipt line is matched to an item with (likeness), and by what
 * a recipe has besides: its ingredients and the page it is from. Nothing is decided here for good: the import page
 * shows what was found and the person says what to do with it.
 */
import { likeness } from "./receipt-ocr.ts";
import { ingredientItem } from "./ingredients.ts";
import { saying } from "./same-words.ts";

export type Dish = { name: string; source: string; ingredients: string };
/** Words that say how good or whose a recipe is, not what: "The Best Easy Homemade Pecan Pie Recipe" is Pecan pie. */
const PRAISE =
  /\b(?:the|a|an|my|our|best|easy|easiest|simple|quick|perfect|perfectly|favou?rite|homemade|classic|copycat|authentic|traditional|ultimate|famous|amazing|delicious|super|really|ever|recipe|recipes|style|version|how to make|from scratch)\b/gi;
export const dishName = (n: string) =>
  n
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(PRAISE, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
/** A page's address without what tracks a visitor, or "" when it has none or it is only a site's front page. */
const pageOf = (s: string) => {
  const m = s.trim().match(/^https?:\/\/(?:www\.|m\.)?([^?#]+)/i);
  return m && /\/./.test(m[1]!) ? m[1]!.toLowerCase().replace(/\/+$/, "") : "";
};
const SMALL = new Set([
  "of",
  "and",
  "the",
  "a",
  "an",
  "or",
  "fresh",
  "large",
  "small",
  "medium",
  "whole",
  "ripe",
  "organic",
  "good",
  "quality",
]);
const one = (w: string) =>
  w.length > 3 && /ies$/.test(w)
    ? `${w.slice(0, -3)}y`
    : w.length > 3 && /(?:oes|ches|shes|sses|xes)$/.test(w)
      ? w.slice(0, -2)
      : w.length > 2 && /[^s]s$/.test(w)
        ? w.slice(0, -1)
        : w;

type Item = { head: string; words: Set<string> };
type Read = { name: string; words: number; page: string; items: Item[]; lines: Set<string>; keys: Set<string> };
function read(d: Dish): Read {
  const name = dishName(d.name) || d.name.trim().toLowerCase(),
    items = new Map<string, Item>(),
    lines = new Set<string>();
  for (const l of d.ingredients.split("\n")) {
    const it = ingredientItem(l);
    if (!it) continue;
    lines.add(saying(l));
    if (it.pantry) continue; // salt and water are in everything
    const ws = it.name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter(w => w && !SMALL.has(w))
      .map(one);
    if (ws.length) items.set(ws.join(" "), { head: ws.at(-1)!, words: new Set(ws) });
  }
  const nameWords = name.split(" "),
    page = pageOf(d.source);
  return {
    name,
    words: nameWords.length,
    page,
    items: [...items.values()],
    lines,
    keys: new Set([
      ...nameWords.map(w => `n ${w.slice(0, 4)}`),
      ...[...items.values()].map(i => `i ${i.head}`),
      ...(page ? [`p ${page}`] : []),
    ]),
  };
}
/** How alike two names are, 0 to 1: as a receipt line and an item, both ways round. */
const nameLike = (a: Read, b: Read) =>
  a.name === b.name
    ? 1
    : Math.max(0, Math.min(likeness(a.name, b.name) / (2 * b.words), likeness(b.name, a.name) / (2 * a.words)));
/** The ingredients two recipes share: "unsalted butter" is butter, each counted once. */
function shared(a: Read, b: Read): number {
  const left = new Set(b.items);
  let n = 0;
  for (const x of a.items)
    for (const y of left) {
      if (x.head !== y.head) continue;
      const [few, many] = x.words.size <= y.words.size ? [x.words, y.words] : [y.words, x.words];
      if ([...few].every(w => many.has(w))) {
        left.delete(y);
        n++;
        break;
      }
    }
  return n;
}

export type Alike = {
  /** same: no doubt. maybe: alike enough to ask. */
  how: "same" | "maybe";
  score: number;
  /** What they have in common, to show. */
  page: boolean;
  name: boolean;
  shared: number;
  of: number;
};
function compare(a: Read, b: Read): Alike & { near: boolean } {
  const name = nameLike(a, b),
    page = !!a.page && a.page === b.page,
    n = shared(a, b),
    of = Math.max(a.items.length, b.items.length);
  const made = a.items.length < 3 || b.items.length < 3 ? 0 : n / (a.items.length + b.items.length - n);
  let both = 0;
  for (const l of a.lines) if (b.lines.has(l)) both++;
  // amounts and all
  const lines = a.lines.size < 4 || b.lines.size < 4 ? 0 : both / Math.max(a.lines.size, b.lines.size);
  const all = both > 0 && both === a.lines.size && both === b.lines.size;
  const same = (name === 1 && (page || made >= 0.4 || lines >= 0.5 || all)) || (page && name >= 0.6) || lines >= 0.8;
  const maybe = same || page || name >= 0.6 || (name >= 0.3 && made >= 0.4) || made >= 0.7;
  return {
    how: same ? "same" : "maybe",
    score: (same ? 10 : 0) + name + made + lines + (page ? 1 : 0),
    page,
    name: name === 1,
    shared: n,
    of,
    near: maybe,
  };
}

export type Found<T> = Alike & { it: T };
/**
 * The recipes to look among. like gives those most like one, the likest first; near takes any that has something in
 * common, for a person to pick from. Only the ones that share words, ingredients or a page are compared, so a box of
 * thousands is no wait.
 */
export function recipeMatcher<T extends Dish>(box: T[] = []) {
  const all: { it: T; read: Read }[] = [],
    by = new Map<string, number[]>();
  const add = (it: T) => {
    const r = read(it),
      i = all.push({ it, read: r }) - 1;
    for (const k of r.keys) {
      const at = by.get(k);
      at ? at.push(i) : by.set(k, [i]);
    }
  };
  box.forEach(add);
  const like = (d: Dish, { n = 3, near = false } = {}): Found<T>[] => {
    const r = read(d),
      hits = new Map<number, number>();
    for (const k of r.keys) {
      const at = by.get(k) ?? [],
        worth = k[0] === "p" ? 100 : (k[0] === "n" ? 3 : 1) / Math.log2(2 + at.length);
      for (const i of at) hits.set(i, (hits.get(i) ?? 0) + worth);
    }
    return [...hits]
      .sort((x, y) => y[1] - x[1])
      .slice(0, 25)
      .map(([i]) => ({ ...compare(r, all[i]!.read), it: all[i]!.it }))
      .filter(x => near || x.near)
      .sort((x, y) => y.score - x.score)
      .slice(0, n)
      .map(({ near: _, ...x }) => x);
  };
  return { add, like };
}
