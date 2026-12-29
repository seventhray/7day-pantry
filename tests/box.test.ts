// The recipe box with what an import can bring: what was left out or cut short is said, a link that can't
// be opened doesn't stop the recipe, and Export takes what is on the screen. Needs npm run dev.
//   npm run test:box
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_ITEMS } from "../shared/import-limits.ts";
import { begin, check, done, phone, put, tap, text, until } from "./household.ts";

const p = await phone("Bea");
await begin(p, "Bea");
await tap(p, "Recipes");
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "box-")), "recipes.json"),
  dish = (name: string, more = {}) => ({ name, ingredients: "1 leek\n2 eggs", directions: "Cook it.", ...more });
fs.writeFileSync(
  file,
  JSON.stringify([
    dish("Apple tart", { source: "https://a.example:99999/tart" }),
    dish("Bean stew", { source: "https://good.example/stew" }),
    dish("Corn soup", { notes: "word ".repeat(5000) }),
    dish("Date cake"),
    dish("Egg curry"),
    dish("Fig jam"),
    dish("Garlic bread"),
    dish("Ham pie"),
  ]),
);
await tap(p, "Import");
await (await p.waitForSelector("input[type=file]"))!.uploadFile(file);
check(
  "a recipe cut short in an import is named",
  await until(p, s => s.includes("Too long, cut short: Corn soup.") && /Recipes \(8\)/.test(s)),
  await text(p),
);
check("…and nothing is said to be left out", !/Left out|Skipped/.test(await text(p)));
await p.evaluate(() =>
  ([...document.querySelectorAll("button")].find(b => b.textContent === "All") as HTMLElement | undefined)?.click(),
);
await tap(p, "Save 8 to the recipe box");
check("all are saved", await until(p, s => s.includes("Saved 8 recipes to the recipe box."), 12_000), await text(p));
await tap(p, "Open recipes");
const open = async (n: string) => {
  await p.waitForFunction(
    x => {
      const b = [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.includes(x)) as
        HTMLElement | undefined;
      b?.click();
      return !!b;
    },
    {},
    n,
  );
  await until(p, s => s.includes("Cook it."));
};
await open("Apple tart");
check(
  "a recipe whose link can't be opened shows it as words",
  (await text(p)).includes("From https://a.example:99999/tart") && !(await p.$(".recipe-meta a")),
  await text(p),
);
await tap(p, "All recipes");
await open("Bean stew");
check(
  "…and a good one is a link",
  await p.$eval(
    ".recipe-meta a",
    a => (a as HTMLAnchorElement).href === "https://good.example/stew" && a.textContent!.trim() === "good.example",
  ),
);
await tap(p, "All recipes");
const exp = () =>
  p.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find(b =>
      /^\s*Export/.test(b.textContent ?? ""),
    ) as HTMLButtonElement;
    return `${b.textContent!.trim()} ${b.disabled ? "off" : "on"}`;
  });
const online = () =>
  p.$$eval(".web-search", all => all.map(a => `${a.textContent!.trim()} ${(a as HTMLAnchorElement).href}`).join());
check(
  "recipes can be searched for online",
  (await online()) === "Search for recipes online https://duckduckgo.com/?q=recipes",
  await online(),
);
await put(p, "input[aria-label='Search recipes']", "tart");
await until(p, s => !s.includes("Bean stew"));
check("a search narrows Export", (await exp()) === "Export 1 on", await exp());
await put(p, "input[aria-label='Search recipes']", "zzz");
await until(p, s => s.includes("No recipe matches"));
check("…to nothing, where nothing matches", (await exp()) === "Export off", await exp());
check(
  "…by the words typed, where nothing matches too",
  (await online()) === 'Search for "zzz" online https://duckduckgo.com/?q=zzz%20recipe',
  await online(),
);
await p.screenshot({ path: fileURLToPath(new URL("./screens/box-online.png", import.meta.url)) });
await put(p, "input[aria-label='Search recipes']", "stew & bean recipes ");
await until(p, s => s.includes("stew & bean recipes"));
check(
  "…with every letter as typed, and the word recipe once",
  (await online()).endsWith("?q=stew%20%26%20bean%20recipes"),
  await online(),
);
await p.click("input[aria-label='Search recipes']", { count: 3 });
await p.keyboard.press("Backspace");
await until(p, s => s.includes("Bean stew"));
await tap(p, "Export");
await until(p, s => s.includes("8 recipes") && s.includes("Paprika file"));
const picked = () => p.$eval("label.kind.on", e => e.querySelector("b")!.textContent);
await p.focus("label.kind input:checked");
await p.keyboard.press("ArrowDown");
check("the arrow keys choose the format", (await picked()) === "Recipe JSON", await picked());
await p.screenshot({ path: fileURLToPath(new URL("./screens/box-export.png", import.meta.url)) });
await p.evaluate(() => (document.querySelectorAll("label.kind")[2] as HTMLElement).click());
check("…and so does a tap", (await picked()) === "Text");
// A list longer than an import holds
await tap(p, "Plan");
await tap(p, "More");
await p.waitForSelector(".menu-item");
const at = await p.evaluate(() => {
  const b = [...document.querySelectorAll(".menu-item")].find(b =>
    /import/i.test(b.querySelector("b")?.textContent ?? ""),
  ) as HTMLElement;
  b?.click();
  return b?.textContent;
});
await until(p, s => /Import a list|Import list|Paste/.test(s));
if (!(await p.$("textarea")))
  await p.evaluate(() =>
    (
      [...document.querySelectorAll("button")].find(b => /Import.*list|^List/i.test(b.textContent ?? "")) as HTMLElement
    )?.click(),
  );
await p.waitForSelector("textarea");
await p.$eval(
  "textarea",
  (e, v) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
  },
  Array.from({ length: MAX_ITEMS + 4 }, (_, i) => `- thing ${i}`).join("\n"),
);
await tap(p, "Read the text");
check(
  "items past the most a list import holds are counted",
  await until(p, s => s.includes("Left out 4 items. The maximum is 300.")),
  `${at} ${(await text(p)).slice(0, 400)}`,
);
// The browser is told of a picked Light or Dark, so its own dark mode leaves the page alone; from the first moment, and
// again by the app
await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
const early = await p.evaluateOnNewDocument(() => {
  document.addEventListener("readystatechange", () => {
    (window as any).__first ??= document.querySelector<HTMLMetaElement>("meta[name=color-scheme]")?.content;
  });
});
const scheme = async (mode: string) => {
  await p.evaluate(
    m =>
      localStorage.setItem(
        "list.theme",
        JSON.stringify({ ...JSON.parse(localStorage.getItem("list.theme") ?? "{}"), mode: m }),
      ),
    mode,
  );
  await p.reload();
  await until(p, s => s.length > 20);
  return p.evaluate(
    () =>
      `${(window as any).__first} / ${document.querySelector<HTMLMetaElement>("meta[name=color-scheme]")!.content} / ${getComputedStyle(document.documentElement).colorScheme}`,
  );
};
for (const [mode, want] of [
  ["light", "only light / only light / only light"],
  ["dark", "dark / dark / dark"],
  ["system", "light dark / light dark / dark"],
] as const) {
  const is = await scheme(mode);
  check(
    `${mode}, on a dark device: the browser is told`,
    is === want || is === want.replace(/only light$/, "light only"),
    is,
  );
}
await p.removeScriptToEvaluateOnNewDocument(early.identifier);
await done();
