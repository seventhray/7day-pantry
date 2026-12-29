// The home screen widgets of the Android app (android/): Shop, Meals and Cook. The page hands the app what they show, and
// the app hands back what was tapped on them. While the app is closed it opens this page without a window for that,
// as "/?widgets" (main.tsx). What they show stays on the device.
import { ingredientItem } from "../../../shared/ingredients.ts";
import { scaleLine } from "../../../shared/purchase.ts";
import { nowCooking, crossedOff, setCrossed, sumOf } from "../cooking.ts";
import { dayKey, addDays } from "../days.ts";
import { forStore, inSections, lookup } from "../overlay.ts";
import { amount } from "../parse.ts";
import { loadTheme, shadesOf } from "../theme.ts";
import { isOver, timers } from "../timers.ts";
import { app, listeners } from "./base.ts";
import { currentListUid } from "./lists.ts";
import { put } from "./outbox.ts";
import { wantRecipeText } from "./recipe-texts.ts";
import { shown } from "./shown.ts";
import { verify } from "./start.ts";
import { pickedStore } from "./stores.ts";
import { oneTab, setTab, showRecipe, startTrip, trip, wantAdd } from "./tabs.ts";
import { commas, t } from "../words.ts";
import { sectionName } from "../section-names.ts";

type Kind = "shop" | "meals" | "cook";
type Act = { id: string; /** The line's. */ uid: string; on: boolean } & (
  { do: "check" } | { do: "cross"; part: "ingredients" | "steps"; line: number }
);
/** What the app says each time it is told something. */
type Heard = {
  /** The widgets on the home screen. */ on?: Kind[];
  /** What was tapped, until the page says that it is done. */ acts?: Act[];
  /** A widget opened the app: shop, add, meals, or recipe and its uid. */ open?: string;
  /** Nobody is looking: the app waits to hear that everything is in step with the server. */ sync?: boolean;
};
type Native = {
  tell: (said: { data?: string; done?: string[]; synced?: boolean }) => Promise<Heard>;
  look?: () => void;
};

/** A line of a widget: a heading, or something with words that may be ticked. */
type Line =
  | { h: string }
  | { t: string; ends: number; left: number }
  | {
      /** An item's, or lineOf a recipe. */ uid?: string;
      part?: "ingredients" | "steps";
      line?: number;
      /** A step's number. */ n?: number;
      name: string;
      qty?: string;
      note?: string;
      away?: true;
      done?: boolean;
    };

const STILL_MS = 4000, // what was ticked stays where it is for so long after the last tap: the next one is on its way
  MOST = 300, // lines of a widget
  DAYS = 14; // of the plan: it shows seven, and may not hear from the page for a while

const native = () => (window as { pantryWidgets?: Native }).pantryWidgets;
export const hasWidgets = () => !!native();
/** The app opened the page for its widgets alone. */
export const forWidgets = () => hasWidgets() && new URLSearchParams(location.search).has("widgets");

let on: Kind[] = [],
  told = "", // the last thing handed over
  later: ReturnType<typeof setTimeout> | undefined,
  settle: ReturnType<typeof setTimeout> | undefined;
const still = new Set<string>(); // items just ticked in a widget

function shopping(d: ReturnType<typeof shown>) {
  const list = d.lists.find(l => l.uid === currentListUid()) ?? d.lists[0];
  if (!list) return null;
  const store = d.stores.find(s => s.uid === pickedStore(list.uid, list.storeUid)),
    mine = d.items.filter(x => x.listUid === list.uid),
    open = mine.filter(x => !x.checked || still.has(x.uid)),
    ix = lookup(d),
    { here, others } = forStore(open, ix, store?.uid ?? ""),
    gray = new Set(loadTheme().rows === "spacious" ? others : []),
    since = trip()?.since ?? Infinity,
    cart = mine.filter(x => x.checked && !still.has(x.uid) && x.checkAt >= since).sort((a, b) => b.checkAt - a.checkAt);
  // Gray alone doesn't tell that an item is for another store: its line names the store, as on the page.
  const sold = (x: (typeof mine)[number]) =>
    commas(...d.stores.filter(s => ix.options.get(x.key)?.some(o => o.storeUid === s.uid)).map(s => s.name));
  const line = (x: (typeof mine)[number]): Line => ({
    uid: x.uid,
    name: x.name,
    qty: amount(x.qty, x.unit),
    note: gray.has(x) ? [x.note, sold(x)].filter(Boolean).join(" · ") : x.note,
    done: x.checked,
    ...(gray.has(x) ? { away: true as const } : {}),
  });
  const lines: Line[] = inSections([...here, ...gray], d.sections, store)
    .filter(g => g.items.length)
    .flatMap(g => [{ h: sectionName(g.sec.name) }, ...g.items.map(line)]);
  if (cart.length) lines.push({ h: t("In the cart") }, ...cart.map(line));
  return { name: [list.name, store?.name].filter(Boolean).join(" · "), lines: lines.slice(0, MOST) };
}

function planned(d: ReturnType<typeof shown>) {
  const from = dayKey(new Date()),
    to = dayKey(addDays(new Date(), DAYS));
  return (d.meals ?? [])
    .filter(m => m.day >= from && m.day < to)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.addedAt - b.addedAt))
    .map(m => ({ day: m.day, name: m.text, recipe: d.recipes?.some(r => r.uid === m.recipeUid) ? m.recipeUid : "" }));
}

/** With the recipe's text in it: a tap made before that was edited could be on another line by now. */
const lineOf = (r: Parameters<typeof sumOf>[0]) => `${r.uid} ${sumOf(r)}`;

/** The recipe opened last, for 12 hours, else the first one planned for today. */
function cooking(d: ReturnType<typeof shown>) {
  const now = nowCooking(),
    today = planned(d).find(m => m.day === dayKey(new Date()) && m.recipe)?.recipe,
    of = (uid?: string) => d.recipes?.find(r => r.uid === uid),
    r = of(now?.uid) ?? of(today);
  if (!r) return null;
  if (r.partial) wantRecipeText(r.uid);
  const times = r.uid === now?.uid ? now.times : 1,
    done = crossedOff(r);
  let n = 0;
  const ingredients = r.ingredients
      ? r.ingredients.split("\n").map((l, i): Line =>
          ingredientItem(l)
            ? {
                uid: lineOf(r),
                part: "ingredients",
                line: i,
                name: scaleLine(l, times),
                done: done.ingredients.includes(i),
              }
            : { h: l },
        )
      : [],
    steps = r.steps
      ? r.steps
          .split("\n")
          .map((l, i): Line =>
            /:$/.test(l)
              ? { h: l }
              : { uid: lineOf(r), part: "steps", line: i, n: ++n, name: l, done: done.steps.includes(i) },
          )
      : [],
    ringing = timers().map(x => ({
      t: isOver(x) ? t("{timer}, over", { timer: x.label }) : x.label,
      ends: x.ends,
      left: x.left,
    }));
  return {
    uid: r.uid,
    name: r.name,
    lines: [
      ...ringing,
      ...(ingredients.length ? [{ h: t("Ingredients") }, ...ingredients] : []),
      ...(steps.length ? [{ h: t("Directions") }, ...steps] : []),
      ...(r.notes ? [{ h: t("Notes") }, ...r.notes.split("\n").map((name): Line => ({ name }))] : []),
    ].slice(0, MOST),
  };
}

/** What the widgets show, or null while this page doesn't know yet. With no household here it is nothing. */
function drawn(): object | null {
  const d = shown();
  if (app.plight || (!d.household && app.keeperRead && !app.keeper && !app.blocked)) return {};
  if (!d.household) return null;
  const t = loadTheme(),
    shades = (bright: "light" | "dark" | "black") => {
      const { bg, surface, ink, muted, line, accent, edge, "on-accent": over } = shadesOf(t, bright);
      return { bg, surface, ink, muted, line, accent, edge, over };
    };
  return {
    look: { mode: t.mode, text: t.text, day: shades("light"), night: shades(t.mode === "black" ? "black" : "dark") },
    ...(on.includes("shop") ? { shop: shopping(d) } : {}),
    ...(on.includes("meals") ? { meals: planned(d) } : {}),
    ...(on.includes("cook") ? { cook: cooking(d) } : {}),
  };
}

function news(): { data?: string } {
  const now = on.length ? drawn() : null,
    data = now && JSON.stringify(now);
  if (!data || data === told) return {};
  told = data;
  return { data };
}

/** What was tapped, made here as a tap in the app would. Done once it is kept on this device. */
async function make(acts: Act[]): Promise<string[]> {
  const kept: Promise<unknown>[] = [];
  for (const a of acts) {
    const d = shown();
    if (a.do === "check") {
      const x = d.items.find(x => x.uid === a.uid),
        list = d.lists.find(l => l.uid === x?.listUid);
      if (!x || !list || x.checked === a.on) continue;
      const t = trip();
      if (a.on) startTrip(!!t && d.items.some(y => y.checked && y.checkAt >= t.since));
      const storeUid = a.on ? pickedStore(list.uid, list.storeUid) : "";
      still.add(x.uid);
      kept.push(put("checkItemAt", { itemUid: x.uid, checked: a.on, storeUid }).kept);
    } else {
      const r = d.recipes?.find(r => a.uid.startsWith(`${r.uid} `));
      if (r && a.uid === lineOf(r)) setCrossed(r, a.part, a.line, a.on);
    }
  }
  clearTimeout(settle);
  settle = setTimeout(() => {
    still.clear();
    void talk(news());
  }, STILL_MS);
  await Promise.all(kept);
  return acts.map(a => a.id);
}

function go(to: string) {
  if (to.startsWith("recipe ")) showRecipe(to.slice(7));
  else if (to === "meals" || to === "recipes") setTab(to);
  else {
    setTab(oneTab() ? "list" : "shop");
  }
  wantAdd(to === "add");
}

async function talk(say: Parameters<Native["tell"]>[0] = {}): Promise<void> {
  const heard = await native()!
    .tell(say)
    .catch(() => {
      told = ""; // it may not have arrived
      return {} as Heard;
    });
  if (heard.on) on = heard.on;
  if (heard.open) go(heard.open);
  const here = !!app.cache.household && !app.plight;
  if (heard.acts?.length && here) return talk({ done: await make(heard.acts), ...news() });
  if (heard.sync) {
    const { reached, saved } = await verify(true);
    return talk({ synced: reached && saved, ...news() });
  }
  const more = news();
  if (more.data) return talk(more);
}

/** Before the first screen, so that it is the one a widget asked for. */
export async function startWidgets() {
  const n = native();
  if (!n) return;
  n.look = () => void talk();
  listeners.add(() => {
    if (!on.length) return;
    later ??= setTimeout(() => {
      later = undefined;
      const more = news();
      if (more.data) void talk(more);
    }, 300);
  });
  // The look of the app may have changed, and Android may stop the page from here on.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void talk(news());
  });
  await Promise.race([talk(), new Promise(r => setTimeout(r, 500))]);
}
