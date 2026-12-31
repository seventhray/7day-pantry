// Recipes onto lists and days, and many of them, in the demo household (nothing to start, nothing to clean up).
// npm run dev must run.
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4280";
let passed = 0,
  failed = 0;
const check = (what: string, good: boolean, more: unknown = "") => {
  good ? passed++ : failed++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}${good ? "" : ` ${JSON.stringify(more)}`}`);
};
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function demo() {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
  p.on("pageerror", e => check("no error on the page", false, String(e)));
  await p.goto(`${APP}/demo`);
  await p.waitForSelector(".bottombar");
  return p;
}
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (f(await text(p))) return true;
  return false;
};
/** The button with these words or this name; the last one, as a sheet comes after its page. */
async function tap(p: Page, label: string) {
  for (const end = Date.now() + 5000; Date.now() < end; await wait(60))
    if (
      await p.evaluate(l => {
        const b = [...document.querySelectorAll<HTMLButtonElement>("button, label.tick")]
          .filter(b => [b.ariaLabel, (b.querySelector("b") ?? b).textContent!.trim()].includes(l) && !b.disabled)
          .at(-1);
        b?.click();
        return !!b;
      }, label)
    )
      return wait(350);
  throw new Error(`nothing to tap: ${label}\n${await text(p)}`);
}
const commit = (p: Page) =>
  p.evaluate(() => {
    const b = document.querySelector<HTMLButtonElement>(".add-ingredients .foot .primary");
    return b ? `${b.textContent!.trim()}${b.disabled ? " (off)" : ""}` : "";
  });
/** The first ingredient that the list hasn't got. */
const tick = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".add-ingredients .ingredients li")]
      .find(l => l.querySelector("input") && !l.querySelector(".there"))!
      .querySelector<HTMLElement>("input")!
      .click(),
  );
/** Straight from the app's own parts: the development server has each of them once. */
const inApp = <T>(p: Page, code: string) => p.evaluate(`(async () => { ${code} })()`) as Promise<T>;
const lists = (p: Page) =>
  inApp<string[]>(p, `return (await import("/src/store/shown.ts")).shown().lists.map(l => l.name)`);

// ---- which list the ingredients go to
{
  const p = await demo(),
    [first] = await lists(p);
  await inApp(
    p,
    `const S = await import("/src/store.ts"), { shown } = await import("/src/store/shown.ts"); for (const l of shown().lists.slice(1)) S.deleteList(l.uid)`,
  );
  await tap(p, "Recipes");
  await tap(p, "Tomato Soup");
  await tap(p, "Add to list");
  await tick(p);
  await wait(100);
  check("with one list nothing is asked, and the button names it", /^Add 1 to /.test(await commit(p)), await commit(p));
  check("…in full", (await commit(p)) === `Add 1 to ${first}`, await commit(p));
  await inApp(p, `const S = await import("/src/store.ts"); S.addList("Hardware store")`);
  await wait(200);
  await tap(p, "Lists");
  await tap(p, `Plan: ${first}`).catch(async () => {
    await p.evaluate(() => document.querySelector<HTMLElement>(".list-name")!.click());
    await wait(350);
  });
  await p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".sheet button")]
      .find(b => b.textContent!.includes("Hardware store"))!
      .click(),
  );
  await until(p, s => s.includes("Hardware store"));
  await tap(p, "Recipes");
  await tap(p, "Tomato Soup");
  await tap(p, "Add to list");
  await tick(p);
  await wait(100);
  check(
    "after the hardware store, with none picked before, it asks",
    (await commit(p)) === "Choose a list (off)",
    await commit(p),
  );
  await tap(p, first!);
  await tick(p);
  await wait(100);
  check("a list picked is on the button", (await commit(p)) === `Add 1 to ${first}`, await commit(p));
  await p.evaluate(() => document.querySelector<HTMLElement>(".add-ingredients .foot .primary")!.click());
  check("…and gets the item", await until(p, s => s.includes(`Updated ${first}: 1 item.`)));
  await tap(p, "All recipes");
  await tap(p, "Overnight Oats");
  await tap(p, "Add to list");
  await tick(p);
  await wait(100);
  check("the next recipe goes there too, whatever list is on screen", (await commit(p)) === `Add 1 to ${first}`, [
    await commit(p),
  ]);
  await inApp(
    p,
    `const S = await import("/src/store.ts"), { shown } = await import("/src/store/shown.ts"); S.addList("Party");
     S.deleteList(shown().lists.find(l => l.name === ${JSON.stringify(first)}).uid)`,
  );
  await wait(300);
  check("a list deleted meanwhile is asked for again", (await commit(p)) === "Choose a list (off)", await commit(p));
  await p.browserContext().close();
}

// ---- what changes in the household while ingredients are picked
{
  const p = await demo(),
    [kept, other] = await lists(p);
  const store = (code: string) =>
    inApp(
      p,
      `const S = await import("/src/store.ts"), { shown } = await import("/src/store/shown.ts"), d = shown(); ${code}`,
    );
  const lines = (text: string) =>
    store(
      `const r = d.recipes.find(r => r.name === "Tomato Soup"); S.putRecipe({ ...r, ingredients: ${JSON.stringify(text)} })`,
    );
  const ticked = () =>
    p.$$eval(".add-ingredients .ingredients input:checked", all => all.map(e => e.getAttribute("aria-label")).join());
  await lines("2 onions\n3 eggs\n1 leek\n1 leek");
  await tap(p, "Recipes");
  await tap(p, "Tomato Soup");
  await tap(p, "Add to list");
  await tap(p, kept!);
  const pick = (name: string) =>
    p.evaluate(n => document.querySelector<HTMLElement>(`.add-ingredients input[aria-label="${n}"]`)!.click(), name);
  await pick("2 onions");
  await wait(100);
  await lines("3 eggs\n1 leek\n2 onions\n1 leek");
  await wait(300);
  check("lines put in another order: the same one is ticked", (await ticked()) === "2 onions", await ticked());
  await lines("3 eggs\n1 leek\n4 shallots\n1 leek");
  await wait(300);
  check("a line that is another now isn't ticked", (await ticked()) === "", await ticked());
  check("…and nothing is there to add", (await commit(p)).endsWith("(off)"), await commit(p));
  await pick("3 eggs");
  await p.evaluate(() => document.querySelector<HTMLElement>(".add-ingredients .foot .primary")!.click());
  await until(p, s => s.includes(`Updated ${kept}`)); // the list for recipes from now on
  await pick("4 shallots");
  await tap(p, other!);
  check("another list is picked", (await commit(p)) === `Add 1 to ${other}`, await commit(p));
  await store(`S.deleteList(d.lists.find(l => l.name === ${JSON.stringify(other)}).uid)`);
  await wait(300);
  check(
    "the picked list deleted: no other takes its place",
    (await commit(p)) === "Choose a list (off)",
    await commit(p),
  );
  await store(`for (const l of d.lists) if (l.name !== ${JSON.stringify(kept)}) S.deleteList(l.uid)`);
  await wait(300);
  await tap(p, kept!);
  check("…and the only one left can be picked", (await commit(p)) === `Add 1 to ${kept}`, await commit(p));
  await p.browserContext().close();
}

// ---- the demo, which saves nothing
{
  const p = await demo();
  await tap(p, "Lists");
  await p.evaluate(() => document.querySelector<HTMLElement>(".circle")!.click());
  await wait(300);
  await tap(p, "Done shopping");
  await until(p, s => s.includes("End trip"));
  await wait(300);
  const s = await text(p);
  check("the demo doesn't say that changes are saved", !/All changes saved|up to date/i.test(s), s.slice(-300));
  check(
    "…nor does its dot",
    (await p.$eval(".conn", e => e.getAttribute("aria-label"))) === "This is a demo. Changes aren't saved.",
  );
  await p.browserContext().close();
}

// ---- a sheet is solid while it opens
{
  const p = await demo();
  await p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button")].find(b => b.textContent === "More")!.click(),
  );
  await p.waitForSelector(".sheet");
  const seen = await p.evaluate(() => {
    const a = document.querySelector(".sheet")!.getAnimations()[0];
    if (!a) return -1;
    a.pause();
    a.currentTime = 0;
    return Number(getComputedStyle(document.querySelector(".sheet")!).opacity);
  });
  check("a sheet is solid from its first moment", seen === 1, seen);
  await p.browserContext().close();
}

// ---- five thousand recipes
{
  const p = await demo();
  await inApp(
    p,
    `const m = await import("/src/store/base.ts"), c = m.app.cache, like = c.recipes[0];
     c.recipes = [...c.recipes, ...Array.from({ length: 4990 }, (_, i) => ({ ...like, uid: "many" + i,
       name: "Bowl " + String(i).padStart(4, "0"), tags: i % 2 ? "Dinner" : "Quick" }))];
     m.bump();`,
  );
  await tap(p, "Recipes");
  const rows = () => p.evaluate(() => document.querySelectorAll(".recipe-row").length);
  check("only what is looked at is drawn", (await rows()) <= 180, await rows());
  await p.type("input[aria-label='Search recipes']", "bowl 4987");
  check("a search finds one far down", (await until(p, s => s.includes("Bowl 4987"))) && (await rows()) === 1);
  check("…and Export has that one", await until(p, s => s.includes("Export 1")));
  await p.$eval("input[aria-label='Search recipes']", e => (e as HTMLInputElement).select());
  await p.type("input[aria-label='Search recipes']", "bowl");
  check("…and all that a search finds, drawn or not", await until(p, s => s.includes("Export 4990")));
  const before = await rows();
  for (let i = 0; i < 4; i++) {
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await wait(150);
  }
  check("more are drawn on the way down", (await rows()) > before + 100, [before, await rows()]);
  await p.evaluate(() => scrollTo(0, 5000));
  await wait(200);
  const at = await p.evaluate(() => {
    const r = [...document.querySelectorAll<HTMLElement>(".recipe-row")].find(
      e => e.getBoundingClientRect().top > 200,
    )!;
    r.click();
    return scrollY;
  });
  await tap(p, "All recipes");
  const back = await p.evaluate(() => scrollY);
  check("a recipe closed leads back to its place", Math.abs(back - at) < 5, [at, back]);
  check(
    "…with the search still there",
    (await p.$eval("input[aria-label='Search recipes']", e => (e as HTMLInputElement).value)) === "bowl",
  );
  // The end of the list is another element each time it is shown.
  const down = async () => {
    const had = await rows();
    for (let i = 0; i < 4; i++) {
      await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await wait(150);
    }
    return (await rows()) > had + 100;
  };
  const last = () =>
    p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".recipe-row")].at(-1)!.click()).then(() => wait(350));
  check("…and more are drawn from there", await down(), await rows());
  await last();
  await tap(p, "Edit recipe");
  await tap(p, "Cancel");
  await tap(p, "All recipes");
  check("…after a look at the editor too", await down(), await rows());
  await tap(p, "Export 4990");
  await tap(p, "All recipes");
  check("…and after Export", await down(), await rows());
  await p.browserContext().close();
}

// ---- a day's picker, among many
{
  const p = await demo();
  await inApp(
    p,
    `const m = await import("/src/store/base.ts"), c = m.app.cache, like = c.recipes[0];
     c.recipes = [...c.recipes, ...Array.from({ length: 700 }, (_, i) => ({ ...like, uid: "many" + i,
       name: "Bowl " + String(i).padStart(4, "0"), tags: i === 650 ? "Quick" : "", ingredients: i === 651 ? "1 kohlrabi" : "1 egg" }))];
     m.bump();`,
  );
  await tap(p, "Meals");
  const open = () =>
    p.evaluate(() => document.querySelector<HTMLElement>("button[aria-label^='Add a meal on']")!.click());
  const hits = () => p.$$eval(".sheet .hits button", els => els.map(e => e.textContent!));
  await open();
  await p.waitForSelector(".sheet .hits");
  await p.type("input[aria-label=Meal]", "kohlrabi");
  await wait(200);
  check("a recipe is found by an ingredient", (await hits()).includes("Bowl 0651"), await hits());
  await p.$eval("input[aria-label=Meal]", e => (e as HTMLInputElement).select());
  await p.type("input[aria-label=Meal]", "bowl");
  await wait(200);
  check("…and all that fit are there, not the first six", (await hits()).length > 50, (await hits()).length);
  await tap(p, "Quick");
  check("…of one category", (await hits()).filter(x => x.startsWith("Bowl")).join() === "Bowl 0650", await hits());
  await p.keyboard.press("Escape");
  await wait(300);
  check("Escape plans nothing", !(await p.$(".sheet")) && !(await text(p)).includes("Bowl"));
  await open();
  await p.waitForSelector("input[aria-label=Meal]");
  await p.type("input[aria-label=Meal]", "Dinner at Sam's");
  await p.keyboard.press("Enter");
  check("a meal in one's own words is kept", await until(p, s => s.includes("Dinner at Sam's")));
  await p.browserContext().close();
}

// ---- a recipe's categories, and the end of cooking, on its page
{
  const p = await demo();
  await tap(p, "Recipes");
  await tap(p, "Tomato Soup");
  const tags = () => p.$eval(".recipe-cat", e => e.textContent!);
  const was = await tags();
  const cats = () => p.evaluate(() => document.querySelector<HTMLElement>(".recipe-cat")!.click());
  await cats();
  await wait(350);
  await tap(p, "Dinner");
  await tap(p, "Cancel");
  check("Cancel leaves a recipe's categories as they were", (await tags()) === was, await tags());
  await cats();
  await wait(350);
  await tap(p, "Dinner");
  await p.type("input[aria-label='New category']", "Winter");
  await tap(p, "Save");
  const now = await tags();
  check(
    "Save has the one picked and the one typed",
    /Dinner/.test(now) && /Winter/.test(now) && now.includes("Soups"),
    now,
  );
  await tap(p, "All recipes");
  await p.waitForSelector(".recipe-cats");
  await tap(p, "Winter");
  check("…and the box can be looked through by it", (await p.$$(".recipe-row")).length === 1);
  await tap(p, "Tomato Soup");
  check("nothing crossed off, nothing to finish", !(await text(p)).includes("Finish cooking"));
  await p.evaluate(() => document.querySelector<HTMLElement>(".ingredients.reading button")!.click());
  await until(p, s => s.includes("Finish cooking"));
  await tap(p, "Finish cooking");
  check("Finish cooking takes every mark away", (await p.$$(".recipe [aria-pressed=true]")).length === 0);
  await p.browserContext().close();
}

await browser.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
