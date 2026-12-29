// The recipe box: search, sort, export.
import { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { loose } from "../parse.ts";
import { Dots, Typed, Written } from "./fields.tsx";
import { inOrder } from "../locale.ts";
import { dayKey } from "../days.ts";
import { type ExportKind, exportFile, toText } from "../exports.ts";
import { has } from "../extras.ts";
import { saveFile } from "../save-file.ts";
import * as S from "../store.ts";
import { useCategory, CategoryBar, CategorySheet } from "./Categories.tsx";
import { BackIcon, PlusIcon, ExportIcon, ImportIcon, OpenIcon } from "./icons.tsx";
import { RecipeEditor } from "./RecipeEditor.tsx";
import { RecipeSheet } from "./PlanSheet.tsx";
import { RecipeView } from "./RecipeView.tsx";
import { useBack } from "./Sheet.tsx";
import { useSome } from "./some.tsx";
import { wordsOf } from "../recipe-words.ts";
import { categoriesSaid } from "../format.ts";
import { t, w, many } from "../words.ts";
import { rich } from "./rich.tsx";

export type Recipe = S.Recipe;

/** A screen of the Recipes tab: a title and what goes under it. */
/** beside: a button on the title's line, at its end. */
function Page({
  title,
  beside,
  children,
}: {
  title: React.ReactNode;
  beside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="page">
      <div className="page-top">
        <h1 className="page-title">{title}</h1>
        {beside}
      </div>
      {children}
    </section>
  );
}

type RecipeSort = "name" | "new" | "made" | "few";

/** What the recipes can be sorted by, each way, in one menu beside Search (a row of buttons before). */
const SORTS: [string, string][] = [
  ["name up", w("Name, A to Z")],
  ["name down", w("Name, Z to A")],
  ["new down", w("Newest first")],
  ["new up", w("Oldest first")],
  ["made down", w("Recently made")],
  ["made up", w("Not made lately")],
  ["few up", w("Fewest ingredients")],
  ["few down", w("Most ingredients")],
];

const SORT_KEY = "list.recipeSort";

/** Kept as "made down". One kept before directions ("made") has the first of its two. */
const recipeSort = (): string => {
  let v = "";
  try {
    v = localStorage.getItem(SORT_KEY) ?? "";
  } catch {
    /* the default */
  }
  return (SORTS.find(s => s[0] === v) ?? SORTS.find(s => s[0].split(" ")[0] === v) ?? SORTS[0]!)[0];
};

/** A name from its first letter or number on: "🍓 Soft oat bars" is under S. */
const letters = (name: string) => name.replace(/^[^\p{L}\p{N}]+/u, "") || name;

/** A search for recipes in the device's browser, by the same search engine as for stores (shared/stores.ts). */
const onTheWeb = (q: string) =>
  `https://duckduckgo.com/?q=${encodeURIComponent(!q.trim() ? "recipes" : /\brecipes?\b/i.test(q) ? q.trim() : `${q.trim()} recipe`)}`;

/** The Recipes tab: the recipe box to browse and read, one recipe at a time. */
export function RecipeBox({ onImport }: { onImport: () => void }) {
  const d = S.useList();
  const [open, setOpenRaw] = useState<string | null>(() => S.wantedRecipe() || null); // a recipe's uid, or "new"
  const at = useRef(0); // how far down the recipes were, for the way back
  const setOpen = (v: string | null) => {
    if (!open) at.current = scrollY;
    setOpenRaw(v);
    scrollTo(0, 0);
  };
  useLayoutEffect(() => {
    if (!open && at.current) scrollTo(0, at.current);
  }, [open]);
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState<Recipe | null>(null); // the one whose + was tapped
  const [exporting, setExporting] = useState<Recipe[] | null>(null);
  // Asked for by the tab before, or by a tap on a cooking timer while this one is open.
  useEffect(() => {
    const uid = S.takeWantedRecipe();
    if (!uid) return;
    setEditing(false);
    setExporting(null);
    if (uid !== open) setOpen(uid);
  });
  const [order, setOrder] = useState(recipeSort),
    [sort, way] = order.split(" ") as [RecipeSort, string],
    down = way === "down";
  const setSort = (v: string) => {
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {
      /* this visit */
    }
    setOrder(v);
  };
  const recipes = useMemo(() => {
    const today = dayKey(new Date()),
      made = new Map<string, string>(); // recipe -> the last day it was on the meal plan, up to today
    for (const m of d.meals ?? [])
      if (m.recipeUid && m.day <= today && m.day > (made.get(m.recipeUid) ?? "")) made.set(m.recipeUid, m.day);
    // Worked out once for each recipe, not each time two are compared: with thousands of them a phone felt it.
    const count = new Map(
        sort === "few"
          ? (d.recipes ?? []).map(r => [r.uid, r.ingredients.split("\n").filter(l => l.trim()).length])
          : [],
      ),
      howMany = (r: Recipe) => count.get(r.uid) ?? 0;
    const name = new Map((d.recipes ?? []).map(r => [r.uid, letters(r.name)])),
      byName = (a: Recipe, b: Recipe) => inOrder(name.get(a.uid)!, name.get(b.uid)!);
    // What has nothing to sort by (never made, no ingredients) comes last either way.
    const none = (r: Recipe) => Number(sort === "made" ? !made.has(r.uid) : sort === "few" ? !howMany(r) : false),
      turn = down ? -1 : 1;
    const by = (a: Recipe, b: Recipe) =>
      sort === "new"
        ? a.addedAt - b.addedAt
        : sort === "made"
          ? (made.get(a.uid) ?? "").localeCompare(made.get(b.uid) ?? "")
          : sort === "few"
            ? howMany(a) - howMany(b)
            : byName(a, b);
    return [...(d.recipes ?? [])].sort((a, b) => none(a) - none(b) || turn * by(a, b) || byName(a, b));
  }, [d.recipes, d.meals, sort, down]);
  const cat = useCategory(recipes),
    [cats, setCats] = useState(false),
    some = !!q.trim() || !!cat.at;
  const shown = q.trim() ? cat.shown.filter(r => wordsOf(r).includes(loose(q))) : cat.shown,
    [drawn, end] = useSome(shown, `${q} ${cat.at} ${order}`);
  const loading = recipes.filter(r => r.partial).length;
  const current = open && open !== "new" ? recipes.find(r => r.uid === open) : undefined;
  useBack(!!open, () => setOpen(null));
  useBack(editing, () => setEditing(false));

  if (exporting) {
    return (
      <Page title={t("Export")}>
        <button className="plain small with-icon back" onClick={() => setExporting(null)}>
          <BackIcon size={16} /> {exporting.length === 1 ? exporting[0].name : t("All recipes")}
        </button>
        <ExportView recipes={exporting} />
      </Page>
    );
  }
  if (open === "new" || (current && editing)) {
    return (
      <Page title={current ? t("Edit recipe") : t("New recipe")}>
        <RecipeEditor
          recipe={current}
          onDone={uid => {
            setEditing(false);
            setOpen(uid ?? (current ? current.uid : null));
          }}
        />
      </Page>
    );
  }
  if (current) {
    return (
      <Page title={<Typed>{current.name}</Typed>}>
        <div className="recipe-top">
          <button className="plain small with-icon back" onClick={() => setOpen(null)}>
            <BackIcon size={16} /> {t("All recipes")}
          </button>
          <button
            className="chip small"
            disabled={current.partial}
            onClick={() => setEditing(true)}
            aria-label={t("Edit recipe")}
          >
            {t("Edit")}
          </button>
          <button className="chip small" disabled={current.partial} onClick={() => setExporting([current])}>
            {t("Export")}
          </button>
          <button
            className="chip small danger-text"
            disabled={current.partial}
            onClick={() => {
              S.deleteRecipe(current);
              setOpen(null);
            }}
            aria-label={t("Delete recipe")}
          >
            {t("Delete")}
          </button>
        </div>
        <RecipeView key={current.uid} recipe={current} />
      </Page>
    );
  }
  return (
    <Page
      title={t("Recipes")}
      beside={
        <button className="primary small with-icon" onClick={() => setOpen("new")}>
          <PlusIcon size={16} /> {t("New recipe")}
        </button>
      }
    >
      <div className="inline recipe-files">
        <button className="plain small with-icon" onClick={onImport}>
          <ImportIcon size={16} /> {t("Import")}
        </button>
        {recipes.length > 0 && (
          <button
            className="plain small with-icon"
            disabled={loading > 0 || !shown.length}
            onClick={() => setExporting(shown)}
          >
            <ExportIcon size={16} /> {some && shown.length ? t("Export {n}", { n: shown.length }) : t("Export")}
          </button>
        )}
      </div>
      {loading > 0 && (
        <p className="muted" role="status">
          {d.state !== "offline"
            ? t("Loading {loading} of {n} recipes…", { loading, n: recipes.length })
            : t("{loading} of {n} recipes haven't downloaded yet. Connect to the internet to load them.", {
                loading,
                n: recipes.length,
              })}
        </p>
      )}
      <div className="recipe-find">
        {/* Never narrower than its hint: in a longer language the sorting goes under it. */}
        <span className="as-wide" data-says={t("Search recipes")}>
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={t("Search recipes")}
            aria-label={t("Search recipes")}
          />
        </span>
        {recipes.length > 1 && (
          <select value={order} onChange={e => setSort(e.target.value)} aria-label={t("Sort recipes")}>
            {SORTS.map(([v, label]) => (
              <option key={v} value={v}>
                {t(label)}
              </option>
            ))}
          </select>
        )}
      </div>
      {cat.all.length > 0 && <CategoryBar of={cat} onEdit={() => setCats(true)} />}
      {recipes.length === 0 ? (
        <p className="muted">
          {has("pictures")
            ? t(
                "No recipes yet. Import them from another recipe app, a recipe link, a file or a screenshot, or add one by hand.",
              )
            : t("No recipes yet. Import them from another recipe app, a recipe link or a file, or add one by hand.")}
        </p>
      ) : (
        <ul className="plainlist recipes">
          {drawn.map(r => (
            <li key={r.uid} className="recipe-line">
              <button className="recipe-row" onClick={() => setOpen(r.uid)}>
                <b>
                  <Typed>{r.name}</Typed>
                </b>
                <span className="muted">
                  <Dots
                    of={[
                      r.servings && <Written>{r.servings}</Written>,
                      (!r.partial || !!r.ingredients) &&
                        many(r.ingredients ? r.ingredients.split("\n").length : 0, "{n} ingredient", "{n} ingredients"),
                      r.tags && <Typed>{categoriesSaid(r.tags)}</Typed>,
                    ]}
                  />
                </span>
              </button>
              <button
                className="icon small-icon recipe-plus"
                aria-label={t("Add {name}", { name: r.name })}
                aria-haspopup="dialog"
                onClick={() => setAdding(r)}
              >
                <PlusIcon size={20} />
              </button>
            </li>
          ))}
          {end}
          {shown.length === 0 && (
            <li className="muted">
              {cat.name
                ? t('No recipe in {category} matches "{q}".', { category: cat.name, q: q.trim() })
                : t('No recipe matches "{q}".', { q: q.trim() })}
            </li>
          )}
        </ul>
      )}
      <a className="plain small with-icon web-search" href={onTheWeb(q)} target="_blank" rel="noreferrer">
        {q.trim() ? t('Search for "{q}" online', { q: q.trim() }) : t("Search for recipes online")}{" "}
        <OpenIcon size={14} />
      </a>
      {adding && <RecipeSheet recipe={adding} onClose={() => setAdding(null)} />}
      {cats && <CategorySheet recipes={recipes} onClose={() => setCats(false)} />}
    </Page>
  );
}

/**
 * Export: the recipes as a file for another app or to keep. On a phone the file goes to the share sheet
 * (save to Files, send in a message); elsewhere it downloads. Text can be copied too.
 */
const KINDS: [ExportKind, string, string][] = [
  ["paprika", w("Paprika file"), w("Opens in Paprika, Mealie and Tandoor.")],
  ["json", w("Recipe JSON"), w("Read by most recipe apps.")],
  ["text", w("Text"), w("For reading and printing.")],
];

function ExportView({ recipes }: { recipes: Recipe[] }) {
  const [kind, setKind] = useState<ExportKind>("paprika");
  const [status, setStatus] = useState("");
  const save = async () => {
    setStatus("");
    const f = await exportFile(recipes, kind);
    const file = new File([f.data], f.name, { type: f.type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: f.name });
        setStatus(t("Shared {name}.", { name: f.name }));
      } catch (e) {
        if ((e as Error).name !== "AbortError") setStatus(t("Couldn't share it."));
      }
      return;
    }
    saveFile(file);
    setStatus(t("Saved {name}.", { name: f.name }));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recipes.map(toText).join("\n\n---\n\n"));
      setStatus(t("Copied."));
    } catch {
      setStatus(t("Couldn't copy. Use Save instead."));
    }
  };
  return (
    <div className="export">
      {recipes.length > 1 && <p className="muted">{t("{n} recipes", { n: recipes.length })}</p>}
      <fieldset className="kinds">
        <legend className="visually-hidden">{t("Format")}</legend>
        {KINDS.map(([k, label, sub]) => (
          <label key={k} className={k === kind ? "kind on" : "kind"}>
            <input
              type="radio"
              name="export-format"
              className="visually-hidden"
              checked={k === kind}
              onChange={() => {
                setKind(k);
                setStatus("");
              }}
            />
            <b>{t(label)}</b>
            <span className="muted">{t(sub)}</span>
          </label>
        ))}
      </fieldset>
      <div className="inline">
        <button className="primary" onClick={save} aria-label={t("Save file")}>
          {t("Save")}
        </button>
        {kind === "text" && (
          <button className="plain small" onClick={copy}>
            {t("Copy")}
          </button>
        )}
      </div>
      {status && (
        <p className="muted" role="status">
          {status}
        </p>
      )}
    </div>
  );
}
