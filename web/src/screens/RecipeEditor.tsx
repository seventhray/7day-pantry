// Writing or changing a recipe.
import { useState } from "react";
import { categoriesIn } from "../../../shared/categories.ts";
import * as S from "../store.ts";
import { withTyped, CategoryPicker } from "./Categories.tsx";
import type { Recipe } from "./Recipes.tsx";
import { t } from "../words.ts";

const blank = (): S.ImportedRecipe => ({
  name: "",
  source: "",
  servings: "",
  ingredients: "",
  steps: "",
  notes: "",
  tags: "",
});

/** A recipe typed or changed by hand. Ingredients and directions are one per line. */
export function RecipeEditor({ recipe, onDone }: { recipe?: Recipe; onDone: (uid?: string) => void }) {
  // What was typed and not saved is there again: another tab, or Back, closes this without asking.
  const id = recipe?.uid ?? "new",
    [kept] = useState(() => S.recipeDraft(id)),
    [r, setR] = useState<S.ImportedRecipe>(kept ?? (recipe ? { ...recipe } : blank())),
    [restored, setRestored] = useState(!!kept);
  // A category typed and not added yet goes with what is kept and saved: nothing typed is lost.
  const d = S.useList(),
    [typed, setTyped] = useState(""),
    whole = (x: S.ImportedRecipe, t: string) => ({
      ...x,
      tags: withTyped(
        x.tags,
        t,
        categoriesIn(d.recipes ?? []).map(c => c.name),
      ),
    });
  const put = (next: S.ImportedRecipe, t = typed) => {
    setR(next);
    setTyped(t);
    S.keepRecipeDraft(id, whole(next, t));
  };
  const set = (k: keyof S.ImportedRecipe) => (e: { target: { value: string } }) => put({ ...r, [k]: e.target.value });
  const save = () => {
    if (!r.name.trim()) return;
    S.keepRecipeDraft(id, null);
    onDone(S.putRecipe({ ...whole(r, typed), uid: recipe?.uid }));
  };
  return (
    <form
      className="recipe-edit"
      onSubmit={e => {
        e.preventDefault();
        save();
      }}
    >
      {restored && (
        <div className="hint" role="status">
          <span>{t("Your unsaved changes were restored.")}</span>
          <button
            type="button"
            className="plain small"
            onClick={() => {
              S.keepRecipeDraft(id, null);
              setR(recipe ? { ...recipe } : blank());
              setTyped("");
              setRestored(false);
            }}
          >
            {t("Discard")}
          </button>
        </div>
      )}
      <label>
        {t("Name")}
        <input value={r.name} onChange={set("name")} maxLength={160} required autoFocus={!recipe} />
      </label>
      <label>
        {t("Servings")}
        <input value={r.servings} onChange={set("servings")} maxLength={60} placeholder={t("4 servings")} />
      </label>
      <CategoryPicker tags={r.tags} typed={typed} onChange={(tags, t) => put({ ...r, tags }, t)} />
      <div className="recipe-parts">
        <label>
          {t("Ingredients, one a line")}
          <textarea
            value={r.ingredients}
            onChange={set("ingredients")}
            rows={8}
            placeholder={t("2 cups flour\n1 cup milk")}
          />
        </label>
        <label>
          {t("Directions, one step a line")}
          <textarea value={r.steps} onChange={set("steps")} rows={8} />
        </label>
      </div>
      <label>
        {t("Notes")}
        <textarea value={r.notes} onChange={set("notes")} rows={3} />
      </label>
      <label>
        {t("Where it's from")}
        <input value={r.source} onChange={set("source")} maxLength={600} placeholder={t("Optional")} />
      </label>
      <div className="foot">
        <button className="primary" disabled={!r.name.trim()} aria-label={t("Save recipe")}>
          {t("Save")}
        </button>
        <button
          type="button"
          className="plain"
          onClick={() => {
            S.keepRecipeDraft(id, null);
            onDone();
          }}
        >
          {t("Cancel")}
        </button>
      </div>
    </form>
  );
}
