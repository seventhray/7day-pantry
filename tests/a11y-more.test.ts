// Accessibility of the screens a11y.test.ts doesn't come to, and of what WCAG 2.2 AA says about messages and time.
//   npm run test:a11y-more      (needs npm run dev)
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { APP, add, begin, check, done, menu, phone, put, sleep, tap, text, until } from "./household.ts";
import { audit as auditIn } from "./audit.ts";

const p = await phone("Ann");
const audit = (where: string) => auditIn(p, where, check);
const press = (label: string, sel = "button") =>
  p.evaluate(
    (label, sel) => {
      const all = [...document.querySelectorAll<HTMLElement>(sel)].filter(b => b.offsetParent),
        b = all.find(
          b =>
            b.textContent?.trim() === label ||
            b.getAttribute("aria-label") === label ||
            (/^Edit ./.test(label) && b.title === label),
        );
      b?.click();
      return !!b;
    },
    label,
    sel,
  );
const said = (role: string, words: RegExp) =>
  p.$$eval(`[role=${role}]`, (els, w) => els.some(e => new RegExp(w).test(e.textContent ?? "")), words.source);

// 4.1.3 and 3.3.1: every error is words, and is read aloud when it comes
{
  const web = fileURLToPath(new URL("../web/src/", import.meta.url)),
    quiet = (fs.readdirSync(web, { recursive: true }) as string[])
      .filter(f => f.endsWith(".tsx"))
      .flatMap(f =>
        [...fs.readFileSync(web + f, "utf8").matchAll(/<\w+[^>]*className="error"[^>]*>/g)]
          .filter(m => !/role="(alert|status)"/.test(m[0]))
          .map(m => `${f}: ${m[0]}`),
      );
  check("every error message is read aloud", quiet.length === 0, quiet.join("\n"));
}
await p.goto(APP);
await until(p, s => s.includes("New household"));
await press("Have a code?");
await until(p, s => s.includes("Recovery code"));
await audit("entering a code");
await press("Recovery code");
await until(p, s => s.includes("Enter your recovery code"));
await audit("signing in with a recovery code");
await put(p, "main input", "ABCDEFGHJKLMNPQRSTUVWXYZ");
await tap(p, "Sign in");
let told = false;
for (let i = 0; i < 80 && !told; i++) {
  told = await said("alert", /\w/);
  if (!told) await sleep(100);
}
check("a wrong code is said aloud", told, await text(p));
await tap(p, "Back");

await begin(p, "Ann");
for (const n of ["Milk", "Eggs", "Bread", "Oat milk"]) await add(p, n);
await until(p, s => s.includes("Oat milk"));
await p.evaluate(() =>
  import("/src/store.ts" as string).then(S =>
    S.saveRecipes(
      ["Pancakes", "Pancakes!"].map(name => ({
        name,
        source: "https://example.com/pancakes",
        servings: "4",
        tags: "Breakfast",
        ingredients: "2 cups flour\n1 cup milk\n2 eggs",
        steps: "Mix.\nFry for 3 minutes.",
        notes: "Good with jam.",
      })),
    ),
  ),
);

await press("Select");
await sleep(300);
await p.evaluate(() => (document.querySelector("li.row button") as HTMLElement).click());
await sleep(300);
await audit("picking several items");
await p.evaluate(() => (document.querySelectorAll("li.row button.check")[1] as HTMLElement).click());
await sleep(200);
await press("Merge");
await sleep(200);
await audit("…and merging them");
await press("Cancel");
await sleep(200);
await press("Move");
await sleep(200);
await audit("…and where to move them");
await press("Done");
await sleep(200);
await press("Cancel");
await sleep(300);
await p.click(".fab");
await sleep(500);
await audit("the + sheet");
await p.keyboard.press("Escape");
await sleep(300);

await press("Recipes", ".bottombar button");
await until(p, s => s.includes("Pancakes"));
await audit("Recipes");
await press("Edit categories");
await sleep(300);
if (await p.$("[role=dialog]")) {
  await audit("the Categories sheet");
  await p.keyboard.press("Escape");
  await sleep(300);
}
await p.evaluate(() =>
  (
    [...document.querySelectorAll<HTMLElement>("main button, main a")].find(e =>
      e.textContent?.trim().startsWith("Pancakes"),
    ) as HTMLElement
  ).click(),
);
await until(p, s => s.includes("Fry for 3 minutes"));
await sleep(400);
await audit("a recipe");
await p.focus(".steps-list button");
await p.keyboard.press("Space");
await sleep(150);
check(
  "a step is checked off by keyboard",
  (await p.$eval(".steps-list button", e => e.getAttribute("aria-pressed"))) === "true",
);
await p.screenshot({ path: fileURLToPath(new URL("./screens/a11y-recipe.png", import.meta.url)), fullPage: true });
await p.keyboard.press("Space");
await p.focus(".time");
await p.keyboard.press("Enter");
await sleep(300);
await audit("a recipe with a timer");
await p.evaluate(() => {
  const t = JSON.parse(localStorage.getItem("list.timers")!);
  t[0].ends = Date.now() - 1000;
  localStorage.setItem("list.timers", JSON.stringify(t));
  dispatchEvent(new StorageEvent("storage", { key: "list.timers" }));
});
await sleep(300);
await audit("a timer that is over");
await press("Stop");
await sleep(200);
for (const [label, where] of [
  ["Add to meal plan", "adding a recipe to the plan"],
  ["Add to list", "adding a recipe to a list"],
] as const)
  if (await press(label)) {
    await sleep(400);
    await audit(where);
    if (!(await press("Cancel"))) await p.keyboard.press("Escape"); // the day is chosen in the Meals tab
    await sleep(300);
  }

for (const [item, where] of [
  ["Import recipes", "importing recipes"],
  ["Import shopping lists", "importing lists"],
  ["Find duplicates", "duplicates"],
] as const) {
  await menu(p, "Import and Sort");
  await sleep(400);
  const there = await p.evaluate(t => {
    const b = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find(b =>
      (b.querySelector("b")?.textContent ?? b.textContent)?.trim().startsWith(t),
    );
    b?.click();
    return !!b;
  }, item);
  await sleep(600);
  check(`(${where} opens)`, there, await text(p));
  await audit(where);
  for (let i = 0; i < 3 && (await p.$("[role=dialog]")); i++) {
    await p.keyboard.press("Escape");
    await sleep(300);
  }
}

await press("Shop", ".bottombar button");
await p.waitForSelector(".tripbar");
await sleep(400);
await p.evaluate(() => (document.querySelector("li.row .check") as HTMLElement).click());
await until(p, s => s.includes("Done shopping"));
await press("Done shopping");
await sleep(1200);
await audit("ending a trip");
await p.keyboard.press("Escape");
await sleep(300);
await press("Select");
await sleep(300);
await audit("picking items, one of them in the cart");
await press("Cancel");
await sleep(200);

// 2.2.1: Undo doesn't run out by itself
await press("Plan", ".bottombar button");
await sleep(400);
await press("Edit Bread");
await sleep(400);
await press("Delete item");
await until(p, s => s.includes("Removed Bread"));
check("what was removed is said, with Undo", await said("status", /Removed Bread/));
await sleep(7000);
check("after seven seconds Undo is still there", !!(await p.$(".undo button")));
await p.focus(".undo button");
await p.keyboard.press("Enter");
check("…and works, by keyboard", await until(p, s => /Bread/.test(s) && !s.includes("Removed Bread")), await text(p));
await press("Edit Bread");
await sleep(400);
await press("Delete item");
await until(p, s => s.includes("Removed Bread"));
await press("Meals", ".bottombar button");
await press("Plan", ".bottombar button");
await sleep(300);
check("a tap soon after leaves it", !!(await p.$(".undo button")));
await sleep(6000);
await press("Shop", ".bottombar button");
await sleep(400);
await press("Plan", ".bottombar button");
await sleep(300);
check("…and one after six seconds takes it away", !(await p.$(".undo")));

await p.click("button.conn");
await sleep(5000);
check("the connection's status is still there after five seconds", !!(await p.$(".conn-pop")));
await p.evaluate(() => document.body.click());
await sleep(200);
check("…and goes with the next tap", !(await p.$(".conn-pop")));

// 1.4.1: the dot tells its states apart without color
await menu(p, "Help");
await sleep(400);
// Drawn in black, as large as each other: how much of each is ink, and whether there is any in the middle.
const ink = await p.$$eval(".help .dot", async els =>
  Promise.all(
    els.map(async e => {
      const svg = e.cloneNode(true) as SVGElement;
      for (const [k, v] of Object.entries({
        xmlns: "http://www.w3.org/2000/svg",
        width: "64",
        height: "64",
        color: "#000",
      }))
        svg.setAttribute(k, v);
      const img = new Image();
      img.src = "data:image/svg+xml," + encodeURIComponent(svg.outerHTML);
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }).getContext("2d")!;
      c.drawImage(img, 0, 0);
      const px = c.getImageData(0, 0, 64, 64).data,
        full = (x: number, y: number) => px[(y * 64 + x) * 4 + 3]! > 128;
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i]! > 128) n++;
      return { share: Math.round((n / 4096) * 100), left: full(20, 32), right: full(44, 32) };
    }),
  ),
);
check(
  "the dot has a shape for each state: full, half and a ring of dots",
  ink.length === 3 &&
    ink.map(x => `${x.left} ${x.right}`).join() === "true true,true false,false false" &&
    ink[0]!.share > ink[1]!.share * 1.3 &&
    ink[1]!.share > ink[2]!.share * 1.3,
  JSON.stringify(ink),
);
await p.$eval(".help .dot", e => e.scrollIntoView({ block: "center" }));
await sleep(200);
await p.screenshot({ path: fileURLToPath(new URL("./screens/a11y-dots.png", import.meta.url)) });
await done();
