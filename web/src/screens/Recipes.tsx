// The recipe box: search, sort, export.
import { useState, useMemo, useEffect } from "react";
import { Typed } from "./fields.tsx";
import { loose } from "../format.ts";
import { IN_ORDER } from "../locale.ts";
import { dayKey } from "../days.ts";
import { type ExportKind, exportFile, toText } from "../exports.ts";
import { has } from "../extras.ts";
import { saveFile } from "../save-file.ts";
import * as S from "../store.ts";
import { useCategory, CategoryBar, CategorySheet } from "./Categories.tsx";
import { BackIcon, PlusIcon, ImportIcon, OpenIcon } from "./icons.tsx";
import { RecipeEditor } from "./RecipeEditor.tsx";
import { RecipeView } from "./RecipeView.tsx";
import { useBack } from "./Sheet.tsx";

export type Recipe = S.Recipe;

/** The recipe box: search, the recipes, and one open recipe (or its editor). */
/** A screen of the Recipes tab: a title and what goes under it. */
function Page({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="page">
      <h1 className="page-title">{title}</h1>
      {children}
    </section>
  );
}

type RecipeSort = "name" | "new" | "made" | "few";

/** What the recipes can be sorted by, each way, in one menu beside Search (a row of buttons before). */
const SORTS: [string, string][] = [
  ["name up", "Name, A to Z"],
  ["name down", "Name, Z to A"],
  ["new down", "Newest first"],
  ["new up", "Oldest first"],
  ["made down", "Recently made"],
  ["made up", "Not made lately"],
  ["few up", "Fewest ingredients"],
  ["few down", "Most ingredients"],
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

/** What a search looks through, made once for each recipe as it is now. */
const searched = new WeakMap<Recipe, string>();

const wordsOf = (r: Recipe) => {
  let s = searched.get(r);
  if (s === undefined) searched.set(r, (s = loose(`${r.name} ${r.tags} ${r.ingredients}`)));
  return s;
};

/** A search for recipes in the device's browser, by the same search engine as for stores (shared/stores.ts). */
const onTheWeb = (q: string) =>
  `https://duckduckgo.com/?q=${encodeURIComponent(!q.trim() ? "recipes" : /\brecipes?\b/i.test(q) ? q.trim() : `${q.trim()} recipe`)}`;

/** The Recipes tab: the recipe box to browse and read, one recipe at a time. */
export function RecipeBox({ listUid, onImport }: { listUid: string; onImport: () => void }) {
  const d = S.useList();
  const [open, setOpenRaw] = useState<string | null>(() => S.wantedRecipe() || null); // a recipe's uid, or "new"
  const setOpen = (v: string | null) => {
    setOpenRaw(v);
    scrollTo(0, 0);
  };
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState("");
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
      many = (r: Recipe) => count.get(r.uid) ?? 0;
    const name = new Map((d.recipes ?? []).map(r => [r.uid, letters(r.name)])),
      byName = (a: Recipe, b: Recipe) => IN_ORDER.compare(name.get(a.uid)!, name.get(b.uid)!);
    // What has nothing to sort by (never made, no ingredients) comes last either way.
    const none = (r: Recipe) => Number(sort === "made" ? !made.has(r.uid) : sort === "few" ? !many(r) : false),
      turn = down ? -1 : 1;
    const by = (a: Recipe, b: Recipe) =>
      sort === "new"
        ? a.addedAt - b.addedAt
        : sort === "made"
          ? (made.get(a.uid) ?? "").localeCompare(made.get(b.uid) ?? "")
          : sort === "few"
            ? many(a) - many(b)
            : byName(a, b);
    return [...(d.recipes ?? [])].sort((a, b) => none(a) - none(b) || turn * by(a, b) || byName(a, b));
  }, [d.recipes, d.meals, sort, down]);
  const cat = useCategory(recipes),
    [cats, setCats] = useState(false),
    some = !!q.trim() || !!cat.at;
  const shown = q.trim() ? cat.shown.filter(r => wordsOf(r).includes(loose(q))) : cat.shown;
  const loading = recipes.filter(r => r.partial).length;
  const current = open && open !== "new" ? recipes.find(r => r.uid === open) : undefined;
  useBack(!!open, () => setOpen(null));
  useBack(editing, () => setEditing(false));

  if (exporting) {
    return (
      <Page title="Export">
        <button className="plain small with-icon back" onClick={() => setExporting(null)}>
          <BackIcon size={16} /> {exporting.length === 1 ? exporting[0].name : "All recipes"}
        </button>
        <ExportView recipes={exporting} />
      </Page>
    );
  }
  if (open === "new" || (current && editing)) {
    return (
      <Page title={current ? "Edit recipe" : "New recipe"}>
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
            <BackIcon size={16} /> All recipes
          </button>
          <button
            className="chip small"
            disabled={current.partial}
            onClick={() => setEditing(true)}
            aria-label="Edit recipe"
          >
            Edit
          </button>
          <button className="chip small" disabled={current.partial} onClick={() => setExporting([current])}>
            Export
          </button>
          <button
            className="chip small danger-text"
            disabled={current.partial}
            onClick={() => {
              S.deleteRecipe(current);
              setOpen(null);
            }}
            aria-label="Delete recipe"
          >
            Delete
          </button>
        </div>
        <RecipeView key={current.uid} recipe={current} listUid={listUid} />
      </Page>
    );
  }
  return (
    <Page title="Recipes">
      <div className="inline">
        <button className="primary small with-icon" onClick={() => setOpen("new")}>
          <PlusIcon size={16} /> New recipe
        </button>
        <button className="plain small with-icon" onClick={onImport}>
          <ImportIcon size={16} /> Import
        </button>
        {recipes.length > 0 && (
          <button className="plain small" disabled={loading > 0 || !shown.length} onClick={() => setExporting(shown)}>
            Export{some && shown.length ? ` ${shown.length}` : ""}
          </button>
        )}
      </div>
      {loading > 0 && (
        <p className="muted" role="status">
          {d.state !== "offline"
            ? `Loading ${loading} of ${recipes.length} recipes…`
            : `${loading} of ${recipes.length} recipes haven't downloaded yet. Connect to the internet to load them.`}
        </p>
      )}
      <div className="recipe-find">
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search recipes"
          aria-label="Search recipes"
        />
        {recipes.length > 1 && (
          <select value={order} onChange={e => setSort(e.target.value)} aria-label="Sort recipes">
            {SORTS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {cat.all.length > 0 && <CategoryBar of={cat} onEdit={() => setCats(true)} />}
      {recipes.length === 0 ? (
        <p className="muted">
          No recipes yet. Import them from another recipe app, a recipe link
          {has("pictures") ? ", a file or a screenshot" : " or a file"}, or add one by hand.
        </p>
      ) : (
        <ul className="plainlist recipes">
          {shown.map(r => (
            <li key={r.uid}>
              <button className="recipe-row" onClick={() => setOpen(r.uid)}>
                <b>
                  <Typed>{r.name}</Typed>
                </b>
                <span className="muted">
                  {[
                    r.servings,
                    r.partial && !r.ingredients
                      ? ""
                      : `${r.ingredients ? r.ingredients.split("\n").length : 0} ${r.ingredients && !r.ingredients.includes("\n") ? "ingredient" : "ingredients"}`,
                    r.tags,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="muted">
              No recipe{cat.name ? ` in ${cat.name}` : ""} matches "{q.trim()}".
            </li>
          )}
        </ul>
      )}
      <a className="plain small with-icon web-search" href={onTheWeb(q)} target="_blank" rel="noreferrer">
        {q.trim() ? `Search for "${q.trim()}" online` : "Search for recipes online"} <OpenIcon size={14} />
      </a>
      {cats && <CategorySheet recipes={recipes} onClose={() => setCats(false)} />}
    </Page>
  );
}

/**
 * Export: the recipes as a file for another app or to keep. On a phone the file goes to the share sheet
 * (save to Files, send in a message); elsewhere it downloads. Text can be copied too.
 */
const KINDS: [ExportKind, string, string][] = [
  ["paprika", "Paprika file", "Opens in Paprika, Mealie and Tandoor."],
  ["json", "Recipe JSON", "Read by most recipe apps."],
  ["text", "Text", "For reading and printing."],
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
        setStatus(`Shared ${f.name}.`);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setStatus("Couldn't share it.");
      }
      return;
    }
    saveFile(file);
    setStatus(`Saved ${f.name}.`);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recipes.map(toText).join("\n\n---\n\n"));
      setStatus("Copied.");
    } catch {
      setStatus("Couldn't copy. Use Save instead.");
    }
  };
  return (
    <div className="export">
      {recipes.length > 1 && <p className="muted">{recipes.length} recipes</p>}
      <fieldset className="kinds">
        <legend className="visually-hidden">Format</legend>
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
            <b>{label}</b>
            <span className="muted">{sub}</span>
          </label>
        ))}
      </fieldset>
      <div className="inline">
        <button className="primary" onClick={save} aria-label="Save file">
          Save
        </button>
        {kind === "text" && (
          <button className="plain small" onClick={copy}>
            Copy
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
