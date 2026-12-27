// A recipe's categories: names the household picks, as in Paprika. A recipe keeps them as one line, "Dinner, Quick", in
// its tags column, so a category is there for as long as a recipe has it, and nothing else has to be kept in step.
import { alike, upTo } from "./letters.ts";

export const CATEGORIES_MAX = 300;
/** Two spellings of one name: "dinner" is Dinner. */
export const sameCategory = (a: string, b: string) => alike(a) === alike(b);
/** The comma of other scripts too, for what people type. Between two that are kept it is ours. */
const COMMA = /[,،、，]/;
/** A name as it is kept: without the comma that stands between two of them. */
export const categoryName = (s: string) =>
  upTo(
    s
      .replace(/\s*[,،、，]\s*/g, " & ")
      .replace(/^[\s&]+|[\s&]+$/g, "")
      .replace(/\s+/g, " "),
    60,
  ).trim();
/** "Dinner, Quick" as typed in one go. */
export const namesTyped = (s: string) => s.split(COMMA).map(categoryName).filter(Boolean);
export function categoriesOf(line: string): string[] {
  const out: string[] = [];
  for (const c of (line || "")
    .split(",")
    .map(x => x.trim())
    .filter(Boolean))
    if (!out.some(x => sameCategory(x, c))) out.push(c);
  return out;
}
/** Whole names only, as many as a recipe has room for. */
export function categoryLine(names: string[]): string {
  let out = "";
  for (const c of categoriesOf(names.join(","))) {
    const next = out ? `${out}, ${c}` : c;
    if (next.length <= CATEGORIES_MAX) out = next;
  }
  return out;
}
/**
 * All that are in use, from A, with how many recipes have each. One spelled two ways is one, by its commoner spelling.
 */
export function categoriesIn(recipes: { tags: string }[]): { name: string; count: number }[] {
  const all = new Map<string, Map<string, number>>();
  for (const r of recipes)
    for (const c of categoriesOf(r.tags)) {
      const k = alike(c),
        m = all.get(k) ?? new Map<string, number>();
      m.set(c, (m.get(c) ?? 0) + 1);
      all.set(k, m);
    }
  return [...all.values()]
    .map(m => ({ name: [...m].sort((a, b) => b[1] - a[1])[0]![0], count: [...m.values()].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}
/**
 * A recipe's line with one of its categories called something else, or, with '', gone. null: nothing changes, or it has
 * no room for the new name.
 */
export function recategorized(line: string, from: string, to: string): string | null {
  const had = categoriesOf(line);
  if (!had.some(c => sameCategory(c, from))) return null;
  const want = categoriesOf(had.map(c => (sameCategory(c, from) ? to : c)).join(",")),
    next = categoryLine(want);
  return next === line || categoriesOf(next).length < want.length ? null : next;
}
