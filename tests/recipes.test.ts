// Browser test for the recipe box and imports: two phones, the built app through the real gateway (port 4294), a
// stand-in model and a stand-in recipe site. Screenshots go to tests/screens/.
//   npm run test:recipes       (builds web/dist-test-recipes for shopping-dev; needs npm run dev)
import { fileURLToPath } from "node:url";
import { canStart, inviteOn, later as past } from "./phones.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawn, execFileSync } from "node:child_process";
import { addFiveFor } from "./five-stores.ts";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4294";
const SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};

// A recipe site (its page carries schema.org recipe data) and the model, which reads every picture as a recipe.
const ld = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Lemon Pasta",
  recipeYield: "4 servings",
  recipeIngredient: ["1 lb spaghetti", "2 lemons, zested", "1 cup water", "Salt to taste"],
  recipeInstructions: [
    { "@type": "HowToStep", text: "Boil the pasta." },
    { "@type": "HowToStep", text: "Toss with lemon." },
  ],
};
let pageAsked = "";
const stand = http.createServer(async (req, res) => {
  if (req.url?.startsWith("/page")) {
    pageAsked = new URL(req.url, "http://x").searchParams.get("u") ?? "";
    res.setHeader("content-type", "text/html");
    return void res.end(`<html><script type="application/ld+json">${JSON.stringify(ld)}</script></html>`);
  }
  for await (const _ of req) {
    /* the picture */
  }
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              kind: "recipe",
              items: [],
              recipe: {
                name: "Grandma's Bread",
                servings: "1 loaf",
                ingredients: ["3 cups flour", "1 packet yeast"],
                steps: ["Knead.", "Bake."],
                notes: "",
              },
            }),
          },
        },
      ],
    }),
  );
});
await new Promise<void>(r => stand.listen(8896, "127.0.0.1", () => r()));

execFileSync("npx", ["vite", "build", "--outDir", "dist-test-recipes", "--emptyOutDir"], {
  cwd: fileURLToPath(new URL("../web/", import.meta.url)),
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
const gw = spawn("node", ["gateway/main.ts"], {
  env: {
    ...process.env,
    LIST_CACHE: `${os.tmpdir()}/list-recipes-${process.pid}.json`,
    LIST_PORT: "4294",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-test-recipes",
    LIST_LLM: "http://127.0.0.1:8896/v1/chat/completions",
    LIST_IMPORT_BASE: "http://127.0.0.1:8896/page",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
for (let i = 0; i < 50; i++) {
  try {
    await fetch(APP);
    break;
  } catch {
    await sleep(100);
  }
}

// Files to import: a Paprika export with two recipes, and a screenshot.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-import-"));
const paprika = (r: object) => zlib.gzipSync(Buffer.from(JSON.stringify(r)));
function zip(files: [string, Buffer][]) {
  const locals: Buffer[] = [],
    centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const comp = zlib.deflateRawSync(data),
      n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, comp);
    centrals.push(ch, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrals),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const paprikaFile = path.join(dir, "Recipes.paprikarecipes");
fs.writeFileSync(
  paprikaFile,
  zip([
    [
      "Tacos.paprikarecipe",
      paprika({
        name: "Tacos",
        ingredients: "1 lb ground beef\n8 tortillas\n1 onion, diced",
        directions: "Brown the beef.\nFill the tortillas.",
        servings: "4",
        categories: ["Dinner"],
      }),
    ],
    [
      "Pancakes.paprikarecipe",
      paprika({
        name: "Pancakes",
        ingredients: "2 cups flour\n2 large eggs\n1 ½ cups milk",
        directions: "Mix.\nCook.",
        servings: "12",
      }),
    ],
  ]),
);
// The same file later: one the same, one changed, one under another name, one like another, and one new
const laterFile = path.join(dir, "Later.paprikarecipes");
fs.writeFileSync(
  laterFile,
  zip([
    [
      "Tacos.paprikarecipe",
      paprika({
        name: "Tacos",
        ingredients: "1 lb ground beef\n8 tortillas\n1 onion, diced",
        directions: "Brown the beef.\nFill the tortillas.",
        servings: "4",
        categories: ["Dinner"],
      }),
    ],
    [
      "Flapjacks.paprikarecipe",
      paprika({
        name: "Fluffy Pancakes",
        ingredients: "2 cups flour\n3 large eggs\n1 ½ cups milk\n1 tsp vanilla",
        directions: "Mix.\nCook.",
        servings: "12",
        notes: "Rest the batter.",
      }),
    ],
    [
      "Chili Tacos.paprikarecipe",
      paprika({
        name: "Chili Tacos",
        ingredients: "1 lb ground beef\n8 tortillas\n2 chilies",
        directions: "Fry the beef.\nFill the tortillas.",
      }),
    ],
    [
      "Soup.paprikarecipe",
      paprika({ name: "Barley Soup", ingredients: "1 cup barley\n2 carrots\n1 leek", directions: "Simmer." }),
    ],
  ]),
);
// A recipe an earlier import cut at 400 characters, and the same one whole
const slow = `Stir the beans. ${"Wait, then stir them again. ".repeat(30)}Serve.`,
  cutFile = path.join(dir, "Cut.paprikarecipes"),
  wholeFile = path.join(dir, "Whole.paprikarecipes");
for (const [f, step] of [
  [cutFile, slow.slice(0, 400).trim()],
  [wholeFile, slow],
] as const)
  fs.writeFileSync(
    f,
    zip([
      [
        "Beans.paprikarecipe",
        paprika({
          name: "Slow Beans",
          ingredients: "1 lb beans\n1 onion\n2 carrots\n1 bay leaf",
          directions: `Soak.\n${step}`,
        }),
      ],
    ]),
  );
const catFile = path.join(dir, "categories.paprikarecipes");
fs.writeFileSync(
  catFile,
  zip([
    [
      "Tacos.paprikarecipe",
      paprika({
        name: "Tacos",
        ingredients: "1 lb ground beef\n8 tortillas\n1 onion, diced",
        directions: "Brown the beef.\nFill the tortillas.",
        servings: "4",
        categories: ["Dinner", "Mexican"],
      }),
    ],
    [
      "Beans.paprikarecipe",
      paprika({
        name: "Slow Beans",
        ingredients: "1 lb beans\n1 onion\n2 carrots\n1 bay leaf",
        directions: `Soak.\n${slow}`,
        categories: ["Dinner", "Slow, easy"],
      }),
    ],
  ]),
);
const shotFile = path.join(dir, "screenshot.jpg");
fs.copyFileSync(fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)), shotFile);

const cspErrors: string[] = [];
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const phone = async () => {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
  p.on("console", m => {
    if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text().slice(0, 200));
  });
  return p;
};
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const waitFor = async (is: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await is().catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const until = async (p: Page, f: (s: string) => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p))) return true;
    await sleep(100);
  }
  return false;
};
const tab = (p: Page, label: string) =>
  p.evaluate(
    l =>
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLButtonElement).click(),
    label,
  );
const click = (p: Page, label: string) =>
  p.evaluate(l => {
    const b = [...document.querySelectorAll("button")].find(
      x => x.getAttribute("aria-label") === l || x.textContent?.trim() === l,
    ) as HTMLElement | undefined;
    b?.click();
    return !!b;
  }, label);
const clickStart = (p: Page, start: string) =>
  p.evaluate(l => {
    const b = [...document.querySelectorAll("button")].find(
      x => x.getAttribute("aria-label")?.startsWith(l) || x.textContent?.trim().startsWith(l),
    ) as HTMLElement | undefined;
    b?.click();
    return !!b;
  }, start);
const menu = async (p: Page, label: string) => {
  await p.evaluate(() =>
    (
      [...document.querySelectorAll(".bottombar button")].find(b => b.textContent === "More") as HTMLButtonElement
    ).click(),
  );
  await p.waitForSelector(".menu-item");
  await p.evaluate(
    l =>
      (
        [...document.querySelectorAll(".menu-item")].find(b => b.querySelector("b")?.textContent === l) as HTMLElement
      ).click(),
    label,
  );
};
const codeOf = (s: string) => (s.match(/Code\s*([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/)?.[1] ?? "").replace(/-/g, "");
const names = (p: Page) =>
  p.$$eval("section.group .name", els => els.map(e => (e.childNodes[0]?.textContent ?? "").trim()));
const ticked = (p: Page) =>
  p.$$eval(".tick input", els =>
    els.map(e => [(e as HTMLInputElement).getAttribute("aria-label"), (e as HTMLInputElement).checked]),
  );

try {
  const ann = await phone(),
    bob = await phone();
  await ann.goto(APP);
  await until(ann, s => s.includes("New household"));
  await ann.type("input[autocomplete=given-name]", "Ann");
  await canStart(ann);
  await click(ann, "Start a new household");
  await past(ann);
  await until(ann, s => s.includes("Groceries"));
  await addFiveFor(ann);
  await ann.waitForSelector("[aria-label='All stores']");
  await menu(ann, "Household");
  await until(ann, s => s.includes("Recovery code"));
  const code = await inviteOn(ann);
  await click(ann, "Done");
  await bob.goto(`${APP}/join#${code}`);
  await until(bob, s => s.includes("Join"));
  await bob.type("input[autocomplete=given-name]", "Bob");
  await sleep(200);
  await click(bob, "Join");
  await past(bob);
  await bob.waitForSelector("[aria-label='All stores']");
  await ann.type("input[aria-label='Add an item']", "milk");
  await ann.keyboard.press("Enter");
  await until(ann, s => /\bMilk\b/.test(s));

  // A list pasted from another app
  await menu(ann, "Import and Sort");
  const rows = () => ann.$$eval(".sheet .menu-item b", els => els.map(e => e.textContent).join()),
    into = async (l: string) => {
      await ann.evaluate(
        l =>
          (
            [...document.querySelectorAll(".sheet .menu-item")].find(
              b => b.querySelector("b")?.textContent === l,
            ) as HTMLElement
          ).click(),
        l,
      );
      await sleep(250);
    };
  await until(ann, s => s.includes("Import recipes"));
  check(
    "Import and Sort has a button for recipes, one for shopping lists, and Find duplicates",
    (await rows()) === "Import recipes,Import shopping lists,Find duplicates",
    await rows(),
  );
  await ann.screenshot({ path: SHOTS + "r0-import-and-sort.png" });
  await into("Find duplicates");
  check("…which opens", await until(ann, s => s.includes("No duplicates found") || s.includes("Items (")));
  await ann.goBack();
  await sleep(300);
  check(
    "…and the device's Back leads out of it one step",
    (await rows()) === "Import recipes,Import shopping lists,Find duplicates",
    await rows(),
  );
  await into("Import shopping lists");
  await until(ann, s => s.includes("Paste text"));
  check("a shopping list isn't asked for a recipe link", !(await ann.$("input[aria-label='Recipe link']")));
  await ann.screenshot({ path: SHOTS + "r0b-import-a-list.png" });
  await ann.type(
    "textarea[aria-label='Text to import']",
    "Groceries\n• Milk\n• 2 lb chicken thighs\n• Eggs (large)\n☑ Bread",
  );
  await click(ann, "Read the text");
  check("a pasted list shows its items to choose", await until(ann, s => s.includes("Items (4)")));
  const t = Object.fromEntries((await ticked(ann)) as [string, boolean][]);
  check(
    "…ticked, except what's already on the list and what was crossed off",
    t["2 lb chicken thighs"] === true && t["Eggs (large)"] === true && t["Milk"] === false && t["Bread"] === false,
    JSON.stringify(t),
  );
  await ann.screenshot({ path: SHOTS + "r1-import-list.png" });
  await clickStart(ann, "Add 2 to");
  check(
    "adding puts them on the list, with amounts and notes, on the other phone too",
    await until(bob, s => /Chicken thighs/.test(s) && /Eggs/.test(s) && /large/.test(s)),
  );
  check("…and says so", await until(ann, s => s.includes("Added 2 items to Groceries")));
  await clickStart(ann, "Back");
  await sleep(250);
  await clickStart(ann, "Back");
  await sleep(250);
  await into("Import recipes");
  await ann.screenshot({ path: SHOTS + "r0c-import-a-recipe.png" });

  // Lines that don't look like a recipe, from someone who came with one
  await ann.type("textarea[aria-label='Text to import']", "1 cup rice\n2 cups water");
  await click(ann, "Read the text");
  check(
    "a recipe read as a list asks for its name at once",
    (await until(ann, s => s.includes("This looks like a list. To save it as a recipe, name it."))) &&
      (await ann.$$("input[aria-label='Recipe name']")).length === 1,
  );
  await ann.screenshot({ path: SHOTS + "r0d-name-it.png" });
  await clickStart(ann, "Back");
  await sleep(250);
  await ann.waitForSelector("textarea[aria-label='Text to import']");

  // A recipe link
  await ann.type("input[aria-label='Recipe link']", "https://recipes.example.com/lemon-pasta");
  await click(ann, "Read the link");
  check(
    "a recipe link is read from the page's recipe data",
    (await until(ann, s => s.includes("Recipes (1)") && s.includes("Lemon Pasta"))) &&
      pageAsked === "https://recipes.example.com/lemon-pasta",
    pageAsked,
  );
  await clickStart(ann, "Save 1 to the recipe box");
  check("…and saved to the recipe box", await until(ann, s => s.includes("Saved 1 recipe to the recipe box")));
  await clickStart(ann, "Back");

  // Paprika's export
  const [file] = await Promise.all([
    ann.waitForFileChooser(),
    ann.click("input[aria-label='Choose a file to import']"),
  ]);
  await file.accept([paprikaFile]);
  check(
    "a Paprika export shows its recipes",
    await until(ann, s => s.includes("Recipes (2)") && s.includes("Tacos") && s.includes("Pancakes")),
  );
  await ann.screenshot({ path: SHOTS + "r2-import-paprika.png" });
  await clickStart(ann, "Save 2 to the recipe box");
  check("…and saves them all", await until(ann, s => s.includes("Saved 2 recipes")));
  await clickStart(ann, "Back");

  // Another export later: what may be in the recipe box already is shown, to skip, merge, rename or add
  const [later] = await Promise.all([
    ann.waitForFileChooser(),
    ann.click("input[aria-label='Choose a file to import']"),
  ]);
  await later.accept([laterFile]);
  check(
    "recipes like ones in the recipe box are shown apart from the new ones",
    await until(ann, s => /Possible duplicates \(2\)/.test(s) && /New \(1\)/.test(s) && /Already have \(1\)/.test(s)),
    (await ann.evaluate(() => (document.querySelector(".sheet") as HTMLElement).innerText)).slice(0, 600),
  );
  const dupes = () =>
    ann.$$eval(".dupe", els =>
      els
        .map(
          e =>
            `${e.getAttribute("aria-label")}: ${e.querySelector(".receipt-pick span")?.childNodes[1]?.textContent}: ${e.querySelector(".dupe-do .on")?.textContent}`,
        )
        .join(" | "),
    );
  check(
    "…each with what it is like: the same one skipped, the others added unless told",
    (await dupes()) === "Fluffy Pancakes: Pancakes: Add | Chili Tacos: Tacos: Add | Tacos: Tacos: Skip",
    await dupes(),
  );
  await ann.screenshot({ path: SHOTS + "r2b-duplicates.png" });
  const choose = (recipe: string, what: string) =>
    ann.evaluate(
      (r, w) =>
        (
          [...document.querySelectorAll(`.dupe[aria-label='${r}'] .dupe-do button`)].find(
            b => b.textContent === w,
          ) as HTMLElement
        ).click(),
      recipe,
      what,
    );
  await choose("Fluffy Pancakes", "Merge");
  check(
    "Merge shows where the two differ",
    await until(ann, s => s.includes("2 large eggs") && s.includes("3 large eggs") && s.includes("2 lines the same")),
  );
  await ann.screenshot({ path: SHOTS + "r2c-merge.png" });
  await ann.evaluate(() =>
    ([...document.querySelectorAll("[aria-label='Ingredients to keep'] .merge-side")][1] as HTMLElement).click(),
  );
  check(
    "…and the side that is kept has a check mark",
    await ann
      .waitForFunction(
        () =>
          [...document.querySelectorAll("[aria-label='Ingredients to keep'] .merge-side")]
            .map(e => `${e.ariaPressed} ${!!e.querySelector("small .ico")}`)
            .join() === "false false,true true",
        { timeout: 3000 },
      )
      .then(
        () => true,
        () => false,
      ),
  );
  await choose("Chili Tacos", "Rename");
  await ann.waitForSelector("input[aria-label='New name for Chili Tacos']");
  await ann.evaluate(() =>
    (document.querySelector("input[aria-label='New name for Chili Tacos']") as HTMLInputElement).select(),
  );
  await ann.type("input[aria-label='New name for Chili Tacos']", "Hot Tacos");
  await click(ann, "Match Barley Soup to a recipe");
  check(
    "a recipe can be matched by hand",
    await until(ann, s => s.includes("Pick a recipe") && s.includes("Lemon Pasta")),
  );
  await ann.screenshot({ path: SHOTS + "r2d-pick.png" });
  await click(ann, "New recipe");
  check(
    "…or left new",
    await until(ann, s => !s.includes("Pick a recipe") && /2 to add · 1 to merge · 1 skipped/.test(s)),
    (await ann.evaluate(() => (document.querySelector(".sheet") as HTMLElement).innerText)).slice(-300),
  );
  await clickStart(ann, "Save 3 to the recipe box");
  check("…and all of it is saved", await until(ann, s => s.includes("Saved 3 recipes to the recipe box. 1 merged.")));
  const boxNow = async () => {
    await tab(bob, "Recipes");
    await sleep(600);
    return bob.$$eval(".recipe-row", els => els.map(e => e.textContent!));
  };
  const after = await boxNow();
  check(
    "a merge changes the one in the box and adds no second, a rename takes the new name",
    after.filter(x => /Pancakes/.test(x)).length === 1 &&
      after.some(x => /^Pancakes/.test(x) && x.includes("4 ingredients")) &&
      after.some(x => x.startsWith("Hot Tacos")) &&
      !after.some(x => x.startsWith("Chili Tacos")) &&
      after.filter(x => /^Tacos/.test(x)).length === 1,
    after.join(" | "),
  );
  await clickStart(ann, "Undo");
  check(
    "a merge can be undone",
    (await until(ann, s => s.includes("1 recipe put back as before."))) &&
      (await boxNow()).some(x => /^Pancakes/.test(x) && x.includes("3 ingredients")),
    (await boxNow()).join(" | "),
  );
  await tab(bob, "Plan");
  await clickStart(ann, "Back");
  const bring = async (f: string) => {
    const [c] = await Promise.all([ann.waitForFileChooser(), ann.click("input[aria-label='Choose a file to import']")]);
    await c.accept([f]);
  };
  await bring(cutFile);
  await until(ann, s => s.includes("Slow Beans"));
  await clickStart(ann, "Save 1 to the recipe box");
  await until(ann, s => s.includes("Saved 1 recipe"));
  await clickStart(ann, "Back");
  await bring(wholeFile);
  check(
    "a recipe cut short is found, and mending it is the pick at first",
    await until(ann, s => /Cut short, will be repaired \(1\)/.test(s) && /1 to merge/.test(s)),
    (await ann.evaluate(() => (document.querySelector(".sheet") as HTMLElement).innerText)).slice(0, 400),
  );
  await clickStart(ann, "Save 1 to the recipe box");
  await until(ann, s => s.includes("1 merged."));
  await clickStart(ann, "Back");
  await bring(wholeFile);
  check(
    "…and is whole after",
    (await until(ann, s => /Already have \(1\)/.test(s) && /1 skipped/.test(s))) &&
      (await ann.$$eval(".dupe .receipt-pick small", els => els.map(e => e.textContent).join())) === "The same",
    (await ann.evaluate(() => (document.querySelector(".sheet") as HTMLElement).innerText)).slice(0, 400),
  );
  await clickStart(ann, "Back");

  // Categories: Paprika's come to the recipes that are here already, without a tap for each
  await bring(catFile);
  const sheet = () => ann.evaluate(() => (document.querySelector(".sheet") as HTMLElement).innerText);
  check(
    "another export's categories are offered for the recipes that are here",
    await until(ann, s => s.includes("Add categories to 2 recipes you already have") && /2 to categorize/.test(s)),
    (await sheet()).slice(0, 500),
  );
  await ann.click(".file-cats input");
  check("…or not", (await until(ann, s => /2 skipped/.test(s))) && (await sheet()).includes("Save 0"));
  await ann.click(".file-cats input");
  await ann.screenshot({ path: SHOTS + "r2e-categories.png" });
  await clickStart(ann, "Save 2 to the recipe box");
  check("…and saved", await until(ann, s => s.includes("2 recipes got categories.")), await sheet());
  await clickStart(ann, "Back");
  await bring(catFile);
  check(
    "once they have them, nothing is offered",
    (await until(ann, s => /Already have \(2\)/.test(s))) && !(await sheet()).includes("Add categories"),
  );
  await clickStart(ann, "Back");
  {
    {
      await bob.waitForSelector(".tabs");
      const free = await bob.$$eval("body *", els =>
        els
          .filter(e => {
            const c = getComputedStyle(e);
            return (
              /auto|scroll/.test(c.overflowX) &&
              /auto|scroll/.test(c.overflowY) &&
              e.scrollWidth > e.clientWidth &&
              !e.matches(".sheet, html, body")
            );
          })
          .map(e => e.className),
      );
      check(
        "a row that scrolls sideways does not scroll up and down",
        free.length === 0 && (await bob.$eval(".tabs", e => getComputedStyle(e).overflowY)) === "hidden",
        free.join(),
      );
    }
    const rows = () => bob.$$eval(".recipe-row b", els => els.map(e => e.textContent!).join(", ")),
      chips = () => bob.$$eval(".recipe-cats .tab", els => els.map(e => e.textContent!).join(", "));
    const sees = async (f: () => Promise<string>, want: string) => {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        if ((await f()) === want) return true;
        await sleep(100);
      }
      return false;
    };
    await tab(bob, "Recipes");
    check(
      "the recipe box has them in a row, from A",
      await sees(chips, "All, Dinner, Mexican, Slow & easy, Uncategorized"),
      await chips(),
    );
    await click(bob, "Dinner");
    check("one of them shows its recipes", await sees(rows, "Slow Beans, Tacos"), await rows());
    check("…and is what Export takes", (await text(bob)).includes("Export 2"));
    await bob.screenshot({ path: SHOTS + "r2f-category.png" });
    if (await bob.$("input[aria-label='Search recipes']")) {
      await bob.type("input[aria-label='Search recipes']", "beans");
      check("…searched within", await sees(rows, "Slow Beans"), await rows());
      await bob.click("input[aria-label='Search recipes']", { count: 3 });
      await bob.keyboard.press("Backspace");
    }
    await tab(bob, "Plan");
    await tab(bob, "Recipes");
    check("…and is still picked after another tab", await sees(rows, "Slow Beans, Tacos"), await rows());
    await click(bob, "Uncategorized");
    await sleep(300);
    check(
      "those with none have a place of their own",
      !/Tacos$|Beans/.test(await rows()) && (await rows()).length > 0,
      await rows(),
    );
    // In a recipe's form: tick one, and type a new one without adding it
    await click(bob, "Dinner");
    await sees(rows, "Slow Beans, Tacos");
    await bob.evaluate(() =>
      (
        [...document.querySelectorAll(".recipe-row")].find(b => b.textContent!.startsWith("Tacos")) as HTMLElement
      ).click(),
    );
    await until(bob, s => s.includes("Brown the beef"));
    await click(bob, "Edit recipe");
    await bob.waitForSelector(".cat-pick");
    const ticked = () => bob.$$eval(".cat-pick .chip.on", els => els.map(e => e.textContent!).join(", "));
    check("a recipe's form ticks the ones it has", (await ticked()) === "Dinner, Mexican", await ticked());
    await bob.type("input[aria-label='New category']", "mexican, Party");
    await click(bob, "Slow & easy");
    check(
      "ticking one leaves what is being typed",
      (await bob.$eval("input[aria-label='New category']", e => (e as HTMLInputElement).value)) === "mexican, Party",
    );
    await bob.screenshot({ path: SHOTS + "r2g-category-form.png" });
    await click(bob, "Save recipe");
    check(
      "a new one that was typed is saved too, and one there already is not there twice",
      await until(bob, s => s.includes("Dinner, Mexican, Slow & easy, Party")),
      (await text(bob)).slice(0, 200),
    );
    await click(bob, "All recipes");
    check(
      "…and is in the row",
      await sees(chips, "All, Dinner, Mexican, Party, Slow & easy, Uncategorized"),
      await chips(),
    );
    // The sheet: rename, into one that is there, delete, undo
    await click(bob, "Edit categories");
    await bob.waitForSelector(".cat-list");
    await bob.screenshot({ path: SHOTS + "r2h-category-sheet.png" });
    const rename = async (from: string, to: string) => {
      const f = `input[aria-label='Name of the category ${from}']`;
      await bob.click(f, { count: 3 });
      await bob.type(f, to);
      await bob.evaluate(() => (document.activeElement as HTMLElement).blur());
    };
    await rename("Dinner", "Supper");
    check(
      "renamed for all its recipes",
      await sees(chips, "All, Mexican, Party, Slow & easy, Supper, Uncategorized"),
      await chips(),
    );
    await rename("Party", "Supper");
    check(
      "into one that is there: it asks",
      await until(bob, s => s.includes("Supper already exists. Move the 1 recipe in Party there?")),
    );
    await click(bob, "Move");
    check("…and they are one", await sees(chips, "All, Mexican, Slow & easy, Supper, Uncategorized"), await chips());
    await click(bob, "Delete Supper");
    check(
      "deleting says how many recipes have it",
      await until(bob, s =>
        s.includes("Delete Supper? It will be removed from 2 recipes. The recipes themselves stay."),
      ),
    );
    await click(bob, "Delete");
    check("…and takes it off them", await sees(chips, "All, Mexican, Slow & easy, Uncategorized"), await chips());
    await click(bob, "Undo");
    check("…which can be undone", await sees(chips, "All, Mexican, Slow & easy, Supper, Uncategorized"), await chips());
    await click(bob, "Done");
    await sleep(300);
    await click(bob, "All");
    await tab(bob, "Plan");
    await tab(ann, "Recipes");
    check("the other device has it all", await until(ann, s => s.includes("Supper, Mexican, Slow & easy")));
    await click(ann, "Import");
    await ann.waitForSelector("input[aria-label='Choose a file to import']");
  }

  // A screenshot, read by the model
  const [shot] = await Promise.all([
    ann.waitForFileChooser(),
    ann.click("input[aria-label='Choose a screenshot or photo to import']"),
  ]);
  await shot.accept([shotFile]);
  check(
    "a picture is only sent after a yes",
    await until(ann, s => s.includes("This device can't read pictures."), 3000),
  );
  await click(ann, "Send");
  check(
    "a screenshot is read by the model, with progress",
    await until(ann, s => s.includes("Reading the picture"), 3000),
  );
  check("…into a recipe", await until(ann, s => s.includes("Grandma's Bread"), 15000));
  await clickStart(ann, "Save 1 to the recipe box");
  await until(ann, s => s.includes("Saved 1 recipe"));
  await click(ann, "Open recipes");

  // The recipe box, shared
  check(
    "the recipe box lists them by name",
    await until(ann, s => ["Grandma's Bread", "Lemon Pasta", "Pancakes", "Tacos"].every(n => s.includes(n))),
  );
  await tab(bob, "Recipes");
  check(
    "…on the other phone too, in the Recipes tab",
    await until(bob, s => s.includes("Lemon Pasta") && s.includes("Tacos")),
  );
  await tab(bob, "Plan");
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes("Lemon Pasta")) as HTMLElement
    ).click(),
  );
  check(
    "a recipe shows its ingredients and directions",
    await until(ann, s => s.includes("1 lb spaghetti") && s.includes("Boil the pasta.")),
  );
  check(
    "a recipe reads as a plain list first, no checkboxes",
    (await ticked(ann)).length === 0 && !!(await ann.$(".ingredients.reading")),
  );
  check(
    "…its ingredients lined up on the left",
    await ann.$eval(".ingredients.reading li", e => ["left", "start"].includes(getComputedStyle(e).textAlign)),
  );
  await ann.evaluate(() => ([...document.querySelectorAll(".steps-list .step-done")][0] as HTMLElement).click());
  check("tapping a step crosses it off while cooking", !!(await ann.$(".steps-list .step.done")));
  // Back: Back from a recipe returns to the recipe box, and Forward is not needed to reopen it
  await ann.evaluate(() => history.back());
  await sleep(400);
  check(
    "Back from a recipe returns to the recipe box",
    await until(ann, s => s.includes("Tacos") && !s.includes("Boil the pasta.")),
  );
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes("Lemon Pasta")) as HTMLElement
    ).click(),
  );
  await until(ann, s => s.includes("Boil the pasta."));
  await click(ann, "Add to list");
  const lt = Object.fromEntries((await ticked(ann)) as [string, boolean][]);
  const boxes = async (p: Page) => ((await ticked(p)) as [string, boolean][]).filter(([l]) => l !== "Check all");
  const some = (all: [string, boolean][]) => all.filter(([, on]) => on).length;
  const allBox = (p: Page) =>
    p.$eval("input[aria-label='Check all']", e => {
      const i = e as HTMLInputElement;
      return i.indeterminate ? "some" : i.checked ? "all" : "none";
    });
  const tick = (p: Page, label: string) =>
    p.evaluate(l => (document.querySelector(`input[aria-label="${l}"]`) as HTMLInputElement).click(), label);
  check(
    "…with nothing ticked, and nothing to add yet",
    Object.keys(lt).length === 5 &&
      some(await boxes(ann)) === 0 &&
      (await ann.$eval(".add-ingredients .foot .primary", e => (e as HTMLButtonElement).disabled)),
    JSON.stringify(lt),
  );
  await tick(ann, "Check all");
  check("…one box ticks them all", some(await boxes(ann)) === 4 && (await allBox(ann)) === "all");
  await tick(ann, "Check all");
  check("…and takes them all off again", some(await boxes(ann)) === 0 && (await allBox(ann)) === "none");
  await tick(ann, "1 lb spaghetti");
  await tick(ann, "2 lemons, zested");
  check("…and has a dash when some are ticked", (await allBox(ann)) === "some");
  await ann.click(".stepper.scale button[aria-label=More]");
  check("…other servings leave the ticks as they are", some(await boxes(ann)) === 2);
  await ann.click(".stepper.scale button[aria-label=Less]");
  await ann.screenshot({ path: SHOTS + "r3-recipe.png" });
  await clickStart(ann, "Add 2 to");
  check(
    "adding the ingredients puts the items on the list",
    await until(bob, s => /Spaghetti/.test(s) && /Lemons/.test(s)),
  );
  check(
    "…each for the recipe, which no note says",
    (await bob.waitForSelector("section.group .for[aria-label='For Lemon Pasta']").then(
      () => true,
      () => false,
    )) && !(await text(bob)).includes("Lemon Pasta"),
  );
  await click(ann, "Edit recipe");
  await ann.waitForSelector("textarea");
  await ann.evaluate(() => {
    const i = document.querySelector("input[required]") as HTMLInputElement;
    i.select();
  });
  await ann.type("input[required]", "Lemon Spaghetti");
  await click(ann, "Save recipe");
  check("a recipe can be changed", await until(ann, s => s.includes("Lemon Spaghetti")));
  await click(ann, "Delete recipe");
  check("deleting a recipe offers Undo", await until(ann, s => s.includes("Deleted Lemon Spaghetti")));
  await tab(bob, "Recipes");
  check("…and it goes for everyone", await until(bob, s => !s.includes("Lemon Spaghetti")));
  await click(ann, "Undo");
  check("…and Undo brings it back for everyone", await until(bob, s => s.includes("Lemon Spaghetti")));

  // Export: the file saves, and Import reads it back
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), "export-"));
  const cdp = await bob.createCDPSession();
  await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
  await bob.waitForFunction(() => {
    const b = [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes("Lemon Spaghetti")) as
      HTMLElement | undefined;
    b?.click();
    return !!b;
  }); // found and clicked in one step: the list may redraw between two
  await until(bob, s => s.includes("Added by "));
  // Locked for the moment until the other phone's edit has arrived whole
  await bob.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      b => b.textContent === "Export" && !(b as HTMLButtonElement).disabled,
    ),
  );
  await click(bob, "Export");
  check(
    "a recipe offers three export formats",
    await until(bob, s => s.includes("Paprika file") && s.includes("Recipe JSON") && s.includes("Text")),
  );
  await bob.screenshot({ path: SHOTS + "r5-export.png" });
  await click(bob, "Save file");
  const got = async (ext: string) => {
    for (let i = 0; i < 50; i++) {
      const f = fs.readdirSync(dl).find(n => n.endsWith(ext));
      if (f) return path.join(dl, f);
      await sleep(100);
    }
    return "";
  };
  const pap = await got(".paprikarecipes");
  const { readFile: readImport } = await import("../gateway/imports.ts");
  const back = pap ? readImport(fs.readFileSync(pap), path.basename(pap)) : { recipes: [] };
  check(
    "…the Paprika file saves, named for the recipe, and reads back in",
    path.basename(pap) === "Lemon Spaghetti.paprikarecipes" &&
      back.recipes[0]?.name === "Lemon Spaghetti" &&
      /spaghetti/.test(back.recipes[0]?.ingredients),
    pap,
  );
  await bob.evaluate(() =>
    ([...document.querySelectorAll("label.kind")].find(b => b.textContent?.startsWith("Text")) as HTMLElement).click(),
  );
  await click(bob, "Save file");
  const txt = await got(".txt");
  check("…and as text", !!txt && fs.readFileSync(txt, "utf8").startsWith("Lemon Spaghetti\n"));
  fs.rmSync(dl, { recursive: true, force: true });

  // Meal planning
  await tab(bob, "Plan");
  await tab(bob, "Recipes");
  await bob.waitForFunction(() => {
    const b = [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes("Lemon Spaghetti")) as
      HTMLElement | undefined;
    b?.click();
    return !!b;
  }); // found and clicked in one step: the list may redraw between two
  await until(bob, s => s.includes("Boil the pasta."));
  await bob.screenshot({ path: SHOTS + "r7-recipe-page.png", fullPage: true });
  check(
    "a recipe reads in full on its own page: directions and all",
    (await bob.evaluate(() => document.querySelector("h1.page-title")?.textContent)) === "Lemon Spaghetti",
  );
  check(
    "servings start at the recipe's own",
    (await bob.evaluate(() => document.querySelector(".stepper.scale b")?.textContent)) === "4",
  );
  await bob.click(".stepper.scale button[aria-label=More]");
  await bob.click(".stepper.scale button[aria-label=More]");
  check(
    "…and scale the amounts: 6 servings of 4 is 1½ lb and 3 lemons",
    await until(bob, s => s.includes("1½ lb spaghetti") && s.includes("3 lemons, zested")),
  );
  await bob.screenshot({ path: SHOTS + "r9-scaled.png" });
  await bob.click(".stepper.scale button[aria-label=Less]");
  await bob.click(".stepper.scale button[aria-label=Less]");
  {
    // Its two buttons: large enough for a thumb, and apart
    const at = await bob.$$eval(".recipe-do .chip", els =>
      els.map(e => {
        const r = e.getBoundingClientRect();
        return { l: r.left, r: r.right, a: r.top, b: r.bottom, h: r.height };
      }),
    );
    const [x, y] = at;
    check(
      "the recipe's buttons are large and don't touch",
      at.length === 2 && at.every(b => b.h >= 40) && (x.r + 6 <= y.l || x.b + 6 <= y.a),
      JSON.stringify(at),
    );
  }
  // Add to meal plan has the days in a sheet, and the recipe stays where it is
  const heading = (p: Page) => p.evaluate(() => document.querySelector("h1.page-title")?.textContent ?? "");
  const planned = (p: Page) =>
    p.$$eval(".plan-day", els =>
      els.map(e => (e.querySelector(".plan-has")?.textContent ?? "").includes("Lemon Spaghetti")),
    );
  const toDays = async () => {
    await click(bob, "Add to meal plan");
    return (
      (await until(bob, s => s.includes("This week") && s.includes("Lemon Spaghetti"))) && !!(await bob.$(".plan-day"))
    );
  };
  const still = async () =>
    (await until(bob, s => s.includes("Boil the pasta.") && !s.includes("This week"))) &&
    (await heading(bob)) === "Lemon Spaghetti";
  check("Add to meal plan shows seven days, from today on", (await toDays()) && (await planned(bob)).length === 7);
  check(
    "…and none before today",
    await bob.$eval("button[aria-label='7 days before']", e => (e as HTMLButtonElement).disabled),
  );
  await bob.screenshot({ path: SHOTS + "r9b-choose-a-day.png" });
  await click(bob, "Cancel");
  check("…Cancel leads back to the recipe", await still());
  await toDays();
  check("…with nothing planned", !(await planned(bob)).includes(true));
  await bob.goBack();
  check("…and so does Back", await still());
  await sleep(300);
  for (let i = 0; i < 4; i++) await bob.click(".stepper.scale button[aria-label=More]");
  await toDays();
  await click(bob, "7 days after");
  check("…another week can be looked at first", await until(bob, s => !s.includes("This week")));
  await bob.click(".plan-days li:nth-child(3) button");
  check(
    "a tap on a day asks for the ingredients of as many servings",
    await until(bob, s => s.includes("For Lemon Spaghetti") && s.includes("2 lb spaghetti")),
  );
  await click(bob, "Skip");
  check("…and the recipe is still there after it", await still());
  await toDays();
  await click(bob, "7 days after");
  await sleep(100);
  check("…the day has it", (await planned(bob)).join() === "false,false,true,false,false,false,false");
  await click(bob, "Cancel");
  await tab(bob, "Meals");
  await click(bob, "7 days after");
  await until(bob, s => s.includes("Lemon Spaghetti"));
  await click(bob, "Remove Lemon Spaghetti from the plan");
  await click(bob, "Today");
  await tab(bob, "Recipes");
  await bob.waitForSelector(".recipe-row");
  // The + of a recipe in the box: the same two, and the recipe isn't opened
  const plus = () => click(bob, "Add Lemon Spaghetti");
  await plus();
  check(
    "the + on a recipe has both: the plan and a list",
    await until(bob, s => s.includes("Add to meal plan") && s.includes("Add to shopping list")),
  );
  await click(bob, "Add to shopping list");
  check(
    "…a list, with nothing checked",
    (await until(bob, s => s.includes("1 lb spaghetti"))) &&
      ((await ticked(bob)) as [string, boolean][]).every(([, on]) => !on),
  );
  await click(bob, "Done");
  check(
    "…and one is still among the recipes",
    (await until(bob, s => !s.includes("1 lb spaghetti"))) && (await heading(bob)) === "Recipes",
  );
  await plus();
  await click(bob, "Add to meal plan");
  await until(bob, s => s.includes("This week"));
  await bob.click(".plan-day.today");
  check(
    "…then asks which items to add to the shopping list, and only that",
    (await until(bob, s => s.includes("Add to the shopping list?"))) &&
      !/Goes on|pantry|have everything/i.test(await bob.$eval(".sheet", e => (e as HTMLElement).innerText)),
  );
  const start = Object.fromEntries((await ticked(bob)) as [string, boolean][]);
  check(
    "…nothing starts ticked, and what the list has already says so, with how much",
    Object.values(start).every(on => !on) &&
      /1 lb spaghetti\s*On list: 1 lb/.test(await bob.$eval(".sheet", e => (e as HTMLElement).innerText)) &&
      !/Salt to taste\s*On list/.test(await bob.$eval(".sheet", e => (e as HTMLElement).innerText)),
    `${JSON.stringify(start)} ${await bob.$eval(".sheet", e => (e as HTMLElement).innerText)}`,
  );
  await bob.evaluate(() => (document.querySelector("input[aria-label='1 lb spaghetti']") as HTMLInputElement).click());
  await bob.screenshot({ path: SHOTS + "r10-need-check.png" });
  await bob.click(".sheet .foot button.primary");
  check("…and closes once added", await until(bob, s => !s.includes("Add to the shopping list?")));
  await tab(bob, "Plan");
  check(
    "…with what was ticked added, and the rest left alone",
    await until(bob, s => /Spaghetti\s*2 lb/.test(s) && /Lemons\s*×2\n/.test(s)),
    JSON.stringify(await names(bob)),
  );
  {
    // The item says it is from a recipe by a small book, and its sheet says which
    await tab(ann, "Plan");
    const label = (p: Page, n: string) =>
      p.evaluate(
        n =>
          [...document.querySelectorAll("section.group li.row")]
            .find(e => e.querySelector(".what")?.textContent === n)
            ?.querySelector(".for")
            ?.getAttribute("aria-label") ?? "",
        n,
      );
    check(
      "an item from a recipe has a mark, and none of the recipe's words",
      (await (async () => {
        for (let i = 0; i < 40; i++) {
          if ((await label(ann, "Lemons")) === "For Lemon Spaghetti") return true;
          await sleep(100);
        }
        return false;
      })()) &&
        !(await ann.evaluate(() => (document.querySelector("section.group") as HTMLElement).innerText)).includes(
          "Lemon Spaghetti",
        ),
      await label(ann, "Lemons"),
    );
    await ann.click(":is(button[aria-label='Edit Lemons'], button[title='Edit Lemons'])");
    await ann.waitForSelector(".for-recipes");
    const field = await ann.$eval(".for-recipes", e => (e as HTMLElement).innerText);
    check(
      "…its sheet has the recipe and the ingredient, apart from the note",
      /^Recipe\n\s*Lemon Spaghetti\n+.*lemon/i.test(field) &&
        (await ann.$eval(".sheet input[maxlength='200']", e => (e as HTMLInputElement).value)) === "",
      JSON.stringify(field),
    );
    await ann.screenshot({ path: SHOTS + "r10b-item-for-a-recipe.png" });
    await click(ann, "Lemon Spaghetti");
    check("…and leads to it", await until(ann, s => s.includes("All recipes") && s.includes("Directions")));
  }
  await tab(ann, "Meals");
  check(
    "…and the Meals tab shows it, on the other phone",
    await until(ann, s => s.includes("This week") && s.includes("Lemon Spaghetti")),
  );
  await ann.evaluate(() =>
    (document.querySelector(".day.today button[aria-label^='Add a meal on']") as HTMLButtonElement).click(),
  );
  await ann.type("input[aria-label=Meal]", "Tac");
  await click(ann, "Tacos");
  check(
    "planning a recipe from the Meals tab asks too",
    await until(ann, s => s.includes("For Tacos") && s.includes("Add to the shopping list?")),
  );
  await click(ann, "Skip");
  check(
    "…and Skip adds nothing",
    (await until(ann, s => !s.includes("Add to the shopping list?"))) &&
      !(await names(bob)).some(n => /^Tortillas/.test(n)),
  );
  await ann.evaluate(() =>
    (document.querySelector(".day.today button[aria-label^='Add a meal on']") as HTMLButtonElement).click(),
  );
  await ann.type("input[aria-label=Meal]", "Leftovers");
  await ann.keyboard.press("Enter");
  check(
    "a day takes a recipe found by typing, or words alone",
    await until(ann, s => s.includes("Tacos") && s.includes("Leftovers")),
  );
  await tab(bob, "Meals");
  check("…shared with everyone", await until(bob, s => s.includes("Tacos") && s.includes("Leftovers")));

  // The plan in a calendar app
  const feed = async (address: string, headers: Record<string, string> = {}) => {
    const r = await fetch(address.replace(/^https?:\/\/[^/]+/, APP), { headers });
    return {
      status: r.status,
      type: r.headers.get("content-type") ?? "",
      tag: r.headers.get("etag") ?? "",
      body: await r.text(),
    };
  };
  await click(bob, "Calendar link");
  check(
    "a member is told an admin makes the link",
    await until(bob, s => s.includes("An admin can create a calendar link here.")),
  );
  await click(bob, "Done");
  await click(ann, "Calendar link");
  await until(ann, s => s.includes("7day will generate a calendar link"));
  await click(ann, "Create a link");
  await ann.waitForSelector(".calendar-link");
  const address = await ann.$eval(".calendar-link", e => e.textContent!);
  const sheetText = await ann.$eval(".sheet", e => (e as HTMLElement).innerText);
  check(
    "the calendar sheet says to copy the link, has Proton last, and no Add now",
    sheetText.includes("Copy the link below to add it to your calendar app.") &&
      !/Add now/i.test(sheetText) &&
      (await ann.$$eval(".sheet details p b", b => b.map(x => x.textContent).join(" "))) ===
        "Google Calendar: iPhone: Outlook: Proton Calendar:",
    sheetText,
  );
  await ann.screenshot({ path: SHOTS + "r12-calendar.png" });
  const first = await feed(address);
  check(
    "the link is a calendar with the planned meals",
    /\/calendar\/[\w-]{32}\.ics$/.test(address) &&
      first.status === 200 &&
      first.type.startsWith("text/calendar") &&
      first.body.includes("SUMMARY:Tacos") &&
      first.body.includes("SUMMARY:Leftovers"),
    JSON.stringify(first).slice(0, 400),
  );
  check(
    "…their names and days alone: nothing of ingredients, lists, people or sources",
    !/tortilla|spaghetti,|Ann|Bob|Milk|example\.com/i.test(first.body),
    first.body.slice(0, 600),
  );
  check(
    "asked again with nothing new, the answer is short",
    (await feed(address, { "if-none-match": first.tag })).status === 304,
  );
  await bob.evaluate(() =>
    (document.querySelector(".day.today button[aria-label^='Add a meal on']") as HTMLButtonElement).click(),
  );
  await bob.type("input[aria-label=Meal]", "Pizza night");
  await bob.keyboard.press("Enter");
  await until(bob, s => s.includes("Pizza night"));
  // Bob's device hands the plan in soon after the change, and on a busy computer not within any fixed time.
  const inFeed = async (there: boolean) => {
    for (let i = 0; i < 40; i++) {
      if ((await feed(address)).body.includes("SUMMARY:Pizza night") === there) return true;
      await sleep(100);
    }
    return false;
  };
  check("a meal planned later is in it soon after", await inFeed(true));
  await bob.evaluate(() =>
    (document.querySelector("button[aria-label='Remove Pizza night from the plan']") as HTMLButtonElement).click(),
  );
  check("…and one taken off is gone", await inFeed(false));
  check(
    "a guessed link gets nothing",
    (await feed(address.replace(/[\w-]{32}/, "A".repeat(32)))).status === 404 &&
      (await feed(address.replace(/[\w-]{32}/, "x' OR '1'='1"))).status === 404,
  );
  // The week's meals as a file, for now
  const calDir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-")),
    calCdp = await ann.createCDPSession();
  await calCdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: calDir });
  await click(ann, "Add Tacos to a calendar");
  await until(ann, s => s.includes("Open the file to add Tacos"));
  for (let i = 0; i < 40 && !fs.existsSync(path.join(calDir, "meal.ics")); i++) await sleep(100);
  const one = fs.existsSync(path.join(calDir, "meal.ics"))
    ? fs.readFileSync(path.join(calDir, "meal.ics"), "utf8")
    : "";
  const tacos = (body: string) => body.match(/UID:([^\r]+)\r\n(?:(?!END:VEVENT)[\s\S])*?SUMMARY:Tacos/)?.[1];
  check(
    "a meal can be saved as a file for a calendar, the same event as in the link",
    (one.match(/BEGIN:VEVENT/g) ?? []).length === 1 && !!tacos(one) && tacos(one) === tacos(first.body),
    one.slice(0, 300),
  );
  await click(ann, "Replace the link");
  await until(ann, s => s.includes("The old link stops working"));
  await click(ann, "Yes, replace it");
  await ann.waitForFunction(
    (old: string) => {
      const e = document.querySelector(".calendar-link");
      return !!e && e.textContent !== old;
    },
    {},
    address,
  );
  const newer = await ann.$eval(".calendar-link", e => e.textContent!);
  check(
    "a replaced link stops working, and the new one works",
    (await feed(address)).status === 404 && (await feed(newer)).status === 200,
  );
  await click(ann, "Turn off the link");
  await until(ann, s => s.includes("The plan stops updating"));
  await click(ann, "Yes, turn it off");
  await until(ann, s => s.includes("7day will generate a calendar link"));
  check("turned off, it answers as if it never was", (await feed(newer)).status === 404);
  await click(ann, "Done");
  await ann.screenshot({ path: SHOTS + "r6-meals.png" });
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll("button.meal-name")].find(b => b.textContent === "Tacos") as HTMLButtonElement
    ).click(),
  );
  check("tapping a planned recipe shows it", await until(ann, s => s.includes("Brown the beef.")));
  await click(ann, "Done");
  await clickStart(ann, "Add to shopping list");
  check(
    "Add to shopping list gathers the planned recipes' ingredients",
    await until(
      ann,
      s => s.includes("Add to shopping list") && s.includes("8 tortillas") && s.includes("1 lb spaghetti"),
    ),
  );
  check("…with nothing ticked", some(await boxes(ann)) === 0);
  await tick(ann, "Check all");
  for (const l of ["1 cup water", "Salt to taste"]) await tick(ann, l);
  const goes = await ann.evaluate(() => document.querySelector(".goes-on")?.textContent ?? "");
  check(
    "…showing what goes on the list: the spaghetti already there added to, by the pound",
    /Spaghetti\s*3 lb · now 2 lb/.test(goes) && /Tortillas\s*×8 · new/.test(goes),
    goes,
  );
  await ann.screenshot({ path: SHOTS + "r8-week-shop.png" });
  await ann.click("[aria-label='Times to cook Tacos'] button[aria-label='More times']");
  check(
    "a recipe cooked twice counts twice: 16 tortillas",
    await until(ann, s => /Tortillas\s*×16 · new/.test(s)),
    await ann.evaluate(() => document.querySelector(".goes-on")?.textContent ?? ""),
  );
  await ann.click("[aria-label='Times to cook Tacos'] button[aria-label='Fewer times']");
  await until(ann, s => /Tortillas\s*×8 · new/.test(s));
  await ann.evaluate(() => (document.querySelector(".sheet .add-ingredients .foot .primary") as HTMLElement).click());
  await tab(bob, "Plan");
  check(
    "…and puts them on the list, with one Spaghetti of 3 lb",
    await until(bob, s => s.includes("Tortillas") && /Spaghetti\s*3 lb/.test(s)),
    (await bob.evaluate(() => document.body.innerText)).slice(0, 400),
  );
  await tab(bob, "Meals");
  await click(ann, "Done");
  await ann.evaluate(() =>
    (document.querySelector("button[aria-label='Remove Leftovers from the plan']") as HTMLButtonElement).click(),
  );
  check(
    "a meal comes off the plan, with Undo",
    await until(ann, s => s.includes("Removed Leftovers from the plan") && !s.includes("Leftovers\n")),
  );

  // Plans that change
  {
    await tab(bob, "Meals");
    const at = (p: Page, n: number) =>
      p.$$eval(".days > .day", (days, i) => [...days[i]!.querySelectorAll(".meal-name")].map(e => e.textContent), n);
    const open = (name: string) =>
      ann.evaluate(
        x => ([...document.querySelectorAll("button.meal-name")].find(b => b.textContent === x) as HTMLElement).click(),
        name,
      );
    const day = (n: number) => ann.$$eval(".plan-day", (b, i) => (b[i] as HTMLElement).click(), n);
    const undo = () => ann.evaluate(() => (document.querySelector(".undo button") as HTMLElement).click());
    const were = [await at(ann, 0), await at(ann, 3), await at(ann, 4)];
    const back = async () =>
      JSON.stringify([await at(bob, 0), await at(bob, 3), await at(bob, 4)]) === JSON.stringify(were);
    await open("Tacos");
    await until(ann, s => s.includes("Brown the beef."));
    await ann.screenshot({ path: SHOTS + "r9-meal.png" });
    await click(ann, "Eat out instead");
    check(
      "eating out instead asks where the meal goes",
      await until(ann, s => s.includes("Move Tacos to another day?")),
    );
    check(
      "…and its own day is no choice",
      await ann.$eval(".plan-day.today", e => (e as HTMLButtonElement).disabled).catch(() => false),
    );
    await ann.screenshot({ path: SHOTS + "r9-eat-out.png" });
    await click(ann, "Cancel");
    check("…with nothing changed on Cancel", await back());
    await click(ann, "Eat out instead");
    await ann.waitForSelector(".plan-day");
    await day(3);
    check(
      "a day picked moves the meal there, with eating out in its place, on the other phone too",
      (await waitFor(
        async () =>
          (await at(bob, 0)).includes("Eating out") &&
          !(await at(bob, 0)).includes("Tacos") &&
          (await at(bob, 3)).includes("Tacos"),
      )) && (await until(ann, s => s.includes("Moved Tacos to"))),
    );
    await undo();
    check("…and Undo takes back both", await waitFor(back), JSON.stringify([were, await at(bob, 0), await at(bob, 3)]));
    await open("Tacos");
    await click(ann, "Eat out instead");
    await click(ann, "Remove Tacos");
    check(
      "the meal can come off the plan instead",
      await waitFor(async () => (await at(bob, 0)).includes("Eating out") && !(await at(bob, 0)).includes("Tacos")),
    );
    await undo();
    check("…with Undo", await waitFor(back));
    // Words of one tap, changed and moved
    await ann.$$eval(".days > .day .day-head button", b => (b[4] as HTMLElement).click());
    await ann.waitForSelector(".sheet .meal-do");
    await ann.screenshot({ path: SHOTS + "r9-add-meal.png" });
    await click(ann, "Eating out");
    check("eating out is one tap", await waitFor(async () => (await at(bob, 4)).includes("Eating out")));
    await open("Eating out");
    await ann.waitForSelector(".sheet input[aria-label=Meal]");
    check("…with no eating out instead of it", !(await text(ann)).includes("Eat out instead"));
    await ann.click(".sheet input[aria-label=Meal]", { clickCount: 3 });
    await ann.type(".sheet input[aria-label=Meal]", "Luigi's");
    await click(ann, "Done");
    check("its words can be changed", await waitFor(async () => (await at(bob, 4)).includes("Luigi's")));
    await open("Luigi's");
    await click(ann, "Move to another day");
    await ann.waitForSelector(".plan-day");
    await day(3);
    check(
      "a meal moves to another day",
      await waitFor(async () => (await at(bob, 3)).includes("Luigi's") && !(await at(bob, 4)).includes("Luigi's")),
    );
    await ann.evaluate(() =>
      (document.querySelector('button[aria-label="Remove Luigi\'s from the plan"]') as HTMLButtonElement).click(),
    );
    check("…and the plan is as it was", await waitFor(back));
  }
  await tab(bob, "Plan");
  await tab(ann, "Plan");

  // An item with another name, and the recipe it is for
  {
    const sheet = (p: Page) => p.$eval(".sheet", e => (e as HTMLElement).innerText).catch(() => "");
    const rename = async (from: string, to: string) => {
      await ann.waitForSelector(`:is(button[aria-label='Edit ${from}'], button[title='Edit ${from}'])`);
      await ann.click(`:is(button[aria-label='Edit ${from}'], button[title='Edit ${from}'])`);
      await ann.waitForSelector(".for-recipes");
      await ann.click(".sheet input[maxlength='80']", { clickCount: 3 });
      await ann.type(".sheet input[maxlength='80']", to);
      await click(ann, "Done");
    };
    const says = async (p: Page, line: string) => {
      await tab(p, "Recipes");
      await until(p, s => s.includes("New recipe") || s.includes("All recipes"));
      await p.evaluate(() =>
        (
          [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes("Lemon Spaghetti")) as
            HTMLElement | undefined
        )?.click(),
      );
      const ok = await until(p, s => s.includes(line) && s.includes("Boil the pasta."));
      await tab(p, "Plan");
      return ok;
    };
    await rename("Lemons", "Limes");
    check(
      "an item for a recipe has a new name: it asks whether the recipe says so too",
      (await until(ann, s => s.includes("Update the recipe too?"))) &&
        /Lemon Spaghetti\s+From\s+2 lemons, zested\s+To\s+2 limes, zested/.test(await sheet(ann)),
      await sheet(ann),
    );
    await ann.screenshot({ path: SHOTS + "r13-rename-in-recipe.png" });
    await click(ann, "Skip");
    check(
      "…Skip changes the list alone",
      (await until(bob, s => s.includes("Limes") && !s.includes("Lemons"))) && (await says(bob, "2 lemons, zested")),
    );
    await rename("Limes", "Yuzu lemons");
    await until(ann, s => s.includes("Update the recipe too?"));
    await click(ann, "Update");
    check(
      "…Update says so, with Undo",
      await until(ann, s => s.includes("Updated Lemon Spaghetti") && s.includes("Undo")),
    );
    check(
      "…and the recipe has the new name, its own amount and the rest of the line, on the other phone too",
      await says(bob, "2 Yuzu lemons, zested"),
    );
    await ann.click(":is(button[aria-label='Edit Yuzu lemons'], button[title='Edit Yuzu lemons'])");
    await ann.waitForSelector(".for-recipes");
    check(
      "…as what the item is for says",
      /2 Yuzu lemons, zested$/m.test(await ann.$eval(".for-recipes", e => (e as HTMLElement).innerText)),
      await ann.$eval(".for-recipes", e => (e as HTMLElement).innerText),
    );
    const many = async () => Number(/Yuzu lemons\s*×(\d+)/.exec(await text(ann))?.[1] ?? 1),
      before = await many();
    await ann.click(".sheet > .stepper button[aria-label='More']");
    await click(ann, "Done");
    check(
      "a new quantity alone asks nothing",
      (await until(ann, s => new RegExp(`Yuzu lemons\\s*×${before + 1}\n`).test(s))) &&
        !(await text(ann)).includes("Update the recipe too?"),
    );
    await click(ann, "Undo");
    check("…and Undo gives the recipe its line back", await says(bob, "2 lemons, zested"));
  }

  // Any script and emoji
  for (const n of ["Crème fraîche", "牛奶", "Молоко 🥛", "خبز"]) {
    await ann.type("input[aria-label='Add an item']", n);
    await ann.keyboard.press("Enter");
    await sleep(150);
  }
  check(
    "names in any script, and emoji, save and show on the other phone",
    await until(bob, s => ["Crème fraîche", "牛奶", "Молоко 🥛", "خبز"].every(n => s.includes(n))),
  );
  await bob.screenshot({ path: SHOTS + "r4-scripts.png" });
  check(
    "nothing the app does is blocked by its Content Security Policy",
    cspErrors.length === 0,
    cspErrors.join(" | "),
  );
} finally {
  await browser.close();
  gw.kill();
  stand.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
