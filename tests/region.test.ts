// Another country's household: its own stores, euros, metric measures. The phone is set to German, and the app to
// English in Settings: the German texts have their own test (tests/languages.test.ts).
//   npm run test:region      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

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
await p.emulateTimezone("Europe/Berlin");
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
await p.evaluateOnNewDocument(
  `Object.defineProperty(navigator, "language", { get: () => "de-DE" }); Object.defineProperty(navigator, "languages", { get: () => ["de-DE"] });`,
);
await p.evaluateOnNewDocument(`localStorage.setItem("list.language", "en")`);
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
const until2 = async (q: Page, expression: string, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await q.evaluate(expression)) return true;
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
check(
  "it starts with no stores",
  !/Walmart|Aldi/.test(await text()) && !(await p.$("[aria-label='All stores']")) && /Store/.test(await text()),
);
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
await type("Store name", "asd");
await sleep(150);
check(
  "known stores are suggested as you type",
  await p.evaluate(() => [...document.querySelectorAll(".add-store .chip")].some(b => b.textContent?.includes("Asda"))),
);
await p.evaluate(() =>
  (
    [...document.querySelectorAll(".add-store .chip")].find(b => b.textContent?.includes("Asda")) as HTMLElement
  ).click(),
);
check("several stores can be added in a row", await until(s => s.includes("Added Bioladen Müller, Asda.")));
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
  await until(s => /Bioladen Müller · 500 g · 6,98 €\/kg\s*3,49 €/.test(s)),
  (await text()).slice(0, 700),
);
await priced("Tee", "Asda", "80 ct", "2,10");
await press("Done");
await sleep(250);
check(
  "a store in Britain is in pounds, by its website",
  await until(s => /Tee\s*Asda[^]{0,40}2,10 £/.test(s)),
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
  await until(s => /Bioladen Müller · [^\n]*\s*3,49 CHF/.test(s)),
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

// The demo as a device in another country shows it, in English. The days are in the language of the app's texts.
const inPage = (q: Page, expression: string) => q.evaluate(expression) as Promise<any>;
async function demo(lang: string, zone: string, f: (q: Page, errors: string[]) => Promise<void>) {
  const b = await puppeteer.launch({
    executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const q = await b.newPage(),
      errors: string[] = [];
    q.on("pageerror", e => errors.push(e instanceof Error ? e.message : String(e)));
    await q.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await q.emulateTimezone(zone);
    await q.evaluateOnNewDocument(
      `Object.defineProperty(navigator, "language", { get: () => "${lang}" }); Object.defineProperty(navigator, "languages", { get: () => ["${lang}"] });`,
    );
    await (await q.createCDPSession()).send("Emulation.setLocaleOverride", { locale: lang.split("@")[0]! });
    await q.goto(`${APP}/demo?lang=en`);
    await q.waitForSelector(".row .price");
    await f(q, errors);
  } finally {
    await b.close();
  }
}
const tab = async (q: Page, name: string) => {
  await inPage(
    q,
    `[...document.querySelectorAll(".bottombar button")].find(b => b.innerText.replace(/[«»]/g, "").trim() === "${name}").click()`,
  );
  await sleep(400);
};
const DAY = /(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/g;
/** Which way round today's date is, in the plan. */
const today = (q: Page) =>
  inPage(q, `document.querySelector(".days .day .muted, .day .muted").innerText.trim()`) as Promise<string>;

await Promise.all([
  demo("de-DE", "Europe/Berlin", async q => {
    const list = await text(q);
    check(
      "the demo in Germany: euros and kilos",
      /7,49 €\/kg/.test(list) && !/\$|\blb\b/.test(list),
      list.slice(0, 500),
    );
    await tab(q, "Meals");
    const meals = await text(q);
    check("…and English days, the date before the month", (meals.match(DAY) ?? []).length >= 7, meals.slice(0, 300));
    check("…as 26 Dec", /^\d{1,2} [A-Z][a-z]{2,3}$/.test(await today(q)), await today(q));
  }),
  demo("en-US", "Europe/Berlin", async q => {
    check(
      "a device in Berlin set to English (US) starts in euros",
      (await text(q)).includes("€"),
      (await text(q)).slice(0, 300),
    );
    await tab(q, "Meals");
    check("…with dates as its language writes them", /^[A-Z][a-z]{2} \d{1,2}$/.test(await today(q)), await today(q));
  }),
  // Chromium on a computer without a language says this, which is no language to Intl
  demo("en-US@posix", "America/New_York", async (q, errors) => {
    await tab(q, "Meals");
    check(
      "a browser that says its language in an odd way gets the app too",
      !errors.length && ((await text(q)).match(DAY) ?? []).length >= 7,
      errors.join(" | "),
    );
  }),
  demo("es-MX", "America/Los_Angeles", async q =>
    check(
      "a device in California set to Spanish starts in dollars and pounds",
      /\$3\.49\/lb/.test(await text(q)),
      (await text(q)).slice(0, 500),
    ),
  ),
  demo("ar-EG", "Africa/Cairo", async q => {
    const list = await text(q);
    await tab(q, "Meals");
    const meals = await text(q);
    check(
      "a device set to Arabic has one kind of digits, and English days",
      !/[٠-٩\u200f]/.test(list + meals) && (meals.match(DAY) ?? []).length >= 7,
      (list + meals).slice(0, 600),
    );
    await tab(q, "Lists");
    await q.type("input[aria-label='Add an item']", "٢ حليب 3%");
    await q.keyboard.press("Enter");
    check(
      "a name typed in Arabic runs its own way beside an English line",
      await until2(
        q,
        `[...document.querySelectorAll(".row .what bdi")].some(e => e.textContent === "حليب 3%" && e.closest(".row").innerText.includes("×2"))`,
      ),
      (await text(q)).slice(-400),
    );
  }),
  // A browser's page translation puts <font> elements where the texts were. That stopped the app before 1.15.0.
  demo("de-DE", "Europe/Berlin", async (q, errors) => {
    await inPage(
      q,
      `(() => {
        const off = n => n.parentElement?.closest("[translate=no], script, style, textarea, font");
        const one = t => {
          if (!/\\p{L}{2}/u.test(t.data) || off(t)) return;
          const a = document.createElement("font");
          a.appendChild(document.createElement("font")).textContent = "«" + t.data + "»";
          t.replaceWith(a);
        };
        const all = r => { const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT), l = []; while (w.nextNode()) l.push(w.currentNode); l.forEach(one); };
        all(document.body);
        new MutationObserver(ms => {
          for (const m of ms) for (const n of m.type === "characterData" ? [m.target] : m.addedNodes)
            if (n.isConnected) n.nodeType === 3 ? one(n) : n.nodeType === 1 && n.tagName !== "FONT" && all(n);
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      })()`,
    );
    const of = (sel: string) =>
      inPage(q, `document.querySelector(${JSON.stringify(sel)})?.innerText ?? ""`) as Promise<string>;
    check(
      "a translated page keeps the names people typed",
      (await of(".row .what")) === "Bananas" && /«/.test(await text(q)),
      await of(".row .what"),
    );
    await inPage(q, `document.querySelectorAll(".circle")[0].click()`);
    await sleep(500);
    const before = await of(".tripbar");
    await inPage(q, `document.querySelectorAll(".circle")[1].click()`);
    await sleep(500);
    const after = await of(".tripbar");
    check("…its numbers move on", /9 items/.test(before) && /8 items/.test(after), `${before} | ${after}`);
    for (let i = 0; i < 2; i++) {
      await tab(q, "Recipes");
      for (const typed of ["tacos", "zzz", ""]) {
        await q.click("input[aria-label='Search recipes']", { count: 3 });
        typed ? await q.type("input[aria-label='Search recipes']", typed) : await q.keyboard.press("Backspace");
        await sleep(150);
      }
      await inPage(q, `document.querySelector(".recipe-row, .recipes button")?.click()`);
      await sleep(300);
      await tab(q, "Meals");
      await tab(q, "Lists");
      for (const n of [1, 0]) {
        await inPage(q, `document.querySelector(".list-name").click()`); // the other list, and back
        await sleep(250);
        await inPage(q, `document.querySelectorAll(".list-pick")[${n}].click()`);
        await sleep(250);
      }
    }
    check("…and nothing in it breaks", errors.length === 0 && !!(await of(".bottombar")), errors.join(" | "));
  }),
]);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
