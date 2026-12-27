// An item on the list has a new name: whether the recipes it is for say so too.
import { useState } from "react";
import { Typed } from "./fields.tsx";
import { ingredientItem } from "../../../shared/ingredients.ts";
import { plainWord, type Renamed, renamedRecipe } from "../../../shared/recipe-rename.ts";
import { called, namesOf, type ForRecipe, type Item, type Snapshot } from "../overlay.ts";
import * as S from "../store.ts";
import { Sheet } from "./Sheet.tsx";
import { t } from "../words.ts";

export type RecipeRename = Renamed & { recipe: S.Recipe; link: ForRecipe; line: string };

/** What would change in the recipes the item is for. Empty: there is nothing to ask. */
export function recipeRenames(d: Snapshot, item: Item, to: string): RecipeRename[] {
  const known = namesOf(d),
    main = (n: string) => called(d.also, d.known, n).name,
    texts = (d.recipes ?? []).map(r => r.ingredients),
    usual = (w: string) => plainWord(w, texts);
  return (item.recipes ?? []).flatMap(link => {
    const recipe = d.recipes?.find(r => r.uid === link.uid);
    if (!recipe || recipe.partial) return []; // without its text there is nothing to show, or to save
    const of = (text: string, by: string) => renamedRecipe(text, by, item.name, to, known, main, usual),
      now = of(recipe.ingredients, link.line);
    if (!now) return [];
    const line = link.line
      .split("; ")
      .map(l => (ingredientItem(l) && of(l, l)?.ingredients) || l)
      .join("; ");
    return [{ ...now, recipe, link, line }];
  });
}

export function RenameInRecipes({
  itemUid,
  changes,
  onClose,
}: {
  itemUid: string;
  changes: RecipeRename[];
  onClose: () => void;
}) {
  const many = changes.length > 1,
    [off, setOff] = useState<string[]>([]),
    picked = changes.filter(c => !off.includes(c.recipe.uid));
  return (
    <Sheet
      title={many ? t("Update the recipes too?") : t("Update the recipe too?")}
      close={t("Skip")}
      onClose={onClose}
    >
      <ul className="plainlist renames">
        {changes.map(({ recipe: r, lines }) => (
          <li key={r.uid}>
            {many ? (
              <label className="tick">
                <input
                  type="checkbox"
                  checked={!off.includes(r.uid)}
                  onChange={() => setOff(off.includes(r.uid) ? off.filter(u => u !== r.uid) : [...off, r.uid])}
                />
                <b>
                  <Typed>{r.name}</Typed>
                </b>
              </label>
            ) : (
              <b>
                <Typed>{r.name}</Typed>
              </b>
            )}
            {lines.map((l, i) => (
              <dl key={i}>
                <dt>{t("From")}</dt>
                <dd>{l.was}</dd>
                <dt>{t("To")}</dt>
                <dd>{l.now}</dd>
              </dl>
            ))}
          </li>
        ))}
      </ul>
      <div className="foot">
        <button
          className="primary"
          disabled={!picked.length}
          onClick={() => {
            S.renameInRecipes(itemUid, picked);
            onClose();
          }}
        >
          {t("Update")}
        </button>
      </div>
    </Sheet>
  );
}
