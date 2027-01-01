// The recipe box and the meal plan.
import type { ForRecipe, Meal, Recipe } from "../overlay.ts";
import { APART_KEY, DRAFT_KEY, app, bump, load, newId, save } from "./base.ts";
import { isFull } from "./household.ts";
import { linkRecipes } from "./lists.ts";
import { shown } from "./shown.ts";
import { outcome, put, queue } from "./outbox.ts";
import { offerUndo } from "./undo.ts";
import type { ImportedRecipe } from "./imports.ts";
import { longDay } from "../locale.ts";
import { t } from "../words.ts";

export const recipeDraft = (id: string) => load<Record<string, ImportedRecipe>>(DRAFT_KEY, {})[id] ?? null;

export function keepRecipeDraft(id: string, r: ImportedRecipe | null) {
  const all = load<Record<string, ImportedRecipe>>(DRAFT_KEY, {});
  if (r) all[id] = r;
  else delete all[id];
  save(DRAFT_KEY, all);
}

/** Add or change a recipe in the recipe box. Returns its uid. */
export const putRecipe = (r: {
  uid?: string;
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
}) => {
  const recipeUid = r.uid ?? newId();
  queue("putRecipe", {
    recipeUid,
    name: r.name,
    source: r.source,
    servings: r.servings,
    ingredients: r.ingredients,
    steps: r.steps,
    notes: r.notes,
    tags: r.tags,
  });
  return recipeUid;
};

/**
 * Save imported recipes, 25 to a change. Progress counts what the server has saved, never what is only queued; a batch
 * the server refuses counts as failed. All of them go into the phone's storage first (with no signal the rest waited in
 * the open app alone, and closing it lost them), and are sent from there whenever there is a connection. Only a phone
 * that can't store them has them wait here, a few at a time.
 */
export async function saveRecipes(
  list: (ImportedRecipe & { /** One in the box, to change. */ uid?: string })[],
  onProgress?: (p: { saved: number; failed: number; queued: number }) => void,
) {
  const batches: { id: string; size: number }[] = [];
  const report = () => {
    let saved = 0,
      failed = 0;
    for (const b of batches) {
      const r = outcome.get(b.id);
      if (r === "ok") saved += b.size;
      else if (r === "failed") failed += b.size;
    }
    onProgress?.({ saved, failed, queued: list.length - saved - failed });
    return saved + failed;
  };
  for (let i = 0; i < list.length; i += 25) {
    const chunk = list.slice(i, i + 25);
    const { id, kept } = put("putRecipes", {
      recipes: chunk.map(r => ({
        recipeUid: r.uid ?? newId(),
        name: r.name,
        source: r.source,
        servings: r.servings,
        ingredients: r.ingredients,
        steps: r.steps,
        notes: r.notes,
        tags: r.tags,
      })),
    });
    batches.push({ id, size: chunk.length });
    report();
    if (!(await kept))
      while (app.outbox.length >= 4 && !isFull()) {
        report();
        await new Promise(r => setTimeout(r, 250));
      }
  }
  while (report() < list.length && app.state === "online" && !isFull()) await new Promise(r => setTimeout(r, 250));
  return report();
}

/** Plan a meal on a day: a recipe, or words alone. Returns its uid. */
export const putMeal = (m: { uid?: string; day: string; recipeUid?: string; text: string }) => {
  const mealUid = m.uid ?? newId();
  queue("putMeal", { mealUid, day: m.day, recipeUid: m.recipeUid ?? "", text: m.text });
  return mealUid;
};

/** Take a meal off the plan, with Undo. */
export const deleteMeal = (m: Meal) => {
  queue("deleteMeal", { mealUid: m.uid });
  offerUndo(t("Removed {name} from the plan", { name: m.text }), () => putMeal(m));
};

const movedTo = (m: Meal, day: string) =>
  t("Moved {name} to {day}", { name: m.text, day: longDay(new Date(`${day}T00:00`)) });

/** Move a planned meal to another day, with Undo. */
export const moveMeal = (m: Meal, day: string) => {
  putMeal({ ...m, day });
  offerUndo(movedTo(m, day), () => putMeal(m));
};

/** Eating out takes a meal's place on its day. The meal moves to another day, or comes off the plan: "". With Undo. */
export const eatOut = (m: Meal, day: string) => {
  const out = putMeal({ day: m.day, text: t("Eating out") });
  if (day) putMeal({ ...m, day });
  else queue("deleteMeal", { mealUid: m.uid });
  offerUndo(day ? movedTo(m, day) : t("Removed {name} from the plan", { name: m.text }), () => {
    queue("deleteMeal", { mealUid: out });
    putMeal(m);
  });
};

/** Delete a recipe, with Undo. */
export const deleteRecipe = (r: Recipe) => {
  queue("deleteRecipe", { recipeUid: r.uid });
  // without its text, Undo would bring back an empty recipe
  if (!r.partial) offerUndo(t("Deleted {name}", { name: r.name }), () => putRecipe(r));
};

/** Recipes written anew at once, each with all of its text; was: as they were, for Undo. */
export function changeRecipes(list: Recipe[], text: string, was: Recipe[]) {
  if (!list.length || list.some(r => r.partial)) return; // without its text a recipe would be saved empty
  void saveRecipes(list);
  offerUndo(text, () => void saveRecipes(was));
}

/** An item's new name in the recipes it is for, and in what the item says it is for. */
export function renameInRecipes(
  itemUid: string,
  list: { recipe: Recipe; ingredients: string; link: ForRecipe; line: string }[],
) {
  // One that only the note names is not a link, and the note stays as it was written.
  const link = (line: (x: (typeof list)[number]) => string) =>
    linkRecipes([
      {
        itemUid,
        recipes: list
          .filter(x => !x.link.said)
          .flatMap(x => [
            { ...x.link, line: "" },
            { ...x.link, line: line(x) },
          ]),
      },
    ]);
  void saveRecipes(list.map(x => ({ ...x.recipe, ingredients: x.ingredients })));
  link(x => x.line);
  offerUndo(
    list.length === 1
      ? t("Updated {name}", { name: list[0]!.recipe.name })
      : t("Updated {n} recipes", { n: list.length }),
    () => {
      void saveRecipes(list.map(x => x.recipe));
      link(x => x.link.line);
    },
  );
}

/**
 * Two recipes of the box made one: keep takes the merged text, the other's planned meals become its, and the other
 * goes. Returns the Undo.
 */
export function joinRecipes(keep: Recipe, gone: Recipe, whole: ImportedRecipe): () => void {
  const moved = (shown().meals ?? []).filter(m => m.recipeUid === gone.uid);
  putRecipe({ ...whole, uid: keep.uid });
  for (const m of moved)
    putMeal({ uid: m.uid, day: m.day, recipeUid: keep.uid, text: m.text === gone.name ? whole.name : m.text });
  queue("deleteRecipe", { recipeUid: gone.uid });
  return () => {
    putRecipe(keep);
    putRecipe(gone);
    for (const m of moved) putMeal(m);
  };
}

export const pairOf = (kind: "items" | "recipes", a: string, b: string) => `${kind} ${[a, b].sort().join("|")}`;
export const keptApart = () => new Set(load<string[]>(APART_KEY, []));

export function keepApart(pair: string, on: boolean) {
  const all = keptApart();
  if (on) all.add(pair);
  else all.delete(pair);
  save(APART_KEY, [...all].slice(-3000));
  bump();
}

export function forgetApart(kind: "items" | "recipes") {
  save(
    APART_KEY,
    [...keptApart()].filter(p => !p.startsWith(`${kind} `)),
  );
  bump();
}
