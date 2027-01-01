// Browser test for stores, sections, products and prices: two phones, the built app through the real gateway (port
// 4293), and a stand-in SearXNG. Screenshots go to tests/screens/.
//   npm run test:stores        (builds web/dist-test-stores for shopping-dev; needs npm run dev)
import { unshared } from "./receipts.ts";
import { still } from "./still.ts";
import { fileURLToPath } from "node:url";
import { canStart, inviteOn, later } from "./phones.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { addFiveFor } from "./five-stores.ts";
import { audit } from "./audit.ts";
import { keysOf, LIBRARIES, packOf, WORDS_FILE } from "../shared/product-numbers.ts";
import { listOf } from "../shared/product-match.ts";
import { deflateSync } from "fflate";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4293";
const SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};

execFileSync("npx", ["vite", "build", "--outDir", "dist-test-stores", "--emptyOutDir"], {
  cwd: fileURLToPath(new URL("../web/", import.meta.url)),
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
let asked = "",
  pageAsked = "";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const searx = http.createServer((req, res) => {
  if (req.url?.startsWith("/img.png")) {
    res.setHeader("content-type", "image/png");
    return void res.end(PNG);
  }
  // A store's product page, as Sam's Club prints it: a price for everyone and a lower one for members, and the barcode
  // number.
  if (req.url?.startsWith("/page")) {
    pageAsked = new URL(req.url, "http://x").searchParams.get("u") ?? "";
    res.setHeader("content-type", "text/html");
    return void res.end(
      `<html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Member's Mark Classic Coffee, 40 oz.",
        gtin13: "193968510589",
        offers: [
          {
            "@type": "Offer",
            priceSpecification: [
              { "@type": "UnitPriceSpecification", priceCurrency: "USD", price: 13.5 },
              {
                "@type": "UnitPriceSpecification",
                priceCurrency: "USD",
                price: 12.48,
                validForMemberTier: { "@id": "https://www.samsclub.com/join#Club" },
              },
            ],
          },
        ],
      })}</script></head><body></body></html>`,
    );
  }
  asked = new URL(req.url ?? "", "http://x").searchParams.get("q") ?? "";
  res.setHeader("content-type", "application/json");
  // A product's number, as the search engines answer it: another product first, and the store's other website
  if (asked.includes("730623278"))
    return void res.end(
      JSON.stringify({
        results: [
          { url: "https://www.walmart.com/ip/Other-Cable/999999999", title: "Other Cable - Walmart.com" },
          {
            url: "https://www.walmart.com/ip/onn-3ft-Micro-USB-to-USB-Charging-Cable-Black/730623278",
            title: "onn 3ft Micro-USB to USB Charging Cable, Black - Walmart.com",
            content: "Now $4.88",
          },
        ],
      }),
    );
  res.end(
    JSON.stringify({
      results: [
        { url: "https://www.samsclub.com/browse/coffee/1494", title: "Ground Coffee - Sam's Club" },
        {
          url: "https://www.samsclub.com/ip/members-mark-coffee-40-oz/17374167991",
          title: "Member's Mark Coffee, 40 oz - Sam's Club",
          content: "Price $12.98",
          thumbnail: "http://127.0.0.1:8898/img.png",
        },
      ],
    }),
  );
});
await new Promise<void>(r => searx.listen(8898, "127.0.0.1", () => r()));
// A stand-in for the server's model: it answers a receipt photo with what the real one read from
// tests/fixtures/receipt.jpg (numbers copied as printed; the gateway's arithmetic does the rest). It also records what
// it was told.
let llmPrompt = "";
const linesAsked: string[] = [];
// A stand-in for the text finder (ocr/server.py): off at first, so the picture model reads; then it answers with paper.
let paper: string[][] | null = null,
  ocrMay: Promise<void> = Promise.resolve(),
  photosSeen = 0;
const ocr = http.createServer(async (req, res) => {
  for await (const _ of req) {
    /* the photo */
  }
  photosSeen++;
  await ocrMay;
  if (!paper) {
    res.statusCode = 503;
    return void res.end();
  }
  const lines = paper.flatMap(([left, right], i) => [
    { text: left, box: [40, i * 40, 40 + left.length * 16, i * 40 + 30], conf: 1 },
    ...(right ? [{ text: right, box: [800, i * 40 + 6, 930, i * 40 + 36], conf: 1 }] : []),
  ]);
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ width: 1000, height: paper.length * 40 + 40, ms: 1, lines }));
});
await new Promise<void>(r => ocr.listen(8892, "127.0.0.1", () => r()));
const llm = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const messages = JSON.parse(body).messages,
    content = messages[0].content;
  if (typeof content === "string") {
    // The text model, asked about the lines no device could name
    const lines = [...String(messages[1].content).matchAll(/^\d+\. (.*)$/gm)].map(m => m[1]!);
    linesAsked.push(...lines);
    const said = lines.map(l => (/SDNLY/.test(l) ? "Suddenly salad" : /ZWQK/.test(l) ? "Lunch meat" : ""));
    res.setHeader("content-type", "application/json");
    return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(said) } }] }));
  }
  llmPrompt = content.find((x: any) => x.type === "text")?.text ?? "";
  const line = (x: object) => ({
    text: "",
    name: "",
    match: "",
    price: 0,
    qty: 1,
    each: 0,
    discount: 0,
    size: "",
    weight: "",
    perWeight: 0,
    code: "",
    ...x,
  });
  const out = {
    transcript: "WALMART ...",
    store: "WALMART",
    date: "2026-12-18",
    subtotal: 17.8,
    total: 18.32,
    lines: [
      line({
        text: "GV WHL MLK GAL",
        name: "Whole milk",
        match: "Milk",
        price: 3.48,
        size: "1 gal",
        code: "007874235186",
      }),
      line({ text: "BANANAS", name: "Bananas", match: "Bananas", price: 1.34, weight: "2.31 lb", perWeight: 0.58 }),
      line({ text: "BOUNTY 6 DBL RL", name: "Paper towels", match: "", price: 11.97, size: "6 ct" }),
      line({ text: "GV BLK BEANS", name: "Black beans", match: "", price: 1.01 }),
    ],
  };
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
});
await new Promise<void>(r => llm.listen(8899, "127.0.0.1", () => r()));
// This server has no reader for devices, so the app asks before each photo goes to it (phone-ocr.test.ts has one).
const models = fs.mkdtempSync(path.join(os.tmpdir(), "list-models-")),
  products = fs.mkdtempSync(path.join(os.tmpdir(), "list-products-")),
  kept = fs.mkdtempSync(path.join(os.tmpdir(), "list-kept-"));
process.on("exit", () => [models, kept, products].forEach(d => fs.rmSync(d, { recursive: true, force: true })));
// One product in a library, by its number
fs.mkdirSync(path.join(products, "usda"));
fs.writeFileSync(
  path.join(products, "usda", `${packOf("7874222682")}.json`),
  JSON.stringify([["7874222682", "Lemon lime soda", "Twist Up"]]),
);
// And the words of a few, which are on the device after the first receipt
fs.mkdirSync(path.join(products, "all"));
fs.writeFileSync(
  path.join(products, WORDS_FILE),
  deflateSync(
    listOf(
      [
        "Traditional Medicinals Roasted Dandelion Root Tea",
        "Buddha Dandelion Root Tea",
        "Black Tea",
        "Whole Milk",
        "Paper Towels",
      ].flatMap(n => Array.from({ length: 20 }, (_, i) => `${n} ${"abcdefghijklmnopqrstuvwxyz".slice(i, i + 4)}`)),
    ),
  ),
);
const startGateway = () =>
  spawn("node", ["gateway/main.ts"], {
    env: {
      ...process.env,
      LIST_CACHE: `${process.env.TMPDIR ?? "/tmp"}/list-stores-${process.pid}.json`,
      LIST_ERRORS: path.join(kept, "errors.json"),
      LIST_MODELS: models,
      LIST_PRODUCTS: products,
      LIST_LLM: "http://127.0.0.1:8899/v1/chat/completions",
      LIST_OCR: "http://127.0.0.1:8892/ocr",
      LIST_PORT: "4293",
      LIST_DB: "shopping-dev",
      LIST_STDB: "http://127.0.0.1:3011",
      LIST_DIST: "web/dist-test-stores",
      LIST_SEARXNG: "http://127.0.0.1:8898/search",
      LIST_THUMB_HTTP: "1",
      LIST_PAGE_BASE: "http://127.0.0.1:8898/page",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
let gw = startGateway();
const served = async () => {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(APP);
      return;
    } catch {
      await sleep(100);
    }
  }
};
await served();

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
/** The phone leaves for a store's page and comes back two seconds later. */
const leaveAndReturn = async (p: Page) => {
  const flip = (state: string) =>
    p.evaluate(st => {
      Object.defineProperty(document, "visibilityState", { value: st, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await flip("hidden");
  await sleep(2000);
  await flip("visible");
};
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p))) return true;
    await sleep(100);
  }
  return false;
};
const waitFor = async (f: () => Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await f()) return true;
    await sleep(100);
  }
  return false;
};
const click = (p: Page, label: string, sel = "button") =>
  p.evaluate(
    (l, s) => {
      const b = [...document.querySelectorAll(s)].find(
        x => x.getAttribute("aria-label") === l || x.textContent?.trim() === l,
      ) as HTMLElement | undefined;
      b?.click();
      return !!b;
    },
    label,
    sel,
  );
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
const view = async (p: Page, label: string) => {
  await p.click("button[aria-label='View options']");
  await p.waitForSelector(".choice");
  await p.evaluate(
    l => ([...document.querySelectorAll(".choice button")].find(b => b.textContent === l) as HTMLElement).click(),
    label,
  );
  await p.evaluate(() =>
    ([...document.querySelectorAll("button")].find(b => b.textContent === "Done") as HTMLElement).click(),
  );
};
/** Open a store in the item sheet when it waits as a chip (the item isn't bought there yet). */
const show = (p: Page, store: string) =>
  p.evaluate(n => (document.querySelector(`button[aria-label="Show ${n}"]`) as HTMLElement)?.click(), store);
const add = async (p: Page, s: string) => {
  await p.type("input[aria-label='Add an item']", s);
  await p.keyboard.press("Enter");
};
const edit = (p: Page, name: string) =>
  p.evaluate(
    n =>
      (
        document.querySelector(`:is(button[aria-label="Edit ${n}"], button[title="Edit ${n}"])`) as HTMLElement
      )?.click(),
    name,
  );
/** The section heading an item sits under, on the list. */
const sectionOf = (p: Page, name: string) =>
  p.evaluate(n => {
    for (const g of document.querySelectorAll("section.group"))
      if ([...g.querySelectorAll(".name")].some(e => e.textContent?.startsWith(n)))
        return g.querySelector("h3")?.textContent;
    return null;
  }, name);

try {
  const ann = await phone(),
    bob = await phone();
  await ann.goto(APP);
  await until(ann, s => s.includes("New household"));
  await ann.type("input[autocomplete=given-name]", "Ann");
  await canStart(ann);
  await click(ann, "Start a new household");
  await later(ann);
  await until(ann, s => s.includes("Groceries"));
  check(
    "a new household has no stores, and a place to add one",
    !/Aldi|Walmart|BJ's|Sam's|Amazon/.test(await text(ann)) &&
      !(await ann.$("[aria-label='All stores']")) &&
      !!(await ann.$("button[aria-label='Add a store']")),
  );
  await addFiveFor(ann);
  check(
    "a household shows its stores",
    (await until(ann, s => ["All", "Aldi", "Walmart", "BJ's", "Sam's Club", "Amazon"].every(x => s.includes(x)))) &&
      !!(await ann.$("[aria-label='All stores']")),
  );
  await menu(ann, "Household");
  await until(ann, s => s.includes("Recovery code"));
  const code = await inviteOn(ann);
  await click(ann, "Done");
  await bob.goto(`${APP}/join#${code}`);
  await until(bob, s => s.includes("Join"));
  await bob.type("input[autocomplete=given-name]", "Bob");
  await sleep(200);
  await click(bob, "Join");
  await later(bob);
  await until(bob, s => s.includes("Groceries"));

  for (const x of ["Milk", "Bananas", "Coffee", "Gizmo"]) await add(ann, x);
  await until(bob, s => s.includes("Gizmo"));
  check(
    "items sit under their sections",
    (await sectionOf(bob, "Milk")) === "Dairy & Eggs" &&
      (await sectionOf(bob, "Bananas")) === "Produce" &&
      (await sectionOf(bob, "Coffee")) === "Pantry",
    `${await sectionOf(bob, "Milk")}, ${await sectionOf(bob, "Bananas")}, ${await sectionOf(bob, "Coffee")}`,
  );
  check("an unknown item goes under Other", (await sectionOf(bob, "Gizmo")) === "Other");
  await ann.screenshot({ path: SHOTS + "m4-1-sections.png" });

  // Teach a section
  await edit(ann, "Gizmo");
  await until(ann, s => s.includes("Buy at"));
  await click(ann, "Household");
  await click(ann, "Done");
  check(
    "moving an item to a section shows on the other phone",
    await (async () => {
      for (let i = 0; i < 50; i++) {
        if ((await sectionOf(bob, "Gizmo")) === "Household") return true;
        await sleep(100);
      }
      return false;
    })(),
  );

  // Find a product at Sam's Club
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  await ann.type(".sheet label > input[placeholder='Optional']:not([aria-label])", "dark roast");
  check(
    "stores the item isn't bought at wait as chips",
    !!(await ann.$('button[aria-label="Show Sam\'s Club"]')) && !(await ann.$(".storeopt")),
  );
  await ann.click('button[aria-label="Show Sam\'s Club"]');
  await ann.click("button[aria-label='Show Walmart']");
  await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e => e.textContent?.includes("Sam's Club"));
    ([...li!.querySelectorAll("button")].find(b => b.textContent === "Find") as HTMLElement).click();
  });
  check(
    "Find product lists product pages only, with the online price",
    await until(ann, s => s.includes("Member's Mark Coffee, 40 oz $12.98 online") && !s.includes("Ground Coffee")),
  );
  check("…searching the name, and not the note", asked === "Coffee site:samsclub.com", asked);
  check(
    "each hit shows its product picture",
    await (async () => {
      for (let i = 0; i < 50; i++) {
        if (
          await ann.$$eval("img.hit-img", els =>
            els.some(e => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0),
          )
        )
          return true;
        await sleep(100);
      }
      return false;
    })(),
  );
  await ann.screenshot({ path: SHOTS + "m4-2-find.png" });
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll(".hits button")].find(b =>
        b.textContent?.startsWith("Member's Mark"),
      ) as HTMLElement
    ).click(),
  );
  check(
    "choosing one links it to the item at that store",
    await until(ann, s => s.includes("Member's Mark Coffee, 40 oz")),
  );
  const fieldIs = async (p: Page, sel: string, want: string) => {
    for (let i = 0; i < 50; i++) {
      if ((await p.$eval(sel, e => (e as HTMLInputElement).value).catch(() => "")) === want) return true;
      await sleep(100);
    }
    return false;
  };
  check("…reads its size from the name", await fieldIs(ann, `input[aria-label="Size at Sam's Club"]`, "40 oz"));
  check(
    "…then reads the member price from the product's own page, once",
    (await fieldIs(ann, `input[aria-label="Price at Sam's Club"]`, "12.48")) &&
      pageAsked === "https://www.samsclub.com/ip/members-mark-coffee-40-oz/17374167991" &&
      (await until(ann, s => s.includes("31¢/oz"))),
    pageAsked,
  );
  check("…with the page's barcode number", await until(ann, s => s.includes("193968510589")));
  const walmartSearch = await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e => e.textContent?.includes("Walmart"));
    return (li?.querySelector("a") as HTMLAnchorElement)?.href;
  });
  check(
    "other stores offer a search link, without the note",
    walmartSearch === "https://www.walmart.com/search?q=Coffee",
    walmartSearch,
  );
  // Opening the store's search from the sheet and coming back opens Paste link there, with no separate question.
  await ann.evaluate(() => {
    const a = [...document.querySelectorAll(".storeopt")]
      .find(e => e.textContent?.includes("Walmart"))!
      .querySelector("a")!;
    a.addEventListener("click", e => e.preventDefault(), { once: true });
    a.click();
  });
  await leaveAndReturn(ann);
  check(
    "back from a store's search, the sheet opens that store's Paste link, ready",
    (await waitFor(
      async () =>
        (await ann.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Product link at Walmart",
    )) && !(await ann.$(".ask-price")),
  );
  await click(ann, "Done");
  await click(ann, "Done");

  // Store filter
  await click(bob, "Aldi");
  const awayRow = () =>
    bob.evaluate(() => {
      const gray = document.querySelector<HTMLElement>("section.group .row.away"),
        usual = document.querySelector<HTMLElement>("section.group .row:not(.away, .done) .name"),
        name = gray?.querySelector<HTMLElement>(".name");
      return {
        text: name?.innerText.replace(/\s+/g, " ") ?? "",
        gray: !!name && !!usual && getComputedStyle(name).color !== getComputedStyle(usual).color,
        box: gray?.querySelector(".check")?.getAttribute("role") ?? "",
      };
    });
  check(
    "at Aldi, the item linked only at Sam's Club stays on the list in gray, with its store",
    (await waitFor(async () => /^Coffee.*Sam's Club/.test((await awayRow()).text))) &&
      (await awayRow()).gray &&
      !(await text(bob)).includes("not shown"),
    JSON.stringify(await awayRow()),
  );
  const rowsAs = (rows: string) =>
    bob.evaluate(
      rows =>
        localStorage.setItem(
          "list.theme",
          JSON.stringify({ ...JSON.parse(localStorage.getItem("list.theme") ?? "{}"), rows }),
        ),
      rows,
    );
  await rowsAs("compact");
  await click(bob, "All stores");
  await click(bob, "Aldi");
  check(
    "…and the compact list leaves it out, and counts it",
    await until(bob, s => !/\bCoffee\b/.test(s.split("Recently")[0]) && s.includes("1 item not shown")),
  );
  await rowsAs("spacious");
  // A store that doesn't have it: hidden there whatever the look, and nowhere else.
  const notSold = (store: string) =>
    ann.evaluate(store => {
      const chip = [...document.querySelectorAll<HTMLElement>(".not-sold button")].find(b => b.textContent === store);
      chip!.click();
    }, store);
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Not sold at"));
  await notSold("Aldi");
  await click(ann, "Done");
  await click(bob, "All stores");
  await click(bob, "Aldi");
  check(
    "an item marked as not sold at Aldi is hidden there, and counted",
    await until(bob, s => !/\bCoffee\b/.test(s.split("Recently")[0]) && s.includes("1 item not shown")),
  );
  await click(bob, "Walmart");
  check(
    "…and is gray at a store that is only another one",
    (await until(bob, s => s.includes("Coffee"))) && !!(await awayRow()).text,
  );
  await click(bob, "All stores");
  check("…and on the list with all stores", await until(bob, s => /\bCoffee\b/.test(s.split("Recently")[0])));
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Not sold at"));
  await ann.screenshot({ path: SHOTS + "m4-3-not-sold.png" });
  check(
    "the mark is no store to buy it at",
    !(await ann.evaluate(() => document.querySelector("[aria-label='Buy at Aldi'], [aria-label='Show Aldi']"))),
  );
  await notSold("Aldi");
  await click(ann, "Done");
  await click(bob, "Aldi");
  check("…and unmarked it is back, in gray", await waitFor(async () => /^Coffee/.test((await awayRow()).text)));
  await click(bob, "Sam's Club");
  check(
    "at Sam's Club, it shows, with its product's page a tap away",
    (await until(bob, s => s.includes("Coffee"))) &&
      (await bob.waitForSelector('a.edit[aria-label="Open Member\'s Mark Coffee, 40 oz"]').then(
        () => true,
        () => false,
      )),
  );
  await bob.screenshot({ path: SHOTS + "m4-3-store.png" });

  check("the expected price shows on the list", await until(bob, s => /Coffee[^$]*\$12\.48/.test(s)));

  // Check off at Sam's Club; the shelf price differs, so override it
  await click(bob, "Shop");
  await bob.waitForSelector(".tripbar");
  await bob.evaluate(() =>
    ([...document.querySelectorAll(".check")].find(b => b.textContent?.includes("Coffee")) as HTMLElement).click(),
  );
  check(
    "a check-off at the store takes the store's price as paid",
    await until(ann, s => /Coffee\s*dark roast\s*Sam's Club\s*\$12\.48/.test(s)),
  );
  await edit(bob, "Coffee");
  await until(bob, s => s.includes("Paid at Sam's Club"));
  await bob.click("input[aria-label=Price]", { clickCount: 3 });
  await bob.type("input[aria-label=Price]", "11.48");
  await click(bob, "Done");
  check(
    "an in-store price overrides the online one, on the other phone",
    await until(ann, s => /Sam's Club\s*\$11\.48/.test(s)),
  );
  await click(bob, "Done shopping");
  await bob.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      b => b.textContent === "End trip" && !(b as HTMLButtonElement).disabled,
    ),
  );
  await click(bob, "End trip");
  await until(bob, s => s.includes("Recently bought"));
  await click(ann, "Clear");
  await until(bob, s => !s.includes("Recently bought"));
  await add(bob, "Coffee");
  check(
    "the price paid became Sam's Club's price for next time",
    await until(bob, s => /Coffee\s*[^$]{0,40}\$11\.48/.test(s)),
  );
  await edit(bob, "Coffee");
  await until(bob, s => s.includes("Buy at"));
  check(
    "the sheet shows it in Sam's Club's price field",
    (await bob.$eval(`input[aria-label="Price at Sam's Club"]`, e => (e as HTMLInputElement).value)) === "11.48",
  );
  check("…and no general price field for an open item", (await bob.$("input[aria-label=Price]")) === null);
  await show(bob, "Walmart");
  await sleep(100);
  await bob.type(`input[aria-label="Price at Walmart"]`, "10.97");
  await bob.screenshot({ path: SHOTS + "m4-7-price-sheet.png" });
  await click(bob, "Done");
  await click(ann, "All stores");
  const cheapOk = await until(ann, s => /Coffee\s*Walmart[^$]*\$10\.97/.test(s));
  check(
    "Walmart's separate price shows as the cheapest, with no store picked",
    cheapOk,
    JSON.stringify((await text(ann)).match(/Coffee[^]{0,120}/)?.[0]),
  );
  check("…while at Sam's Club it is still $11.48", await until(bob, s => /Coffee\s*[^$]{0,40}\$11\.48/.test(s)));

  // Best value: Walmart's 24 oz at $10.97 is cheaper, but Sam's Club's 40 oz at $11.48 is better value
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  await ann.type(`input[aria-label="Size at Walmart"]`, "24 oz");
  await click(ann, "Done");
  await ann.click("button[aria-label='View options']");
  check(
    "View offers the price comparison once offers have sizes, on Lowest price",
    (await until(ann, s => s.includes("Compare prices") && s.includes("Best value"))) &&
      (await ann.evaluate(() =>
        [...document.querySelectorAll("button[aria-pressed=true]")].some(b => b.textContent === "Lowest price"),
      )),
  );
  await click(ann, "Done");
  check("Lowest price shows Walmart's 24 oz", await until(ann, s => /Coffee\s*Walmart · 24 oz[^$]*\$10\.97/.test(s)));
  await view(ann, "Best value");
  check(
    "Best value shows Sam's Club's 40 oz, per ounce, and not the product",
    await until(ann, s => /Coffee\s*Sam's Club · 40 oz · 29¢\/oz\s*\$11\.48/.test(s)),
    JSON.stringify((await text(ann)).match(/Coffee[^]{0,140}/)?.[0]),
  );
  await ann.screenshot({ path: SHOTS + "m4-10-value.png" });

  // A second size at one store; a bare number takes the item's unit
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e =>
      e.querySelector("button")?.textContent?.includes("Walmart"),
    );
    (
      [...li!.querySelectorAll("button")].find(b =>
        b.getAttribute("aria-label")?.includes("another size"),
      ) as HTMLElement
    ).click();
  });
  await ann.waitForSelector(`input[aria-label="Size for another size at Walmart"]`);
  await ann.type(`input[aria-label="Size for another size at Walmart"]`, "48");
  await ann.type(`input[aria-label="Price for another size at Walmart"]`, "15.48");
  await ann.screenshot({ path: SHOTS + "m4-11-sizes.png" });
  await click(ann, "Done");
  check(
    "Sam's Club's 40 oz stays the best value over 48 oz at $15.48",
    await until(ann, s => /Coffee\s*Sam's Club · 40 oz · 29¢\/oz\s*\$11\.48/.test(s)),
  );
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  check(
    "the bare 48 took the item's unit: 48 oz, 32¢/oz",
    (await ann.$$eval(".offer-size", els => els.some(e => (e as HTMLInputElement).value === "48 oz"))) &&
      (await text(ann)).includes("32¢/oz"),
  );
  await click(ann, "Done");
  await view(ann, "Lowest price");
  await bob.screenshot({ path: SHOTS + "m4-4-price.png" });

  // Units: typed in the add box, and set in the sheet
  await add(ann, "2 lb chicken");
  check('"2 lb chicken" shows as Chicken 2 lb on the other phone', await until(bob, s => /Chicken\s*2 lb/.test(s)));
  await edit(ann, "Bananas");
  await until(ann, s => s.includes("Quantity"));
  await ann.type("input[aria-label=Unit]", "bunch");
  await click(ann, "Done");
  check("a unit set in the sheet shows on the other phone", await until(bob, s => /Bananas\s*1 bunch/.test(s)));

  // "lbs" typed in the sheet
  await edit(ann, "Gizmo");
  await until(ann, s => s.includes("Quantity"));
  await ann.type("input[aria-label=Unit]", "lbs");
  await click(ann, "Done");
  check(
    '"lbs" in the sheet reads 1 lb on the list',
    (await until(bob, s => /Gizmo\s*1 lb/.test(s))) && !(await text(bob)).includes("lbss"),
  );

  // Assigning stores to an item
  await click(bob, "All stores");
  const coffee = () =>
    bob.evaluate(() =>
      (
        (
          [...document.querySelectorAll("section.group .name")].find(e => e.textContent?.startsWith("Coffee")) as
            HTMLElement | undefined
        )?.innerText ?? ""
      ).replace(/\s+/g, " "),
    );
  check(
    "an item names one store, the one with the best price, and leaves its product to the sheet",
    (await until(bob, s => /Coffee\s*Walmart[^$]*\$10\.97/.test(s))) &&
      !/Sam's Club|Member's Mark/.test(await coffee()),
    await coffee(),
  );
  await edit(ann, "Milk");
  await until(ann, s => s.includes("Buy at"));
  await show(ann, "Aldi");
  await sleep(100);
  await ann.click("button[aria-label='Buy at Aldi']");
  await click(ann, "Done");
  const milkNote = () =>
    bob.evaluate(
      () =>
        [...document.querySelectorAll("section.group .name")]
          .find(e => e.textContent?.startsWith("Milk"))
          ?.querySelector(".note.price")?.textContent ?? "",
    );
  const waitNote = async (want: string) => {
    for (let i = 0; i < 50; i++) {
      if ((await milkNote()) === want) return true;
      await sleep(100);
    }
    return false;
  };
  check("an item assigned to one store shows that store", await waitNote("Aldi"), await milkNote());
  await bob.screenshot({ path: SHOTS + "m4-8-assigned.png" });
  await click(bob, "Walmart");
  check(
    "…and is gray at other stores",
    await waitFor(() =>
      bob.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".row.away")].some(r => /^Milk[^]*Aldi/.test(r.innerText.trim())),
      ),
    ),
  );
  await edit(ann, "Milk");
  await until(ann, s => s.includes("Buy at"));
  await show(ann, "Walmart");
  await sleep(100);
  await ann.click("button[aria-label='Buy at Walmart']");
  await click(ann, "Done");
  check("with a second store it shows at both", await until(bob, s => /\bMilk\b/.test(s)));
  await click(bob, "All stores");
  check("…and the row names no single store", await waitNote(""), await milkNote());

  // Pasting a product link by hand
  await edit(ann, "Bananas");
  await until(ann, s => s.includes("Buy at"));
  await show(ann, "Walmart");
  await sleep(100);
  await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e =>
      e.querySelector("button")?.textContent?.includes("Walmart"),
    );
    ([...li!.querySelectorAll("button")].find(b => b.textContent === "Paste link") as HTMLElement).click();
  });
  await ann.waitForSelector("input[aria-label='Product link at Walmart']");
  await ann.type(
    "input[aria-label='Product link at Walmart']",
    "https://www.walmart.com/ip/Fresh-Banana-Fruit-Each/44390948",
  );
  check(
    "a pasted link fills in the product name",
    (await ann.$eval("input[aria-label='Product name']", e => (e as HTMLInputElement).value)) ===
      "Fresh Banana Fruit Each",
  );
  await ann.screenshot({ path: SHOTS + "m4-9-paste.png" });
  await click(ann, "Save link");
  check("…and saves it as the product at that store", await until(ann, s => s.includes("Fresh Banana Fruit Each")));
  await ann.evaluate(() => {
    const a = document.querySelector(".storeopt a.product-link") as HTMLAnchorElement;
    a.addEventListener("click", e => e.preventDefault(), { once: true });
    a.click();
  });
  await click(ann, "Done");
  check(
    "the other phone shows the store, and has the product's page",
    (await until(bob, s => /Bananas\n+1 bunch · Walmart\n/.test(s) && !s.includes("Fresh Banana"))) &&
      !!(await bob.$("a.edit[aria-label='Open Fresh Banana Fruit Each']")),
    ((await text(bob)).match(/Bananas[^]{0,60}/) ?? [""])[0],
  );
  await leaveAndReturn(ann);
  check(
    "back from a product's page, it asks that product's price",
    await until(ann, s => s.includes("Price at Walmart for Fresh Banana Fruit Each?")),
  );
  await ann.type("input[aria-label='Price at Walmart for Bananas']", "0.27");
  await click(ann, "Save");
  check(
    "…and the price saved shows on the other phone",
    (await until(bob, s => s.includes("$0.27"))) && (await until(ann, s => !s.includes("Fresh Banana Fruit Each?"))),
  );
  // Back from a product's page with the item's sheet open, the cursor is in that product's price field.
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e => e.textContent?.includes("Sam's Club"))!;
    const a = li.querySelector("a.product-link") as HTMLAnchorElement;
    a.addEventListener("click", e => e.preventDefault(), { once: true });
    a.click();
  });
  await leaveAndReturn(ann);
  check(
    "back from a product's page with the sheet open, that product's price field takes the cursor",
    (await waitFor(
      async () =>
        await ann.evaluate(() => {
          const el = document.activeElement as HTMLInputElement | null;
          return (
            !!el?.classList.contains("store-price") && !!el.closest(".storeopt")?.textContent?.includes("Sam's Club")
          );
        }),
    )) && !(await ann.$(".ask-price")),
  );
  await click(ann, "Done");

  // Adding a store from the store row
  await bob.click("button[aria-label='Add a store']");
  await until(bob, s => s.includes("Add a store"));
  await bob.type("input[aria-label='Store name']", "Corner Market");
  await click(bob, "Add");
  check(
    "the ＋ in the store row adds a store, and stays for another",
    await until(bob, s => s.includes("Added Corner Market.")),
  );
  check("…on both phones", await until(ann, s => s.includes("Corner Market")));

  // A product's link pasted where items are added, in the popup of the +
  const paste = async (link: string) => {
    await ann.evaluate(() => scrollTo(0, 0));
    await ann.click("button.fab");
    await ann.waitForSelector(".sheet input[aria-label='Add an item']");
    await ann.evaluate(l => {
      const el = document.querySelector<HTMLInputElement>(".sheet input[aria-label='Add an item']")!;
      el.focus();
      document.execCommand("insertText", false, l);
    }, link);
  };
  const itsName = () => ann.$eval(".sheet .paste input", e => (e as HTMLInputElement).value).catch(() => "");
  await paste("https://www.walmart.com/ip/Great-Value-Rolled-Oats-42-oz/10315394?from=" + "x".repeat(200));
  check(
    "a product's link in the + names the item",
    await waitFor(async () => (await itsName()) === "Great Value Rolled Oats"),
    await itsName(),
  );
  check("…and says its store", await until(ann, s => s.includes("Buy at Walmart")));
  await ann.screenshot({ path: SHOTS + "m4-10-paste-add.png" });
  await ann.keyboard.press("Enter");
  check(
    "…Enter adds it with its store, and the popup closes",
    (await waitFor(async () => !(await ann.$(".sheet")))) &&
      (await until(bob, s => /Great Value Rolled Oats/.test(s))) &&
      (await waitFor(() => bob.$("a[aria-label='Open Great Value Rolled Oats 42 oz']").then(x => !!x))),
  );
  pageAsked = "";
  await paste("https://a.co/d/3xYz9");
  check(
    "a short link gets its name from its page",
    await waitFor(async () => (await itsName()) === "Member's Mark Classic Coffee"),
    await itsName(),
  );
  check("…and its store", await until(ann, s => s.includes("Buy at Amazon")));
  check("…and an item the household has is suggested", await click(ann, "Coffee", ".sheet .chip"));
  await ann.screenshot({ path: SHOTS + "m4-11-paste-short.png" });
  await click(ann, "Add", ".sheet .paste button");
  check("…which gets the product and its store", await until(bob, s => s.includes("Amazon")));
  check(
    "…and is not there twice",
    await ann.evaluate(() => (document.body.innerText.match(/^Coffee$/gm) ?? []).length <= 1),
  );
  await edit(ann, "Coffee");
  await until(ann, s => s.includes("Buy at"));
  await show(ann, "Amazon");
  check(
    "…with the price on its page",
    (await until(ann, s => s.includes("Member's Mark Classic Coffee, 40 oz."))) &&
      (await waitFor(() =>
        ann.evaluate(() =>
          [...document.querySelectorAll<HTMLInputElement>("input.store-price")].some(i => i.value === "12.48"),
        ),
      )),
  );
  await click(ann, "Done");
  // A size with a unit that is neither a weight nor a count
  await edit(ann, "Great Value Rolled Oats");
  await until(ann, s => s.includes("Buy at"));
  const typeSize = async (s: string) => {
    await ann.click("input[aria-label='Size at Walmart']", { clickCount: 3 });
    await ann.keyboard.type(s);
    await ann.keyboard.press("Enter");
  };
  const sizeNow = () => ann.$eval("input[aria-label='Size at Walmart']", e => (e as HTMLInputElement).value);
  await typeSize("big");
  check("a size that can't be read says so", await until(ann, s => s.includes("Enter a size such as 64 oz or 3 ft.")));
  await ann.screenshot({ path: SHOTS + "m4-10-unread.png" });
  await typeSize("3 feet");
  check(
    "…and 3 feet can",
    (await waitFor(async () => (await sizeNow()) === "3 ft")) && !(await text(ann)).includes("Enter a size"),
    await sizeNow(),
  );
  await click(ann, "Done");
  // A link with only the product's number, at a store whose pages turn tools away
  pageAsked = "";
  await paste("https://www.walmart.com/ip/730623278");
  check(
    "a link with only a number gets its name from a search",
    await waitFor(async () => (await itsName()) === "onn 3ft Micro-USB to USB Charging Cable"),
    await itsName(),
  );
  check("…for the number at that store", asked === "730623278 site:walmart.com" && !pageAsked, asked + pageAsked);
  await ann.screenshot({ path: SHOTS + "m4-12-paste-number.png" });
  await click(ann, "Add", ".sheet .paste button");
  await until(ann, s => s.includes("onn 3ft Micro-USB"));
  await edit(ann, "onn 3ft Micro-USB to USB Charging Cable");
  await until(ann, s => s.includes("Buy at"));
  const cableOffer = () =>
    ann.evaluate(() => {
      const li = [...document.querySelectorAll(".storeopt")].find(e => e.textContent?.includes("Walmart"))!;
      return [...li.querySelectorAll<HTMLInputElement>(".offer input")].map(i => i.value).join("|");
    });
  check("…with its price", await waitFor(async () => /4\.88/.test(await cableOffer())), await cableOffer());
  await click(ann, "Done");
  // The same link under an item that is there
  await edit(ann, "Great Value Rolled Oats");
  await until(ann, s => s.includes("Buy at"));
  await ann.evaluate(() => {
    const li = [...document.querySelectorAll(".storeopt")].find(e => e.textContent?.includes("Walmart"))!;
    [...li.querySelectorAll("button")].find(b => b.textContent === "Paste link")!.click();
  });
  await ann.waitForSelector("input[aria-label='Product link at Walmart']");
  await ann.type("input[aria-label='Product link at Walmart']", "https://www.walmart.com/ip/730623278");
  const productName = () =>
    ann.$eval("input[aria-label='Product name']", e => (e as HTMLInputElement).value).catch(() => "");
  check(
    "…and names the product under an item too",
    await waitFor(async () => (await productName()) === "onn 3ft Micro-USB to USB Charging Cable, Black"),
    await productName(),
  );
  await click(ann, "Done");
  await paste("https://www.target.com/p/-/A-730623278");
  check(
    "a store the household doesn't have is to be added",
    await until(ann, s => s.includes("Target will be added to your stores.")),
  );
  check(
    "…and a product at another store with the same number isn't this one",
    (await until(ann, s => s.includes("Target will be added"))) && (await itsName()) !== "Other Cable",
  );
  await click(ann, "Done");
  await until(ann, s => !s.includes("Add to Groceries"));
  await paste("http://shop.example/milk");
  check(
    "a link that can't be used says so, and is not added",
    await until(ann, s => s.includes("That isn't an https link.")),
  );
  await click(ann, "Done");
  await bob.screenshot({ path: SHOTS + "m4-6-units.png" });
  await click(bob, "Sam's Club");

  // Aisle order for a store
  await menu(bob, "Stores");
  await until(bob, s => s.includes("Aisle order"));
  await bob.select(
    "select[aria-label='Aisle order for']",
    await bob.evaluate(() =>
      [...document.querySelectorAll("select[aria-label='Aisle order for'] option")]
        .find(o => o.textContent === "Sam's Club")!
        .getAttribute("value")!,
    ),
  );
  await bob.focus("button[aria-label='Move Pantry']");
  for (let i = 0; i < 7; i++) {
    await bob.keyboard.press("ArrowUp");
    await sleep(60);
  }
  // The section's icon, beside its name there: picked by one, and on the other's list too
  const headed = (p: Page) =>
    p.evaluate(
      () =>
        [...document.querySelectorAll("section.group")]
          .find(g => g.querySelector("h3")?.textContent === "Pantry")
          ?.querySelector(".sec-icon path")
          ?.getAttribute("d") ?? "",
    );
  const jar = await headed(ann);
  await bob.click("button[aria-label='Icon for Pantry']");
  await bob.waitForSelector(".icon-choices");
  const choices = await bob.$$eval(".icon-choices button", bs =>
    bs.map(b => [b.getAttribute("aria-label")!, b.getAttribute("aria-pressed")!]),
  );
  check(
    "a section's icons are offered by name, with the one it has marked",
    choices.length > 30 &&
      new Set(choices.map(c => c[0])).size === choices.length &&
      choices.filter(c => c[1] === "true").join() === "Jar,true",
    JSON.stringify(choices),
  );
  check(
    "…and a check mark on that one alone",
    (await bob.$$eval(".icon-choices .icon-chosen", es => es.map(e => e.parentElement!.ariaLabel).join())) === "Jar",
  );
  await bob.click(".icon-choices button[aria-label='Star']");
  check("…a pick closes them", (await until(bob, () => true)) && !(await bob.$(".icon-choices")));
  await click(bob, "Done");
  let star = "";
  for (let i = 0; i < 80 && (star === "" || star === jar); i++) {
    await sleep(100);
    star = await headed(ann);
  }
  check("…and it is on the other phone's list", !!jar && !!star && star !== jar && star === (await headed(bob)));
  const firstSection = () => bob.evaluate(() => document.querySelector("section.group h3")?.textContent);
  check(
    "a store's aisle order puts Pantry first there",
    await (async () => {
      for (let i = 0; i < 40; i++) {
        if ((await firstSection()) === "Pantry") return true;
        await sleep(100);
      }
      return false;
    })(),
    String(await firstSection()),
  );
  await bob.screenshot({ path: SHOTS + "m4-5-order.png" });
  // A paper receipt. The household is encrypted: the photo goes to the server only after a yes, which gives its rows
  // back; here there is no reader for the phone.
  paper = [
    ["WALMART"],
    ["GV MLK 1GAL 007874235186", "3.48 F"],
    ["BANANAS", "1.34 F"],
    ["2.31 lb @ 0.58/lb"],
    ["BOUNTY 6 DBL RL", "11.97 X"],
    ["GV BLK BEANS", "1.01 F"],
    ["SUBTOTAL", "17.80"],
    ["TOTAL", "18.32"],
    ["12/18/26"],
  ];
  const yes = async () => {
    check(
      "the photo waits for a yes",
      await until(ann, s => /couldn't read the photo\. Send it to the server\?/.test(s), 15000),
      (await text(ann)).slice(-300),
    );
    await click(ann, "Send");
  };
  await click(ann, "All stores");
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll("button")].find(b =>
        ["Scan receipt", "Scan receipt"].includes(b.textContent?.trim() ?? ""),
      ) as HTMLElement
    ).click(),
  );
  await unshared(ann);
  await ann.waitForSelector("input[aria-label='Receipt photo']");
  await (await ann.$("input[aria-label='Receipt photo']"))!.uploadFile(
    fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)),
  );
  const seen0 = photosSeen;
  await sleep(500);
  await yes();
  check("…and not before", photosSeen === seen0 || photosSeen === seen0 + 1);
  const itemOf = (label: string) =>
    ann.$eval(`[aria-label^="Item for ${label}:"] span`, e => e.textContent).catch(() => null);
  const pickItem = async (label: string, what: string, search = "") => {
    await ann.evaluate(l => (document.querySelector(`[aria-label^="Item for ${l}:"]`) as HTMLElement).click(), label);
    await sleep(200);
    if (search) {
      await ann.focus("input[aria-label='Search your items']");
      await ann.keyboard.type(search);
      await sleep(150);
    }
    await ann.evaluate(w => {
      const top = [...document.querySelectorAll(".sheet")].pop()!;
      ([...top.querySelectorAll("button")].find(b => b.textContent === w) as HTMLElement).click();
    }, what);
    await sleep(200);
  };
  check(
    "a photo is read and its lines shown for review",
    (await until(ann, s => /Read as walmart/i.test(s) && s.includes("BOUNTY 6 DBL RL"), 20000)) &&
      (await waitFor(
        async () =>
          (await ann.$eval("input[aria-label='Name of Bounty 6 dbl rl']", e => (e as HTMLInputElement).value)) ===
          "Paper towels",
      )),
    (await text(ann)).slice(-600),
  );
  check("no language model was asked", !llmPrompt && !linesAsked.length);
  check(
    "the store is guessed from the receipt",
    (await ann.$eval(
      "select[aria-label='Receipt store']",
      e => (e as HTMLSelectElement).selectedOptions[0].textContent,
    )) === "Walmart",
  );
  check(
    "lines that add up to the subtotal show no warning",
    !(await text(ann)).includes("Check for missing or misread lines"),
  );
  check("a matched line picks the list's item", await waitFor(async () => (await itemOf("Gv mlk 1gal")) === "Milk"));
  check("an unmatched line is added as bought", (await itemOf("Bounty 6 dbl rl")) === "New product");
  const field = (label: string) =>
    ann.$eval(`[aria-label="${label}"]`, e => (e as HTMLInputElement).value).catch(() => null);
  check(
    "weighed food has its weight, the price of a pound, and what it came to",
    (await field("Weight of Bananas, lb")) === "2.31" &&
      (await field("Unit price of Bananas, per lb")) === "0.58" &&
      (await text(ann)).includes("$1.34 total"),
    `${await field("Weight of Bananas, lb")} ${await field("Unit price of Bananas, per lb")}`,
  );
  await pickItem("Gv blk beans", "Ignore");
  await ann.screenshot({ path: SHOTS + "m5-1-receipt.png" });
  await ann.evaluate(() =>
    (document.querySelector("[aria-label^='Item for Bounty 6 dbl rl:']") as HTMLElement).click(),
  );
  await sleep(200);
  const opts = await ann.$$eval(".sheet", els => (els[els.length - 1] as HTMLElement).innerText);
  check(
    "each line can be any of the list's items, a new product, or ignored",
    ["Milk", "New product", "Ignore"].every(o => opts.includes(o)),
    opts,
  );
  await ann.goBack();
  await sleep(200);
  check("an ignored line is shown crossed out", !!(await ann.$("li.receipt-line.ignored")));
  await click(ann, "Confirm");
  check(
    "applying reports what it did",
    await until(ann, s => s.includes("2 items marked bought at Walmart, 1 added, with prices and sizes")),
    (await text(ann)).slice(-500),
  );
  await click(ann, "Done");
  check(
    "matched items are bought at Walmart with the price paid, on the other phone",
    await until(
      bob,
      s => /Milk[\s\S]{0,40}Walmart\s*\$3\.48/.test(s) && /Bananas[\s\S]{0,60}Walmart\s*\$1\.34/.test(s),
    ),
  );
  check(
    "the unmatched line is a new bought item",
    await until(bob, s => /Paper towels[\s\S]{0,40}Walmart\s*\$11\.97/.test(s)),
  );
  check("a skipped line adds nothing", !(await text(bob)).includes("Black beans"));

  // The usual way: everything can be put right
  await ann.type("input[aria-label='Add an item']", "Mushrooms");
  await ann.keyboard.press("Enter");
  await sleep(300);
  paper = [
    ["WALMART"],
    ["5100 MUSHRMS 8OZ", "2.48 N"],
    ["5200 SPRKL WTR LIME", "7.96 N"],
    ["2 x 3.98"],
    ["9000 BOTTLE DEPOSIT", "0.20 N"],
    ["5300 KTCHN TIMER", "9.97 X"],
    ["SUBTOTAL", "20.61"],
    ["TAX 1 5.00 %", "0.63"],
    ["TOTAL", "21.24"],
    ["12/21/26"],
  ];
  const scan = async () => {
    await ann.evaluate(() =>
      (
        [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === "Scan receipt") as HTMLElement
      ).click(),
    );
    await unshared(ann);
    await ann.waitForSelector("input[aria-label='Receipt photo']");
    await (await ann.$("input[aria-label='Receipt photo']"))!.uploadFile(
      fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)),
    );
    if (await until(ann, s => /Send it to the server\?/.test(s), 15000)) await click(ann, "Send");
  };
  const val = (label: string) =>
    label.startsWith("Item for ")
      ? itemOf(label.slice(9))
      : ann.$eval(`[aria-label="${label}"]`, e => (e as HTMLInputElement).value).catch(() => null);
  const put = async (label: string, v: string) => {
    await ann.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await ann.focus(`[aria-label="${label}"]`);
    await ann.evaluate(() => (document.activeElement as HTMLInputElement).select());
    await ann.keyboard.type(v);
  };
  const lineNames = () => ann.$$eval(".receipt-pick", els => els.map(e => e.getAttribute("aria-label")!.split(":")[0]));
  let t = Date.now();
  await scan();
  check("the lines are read", await until(ann, s => s.includes("SPRKL WTR LIME"), 8000), `${Date.now() - t} ms`);
  check(
    "…with what was paid: the items, the tax, and the total",
    (await text(ann)).includes("Total $21.24") && (await text(ann)).includes("Items $20.61 + tax $0.63"),
    (await text(ann)).slice(-300),
  );
  check(
    "…two at $3.98 as two, a deposit ignored",
    (await val("Quantity of Sprkl wtr lime")) === "2" &&
      (await val("Unit price of Sprkl wtr lime")) === "3.98" &&
      /unit price/i.test(await text(ann)) &&
      (await text(ann)).includes("$7.96 total") &&
      (await val("Item for Bottle deposit")) === "Ignore",
    JSON.stringify(await lineNames()),
  );
  const inSheet = () => ann.$$eval(".sheet h2 button, .sheet .foot button", els => els.map(e => e.textContent).join());
  check(
    "Hide and Cancel are apart, and there from the start",
    (await inSheet()) === "Hide,Cancel,Confirm",
    await inSheet(),
  );
  await put("Name of Ktchn timer", "Egg timer");
  check(
    "lines have the item or the name their words say",
    await waitFor(
      async () =>
        (await val("Item for Mushrms 8oz")) === "Mushrooms" &&
        (await val("Name of Sprkl wtr lime")) === "Sparkling water limes",
    ),
    JSON.stringify(await lineNames()),
  );
  check("…and a name written by hand stays", (await val("Name of Ktchn timer")) === "Egg timer");
  await put("Quantity of Sprkl wtr lime", "4");
  check(
    "a changed quantity changes the price of one, and not what was paid",
    (await waitFor(async () => (await val("Unit price of Sprkl wtr lime")) === "1.99")) &&
      (await text(ann)).includes("$7.96 total") &&
      (await text(ann)).includes("Total $21.24"),
    String(await val("Unit price of Sprkl wtr lime")),
  );
  await put("Quantity of Sprkl wtr lime", "2");
  await put("Unit price of Sprkl wtr lime", "4.98");
  check(
    "a changed unit price changes the sums, which then say what is off",
    await until(
      ann,
      s => s.includes("Total $23.24") && s.includes("Lines add up to $22.61. The receipt's subtotal is $20.61"),
    ),
    (await text(ann)).slice(0, 500),
  );
  await put("Unit price of Sprkl wtr lime", "3.98");
  check(
    "…until it is what the receipt says again",
    await until(ann, s => s.includes("$7.96 total") && s.includes("Total $21.24") && !s.includes("Lines add up to")),
  );
  await ann.screenshot({ path: SHOTS + "m5-2-review.png" });
  await audit(ann, "accessibility of a receipt's review", check);
  await ann.emulateMediaFeatures([]);
  await click(ann, "Cancel");
  check(
    "Cancel asks before it throws away changes made by hand",
    await until(ann, s => s.includes("Discard this receipt?")),
  );
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll("[role=alertdialog] button")].find(b => b.textContent === "Discard") as HTMLElement
    ).click(),
  );
  await sleep(400);
  check(
    "…and nothing of it is saved",
    !(await ann.$(".sheet")) &&
      !/Sparkling water|Egg timer/.test(await text(bob)) &&
      (await until(bob, s => /Mushrooms/.test(s.split("Recently")[0]))),
  );
  // It goes on while the app is used for something else, or closed
  let letOcr = () => {};
  const holdOcr = () => {
    ocrMay = new Promise<void>(r => {
      letOcr = r;
    });
  };
  const note = () =>
    ann.$eval(".scan-note", e => (e as HTMLElement).innerText.replace(/\s+/g, " ").trim()).catch(() => "");
  const noteSays = (re: RegExp, ms = 9000) => waitFor(async () => re.test(await note()), ms);
  const goTo = (l: string) =>
    ann.evaluate(
      l =>
        (
          [...document.querySelectorAll(".bottombar button")].find(b => b.textContent?.trim() === l) as HTMLElement
        ).click(),
      l,
    );
  const review = async () => {
    await ann.evaluate(() => (document.querySelector(".scan-note button") as HTMLElement).click());
    await sleep(300);
  };
  holdOcr();
  await scan();
  await until(ann, s => s.includes("Reading the receipt…"));
  check(
    "while it reads there is a way to cancel it, and it says it goes on",
    (await text(ann)).includes("You can hide this or close the app. It will continue.") &&
      !!(await ann.$("button[aria-label='Cancel the scan']")),
  );
  await click(ann, "Hide");
  await sleep(300);
  check(
    "hidden, it goes on in a line at the top",
    !(await ann.$(".sheet")) && /^Reading receipt… Show$/.test(await note()),
    await note(),
  );
  await ann.type("input[aria-label='Add an item']", "Cocoa");
  await ann.keyboard.press("Enter");
  check("…while the list works as ever", await until(bob, s => s.includes("Cocoa")));
  await goTo("Meals");
  await until(ann, s => s.includes("This week"));
  const onMeals = await note();
  await goTo("Recipes");
  await sleep(300);
  check(
    "…and on every tab",
    /Reading receipt/.test(onMeals) && /Reading receipt/.test(await note()),
    `${onMeals} / ${await note()}`,
  );
  letOcr();
  check(
    "it says when it is ready, with what was paid",
    await noteSays(/^Walmart receipt ready 4 lines, \$21\.24 Review$/i),
    await note(),
  );
  await review();
  await put("Name of Ktchn timer", "Egg timer");
  await put("Quantity of Sprkl wtr lime", "4");
  await ann.goBack();
  await sleep(300);
  check("Back only hides it", !(await ann.$(".sheet")) && /ready/.test(await note()));
  await sleep(300);
  await ann.reload();
  await until(ann, s => s.includes("ready"), 10000);
  check("after closing the app it is still there", /Walmart receipt ready/i.test(await note()), await note());
  await goTo("Plan");
  await review();
  check(
    "…with what was changed",
    await waitFor(
      async () =>
        (await val("Name of Ktchn timer")) === "Egg timer" &&
        (await val("Quantity of Sprkl wtr lime")) === "4" &&
        (await val("Item for Mushrms 8oz")) === "Mushrooms",
    ),
    JSON.stringify([await val("Name of Ktchn timer"), await val("Quantity of Sprkl wtr lime"), await lineNames()]),
  );
  await click(ann, "Cancel");
  await until(ann, s => s.includes("Discard this receipt?"));
  await ann.evaluate(() =>
    (
      [...document.querySelectorAll("[role=alertdialog] button")].find(b => b.textContent === "Discard") as HTMLElement
    ).click(),
  );
  await sleep(400);
  await ann.reload();
  await until(ann, s => s.includes("Groceries"));
  await sleep(600);
  check("a cancelled one is gone for good", !(await note()));

  // Closed while it reads: the server finishes with nobody watching
  holdOcr();
  await scan();
  await until(ann, s => s.includes("Reading the receipt…"));
  await sleep(500);
  const before1 = photosSeen;
  await ann.goto("about:blank");
  letOcr();
  await sleep(2500);
  await ann.goto(APP);
  check(
    "closed while it reads, it is ready on coming back, all of it",
    (await noteSays(/^Walmart receipt ready/i, 6000)) &&
      (await (async () => {
        await review();
        return waitFor(async () => (await val("Name of Sprkl wtr lime")) === "Sparkling water limes");
      })()),
    await note(),
  );
  check("…read once, not sent again", photosSeen === before1, `${photosSeen - before1} more`);
  await click(ann, "Cancel");
  await sleep(400);
  check("an untouched one is cancelled without a question", !(await ann.$(".sheet")) && !(await note()));

  // The server restarts in the middle: the phone still has the photo
  holdOcr();
  await scan();
  await until(ann, s => s.includes("Reading the receipt…"));
  await sleep(700);
  await click(ann, "Hide");
  gw.kill();
  await sleep(500);
  letOcr();
  ocrMay = Promise.resolve();
  gw = startGateway();
  await served();
  check("a server that restarts gets the photo again", await noteSays(/^Walmart receipt ready/i, 45000), await note());
  await review();
  await click(ann, "Cancel");
  await sleep(300);

  // No signal
  await ann.setOfflineMode(true);
  await scan();
  check(
    "with no signal it waits, and says for what",
    await until(ann, s => s.includes("Waiting for a connection. The receipt will be read automatically."), 8000),
    (await text(ann)).slice(-300),
  );
  await click(ann, "Hide");
  check("…at the top of the list too", await noteSays(/^Receipt waiting for a connection Show$/), await note());
  await ann.setOfflineMode(false);
  await ann.evaluate(() => window.dispatchEvent(new Event("online")));
  check("…and is sent with signal", await noteSays(/^Walmart receipt ready/i, 25000), await note());
  await review();
  await click(ann, "Cancel");
  await sleep(300);

  // The app open twice: one of them reads, both show it, and ending it in one ends it in both
  const twin = await ann.browserContext().newPage();
  await twin.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await twin.goto(APP);
  await until(twin, s => s.includes("Groceries"));
  const before2 = photosSeen;
  await ann.bringToFront();
  await scan();
  await until(ann, s => s.includes("SPRKL WTR LIME"));
  await click(ann, "Hide");
  check(
    "a second tab shows it too, read once",
    (await waitFor(async () =>
      /ready/.test(await twin.$eval(".scan-note", e => e.textContent ?? "").catch(() => "")),
    )) && photosSeen === before2 + 1,
    `${photosSeen - before2} sent`,
  );
  await review();
  await click(ann, "Cancel");
  check("…and it is gone there when it is ended here", await waitFor(async () => !(await twin.$(".scan-note"))));
  await twin.close();

  await scan();
  await until(ann, s => s.includes("SPRKL WTR LIME"));
  // Both at once: the first corrected name puts a note into the bar, which is taller from then on.
  const [bar, told] = await ann.evaluate(() => {
    const e = document.querySelector<HTMLInputElement>("[aria-label='Name of Ktchn timer']")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(e, "Egg timer");
    e.dispatchEvent(new Event("input", { bubbles: true }));
    const foot = [...document.querySelectorAll<HTMLElement>(".sheet .foot")].pop()!,
      now = [`${foot.offsetHeight}px`, foot.closest<HTMLElement>(".sheet")!.style.getPropertyValue("--foot")];
    (document.querySelector("button[aria-label='Add a line']") as HTMLElement).click();
    return now;
  });
  check("the sheet knows at once how tall its bar has become", bar === told, `${bar} ${told}`);
  await sleep(200);
  check(
    "a new line takes the cursor, clear of the bar at the bottom",
    await ann.evaluate(() => {
      const e = document.activeElement!,
        r = e.getBoundingClientRect();
      return (
        e.getAttribute("aria-label") === "Name of line 5" &&
        document.elementFromPoint(r.left + 20, r.top + r.height / 2) === e
      );
    }),
    await ann.evaluate(
      () =>
        document.activeElement?.getAttribute("aria-label") +
        " " +
        JSON.stringify(document.activeElement?.getBoundingClientRect()),
    ),
  );
  await put("Name of line 5", "Matches");
  await put("Unit price of line 5", "1.00");
  await put("Quantity of Sprkl wtr lime", "2");
  await put("Name of Sprkl wtr lime", "Seltzer");
  await click(ann, "Confirm");
  check(
    "Confirm says what it did",
    await until(ann, s => s.includes("marked bought at Walmart")),
    (await text(ann)).slice(0, 300),
  );
  await click(ann, "Done");
  await sleep(300);
  check("a confirmed one is gone from the top", !(await note()));
  check(
    "the names, quantities and prices put right are what is saved",
    await until(
      bob,
      s =>
        /Seltzer[\s\S]{0,30}Walmart\s*\$7\.96/.test(s) &&
        /Egg timer[\s\S]{0,30}Walmart\s*\$9\.97/.test(s) &&
        /Matches[\s\S]{0,30}Walmart\s*\$1\.00/.test(s),
    ),
    (await text(bob)).slice(-700),
  );
  check("…and no deposit", !/deposit/i.test(await text(bob)));

  // Lines nothing on the device can name: the server's language model, once the person says so
  paper = [
    ["WALMART"],
    ["BC SDNLY SL", "1.92 N"],
    ["ZWQK VRX", "4.10 N"],
    ["BANANAS", "1.10 N"],
    ["TEA DAND RT", "2.00 N"],
    ["SC TWIST UP 007874222682", "0.88 N"],
    ["SUBTOTAL", "10.00"],
    ["TOTAL", "10.00"],
    ["12/20/26"],
  ];
  const reads: { headers: Record<string, string>; body: string }[] = [],
    packs: { url: string; headers: Record<string, string> }[] = [],
    lists: { method: string; headers: Record<string, string> }[] = [];
  ann.on("request", r => {
    if (r.url().endsWith(WORDS_FILE)) lists.push({ method: r.method(), headers: r.headers() });
    else if (r.url().includes("/api/products/")) packs.push({ url: r.url(), headers: r.headers() });
    if (r.url().endsWith("/api/names/read")) reads.push({ headers: r.headers(), body: r.postData() ?? "" });
  });
  await scan();
  check(
    "a line nothing on the device can name is named by the server's model, without a question; a guess of its isn't taken",
    await waitFor(
      async () =>
        (await val("Name of Bc sdnly sl")) === "Suddenly salad" && (await val("Name of Zwqk vrx")) === "Zwqk vrx",
    ),
    JSON.stringify([await val("Name of Bc sdnly sl"), linesAsked, reads]),
  );
  check(
    "…with the printed text of those two, no sign-in, no price and no line it knew",
    reads.length === 1 &&
      !/authorization|cookie/.test(Object.keys(reads[0]!.headers).join()) &&
      !/BANANAS|TWIST|DAND|1\.92|10\.00/.test(reads[0]!.body) &&
      linesAsked.join() === "BC SDNLY SL,ZWQK VRX",
    JSON.stringify([reads, linesAsked]),
  );
  check(
    "a line that isn't in plain words is named by its number, from a pack of many: the number itself isn't sent",
    (await val("Name of Sc twist up")) === "Twist Up lemon lime soda" &&
      packs
        .map(p => new URL(p.url).pathname)
        .sort()
        .join() ===
        LIBRARIES.flatMap(l => keysOf("007874222682").map(k => `/api/products/${l}/${packOf(k)}.json`))
          .sort()
          .join() &&
      !/authorization|cookie/.test(packs.flatMap(p => Object.keys(p.headers)).join()),
    JSON.stringify([await val("Name of Sc twist up"), packs.map(p => p.url), (await text(ann)).slice(-500)]),
  );
  check(
    "a line that only the products explain is read on the device, by a list that it gets once and asks for with nothing",
    (await val("Name of Tea dand rt")) === "Tea dandelion root" &&
      lists.length <= 1 &&
      lists.every(l => l.method === "GET" && !/authorization|cookie/.test(Object.keys(l.headers).join())) &&
      (await ann.evaluate(async f => !!(await caches.match(f)), `/api/products/${WORDS_FILE}`)),
    JSON.stringify([await val("Name of Tea dand rt"), lists]),
  );
  await click(ann, "Cancel");
  await sleep(300);
  linesAsked.length = 0;
  await scan();
  check(
    "the next time the server has the names without its model",
    (await waitFor(async () => (await val("Name of Bc sdnly sl")) === "Suddenly salad")) &&
      reads.length === 2 &&
      !linesAsked.length,
    JSON.stringify([reads.length, linesAsked]),
  );
  await click(ann, "Cancel");
  await sleep(300);
  // A device from before 1.2.0 that never touched the setting had it off
  await ann.evaluate(() => localStorage.removeItem("list.mayName"));
  await ann.reload();
  await until(ann, s => s.includes("Groceries"));
  packs.length = 0;
  await scan();
  check(
    "a device that had it off before this version stays off: the printed words stay, and nothing is sent or looked up",
    (await waitFor(async () => (await val("Name of Bc sdnly sl")) === "Bc sdnly sl")) &&
      (await sleep(1000), reads.length === 2 && !packs.length) &&
      (await ann.evaluate(() => localStorage.getItem("list.mayName"))) === "false",
    JSON.stringify([await val("Name of Bc sdnly sl"), reads.length]),
  );
  await click(ann, "Cancel");
  await sleep(300);

  // Any item from History, and several lines for one item
  await ann.type("input[aria-label='Add an item']", "Pepper jack");
  await ann.keyboard.press("Enter");
  await sleep(300);
  await edit(ann, "Pepper jack");
  await until(ann, s => s.includes("Delete item"));
  await click(ann, "Delete item");
  await sleep(400);
  check(
    "two at $3.98 came to $7.96, on the other phone too",
    await until(bob, s => /Walmart\s*\$7\.96/.test(s)),
    (await text(bob)).slice(-600),
  );
  paper = [
    ["WALMART"],
    ["CHEESE SHREDS", "2.10 N"],
    ["SHARP SLICES", "2.20 N"],
    ["BULK SHREDS", "5.30 N"],
    ["VENDOR COUPON", "1.00-"],
    ["SUBTOTAL", "8.60"],
    ["TOTAL", "8.60"],
    ["12/22/26"],
  ];
  await scan();
  check(
    "a coupon for no line in particular is taken off the whole",
    await until(ann, s => /Total \$8\.60/.test(s) && s.includes("Items $9.60 - discounts $1.00")),
    (await text(ann)).slice(-400),
  );
  await until(ann, s => s.includes("BULK SHREDS"));
  const n1 = (await lineNames())[0]!.slice(9),
    n2 = (await lineNames())[1]!.slice(9),
    n3 = (await lineNames())[2]!.slice(9);
  await pickItem(n1, "Pepper jack", "pepper");
  check(
    "a line can be an item from History, found by typing",
    (await itemOf(n1)) === "Pepper jack" && (await text(ann)).includes("in History"),
    String(await itemOf(n1)),
  );
  await pickItem(n2, "Pepper jack");
  await pickItem(n3, "Pepper jack");
  await click(ann, "Confirm");
  check(
    "…and counts as an item bought",
    await until(ann, s => s.includes("marked bought at Walmart") && !s.includes("added")),
    (await text(ann)).slice(0, 300),
  );
  await click(ann, "Done");
  await sleep(300);
  check(
    "it is bought once, for what its lines came to together",
    await until(
      bob,
      s => (s.match(/Pepper jack/g) ?? []).length === 1 && /Pepper jack[\s\S]{0,30}Walmart\s*\$9\.60/.test(s),
    ),
    (await text(bob)).slice(-500),
  );
  await edit(bob, "Pepper jack");
  await until(bob, s => s.includes("Buy at"));
  await sleep(300);
  const offersOf = () =>
    bob.$$eval(".offer", els =>
      els.map(
        e =>
          `${(e.querySelector(".offer-name") as HTMLElement | null)?.innerText.split("\n")[0].trim() ?? ""}|${(e.querySelector(".store-price") as HTMLInputElement | null)?.value ?? ""}`,
      ),
    );
  const three = await offersOf();
  check(
    "three lines for one item are three products at the store, each with its price",
    ["2.10", "2.20", "5.30"].every(x => three.some(o => o.endsWith(`|${x}`))) &&
      three.some(o => /bulk shreds/i.test(o)) &&
      three.some(o => /sharp slices/i.test(o)),
    three.join(" ; "),
  );
  await click(bob, "Done");
  paper = [["WALMART"], ["SHARP SLICES", "2.40 N"], ["SUBTOTAL", "2.40"], ["TOTAL", "2.40"], ["12/22/26"]];
  await scan();
  await until(ann, s => s.includes("SHARP SLICES"));
  check(
    "the next receipt knows the line",
    (await itemOf("Sharp slices")) === "Pepper jack",
    JSON.stringify(await lineNames()),
  );
  await click(ann, "Confirm");
  await until(ann, s => s.includes("marked bought"));
  await click(ann, "Done");
  await sleep(400);
  check("a receipt not seen before says nothing", !(await text(ann)).includes("This receipt was confirmed"));
  await scan();
  await until(ann, s => s.includes("SHARP SLICES"));
  check(
    "a receipt confirmed before says so, with when and by whom",
    await until(ann, s => /This receipt was confirmed on .* by Ann\. Confirming it again records it twice\./.test(s)),
    (await text(ann)).slice(0, 500),
  );
  await click(ann, "Cancel");
  await sleep(300);
  if ((await text(ann)).includes("Discard this receipt?")) await click(ann, "Discard");
  await sleep(300);
  await edit(bob, "Pepper jack");
  await until(bob, s => s.includes("Buy at"));
  await sleep(400);
  const again = await offersOf();
  check(
    "…and changes that product's price, not another's",
    again.length === three.length &&
      again.some(o => /sharp slices/i.test(o) && o.endsWith("|2.40")) &&
      again.some(o => o.endsWith("|2.10")) &&
      again.some(o => o.endsWith("|5.30")),
    again.join(" ; "),
  );
  await click(bob, "Done");

  // A pack with a weight: of each, or in all
  await bob.type("input[aria-label='Add an item']", "Toothpaste");
  await bob.keyboard.press("Enter");
  await sleep(300);
  await edit(bob, "Toothpaste");
  await until(bob, s => s.includes("Buy at"));
  if (!(await bob.$("input[aria-label='Size at Walmart']"))) {
    await bob.evaluate(() => (document.querySelector("button[aria-label='Show Walmart']") as HTMLElement).click());
    await sleep(250);
  }
  const setField = async (label: string, v: string) => {
    await bob.focus(`input[aria-label="${label}"]`);
    await bob.evaluate(() => (document.activeElement as HTMLInputElement).select());
    await bob.keyboard.type(v);
    await bob.keyboard.press("Tab");
    await sleep(350);
  };
  await setField("Price at Walmart", "20.80");
  await setField("Size at Walmart", "4 pk/6.5 oz");
  const says = () =>
    bob.evaluate(() =>
      (document.querySelector(".offer:not(.offer-head)") as HTMLElement).innerText.replace(/\s+/g, " "),
    );
  check(
    "a pack shows both prices, and what its weight is taken for",
    /~80¢\/oz · \$5\.20\/ea/.test(await says()) &&
      /4 in it\. 6\.5 oz is each in all a guess/.test(await says()) &&
      (await fieldIs(bob, "input[aria-label='Size at Walmart']", "4 × 6.5 oz")),
    await says(),
  );
  await bob.evaluate(() =>
    ([...document.querySelectorAll(".offer-pack button")].find(b => b.textContent === "in all") as HTMLElement).click(),
  );
  await sleep(350);
  check(
    "…said to be in all, the price for an ounce follows, and it is no guess",
    /\$3\.20\/oz · \$5\.20\/ea/.test(await says()) &&
      !/~|a guess/.test(await says()) &&
      (await fieldIs(bob, "input[aria-label='Size at Walmart']", "4 ct, 6.5 oz")),
    await says(),
  );
  await setField("Price at Walmart", "19.50");
  check(
    "…a new price keeps it",
    /\$3\.00\/oz/.test(await says()) && (await fieldIs(bob, "input[aria-label='Size at Walmart']", "4 ct, 6.5 oz")),
    await says(),
  );
  await bob.evaluate(() =>
    ([...document.querySelectorAll(".offer-pack button")].find(b => b.textContent === "each") as HTMLElement).click(),
  );
  await sleep(350);
  await click(bob, "Done");
  check(
    "…and the list says it the same way, on both phones",
    await until(ann, s => /Toothpaste[\s\S]{0,40}Walmart · 4 × 6\.5 oz · 75¢\/oz\s*\$19\.50/.test(s)),
    (await text(ann)).slice(0, 900),
  );

  // Chicken: priced by the pound, sold in odd weights, and this receipt doesn't say how much
  // An amount adds to the one there is: without the chicken of before.
  await edit(bob, "Chicken");
  await bob.waitForSelector("button.danger");
  await bob.evaluate(() => (document.querySelector("button.danger") as HTMLElement).click());
  await sleep(300);
  await bob.type("input[aria-label='Add an item']", "Chicken 24 oz");
  await bob.keyboard.press("Enter");
  await sleep(300);
  await edit(bob, "Chicken");
  await until(bob, s => s.includes("Buy at"));
  if (!(await bob.$("input[aria-label='Size at Walmart']"))) {
    await bob.evaluate(() => (document.querySelector("button[aria-label='Show Walmart']") as HTMLElement).click());
    await sleep(250);
  }
  await setField("Price at Walmart", "3.49");
  await setField("Size at Walmart", "1 lb");
  check("meat is by the pound, in the item's sheet too", (await says()).includes("$3.49/lb"), await says());
  await click(bob, "Done");
  check(
    "the list shows a pound's price and what 24 oz comes to",
    await until(ann, s => /Chicken\s*24 oz · \$3\.49\/lb · Walmart\s*\$5\.24/.test(s)),
    (await text(ann)).slice(0, 900),
  );
  check(
    "…both in bold",
    await ann.$$eval(".note.price b, .check > .sum", els => {
      const t = els.filter(e => Number(getComputedStyle(e).fontWeight) >= 600).map(e => e.textContent);
      return t.includes("$3.49/lb") && t.includes("$5.24");
    }),
  );
  paper = [["WALMART"], ["CHICKEN", "15.14 N"], ["SUBTOTAL", "15.14"], ["TOTAL", "15.14"], ["12/23/26"]];
  await scan();
  await until(ann, s => s.includes("CHICKEN"));
  if ((await itemOf("Chicken")) !== "Chicken") await pickItem("Chicken", "Chicken");
  await click(ann, "Confirm");
  await until(ann, s => s.includes("marked bought"));
  await click(ann, "Done");
  check(
    "a receipt with no weight on it gives what was paid",
    await until(bob, s => /Chicken\s*24 oz[\s\S]{0,30}\$15\.14/.test(s)),
    (await text(bob)).slice(-600),
  );
  await edit(bob, "Chicken");
  await until(bob, s => s.includes("Buy at"));
  await sleep(400);
  check(
    "…and a pound still costs $3.49, not $15.14",
    (await says()).includes("$3.49/lb") && (await fieldIs(bob, "input[aria-label='Price at Walmart']", "3.49")),
    await says(),
  );
  await click(bob, "Done");

  // A new product someone means can be other lines' too, and an item picked for a line is remembered
  paper = [
    ["WALMART"],
    ["JUMBO GIFT WRAP", "4.10 N"],
    ["PLAIN GIFT WRAP", "2.20 N"],
    ["RIBBON", "1.30 N"],
    ["QVZ CRACKERS", "3.40 N"],
    ["SUBTOTAL", "11.00"],
    ["TOTAL", "11.00"],
    ["12/22/26"],
  ];
  await scan();
  await until(ann, s => s.includes("QVZ CRACKERS"));
  const pickerText = async (label: string) => {
    await ann.evaluate(l => (document.querySelector(`[aria-label^="Item for ${l}:"]`) as HTMLElement).click(), label);
    await sleep(250);
    const t = await ann.$$eval(".sheet", els => (els[els.length - 1] as HTMLElement).innerText);
    await ann.goBack();
    await sleep(250);
    return t;
  };
  check(
    "a name that was only suggested is not offered to other lines",
    !/New on this receipt/i.test(await pickerText("Ribbon")) && !(await text(ann)).includes("Same for"),
  );
  check(
    "what isn't bought again and again starts as ignored, and a tap makes it a product",
    (await itemOf("Jumbo gift wrap")) === "Ignore" && (await itemOf("Qvz crackers")) === "New product",
    String(await itemOf("Jumbo gift wrap")),
  );
  await pickItem("Jumbo gift wrap", "New product");
  await put("Name of Jumbo gift wrap", "Wrapping paper");
  check(
    "one written by hand is, and the lines like it can follow at a tap",
    /New on this receipt[\s\S]*Wrapping paper/i.test(await pickerText("Ribbon")) &&
      (await text(ann)).includes("Same for 1 more") &&
      (await text(ann)).includes("Plain gift wrap"),
    (await text(ann)).slice(0, 700),
  );
  await click(ann, "Same for 1 more");
  check(
    "…which makes them the same",
    (await itemOf("Plain gift wrap")) === "Wrapping paper" && !(await text(ann)).includes("Same for"),
    String(await itemOf("Plain gift wrap")),
  );
  await put("Name of Jumbo gift wrap", "Gift paper");
  check(
    "…also when its name changes after",
    (await itemOf("Plain gift wrap")) === "Gift paper",
    String(await itemOf("Plain gift wrap")),
  );
  await pickItem("Ribbon", "New product");
  check(
    "a product picked as new counts as meant too",
    /New on this receipt[\s\S]*Gift paper[\s\S]*Ribbon/i.test(await pickerText("Qvz crackers")),
  );
  await pickItem("Qvz crackers", "Pepper jack");
  check("a line put under an item asks nothing more", !(await ann.$(".receipt-lines input[type=checkbox]")));
  await click(ann, "Confirm");
  await until(ann, s => s.includes("marked bought"));
  await click(ann, "Done");
  check(
    "two lines, one new item",
    await until(bob, s => (s.match(/Gift paper/g) ?? []).length === 1 && /Gift paper[\s\S]{0,30}\$6\.30/.test(s)),
    (await text(bob)).slice(-600),
  );
  paper = [["WALMART"], ["QVZ CRACKERS", "3.60 N"], ["SUBTOTAL", "3.60"], ["TOTAL", "3.60"], ["12/24/26"]];
  await scan();
  await until(ann, s => s.includes("QVZ CRACKERS"));
  check(
    "…and the next receipt has it under that item by itself",
    await waitFor(async () => (await itemOf("Qvz crackers")) === "Pepper jack"),
    String(await itemOf("Qvz crackers")),
  );
  await click(ann, "Cancel");
  await sleep(400);
  await click(bob, "All stores");
  await edit(bob, "Pepper jack");
  await until(bob, s => s.includes("Also called"));
  await bob.click("button[aria-label='Add alternate name']");
  await bob.type("input[aria-label='Alternate name']", "Qvz crackers");
  await bob.keyboard.press("Enter");
  await sleep(300);
  await click(bob, "Done");
  await sleep(300);
  await bob.type("input[aria-label='Add an item']", "QVZ crackers");
  await bob.keyboard.press("Enter");
  check(
    "another name given on the item's page is the item, typed too",
    await until(ann, s => /Pepper jack\s+QVZ crackers/.test(s.split("Recently")[0])),
    (await text(ann)).slice(0, 700),
  );
  await edit(bob, "Pepper jack");
  await until(bob, s => s.includes("Also called"));
  check("the item's page lists its other names", (await text(bob)).includes("Qvz crackers"));
  await bob.click("button[aria-label='Add alternate name']");
  await bob.type("input[aria-label='Alternate name']", "Gift paper");
  await bob.keyboard.press("Enter");
  check(
    "a name that is an item of its own asks before it is merged",
    await until(bob, s => s.includes("Merge Gift paper into Pepper jack?")),
  );
  const answer = (l: string) =>
    bob.evaluate(
      l =>
        (
          [...document.querySelectorAll("[role=alertdialog] button")].find(b => b.textContent === l) as HTMLElement
        ).click(),
      l,
    );
  await answer("Cancel");
  await sleep(200);
  const rowNames = (p: Page, sel = "li.row") =>
    p.$$eval(`${sel} .name`, els => els.map(e => (e.firstChild?.textContent ?? "").trim().toLowerCase()));
  await bob.click("button[aria-label='Merge with another item']");
  await bob.type("input[aria-label='Item to merge']", "rib");
  await sleep(150);
  const offered = await bob.$$eval("[aria-label='Merge into Pepper jack'] button", els => els.map(e => e.textContent));
  await bob.screenshot({ path: SHOTS + "m5-4-merge.png" });
  check("the item's page finds another item to merge", offered.join() === "Ribbon", offered.join());
  await click(bob, "Ribbon");
  await until(bob, s => s.includes("Merge Ribbon into Pepper jack?"));
  await answer("Merge");
  check(
    "…which becomes one of its names, and no item of its own",
    (await waitFor(async () => !!(await bob.$("button[aria-label='Remove Ribbon']")))) &&
      (await waitFor(async () => !(await rowNames(ann)).some(n => n.startsWith("ribbon")))),
    (await rowNames(ann)).join(),
  );
  await bob.evaluate(() => (document.querySelector("button[aria-label='Remove Qvz crackers']") as HTMLElement).click());
  await sleep(300);
  check("…and a name can be taken back", !(await bob.$("button[aria-label='Remove Qvz crackers']")));
  await click(bob, "Done");
  await sleep(300);
  await bob.type("input[aria-label='Add an item']", "qvz crackers");
  await bob.keyboard.press("Enter");
  check(
    "…to be an item of its own again",
    await until(ann, s => /qvz crackers/i.test(s.split("Recently")[0].replace(/Pepper jack\s+QVZ crackers/, ""))),
    (await text(ann)).slice(0, 700),
  );
  await click(bob, "Select");
  await until(bob, s => s.includes("0 selected"));
  await bob.evaluate(() => {
    for (const n of ["qvz crackers", "pepper jack"])
      (
        [...document.querySelectorAll("li.row:not(.done)")]
          .find(li => li.querySelector(".name")?.textContent?.toLowerCase().startsWith(n))!
          .querySelector(".check") as HTMLElement
      ).click();
  });
  await until(bob, s => s.includes("2 selected"));
  await click(bob, "Merge");
  await click(bob, "Pepper jack");
  await sleep(100);
  await bob.screenshot({ path: SHOTS + "m5-5-merge-picked.png" });
  check(
    "two items picked on the list say what merging does",
    (await text(bob)).includes(
      "becomes an alternate name for Pepper jack. Its products, prices and purchases move there. This can't be undone.",
    ),
    (await text(bob)).slice(-400),
  );
  await click(bob, "Merge into Pepper jack");
  const lines = async () =>
    (await rowNames(ann, "li.row:not(.done)")).filter(n => /^(pepper jack|qvz crackers)/.test(n)).join();
  check(
    "…and are one line then, with both amounts, on every device",
    !(await bob.$(".selectbar, .sheet")) &&
      (await waitFor(
        async () => (await lines()) === "pepper jack" && /Pepper jack[^$]{0,40}(×2|2 ×)/.test(await text(ann)),
      )),
    await lines(),
  );
  await edit(bob, "Bananas");
  await until(bob, s => s.includes("Buy at"));
  check(
    "weighed food records its price per pound at the store",
    (await fieldIs(bob, `input[aria-label="Size at Walmart"]`, "1 lb")) &&
      (await bob.$$eval(".offer .store-price", els => els.map(e => (e as HTMLInputElement).value))).includes("0.58"),
  );
  await click(bob, "Done");
  await edit(bob, "Milk");
  await until(bob, s => s.includes("Buy at"));
  check(
    "a package's price and size are recorded at the store",
    (await fieldIs(bob, `input[aria-label="Size at Walmart"]`, "1 gal")) &&
      (await fieldIs(bob, `input[aria-label="Price at Walmart"]`, "3.48")),
  );
  check("…with the barcode number from the receipt", await until(bob, s => s.includes("007874235186")));
  await click(bob, "Done");

  // Compact items: with products, notes and prices, every row's buttons stay on the screen
  const rowsFit = () =>
    bob.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>("li.row")];
      return {
        rows: rows.length,
        links: document.querySelectorAll("li.row a.edit").length,
        out: rows.filter(r =>
          [...r.querySelectorAll(".edit, .name")].some(
            e => e.getBoundingClientRect().right > r.getBoundingClientRect().right + 1,
          ),
        ).length,
      };
    });
  await bob.evaluate(() => {
    document.documentElement.dataset.rows = "compact";
  });
  await sleep(200);
  const fit = await rowsFit();
  const split = await bob.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("li.row .name > span:first-child")]
      .filter(e => !/\s/.test(e.textContent!.trim()) && e.getClientRects().length && e.offsetHeight > 30)
      .map(e => e.textContent),
  );
  check("…and no word of a name is broken", split.length === 0, split.join());
  check(
    "compact items with products keep their buttons on the screen",
    fit.rows > 0 && fit.links > 0 && fit.out === 0,
    JSON.stringify(fit),
  );
  await bob.evaluate(() => {
    document.documentElement.dataset.rows = "spacious";
  });

  // Store order: dragged in the store list, the same on both phones
  const storesShown = (p: typeof ann) =>
    p.$$eval(".tab:not(.more)", els => els.map(e => e.getAttribute("aria-label")).filter(t => t !== "All stores"));
  await menu(bob, "Stores");
  await until(bob, s => s.includes("Drag or tap a handle"));
  const before = await storesShown(ann);
  const last = before[before.length - 1]!;
  const h = await bob.$(`button[aria-label='Move ${last}']`);
  await h!.scrollIntoView();
  const box = await still(h);
  const firstBox = (await (await bob.$(`button[aria-label='Move ${before[0]}']`))!.boundingBox())!;
  await bob.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await bob.mouse.down();
  for (let k = 1; k <= 10; k++) {
    await bob.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - ((box.y - firstBox.y) * k) / 10 - 2);
    await sleep(20);
  }
  await bob.mouse.up();
  await bob.screenshot({ path: SHOTS + "m5-2-store-order.png" });
  check(
    `dragging ${last} to the top puts it first, on the other phone too`,
    await (async () => {
      for (let i = 0; i < 40; i++) {
        if ((await storesShown(ann))[0] === last) return true;
        await sleep(100);
      }
      return false;
    })(),
    JSON.stringify(await storesShown(ann)),
  );
  check(
    "the other stores keep their order",
    JSON.stringify((await storesShown(ann)).slice(1)) === JSON.stringify(before.slice(0, -1)),
  );
  // Most used first, on Ann's phone only: Walmart has the receipt's purchases
  await click(bob, "Done");
  await view(ann, "Most used first");
  check("most used first puts Walmart first", await waitFor(async () => (await storesShown(ann))[0] === "Walmart"));
  check("…on this phone only", (await storesShown(bob))[0] === last);
  // Group by store on All stores
  await click(ann, "All stores");
  await view(ann, "By store");
  const heads = () => ann.$$eval("section.group h3", els => els.map(e => e.textContent));
  const names = await storesShown(ann);
  check(
    "By store groups the list under store names",
    await waitFor(async () => {
      const hs = await heads();
      return hs.some(h => names.includes(h!)) && hs.every(h => names.includes(h!) || h === "Any store");
    }),
    JSON.stringify(await heads()),
  );
  check(
    "…and sections are gone from the headings, with their icons",
    !(await heads()).includes("Pantry") && !(await ann.$("section.group .sec-icon")),
  );
  check(
    "an item with its own store sits under that store, not a cheaper one elsewhere",
    (await ann.evaluate(
      () =>
        [...document.querySelectorAll("section.group")]
          .find(g => g.textContent?.includes("Coffee"))
          ?.querySelector("h3")?.textContent,
    )) === "Sam's Club",
  );
  await ann.screenshot({ path: SHOTS + "m5-3-by-store.png" });
  check(
    "picking a store goes back to its sections",
    await (async () => {
      await click(ann, "Walmart");
      return waitFor(async () => !(await heads()).includes("Walmart") && !(await heads()).includes("Any store"));
    })(),
  );
  await click(ann, "All stores");
  await view(ann, "By section");

  const head = await fetch(APP + "/");
  check(
    "the page is served with a strict Content Security Policy",
    /script-src 'self' 'unsafe-eval' 'sha256-/.test(head.headers.get("content-security-policy") ?? ""),
  );
  const shown = (page: string) => /<meta property="og:image" content="([^"]*)"/.exec(page)?.[1] ?? "",
    picture = shown(await head.text());
  check("a link to the app has a picture, with its whole address", picture === APP + "/preview.png", picture);
  check("…which is there", (await fetch(picture)).headers.get("content-type") === "image/png");
  const outside = shown(await (await fetch(APP + "/", { headers: { "x-forwarded-proto": "https" } })).text());
  check("…and a safe one where the app has one", outside === picture.replace("http:", "https:"), outside);
  check("…and nothing the app does is blocked by it", cspErrors.length === 0, cspErrors.join(" | "));
} finally {
  await browser.close();
  gw.kill();
  searx.close();
  ocr.close();
  llm.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
