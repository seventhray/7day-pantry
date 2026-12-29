// One recipe: reading it, its servings, and its ingredients onto a list.
import { useState, useMemo, useEffect, useRef } from "react";
import { linkOf } from "../../../shared/links.ts";
import { itemFor, scaleLine, servingsOf } from "../../../shared/purchase.ts";
import { crossedOff, finishCooking, noteCooking, setCrossed } from "../cooking.ts";
import { recipeCost } from "../costs.ts";
import { categoriesSaid, sums, moneyIn } from "../format.ts";
import { figures } from "../locale.ts";
import { useWakeLock } from "../hooks.ts";
import { called, namesOf } from "../overlay.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import { Dots, Typed, Written } from "./fields.tsx";
import { MinusIcon, PlusIcon, OpenIcon } from "./icons.tsx";
import { AddIngredients, rowsOf } from "./AddIngredients.tsx";
import { RecipeCategories } from "./Categories.tsx";
import { RecipeSheet } from "./PlanSheet.tsx";
import type { Recipe } from "./Recipes.tsx";
import { WithTimes } from "./Timers.tsx";
import { commas, t, w } from "../words.ts";
import { rich } from "./rich.tsx";

/** One recipe to read and cook from: servings to scale it, its ingredients, its directions and notes. */
export function RecipeView({ recipe }: { recipe: Recipe }) {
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
  const [planning, setPlanning] = useState(false),
    [sorting, setSorting] = useState(false);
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
            !recipe.partial ? (
              <button
                className="plain recipe-cat"
                aria-haspopup="dialog"
                aria-label={recipe.tags ? commas(t("Edit categories"), categoriesSaid(recipe.tags)) : t("Add category")}
                onClick={() => setSorting(true)}
              >
                {recipe.tags ? <Typed>{categoriesSaid(recipe.tags)}</Typed> : t("Add category")}
              </button>
            ) : (
              recipe.tags && <Typed>{categoriesSaid(recipe.tags)}</Typed>
            ),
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
        <button className="chip" aria-haspopup="dialog" onClick={() => setPlanning(true)}>
          {t("Add to meal plan")}
        </button>
        {lines.length > 0 && (
          <button className={picking ? "chip on" : "chip"} aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {t("Add to list")}
          </button>
        )}
      </div>
      {sorting && <RecipeCategories recipe={recipe} onClose={() => setSorting(false)} />}
      {planning && <RecipeSheet recipe={recipe} times={factor} at="plan" onClose={() => setPlanning(false)} />}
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
          {picking && <AddIngredients groups={[{ rows: rowsOf(recipe, factor) }]} />}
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
      {crossed.ingredients.length + crossed.steps.length > 0 && (
        <button className="chip finish-cooking" onClick={() => finishCooking(recipe)}>
          {t("Finish cooking")}
        </button>
      )}
      <p className="muted small-note">{rich("Added by {addedBy}.", { addedBy: recipe.addedBy || "someone" })}</p>
    </div>
  );
}
