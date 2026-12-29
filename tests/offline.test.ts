// Offline test: the built app with its service worker. It serves the app, starts a household, then stops serving it
// entirely and reopens the app, as a phone in a store with no signal would. Then it brings the server back and checks
// the waiting change reaches the database.
//   npm run test:offline        (builds web/dist-test-offline for shopping-dev; needs npm run dev)
import { fileURLToPath } from "node:url";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { asPhone, canStart, later } from "./phones.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4281";
const web = fileURLToPath(new URL("../web/", import.meta.url));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};

execFileSync("npx", ["vite", "build", "--outDir", "dist-test-offline", "--emptyOutDir"], {
  cwd: web,
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
let server: ChildProcess | null = null;
const serve = async () => {
  server = spawn("npx", ["vite", "preview", "--outDir", "dist-test-offline"], {
    cwd: web,
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(APP);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error("preview did not start");
};
const stop = async () => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
  server = null;
  await sleep(500);
};

await serve();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const p = await browser.newPage();
  await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
  const text = () => p.evaluate(() => document.body.innerText).catch(() => "");
  const until = async (f: (s: string) => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (f(await text())) return true;
      await sleep(100);
    }
    return false;
  };
  const add = async (s: string) => {
    await p.type("input[aria-label='Add an item']", s);
    await p.keyboard.press("Enter");
  };

  await p.goto(APP);
  await until(s => s.includes("New household"));
  await p.type("input[autocomplete=given-name]", "Ann");
  await canStart(p);
  await p.click("button[aria-label='Start a new household']");
  await later(p);
  await until(s => s.includes("Nothing to buy"));
  await add("Milk");
  const saved = async () => {
    for (let i = 0; i < 50; i++) {
      if (await p.$("button.conn.ok")) return true;
      await sleep(100);
    }
    return false;
  };
  check("online, an item is added and saved", (await until(s => s.includes("Milk"))) && (await saved()));
  const controlled = await p.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise(r => setTimeout(r, 100));
    return !!navigator.serviceWorker.controller;
  });
  check("the service worker is running", controlled);
  // A server that is down, with the tunnel still up: it answers, with an error
  for (const code of [502, 503]) {
    await stop();
    const bad = http.createServer((_q, r) => {
      r.writeHead(code, { "content-type": "text/html" });
      r.end("<html><body>Bad gateway</body></html>");
    });
    await new Promise<void>(r => bad.listen(4281, "127.0.0.1", r));
    await p.reload().catch(() => {});
    check(
      `a server that answers ${code} does not keep the list from opening`,
      (await until(s => s.includes("Milk"))) && !(await text()).includes("Bad gateway"),
      (await text()).slice(0, 200),
    );
    bad.closeAllConnections();
    await new Promise(r => bad.close(r));
    await serve();
  }
  await p.reload();
  await until(s => s.includes("Milk"));
  await saved();
  // An update that is only half there: the new page, and not its program. Then an answer that says all is well and is a
  // page
  for (const how of ["503", "a page"]) {
    await stop();
    const dist = path.join(web, "dist-test-offline"),
      half = http.createServer((q, r) => {
        const at = new URL(q.url ?? "/", APP).pathname,
          f = path.join(dist, at);
        if (at === "/") {
          const h = fs
            .readFileSync(path.join(dist, "index.html"), "utf8")
            .replace(/\/assets\/index-[\w-]+\.js/g, "/assets/index-NEWNEW11.js");
          r.writeHead(200, { "content-type": "text/html" });
          return void r.end(h);
        }
        if (at === "/assets/index-NEWNEW11.js" || !fs.existsSync(f)) {
          r.writeHead(how === "503" ? 503 : 200, { "content-type": "text/html" });
          return void r.end("<html><body>Something else</body></html>");
        }
        r.writeHead(200, {
          "content-type": /js$/.test(f)
            ? "text/javascript"
            : /css$/.test(f)
              ? "text/css"
              : /svg$/.test(f)
                ? "image/svg+xml"
                : "application/octet-stream",
        });
        fs.createReadStream(f).pipe(r);
      });
    await new Promise<void>(r => half.listen(4281, "127.0.0.1", r));
    for (let i = 0; i < 2; i++) await p.reload().catch(() => {});
    check(
      `an update whose program answers with ${how} does not take the app away`,
      await until(s => s.includes("Milk")),
      (await text()).slice(0, 200),
    );
    half.closeAllConnections();
    await new Promise(r => half.close(r));
    await p.reload().catch(() => {});
    check("…nor afterwards, with no server at all", await until(s => s.includes("Milk")), (await text()).slice(0, 200));
    await serve();
    await p.reload();
    await until(s => s.includes("Milk"));
    await saved();
  }
  // Nothing saved on the phone (storage the system emptied), and one of the files a page needs never comes: the app
  // opens all the same
  {
    await p.evaluate(async () => {
      for (const k of await caches.keys()) await caches.delete(k);
    });
    await stop();
    const dist = path.join(web, "dist-test-offline"),
      slow = http.createServer((q, r) => {
        const at = new URL(q.url ?? "/", APP).pathname,
          f = path.join(dist, at === "/" ? "index.html" : at);
        if (/\.worker-[\w-]+\.js$/.test(at)) return; // never answers
        if (!fs.existsSync(f)) {
          r.writeHead(404);
          return void r.end();
        }
        r.writeHead(200, {
          "content-type": /html$/.test(f)
            ? "text/html"
            : /js$/.test(f)
              ? "text/javascript"
              : /css$/.test(f)
                ? "text/css"
                : /svg$/.test(f)
                  ? "image/svg+xml"
                  : "application/octet-stream",
        });
        fs.createReadStream(f).pipe(r);
      });
    await new Promise<void>(r => slow.listen(4281, "127.0.0.1", r));
    const t0 = Date.now();
    await p.reload({ timeout: 20_000 }).catch(() => {});
    check(
      "with nothing saved and a file that never comes, the app still opens",
      await until(s => s.includes("Milk"), 10_000),
      `${Date.now() - t0} ms ${(await text()).slice(0, 120)}`,
    );
    slow.closeAllConnections();
    await new Promise(r => slow.close(r));
    await serve();
    await p.reload();
    await until(s => s.includes("Milk"));
    await saved();
  }
  // A new version one of whose workers is missing: the app needs it only later, so the new version opens all the same
  {
    await stop();
    const dist = path.join(web, "dist-test-offline"),
      nw = http.createServer((q, r) => {
        const at = new URL(q.url ?? "/", APP).pathname,
          f = path.join(dist, at === "/" ? "index.html" : at);
        if (at === "/") {
          r.writeHead(200, { "content-type": "text/html" });
          return void r.end(
            fs
              .readFileSync(path.join(dist, "index.html"), "utf8")
              .replace("</title>", '</title><meta name="version-b" content="1">'),
          );
        }
        if (/\.worker-[\w-]+\.js$/.test(at) || !fs.existsSync(f)) {
          r.writeHead(404);
          return void r.end();
        }
        r.writeHead(200, {
          "content-type": /js$/.test(f)
            ? "text/javascript"
            : /css$/.test(f)
              ? "text/css"
              : /svg$/.test(f)
                ? "image/svg+xml"
                : "application/octet-stream",
        });
        fs.createReadStream(f).pipe(r);
      });
    await new Promise<void>(r => nw.listen(4281, "127.0.0.1", r));
    await p.evaluate(async () => {
      const c = await caches.open("list-v1");
      for (const r of await c.keys()) if (/\.worker-/.test(r.url)) await c.delete(r);
    });
    await p.reload().catch(() => {});
    await until(s => s.includes("Milk"));
    check(
      "a new version opens when a worker it needs only later is missing",
      (await p.evaluate(() => !!document.querySelector('meta[name="version-b"]'))) && (await text()).includes("Milk"),
    );
    nw.closeAllConnections();
    await new Promise(r => nw.close(r));
    await serve();
    await p.reload();
    await until(s => s.includes("Milk"));
    await saved();
  }
  // Someone who has never been here gets a word instead of a blank page
  {
    const q = await (await browser.createBrowserContext()).newPage();
    await q.setRequestInterception(true);
    q.on("request", r =>
      /assets\/index-.*\.js/.test(r.url())
        ? void r.respond({ status: 503, contentType: "text/html", body: "x" })
        : void r.continue(),
    );
    await q.goto(APP);
    await sleep(800);
    check(
      "without its program the page says so, and offers to try again",
      /couldn't load/.test(await q.evaluate(() => document.body.innerText)) && !!(await q.$("#root button")),
    );
    await q.close();
  }
  // A script somebody else put in the page, and that did not come, says nothing about the app, which is still on its
  // way
  {
    const q = await (await browser.createBrowserContext()).newPage();
    await q.evaluateOnNewDocument(() => {
      new MutationObserver((_, o) => {
        if (!document.getElementById("root")) return;
        o.disconnect();
        const s = document.createElement("script");
        s.onerror = () => {
          (window as any).__foreign = true;
        };
        s.src = "http://127.0.0.1:9/x.js";
        document.head.append(s);
      }).observe(document, { childList: true, subtree: true });
    });
    await q.setRequestInterception(true);
    q.on("request", r => {
      if (/assets\/index-.*\.js/.test(r.url())) setTimeout(() => void r.continue().catch(() => {}), 2000);
      else void r.continue();
    });
    void q.goto(APP).catch(() => {});
    await sleep(1200);
    const mid = await q.evaluate(() => [!!(window as any).__foreign, document.body.innerText] as const);
    await sleep(2500);
    check(
      "a foreign script that fails does not make the page say the app couldn't load",
      mid[0] && !/couldn't load/.test(mid[1]) && /New household/.test(await q.evaluate(() => document.body.innerText)),
      JSON.stringify(mid),
    );
    await q.close();
  }
  // Reading a pasted list is a program of its own, which the page does not name: there after any start, and with no
  // signal
  {
    await p.reload();
    await until(s => s.includes("Milk"));
    await sleep(1500);
    const names = await p.evaluate(async () =>
      (await (await caches.open("list-v1")).keys()).map(r => new URL(r.url).pathname),
    );
    check(
      "the programs that read an import and a receipt are on the phone after a start",
      names.some(n => /import\.worker-/.test(n)) &&
        names.some(n => /ocr\.worker-/.test(n)) &&
        names.some(n => /ort-wasm[^/]*\.mjs$/.test(n)),
      names.join(),
    );
    await p.setOfflineMode(true);
    await p.reload();
    await until(s => s.includes("Milk"));
    const got = await p.evaluate(async () => {
      const f = (await (await caches.open("list-v1")).keys())
        .map(r => new URL(r.url).pathname)
        .find(n => /import\.worker-/.test(n))!;
      return new Promise<string>(ok => {
        const w = new Worker(f, { type: "module" });
        w.onerror = () => ok("error");
        setTimeout(() => ok("runs"), 1200);
      });
    });
    check("…and start with no signal", got === "runs", got);
    await p.setOfflineMode(false);
    await p.reload();
    await until(s => s.includes("Milk"));
    await saved();
  }
  // The texts of another language: there with no signal once it was picked, in a new version too
  {
    const files = () =>
        p.evaluate(async () =>
          (await (await caches.open("list-v1")).keys())
            .map(r => new URL(r.url).pathname)
            .filter(n => /language-/.test(n)),
        ),
      tab = (label: string) => until(s => s.includes(label) && s.includes("Milk"));
    check("an English app keeps no other language on the phone", (await files()).length === 0, (await files()).join());
    await p.evaluate(() => localStorage.setItem("list.language", "de"));
    await p.reload();
    await tab("Mahlzeiten");
    await sleep(500);
    await p.setOfflineMode(true);
    await p.reload();
    check("the language picked is there with no signal", await tab("Mahlzeiten"), (await text()).slice(0, 200));
    await p.setOfflineMode(false);
    await stop();
    const dist = path.join(web, "dist-test-offline"),
      old = (await files())[0] ?? "",
      nw = http.createServer((q, r) => {
        const at = new URL(q.url ?? "/", APP).pathname,
          f = path.join(dist, at === "/" ? "index.html" : at === "/assets/language-de.NEW-EW22.js" ? old : at);
        if (!fs.existsSync(f)) {
          r.writeHead(404);
          return void r.end();
        }
        r.writeHead(200, {
          "content-type": /html$/.test(f)
            ? "text/html"
            : /js$/.test(f)
              ? "text/javascript"
              : /css$/.test(f)
                ? "text/css"
                : "application/octet-stream",
        });
        r.end(
          at === "/" ? fs.readFileSync(f, "utf8").replace(old, "/assets/language-de.NEW-EW22.js") : fs.readFileSync(f),
        );
      });
    await new Promise<void>(r => nw.listen(4281, "127.0.0.1", r));
    await p.reload().catch(() => {});
    await tab("Mahlzeiten");
    let kept = false;
    for (let i = 0; i < 40 && !kept; i++, await sleep(100)) kept = (await files()).some(f => /NEW-EW22/.test(f));
    check("…and its file of a new version comes with it", !!old && kept, `${old} ${(await files()).join()}`);
    nw.closeAllConnections();
    await new Promise(r => nw.close(r));
    await serve();
    await p.evaluate(() => localStorage.removeItem("list.language"));
    await p.reload();
    await until(s => s.includes("Milk"));
    await saved();
  }
  // The privacy policy is a page of its own: kept as the app's page, it would be what opens without a signal
  await p.goto(`${APP}/privacy.html`);
  check("the privacy policy opens", await until(s => s.includes("What the server knows")));
  await sleep(500);
  await p.setOfflineMode(true);
  await p.goto(APP);
  check(
    "…and without a signal the app still opens as the app",
    await until(s => s.includes("Milk")),
    (await text()).slice(0, 200),
  );
  await p.setOfflineMode(false);
  await p.reload();
  await until(s => s.includes("Milk"));
  await saved();

  // The storage (web/src/disk.ts): both stores read in one transaction, as a phone reopening the app would find them.
  type Kept = { ops: any[]; items: string[]; notes: string[] };
  const kept = (page = p) =>
    page.evaluate(
      () =>
        new Promise<Kept>((resolve, reject) => {
          const q = indexedDB.open("list:shopping-dev");
          q.onerror = () => reject(q.error);
          q.onsuccess = () => {
            const tx = q.result.transaction(["ops", "kv"]),
              ops = tx.objectStore("ops").getAll(),
              snap = tx.objectStore("kv").get("snapshot");
            tx.oncomplete = () => {
              q.result.close();
              resolve({
                ops: ops.result,
                items: (snap.result?.items ?? []).map((x: any) => x.name),
                notes: Object.keys(localStorage).filter(k => /^list\.(outbox|cache)/.test(k)),
              });
            };
          };
        }),
    );
  // A change is always in the storage: waiting, or in the saved copy. Sampled from the tap until well after it is sent.
  await add("Juice");
  await until(s => s.includes("Juice"));
  let gaps = 0,
    sent = false;
  for (let i = 0; i < 60; i++) {
    const k = await kept(),
      waits = k.ops.some(o => o.args.name === "Juice"),
      copied = k.items.includes("Juice");
    if (!waits && !copied && !k.notes.length) gaps++;
    if (copied && !waits) {
      sent = true;
      break;
    }
    await sleep(20);
  }
  check(
    "a sent change leaves the waiting list only as the saved copy gains it",
    sent && gaps === 0,
    `sent ${sent}, gaps ${gaps}`,
  );
  check("…and the lists are kept in IndexedDB, not localStorage", (await kept()).notes.length === 0);

  // A recipe: its text comes on request and stays on the phone
  const press = (label: string, sel = "button") =>
    p.evaluate(
      (l, s) => {
        const b = [...document.querySelectorAll(s)].find(b => b.textContent?.trim().startsWith(l)) as
          HTMLElement | undefined;
        b?.click();
        return !!b;
      },
      label,
      sel,
    );
  const conn = await asPhone(p);
  const day = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const put = (reducer: string, args: object) =>
    conn.reducers[reducer]({
      changeId: "test" + Math.random().toString(36).slice(2, 12),
      clientAt: BigInt(Date.now()),
      ...args,
    });
  const recipeUid = "stew" + Date.now();
  await put("putRecipe", {
    recipeUid,
    name: "Stew",
    source: "",
    servings: "4",
    ingredients: "3 parsnips\n1 swede",
    steps: "Boil it slowly.",
    notes: "",
    tags: "",
  });
  await put("putMeal", { mealUid: "meal" + Date.now(), day: day(70), recipeUid: "", text: "Old pie" });
  await put("putMeal", { mealUid: "meal-older" + Date.now(), day: day(300), recipeUid: "", text: "Older pie" });
  conn.disconnect();
  const textKept = () =>
    p.evaluate(
      () =>
        new Promise<string>(resolve => {
          const q = indexedDB.open("list:shopping-dev:home");
          q.onsuccess = () => {
            const g = q.result.transaction("home").objectStore("home").getAll();
            g.onsuccess = () => {
              q.result.close();
              resolve(JSON.stringify(g.result));
            };
          };
        }),
    );
  let stew = false;
  for (let i = 0; i < 50 && !stew; i++) {
    stew = (await textKept()).includes("parsnips");
    await sleep(100);
  }
  check("a recipe someone else saves has its text on this phone", stew);
  await press("Meals", ".bottombar button");
  await until(s => s.includes("This week"));
  check("the phone starts with recent meals only", !(await text()).includes("Old pie"));
  for (let i = 0; i < 10; i++) {
    await p.click("button[aria-label='7 days before']");
    await sleep(60);
  }
  check("…and paging back loads older days", await until(s => s.includes("Old pie")), (await text()).slice(0, 200));
  // Through the months, faster than they load
  await p.click(".go-to");
  await p.waitForSelector(".month");
  const old = new Date();
  old.setDate(old.getDate() - 300);
  const month = old.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    at = () => p.$eval(".sheet .week-nav b", e => e.textContent);
  for (let i = 0; i < 12 && (await at()) !== month; i++) await p.click("button[aria-label='Month before']");
  const marked = await p.waitForSelector(".month-day.has", { timeout: 10000 }).then(
    () => p.$$eval(".month-day.has", e => e.map(x => x.textContent)),
    () => [],
  );
  check(
    "a month far back loads, with a mark on the day that has a meal",
    marked.join() === String(old.getDate()),
    `${await at()}, ${month}: ${marked.join()}`,
  );
  await p.evaluate(() => (document.querySelector(".month-day.has") as HTMLElement | null)?.click());
  check(
    "…and a tap shows it",
    await until(s => s.includes("Older pie") && !s.includes("Go to a day")),
    (await text()).slice(0, 200),
  );
  await sleep(500);
  await press("Plan", ".bottombar button");

  await stop();
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  await until(s => s.includes("Milk"), 10000);
  await press("Recipes", ".bottombar button");
  await until(s => s.includes("Stew"));
  await press("Stew", ".recipe-row");
  check(
    "with no signal, a recipe still opens with its text",
    await until(s => s.includes("3 parsnips") && s.includes("Boil it slowly.")),
    (await text()).slice(0, 200),
  );
  await serve();
  await until(s => s.includes("3 parsnips"));
  await saved();
  await press("All recipes");
  await press("Plan", ".bottombar button");
  await until(s => s.includes("Milk"));
  await saved();
  await sleep(600);

  // An import of 120 recipes with no signal, the app closed right after (only the first hundred were kept)
  await p.reload();
  await until(s => s.includes("Milk"));
  await saved();
  await sleep(400);
  await press("More", ".bottombar button");
  await p.waitForSelector(".menu-item");
  await press("Import and Sort", ".menu-item");
  await sleep(200);
  await press("Import recipes", ".menu-item");
  await p.waitForSelector("textarea[aria-label='Text to import']");
  const many = path.join(os.tmpdir(), `list-import-${process.pid}.json`);
  fs.writeFileSync(
    many,
    JSON.stringify(
      Array.from({ length: 120 }, (_, i) => ({
        "@type": "Recipe",
        name: `Import ${String(i).padStart(3, "0")}`,
        recipeIngredient: ["1 egg"],
        recipeInstructions: ["Cook it."],
      })),
    ),
  );
  await ((await p.$("input[aria-label='Choose a file to import']")) as any).uploadFile(many);
  await until(s => s.includes("Recipes (120)"), 10000);
  await stop();
  await sleep(800);
  await p.evaluate(() => (document.querySelector("button[aria-label^='Save 120']") as HTMLElement).click());
  await sleep(1500);
  check(
    "with no signal, an import says all of it is waiting",
    await until(s => /120 recipes waiting to sync/.test(s) || /Saved 0 of 120/.test(s)),
    (await text()).slice(-300),
  );
  const stored = () =>
    kept().then(k => k.ops.filter(o => o.reducer === "putRecipes").reduce((a, o) => a + o.args.recipes.length, 0));
  check("…and all of it is on the phone already", (await stored()) === 120, String(await stored()));
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  await until(s => s.includes("Milk"), 10000);
  await press("Recipes", ".bottombar button");
  check(
    "closed and opened with no signal, every recipe is there",
    (await until(s => s.includes("Import 000"), 10000)) &&
      (await p.evaluate(() => scrollTo(0, document.body.scrollHeight)), // the rest is drawn on the way down
      await until(s => s.includes("Import 119"), 5000)),
    (await text()).slice(0, 200),
  );
  await serve();
  check(
    "…and reaches the server once there is some",
    await (async () => {
      for (let i = 0; i < 150; i++) {
        if ((await stored()) === 0) return true;
        await sleep(200);
      }
      return false;
    })(),
    String(await stored()),
  );
  await press("Plan", ".bottombar button");
  await until(s => s.includes("Milk"));
  await saved();
  await sleep(600);

  await stop();
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  check(
    "with the server gone, the app still opens with the list",
    await until(s => s.includes("Groceries") && s.includes("Milk"), 10000),
    (await text()).slice(0, 120),
  );
  await add("Eggs");
  check(
    "…an item can be added, and waits",
    await until(s => s.includes("Eggs") && /1 change waiting/.test(s) && /Last synced/.test(s), 15000),
    JSON.stringify((await text()).slice(0, 400)),
  );
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  check(
    "…and still waits after the app is closed and reopened",
    await until(s => s.includes("Eggs") && /1 change waiting/.test(s), 10000),
  );

  // Two tabs, both offline, each with a change: neither writes over the other's
  const p2 = await browser.newPage();
  await p2.goto(APP, { waitUntil: "domcontentloaded" }).catch(() => {});
  await p2.waitForSelector("input[aria-label='Add an item']");
  const text2 = () => p2.evaluate(() => document.body.innerText);
  await add("Flour");
  await p2.type("input[aria-label='Add an item']", "Sugar");
  await p2.keyboard.press("Enter");
  let both = false;
  for (let i = 0; i < 50 && !both; i++) {
    both = /Flour/.test(await text2()) && /Sugar/.test(await text());
    await sleep(100);
  }
  check("two tabs see each other's waiting changes", both);
  await p2.close();
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  check(
    "…and both are there after reopening",
    await until(s => s.includes("Flour") && s.includes("Sugar") && s.includes("Eggs"), 10000),
  );

  // A phone updating from the version that kept everything in localStorage
  await p.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const q = indexedDB.open("list:shopping-dev");
        q.onerror = () => reject(q.error);
        q.onsuccess = () => {
          const tx = q.result.transaction(["ops", "kv"], "readwrite"),
            ops = tx.objectStore("ops").getAll(),
            snap = tx.objectStore("kv").get("snapshot");
          snap.onsuccess = () => {
            const { id: _, ...household } = snap.result.household;
            localStorage.setItem("list.cache:shopping-dev", JSON.stringify({ ...snap.result, household }));
            localStorage.setItem(
              "list.outbox:shopping-dev",
              JSON.stringify(ops.result.map(({ reducer, args }: any) => ({ reducer, args }))),
            );
            tx.objectStore("ops").clear();
            tx.objectStore("kv").clear();
          };
          tx.oncomplete = () => {
            q.result.close();
            resolve();
          };
        };
      }),
  );
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  check(
    "a phone with the old storage keeps its list and waiting changes",
    await until(s => s.includes("Milk") && s.includes("Eggs") && s.includes("Sugar"), 10000),
  );
  let moved: Kept = { ops: [], items: [], notes: ["?"] };
  for (let i = 0; i < 30 && moved.notes.length; i++) {
    await sleep(100);
    moved = await kept();
  }
  check(
    "…moved to IndexedDB, the old copy erased",
    moved.notes.length === 0 && moved.ops.length === 3 && moved.items.includes("Milk"),
    JSON.stringify([moved.notes, moved.ops.length, moved.items]),
  );

  // A change made in another household waits on this phone
  await p.evaluate(
    () =>
      new Promise<void>(resolve => {
        const q = indexedDB.open("list:shopping-dev");
        q.onsuccess = () => {
          const tx = q.result.transaction("ops", "readwrite"),
            id = "otherhouse" + Date.now();
          tx.objectStore("ops").put(
            {
              household: "99999999",
              reducer: "addList",
              args: { changeId: id, clientAt: Date.now(), listUid: "L" + id, name: "Not ours" },
            },
            id,
          );
          tx.oncomplete = () => {
            q.result.close();
            resolve();
          };
        };
      }),
  );
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  await until(s => s.includes("Eggs"), 10000);

  await serve();
  check(
    "a change made in another household is refused, and says so",
    await until(s => s.includes("made in another household could not be saved") && !s.includes("Not ours"), 30000),
    (await text()).slice(0, 300),
  );
  check(
    "with the server back, the waiting change goes through",
    await until(s => s.includes("Eggs") && !/changes? waiting|Offline|Saving \d/.test(s), 30000),
    (await text()).slice(0, 160),
  );
  // Changes go one at a time: the database is read once the phone has none left.
  let after = await kept();
  for (let i = 0; i < 100 && after.ops.length; i++) {
    await sleep(100);
    after = await kept();
  }
  const me = await asPhone(p);
  await sleep(800);
  const names = me.keeper.home.view("my_items").map((x: any) => x.name as string);
  me.disconnect();
  check(
    "…and is in the household's log, once each",
    ["Milk", "Juice", "Eggs", "Flour", "Sugar"].every(n => names.filter(x => x === n).length === 1),
    names.join(","),
  );
  check(
    "nothing is left waiting in the storage",
    after.ops.length === 0 && after.items.length === 5,
    JSON.stringify([after.ops.length, after.items]),
  );

  // A browser that refuses IndexedDB (some private windows): localStorage holds the list and the waiting changes
  await p.evaluateOnNewDocument(() => {
    IDBFactory.prototype.open = () => {
      throw new Error("refused");
    };
  });
  await p.reload({ waitUntil: "domcontentloaded" });
  await until(s => s.includes("Milk"));
  await saved();
  await sleep(600);
  await stop();
  await add("Salt");
  await until(s => s.includes("Salt"));
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  check(
    "without IndexedDB, the list and a waiting change still survive reopening",
    await until(s => s.includes("Milk") && s.includes("Salt"), 10000),
    (await text()).slice(0, 200),
  );
} finally {
  await browser.close();
  await stop();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
