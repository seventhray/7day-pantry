// The app on a wide screen: a computer, a tablet, a phone on its side. Two columns where there is room for them.
//   npm run test:wide      (needs npm run dev)
import { audit } from "./audit.ts";
import { add, APP, begin, check, done, phone, sleep, tap, text, until } from "./household.ts";

const p = await phone("Ann");
const size = async (width: number, height = 800) => {
  await p.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await sleep(200);
};
/** Where things are: the sections of each column, how wide the page is, and whether it goes past the screen. */
const look = () =>
  p.evaluate(() => ({
    columns: [...document.querySelectorAll(".column")].map(c =>
      [...c.querySelectorAll("section > :first-child")].map(h => h.textContent!.replace(/ ?\(\d+\)$/, "")).join(),
    ),
    sections: [...document.querySelectorAll("section.group h3, section.bought h2")].map(h => h.textContent).join(),
    page: Math.round(document.querySelector("main")!.getBoundingClientRect().width),
    over: document.documentElement.scrollWidth - innerWidth,
  }));
const said = async () => JSON.stringify(await look());
const box = (sel: string) =>
  p.$$eval(sel, all =>
    all.map(e => {
      const { x, y, width, right } = e.getBoundingClientRect();
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), right: Math.round(right) };
    }),
  );
const press = (sel: string) => p.$eval(sel, e => (e as HTMLElement).click());

await begin(p, "Ann");
for (const x of ["Bananas", "Spinach", "Tomatoes", "Bread", "Milk", "Yogurt", "Rice"]) {
  await add(p, x);
  await sleep(120);
}
await until(p, s => s.includes("Rice"));
const narrow = await look();
check("on a phone it is one column", narrow.columns.length === 0 && narrow.page === 384, await said());
await p.type(".addbox input", "Egg");
await size(1280);
const wide = await look();
check("wider, there are two", wide.columns.length === 2 && wide.page > 1100 && wide.page < 1280 && wide.over === 0, await said()); // prettier-ignore
check("…with the sections in the same order", wide.sections === narrow.sections && wide.columns.join() === narrow.sections, await said()); // prettier-ignore
const [left, right] = await box(".column");
check("…side by side, of one width", left!.y === right!.y && left!.right < right!.x && left!.width === right!.width, JSON.stringify([left, right])); // prettier-ignore
check("…and what was being typed is still there", (await p.$eval(".addbox input", e => (e as HTMLInputElement).value)) === "Egg"); // prettier-ignore
await p.$eval(".addbox input", e => (e as HTMLInputElement).select());
await p.keyboard.press("Backspace");
await audit(p, "Plan, wide", check);
await p.screenshot({ path: "tests/screens/wide-1-plan.png" });
await size(800, 1100);
check("a tablet has two as well", (await look()).columns.length === 2 && (await look()).over === 0, await said());
await size(700, 1000);
check("without the room there is one, no wider than before", (await look()).columns.length === 0 && (await look()).page <= 640, await said()); // prettier-ignore
await size(1280);

await tap(p, "Shop");
await until(p, s => s.includes("items"));
const shop = await look();
const first = shop.columns[1]!.split(",")[0]!;
// Everything but one of the first column
const names = await p.$$eval(".column:first-child li.row", all => all.map(r => (r as HTMLElement).dataset.uid!));
for (const uid of names.slice(1)) await press(`li.row[data-uid="${uid}"] .check`);
await until(p, s => s.includes("In the cart"), 6000);
await sleep(400);
const after = await look();
check(
  "with items checked off, no section changes columns",
  after.columns[1]!.startsWith(first) && after.columns[1]!.endsWith("In the cart"),
  JSON.stringify([shop.columns, after.columns]),
);
const [bar] = await box(".tripbar"),
  [plus] = await box(".fab"),
  [page] = await box("main");
check("the + is at the end of the bar, which is as wide as the page", bar!.width === page!.width && plus!.right < bar!.right && plus!.right > bar!.right - 40, JSON.stringify([bar, plus, page])); // prettier-ignore
await audit(p, "Shop, wide", check);
await p.screenshot({ path: "tests/screens/wide-2-shop.png" });

await p.evaluate(() =>
  import("/src/store.ts" as string).then(S =>
    S.saveRecipes(
      ["Soup", "Tacos", "Curry", "Omelet"].map(name => ({
        name,
        source: "",
        servings: "4",
        tags: "Dinner",
        ingredients: "2 cups broth\n1 onion\n3 carrots",
        steps: "Chop the onion.\nSimmer for 20 minutes.",
        notes: "Freezes well.",
      })),
    ),
  ),
);
await tap(p, "Recipes");
await until(p, s => s.includes("Tacos"));
const cards = await box(".recipes li");
check("recipes stand beside each other", cards.filter(c => c.y === cards[0]!.y).length === 3, JSON.stringify(cards));
await audit(p, "Recipes, wide", check);
await p.screenshot({ path: "tests/screens/wide-3-recipes.png" });
await press(".recipe-row");
await until(p, s => s.includes("Directions"));
const parts = () => box(".recipe-parts > div");
let [what, how] = await parts();
check("a recipe has its directions beside the ingredients", what!.right < how!.x && Math.abs(what!.y - how!.y) < 2, JSON.stringify([what, how])); // prettier-ignore
await audit(p, "a recipe, wide", check);
await p.screenshot({ path: "tests/screens/wide-4-recipe.png" });
await tap(p, "Edit recipe");
[what, how] = await box(".recipe-edit textarea");
check("…also while it is edited", what!.right < how!.x && what!.y === how!.y, JSON.stringify([what, how]));
await p.screenshot({ path: "tests/screens/wide-5-edit.png" });
await tap(p, "Cancel");
await press(".bottombar button:nth-child(3)");
await until(p, s => s.includes("This week"));
const days = await box(".day");
check("the week is in rows of four days", days.filter(d => d.y === days[0]!.y).length === 4, JSON.stringify(days));
await press(".day .day-head button");
await p.waitForSelector(".sheet .hits button");
await press(".sheet .hits button");
await sleep(400);
if ((await text(p)).includes("Add to the shopping list?")) await tap(p, "Skip");
await audit(p, "Meals, wide", check);
await p.screenshot({ path: "tests/screens/wide-6-meals.png" });
await press(".meal-name.link");
await p.waitForSelector(".sheet .recipe-parts");
await sleep(300);
[what, how] = await parts();
check("in a dialog the directions are under the ingredients", what!.x === how!.x && how!.y > what!.y, JSON.stringify([what, how])); // prettier-ignore
const corners = await p.$eval(".sheet", e => {
  const c = getComputedStyle(e);
  return [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius, c.borderBottomLeftRadius];
});
check(
  "…and its corners are round, the bottom ones too",
  corners.every(r => r === "16px"),
  corners.join(),
);
await p.screenshot({ path: "tests/screens/wide-7-dialog.png" });
await tap(p, "Done");

// Large text needs more room for the same words
await p.evaluate(() => localStorage.setItem("list.theme", JSON.stringify({ text: 200 })));
await p.goto(APP);
await until(p, s => s.includes("Bananas") || s.includes("Spinach"));
check("with large text there is one column", (await look()).columns.length === 0 && (await look()).over === 0, await said()); // prettier-ignore
await done();
