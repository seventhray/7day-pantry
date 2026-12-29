// Finding a recipe by its name, its categories or an ingredient.
import { loose } from "./parse.ts";
import type { Recipe } from "./store.ts";

/** What a search looks through, made once for each recipe as it is now. */
const searched = new WeakMap<Recipe, string>();

export const wordsOf = (r: Recipe) => {
  let s = searched.get(r);
  if (s === undefined) searched.set(r, (s = loose(`${r.name} ${r.tags} ${r.ingredients}`)));
  return s;
};
