// One recipe: reading it, its servings, and its ingredients onto a list.
import { useState, useMemo, useEffect } from "react";
import { linkOf } from "../../../shared/links.ts";
import { itemFor, type ListItem, type Pack, plan, scaleLine, servingsOf } from "../../../shared/purchase.ts";
import { formatMoney } from "../../../shared/money.ts";
import { crossedOff, crossOff } from "../cooking.ts";
import { recipeCost } from "../costs.ts";
import { sums } from "../format.ts";
import { useWakeLock } from "../hooks.ts";
import { called } from "../overlay.ts";
import { keyOf, amount } from "../parse.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import { listName, TickAll } from "./fields.tsx";
import { MinusIcon, PlusIcon, OpenIcon } from "./icons.tsx";
import { PlanPicker } from "./PlanPicker.tsx";
import type { Recipe } from "./Recipes.tsx";
import { WithTimes } from "./Timers.tsx";

/**
 * Adding ingredients to a list: each line is the household's own item when one fits by name (shared/
 * purchase.ts), and what goes on the list is what to buy, the list's own amount included: "3 eggs" makes Eggs 1 dozen,
 * "2 onions" adds 2 to the Onions already there. Shown before anything is added. Staples start unticked.
 *
 * ask: a recipe was just planned, and the one question is which of its items to add: a list to tick, Add and
 * Skip. What the list has already is marked and starts unticked. No preview, and nothing about what is at home.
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
  const known = useMemo(
    () => [...new Set([...d.known.map(k => k.name), ...d.items.map(x => x.name), ...(d.also ?? []).map(a => a.name)])],
    [d.known, d.items, d.also],
  );
  const main = (n: string) => called(d.also, d.known, n).name;
  const info = (r: IngredientRow) => itemFor(r.line, known, main);
  const onIt = new Set(d.items.filter(x => x.listUid === target && !x.checked).map(x => x.key));
  const there = (r: IngredientRow) => {
    const it = info(r);
    return !!it && onIt.has(keyOf(it.name));
  };
  const [ticked, setTicked] = useState<Set<string>>(
    () =>
      new Set(
        all
          .filter(r => {
            const it = info(r);
            return it && !it.pantry && !(ask && there(r));
          })
          .map(r => r.id),
      ),
  );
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
  const shown = (qty: number, unit: string) => amount(qty, unit) || "1";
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
        ? `Updated ${listName(d, target)}: ${n} ${n === 1 ? "item" : "items"}.`
        : `${listName(d, target)} already has all of it.`,
    );
    setTicked(new Set());
    onDone?.();
  };
  return (
    <div className="add-ingredients">
      {ask && (
        <TickAll
          count={all.filter(r => info(r)).length}
          picked={ticked.size}
          onAll={on => setTicked(new Set(on ? all.filter(r => info(r)).map(r => r.id) : []))}
        />
      )}
      {groups.map((g, gi) => (
        <section key={gi}>
          {g.title && (
            <div className="ing-head-row">
              <h3>{g.title}</h3>
              {g.onTimes && (
                <div className="stepper scale" role="group" aria-label={`Times to cook ${g.title}`}>
                  <span>Cook</span>
                  <button onClick={() => g.onTimes!((g.times ?? 1) - 1)} aria-label="Fewer times">
                    <MinusIcon size={16} />
                  </button>
                  <b>×{g.times ?? 1}</b>
                  <button onClick={() => g.onTimes!((g.times ?? 1) + 1)} aria-label="More times">
                    <PlusIcon size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
          <ul className="plainlist ingredients">
            {g.rows.map(r => {
              const it = info(r),
                shownLine = scaleLine(r.line, r.factor);
              return it ? (
                <li key={r.id}>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={ticked.has(r.id)}
                      onChange={() => toggle(r.id)}
                      aria-label={r.line}
                    />
                    <span>
                      {shownLine}
                      {!ask
                        ? it.matched && !it.same && <span className="item-tag">{it.name}</span>
                        : there(r) && <span className="muted"> · on the list</span>}
                    </span>
                  </label>
                </li>
              ) : (
                <li key={r.id} className="ing-head">
                  {r.line}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!ask && planned.length > 0 && (
        <div className="goes-on">
          <h3>Goes on {listName(d, target)}</h3>
          <ul className="plainlist">
            {planned.map(p => (
              <li key={p.key}>
                <b>{p.name}</b> {shown(p.qty, p.unit)}
                <span className="muted">
                  {p.existing
                    ? p.unchanged
                      ? " · the list has enough"
                      : ` · now ${shown(p.existing.qty, p.existing.unit)}`
                    : " · new"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.lists.length > 1 && (
        <div className="chipwrap" role="group" aria-label="Add to which list">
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
              {l.name}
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
          aria-label={`Add ${planned.filter(p => !p.unchanged).length} to ${listName(d, target)}`}
        >
          Add {planned.filter(p => !p.unchanged).length}
        </button>
        {ask && (
          <button className="plain" onClick={() => onDone?.()}>
            Skip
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
  const known = useMemo(
    () => [...new Set([...d.known.map(k => k.name), ...d.items.map(x => x.name), ...(d.also ?? []).map(a => a.name)])],
    [d.known, d.items, d.also],
  );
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
    [d.storePrices, d.lastBought, d.stores, d.region, lines, items, factor],
  );
  const [planning, setPlanning] = useState(false);
  const [planned, setPlanned] = useState("");
  // Reading first: the ingredients are a plain list until Add to list asks for ticks.
  const [picking, setPicking] = useState(false);
  const [needing, setNeeding] = useState(false);
  const [, redraw] = useState(0),
    crossed = crossedOff(recipe),
    cross = (what: "ingredients" | "steps", line: number) => () => {
      crossOff(recipe, what, line);
      redraw(n => n + 1);
    };
  useWakeLock(loadTheme().screen === "yes");
  const steps = recipe.steps ? recipe.steps.split("\n") : [],
    page = linkOf(recipe.source);
  let stepNo = 0;
  return (
    <div className="recipe">
      <p className="muted recipe-meta">
        {[recipe.servings, recipe.tags].filter(Boolean).join(" · ")}
        {page ? (
          <>
            {" "}
            {recipe.servings || recipe.tags ? "· " : ""}
            <a className="plain-link" href={page.href} target="_blank" rel="noreferrer">
              {page.hostname.replace(/^www\./, "")} <OpenIcon size={13} />
            </a>
          </>
        ) : recipe.source ? (
          ` · From ${recipe.source}`
        ) : (
          ""
        )}
      </p>
      <div className="inline wrap recipe-do">
        <button
          className={planning ? "chip on" : "chip"}
          aria-expanded={planning}
          onClick={() => {
            setPlanning(!planning);
            setPlanned("");
            setNeeding(false);
          }}
        >
          Add to meal plan
        </button>
        {lines.length > 0 && (
          <button
            className={picking ? "chip on" : "chip"}
            aria-expanded={picking}
            onClick={() => {
              setPicking(!picking);
              setNeeding(false);
            }}
          >
            Add to list
          </button>
        )}
        {planned && (
          <span className="muted" role="status">
            {planned}
          </span>
        )}
      </div>
      {planning && (
        <PlanPicker
          recipe={recipe}
          onDone={said => {
            setPlanning(false);
            setPlanned(said);
            setNeeding(true);
            setPicking(false);
          }}
        />
      )}
      <div className="ing-head-row">
        <h3 aria-level={2}>Ingredients</h3>
        {lines.length > 0 && (
          <div className="stepper scale" role="group" aria-label={base ? "Servings" : "Amount"}>
            <span>{base ? "Servings" : "Amount"}</span>
            <button onClick={() => setServes(Math.max(step, serves - step))} aria-label="Less">
              <MinusIcon size={16} />
            </button>
            <b>{base ? serves : `×${serves}`}</b>
            <button onClick={() => setServes(Math.min(base ? base * 10 : 10, serves + step))} aria-label="More">
              <PlusIcon size={16} />
            </button>
          </div>
        )}
      </div>
      {cost.total.size > 0 && (
        <p className="muted recipe-cost">
          {cost.all ? "About" : "At least"} <b>{sums(cost.total)}</b>
          {base > 0 && ` · ${sums(new Map([...cost.total].map(([c, n]) => [c, Math.round(n / serves)])))} a serving`}
        </p>
      )}
      {needing && lines.length > 0 && (
        <section className="need-check">
          <p className="need-title">Add to the shopping list?</p>
          <AddIngredients
            ask
            listUid={listUid}
            key={`need${factor}`}
            onDone={() => setNeeding(false)}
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
        </section>
      )}
      {missing ? (
        <p className="muted" role="status">
          {d.state !== "offline"
            ? "Loading…"
            : "This recipe hasn't downloaded yet. Connect to the internet to load it."}
        </p>
      ) : (
        lines.length === 0 && <p className="muted">None listed.</p>
      )}
      {!picking && !needing && (
        <ul className="ingredients reading">
          {lines.map((l, i) => {
            const it = items[i],
              price = cost.lines[i];
            return it ? (
              <li key={i} className={crossed.ingredients.includes(i) ? "done" : undefined}>
                <button aria-pressed={crossed.ingredients.includes(i)} onClick={cross("ingredients", i)}>
                  <span className="ing-what">
                    <span>{scaleLine(l, factor)}</span>
                    {it.matched && !it.same && <span className="item-tag">{it.name}</span>}
                  </span>
                  {price && (
                    <span className="ing-price">
                      {formatMoney(price.minor, price.currency, price.currency !== S.currencyAt())}
                    </span>
                  )}
                </button>
              </li>
            ) : (
              <li key={i} className="ing-head">
                {l}
              </li>
            );
          })}
        </ul>
      )}
      {picking && (
        <AddIngredients
          key={`${factor}`}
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
      {steps.length > 0 && (
        <>
          <h3 aria-level={2}>Directions</h3>
          <ol className="steps-list">
            {steps.map((s, i) =>
              /:$/.test(s) ? (
                <li key={i} className="ing-head">
                  {s}
                </li>
              ) : (
                <li key={i} value={++stepNo} className={crossed.steps.includes(i) ? "done" : undefined}>
                  {/* Under the words and as large as they are: a time among them is a button of its own. */}
                  <button
                    className="step-done"
                    aria-label={`Step ${stepNo} done`}
                    aria-pressed={crossed.steps.includes(i)}
                    onClick={cross("steps", i)}
                  />
                  <div className={crossed.steps.includes(i) ? "step done" : "step"}>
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
          <h3 aria-level={2}>Notes</h3>
          {recipe.notes.split("\n").map((n, i) => (
            <p key={i} className="recipe-note">
              <WithTimes text={n} recipe={recipe.uid} place={`note ${i}`} />
            </p>
          ))}
        </>
      )}
      <p className="muted small-note">Added by {recipe.addedBy || "someone"}.</p>
    </div>
  );
}
