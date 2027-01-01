// Text size: every main screen at sizes from 70% to 200%, on a usual phone and a very small one. Nothing may run
// off the side, be cut, or get too small to read or tap; what floats stays clear of the bars. Then the setting itself.
//   npm run test:textsize      (needs npm run dev)
//   npm run test:textsize-usual and test:textsize-small are its two halves, which can run side by side
import { unshared } from "./receipts.ts";
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import fs from "node:fs";
import { addFiveFor } from "./five-stores.ts";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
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
const p = await browser.newPage();
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
const text = (q: Page = p) => q.evaluate(() => document.body.innerText);
const until = async (f: (s: string) => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text())) return true;
    await sleep(80);
  }
  return false;
};
const press = (l: string, sel = "button") =>
  p.evaluate(
    (l, sel) => {
      const all = [...document.querySelectorAll<HTMLElement>(sel)].filter(
        b =>
          (b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l ||
          b.getAttribute("aria-label") === l ||
          (/^Edit ./.test(l) && b.title === l),
      );
      const b = all[all.length - 1];
      b?.click();
      return !!b;
    },
    l,
    sel,
  );
const tab = (l: string) => press(l, ".bottombar button");
const type = async (label: string, s: string) => {
  await p.click(`input[aria-label="${label}"]`, { count: 3 });
  await p.type(`input[aria-label="${label}"]`, s);
};

await p.evaluateOnNewDocument("window.__name = f => f"); // tsx wraps named functions in this, which the page lacks
// The import is read by the gateway, which is not running here: thirty items, as it would answer
await p.evaluateOnNewDocument(
  `(() => { const real = window.fetch; window.fetch = (u, o) => String(u).startsWith("/api/receipt/") ? Promise.resolve(new Response(sessionStorage.receipt)) : String(u).startsWith("/api/receipt") ? Promise.resolve(new Response('{"job":"x"}', { status: 202 })) : String(u).startsWith("/api/import") ? Promise.resolve(new Response(JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => ({ text: "thing number " + (i + 1), done: false })), recipes: [] }), { status: 200 })) : real(u, o); })()`,
);
await p.goto(APP);
await until(s => s.includes("New household"));
await p.type("input[autocomplete=given-name]", "Ann");
await canStart(p);
await press("Start a new household");
await later(p);
await until(s => s.includes("Groceries"));
await addFiveFor(p);
await until(s => s.includes("Amazon"));
for (const n of [
  "Extra virgin olive oil (cold pressed)",
  "2 lb Chicken",
  "Bananas",
  "Whole wheat hamburger buns for the barbecue",
]) {
  await p.type("input[aria-label='Add an item']", n);
  await p.keyboard.press("Enter");
}
await until(s => s.includes("barbecue"));
await press("Edit Bananas");
await until(s => s.includes("Buy at"));
await press("Show Sam's Club");
await sleep(250);
await type("Size at Sam's Club", "3 lb");
await p.keyboard.press("Tab");
await type("Price at Sam's Club", "12.98");
await p.keyboard.press("Tab");
await sleep(300);
await press("Done");
await sleep(300);
await tab("Meals");
await until(s => s.includes("This week"));
await p.evaluate(() =>
  (document.querySelector(".day.today button[aria-label^='Add a meal on']") as HTMLButtonElement).click(),
);
await p.type("input[aria-label=Meal]", "Grandmother's Thanksgiving leftovers");
await p.keyboard.press("Enter");
await until(s => s.includes("leftovers"));
await tab("Recipes");
await sleep(300);
for (const n of [
  "Oat bars",
  "Tomato pasta",
  "Chiffon cake with strawberries and cream",
  "Pancakes",
  "Potatoes",
  "Oatmeal",
  "Lentil soup",
]) {
  await press("New recipe");
  await sleep(120);
  await p.type(".recipe-edit input", n);
  await p.type(".recipe-edit textarea", "2 cups oats");
  await press("Save recipe");
  await sleep(250);
  await press("All recipes");
  await sleep(150);
}
// An item that is on the list for a recipe, to give another name
await p.evaluate(() => (document.querySelector(".recipe-row") as HTMLElement).click());
await sleep(300);
await press("Add to list");
await p.waitForSelector("input[aria-label='2 cups oats']");
await p.click("input[aria-label='2 cups oats']");
await p.click(".add-ingredients .foot .primary");
await sleep(300);
let renamed = 0;
await tab("Plan");
await p.evaluate(() => {
  for (const h of ["swipe", "recovery"]) localStorage.setItem("list.hint." + h, "1");
});

/** What is wrong with the screen as it is. */
const wrong = () =>
  p.evaluate(() => {
    const bad: string[] = [],
      w = document.documentElement.clientWidth,
      name = (e: Element) =>
        `${e.tagName.toLowerCase()}.${e.className} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 30)}"`;
    if (document.documentElement.scrollWidth > w + 1)
      bad.push(`the page is ${document.documentElement.scrollWidth} wide`);
    const top = [...document.querySelectorAll(".sheet")].pop(); // with a sheet open, only the sheet
    for (const e of (top ?? document).querySelectorAll<HTMLElement>(
      "button, input:not([type=file]), select, h1, h2, h3, p, .name, .spread, label",
    )) {
      if (
        (!e.offsetParent && getComputedStyle(e).position !== "fixed") ||
        e.closest(".tabs, .visually-hidden, .swipe-bg, .text-sample") ||
        e.classList.contains("visually-hidden")
      )
        continue;
      const r = e.getBoundingClientRect();
      if (!r.width) continue;
      if (r.right > w + 1 || r.left < -1) bad.push(`${name(e)} at ${Math.round(r.left)} to ${Math.round(r.right)}`);
      if (parseFloat(getComputedStyle(e).fontSize) < 10.9 && e.textContent)
        bad.push(`${name(e)} in ${getComputedStyle(e).fontSize}`);
      if (e.tagName === "BUTTON") {
        const t = document.createRange();
        t.selectNodeContents(e);
        const q = t.getBoundingClientRect();
        // A font's box is taller than its letters: EB Garamond's is 1.55 times its size, its tallest accent to its
        // lowest tail 1.3
        const air = Math.max(2, 0.15 * parseFloat(getComputedStyle(e.querySelector(".name") ?? e).fontSize));
        // A note shortened with … keeps its hidden end in the measure
        const short = [...e.querySelectorAll<HTMLElement>(".note")].some(
          n => getComputedStyle(n).textOverflow === "ellipsis" && n.scrollWidth > n.clientWidth,
        );
        if (
          q.width &&
          ((!short && (q.right > r.right + 2 || q.left < r.left - 2)) ||
            q.bottom > r.bottom + air ||
            q.top < r.top - air)
        )
          bad.push(
            `${name(e)}: words ${Math.round(q.width)}x${Math.round(q.height)} in ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
        if (r.width < 24 || r.height < 20)
          bad.push(`${name(e)} is ${Math.round(r.width)}x${Math.round(r.height)}, small to tap`);
      }
    }
    // Words over a button: the words' own box, not their line's
    const floats = ".fab, .bottombar, .tripbar, .selectbar, .undo, .text-sample, .swipe-bg, .visually-hidden, .foot",
      buttons = [...(top ?? document).querySelectorAll<HTMLElement>("button, input, select")].filter(
        e => e.offsetParent && !e.closest(floats),
      );
    for (const e of (top ?? document).querySelectorAll<HTMLElement>("p, h1, h2, h3, label > span, li, .muted")) {
      if (!e.offsetParent || e.closest(floats) || e.querySelector("button, input, select")) continue;
      const t = document.createRange();
      t.selectNodeContents(e);
      const q = t.getBoundingClientRect();
      if (!q.width) continue;
      for (const b of buttons) {
        const r = b.getBoundingClientRect();
        if (
          !b.contains(e) &&
          !b.classList.contains("visually-hidden") &&
          r.width &&
          Math.min(q.right, r.right) - Math.max(q.left, r.left) > 2 &&
          Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 1
        ) {
          bad.push(`${name(e)} runs over ${name(b)}`);
          break;
        }
      }
    }
    // Boxes stand apart (the recipe box's buttons, search and list touched)
    const boxes = [
      ...(top ?? document).querySelectorAll<HTMLElement>(
        "input:not([type=file]):not([type=range]):not([type=checkbox]), select, textarea, .primary, .chip, .items, .recipes, .receipt-pick, .incoming, .hint, .day",
      ),
    ].filter(
      e =>
        e.offsetParent &&
        !e.closest(".foot, .bottombar, .tripbar, .selectbar, .undo, .text-sample, header, .storebar") &&
        !e.classList.contains("visually-hidden"),
    );
    for (const a of boxes)
      for (const b of boxes) {
        // A line parts one day from the next
        if (a === b || a.contains(b) || b.contains(a) || (a.matches(".day") && b.matches(".day"))) continue;
        const x = a.getBoundingClientRect(),
          y = b.getBoundingClientRect(),
          gap = y.top - x.bottom;
        if (x.height && y.height && gap > -2 && gap < 2 && Math.min(x.right, y.right) - Math.max(x.left, y.left) > 4)
          bad.push(`${name(a)} touches ${name(b)} below it`);
      }
    // …nor inside the bar at the bottom, over each other
    for (const f of (top ?? document).querySelectorAll(".foot, .scan-note"))
      for (const e of f.querySelectorAll("b, .muted"))
        for (const b of f.querySelectorAll("button")) {
          const t = document.createRange();
          t.selectNodeContents(e);
          const q = t.getBoundingClientRect(),
            r = b.getBoundingClientRect();
          if (
            q.width &&
            Math.min(q.right, r.right) - Math.max(q.left, r.left) > 2 &&
            Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 1
          )
            bad.push(`${name(e)} runs over ${name(b)} in the bar`);
        }
    // Done stays at the top however far a sheet is scrolled, and the button a long page ends in stays at the bottom
    const hit = (b: Element) => {
      const r = b.getBoundingClientRect(),
        e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.top >= -1 && r.bottom <= innerHeight + 1 && (b === e || b.contains(e));
    };
    if (top) {
      const h = top.querySelector(":scope > h2"),
        l = top.querySelector(":scope > h2 ~ :not(.visually-hidden)");
      if (h && l && l.getBoundingClientRect().top < h.getBoundingClientRect().bottom - 1)
        bad.push(`the title row covers ${name(l)}`);
      if (h && Math.abs(h.getBoundingClientRect().top - top.getBoundingClientRect().top) > 1)
        bad.push("the title row is not at the top edge");
    }
    const done =
        top &&
        [...top.querySelectorAll(":scope > h2 button")].find(b => /^(Done|Hide|Cancel)$/.test(b.textContent ?? "")),
      foot = (top ?? document).querySelector(".foot .primary");
    if (foot && !hit(foot)) bad.push(`${name(foot)} is out of reach before scrolling`);
    if (top && done) {
      const was = top.scrollTop;
      for (const y of [1e6, top.scrollHeight / 2]) {
        top.scrollTop = y;
        if (!hit(done)) bad.push(`Done is out of reach, scrolled to ${Math.round(top.scrollTop)}`);
        const h = done.closest("h2")!.getBoundingClientRect().top - top.getBoundingClientRect().top;
        if (Math.abs(h) > 1) bad.push(`a gap of ${Math.round(h)} over the title row`);
      }
      top.scrollTop = was;
    }
    if (top && top.scrollWidth > top.clientWidth + 1)
      bad.push(`the sheet is ${top.scrollWidth} wide in ${top.clientWidth}`);
    const at = (s: string) => document.querySelector(s)?.getBoundingClientRect(),
      fab = at(".fab"),
      trip = at(".tripbar"),
      bar = at(".bottombar"),
      pick = at(".selectbar");
    if (bar && trip && Math.abs(trip.bottom - bar.top) > 1.5)
      bad.push(`the trip bar ends at ${trip.bottom}, the tabs start at ${bar.top}`);
    if (bar && pick && Math.abs(pick.bottom - bar.top) > 1.5)
      bad.push(`the select bar ends at ${pick.bottom}, the tabs start at ${bar.top}`);
    // In Shop the + is in the bar, clear of what the bar says and does; anywhere else it is above the bars.
    if (fab && trip && document.querySelector(".fab.in-bar")) {
      if (
        fab.top < trip.top - 1 ||
        fab.bottom > trip.bottom + 1 ||
        [...document.querySelectorAll(".trip-sums span, .tripbar button")].some(
          e => e.getBoundingClientRect().right > fab.left + 1,
        )
      )
        bad.push(
          `the + is not clear in the trip bar: ${Math.round(fab.top)} to ${Math.round(fab.bottom)}, the bar ${Math.round(trip.top)} to ${Math.round(trip.bottom)}`,
        );
    } else if (fab && fab.bottom > (trip ?? bar)!.top + 1)
      bad.push(`the + ends at ${fab.bottom}, the bars start at ${(trip ?? bar)!.top}`);
    const labels = [...document.querySelectorAll(".bottombar button span")].map(e => e.getBoundingClientRect());
    if (labels.some((r, i) => i && r.left - labels[i - 1].right < 2)) bad.push("the tabs' names touch");
    if (!top && bar && innerHeight - (trip ?? pick ?? bar).top > innerHeight * 0.42)
      bad.push(`the bars take ${Math.round(innerHeight - (trip ?? pick ?? bar).top)} of ${innerHeight}`);
    return bad;
  });
const check0 = (ok: boolean, n: string) => {
  if (!ok) check(`"${n}" is there to press`, false);
};
const sizes = [70, 85, 100, 115, 130, 160, 200];
// "usual" or "small" is one width; "small 2/3" the second third of its sizes. Each size starts from a reload, so the
// parts run side by side. What follows the sizes (the setting itself) belongs to the first part.
const only = process.argv[2] ?? "",
  [part, parts] = (process.argv[3] ?? "1/1").split("/").map(Number) as [number, number];
let nth = 0;
for (const [width, height] of [
  [390, 780],
  [320, 640],
].filter(([w]) => !only || only === (w === 390 ? "usual" : "small"))) {
  await p.setViewport({ width, height, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  for (const rows of ["spacious", "compact"])
    for (const size of rows === "compact" ? [70, 100, 130, 200] : sizes) {
      if (nth++ % parts !== part - 1) continue;
      await p.evaluate(
        (size, rows) => localStorage.setItem("list.theme", JSON.stringify({ text: size, rows })),
        size,
        rows,
      );
      await p.reload();
      await until(s => s.includes("Bananas"));
      await sleep(350);
      const found: string[] = [],
        look = async (where: string) => {
          await sleep(260);
          for (const b of (await wrong()).slice(0, 4)) found.push(`      ${where}: ${b}`);
        };
      await tab("Plan");
      await look("Plan");
      if (rows === "spacious") {
        await press("Edit Bananas");
        await look("an item");
        await press("Done");
        await sleep(200);
        await p.evaluate(() => (document.querySelector("[title^='Edit '][title*='oats' i]") as HTMLElement).click());
        await p.waitForSelector(".for-recipes");
        await p.click(".sheet input[maxlength='80']", { count: 3 });
        await p.type(".sheet input[maxlength='80']", `Organic steel-cut oats ${++renamed}`);
        await press("Done");
        await sleep(200);
        await look("a new name for the recipe");
        check0(await press("Skip"), "Skip");
        await sleep(200);
        await press("History");
        await look("History");
        await press("Done");
        await sleep(200);
        await press("Select");
        await sleep(150);
        await p.evaluate(() => (document.querySelector("li.row .check") as HTMLElement).click());
        await look("Select");
        await p.evaluate(() => (document.querySelectorAll("li.row .check")[1] as HTMLElement).click());
        await press("Merge");
        await sleep(150);
        await look("merging two items");
        await press("Cancel");
        await sleep(200);
        await p.evaluate(() =>
          (
            [...document.querySelectorAll(".selectbar button")].find(b => b.textContent === "Done") as HTMLElement
          ).click(),
        );
        await sleep(200);
        await tab("Meals");
        await until(s => s.includes("This week"));
        await look("Meals");
        await press("This week");
        await look("the month");
        await press("Done");
        await sleep(200);
        await press("Calendar link");
        await look("Calendar");
        await press("Done");
        await sleep(200);
        await tab("Recipes");
        await look("Recipes");
        check0(await press("New recipe"), "New recipe");
        await look("a new recipe");
        await press("Cancel");
        await sleep(200);
        await p.evaluate(() => (document.querySelector(".recipe-row") as HTMLElement).click());
        await look("a recipe");
        await press("Add to list");
        await look("a recipe's ingredients to tick");
        await press("Add to list");
        await press("Add to meal plan");
        await look("choosing a day");
        check0(await press("Cancel"), "Cancel");
        await sleep(300);
        await press("All recipes");
        await sleep(150);
        await tab("Plan");
        await sleep(150);
        await tab("More");
        await sleep(200);
        await press("Import and Sort", ".menu-item");
        await sleep(200);
        await press("Import recipes", ".menu-item");
        await p.waitForSelector(".sheet textarea");
        await look("importing recipes");
        await press("Back");
        await sleep(200);
        await press("Import shopping lists", ".menu-item");
        await p.waitForSelector(".sheet textarea");
        await look("importing a list");
        await p.$eval(".sheet textarea", e => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
            e,
            Array.from({ length: 30 }, (_, i) => `- thing number ${i + 1}`).join("\n"),
          );
          e.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await sleep(100);
        check0(await press("Read the text"), "Read");
        check0(await until(s => s.includes("Items (30)")), "Items (30)");
        await look("an import");
        await press("Done");
        await sleep(250);
        const paid = {
          store: "Corner Foods and Gardens",
          date: "2026-12-21",
          subtotal: 122061,
          tax: 7763,
          taxed: "added",
          rounding: 0,
          total: 129824,
          sum: 122061,
          adds: true,
          lines: [
            ["SPRKL WTR LIME 12PK", "Sparkling water", 79600, 200],
            ["KTCHN TIMER", "Kitchen timer", 42461, 1],
          ].map(([text, name, total, qty]) => ({
            text,
            name,
            match: "",
            qty,
            total,
            each: Math.round(Number(total) / Number(qty)),
            size: "12 pk",
            weight: "",
            code: "007874235186",
          })),
        };
        await p.evaluate(() => {
          sessionStorage.receipt = '{"state":"reading"}';
        });
        // A device that had trouble with its own reader asks at once
        await p.evaluate(() => localStorage.setItem("list.reader", JSON.stringify({ at: Date.now(), n: 3 })));
        check0(await press("Scan receipt"), "Scan receipt");
        await unshared(p);
        await p.waitForSelector("input[aria-label='Receipt photo']");
        await look("scanning");
        await (await p.$("input[aria-label='Receipt photo']"))!.uploadFile(
          fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)),
        );
        check0(await until(s => s.includes("Send it to the server?"), 20000), "Send it to the server?");
        await look("asking to send a photo");
        await press("Send");
        check0(await until(s => s.includes("Reading the receipt…")), "Reading the receipt…");
        await look("reading a receipt");
        await press("Hide");
        await look("Plan while it reads");
        await p.evaluate(
          r => {
            sessionStorage.receipt = r;
          },
          JSON.stringify({ state: "done", receipt: paid }),
        );
        check0(await until(s => / ready/.test(s)), "ready");
        await look("Plan with a receipt ready");
        await press("Review the receipt");
        await sleep(200);
        await look("a receipt");
        await p.evaluate(() => (document.querySelector(".receipt-pick") as HTMLElement).click());
        await look("picking an item");
        await p.evaluate(() => ([...document.querySelectorAll(".sheet h2 button")].pop() as HTMLElement).click());
        await sleep(200);
        await press("Cancel the receipt");
        await sleep(250);
        for (const n of ["View options", "Lists", "New list", "Edit lists"]) {
          if (n !== "View options") {
            await p.click(".list-name");
            await sleep(200);
          }
          if (n !== "Lists") check0(await press(n), n);
          await look(n);
          await press("Done");
          await sleep(220);
        }
        for (const n of [
          "Settings",
          "Stores",
          "Household",
          "Appearance",
          "Language and Accessibility",
          "Import and Sort",
          "Help",
          "Send feedback",
          "About",
        ]) {
          await tab("More");
          await sleep(200);
          if (n === "Household") await look("More");
          await press(n, ".menu-item");
          if (n === "Appearance") await press("Custom");
          await look(n);
          if (n === "Import and Sort") {
            await press("Find duplicates", ".menu-item");
            await sleep(200);
            await look("Duplicates");
          }
          await press("Done");
          await sleep(220);
        }
      }
      await tab("Shop");
      await p.waitForSelector(".tripbar");
      await sleep(200);
      await look("Shop before a trip");
      await p.evaluate(() => (document.querySelector("section.group li.row:not(.done) .check") as HTMLElement).click());
      await until(s => s.includes("Done shopping"));
      await sleep(200);
      await look("Shop");
      await press("Done shopping");
      await until(s => s.includes("End trip"));
      await look("Done shopping");
      await p.waitForFunction(() =>
        [...document.querySelectorAll("button")].some(
          b => b.textContent === "End trip" && !(b as HTMLButtonElement).disabled,
        ),
      );
      await press("End trip");
      await sleep(250);
      await p.waitForSelector("li.row.done .check");
      await p.evaluate(() => (document.querySelector("li.row.done .check") as HTMLElement).click());
      await sleep(300); // back on the list, for the next size
      if (size === 100 || size === 200) {
        await p.evaluate(() => localStorage.setItem("list.tabs", '"one"'));
        await p.reload();
        await until(s => s.includes("Bananas"));
        await p.evaluate(() => (document.querySelector("section.group .circle") as HTMLElement).click());
        await until(s => /in the cart/.test(s));
        await look("Lists");
        await p.evaluate(() => {
          (document.querySelector("li.row.done .circle") as HTMLElement).click();
          localStorage.setItem("list.tabs", '"two"');
          localStorage.removeItem("list.trip");
        });
        await sleep(250);
      }
      check(`${width} wide at ${size}%, ${rows}`, found.length === 0, found.slice(0, 10).join("\n"));
    }
}

if (only === "small" || part > 1) {
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
// The setting
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const root = () => p.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
await p.evaluate(() => localStorage.setItem("list.theme", JSON.stringify({ text: "large" })));
await p.reload();
await until(s => s.includes("Bananas"));
check("a phone that had Large text keeps about that size", Math.abs((await root()) - 20.4) < 0.1, String(await root()));
await tab("More");
await sleep(250);
check("the menu says the size", (await text()).includes("Text 120%"));
await press("Language and Accessibility", ".menu-item");
await sleep(350);
await p.evaluate(() => document.querySelector(".text-size")!.scrollIntoView({ block: "center" }));
await sleep(100);
// Where everything on the page is, the sample's insides left out: none of it may move while a size is picked
const places = () =>
  p.evaluate(() =>
    JSON.stringify(
      [...document.querySelectorAll(".sheet, .sheet *")]
        .filter(e => !e.closest(".text-sample > div"))
        .map(e => {
          const r = e.getBoundingClientRect();
          return [
            e.tagName,
            Math.round(r.left),
            Math.round(r.top),
            e.matches("h3, .spread *") ? 0 : Math.round(r.width),
            Math.round(r.height),
          ];
        }),
    ),
  );
const sample = () => p.$eval(".text-sample .name", e => parseFloat(getComputedStyle(e).fontSize)),
  shown = async () => Number(/Text size: (\d+)%/.exec(await text())?.[1]);
const freshRestart = await p.evaluate(() => {
  const b = [...document.querySelectorAll(".text-size button")].find(b => b.textContent === "Restart to apply");
  return !!b && getComputedStyle(b).visibility === "visible";
});
const place0 = await places(),
  was = await sample();
await press("Larger text");
await sleep(150);
check(
  "a step is 5%, in the sample only",
  (await shown()) === 125 &&
    Math.abs((await sample()) - 17 * 1.25 * 1.05) < 0.1 &&
    (await sample()) > was &&
    Math.abs((await root()) - 20.4) < 0.1,
  `${await shown()} ${await sample()} ${await root()}`,
);
let moved = 0;
const still = async () => {
  if ((await places()) !== place0) moved++;
};
await still();
for (let i = 0; i < 15; i++) {
  await press("Larger text");
  await sleep(30);
  await still();
}
check(
  "the largest is 200%",
  (await shown()) === 200 &&
    (await p.$eval("button[aria-label='Larger text']", e => (e as HTMLButtonElement).disabled)),
);
await p.screenshot({ path: SHOTS + "27-text-size.png" });
const box = (await (await p.$(".text-slide input"))!.boundingBox())!,
  y = box.y + box.height / 2;
await p.mouse.move(box.x + box.width - 8, y);
await p.mouse.down();
for (const f of [0.8, 0.5, 0.2, 0.02]) {
  await p.mouse.move(box.x + box.width * f, y, { steps: 3 });
  await sleep(60);
  await still();
}
check("dragging the slider changes the sample as it goes", (await sample()) < was - 6, `${was} -> ${await sample()}`);
await p.mouse.up();
await sleep(100);
await still();
await press("Reset");
await sleep(100);
await still();
const reset = () =>
  p.evaluate(
    () =>
      (
        [...document.querySelectorAll(".text-size button")].find(b => b.textContent === "Reset") as
          HTMLButtonElement | undefined
      )?.disabled,
  );
check(
  "Reset goes to 100%, and stays, greyed out",
  (await shown()) === 100 && (await reset()) === true,
  `${await shown()} ${await reset()}`,
);
check("no restart is offered before anything is changed, or once it is changed back", freshRestart === false);
check("nothing on the page moves while a size is picked", moved === 0, `it moved ${moved} times`);
await p.focus(".text-slide input");
for (let i = 0; i < 6; i++) await p.keyboard.press("ArrowRight");
await sleep(100);
check(
  "arrow keys move it a step, and Reset is back",
  (await reset()) === false && (await shown()) === 130,
  String(await shown()),
);
const inSample = await p.evaluate(() => {
  const n = document.querySelector(".text-sample .name")!,
    b = document.querySelector(".text-sample .box")!;
  return [parseFloat(getComputedStyle(n).fontSize), b.getBoundingClientRect().width];
});
const restart = () =>
  p.evaluate(() => {
    const b = [...document.querySelectorAll(".text-size button")].find(b => b.textContent === "Restart to apply");
    return !!b && getComputedStyle(b).visibility === "visible";
  });
check("a size that was changed offers a restart", await restart());
await press("Done");
await sleep(250);
check("closed without it, the app keeps the size it had", Math.abs((await root()) - 20.4) < 0.1, String(await root()));
await tab("More");
await sleep(250);
await press("Language and Accessibility", ".menu-item");
await sleep(300);
check("…and still offers the restart", (await restart()) && (await shown()) === 130);
const again = async () => {
  await Promise.all([p.waitForNavigation({ waitUntil: "load" }), press("Restart to apply")]);
  await until(s => s.includes("Bananas"));
  await sleep(400);
};
await again();
check("restarted, the app has the size", Math.abs((await root()) - 22.1) < 0.1, String(await root()));
await tab("More");
await sleep(250);
await press("Language and Accessibility", ".menu-item");
await sleep(300);
check("…with nothing left to apply", !(await restart()));
await press("Done");
await sleep(250);
await tab("Shop");
await p.waitForSelector(".tripbar");
await sleep(200); // the boxes are in Shop
const inList = await p.evaluate(() => {
  const n = document.querySelector("li.row .name")!,
    b = document.querySelector("li.row .box")!;
  return [parseFloat(getComputedStyle(n).fontSize), b.getBoundingClientRect().width];
});
check(
  "…and the list looks as the sample did",
  inList.every((v, i) => Math.abs(v - inSample[i]) < 0.2),
  `${inSample} / ${inList}`,
);
// Compact rows wrap at large sizes in the list, so they do in the sample, whichever size the page itself has
const wraps = (sel: string) =>
  p.$eval(sel, e => getComputedStyle(e).flexWrap + " " + getComputedStyle(e.closest(".check")!).columnGap);
for (const [from, to] of [
  [100, 160],
  [160, 100],
] as const) {
  await p.evaluate(n => localStorage.setItem("list.theme", JSON.stringify({ text: n, rows: "compact" })), from);
  await p.reload();
  await until(s => s.includes("Bananas"));
  await tab("More");
  await sleep(250);
  await press("Language and Accessibility", ".menu-item");
  await sleep(300);
  for (let i = 0; i < Math.abs(to - from) / 5; i++) await press(to > from ? "Larger text" : "Smaller text");
  await sleep(150);
  const a = await wraps(".text-sample .name");
  await again();
  const b = await wraps("li.row .name");
  check(`Compact, from ${from}% to ${to}%: the sample's rows are laid out as the list's`, a === b, `${a} / ${b}`);
}
await p.evaluate(() => localStorage.setItem("list.theme", JSON.stringify({ text: 130 })));
await p.reload();
await until(s => s.includes("Bananas"));
check("the size is kept after reopening", Math.abs((await root()) - 22.1) < 0.1);
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
