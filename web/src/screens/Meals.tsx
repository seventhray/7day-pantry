// The meal plan: a week, a day's meals, shopping for them, and the calendar link.
import { useRef, useLayoutEffect, useState, useEffect, useMemo } from "react";
import { loose } from "../parse.ts";
import { isEnter, Typed } from "./fields.tsx";
import { categoriesIn, categoriesOf, sameCategory } from "../../../shared/categories.ts";
import { wordsOf } from "../recipe-words.ts";
import {
  daysOfMonth,
  figures,
  inOrder,
  weekday,
  monthYear,
  shortWeekday,
  longDay,
  shortDate,
  weekStart,
} from "../locale.ts";
import { mealsCalendar } from "../../../shared/calendar.ts";
import { useToday, dayKey, dayName } from "../days.ts";
import { isIos } from "../device.ts";
import { saveFile } from "../save-file.ts";
import * as S from "../store.ts";
import { BackIcon, CalendarIcon, PlusIcon, CloseIcon, OpenIcon } from "./icons.tsx";
import { Days, NeedSheet } from "./PlanSheet.tsx";
import { RecipeView } from "./RecipeView.tsx";
import { AddIngredients, rowsOf } from "./AddIngredients.tsx";
import { Sheet } from "./Sheet.tsx";
import { useSome } from "./some.tsx";
import { Tab, Tabs } from "./Tabs.tsx";
import { along, t, many, titled } from "../words.ts";

const TURN = 60; // pixels a finger has to travel to change the days

/**
 * A finger across the days changes them: left for the seven after, right for the seven before, and the other way round
 * where the page is mirrored. The days go along with
 * the finger, and go back if it is lifted too soon. Up and down stays the page's (touch-action, style/meals.css). off: a meal
 * is being typed, which would be lost. now: the first day shown.
 */
function useDaysSwipe(off: boolean, turn: (by: 1 | -1) => void, now: string) {
  const box = useRef<HTMLDivElement>(null),
    g = useRef({ id: -1, x: 0, y: 0, across: false, swiped: false });
  const put = (dx: number) => {
    if (box.current) box.current.style.transform = dx ? `translateX(${dx}px)` : "";
  };
  const back = (dx: number) => {
    put(0);
    if (dx) box.current?.animate([{ transform: `translateX(${dx}px)` }, {}], { duration: 160, easing: "ease-out" });
  };
  const end = (e: React.PointerEvent, lifted: boolean) => {
    const s = g.current,
      dx = e.clientX - s.x;
    if (e.pointerId !== s.id) return;
    s.id = -1;
    if (!s.across) return;
    s.swiped = true;
    setTimeout(() => {
      s.swiped = false;
    }, 0); // the click that follows the lift opens nothing
    if (lifted && Math.abs(dx) > TURN) {
      put(0);
      turn(dx * along < 0 ? 1 : -1);
    } else back(lifted ? dx : 0);
  };
  // Later days come in from the right, earlier ones from the left, by a swipe or a button. As the tabs do (App.tsx).
  const was = useRef(now);
  useLayoutEffect(() => {
    if (was.current === now) return;
    const from = (now > was.current ? 28 : -28) * along;
    was.current = now;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      box.current?.animate([{ opacity: 0, transform: `translateX(${from}px)` }, {}], {
        duration: 200,
        easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
      });
  }, [now]);
  return {
    ref: box,
    onPointerDown: (e: React.PointerEvent) => {
      if (!off && e.isPrimary && e.pointerType !== "mouse")
        g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, across: false, swiped: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = g.current,
        dx = e.clientX - s.x,
        dy = e.clientY - s.y;
      if (e.pointerId !== s.id) return;
      if (!s.across) {
        if (Math.abs(dx) <= 10 && Math.abs(dy) <= 10) return;
        if (Math.abs(dx) <= Math.abs(dy)) {
          s.id = -1;
          return;
        }
        s.across = true;
        box.current?.setPointerCapture(e.pointerId);
      }
      put(dx);
    },
    onPointerUp: (e: React.PointerEvent) => end(e, true),
    onPointerCancel: (e: React.PointerEvent) => end(e, false),
    onClickCapture: (e: React.MouseEvent) => {
      if (g.current.swiped) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };
}

/** The Meals tab: seven days from today on (a calendar week before that), each with its meals and a box to add one. */
export function MealPlan() {
  const d = S.useList();
  const today = useToday();
  const [from, setFrom] = useState(""); // the first day shown; none is today, whatever day that is
  const [month, setMonth] = useState(false);
  const [adding, setAdding] = useState<string | null>(null); // the day whose add box is open
  const [viewing, setViewing] = useState<S.Meal | null>(null);
  const [shopping, setShopping] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [needFor, setNeedFor] = useState<S.Recipe | null>(null); // just planned: what is needed for it
  const planned = (recipe?: S.Recipe) => {
    if (recipe && (recipe.ingredients || recipe.partial)) setNeedFor(recipe);
  };
  const [y, m, date] = (from || today).split("-").map(Number),
    days = Array.from({ length: 7 }, (_, i) => new Date(y, m - 1, date + i));
  const show = (k: string) => setFrom(k === today ? "" : k),
    turn = (by: 1 | -1) => show(dayKey(new Date(y, m - 1, date + 7 * by)));
  const keys = days.map(dayKey),
    span = from ? t("{from} to {to}", { from: shortDate(days[0]), to: shortDate(days[6]) }) : t("This week");
  const meals = (d.meals ?? []).filter(m => keys.includes(m.day)).sort((a, b) => a.addedAt - b.addedAt);
  const recipeOf = (m: S.Meal) => (d.recipes ?? []).find(r => r.uid === m.recipeUid);
  const withRecipes = meals.filter(m => recipeOf(m));
  // A recipe whose text is still on its way would leave its ingredients off the list without a word.
  const waitFor = withRecipes.filter(m => {
    const r = recipeOf(m)!;
    return r.partial && !r.ingredients;
  }).length;
  const earlier = keys[0] < d.mealsFrom;
  const swipe = useDaysSwipe(!!adding, turn, keys[0]);
  useEffect(() => {
    if (earlier) S.showMeals(keys[0]);
  }, [keys[0], earlier, d.mealsFrom, d.state]); // mealsFrom: further back was asked for while a request was on its way

  return (
    <section className="page meals">
      <div className="meals-head">
        <h1 className="page-title">{t("Meals")}</h1>
        {from && (
          <button className="plain small" onClick={() => setFrom("")}>
            {t("Today")}
          </button>
        )}
      </div>
      <div className="week-nav">
        <button className="icon small-icon" aria-label={t("7 days before")} onClick={() => turn(-1)}>
          <BackIcon size={18} />
        </button>
        <button
          className="chip go-to"
          aria-haspopup="dialog"
          aria-label={t("{span}, go to a day", { span })}
          onClick={() => setMonth(true)}
        >
          <CalendarIcon size={16} /> <b>{span}</b>
        </button>
        <button className="icon small-icon flip" aria-label={t("7 days after")} onClick={() => turn(1)}>
          <BackIcon size={18} />
        </button>
      </div>
      <div className="week" {...swipe}>
        <ol className="plainlist days">
          {days.map((day, i) => {
            const k = keys[i],
              mine = meals.filter(m => m.day === k),
              its = weekday(day);
            return (
              <li key={k} className={k === today ? "day today" : k < today ? "day past" : "day"}>
                <div className="day-head">
                  <h3 aria-level={2}>
                    {titled(its)} <span className="muted">{shortDate(day)}</span>
                    {k === today && (
                      <>
                        {" "}
                        <span className="today-tag">{t("Today")}</span>
                      </>
                    )}
                  </h3>
                  {adding !== k && (
                    <button
                      className="plain small with-icon"
                      aria-label={t("Add a meal on {day}", { day: its })}
                      onClick={() => setAdding(k)}
                    >
                      <PlusIcon size={14} /> {t("Add")}
                    </button>
                  )}
                </div>
                <ul className="plainlist day-meals">
                  {mine.map(m => (
                    <li key={m.uid} className="meal">
                      <button className="meal-name link" onClick={() => setViewing(m)}>
                        <Typed>{m.text}</Typed>
                      </button>
                      <button
                        className="icon small-icon"
                        aria-label={t("Remove {name} from the plan", { name: m.text })}
                        onClick={() => S.deleteMeal(m)}
                      >
                        <CloseIcon size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
                {adding === k && (
                  <MealAdd
                    day={k}
                    recipes={d.recipes ?? []}
                    onDone={r => {
                      setAdding(null);
                      planned(r);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </div>
      {withRecipes.length > 0 && (
        <button className="primary week-shop" disabled={waitFor > 0} onClick={() => setShopping(true)}>
          {many(withRecipes.length, "Add to shopping list ({n} recipe)", "Add to shopping list ({n} recipes)")}
        </button>
      )}
      {waitFor > 0 && (
        <p className="muted" role="status">
          {many(waitFor, "{n} recipe hasn't downloaded yet.", "{n} recipes haven't downloaded yet.")}
        </p>
      )}
      {earlier ? (
        <p className="muted" role="status">
          {d.state !== "offline" ? t("Loading…") : t("Connect to the internet to see earlier days.")}
        </p>
      ) : (
        meals.length === 0 && (
          <p className="muted">{t("No meals planned. Tap Add on a day, or Add to meal plan on a recipe.")}</p>
        )
      )}
      <button className="plain small with-icon to-calendar" onClick={() => setCalendar(true)}>
        <OpenIcon size={16} /> {t("Calendar link")}
      </button>
      {month && (
        <MonthSheet
          shown={keys}
          today={today}
          onPick={k => {
            setAdding(null);
            show(k);
            setMonth(false);
          }}
          onClose={() => setMonth(false)}
        />
      )}
      {calendar && <CalendarSheet meals={meals} onClose={() => setCalendar(false)} />}
      {viewing && (
        <MealSheet key={viewing.uid} meal={viewing} recipe={recipeOf(viewing)} onClose={() => setViewing(null)} />
      )}
      {needFor && <NeedSheet recipe={needFor} times={1} onClose={() => setNeedFor(null)} />}
      {shopping && <WeekShop meals={withRecipes} recipeOf={recipeOf} onClose={() => setShopping(false)} />}
    </section>
  );
}

/**
 * A planned meal: its recipe, or its words to change; and what to do when the day goes another way. It moves to another
 * day, and eating out can take its place.
 */
function MealSheet({ meal, recipe, onClose }: { meal: S.Meal; recipe?: S.Recipe; onClose: () => void }) {
  const today = useToday(),
    [step, setStep] = useState<"" | "move" | "out">(""),
    [text, setText] = useState(meal.text),
    now = { ...meal, text: recipe ? meal.text : text.trim() || meal.text },
    instead = meal.day < today ? t("Ate out instead") : t("Eat out instead");
  const close = () => {
    if (now.text !== meal.text) S.putMeal(now);
    onClose();
  };
  if (step)
    return (
      <Sheet
        title={step === "move" ? t("Move to another day") : instead}
        onClose={() => setStep("")}
        close={t("Cancel")}
      >
        <h3>{step === "move" ? <Typed>{now.text}</Typed> : t("Move {name} to another day?", { name: now.text })}</h3>
        {step === "out" && (
          <button
            className="plain small"
            onClick={() => {
              onClose();
              S.eatOut(now, "");
            }}
          >
            {t("Remove {name}", { name: now.text })}
          </button>
        )}
        <Days
          but={meal.day}
          onPick={day => {
            onClose();
            if (step === "move") S.moveMeal(now, day);
            else S.eatOut(now, day);
          }}
        />
      </Sheet>
    );
  return (
    <Sheet title={meal.text} onClose={close}>
      {!recipe && (
        <input
          value={text}
          onChange={e => setText(e.target.value)}
          aria-label={t("Meal")}
          maxLength={160}
          enterKeyHint="done"
          onKeyDown={e => {
            if (isEnter(e)) close();
          }}
        />
      )}
      <div className="chipwrap meal-do">
        <button className="chip small outline" onClick={() => setStep("move")}>
          {t("Move to another day")}
        </button>
        {now.text !== t("Eating out") && (
          <button className="chip small outline" onClick={() => setStep("out")}>
            {instead}
          </button>
        )}
      </div>
      {recipe && (
        <>
          <RecipeView recipe={recipe} />
          <button className="plain small" onClick={() => S.showRecipe(recipe.uid)} aria-label={t("Open in Recipes")}>
            {t("Open")}
          </button>
        </>
      )}
    </Sheet>
  );
}

/**
 * A month at a time, by the arrows or a swipe, to go to any day of the plan. A day with meals has a dot, and a tap
 * starts the plan there.
 */
function MonthSheet({
  shown,
  today,
  onPick,
  onClose,
}: {
  shown: string[];
  today: string;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  const d = S.useList(),
    [on, setOn] = useState(shown[0]), // any day of the month shown
    days = useMemo(() => daysOfMonth(new Date(`${on}T00:00`)), [on]),
    at = dayKey(days[0]!);
  const turn = (by: 1 | -1) => {
    const end = by > 0 ? days.at(-1)! : days[0]!;
    setOn(dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() + by)));
  };
  const swipe = useDaysSwipe(false, turn, at),
    first = useMemo(weekStart, []);
  const planned = useMemo(() => {
    const n = new Map<string, number>();
    for (const x of d.meals ?? []) n.set(x.day, (n.get(x.day) ?? 0) + 1);
    return n;
  }, [d.meals]);
  const lead = (days[0]!.getDay() - first + 7) % 7;
  const earlier = at < d.mealsFrom;
  useEffect(() => {
    if (earlier) S.showMeals(at);
  }, [at, earlier, d.mealsFrom, d.state]);
  return (
    <Sheet title={t("Go to a day")} onClose={onClose}>
      <div className="week-nav">
        <button className="icon small-icon" aria-label={t("Month before")} onClick={() => turn(-1)}>
          <BackIcon size={18} />
        </button>
        <b role="status">{monthYear(days[0]!)}</b>
        <button className="icon small-icon flip" aria-label={t("Month after")} onClick={() => turn(1)}>
          <BackIcon size={18} />
        </button>
      </div>
      <div className="week month" {...swipe}>
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="muted" aria-hidden="true">
            {shortWeekday(new Date(2023, 0, 1 + first + i))}
          </span>
        ))}
        {days.map((day, i) => {
          const k = dayKey(day),
            n = planned.get(k) ?? 0;
          return (
            <button
              key={k}
              className={[
                "month-day",
                k === today ? "today" : k < today ? "past" : "",
                shown.includes(k) ? "shown" : "",
                n ? "has" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={i ? undefined : { gridColumnStart: lead + 1 }}
              aria-current={k === today ? "date" : undefined}
              aria-label={`${longDay(day)}${n ? `, ${many(n, "{n} meal", "{n} meals")}` : ""}`}
              onClick={() => onPick(k)}
            >
              {figures(i + 1)}
            </button>
          );
        })}
      </div>
      {earlier && (
        <p className="muted" role="status">
          {d.state !== "offline" ? t("Loading…") : t("Connect to the internet to see earlier days.")}
        </p>
      )}
    </Sheet>
  );
}

/**
 * Adding a meal: any recipe, found by its name, categories or ingredients, or by a category picked; or the words as they
 * are typed.
 */
function MealAdd({ day, recipes, onDone }: { day: string; recipes: S.Recipe[]; onDone: (planned?: S.Recipe) => void }) {
  const d = S.useList(),
    [text, setText] = useState(""),
    [category, setCategory] = useState(""),
    q = loose(text),
    all = useMemo(() => categoriesIn(recipes), [recipes]);
  const byName = useMemo(() => [...recipes].sort((a, b) => inOrder(a.name, b.name)), [recipes]);
  /** Those made last, by the plan, until something is looked for. */
  const lately = useMemo(() => {
    const today = dayKey(new Date()),
      made = new Map<string, string>();
    for (const m of d.meals ?? [])
      if (m.recipeUid && m.day <= today && m.day > (made.get(m.recipeUid) ?? "")) made.set(m.recipeUid, m.day);
    return byName
      .filter(r => made.has(r.uid))
      .sort((a, b) => made.get(b.uid)!.localeCompare(made.get(a.uid)!))
      .slice(0, 5);
  }, [byName, d.meals]);
  const hits = useMemo(() => {
    const some = category ? byName.filter(r => categoriesOf(r.tags).some(c => sameCategory(c, category))) : byName;
    if (!q) return some;
    const named = some.filter(r => loose(r.name).includes(q));
    return [...named, ...some.filter(r => !loose(r.name).includes(q) && wordsOf(r).includes(q))];
  }, [q, category, byName]);
  const [drawn, end] = useSome(hits, `${q} ${category}`);
  const pick = (r: S.Recipe) => {
    S.putMeal({ day, recipeUid: r.uid, text: r.name });
    onDone(r);
  };
  const words = (said = text.trim()) => {
    if (said) S.putMeal({ day, text: said });
    onDone();
  };
  const row = (r: S.Recipe) => (
    <li key={r.uid}>
      <button onClick={() => pick(r)}>
        <Typed>{r.name}</Typed>
      </button>
    </li>
  );
  const same = q ? hits.find(r => loose(r.name) === q) : undefined;
  return (
    <Sheet title={t("Add a meal")} onClose={() => onDone()} close={t("Cancel")}>
      <h3>{titled(longDay(new Date(`${day}T00:00`)))}</h3>
      <input
        autoFocus
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder={t("Recipe or meal name")}
        aria-label={t("Meal")}
        maxLength={160}
        onKeyDown={e => {
          if (isEnter(e)) same ? pick(same) : words();
        }}
      />
      {!text.trim() && (
        <div className="chipwrap meal-do">
          {[t("Eating out"), t("Leftovers")].map(said => (
            <button key={said} className="chip small outline" onClick={() => words(said)}>
              {said}
            </button>
          ))}
        </div>
      )}
      {all.length > 0 && (
        <div className="tab-row">
          <Tabs label={t("Category")} on={category}>
            <Tab on={!category} name={t("All")} onPick={() => setCategory("")}>
              {t("All")}
            </Tab>
            {all.map(c => (
              <Tab
                key={c.name}
                on={category === c.name}
                name={c.name}
                onPick={() => setCategory(category === c.name ? "" : c.name)}
              >
                <Typed>{c.name}</Typed>
              </Tab>
            ))}
          </Tabs>
        </div>
      )}
      {!q && !category && lately.length > 0 && (
        <>
          <h3>{t("Recently made")}</h3>
          <ul className="plainlist hits meal-hits">{lately.map(row)}</ul>
          <h3>{t("All recipes")}</h3>
        </>
      )}
      <ul className="plainlist hits meal-hits">
        {text.trim() && !same && (
          <li>
            <button onClick={() => words()}>{t("Add “{text}”", { text: text.trim() })}</button>
          </li>
        )}
        {drawn.map(row)}
        {end}
      </ul>
    </Sheet>
  );
}

/**
 * The ingredients of the recipes on screen, through the same panel as one recipe's: lines that are the same item add up
 * across recipes ("3 eggs" here and "4 eggs" there make Eggs 1 dozen), with what the list has.
 */
function WeekShop({
  meals,
  recipeOf,
  onClose,
}: {
  meals: S.Meal[];
  recipeOf: (m: S.Meal) => S.Recipe | undefined;
  onClose: () => void;
}) {
  // One block per recipe; planned twice, it is cooked twice and its amounts count twice.
  // Leftovers on a day are a planned meal of their own words. Each block's stepper changes how many times.
  const counts = new Map<string, { r: S.Recipe; n: number }>();
  for (const m of meals) {
    const r = recipeOf(m);
    if (r) counts.set(r.uid, { r, n: (counts.get(r.uid)?.n ?? 0) + 1 });
  }
  const [times, setTimes] = useState<Record<string, number>>(() =>
    Object.fromEntries([...counts].map(([k, v]) => [k, v.n])),
  );
  const groups = [...counts.values()].map(({ r }) => {
    const n = times[r.uid] ?? 1;
    return {
      title: r.name,
      times: n,
      onTimes: (t: number) => setTimes({ ...times, [r.uid]: Math.max(1, Math.min(7, t)) }),
      rows: rowsOf(r, n),
    };
  });
  return (
    <Sheet title={t("Add to shopping list")} onClose={onClose}>
      <AddIngredients groups={groups} />
    </Sheet>
  );
}

/**
 * The plan in a calendar app. A link the app follows, which keeps up by itself at the app's own pace, and a
 * file of the meals on screen for adding them now. An owner makes the link, since anyone who has it can read the plan.
 */
function CalendarSheet({ meals, onClose }: { meals: S.Meal[]; onClose: () => void }) {
  const d = S.useList(),
    token = d.calendar ?? "",
    address = S.calendarAddress(token);
  const [said, setSaid] = useState(""),
    [error, setError] = useState(""),
    [sure, setSure] = useState<"" | "replace" | "off">("");
  const act = async (on: boolean) => {
    setSaid("");
    setSure("");
    setError(await S.setCalendarLink(on));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setSaid(t("Copied."));
    } catch {
      setSaid(t("Couldn't copy. Press and hold the link instead."));
    }
  };
  const add = (some: S.Meal[]) => {
    saveFile(new File([mealsCalendar(some)], some.length === 1 ? "meal.ics" : "meals.ics", { type: "text/calendar" }));
    setSaid(
      some.length === 1
        ? t("Saved. Open the file to add {meal} to your calendar.", { meal: some[0].text })
        : t("Saved. Open the file to add {n} meals to your calendar.", { n: some.length }),
    );
  };
  return (
    <Sheet title={t("Calendar")} onClose={onClose}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <h3>{t("Link your meal plan to your calendar")}</h3>
      {token ? (
        <>
          <p className="muted">{t("Copy the link below to add it to your calendar app.")}</p>
          <p className="mono calendar-link">{address}</p>
          <div className="inline wrap">
            <button className="primary small" onClick={copy} aria-label={t("Copy the link")}>
              {t("Copy")}
            </button>
            {isIos && (
              <a
                className="plain small with-icon"
                href={address.replace(/^https?:/, "webcal:")}
                aria-label={t("Subscribe in this device's calendar")}
              >
                {t("Subscribe")} <OpenIcon size={14} />
              </a>
            )}
            {d.iOwn && (
              <button className="plain small" onClick={() => setSure("replace")} aria-label={t("Replace the link")}>
                {t("Replace")}
              </button>
            )}
            {d.iOwn && (
              <button className="plain small" onClick={() => setSure("off")} aria-label={t("Turn off the link")}>
                {t("Turn off")}
              </button>
            )}
          </div>
          {sure && (
            <div className="hint" role="alert">
              <span>
                {sure === "replace"
                  ? t("The old link will stop working. Everyone who uses it has to add the new one.")
                  : t("The plan will stop updating in every calendar that uses the link.")}
              </span>
              <button
                className="plain small danger-text"
                onClick={() => void act(sure === "replace")}
                aria-label={sure === "replace" ? t("Yes, replace it") : t("Yes, turn it off")}
              >
                {t("Yes")}
              </button>
              <button className="plain small" onClick={() => setSure("")}>
                {t("Cancel")}
              </button>
            </div>
          )}
          <p className="muted small-note">{t("Anyone with the link can see the meal plan.")}</p>
          <details className="help-more">
            <summary>{t("Where to add it")}</summary>
            <p>
              <b>{t("Google Calendar:")}</b>{" "}
              {t("at calendar.google.com on a computer, the + beside Other calendars, From URL.")}
            </p>
            <p>
              <b>{t("iPhone:")}</b> {t("open this page on the iPhone and tap Subscribe.")}
            </p>
            <p>
              <b>{t("Outlook:")}</b> {t("Add calendar, Subscribe from web.")}
            </p>
            <p>
              <b>{t("Proton Calendar:")}</b>{" "}
              {t(
                "at calendar.proton.me, Settings, Calendars, Add calendar from URL. It then appears in the mobile app too.",
              )}
            </p>
          </details>
        </>
      ) : d.iOwn ? (
        <>
          <p className="muted">
            {t(
              "7day will generate a calendar link that can be subscribed to and updates daily with planned meals. Calendar events and shared recipes are not encrypted.",
            )}
          </p>
          <button className="primary small" onClick={() => void act(true)} aria-label={t("Create a link")}>
            {t("Create")}
          </button>
        </>
      ) : (
        <p className="muted">{t("An admin can create a calendar link here.")}</p>
      )}
      {meals.length > 0 && (
        <>
          <p className="muted">{t("Or save meals as a calendar file. It won't update when the plan changes.")}</p>
          <ul className="plainlist">
            {[...meals]
              .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
              .map(m => (
                <li key={m.uid} className="spread">
                  <span>
                    <Typed>{m.text}</Typed> <span className="muted">{dayName(m.day)}</span>
                  </span>
                  <button
                    className="plain small"
                    aria-label={t("Add {name} to a calendar", { name: m.text })}
                    onClick={() => add([m])}
                  >
                    {t("Add")}
                  </button>
                </li>
              ))}
          </ul>
          {meals.length > 1 && (
            <button
              className="plain small"
              aria-label={t("Add all {n} to a calendar", { n: meals.length })}
              onClick={() => add(meals)}
            >
              {t("Add all")}
            </button>
          )}
        </>
      )}
      <p className="muted" role="status">
        {said}
      </p>
    </Sheet>
  );
}
