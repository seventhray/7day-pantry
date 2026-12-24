// The recipe box and the meal plan.
import { SenderError, t } from "spacetimedb/server";
import { spacetimedb } from "./tables.ts";
import { checkUid, clampAt, lines, memberOf, nowMs, seen, tidy } from "./common.ts";

const MAX_RECIPES = 5000;

type RecipeArgs = {
  recipeUid: string;
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
};

/** Count the household's recipes once per change, not once per recipe (an import of 5000 counted 12.5 million). */
function recipeCount(ctx: any, householdId: bigint) {
  let n = 0;
  for (const _ of ctx.db.recipe.householdId.filter(householdId)) n++;
  return n;
}

/** Add or change one recipe; count is the household's recipe count, kept up to date across a batch. */
function putRecipeCore(ctx: any, m: any, at: bigint, a: RecipeArgs, count: { n: number }) {
  checkUid(a.recipeUid);
  const name = tidy(a.name);
  if (!name) throw new SenderError("a recipe needs a name");
  if (name.length > 160) throw new SenderError("a recipe name is at most 160 characters");
  const source = tidy(a.source),
    servings = tidy(a.servings),
    tags = tidy(a.tags);
  if (source.length > 600 || servings.length > 60 || tags.length > 300)
    throw new SenderError("a recipe field is too long");
  const row = {
    uid: a.recipeUid,
    householdId: m.householdId,
    name,
    source,
    servings,
    tags,
    ingredients: lines(a.ingredients, 300, 20000, "ingredient list"),
    steps: lines(a.steps, 600, 60000, "directions"),
    notes: lines(a.notes, 300, 20000, "notes"),
  };
  const old = ctx.db.recipe.uid.find(a.recipeUid);
  if (old) {
    if (old.householdId !== m.householdId || old.at > at) return;
    ctx.db.recipe.uid.update({ ...old, ...row, at });
  } else {
    if (count.n >= MAX_RECIPES) throw new SenderError(`a recipe box holds at most ${MAX_RECIPES} recipes`);
    ctx.db.recipe.insert({ ...row, at, addedBy: m.name, addedAt: BigInt(nowMs(ctx)) });
    count.n++;
  }
}

const recipeFields = {
  recipeUid: t.string(),
  name: t.string(),
  source: t.string(),
  servings: t.string(),
  ingredients: t.string(),
  steps: t.string(),
  notes: t.string(),
  tags: t.string(),
};

/** Add or change a recipe in the household's recipe box. The newest change wins. */
export const putRecipe = spacetimedb.reducer({ changeId: t.string(), clientAt: t.u64(), ...recipeFields }, (ctx, a) => {
  const m = memberOf(ctx);
  if (seen(ctx, a.changeId)) return;
  const at = clampAt(ctx, a.clientAt);
  if (at === 0n) return;
  putRecipeCore(ctx, m, at, a, { n: ctx.db.recipe.uid.find(a.recipeUid) ? 0 : recipeCount(ctx, m.householdId) });
});

const RECIPE_BATCH = 25;

/**
 * Up to 25 recipes in one change, for imports: one round trip and one count. All or none: a bad one fails the batch.
 */
export const putRecipes = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), recipes: t.array(t.object("RecipeIn", recipeFields)) },
  (ctx, { changeId, clientAt, recipes }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const at = clampAt(ctx, clientAt);
    if (at === 0n) return;
    if (recipes.length > RECIPE_BATCH) throw new SenderError(`at most ${RECIPE_BATCH} recipes at once`);
    const count = { n: recipeCount(ctx, m.householdId) };
    for (const r of recipes) putRecipeCore(ctx, m, at, r, count);
  },
);

export const deleteRecipe = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), recipeUid: t.string() },
  (ctx, { changeId, recipeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const r = ctx.db.recipe.uid.find(recipeUid);
    if (r && r.householdId === m.householdId) ctx.db.recipe.uid.delete(recipeUid);
  },
);

const MAX_MEALS = 1500;

/**
 * Plan a meal on a day, or change one. The newest change wins. A household keeps its last MAX_MEALS; older ones go
 * first.
 */
export const putMeal = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    mealUid: t.string(),
    day: t.string(),
    recipeUid: t.string(),
    text: t.string(),
  },
  (ctx, a) => {
    const m = memberOf(ctx);
    if (seen(ctx, a.changeId)) return;
    const at = clampAt(ctx, a.clientAt);
    if (at === 0n) return;
    checkUid(a.mealUid);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.day)) throw new SenderError("a meal needs a day");
    if (a.recipeUid) checkUid(a.recipeUid);
    const text = tidy(a.text);
    if (!text) throw new SenderError("a meal needs a name");
    if (text.length > 160) throw new SenderError("a meal name is at most 160 characters");
    const row = { uid: a.mealUid, householdId: m.householdId, day: a.day, recipeUid: a.recipeUid, text };
    const old = ctx.db.meal.uid.find(a.mealUid);
    if (old) {
      if (old.householdId !== m.householdId || old.at > at) return;
      ctx.db.meal.uid.update({ ...old, ...row, at });
      return;
    }
    const all = [...ctx.db.meal.householdId.filter(m.householdId)];
    if (all.length >= MAX_MEALS) {
      all.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
      for (const x of all.slice(0, all.length - MAX_MEALS + 1)) ctx.db.meal.uid.delete(x.uid);
    }
    ctx.db.meal.insert({ ...row, at, addedBy: m.name, addedAt: BigInt(nowMs(ctx)) });
  },
);

export const deleteMeal = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), mealUid: t.string() },
  (ctx, { changeId, mealUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const r = ctx.db.meal.uid.find(mealUid);
    if (r && r.householdId === m.householdId) ctx.db.meal.uid.delete(mealUid);
  },
);
