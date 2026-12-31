// Lists, the one tab for the list: who gets it, what a tap does there, and the trip.
//   npm run test:lists      (needs npm run dev)
import puppeteer, { type Page } from "puppeteer-core";
import { audit } from "./audit.ts";
import { canStart } from "./phones.ts";

const APP = "http://127.0.0.1:4280";
let passed = 0,
  failed = 0;
const check = (what: string, good: boolean, more: unknown = "") => {
  good ? passed++ : failed++;
  console.log(
    `${good ? "ok   " : "FAIL "} ${what}${good ? "" : ` ${typeof more === "string" ? more : JSON.stringify(more)}`}`,
  );
};
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (f(await text(p))) return true;
  return false;
};
const click = (p: Page, sel: string) => p.$eval(sel, e => (e as HTMLElement).click());
const tap = async (p: Page, label: string) => {
  await p.waitForFunction(
    l => [...document.querySelectorAll("button")].some(b => b.textContent!.trim() === l || b.ariaLabel === l),
    { timeout: 8000 },
    label,
  );
  await p.evaluate(
    l =>
      [...document.querySelectorAll("button")]
        .filter(b => b.textContent!.trim() === l || b.ariaLabel === l)
        .at(-1)!
        .click(),
    label,
  );
  await wait(350);
};
const bar = (p: Page) => p.$$eval(".bottombar button", els => els.map(e => e.textContent).join());

const p = await (await browser.createBrowserContext()).newPage();
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
p.on("pageerror", e => check("no error on the page", false, String(e)));
await p.goto(APP);
await p.waitForSelector("input[autocomplete=given-name]");
await wait(800); // the page has its sign-in by now, and no household
await p.reload();
await p.waitForSelector("input[autocomplete=given-name]");
await p.type("input[autocomplete=given-name]", "Ann");
await canStart(p);
await tap(p, "Start a new household");
await p.waitForSelector(".bottombar");
await wait(500);
await tap(p, "Skip");
check("a new device has one tab for the list", (await bar(p)) === "Lists,Meals,Recipes,More", await bar(p));
await p.reload();
await p.waitForSelector(".bottombar");
check("…and still at the next start", (await bar(p)) === "Lists,Meals,Recipes,More", await bar(p));

for (const n of ["Milk", "Eggs", "Bread"]) {
  await p.type("input[aria-label='Add an item']", n);
  await p.keyboard.press("Enter");
  await until(p, s => s.includes(n));
}
await wait(300);
check(
  "no trip and no bar before anything is checked off",
  !(await p.$(".tripbar")) && !(await text(p)).includes("Done shopping"),
);
const circle = (n: string) => `.row .circle[aria-label='${n}']`;
const at = await p.$eval(circle("Milk"), e => {
  const r = e.getBoundingClientRect();
  return [r.width, r.height];
});
check("the circle is as large as a finger", at[0]! >= 44 && at[1]! >= 44, at);
await audit(p, "Lists", check);

// a tap on the name opens it, and a new item isn't bought by it
await p.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".row .check")].find(e => e.textContent!.startsWith("Milk"))!.click(),
);
await p.waitForSelector("[role=dialog]");
check(
  "a tap on the name opens the item",
  (await text(p)).includes("Not sold at") || !!(await p.$("[role=dialog] input")),
);
check("…and checks nothing off", (await p.$eval(circle("Milk"), e => e.ariaChecked)) === "false");
await p.keyboard.press("Escape");
await wait(350);

await click(p, circle("Milk"));
check("the circle checks it off, which begins a trip", await until(p, s => /1 in the cart/.test(s) && s.includes("Done shopping")), (await text(p)).slice(-300)); // prettier-ignore
check("…with what is left", /2 items/.test(await p.$eval(".tripbar", e => e.textContent!)), await p.$eval(".tripbar", e => e.textContent!)); // prettier-ignore
check("…and the box to add with", !!(await p.$("input[aria-label='Add an item']")));
await audit(p, "Lists on a trip", check);
const [b, plus] = await Promise.all([".tripbar", ".fab"].map(s => p.$eval(s, e => e.getBoundingClientRect().toJSON())));
check("the + is in the bar", plus.top >= b.top - 1 && plus.bottom <= b.bottom + 1, [b, plus]);
await click(p, circle("Milk"));
check("put back, it was a slip of the finger: no trip", await until(p, s => !s.includes("Done shopping")));

// a swipe to the right does the same
const row = await p.evaluate(() => {
  const r = [...document.querySelectorAll(".row")].find(e => e.textContent!.includes("Eggs"))!.getBoundingClientRect();
  return { x: r.left + 120, y: r.top + r.height / 2 };
});
await p.mouse.move(row.x, row.y);
await p.mouse.down();
await p.mouse.move(row.x + 60, row.y, { steps: 4 });
await p.mouse.move(row.x + 160, row.y, { steps: 6 });
await p.mouse.up();
check("a swipe to the right checks it off too", await until(p, s => s.includes("Done shopping")));
check("…and it goes to the cart", await until(p, s => s.includes("In the cart (1)")));
await tap(p, "Done shopping");
await until(p, s => s.includes("End trip"));
await wait(300);
await tap(p, "End trip");
check("Done shopping ends the trip, on the same tab", (await until(p, s => /Recently bought[\s\S]*Eggs/.test(s) && !s.includes("in the cart"))) && (await p.$eval(".bottombar .on", e => e.textContent)) === "Lists"); // prettier-ignore

// Select has the whole row
await tap(p, "Select");
await p.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".row .check")].find(e => e.textContent!.includes("Bread"))!.click(),
);
check(
  "in Select a tap anywhere on a row picks it",
  (await p.$$(".row.selected")).length === 1 && !(await p.$(".circle")),
);
await tap(p, "Cancel").catch(() => p.keyboard.press("Escape"));

// Help and Settings name what is there
await tap(p, "More");
await p.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".menu-item")].find(e => e.textContent!.startsWith("Help"))!.click(),
);
await wait(350);
check("Help tells of the circle", (await text(p)).includes("Tap an item's circle or swipe it right"));
check("…and of no tab that isn't there", !(await p.$$eval(".help h3", all => all.map(e => e.textContent))).some(x => x === "Plan" || x === "Shop")); // prettier-ignore

// large text on a small screen, both kinds of rows, in languages with long words and from the right
await p.setViewport({ width: 320, height: 640, isMobile: true, hasTouch: true });
await click(p, "[role=dialog] h2 button").catch(() => {});
await p.reload();
await p.waitForSelector(circle("Milk"));
await click(p, circle("Milk"));
await wait(300);
for (const rows of ["spacious", "compact"])
  for (const [size, lang] of [
    [200, "en"],
    [130, "de"],
    [130, "ar"],
    [70, "en"],
  ] as const) {
    await p.evaluate(
      `import("/src/theme.ts").then(T => { T.saveTheme({ ...T.loadTheme(), rows: "${rows}", text: ${size} }); localStorage.setItem("list.language", "${lang}"); })`,
    );
    await p.reload();
    await p.waitForSelector(".tripbar");
    await wait(300);
    const off = await p.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ["the page"] : []),
      ...[...document.querySelectorAll(".row button, .row .name, .tripbar *")]
        .filter(e => {
          const r = e.getBoundingClientRect();
          return r.width && (r.left < -1 || r.right > innerWidth + 1);
        })
        .map(e => e.className),
    ]);
    check(`small screen, ${rows}, ${size}%, ${lang}: nothing runs off the side`, !off.length, off);
    await p.screenshot({ path: `tests/screens/lists-${rows}-${size}-${lang}.png` });
  }
await p.evaluate(() => localStorage.setItem("list.language", "en"));

// a device with a household from before keeps what it has, and is told once
const news = (s: string) => s.includes("The combined list view has been reorganized");
const FIVE = "Plan,Shop,Meals,Recipes,More",
  FOUR = "Lists,Meals,Recipes,More";
const from = async (tabs: string, trip = false) => {
  await p.evaluate(
    (tabs, trip) => {
      localStorage.removeItem("list.tabsNews");
      tabs ? localStorage.setItem("list.tabs", tabs) : localStorage.removeItem("list.tabs");
      trip || localStorage.removeItem("list.trip");
    },
    tabs,
    trip,
  );
  await again();
};
const again = async () => {
  await p.reload();
  await p.waitForSelector(".bottombar");
  await wait(500);
};
check("a new device has no news of it", !news(await text(p)));
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
await from("", true);
check("nothing is said during a trip", !news(await text(p)) && (await bar(p)) === FIVE, await bar(p));
await from("");
check("a device from before keeps Plan and Shop", (await bar(p)) === FIVE, await bar(p));
check("…and is told of Lists", news(await text(p)), (await text(p)).slice(-400));
await p.screenshot({ path: "tests/screens/lists-news.png" });
await audit(p, "the news", check);
await again();
check("…until it is read", news(await text(p)));
await tap(p, "Not now");
check("Not now leaves the tabs as they are", !news(await text(p)) && (await bar(p)) === FIVE, await bar(p));
await again();
check("…and it doesn't come again", !news(await text(p)) && (await bar(p)) === FIVE, await bar(p));
await from('"one"');
check(
  "whoever had one tab is told too, with nothing to try",
  news(await text(p)) && !(await text(p)).includes("Try it"),
);
await tap(p, "Done");
await from("");
await tap(p, "Try it");
check(
  "Try it goes to Lists",
  !news(await text(p)) && (await bar(p)) === FOUR && !!(await p.$(".circle")),
  await bar(p),
);
await again();
check("…and stays there", !news(await text(p)) && (await bar(p)) === FOUR, await bar(p));

const demo = await (await browser.createBrowserContext()).newPage();
await demo.goto(`${APP}/demo?toured`);
await demo.waitForSelector(".bottombar");
check(
  "the demo has Lists, and no news",
  !news(await text(demo)) && (await bar(demo)) === "Lists,Meals,Recipes,More",
  await bar(demo),
);

await browser.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
