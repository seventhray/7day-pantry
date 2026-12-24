// Another country's household: its own stores, euros, metric measures. The phone is set to German.
//   npm run test:region      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import puppeteer, { type Page } from "puppeteer-core";

const APP = "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox", "--lang=de-DE"],
  env: { ...process.env, LANGUAGE: "de_DE", LANG: "de_DE.UTF-8" },
});
const p = await browser.newPage();
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
await p.evaluateOnNewDocument(
  `Object.defineProperty(navigator, "language", { get: () => "de-DE" }); Object.defineProperty(navigator, "languages", { get: () => ["de-DE"] });`,
);
// Some systems have Chromium without its other languages, so --lang alone may not do.
await (await p.createCDPSession()).send("Emulation.setLocaleOverride", { locale: "de-DE" });
const text = async (q: Page = p) => (await q.evaluate(() => document.body.innerText)).replace(/[\u00a0\u202f]/g, " ");
const until = async (f: (s: string) => boolean, ms = 6000) => {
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
        b => (b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l || b.getAttribute("aria-label") === l,
      );
      const b = all[all.length - 1];
      b?.click();
      return !!b;
    },
    l,
    sel,
  );
const type = async (label: string, s: string) => {
  await p.click(`input[aria-label="${label}"]`, { count: 3 });
  await p.type(`input[aria-label="${label}"]`, s);
};
const menu = async (l: string) => {
  await press("More", ".bottombar button");
  await p.waitForSelector(".menu-item");
  await press(l, ".menu-item");
  await sleep(300);
};

await p.goto(APP);
await until(s => s.includes("New household"));
await p.type("input[autocomplete=given-name]", "Jürgen");
await canStart(p);
await press("Start a new household");
await later(p);
await until(s => s.includes("Groceries"));
check("it starts with no stores", !/Walmart|Aldi|All stores/.test(await text()) && /Store/.test(await text()));
await menu("Settings");
check(
  "it counts in euros and metric, by the phone's region",
  (await p.evaluate(
    () =>
      (document.querySelector(".sheet select:not([aria-label])") as HTMLSelectElement | null)?.value === "EUR" ||
      [...document.querySelectorAll<HTMLSelectElement>(".sheet select")].some(s => s.value === "EUR"),
  )) &&
    (await p.evaluate(() =>
      [...document.querySelectorAll("button[aria-pressed=true]")].some(b => b.textContent === "Metric (kg, L)"),
    )),
);
await press("Done");
await sleep(200);

// Two stores: one by its website, one suggested
await p.click("button[aria-label='Add a store']");
await sleep(200);
await type("Store name", "Bioladen Müller");
await type("Store website", "https://www.bioladen-mueller.example.de/shop");
await press("Add");
await until(s => s.includes("Added Bioladen Müller."));
await type("Store name", "tesc");
await sleep(150);
check(
  "known stores are suggested as you type",
  await p.evaluate(() =>
    [...document.querySelectorAll(".add-store .chip")].some(b => b.textContent?.includes("Tesco")),
  ),
);
await p.evaluate(() =>
  (
    [...document.querySelectorAll(".add-store .chip")].find(b => b.textContent?.includes("Tesco")) as HTMLElement
  ).click(),
);
check("several stores can be added in a row", await until(s => s.includes("Added Bioladen Müller, Tesco.")));
await press("Done");
await sleep(200);

// Amounts and prices as written there
await p.type("input[aria-label='Add an item']", "1,5 kg Kartoffeln");
await p.keyboard.press("Enter");
check("1,5 kg is 1500 g", await until(s => /Kartoffeln\s*1500 g/.test(s)), (await text()).slice(0, 300));
for (const n of ["Käse", "Tee"]) {
  await p.type("input[aria-label='Add an item']", n);
  await p.keyboard.press("Enter");
}
await until(s => s.includes("Tee"));
const priced = async (item: string, store: string, size: string, price: string) => {
  await press(`Edit ${item}`);
  await until(s => s.includes("Buy at"));
  await press(`Show ${store}`);
  await sleep(250);
  await type(`Size at ${store}`, size);
  await p.keyboard.press("Tab");
  await type(`Price at ${store}`, price);
  await p.keyboard.press("Tab");
  await sleep(300);
};
await priced("Käse", "Bioladen Müller", "500 g", "3,49");
check("a price for a kilo, written as there", await until(s => s.includes("6,98 €/kg")), (await text()).slice(-900));
check(
  "a store's website gives it a search, of its own site",
  await p.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>(".storeopt a")].some(a =>
      decodeURIComponent(a.href).includes("site:bioladen-mueller.example.de Käse"),
    ),
  ),
);
await p.screenshot({ path: SHOTS + "24-metric.png" });
await press("Done");
await sleep(250);
check(
  "the list shows it",
  await until(s => s.includes("3,49 € at Bioladen Müller · 500 g · 6,98 €/kg")),
  (await text()).slice(0, 700),
);
await priced("Tee", "Tesco", "80 ct", "2,10");
await press("Done");
await sleep(250);
check(
  "a store in Britain is in pounds, by its website",
  await until(s => s.includes("2,10 £ at Tesco")),
  (await text()).slice(0, 700),
);
await press("Shop", ".bottombar button");
await p.waitForSelector(".tripbar");
check(
  "a trip never adds euros to pounds",
  await until(s => /About (3,49 € \+ 2,10 £|2,10 £ \+ 3,49 €)/.test(s)),
  await p.$eval(".tripbar", e => (e as HTMLElement).innerText),
);
await p.screenshot({ path: SHOTS + "25-two-currencies.png" });

// A store's own currency and search page
await press("Plan", ".bottombar button");
await sleep(200);
await menu("Stores");
await press("Edit Bioladen Müller");
await sleep(300);
await p.screenshot({ path: SHOTS + "26-store.png" });
const field = (label: string) =>
  p.evaluateHandle(
    l =>
      [...document.querySelectorAll(".sheet label")]
        .filter(e => e.textContent?.startsWith(l))
        .pop()!
        .querySelector("input, select"),
    label,
  ) as any;
await (await field("Search page")).type("https://www.bioladen-mueller.example.de/suche?q=eggs");
await sleep(150);
check("a search address without the word says so", await until(s => s.includes("doesn't have the word milk in it")));
await (await field("Search page")).click({ count: 3 });
await (await field("Search page")).type("https://www.bioladen-mueller.example.de/suche?q=milk");
await sleep(150);
await (await field("Currency")).select("CHF");
await sleep(100);
await press("Done");
await sleep(400);
await press("Done");
await sleep(300);
check(
  "its prices are then in francs",
  await until(s => /3,49 CHF at Bioladen Müller/.test(s)),
  (await text()).slice(0, 600),
);
await press("Edit Käse");
await until(s => s.includes("Buy at"));
check(
  "…and Search opens its own page",
  await p.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>(".storeopt a")].some(
      a => decodeURIComponent(a.href) === "https://www.bioladen-mueller.example.de/suche?q=Käse",
    ),
  ),
);
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
