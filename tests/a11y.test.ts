// Accessibility (release roadmap 7): axe on every main screen, light and dark; then what a checker can't judge, by
// keyboard.
//   npm run test:a11y      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { later } from "./phones.ts";
import fs from "node:fs";
import { createRequire } from "node:module";
import { addFiveFor } from "./five-stores.ts";
import puppeteer, { type Page } from "puppeteer-core";

const APP = "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n" + extra : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const phone = async () => {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
  return p;
};
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p))) return true;
    await sleep(80);
  }
  return false;
};
const press = (p: Page, l: string, sel = "button") =>
  p.evaluate(
    (l, sel) => {
      const b = [...document.querySelectorAll(sel)].find(
        b => (b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l || b.getAttribute("aria-label") === l,
      ) as HTMLElement | undefined;
      b?.focus();
      b?.click();
      return !!b;
    },
    l,
    sel,
  );
const tab = (p: Page, l: string) =>
  p.evaluate(
    l => ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLElement).click(),
    l,
  );
const active = (p: Page) =>
  p.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    return {
      label: e?.getAttribute("aria-label") ?? e?.textContent?.trim().slice(0, 60) ?? "",
      tag: e?.tagName ?? "",
      inSheet: !!e?.closest("[role=dialog],[role=alertdialog]"),
    };
  });

async function audit(p: Page, where: string) {
  for (const mode of ["light", "dark"]) {
    await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
    await sleep(250);
    await p.evaluate(AXE);
    const found = await p.evaluate(async () =>
      (
        await (window as any).axe.run(document, {
          runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
        })
      ).violations.map(
        (v: any) =>
          `      ${v.impact} ${v.id}: ${v.help}\n${v.nodes
            .slice(0, 4)
            .map(
              (n: any) =>
                `        ${n.target.join(" ")}  ${(n.any[0]?.message ?? n.failureSummary ?? "").slice(0, 170)}`,
            )
            .join("\n")}${v.nodes.length > 4 ? `\n        and ${v.nodes.length - 4} more` : ""}`,
      ),
    );
    check(`${where}, ${mode}`, found.length === 0, found.join("\n"));
  }
}

const p = await phone();
await p.goto(APP);
await until(p, s => s.includes("New household"));
await audit(p, "the first screen");
{
  const q = await phone();
  await q.goto(`${APP}/privacy.html`);
  await until(q, s => s.includes("What the server knows"));
  await audit(q, "the privacy policy");
  await q.close();
}
check(
  "the first screen leads to the privacy policy",
  (await p.$eval(".welcome a[href='/privacy']", e => e.textContent)) === "Privacy policy",
);
await p.type("input[autocomplete=given-name]", "Ann");
await sleep(200);
await press(p, "Start a new household");
await until(p, s => s.includes("last four characters"));
await audit(p, "the recovery code");
await later(p);
await until(p, s => s.includes("Groceries"));
await addFiveFor(p);
await until(p, s => s.includes("Amazon"));
for (const n of ["Milk", "Eggs", "2 lb Chicken", "Bananas"]) {
  await p.type("input[aria-label='Add an item']", n);
  await p.keyboard.press("Enter");
}
await until(p, s => s.includes("Bananas"));
await audit(p, "Plan");
await tab(p, "Shop");
await p.waitForSelector(".tripbar");
await sleep(300);
await audit(p, "Shop before a trip");
await p.evaluate(() => (document.querySelector("li.row button.check") as HTMLElement).click());
await until(p, s => s.includes("In the cart ("));
await sleep(3500);
await audit(p, "Shop");
await tab(p, "Meals");
await until(p, s => s.includes("Next week"));
await audit(p, "Meals");
await press(p, "Next week");
await sleep(300);
await audit(p, "the month");
await press(p, "Done");
await sleep(200);
await press(p, "Calendar link");
await sleep(300);
await press(p, "Create a link");
await p.waitForSelector(".calendar-link");
await audit(p, "the Calendar sheet");
await press(p, "Done");
await sleep(200);
await tab(p, "Recipes");
await until(p, s => s.includes("New recipe"));
await press(p, "New recipe");
await sleep(300);
await audit(p, "the recipe editor");
await tab(p, "Plan");
await sleep(300);
for (const [open, name] of [
  ["Household", "Household"],
  ["Settings", "Settings"],
  ["Stores", "Stores"],
  ["Import and Sort", "Import and Sort"],
  ["Appearance", "Appearance"],
  ["Help", "Help"],
  ["Send feedback", "Send feedback"],
]) {
  await tab(p, "More");
  await p.waitForSelector(".menu-item");
  if (open === "Household") await audit(p, "the More sheet");
  await press(p, open, ".menu-item");
  await sleep(400);
  await audit(p, `the ${name} sheet`);
  await press(p, "Done");
  await sleep(250);
}
await p.evaluate(() =>
  (document.querySelector("button[aria-label^='Edit Eggs'], button[aria-label^='Edit ']") as HTMLElement).click(),
);
await sleep(400);
await audit(p, "an item's sheet");
await press(p, "Done");

await press(p, "Edit Eggs");
await sleep(300);
await press(p, "Delete item");
await sleep(300);
await press(p, "History");
await sleep(300);
await audit(p, "History");
await press(p, "Eggs", ".past-name");
await sleep(500);
await audit(p, "an item in History");
await p.keyboard.press("Escape");
await sleep(300);
check(
  "Escape closes the item and leaves History open",
  (await p.$eval("[role=dialog]", e => e.getAttribute("aria-label"))) === "History" &&
    (await active(p)).label.startsWith("Eggs"),
  JSON.stringify(await active(p)),
);
await press(p, "Add Eggs to Groceries");
await sleep(300);
await press(p, "Done");
await sleep(200);

// By keyboard and to a screen reader
const role = (n: string) =>
  p.evaluate(n => {
    const b = [...document.querySelectorAll("li.row")]
      .find(li => li.querySelector(".name")?.textContent?.startsWith(n))
      ?.querySelector(".check");
    return `${b?.getAttribute("role")} ${b?.getAttribute("aria-checked")}`;
  }, n);
await tab(p, "Shop");
await sleep(300);
check("an item is a checkbox, off", (await role("Eggs")) === "checkbox false", await role("Eggs"));
await p.evaluate(() =>
  (
    [...document.querySelectorAll("li.row")]
      .find(li => li.querySelector(".name")?.textContent?.startsWith("Eggs"))!
      .querySelector(".check") as HTMLElement
  ).focus(),
);
await p.keyboard.press("Space");
await sleep(200);
check("…and Space checks it", (await role("Eggs")) === "checkbox true", await role("Eggs"));
const edit = "Edit Bananas";
await p.focus(`button[aria-label='${edit}']`);
await p.keyboard.press("Enter");
await sleep(300);
check("a sheet takes the focus", (await active(p)).inSheet, JSON.stringify(await active(p)));
let out = 0;
for (let i = 0; i < 40; i++) {
  await p.keyboard.press("Tab");
  if (!(await active(p)).inSheet) out++;
}
for (let i = 0; i < 45; i++) {
  await p.keyboard.down("Shift");
  await p.keyboard.press("Tab");
  await p.keyboard.up("Shift");
  if (!(await active(p)).inSheet) out++;
}
check("…keeps it, Tab after Tab, both ways", out === 0, `${out} times outside`);
await p.keyboard.press("Escape");
await sleep(300);
check(
  "Escape closes it, and the focus is back where it was",
  !(await p.$("[role=dialog]")) && (await active(p)).label === edit,
  JSON.stringify(await active(p)),
);
await p.focus(".fab");
await p.keyboard.press("Enter");
await sleep(300);
check(
  "the + opens its sheet in the field",
  (await active(p)).label === "Add an item" && (await active(p)).inSheet,
  JSON.stringify(await active(p)),
);
await p.keyboard.type("Butter");
await p.keyboard.press("Enter");
await sleep(200);
check(
  "…says what was added",
  await p.evaluate(() => [...document.querySelectorAll("[role=status]")].some(e => e.textContent === "Added Butter")),
);
await p.keyboard.press("Escape");
await sleep(300);
check(
  "…and gives the focus back to the +",
  /^Add an item to/.test((await active(p)).label),
  JSON.stringify(await active(p)),
);
await p.evaluate(() =>
  ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === "More") as HTMLElement).focus(),
);
await p.keyboard.press("Enter");
await sleep(300);
await press(p, "Stores", ".menu-item");
await sleep(400);
const stores = () => p.$$eval("button.handle", els => els.map(e => e.getAttribute("aria-label")!.replace("Move ", "")));
const was = await stores();
await p.tap(`button[aria-label='Move ${was[0]}']`);
await sleep(200);
await press(p, "Move down");
await sleep(600);
check(
  "a store moves without dragging: a tap on the handle, then Move down",
  (await stores())[1] === was[0] && (await stores())[0] === was[1],
  (await stores()).join(),
);
check(
  "…and where it went is said",
  await p.evaluate(
    n => [...document.querySelectorAll("[role=status]")].some(e => e.textContent!.startsWith(`${n}, 2 of`)),
    was[0],
  ),
);
await press(p, `Edit ${was[0]}`);
await sleep(300);
await audit(p, "a store's sheet");
await p.evaluate(() =>
  ([...document.querySelectorAll(".sheet button")].find(b => b.textContent === "Remove") as HTMLElement).focus(),
);
await p.keyboard.press("Enter");
await sleep(300);
check("a question takes the focus, on Cancel", (await active(p)).label === "Cancel", JSON.stringify(await active(p)));
await p.keyboard.press("Escape");
await sleep(300);
check(
  "Escape answers only the question",
  !(await p.$("[role=alertdialog]")) && !!(await p.$("[role=dialog]")) && (await active(p)).label === "Remove",
  JSON.stringify(await active(p)),
);
await p.keyboard.press("Escape");
await sleep(300); // the store's sheet, then Stores
await p.keyboard.press("Escape");
await sleep(300);
check(
  "closing a sheet opened from More goes back to More",
  !(await p.$("[role=dialog]")) && (await active(p)).label === "More",
  JSON.stringify(await active(p)),
);
const token = await p.evaluate(() => localStorage.getItem("list.token:shopping-dev")!);
const homeKeys = await p.evaluate(() => localStorage.getItem("list.home:list:shopping-dev")!);
await browser.close();

// The phone's own text size at twice the usual: nothing runs off the side, and nothing in the bars is cut
const big = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox", "--blink-settings=defaultFontSize=32"],
});
const b = await big.newPage();
await b.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await b.goto(APP);
await until(b, s => s.includes("Your first name"));
const size = () => b.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
check("the app's text follows the phone's text size", Math.round(await size()) === 34, String(await size()));
await b.evaluate(t => localStorage.setItem("list.token:shopping-dev", t), token);
await b.reload();
check(
  "a phone with its sign-in and no keys says what to do",
  await until(
    b,
    s => s.includes("This device doesn't have the household's key") && s.includes("Remove this device"),
    10000,
  ),
);
await audit(b, "no key");
await b.evaluate(h => localStorage.setItem("list.home:list:shopping-dev", h), homeKeys);
await b.reload();
await until(b, s => s.includes("Bananas"), 10000);
const cut = () =>
  b.evaluate(() => {
    const bad: string[] = [],
      w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > w + 1)
      bad.push(`the page is ${document.documentElement.scrollWidth} wide`);
    for (const e of document.querySelectorAll<HTMLElement>(
      "button, input, select, h1, h2, h3, p, .name, .spread, .sheet",
    )) {
      if (!e.offsetParent || e.closest(".chips, .visually-hidden, .swipe-bg")) continue;
      const r = e.getBoundingClientRect();
      if (!r.width) continue;
      if (r.right > w + 1 || r.left < -1)
        bad.push(
          `${e.tagName.toLowerCase()}.${e.className} "${(e.textContent ?? "").slice(0, 30)}" at ${Math.round(r.left)}-${Math.round(r.right)}`,
        );
      else if (e.tagName === "BUTTON") {
        // the text itself, not the button's wider tap area
        const t = document.createRange();
        t.selectNodeContents(e);
        const q = t.getBoundingClientRect();
        if (q.width && (q.right > r.right + 2 || q.left < r.left - 2 || q.bottom > r.bottom + 2 || q.top < r.top - 2))
          bad.push(
            `button "${(e.textContent ?? "").slice(0, 30)}" text ${Math.round(q.width)}x${Math.round(q.height)} in ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
      }
    }
    return bad;
  });
const large = async (where: string) => {
  const c = await cut();
  await b.screenshot({ path: SHOTS + `a11y-large-${where.replace(/\W+/g, "-")}.png` });
  check(
    `twice the text: ${where}`,
    c.length === 0,
    c
      .slice(0, 8)
      .map(x => "      " + x)
      .join("\n"),
  );
};
await sleep(500);
await large("Plan");
await tab(b, "Shop");
await b.waitForSelector(".tripbar");
await sleep(500);
await large("Shop before a trip");
await b.evaluate(() => (document.querySelector("section.group li.row:not(.done) .check") as HTMLElement).click());
await until(b, s => s.includes("Done shopping"));
await sleep(500);
await large("Shop");
const bars = await b.evaluate(() => {
  const sum = document.querySelector<HTMLElement>(".trip-sums span")!,
    bar = document.querySelector(".tripbar")!.getBoundingClientRect();
  const labels = [...document.querySelectorAll(".bottombar button span")].map(e => e.getBoundingClientRect());
  return {
    total: sum.scrollWidth <= sum.clientWidth,
    inside: [...document.querySelectorAll(".trip-sums span")].every(
      e => e.getBoundingClientRect().bottom <= bar.bottom + 1 && e.getBoundingClientRect().top >= bar.top - 1,
    ),
    clear: document.querySelector(".fab")!.getBoundingClientRect().bottom <= bar.top + 1,
    apart: labels.every((r, i) => !i || r.left - labels[i - 1].right >= 4),
  };
});
check(
  "twice the text: the trip's total reads whole, and the tabs' names stay apart",
  bars.total && bars.inside && bars.apart && bars.clear,
  JSON.stringify(bars),
);
await tab(b, "Meals");
await until(b, s => s.includes("Next week"));
await sleep(500);
await large("Meals");
await press(b, "Next week");
await sleep(400);
await large("the month");
await press(b, "Done");
await sleep(200);
await press(b, "Calendar link");
await sleep(400);
await large("Calendar");
await press(b, "Done");
await sleep(200);
await tab(b, "Recipes");
await sleep(400);
await large("Recipes");
await tab(b, "Plan");
await sleep(300);
for (const n of ["Household", "Settings", "Stores", "Import and Sort", "Appearance", "Send feedback"]) {
  await tab(b, "More");
  await b.waitForSelector(".menu-item");
  if (n === "Household") await large("More");
  await press(b, n, ".menu-item");
  await sleep(400);
  await large(n);
  await press(b, "Done");
  await sleep(250);
}
await press(b, "Edit Bananas");
await sleep(400);
await large("an item");
await big.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
