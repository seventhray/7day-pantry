// The server sends the recipe box of a household in words as an index. Each recipe's text is asked for once per
// change and kept on the device, so the box still reads, searches and exports with no signal.
import type { Op, Recipe, RecipeText } from "../overlay.ts";
import { app, bump, n } from "./base.ts";
import { disk } from "./storage.ts";

type RecipeRow = Omit<Recipe, "ingredients" | "steps" | "notes" | "partial">;

export const texts = new Map<string, RecipeText>();
export const drafts = new Map<string, RecipeText>(); // this phone's own changes: as good as the server's text until it arrives
let wanted = ""; // the open recipe: asked for first
let fetchingTexts = false;

export function withText(r: RecipeRow): Recipe {
  const t = texts.get(r.uid),
    draft = drafts.get(r.uid);
  const current = t?.at === r.at ? t : draft?.at === r.at ? draft : undefined,
    shown = current ?? t ?? draft;
  return {
    ...r,
    ingredients: shown?.ingredients ?? "",
    steps: shown?.steps ?? "",
    notes: shown?.notes ?? "",
    partial: current ? undefined : true,
  };
}

export function noteDrafts(op: Op) {
  const list =
    op.reducer === "putRecipe"
      ? [op.args]
      : op.reducer === "putRecipes"
        ? (op.args.recipes as Record<string, unknown>[])
        : [];
  for (const r of list)
    drafts.set(String(r.recipeUid), {
      uid: String(r.recipeUid),
      at: n(op.args.clientAt),
      ingredients: String(r.ingredients ?? ""),
      steps: String(r.steps ?? ""),
      notes: String(r.notes ?? ""),
    });
}

/** Ask for the texts this phone lacks, up to 100 at a time, and drop those whose recipe is gone. */
export async function fetchTexts() {
  if (fetchingTexts || !app.conn || !app.serverRead || !app.cache.household || app.keeper) return; // encrypted: they are all here
  const here = new Set((app.cache.recipes ?? []).map(r => r.uid)),
    gone = [...texts.keys()].filter(uid => !here.has(uid));
  if (gone.length) {
    for (const uid of gone) texts.delete(uid);
    void disk.saveTexts([], gone).catch(() => {});
  }
  fetchingTexts = true;
  const c = app.conn;
  try {
    while (c === app.conn && app.state === "online") {
      const lack = (app.cache.recipes ?? [])
        .filter(r => texts.get(r.uid)?.at !== r.at)
        .sort((a, b) => Number(b.uid === wanted) - Number(a.uid === wanted) || b.at - a.at)
        .slice(0, 100);
      if (!lack.length) return;
      const got: RecipeText[] = (
        await Promise.race([
          (c.procedures as any).recipeTexts({ uids: lack.map(r => r.uid) }) as Promise<any[]>,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20000)),
        ])
      ).map(t => ({ uid: t.uid, at: n(t.at), ingredients: t.ingredients, steps: t.steps, notes: t.notes }));
      // An answer newer than the index, or none, is settled by the index's next update, which asks again.
      if (!got.some(t => lack.some(r => r.uid === t.uid && r.at === t.at))) return;
      for (const t of got) {
        texts.set(t.uid, t);
        drafts.delete(t.uid);
      }
      app.cache = { ...app.cache, recipes: (app.cache.recipes ?? []).map(withText) };
      void disk.saveTexts(got, []).catch(() => {}); // no room: they are asked for again next time
      bump();
    }
  } catch (e: any) {
    console.info(`[list] recipe texts: ${e?.message ?? e}`);
  } finally {
    // asked for again at the next update or connection
    fetchingTexts = false;
  }
}

/** The recipe on screen: its text comes before the others'. */
export function wantRecipeText(uid: string) {
  wanted = uid;
  void fetchTexts();
}
