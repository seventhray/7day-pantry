// A recipe's categories on the screen: the row that picks one in the recipe box, the sheet that renames and deletes
// them, and the part of a recipe's form that ticks them. What they are is in shared/categories.ts.
import { useState } from "react";
import * as S from "../store.ts";
import { isEnter, RenameField, Typed } from "./fields.tsx";
import { ConfirmSheet, Sheet } from "./Sheet.tsx";
import { TrashIcon, ViewIcon } from "./icons.tsx";
import { Tab, Tabs } from "./Tabs.tsx";
import {
  categoriesIn,
  categoriesOf,
  categoryLine,
  categoryName,
  namesTyped,
  recategorized,
  sameCategory,
} from "../../../shared/categories.ts";
import { t, many } from "../words.ts";

type Recipe = S.Recipe;
/** Stands for the recipes with none: a name never has a comma. */
const NONE = ",";
const count = (n: number) => many(n, "{n} recipe", "{n} recipes");
let last = ""; // the one picked, for as long as the app is open: another tab and back is the same shelf

/** Which category is picked ('' for all), and the recipes in it. One that is gone meanwhile counts as not picked. */
export function useCategory(recipes: Recipe[]) {
  const [picked, setPicked] = useState(last),
    all = categoriesIn(recipes),
    none = recipes.filter(r => !categoriesOf(r.tags).length);
  const at =
    picked === NONE
      ? all.length && none.length
        ? NONE
        : ""
      : (all.find(c => sameCategory(c.name, picked))?.name ?? "");
  return {
    all,
    none: none.length,
    at,
    pick: (c: string) => {
      last = c;
      setPicked(c);
    },
    name: at === NONE ? "" : at,
    shown: at === NONE ? none : at ? recipes.filter(r => categoriesOf(r.tags).some(c => sameCategory(c, at))) : recipes,
  };
}

export function CategoryBar({ of, onEdit }: { of: ReturnType<typeof useCategory>; onEdit: () => void }) {
  const tab = (v: string, name: string) => (
    <Tab key={v} on={of.at === v} name={name} onPick={() => of.pick(of.at === v ? "" : v)}>
      {v && v !== NONE ? <Typed>{name}</Typed> : name}
    </Tab>
  );
  return (
    <div className="tab-row recipe-cats">
      <Tabs label={t("Category")} on={of.at}>
        {tab("", t("All"))}
        {of.all.map(c => tab(c.name, c.name))}
        {of.none > 0 && tab(NONE, t("Uncategorized"))}
      </Tabs>
      <button
        className="icon small-icon"
        aria-label={t("Edit categories")}
        title={t("Edit categories")}
        onClick={onEdit}
      >
        <ViewIcon size={20} />
      </button>
    </div>
  );
}

/** Every category, to rename or delete. Both write each recipe that has it, so all of them have to be here first. */
export function CategorySheet({ recipes, onClose }: { recipes: Recipe[]; onClose: () => void }) {
  const all = categoriesIn(recipes),
    waits = recipes.some(r => r.partial);
  const [ask, setAsk] = useState<{ text: string; yes: string; onYes: () => void } | null>(null),
    [note, setNote] = useState(""),
    [turn, setTurn] = useState(0);
  const change = (from: string, to: string) => {
    const has = recipes.filter(r => categoriesOf(r.tags).some(c => sameCategory(c, from))),
      next = has.flatMap(r => {
        const tags = recategorized(r.tags, from, to);
        return tags === null ? [] : [{ ...r, tags }];
      });
    S.changeRecipes(
      next,
      to ? t("Renamed {from}", { from }) : t("Deleted {from}", { from }),
      has.filter(r => next.some(x => x.uid === r.uid)),
    );
    setNote(
      next.length < has.length
        ? many(
            has.length - next.length,
            "{n} recipe had no room for the longer name.",
            "{n} recipes had no room for the longer name.",
          )
        : "",
    );
  };
  const rename = (from: string, typed: string) => {
    const to = categoryName(typed),
      other = all.find(c => sameCategory(c.name, to) && !sameCategory(c.name, from));
    if (!to || to === from) return setTurn(turn + 1);
    if (!other) return change(from, to);
    setAsk({
      text: many(
        all.find(c => c.name === from)?.count ?? 0,
        "{other} already exists. Move the {n} recipe in {from} there?",
        "{other} already exists. Move the {n} recipes in {from} there?",
        { other: other.name, from },
      ),
      yes: t("Move"),
      onYes: () => change(from, other.name),
    });
  };
  return (
    <Sheet title={t("Categories")} onClose={onClose}>
      {waits && (
        <p className="muted" role="status">
          {t("You can edit categories once all recipes have loaded.")}
        </p>
      )}
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
      {!all.length && <p className="muted">{t("No categories yet. Add them when you edit a recipe.")}</p>}
      <ul className="plainlist cat-list">
        {all.map(c => (
          <li key={`${c.name} ${turn}`} className="listrow">
            {waits ? (
              <span className="grow">
                <Typed>{c.name}</Typed>
              </span>
            ) : (
              <RenameField
                value={c.name}
                label={t("Name of the category {name}", { name: c.name })}
                most={60}
                onSave={v => rename(c.name, v)}
              />
            )}
            <span className="muted">{count(c.count)}</span>
            <button
              className="icon small-icon"
              disabled={waits}
              aria-label={t("Delete {name}", { name: c.name })}
              title={t("Delete")}
              onClick={() =>
                setAsk({
                  text: many(
                    c.count,
                    "Delete {name}? It will be removed from {n} recipe. The recipes themselves stay.",
                    "Delete {name}? It will be removed from {n} recipes. The recipes themselves stay.",
                    { name: c.name },
                  ),
                  yes: t("Delete"),
                  onYes: () => change(c.name, ""),
                })
              }
            >
              <TrashIcon size={18} />
            </button>
          </li>
        ))}
      </ul>
      {ask && (
        <ConfirmSheet
          {...ask}
          onClose={() => {
            setAsk(null);
            setTurn(turn + 1);
          }}
        />
      )}
    </Sheet>
  );
}

/** What was typed goes with those ticked: one the household has already, in its spelling. */
export function withTyped(tags: string, typed: string, all: string[]): string {
  return categoryLine([tags, ...namesTyped(typed).map(t => all.find(a => sameCategory(a, t)) ?? t)]);
}
/** In a recipe's form: the household's categories to tick, and a new one. */
export function CategoryPicker({
  tags,
  typed,
  onChange,
}: {
  tags: string;
  /** In the box for a new one. */ typed: string;
  onChange: (tags: string, typed: string) => void;
}) {
  const d = S.useList(),
    all = categoriesIn(d.recipes ?? []).map(c => c.name),
    on = categoriesOf(tags),
    has = (c: string) => on.some(x => sameCategory(x, c)),
    [full, setFull] = useState(false);
  const shown = [...all, ...on.filter(c => !all.some(a => sameCategory(a, c)))];
  /** want: those that should be in it by now. Without room for one, it says so. */
  const put = (next: string, want: string[], left: string) => {
    const now = categoriesOf(next);
    setFull(want.some(w => !now.some(c => sameCategory(c, w))));
    onChange(next, left);
  };
  const add = () => put(withTyped(tags, typed, all), namesTyped(typed), "");
  return (
    <div className="cat-pick" role="group" aria-label={t("Categories")}>
      <span className="cat-title">{t("Categories")}</span>
      {shown.length > 0 && (
        <div className="chipwrap">
          {shown.map(c => (
            <button
              type="button"
              key={c}
              className={has(c) ? "chip small on" : "chip small"}
              aria-pressed={has(c)}
              onClick={() =>
                has(c)
                  ? put(categoryLine(on.filter(x => !sameCategory(x, c))), [], typed)
                  : put(categoryLine([...on, c]), [c], typed)
              }
            >
              <Typed>{c}</Typed>
            </button>
          ))}
        </div>
      )}
      <div className="inline">
        <input
          value={typed}
          onChange={e => onChange(tags, e.target.value)}
          onKeyDown={e => {
            if (isEnter(e)) {
              e.preventDefault();
              add();
            }
          }}
          maxLength={60}
          placeholder={t("New category")}
          aria-label={t("New category")}
          autoComplete="off"
        />
        <button
          type="button"
          className="primary small"
          disabled={!typed.trim()}
          onClick={add}
          aria-label={t("Add category")}
        >
          {t("Add")}
        </button>
      </div>
      {full && (
        <p className="error" role="alert">
          {t("This recipe has no room for another category.")}
        </p>
      )}
    </div>
  );
}

/** A recipe's own, from its page. Nothing changes before Save: Cancel and Back leave the recipe as it was. */
export function RecipeCategories({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const d = S.useList(),
    [tags, setTags] = useState(recipe.tags),
    [typed, setTyped] = useState("");
  const save = () => {
    const now = withTyped(
      tags,
      typed,
      categoriesIn(d.recipes ?? []).map(c => c.name),
    );
    // Onto the recipe as it is now: someone may have edited it while this was open.
    const latest = d.recipes?.find(r => r.uid === recipe.uid);
    if (latest && !latest.partial && now !== latest.tags) S.putRecipe({ ...latest, tags: now });
    onClose();
  };
  return (
    <Sheet title={t("Categories")} onClose={onClose} close={t("Cancel")}>
      <h3>
        <Typed>{recipe.name}</Typed>
      </h3>
      <CategoryPicker
        tags={tags}
        typed={typed}
        onChange={(x, y) => {
          setTags(x);
          setTyped(y);
        }}
      />
      <button className="primary" onClick={save}>
        {t("Save")}
      </button>
    </Sheet>
  );
}
