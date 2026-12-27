// Recipes an earlier import cut short: lines stopped at 400 characters, and ingredients that came as one block stayed
// one. Importing the same file again makes them whole: only what was cut is filled in, so anything a person has changed
// stays.
import { saying } from "../../shared/same-words.ts";

/**
 * The letters and digits alone: for names and addresses. Amounts are compared by saying, which keeps 1.5 and 15 apart.
 */
export const letters = (s: string) =>
  [...s.normalize("NFKC").toLowerCase()].filter(c => /[\p{L}\p{M}\p{N}]/u.test(c)).join("");
const cut = (l: string) => l.length >= 396 && l.length <= 400;
type Texts = { ingredients: string; steps: string; notes: string };

/** The recipe in the box made whole from the one in the file, or null when there is nothing to mend. */
export function mended(box: Texts, file: Texts): Texts | null {
  const fill = (have: string, full: string) => {
    const from = full.split("\n").map(l => ({ l, k: saying(l) }));
    return have
      .split("\n")
      .map(l => {
        if (!cut(l)) return l;
        const k = saying(l);
        return from.find(x => x.l.length > l.length && x.k.startsWith(k))?.l ?? l;
      })
      .join("\n");
  };
  const a = saying(box.ingredients.replace(/^\s*ingredients?\s*[:–-]/i, "")),
    b = saying(file.ingredients);
  const block =
    box.ingredients.split("\n").length <= 2 &&
    file.ingredients.split("\n").length > 3 &&
    a.length > 40 &&
    b.startsWith(a.slice(0, Math.min(a.length, 200)));
  const out = {
    ingredients: block ? file.ingredients : fill(box.ingredients, file.ingredients),
    steps: fill(box.steps, file.steps),
    notes: fill(box.notes, file.notes),
  };
  return out.ingredients !== box.ingredients || out.steps !== box.steps || out.notes !== box.notes ? out : null;
}
