// The demo household at /demo (web/src/demo-apart.ts): it works as the app does, the server hears nothing of it, and a
// household on the same device does not notice it. The built app through the real gateway (port 4297), with its
// security policy.
//   npm run test:demo       (builds web/dist-demo; needs npm run dev)
import { fileURLToPath } from "node:url";
import { later as past } from "./phones.ts";
import fs from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4297",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url)),
  root = fileURLToPath(new URL("..", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
execFileSync("npx", ["vite", "build", "--outDir", "dist-demo", "--emptyOutDir"], {
  cwd: root + "web/",
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
const gw = spawn("node", ["gateway/main.ts"], {
  cwd: root,
  env: {
    ...process.env,
    LIST_PORT: "4297",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-demo",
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
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const homes = () =>
  execFileSync(
    "bin/stdb",
    ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", "SELECT household_id FROM sealed_home"],
    { cwd: root, encoding: "utf8" },
  ).split("\n").length;

const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p).catch(() => ""))) return true;
    await sleep(80);
  }
  return false;
};
const tap = async (p: Page, l: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (
      await p.evaluate(l => {
        const b = [...document.querySelectorAll("button")]
          .filter(x => !x.disabled && (x.getAttribute("aria-label") === l || x.textContent?.trim() === l))
          .at(-1);
        b?.click();
        return !!b;
      }, l)
    )
      return true;
    await sleep(80);
  }
  return false;
};
const tab = (p: Page, l: string) =>
  p.evaluate(
    l => ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLElement).click(),
    l,
  );
const add = async (p: Page, name: string) => {
  await p.waitForSelector(".addbox input");
  await p.type(".addbox input", name);
  await p.keyboard.press("Enter");
  await sleep(200);
};
/** Every page of the app here writes down what it asks for, and what goes wrong. */
const asked: string[] = [],
  wrong: string[] = [];
async function page(ctx: Awaited<ReturnType<typeof browser.createBrowserContext>>) {
  const p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on("pageerror", e => {
    wrong.push(String(e));
  });
  p.on("console", m => {
    if (m.type() === "error" || /household:|rule broke|Refused to/.test(m.text())) wrong.push(m.text());
  });
  return p;
}
const watch = async (p: Page) => {
  p.on("request", r => {
    const u = new URL(r.url());
    if (
      u.origin !== APP ||
      !/^\/(?:demo$|assets\/|icon|manifest|sw\.js|favicon|ocr\/)/.test(u.pathname) ||
      r.method() !== "GET"
    )
      asked.push(`${r.method()} ${r.url()}`);
  });
  const c = await p.createCDPSession();
  await c.send("Network.enable");
  c.on("Network.webSocketCreated", e => {
    asked.push(`socket ${e.url}`);
  });
};

try {
  // A household of someone's own on this device first
  const ctx = await browser.createBrowserContext(),
    mine = await page(ctx);
  await mine.goto(APP);
  await until(mine, s => s.includes("New household"));
  await mine.type("input[autocomplete=given-name]", "Ruth");
  await tap(mine, "Start a new household");
  await past(mine);
  await until(mine, s => s.includes("Groceries"));
  await add(mine, "Radish");
  await until(mine, s => s.includes("Radish"));
  await mine.waitForSelector(".conn.ok");
  await sleep(1200);
  /**
   * All this device keeps of the real app: its notes and its databases. The time it was last up to date moves by
   * itself.
   */
  const kept = (p: Page) =>
    p.evaluate(async () => {
      const notes = Object.fromEntries(
          Object.keys(localStorage)
            .filter(k => !/confirmedAt|syncStats|alive/.test(k))
            .sort()
            .map(k => [k, localStorage.getItem(k)]),
        ),
        out: Record<string, unknown> = {};
      for (const { name } of (await indexedDB.databases()).sort((a, b) => (a.name! < b.name! ? -1 : 1))) {
        const db = await new Promise<IDBDatabase>((y, n) => {
          const r = indexedDB.open(name!);
          r.onsuccess = () => y(r.result);
          r.onerror = () => n(r.error);
        });
        for (const s of db.objectStoreNames)
          out[`${name}/${s}`] = await new Promise(y => {
            const r = db.transaction(s).objectStore(s).getAllKeys();
            r.onsuccess = () => y(r.result);
          });
        db.close();
      }
      return JSON.stringify({ notes, out });
    });
  await mine.goto(`${APP}/privacy`);
  const before = await kept(mine),
    count = homes();

  // The demo beside it, in the same browser
  const demo = await page(ctx);
  await watch(demo);
  const t = Date.now();
  await demo.goto(`${APP}/demo`);
  check(
    "the demo opens on a list with things on it",
    await until(demo, s =>
      ["Bananas", "Chicken thighs", "Coffee beans", "Green Market", "This is a demo. Changes aren't saved."].every(x =>
        s.includes(x),
      ),
    ),
    (await text(demo)).slice(0, 300),
  );
  console.log(`      (${Date.now() - t} ms)`);
  check(
    "…with chicken by the pound",
    /Chicken thighs\s*2 lb · \$3\.49\/lb · Green Market\s*\$6\.98/.test(await text(demo)),
    (await text(demo)).slice(0, 600),
  );
  const tabs = () =>
    demo.$$eval(".tab:not(.more)", els =>
      els
        .map(
          e =>
            `${e.textContent}${(e.firstElementChild as HTMLElement).dataset.count}|${e.getAttribute("aria-label")}|${e.getAttribute("title")}`,
        )
        .join(),
    );
  check(
    "…each store with how many of the items it has",
    (await tabs()) ===
      "All10|All stores|10 items,Green Market9|Green Market|9 items,Corner Grocer7|Corner Grocer|7 items",
    await tabs(),
  );
  {
    const wide = demo.viewport()!;
    await demo.setViewport({ ...wide, width: 280 });
    const seen = () =>
      demo.evaluate(() => {
        const [row, on] = [".tabs", ".tab[aria-pressed=true]"].map(s =>
          document.querySelector(s)!.getBoundingClientRect(),
        );
        return on!.left >= row!.left - 1 && on!.right <= row!.right + 1;
      });
    await demo.evaluate(() => (document.querySelector("[aria-label='Corner Grocer']") as HTMLElement).click());
    await sleep(600);
    const last = await seen();
    await demo.evaluate(() => (document.querySelector("[aria-label='All stores']") as HTMLElement).click());
    await sleep(600);
    check("the store picked comes into view, and the first one again", last && (await seen()));
    await demo.evaluate(() => scrollTo(0, 400));
    await sleep(200);
    const top = await demo.evaluate(() =>
      [".list-name", ".tabs", ".conn"].map(s => Math.round(document.querySelector(s)!.getBoundingClientRect().top)),
    );
    check(
      "scrolled, the stores and the dot stay, the name goes",
      top[0]! < 0 && top[1] === 0 && top[2]! >= 0,
      `${top}`,
    );
    await demo.evaluate(() => scrollTo(0, 0));
    await demo.setViewport(wide);
  }
  check(
    "…with nothing of the household on this device",
    !/Radish|Ruth/.test(await text(demo)) && !(await text(demo)).includes("No recovery code"),
    (await text(demo)).slice(0, 300),
  );
  await demo.screenshot({ path: SHOTS + "demo-1-plan.png" });
  await add(demo, "Blueberries");
  await demo.evaluate(() =>
    ([...document.querySelectorAll("button")].find(b => b.textContent === "Got it") as HTMLElement).click(),
  );
  await sleep(300);
  check("it doesn't ask to send error reports", !(await text(demo)).includes("Send error reports"));
  check("something can be added", await until(demo, s => s.includes("Blueberries")));
  await tab(demo, "Shop");
  await sleep(400);
  await demo.evaluate(() =>
    (
      [...document.querySelectorAll("button")].find(
        b =>
          (b.textContent ?? "").trim().startsWith("Bananas") &&
          !(b.getAttribute("aria-label") ?? "").startsWith("Edit"),
      ) as HTMLElement
    ).click(),
  );
  check("…and checked off", await until(demo, s => s.includes("In the cart (1)")), (await text(demo)).slice(-200));
  await demo.screenshot({ path: SHOTS + "demo-2-shop.png" });
  await tab(demo, "Meals");
  check(
    "meals are planned from today on",
    await until(demo, s => s.includes("Lemon Chicken with Potatoes")),
    (await text(demo)).slice(0, 300),
  );
  await demo.screenshot({ path: SHOTS + "demo-3-meals.png" });
  await tab(demo, "Recipes");
  check(
    "recipes, in their categories",
    await until(demo, s =>
      ["Breakfast", "Family Favorites", "Tomato Soup", "Overnight Oats"].every(x => s.includes(x)),
    ),
  );
  await demo.screenshot({ path: SHOTS + "demo-4-recipes.png" });
  await tap(demo, "Quick");
  check("…which pick", await until(demo, s => !s.includes("Tomato Soup") && s.includes("Black Bean Tacos")));
  const row = async (p: Page, l: string) => {
    await p.evaluate(
      l =>
        (
          [...document.querySelectorAll(".sheet .menu-item")].find(
            b => b.querySelector("b")?.textContent === l,
          ) as HTMLElement
        ).click(),
      l,
    );
    await sleep(300);
  };
  const menu = async (l: string) => {
    await tap(demo, "More");
    await demo.waitForSelector(".menu-item");
    await demo.evaluate(
      l => ([...document.querySelectorAll(".menu-item")].find(b => b.textContent?.includes(l)) as HTMLElement).click(),
      l,
    );
    await sleep(400);
  };
  await menu("Household");
  await demo.screenshot({ path: SHOTS + "demo-5-household.png" });
  await tap(demo, "Create invite code");
  check(
    "what needs the server says it is not in the demo",
    await until(demo, s => s.includes("Not available in the demo.")),
    (await text(demo)).slice(0, 700),
  );
  await tap(demo, "Done");
  await sleep(300);
  await menu("Import and Sort");
  await row(demo, "Import recipes");
  await demo.type("input[aria-label='Recipe link']", "https://example.com/pie");
  await tap(demo, "Read the link");
  check(
    "…so does a recipe link",
    await until(demo, s => s.includes("Not available in the demo.")),
    (await text(demo)).slice(0, 400),
  );
  await demo.type("textarea[aria-label='Text to import']", "milk\neggs\nrye bread");
  await tap(demo, "Read the text");
  check(
    "what is read on the device works",
    await until(demo, s => s.includes("Items (3)")),
    (await text(demo)).slice(0, 400),
  );
  check("the server is asked for the app's own files alone", asked.length === 0, asked.join(" | "));
  check("…and has no household more", homes() === count);
  await demo.reload();
  check(
    "opened again, it starts over",
    (await until(demo, s => s.includes("Bananas") && s.includes("This is a demo"))) &&
      !(await text(demo)).includes("Blueberries"),
  );
  check(
    "nothing on the device has changed",
    (await kept(mine)) === before,
    `${before.slice(0, 600)}\n${(await kept(mine)).slice(0, 600)}`,
  );
  await Promise.all([
    demo.waitForNavigation(),
    demo.evaluate(() => (document.querySelector(".demo-bar a") as HTMLElement).click()),
  ]);
  check(
    "Exit leads to the household on this device, as it was",
    (await until(demo, s => s.includes("Radish"))) && !/demo|Bananas/.test(await text(demo)),
    (await text(demo)).slice(0, 300),
  );

  // Someone new, as a reviewer is
  const guest = await page(await browser.createBrowserContext());
  await guest.goto(APP);
  await until(guest, s => s.includes("Try the demo"));
  await guest.screenshot({ path: SHOTS + "demo-0-welcome.png" });
  await Promise.all([
    guest.waitForNavigation(),
    guest.evaluate(() =>
      ([...document.querySelectorAll("a")].find(a => a.textContent === "Try the demo") as HTMLElement).click(),
    ),
  ]);
  check("the first screen leads to it, with nothing to type", await until(guest, s => s.includes("Bananas")));
  // Material has Apple's name for it on Apple devices
  const names = async (p: Page) => {
    await p.goto(APP + "/demo");
    await until(p, s => s.includes("Bananas"));
    await tap(p, "More");
    await p.waitForSelector(".menu-item");
    await row(p, "Appearance");
    return p.$$eval("[aria-label='Color theme'] button", b => b.map(x => x.textContent).join());
  };
  const mac = await page(await browser.createBrowserContext());
  await mac.evaluateOnNewDocument(
    `Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }); Object.defineProperty(navigator, "maxTouchPoints", { get: () => 0 });`,
  );
  const other = await names(guest),
    apple = await names(mac);
  check(
    "Material is called Tinted on Apple devices, and only there",
    other === "Vibrant,Default,Muted,Material" && apple === "Vibrant,Default,Muted,Tinted",
    `${other} ${apple}`,
  );
  // No signal: once the app is on the device, the demo is too
  await guest.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await sleep(1500);
  await guest.setOfflineMode(true);
  await guest.reload();
  check(
    "it opens with no signal",
    await until(guest, s => s.includes("Bananas"), 15_000),
    (await text(guest).catch(() => "")).slice(0, 200),
  );
  check(
    "nothing went wrong on the way",
    wrong.filter(w => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(w)).length === 0,
    wrong.join(" | ").slice(0, 900),
  );
} finally {
  await browser.close();
  gw.kill();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
