// One recipe: reading it, its servings, and its ingredients onto a list.
import { useState, useMemo, useEffect, useId, useRef } from "react";
import { linkOf } from "../../../shared/links.ts";
import { itemFor, type ListItem, type Pack, plan, scaleLine, servingsOf } from "../../../shared/purchase.ts";
import { crossedOff, noteCooking, setCrossed } from "../cooking.ts";
import { recipeCost } from "../costs.ts";
import { sums, moneyIn } from "../format.ts";
import { figures } from "../locale.ts";
import { useWakeLock } from "../hooks.ts";
import { called, namesOf } from "../overlay.ts";
import { keyOf, amount } from "../parse.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import { Dots, listName, TickAll, Typed, Written } from "./fields.tsx";
import { MinusIcon, PlusIcon, OpenIcon } from "./icons.tsx";
import type { Recipe } from "./Recipes.tsx";
import { WithTimes } from "./Timers.tsx";
import { t, many, w } from "../words.ts";
import { rich } from "./rich.tsx";

/**
 * Adding ingredients to a list: each line is the household's own item when one fits by name (shared/
 * purchase.ts), and what goes on the list is what to buy, the list's own amount included: "3 eggs" makes Eggs 1 dozen,
 * "2 onions" adds 2 to the Onions already there. Nothing is ticked until someone does, and what the list has already
 * says so, with how much. Shown before anything is added.
 *
 * ask: a recipe was just planned, and the one question is which of its items to add: a list to tick, Add and
 * Skip. No preview, and nothing about what is at home.
 */
export type IngredientRow = { id: string; line: string; factor: number; recipe: string; recipeUid: string };

export function AddIngredients({
  groups,
  listUid,
  ask,
  onDone,
}: {
  groups: { title?: string; times?: number; onTimes?: (n: number) => void; rows: IngredientRow[] }[];
  listUid: string;
  ask?: boolean;
  onDone?: () => void;
}) {
  const d = S.useList();
  const [target, setTarget] = useState(listUid);
  const all = groups.flatMap(g => g.rows);
  const known = useMemo(() => namesOf(d), [d.known, d.items, d.also]);
  const main = (n: string) => called(d.also, d.known, n).name;
  const info = (r: IngredientRow) => itemFor(r.line, known, main);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const id = useId();
  const [added, setAdded] = useState("");
  const toggle = (id: string) => {
    const t = new Set(ticked);
    t.has(id) ? t.delete(id) : t.add(id);
    setTicked(t);
    setAdded("");
  };
  const onTarget: ListItem[] = d.items
    .filter(x => x.listUid === target && !x.checked)
    .map(x => ({ key: x.key, name: x.name, qty: x.qty, unit: x.unit, uid: x.uid }));
  const there = new Map(onTarget.map(x => [x.key, x]));
  const packOf = (key: string): Pack | undefined => {
    const o = d.storePrices.filter(p => p.key === key && p.sizeQty > 0).sort((a, b) => b.at - a.at)[0];
    return o ? { qty: o.sizeQty, unit: o.sizeUnit } : undefined;
  };
  const planned = plan(
    all.filter(r => ticked.has(r.id)),
    known,
    onTarget,
    packOf,
    main,
  );
  const shown = (qty: number, unit: string) => amount(qty, unit) || figures(1);
  const add = () => {
    let n = 0;
    const links: Parameters<typeof S.linkRecipes>[0] = [];
    for (const p of planned) {
      const itemUid = p.existing?.uid ?? S.addItem(target, p.name, p.qty, "", p.unit);
      links.push({ itemUid, recipes: p.from }); // what the list has enough of is for the recipe too
      if (p.unchanged) continue;
      if (p.existing) {
        S.editItem(p.existing.uid, p.existing.name, p.qty, "", 2);
        if (p.unit !== p.existing.unit) S.setUnit(p.existing.uid, p.unit);
      }
      n++;
    }
    S.linkRecipes(links);
    setAdded(
      n
        ? many(n, "Updated {list}: {n} item.", "Updated {list}: {n} items.", { list: listName(d, target) })
        : t("{list} already has all the ingredients.", { list: listName(d, target) }),
    );
    setTicked(new Set());
    onDone?.();
  };
  return (
    <div className="add-ingredients">
      <TickAll
        count={all.filter(r => info(r)).length}
        picked={ticked.size}
        onAll={on => {
          setTicked(new Set(on ? all.filter(r => info(r)).map(r => r.id) : []));
          setAdded("");
        }}
      />
      {groups.map((g, gi) => (
        <section key={gi}>
          {g.title && (
            <div className="ing-head-row">
              <h3>{g.title}</h3>
              {g.onTimes && (
                <div className="stepper scale" role="group" aria-label={t("Times to cook {title}", { title: g.title })}>
                  <span>{t("Cook")}</span>
                  <button onClick={() => g.onTimes!((g.times ?? 1) - 1)} aria-label={t("Fewer times")}>
                    <MinusIcon size={16} />
                  </button>
                  <b>×{figures(g.times ?? 1)}</b>
                  <button onClick={() => g.onTimes!((g.times ?? 1) + 1)} aria-label={t("More times")}>
                    <PlusIcon size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
          <ul className="plainlist ingredients">
            {g.rows.map(r => {
              const it = info(r),
                has = it && there.get(keyOf(it.name)),
                // By its name on the list where the line has another, and how much of it the list has
                as =
                  it && [it.matched && !it.same && it.name, has && amount(has.qty, has.unit)].filter(Boolean).join(" ");
              return it ? (
                <li key={r.id}>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={ticked.has(r.id)}
                      onChange={() => toggle(r.id)}
                      aria-label={scaleLine(r.line, r.factor)}
                      aria-describedby={has ? `${id}${r.id}` : undefined}
                    />
                    <span>
                      <Written>{scaleLine(r.line, r.factor)}</Written>
                      {has ? (
                        <span className="item-tag there" id={`${id}${r.id}`}>
                          {as ? t("On the list: {as}", { as }) : t("On the list")}
                        </span>
                      ) : (
                        as && (
                          <span className="item-tag">
                            <Typed>{as}</Typed>
                          </span>
                        )
                      )}
                    </span>
                  </label>
                </li>
              ) : (
                <li key={r.id} className="ing-head">
                  <Written>{r.line}</Written>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!ask && planned.length > 0 && (
        <div className="goes-on">
          <h3>{t("Goes on {list}", { list: listName(d, target) })}</h3>
          <ul className="plainlist">
            {planned.map(p => (
              <li key={p.key}>
                <b>
                  <Typed>{p.name}</Typed>
                </b>{" "}
                {shown(p.qty, p.unit)}
                <span className="muted">
                  {p.existing
                    ? p.unchanged
                      ? ` · ${t("the list has enough")}`
                      : ` · ${t("now {amount}", { amount: shown(p.existing.qty, p.existing.unit) })}`
                    : ` · ${t("new")}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.lists.length > 1 && (
        <div className="chipwrap" role="group" aria-label={t("Add to which list")}>
          {d.lists.map(l => (
            <button
              key={l.uid}
              className={l.uid === target ? "chip small on" : "chip small"}
              aria-pressed={l.uid === target}
              onClick={() => {
                setTarget(l.uid);
                setAdded("");
              }}
            >
              <Typed>{l.name}</Typed>
            </button>
          ))}
        </div>
      )}
      {added && (
        <p className="muted" role="status">
          {added}
        </p>
      )}
      <div className="foot">
        <button
          className="primary"
          disabled={!planned.some(p => !p.unchanged)}
          onClick={add}
          aria-label={
            planned.some(p => !p.unchanged)
              ? t("Add {n} to {list}", { n: planned.filter(p => !p.unchanged).length, list: listName(d, target) })
              : t("Add to {list}", { list: listName(d, target) })
          }
        >
          {planned.some(p => !p.unchanged) ? t("Add {n}", { n: planned.filter(p => !p.unchanged).length }) : t("Add")}
        </button>
        {ask && (
          <button className="plain" onClick={() => onDone?.()}>
            {t("Skip")}
          </button>
        )}
      </div>
    </div>
  );
}

/** One recipe to read and cook from: servings to scale it, its ingredients, its directions and notes. */
export function RecipeView({ recipe, listUid }: { recipe: Recipe; listUid: string }) {
  const d = S.useList();
  const lines = useMemo(() => (recipe.ingredients ? recipe.ingredients.split("\n") : []), [recipe.ingredients]);
  const missing = !!recipe.partial && !recipe.ingredients && !recipe.steps; // nothing to read yet
  useEffect(() => {
    if (recipe.partial) S.wantRecipeText(recipe.uid);
  }, [recipe.uid, recipe.partial]);
  const known = useMemo(() => namesOf(d), [d.known, d.items, d.also]);
  const items = useMemo(
    () => lines.map(l => itemFor(l, known, n => called(d.also, d.known, n).name)),
    [lines, known, d.also, d.known],
  );
  // Scaling: by servings when the recipe says how many it serves, else by halves.
  const base = servingsOf(recipe.servings);
  const [serves, setServes] = useState(base || 1);
  const factor = base ? serves / base : serves;
  const step = base ? 1 : 0.5;
  const cost = useMemo(
    () => recipeCost(d, lines, items, factor),
    [d.storePrices, d.notAt, d.lastBought, d.stores, d.region, lines, items, factor],
  );
  // Reading first: the ingredients are a plain list until Add to list asks for ticks.
  const [picking, setPicking] = useState(false),
    under = useRef<HTMLHeadingElement>(null);
  // With large text it opens below the screen, and the tap seemed to do nothing.
  useEffect(() => {
    const at = under.current;
    if (picking && at && at.getBoundingClientRect().bottom > innerHeight * 0.6) at.scrollIntoView();
  }, [picking]);
  const crossed = crossedOff(recipe),
    cross = (what: "ingredients" | "steps", line: number) => () =>
      setCrossed(recipe, what, line, !crossed[what].includes(line));
  useEffect(() => noteCooking(recipe.uid, factor), [recipe.uid, factor]);
  useWakeLock(loadTheme().screen === "yes");
  const steps = recipe.steps ? recipe.steps.split("\n") : [],
    page = linkOf(recipe.source);
  let stepNo = 0;
  return (
    <div className="recipe">
      <p className="muted recipe-meta">
        <Dots
          of={[
            recipe.servings && <Written>{recipe.servings}</Written>,
            recipe.tags && <Typed>{recipe.tags}</Typed>,
            page ? (
              <a className="plain-link" href={page.href} target="_blank" rel="noreferrer">
                {page.hostname.replace(/^www\./, "")} <OpenIcon size={13} />
              </a>
            ) : (
              recipe.source && t("From {source}", { source: recipe.source })
            ),
          ]}
        />
      </p>
      <div className="inline wrap recipe-do">
        <button
          className="chip"
          onClick={() => {
            S.planRecipe(recipe.uid, factor);
            scrollTo(0, 0);
          }}
        >
          {t("Add to meal plan")}
        </button>
        {lines.length > 0 && (
          <button className={picking ? "chip on" : "chip"} aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {t("Add to list")}
          </button>
        )}
      </div>
      <div className="recipe-parts">
        <div>
          <div className="ing-head-row">
            <h3 aria-level={2} ref={under}>
              {t("Ingredients")}
            </h3>
            {lines.length > 0 && (
              <div className="stepper scale" role="group" aria-label={base ? t("Servings") : t("Amount")}>
                <span>{base ? t("Servings") : t("Amount")}</span>
                <button onClick={() => setServes(Math.max(step, serves - step))} aria-label={t("Less")}>
                  <MinusIcon size={16} />
                </button>
                <b>{base ? figures(serves) : `×${figures(serves)}`}</b>
                <button
                  onClick={() => setServes(Math.min(base ? base * 10 : 10, serves + step))}
                  aria-label={t("More")}
                >
                  <PlusIcon size={16} />
                </button>
              </div>
            )}
          </div>
          {cost.total.size > 0 && (
            <p className="muted recipe-cost">
              {rich(cost.all ? w("About {price}") : w("At least {price}"), { price: <b>{sums(cost.total)}</b> })}
              {base > 0 &&
                ` · ${t("{price} a serving", { price: sums(new Map([...cost.total].map(([c, n]) => [c, Math.round(n / serves)]))) })}`}
            </p>
          )}
          {missing ? (
            <p className="muted" role="status">
              {d.state !== "offline"
                ? t("Loading…")
                : t("This recipe hasn't downloaded yet. Connect to the internet to load it.")}
            </p>
          ) : (
            lines.length === 0 && <p className="muted">{t("None listed.")}</p>
          )}
          {!picking && (
            <ul className="ingredients reading">
              {lines.map((l, i) => {
                const it = items[i],
                  price = cost.lines[i];
                return it ? (
                  <li key={i} className={crossed.ingredients.includes(i) ? "done" : undefined}>
                    <button aria-pressed={crossed.ingredients.includes(i)} onClick={cross("ingredients", i)}>
                      <span className="ing-what">
                        <span>
                          <Written>{scaleLine(l, factor)}</Written>
                        </span>
                        {it.matched && !it.same && (
                          <span className="item-tag">
                            <Typed>{it.name}</Typed>
                          </span>
                        )}
                      </span>
                      {price && <span className="ing-price">{moneyIn(price.minor, price.currency)}</span>}
                    </button>
                  </li>
                ) : (
                  <li key={i} className="ing-head">
                    <Written>{l}</Written>
                  </li>
                );
              })}
            </ul>
          )}
          {picking && (
            <AddIngredients
              listUid={listUid}
              groups={[
                {
                  rows: lines.map((line, i) => ({
                    id: String(i),
                    line,
                    factor,
                    recipe: recipe.name,
                    recipeUid: recipe.uid,
                  })),
                },
              ]}
            />
          )}
        </div>
        <div>
          {steps.length > 0 && (
            <>
              <h3 aria-level={2}>{t("Directions")}</h3>
              <ol className="steps-list">
                {steps.map((s, i) =>
                  /:$/.test(s) ? (
                    <li key={i} className="ing-head">
                      <Written>{s}</Written>
                    </li>
                  ) : (
                    <li key={i} value={++stepNo} className={crossed.steps.includes(i) ? "done" : undefined}>
                      {/* Under the words and as large as they are: a time among them is a button of its own. */}
                      <button
                        className="step-done"
                        aria-label={t("Step {stepNo} done", { stepNo })}
                        aria-pressed={crossed.steps.includes(i)}
                        onClick={cross("steps", i)}
                      />
                      <div className={crossed.steps.includes(i) ? "own step done" : "own step"}>
                        <WithTimes text={s} recipe={recipe.uid} place={`step ${i}`} />
                      </div>
                    </li>
                  ),
                )}
              </ol>
            </>
          )}
          {recipe.notes && (
            <>
              <h3 aria-level={2}>{t("Notes")}</h3>
              {recipe.notes.split("\n").map((n, i) => (
                <p key={i} className="own recipe-note">
                  <WithTimes text={n} recipe={recipe.uid} place={`note ${i}`} />
                </p>
              ))}
            </>
          )}
        </div>
      </div>
      <p className="muted small-note">{rich("Added by {addedBy}.", { addedBy: recipe.addedBy || "someone" })}</p>
    </div>
  );
}
