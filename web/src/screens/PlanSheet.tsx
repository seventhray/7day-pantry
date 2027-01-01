// From a recipe onto the meal plan or a list, without leaving where the recipe is.
import { useEffect, useState } from "react";
import { shortDate, weekday } from "../locale.ts";
import { dayKey, useToday } from "../days.ts";
import * as S from "../store.ts";
import { commas, t, titled } from "../words.ts";
import { Typed } from "./fields.tsx";
import { BackIcon, CalendarIcon, CartIcon } from "./icons.tsx";
import { AddIngredients, rowsOf } from "./AddIngredients.tsx";
import { Sheet } from "./Sheet.tsx";

type Step = "choose" | "plan" | "shop";

/** Just planned: which of its ingredients to get. What the list has is marked, and nothing is checked before a tap. */
export function NeedSheet({ recipe, times, onClose }: { recipe: S.Recipe; times: number; onClose: () => void }) {
  return (
    <Sheet title={t("For {recipe}", { recipe: recipe.name })} onClose={onClose}>
      <h3>{t("Add to the shopping list?")}</h3>
      <Ingredients recipe={recipe} times={times} ask onDone={onClose} />
    </Sheet>
  );
}

function Ingredients({
  recipe,
  times,
  ask,
  onDone,
}: {
  recipe: S.Recipe;
  times: number;
  ask?: boolean;
  onDone?: () => void;
}) {
  // As it is now: its text may still be on its way.
  const now = S.useList().recipes?.find(r => r.uid === recipe.uid) ?? recipe;
  useEffect(() => {
    if (now.partial) S.wantRecipeText(now.uid);
  }, [now.uid, now.partial]);
  if (!now.ingredients)
    return (
      <p className="muted" role="status">
        {now.partial ? t("Loading…") : t("This recipe lists no ingredients.")}
      </p>
    );
  return <AddIngredients ask={ask} onDone={onDone} groups={[{ rows: rowsOf(now, times) }]} />;
}

/** What to do with a recipe: a day for it, or its ingredients on a list. at: the step it opens with. */
export function RecipeSheet({
  recipe,
  times = 1,
  at = "choose",
  onClose,
}: {
  recipe: S.Recipe;
  times?: number;
  at?: Step;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step | "need">(at);
  if (step === "need") return <NeedSheet recipe={recipe} times={times} onClose={onClose} />;
  if (step === "plan")
    return (
      <Sheet title={t("Add to meal plan")} onClose={onClose} close={t("Cancel")}>
        <h3>
          <Typed>{recipe.name}</Typed>
        </h3>
        <Days
          onPick={day => {
            S.putMeal({ day, recipeUid: recipe.uid, text: recipe.name });
            recipe.ingredients || recipe.partial ? setStep("need") : onClose();
          }}
        />
      </Sheet>
    );
  return (
    <Sheet title={recipe.name} onClose={onClose}>
      {step === "shop" ? (
        <Ingredients recipe={recipe} times={times} />
      ) : (
        <ul className="plainlist recipe-choices">
          <li>
            <button className="plain with-icon" onClick={() => setStep("plan")}>
              <CalendarIcon size={20} /> {t("Add to meal plan")}
            </button>
          </li>
          <li>
            <button className="plain with-icon" onClick={() => setStep("shop")}>
              <CartIcon size={20} /> {t("Add to shopping list")}
            </button>
          </li>
        </ul>
      )}
    </Sheet>
  );
}

/** Seven days from today, or later ones, each with the meals it has. A day has room for several. but: not this day. */
export function Days({ but, onPick }: { but?: string; onPick: (day: string) => void }) {
  const d = S.useList(),
    today = useToday(),
    [week, setWeek] = useState(0),
    [y, m, date] = today.split("-").map(Number) as [number, number, number],
    days = Array.from({ length: 7 }, (_, i) => new Date(y, m - 1, date + 7 * week + i));
  return (
    <>
      <div className="week-nav">
        <button
          className="icon small-icon"
          aria-label={t("7 days before")}
          disabled={week === 0}
          onClick={() => setWeek(week - 1)}
        >
          <BackIcon size={18} />
        </button>
        <b role="status">
          {week ? t("{from} to {to}", { from: shortDate(days[0]!), to: shortDate(days[6]!) }) : t("This week")}
        </b>
        <button className="icon small-icon flip" aria-label={t("7 days after")} onClick={() => setWeek(week + 1)}>
          <BackIcon size={18} />
        </button>
      </div>
      <ul className="plainlist plan-days">
        {days.map(day => {
          const k = dayKey(day),
            has = (d.meals ?? []).filter(x => x.day === k).sort((a, b) => a.addedAt - b.addedAt);
          return (
            <li key={k}>
              <button
                className={k === today ? "plan-day today" : "plan-day"}
                disabled={k === but}
                onClick={() => onPick(k)}
              >
                <b>{titled(weekday(day))}</b> <span className="muted">{shortDate(day)}</span>
                {k === today && (
                  <>
                    {" "}
                    <span className="today-tag">{t("Today")}</span>
                  </>
                )}
                {has.length > 0 && (
                  <span className="plan-has">
                    <Typed>{commas(...has.map(x => x.text))}</Typed>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
