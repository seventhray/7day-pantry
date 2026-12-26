// The home screen widgets of the Android app, from the page's side: what they are told, and what a tap on one does. The
// app itself is stood in for; its own side is in android/.
//   npm run test:widgets      (needs npm run dev)
import { APP, begin, check, done, phone, sleep, text, until, type Page } from "./household.ts";

type Line = { h?: string; t?: string; uid?: string; name?: string; qty?: string; note?: string; done?: boolean };
type Shown = {
  look?: { mode: string; day: Record<string, string>; night: Record<string, string> };
  shop?: { name: string; lines: Line[] };
  meals?: { day: string; name: string; recipe: string }[];
  cook?: { uid: string; name: string; lines: Line[] } | null;
};

/** What Android keeps: which widgets there are, what they show, and the taps not yet made. */
const ANDROID = `(() => {
  const a = (window.android = { on: ["shop", "meals", "cook"], acts: [], open: undefined, sync: location.search === "?widgets", data: null, told: 0, synced: null });
  window.pantryWidgets = {
    tell: async said => {
      if (said.data) { a.data = JSON.parse(said.data); a.told++; }
      if (said.done) a.acts = a.acts.filter(x => !said.done.includes(x.id));
      if ("synced" in said) { a.synced = said.synced; a.sync = false; }
      const heard = { on: a.on, acts: a.acts, sync: a.sync, open: a.open };
      a.open = undefined;
      return heard;
    },
  };
})()`;
const p = await phone("Ann");
await p.evaluateOnNewDocument(ANDROID);
await p.goto(APP);
const shown = (of: Page = p) => of.evaluate(() => (window as any).android.data as Shown | null);
/** Waits until the widgets show it. */
const when = async (f: (s: Shown) => unknown, of: Page = p, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) {
    const s = await shown(of).catch(() => null);
    if (s && f(s)) return true;
  }
  return false;
};
const words = (lines: Line[] | undefined) =>
  (lines ?? [])
    .map(l =>
      l.h ? `[${l.h}]` : l.t ? `(${l.t})` : [l.name, l.qty, l.note].filter(Boolean).join(" ") + (l.done ? " x" : ""),
    )
    .join(", ");
/** A tap on a line of a widget. */
const tap = (a: object) =>
  p.evaluate(
    a => {
      const { android, pantryWidgets } = window as any;
      android.acts.push({ id: `${Math.random()}`, ...a });
      pantryWidgets.look();
    },
    a as Record<string, string>,
  );
const opens = async (where: string) => {
  await p.evaluate(where => {
    const { android, pantryWidgets } = window as any;
    android.open = where;
    pantryWidgets.look();
  }, where);
  await sleep(500);
};
const tab = () => p.evaluate(() => document.querySelector(".bottombar .on")?.textContent);
const store = (f: string) =>
  p.evaluate(`import("/src/store.ts").then(async S => { const { app } = await import("/src/store/base.ts"); ${f} })`);

check("with no household here there is nothing to show", await when(s => Object.keys(s).length === 0));
await begin(p, "Ann");
await store(`
  const list = app.cache.lists[0].uid;
  S.addItem(list, "Bananas", 6, "", ""); S.addItem(list, "Whole milk", 1, "organic", ""); S.addItem(list, "Coffee beans", 1, "", "");
  S.saveRecipes([{ name: "Soup", source: "", servings: "4", tags: "", ingredients: "2 cups broth\\nTo serve:\\n1 onion", steps: "Simmer for 10 minutes.\\nServe.", notes: "Good cold." }]);
`);
check(
  "Shop has the list by its sections, with amounts and notes",
  await when(s => words(s.shop?.lines).includes("Bananas ×6") && words(s.shop?.lines).includes("Whole milk organic")),
  words((await shown())?.shop?.lines),
);
check(
  "…each section once, and the colors for day and night",
  await when(s => {
    const h = (s.shop?.lines ?? []).filter(l => l.h).map(l => l.h);
    return (
      h.length >= 2 && new Set(h).size === h.length && /^#/.test(s.look!.day.bg!) && s.look!.day.bg !== s.look!.night.bg
    );
  }),
  JSON.stringify((await shown())?.look),
);

// Ticked
const uidOf = async (name: string) => (await shown())!.shop!.lines.find(l => l.name === name)!.uid!;
const milk = await uidOf("Whole milk");
await tap({ do: "check", uid: milk, on: true });
check(
  "a tap checks the item off, and it stays where it was for a moment",
  await when(s => words(s.shop?.lines).includes("Whole milk organic x") && !words(s.shop?.lines).includes("[In the")),
  words((await shown())?.shop?.lines),
);
check("…is told only once it is kept", (await p.evaluate(() => (window as any).android.acts.length)) === 0);
check(
  "…and then goes to the cart",
  await when(s => /\[In the cart\], Whole milk organic x$/.test(words(s.shop?.lines))),
  words((await shown())?.shop?.lines),
);
await tap({ do: "check", uid: milk, on: false });
check(
  "a second tap puts it back",
  await when(s => words(s.shop?.lines).includes("Whole milk organic") && !words(s.shop?.lines).includes(" x")),
  words((await shown())?.shop?.lines),
);
await tap({ do: "check", uid: "gone", on: true });
await sleep(300);
check(
  "a tap on what is no longer there is forgotten",
  (await p.evaluate(() => (window as any).android.acts.length)) === 0,
);

// Meals
await store(`
  const day = n => { const t = new Date(); t.setDate(t.getDate() + n); return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"); };
  S.putMeal({ day: day(0), recipeUid: app.cache.recipes[0].uid, text: "Soup" }); S.putMeal({ day: day(3), text: "Leftovers" }); S.putMeal({ day: day(20), text: "Far off" }); S.putMeal({ day: day(-1), text: "Yesterday's" });
`);
check(
  "Meals has the plan from today on, with its recipes",
  await when(s => s.meals?.map(m => `${m.name}${m.recipe ? "+" : ""}`).join() === "Soup+,Leftovers"),
  JSON.stringify((await shown())?.meals),
);

// Cook
check(
  "Cook has today's recipe while none was opened",
  await when(
    s =>
      words(s.cook?.lines) ===
      "[Ingredients], 2 cups broth, [To serve:], 1 onion, [Directions], Simmer for 10 minutes., Serve., [Notes], Good cold.",
  ),
  words((await shown())?.cook?.lines),
);
const soup = (await shown())!.cook!.uid;
await tap({ do: "cross", uid: soup, part: "ingredients", line: 2, on: true });
await tap({ do: "cross", uid: soup, part: "steps", line: 0, on: true });
check(
  "a tap crosses off an ingredient, and a step",
  await when(s => {
    const w = words(s.cook?.lines);
    return w.includes("1 onion x") && w.includes("Simmer for 10 minutes. x") && !w.includes("broth x");
  }),
  words((await shown())?.cook?.lines),
);
await opens(`recipe ${soup}`);
check(
  "…in the recipe too, which a tap on the title opens",
  (await tab()) === "Recipes" &&
    (await p.$$eval(".ingredients.reading li.done, .steps-list li.done", els => els.length)) === 2,
  `${await tab()} ${(await text(p)).slice(0, 120)}`,
);
await p.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".steps-list button")]
    .find(b => b.textContent!.endsWith("start timer"))!
    .click(),
);
check(
  "a timer stands above the rest",
  await when(s => /^\(Simmer for 10 minutes\)/.test(words(s.cook?.lines))),
  words((await shown())?.cook?.lines),
);

// Opened from a widget
await opens("meals");
check("a tap on Meals opens Meals", (await tab()) === "Meals", String(await tab()));
await opens("add");
check(
  "the + of Shop opens the list with its popup",
  (await tab()) === "Shop" && !!(await p.$("[role=dialog] input[aria-label='Add an item']")),
  String(await tab()),
);
await opens("shop");
check("…and the title the list alone", (await tab()) === "Shop" && !(await p.$("[role=dialog]")));

// Only what is on the home screen
const told = () => p.evaluate(() => (window as any).android.told as number);
await p.evaluate(() => {
  const { android, pantryWidgets } = window as any;
  android.on = ["meals"];
  pantryWidgets.look();
});
check("only the widgets there are get anything", await when(s => !!s.meals && !s.shop && !("cook" in s)));
await p.evaluate(() => {
  const { android, pantryWidgets } = window as any;
  android.on = [];
  pantryWidgets.look();
});
await sleep(300);
const before = await told();
await store(`S.addItem(app.cache.lists[0].uid, "Rice", 1, "", "");`);
await sleep(800);
check("…and with none, nothing is told", (await told()) === before);

// The page without a window
await p.goto("about:blank");
const q = await p.browserContext().newPage();
q.on("pageerror", e => check("no error without a window", false, String(e)));
await q.evaluateOnNewDocument(ANDROID);
await q.goto(`${APP}/?widgets`);
check(
  "opened for its widgets alone, the page tells them everything",
  (await when(s => words(s.shop?.lines).includes("Rice") && !!s.cook && !!s.meals?.length, q)) &&
    (await when(() => q.evaluate(() => (window as any).android.synced === true), q)),
  JSON.stringify(await shown(q)),
);
check("…and draws nothing itself", (await text(q)).trim() === "" && !(await q.$(".bottombar")));
await q.close();

// Signed out
await p.goto(APP);
await until(p, s => s.includes("Groceries"));
// Every way out of a household ends in this.
await store(`await (await import("/src/store/clear.ts")).clearHousehold(false);`);
check("signed out, the widgets are emptied", await when(s => Object.keys(s).length === 0));
await done();
