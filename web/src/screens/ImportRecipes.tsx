// The recipes of an import, before they are saved: each is compared with the recipe box, and one that may be there
// already is shown with what it is like, to skip, merge, rename or add. The match can be changed, and any recipe
// matched by hand.
import { memo, useEffect, useMemo, useState } from "react";
import { loose } from "../parse.ts";
import { Typed } from "./fields.tsx";
import { inOrder, listOf } from "../locale.ts";
import * as S from "../store.ts";
import { Sheet } from "./Sheet.tsx";
import { CheckIcon, DownIcon } from "./icons.tsx";
import { recipeMatcher, type Found } from "../../../shared/recipe-match.ts";
import { changed, differing, merge, newCategories, type Part, type Take, type Takes } from "../merge.ts";
import { mended } from "../repair.ts";
import { categoryLine } from "../../../shared/categories.ts";
import { commas, inSentence, many, t, together, w } from "../words.ts";
import { rich } from "./rich.tsx";

type Recipe = NonNullable<ReturnType<typeof S.useList>["recipes"]>[number];
type Do = "skip" | "merge" | "rename" | "add";
/** One to compare with: in the recipe box (uid), or earlier in the same import (nth). */
type Target = { name: string; source: string; ingredients: string; uid?: string; nth?: number };
type Auto = { group: "maybe" | "new" | "mend" | "same"; to?: Found<Target> };
type Choice = {
  act?: Do;
  /** Matched by hand to this recipe of the box, or to none. */ uid?: string | null;
  name?: string;
  takes?: Takes;
};

const DO: [Do, string][] = [
  ["skip", w("Skip")],
  ["merge", w("Merge")],
  ["rename", w("Rename")],
  ["add", w("Add")],
];
const PART: Record<Part, string> = {
  name: w("Name"),
  source: w("Source"),
  servings: w("Servings"),
  ingredients: w("Ingredients"),
  steps: w("Directions"),
  notes: w("Notes"),
};
const ingredients = (n: number) => many(n, "{n} ingredient", "{n} ingredients");
const lineCount = (s: string) => (s ? s.split("\n").length : 0);
const breathe = () => new Promise(r => setTimeout(r));

/**
 * What can't change while the import is being saved is not drawn again at each step of it: with thousands of recipes
 * that took longer than the saving.
 */
const Still = memo(
  function Still({ draw }: { still: boolean; draw: () => React.ReactNode }) {
    return <>{draw()}</>;
  },
  (was, is) => was.still && is.still,
);

export function ImportRecipes({ recipes, onRecipes }: { recipes: S.ImportedRecipe[]; onRecipes: () => void }) {
  const d = S.useList(),
    box = d.recipes ?? [],
    byUid = useMemo(() => new Map(box.map(r => [r.uid, r])), [d.recipes]);
  const loading = d.state !== "offline" && box.some(r => r.partial);
  const [auto, setAuto] = useState<Auto[] | null>(null);
  const [matcher, setMatcher] = useState(() => recipeMatcher<Target>());
  const [choice, setChoice] = useState<Record<number, Choice>>({});
  const [picking, setPicking] = useState<number | null>(null);
  const [filing, setFiling] = useState(true); // the file's categories go to the recipes that are here already
  const [saving, setSaving] = useState<{ done: number; failed: number; of: number } | null>(null);
  const [message, setMessage] = useState(""),
    [finished, setFinished] = useState(false),
    [before, setBefore] = useState<Recipe[]>([]);
  const change = (i: number, c: Choice) => setChoice(all => ({ ...all, [i]: { ...all[i], ...c } }));

  // Compared a little at a time, so a big import never holds the phone up; again when the box gets or loses a recipe.
  useEffect(() => {
    if (loading || finished || saving) return;
    let on = true;
    void (async () => {
      const mine = recipeMatcher<Target>(),
        all = recipeMatcher<Target>(),
        claimed = new Set<string>(),
        out: Auto[] = [];
      let t = performance.now();
      const rest = async () => {
        if (performance.now() - t > 40) {
          await breathe();
          t = performance.now();
        }
        return on;
      };
      for (const r of box) {
        const it = { name: r.name, source: r.source, ingredients: r.ingredients, uid: r.uid };
        mine.add(it);
        all.add(it);
        if (!(await rest())) return;
      }
      for (const [nth, r] of recipes.entries()) {
        const found = all.like(r, { n: 6 }),
          inBox = found.filter(x => x.it.uid),
          sure = inBox.filter(x => x.how === "same"),
          free = (x: Found<Target>) => !claimed.has(x.it.uid!);
        // An earlier import cut this one short, and here it is whole (repair.ts).
        const mend = inBox.find(x => {
          const b = byUid.get(x.it.uid!);
          return (x.how === "same" || x.name) && free(x) && b && !b.partial && mended(b, r);
        });
        const same = sure.find(free) ?? sure[0],
          twin = found.find(
            x => x.it.nth !== undefined && !differing(recipes[x.it.nth]!, r).length && x.how === "same",
          );
        const it: Auto = mend
          ? { group: "mend", to: mend }
          : same
            ? { group: "same", to: same }
            : twin
              ? { group: "same", to: twin }
              : found[0]
                ? { group: "maybe", to: found[0] }
                : { group: "new" };
        if (it.to?.it.uid && it.group !== "maybe") claimed.add(it.to.it.uid);
        out.push(it);
        all.add({ name: r.name, source: r.source, ingredients: r.ingredients, nth });
        if (!(await rest())) return;
      }
      setMatcher(mine);
      setAuto(out);
    })();
    return () => {
      on = false;
    };
  }, [recipes, box.length, loading, finished, !!saving]);

  /** What a recipe is matched to: by hand, else as found. */
  const target = (
    i: number,
  ): { name: string; recipe?: S.ImportedRecipe; uid?: string; nth?: number; found?: Found<Target> } | null => {
    const by = choice[i]?.uid,
      found = auto?.[i]?.to;
    if (by === null) return null;
    if (by) {
      const r = byUid.get(by);
      return r ? { name: r.name, recipe: r, uid: by, found: found?.it.uid === by ? found : undefined } : null;
    }
    if (!found) return null;
    if (found.it.nth !== undefined)
      return { name: found.it.name, recipe: recipes[found.it.nth], nth: found.it.nth, found };
    const r = byUid.get(found.it.uid!);
    return r ? { name: r.name, recipe: r, uid: r.uid, found } : null;
  };
  const act = (i: number): Do => {
    const c = choice[i] ?? {},
      a = auto?.[i];
    if (c.act) return c.act;
    const t = target(i);
    if (!t) return "add";
    // One of the same name in the box is skipped, as before; two of a name in one import are both kept unless they are
    // the same.
    return c.uid || a?.group === "mend" ? "merge" : a?.group === "same" || (t.uid && a?.to?.name) ? "skip" : "add";
  };

  /** Skipped by itself, as the box has it: the categories the file has for it and the box does not. */
  const files = (i: number): string[] => {
    const t = target(i);
    return t?.uid && t.recipe && !choice[i]?.act && act(i) === "skip" ? newCategories(t.recipe, recipes[i]!) : [];
  };
  const plan = useMemo(() => {
    const out = new Map<string, S.ImportedRecipe & { uid?: string }>(),
      was = new Map<string, Recipe>();
    let merged = 0,
      filed = 0,
      waits = false;
    if (auto)
      recipes.forEach((r, i) => {
        const a = act(i),
          t = target(i);
        if (a === "skip") {
          if (!filing || !t?.uid || !files(i).length) return;
          const key = `box ${t.uid}`,
            base = out.get(key) ?? byUid.get(t.uid);
          if (!base) return;
          if ((base as Recipe).partial) {
            waits = true;
            return;
          }
          const tags = categoryLine([base.tags, r.tags]);
          if (tags === base.tags) return;
          if (!was.has(t.uid)) was.set(t.uid, byUid.get(t.uid)!);
          if (!out.has(key)) filed++;
          out.set(key, { ...base, tags, uid: t.uid });
          return;
        }
        if (a === "merge" && t) {
          const key = t.uid ? `box ${t.uid}` : `nth ${t.nth}`,
            base = out.get(key) ?? (t.uid ? byUid.get(t.uid) : undefined);
          if (base) {
            if ((base as Recipe).partial) {
              waits = true;
              return;
            }
            const m = merge(base, r, choice[i]?.takes);
            if (!changed(base, m)) return;
            if (t.uid && !was.has(t.uid)) was.set(t.uid, byUid.get(t.uid)!);
            out.set(key, { ...m, uid: t.uid });
            merged++;
            return;
          }
        }
        out.set(`nth ${i}`, { ...r, name: a === "rename" ? choice[i]?.name?.trim() || r.name : r.name });
      });
    return { list: [...out.values()], was: [...was.values()], merged, filed, waits };
  }, [auto, choice, recipes, byUid, filing]);

  const save = async () => {
    const { list, was, merged, filed } = plan;
    setMessage("");
    setSaving({ done: 0, failed: 0, of: list.length });
    let last = { saved: 0, failed: 0, queued: list.length };
    await S.saveRecipes(list, p => {
      last = p;
      setSaving({ done: p.saved, failed: p.failed, of: list.length });
    });
    setMessage(
      together(
        last.saved
          ? many(last.saved, "Saved {n} recipe to the recipe box.", "Saved {n} recipes to the recipe box.")
          : "",
        last.saved && merged && !last.failed ? t("{n} merged.", { n: merged }) : "",
        last.saved && filed && !last.failed
          ? many(filed, "{n} recipe got categories.", "{n} recipes got categories.")
          : "",
        last.failed ? many(last.failed, "{n} recipe not saved.", "{n} recipes not saved.") : "",
        last.queued ? many(last.queued, "{n} recipe waiting to sync.", "{n} recipes waiting to sync.") : "",
      ),
    );
    setBefore(was);
    setChoice({});
    setFinished(!last.failed);
    setSaving(null); // after a failure the rest is compared again: what was saved is skipped
  };
  const undoMerge = async () => {
    const was = before;
    setBefore([]);
    await S.saveRecipes(was);
    setMessage(many(was.length, "{n} recipe put back as before.", "{n} recipes put back as before."));
  };

  const why = (i: number) => {
    const like = target(i),
      r = recipes[i]!,
      a = auto![i]!;
    if (!like?.recipe) return "";
    if (a.group === "mend" && !choice[i]?.uid) return t("Cut short in the recipe box, will be repaired");
    const cats = commas(...files(i));
    if (a.group === "same" || !like.found) {
      const parts = differing(like.recipe, r).map(x => inSentence(t(PART[x.part])));
      return cats
        ? t("New categories: {cats}", { cats })
        : parts.length
          ? t("Different {parts}", { parts: listOf(parts) })
          : t("The same");
    }
    return [
      like.nth !== undefined && t("In this import"),
      like.found.name && t("Same name"),
      like.found.page && t("Same page"),
      like.found.of > 0 &&
        many(like.found.of, "{shared} of {n} ingredient the same", "{shared} of {n} ingredients the same", {
          shared: like.found.shared,
        }),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const row = (i: number) => {
    const r = recipes[i]!,
      like = target(i),
      a = act(i),
      c = choice[i] ?? {};
    const about = (
      <span>
        <b>
          <Typed>{r.name}</Typed>
        </b>
        <span className="muted"> · {ingredients(lineCount(r.ingredients))}</span>
      </span>
    );
    if (!like)
      return (
        <li key={i} className="new-recipe">
          <label className="tick">
            <input
              type="checkbox"
              checked={a !== "skip"}
              onChange={() => change(i, { act: a === "skip" ? "add" : "skip" })}
              aria-label={r.name}
              disabled={!!saving}
            />
            {about}
          </label>
          {box.length > 0 && (
            <button
              className="plain small"
              disabled={!!saving}
              onClick={() => setPicking(i)}
              aria-label={t("Match {recipe} to a recipe", { recipe: r.name })}
            >
              {t("Match")}
            </button>
          )}
        </li>
      );
    return (
      <li key={i} className="dupe" aria-label={r.name}>
        {about}
        <button className="receipt-pick" disabled={!!saving} onClick={() => setPicking(i)}>
          <span>
            {rich("Like: {recipe}", { recipe: <Typed>{like.name}</Typed> })}
            <small className="muted">{why(i)}</small>
          </span>
          <DownIcon size={16} />
        </button>
        <div className="dupe-do" role="group" aria-label={t("What to do with {recipe}", { recipe: r.name })}>
          {DO.map(([v, label]) => (
            <button
              key={v}
              className={a === v ? "chip small on" : "chip small"}
              aria-pressed={a === v}
              disabled={!!saving}
              onClick={() => change(i, { act: v })}
            >
              {t(label)}
            </button>
          ))}
        </div>
        {a === "rename" && (
          <input
            autoFocus
            value={c.name ?? r.name}
            onChange={e => change(i, { name: e.target.value })}
            aria-label={t("New name for {recipe}", { recipe: r.name })}
            maxLength={160}
          />
        )}
        {a === "merge" && like.recipe && !(auto![i]!.group === "mend" && !differing(like.recipe, r).length) && (
          <MergeParts
            box={like.recipe}
            file={r}
            takes={c.takes ?? {}}
            titles={like.uid ? [t("Recipe box"), t("Import")] : [t("Import"), t("This one")]}
            onTake={(p, v) => change(i, { takes: { ...c.takes, [p]: v } })}
          />
        )}
      </li>
    );
  };

  if (finished)
    return (
      <section className="part">
        <p className="ok-note" role="status">
          {message}
        </p>
        <div className="inline">
          <button className="plain" onClick={onRecipes} aria-label={t("Open recipes")}>
            {t("Open")}
          </button>
          {before.length > 0 && (
            <button className="plain" onClick={() => void undoMerge()} aria-label={t("Undo")}>
              {t("Undo")}
            </button>
          )}
        </div>
      </section>
    );
  const of = (g: Auto["group"]) => recipes.map((_, i) => i).filter(i => auto?.[i]?.group === g);
  const maybe = of("maybe"),
    fresh = of("new"),
    mend = of("mend"),
    have = of("same").sort((a, b) => Number(why(a) === t("The same")) - Number(why(b) === t("The same")));
  const plainNew = fresh.filter(i => !target(i)),
    ticked = plainNew.filter(i => act(i) !== "skip").length,
    others = maybe.length + mend.length + have.length > 0;
  const added = plan.list.filter(r => !r.uid).length,
    skipped = recipes.length - added - plan.merged - plan.filed,
    filable = recipes.filter((_, i) => auto && files(i).length).length;
  return (
    <section className="part">
      <h3>{t("Recipes ({n})", { n: recipes.length })}</h3>
      {message && (
        <p className="error" role="status">
          {message}
        </p>
      )}
      {!auto ? (
        <p className="muted" role="status">
          {t("Comparing with the recipe box…")}
        </p>
      ) : (
        <>
          <Still
            still={!!saving}
            draw={() => (
              <>
                {filable > 0 && (
                  <label className="tick file-cats">
                    <input type="checkbox" checked={filing} disabled={!!saving} onChange={() => setFiling(!filing)} />
                    <span>
                      {many(
                        filable,
                        "Add categories to {n} recipe you already have",
                        "Add categories to {n} recipes you already have",
                      )}
                    </span>
                  </label>
                )}
                {maybe.length > 0 && (
                  <section aria-label={t("Possible duplicates")}>
                    <h4>{t("Possible duplicates ({n})", { n: maybe.length })}</h4>
                    <ul className="plainlist ingredients">{maybe.map(row)}</ul>
                  </section>
                )}
                {fresh.length > 0 && (
                  <section aria-label={t("New recipes")}>
                    {others && <h4>{t("New ({n})", { n: fresh.length })}</h4>}
                    {plainNew.length > 1 && (
                      <div className="spread">
                        <span className="muted small-note">
                          {t("{ticked} of {n} checked", { ticked, n: plainNew.length })}
                        </span>
                        <span>
                          <button
                            className="plain small"
                            onClick={() => plainNew.forEach(i => change(i, { act: "add" }))}
                            aria-label={t("Check all")}
                          >
                            {t("All")}
                          </button>
                          <button
                            className="plain small"
                            onClick={() => plainNew.forEach(i => change(i, { act: "skip" }))}
                          >
                            {t("None")}
                          </button>
                        </span>
                      </div>
                    )}
                    <ul className="plainlist ingredients">{fresh.map(row)}</ul>
                  </section>
                )}
                {mend.length > 0 && (
                  <details className="dupes">
                    <summary>{t("Cut short, will be repaired ({n})", { n: mend.length })}</summary>
                    <ul className="plainlist ingredients">{mend.map(row)}</ul>
                  </details>
                )}
                {have.length > 0 && (
                  <details className="dupes">
                    <summary>{t("Already have ({n})", { n: have.length })}</summary>
                    <ul className="plainlist ingredients">{have.map(row)}</ul>
                  </details>
                )}
              </>
            )}
          />
          {others && (
            <p className="muted small-note" role="status">
              {[
                added && t("{n} to add", { n: added }),
                plan.merged && t("{n} to merge", { n: plan.merged }),
                plan.filed && t("{n} to categorize", { n: plan.filed }),
                skipped && t("{n} skipped", { n: skipped }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {saving ? (
            <p className="muted" role="status">
              {saving.failed
                ? t("Saved {n} of {all}, {failed} failed…", { n: saving.done, all: saving.of, failed: saving.failed })
                : t("Saved {n} of {all}…", { n: saving.done, all: saving.of })}
            </p>
          ) : (
            <div className="foot">
              <button
                className="primary"
                disabled={!plan.list.length || plan.waits}
                onClick={() => void save()}
                aria-label={t("Save {n} to the recipe box", { n: plan.list.length })}
              >
                {t("Save {n}", { n: plan.list.length })}
              </button>
            </div>
          )}
        </>
      )}
      {picking !== null && (
        <RecipePicker
          recipe={recipes[picking]!}
          box={box}
          like={matcher.like(recipes[picking]!, { n: 4, near: true }).flatMap(x => byUid.get(x.it.uid!) ?? [])}
          onPick={uid => {
            change(picking, { uid, act: undefined, takes: undefined });
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </section>
  );
}

/** Where the two recipes disagree, side by side: tap the one to keep. */
export function MergeParts({
  box,
  file,
  takes,
  titles,
  onTake,
}: {
  box: S.ImportedRecipe;
  file: S.ImportedRecipe;
  takes: Takes;
  /** What to call the two. */ titles: [string, string];
  onTake: (p: Part, v: Take) => void;
}) {
  const [all, setAll] = useState<Part | null>(null),
    parts = differing(box, file);
  if (!parts.length)
    return (
      <p className="muted small-note">
        {changed(box, merge(box, file)) ? t("Nothing to choose: they fit together.") : t("They say the same.")}
      </p>
    );
  return (
    <div className="merge">
      {parts.map(({ part, box: b, file: f, onlyBox, onlyFile, start }) => {
        const take = takes[part] ?? start,
          listed = part === "ingredients" || part === "steps" || part === "notes",
          long = listed && Math.max(onlyBox.join("\n").length, onlyFile.join("\n").length) > 300;
        const side = (v: Take, title: string, whole: string, lines: string[]) => (
          <button
            className={take === v || take === "both" ? "merge-side on" : "merge-side"}
            aria-pressed={take === v || take === "both"}
            onClick={() => onTake(part, v)}
          >
            <small>
              {title} {(take === v || take === "both") && <CheckIcon size={14} />}
            </small>
            <span className={long && all !== part ? "merge-text short" : "merge-text"}>
              {listed ? lines.join("\n") || t("Nothing more") : whole}
            </span>
            {listed && lineCount(whole) > lines.length && (
              <small className="muted">
                {many(lineCount(whole) - lines.length, "{n} line the same", "{n} lines the same")}
              </small>
            )}
          </button>
        );
        return (
          <div key={part} role="group" aria-label={t("{part} to keep", { part: t(PART[part]) })}>
            <div className="spread">
              <b>{t(PART[part])}</b>
              <span>
                {long && (
                  <button className="plain small" onClick={() => setAll(all === part ? null : part)}>
                    {all === part ? t("Less") : t("More")}
                  </button>
                )}
                {part === "notes" && (
                  <button className="plain small" aria-pressed={take === "both"} onClick={() => onTake(part, "both")}>
                    {t("Both")}
                  </button>
                )}
              </span>
            </div>
            <div className="merge-two">
              {side("box", titles[0], b, onlyBox)}
              {side("file", titles[1], f, onlyFile)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Which recipe of the box this one is, picked by hand. */
function RecipePicker({
  recipe,
  box,
  like,
  onPick,
  onClose,
}: {
  recipe: S.ImportedRecipe;
  box: Recipe[];
  like: Recipe[];
  onPick: (uid: string | null) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState(""),
    typed = loose(q),
    PAGE = 60;
  const fit = box
    .filter(r => (typed ? loose(r.name).includes(typed) : !like.includes(r)))
    .sort((a, b) => inOrder(a.name, b.name));
  const list = (title: string, rs: Recipe[]) =>
    rs.length > 0 && (
      <section aria-label={title}>
        <h3>{title}</h3>
        <ul className="plainlist past">
          {rs.slice(0, PAGE).map(r => (
            <li key={r.uid}>
              <button className="past-name" onClick={() => onPick(r.uid)}>
                <b>
                  <Typed>{r.name}</Typed>
                </b>
              </button>
            </li>
          ))}
        </ul>
        {rs.length > PAGE && (
          <p className="muted small-note">{t("{n} more. Type to find them.", { n: rs.length - PAGE })}</p>
        )}
      </section>
    );
  return (
    <Sheet title={t("Pick a recipe")} onClose={onClose} close={t("Cancel")}>
      <p className="muted small-note">
        <Typed>{recipe.name}</Typed>
      </p>
      <input
        value={q}
        onChange={e => setQ(e.target.value)}
        placeholder={t("Search")}
        aria-label={t("Search your recipes")}
        autoComplete="off"
      />
      <div className="pick-do">
        <button onClick={() => onPick(null)}>{t("New recipe")}</button>
      </div>
      <div className="past-list pick-list">
        {!typed && list(t("Like it"), like)}
        {list(t("Recipe box"), fit)}
      </div>
      {typed && !fit.length && <p className="muted">{t('No recipe matches "{q}".', { q: q.trim() })}</p>}
    </Sheet>
  );
}
