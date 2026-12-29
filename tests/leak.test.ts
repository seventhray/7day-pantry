// The promise of docs/ENCRYPTION.md, tested whole: the app is used with made-up words everywhere, and none of them may
// be in anything the phones send, in any file the server writes, or in what the gateway says. The same is done with a
// readable household first, where they have to be found, so the search is known to work. A server, gateway and build of
// its own.
//   npm run test:leak
import { fileURLToPath } from "node:url";
import { TOOLS } from "../gateway/settings.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const root = fileURLToPath(new URL("..", import.meta.url)),
  web = path.join(root, "web"),
  S = TOOLS,
  keys = path.join(S, "config");
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra.slice(0, 900) : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Each is said in one place of the app only. */
const WORDS = {
  person: "Quillonar",
  second: "Brandywix",
  item: "Zanzifruit",
  note: "Quibbernote",
  store: "Vexomart",
  list: "Plimlist",
  section: "Drummsection",
  recipe: "Flumgudge",
  ingredient: "skrimshanks",
  step: "Whifflepuff",
  meal: "Dinglemeal",
  imported: "Grumbleroot",
  renamed: "Tintinnab",
  also: "Mumblecorn",
  tag: "sprocketag",
  source: "Yarborough",
};
const found = (hay: Buffer) =>
  Object.entries(WORDS)
    .filter(
      ([, w]) =>
        hay.includes(w) ||
        hay.includes(w.toLowerCase()) ||
        hay.includes(Buffer.from(w).toString("base64").slice(0, -4)) ||
        hay.includes(encodeURIComponent(w)),
    )
    .map(([k]) => k);

async function use(readable: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-leak-")),
    data = path.join(dir, "data"),
    dist = `dist-leak-${readable ? "r" : "s"}`,
    kids: ChildProcess[] = [],
    out: Buffer[] = [],
    asked: Buffer[] = [];
  fs.mkdirSync(data);
  // Stopped half way, it leaves no server on these ports: the next suite would talk to that one
  process.on("exit", () => {
    for (const p of kids) p.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const run = (cmd: string, args: string[], env = {}) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", d => out.push(d));
    p.stderr.on("data", d => out.push(d));
    kids.push(p);
    return p;
  };
  const up = async (u: string) => {
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(u).then(
          r => r.ok,
          () => false,
        )
      )
        return;
      await sleep(150);
    }
    throw new Error(`${u} did not start`);
  };
  // Everything outside: a search engine, the two models. What they are asked is kept apart: it is only what someone
  // asked for.
  const outside = http.createServer(async (req, res) => {
    asked.push(Buffer.from(req.url ?? ""));
    for await (const c of req) asked.push(c);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ results: [], choices: [{ message: { content: "none" } }] }));
  });
  await new Promise<void>(r => outside.listen(8893, "127.0.0.1", () => r()));
  run(path.join(S, "bin/current/spacetimedb-standalone"), [
    "start",
    "--listen-addr",
    "127.0.0.1:3043",
    "--data-dir",
    data,
    "--jwt-key-dir",
    keys,
  ]);
  await up("http://127.0.0.1:3043/v1/ping");
  execFileSync(
    "bin/stdb",
    ["publish", "--server", "http://127.0.0.1:3043", "--module-path", "server", "-y", "shopping-leak"],
    { cwd: root, stdio: "ignore" },
  );
  // For the one in words, to compare with: a server makes none unless told to
  execFileSync(
    "bin/stdb",
    [
      "sql",
      "-s",
      "http://127.0.0.1:3043",
      "shopping-leak",
      "INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, true, 100)",
    ],
    { cwd: root, stdio: "ignore" },
  );
  execFileSync("npx", ["vite", "build", "--outDir", dist, "--emptyOutDir"], {
    cwd: web,
    env: { ...process.env, VITE_DB: "shopping-leak", ...(readable ? { VITE_READABLE: "1" } : {}) },
    stdio: "ignore",
  });
  const APP = "http://127.0.0.1:4296",
    errors = path.join(dir, "errors.json"),
    OUT = "http://127.0.0.1:8893";
  run("node", ["gateway/main.ts"], {
    LIST_PORT: "4296",
    LIST_DB: "shopping-leak",
    LIST_STDB: "http://127.0.0.1:3043",
    LIST_DIST: `web/${dist}`,
    LIST_ERRORS: errors,
    LIST_MODELS: "/nonexistent",
    LIST_LLM: `${OUT}/llm`,
    LIST_OCR: `${OUT}/ocr`,
    LIST_SEARXNG: `${OUT}/search`,
  });
  await up(APP);
  const browser = await puppeteer.launch({
      executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox"],
    }),
    sent: Buffer[] = [],
    odd: string[] = [];
  let mark = 0,
    markAsked = 0,
    found1 = "",
    link = "",
    receipt = false;
  try {
    const phone = async () => {
      const p = await (await browser.createBrowserContext()).newPage(),
        cdp = await p.createCDPSession();
      await p.setViewport({ width: 384, height: 795, isMobile: true, hasTouch: true });
      await cdp.send("Network.enable", { maxPostDataSize: 10_000_000 });
      cdp.on("Network.webSocketFrameSent", e => {
        sent.push(Buffer.from(e.response.payloadData, e.response.opcode === 2 ? "base64" : "utf8"));
      });
      cdp.on("Network.requestWillBeSent", e => {
        sent.push(
          Buffer.from(
            `${e.request.method} ${e.request.url} ${JSON.stringify(e.request.headers)} ${e.request.postData ?? ""}`,
          ),
        );
      });
      p.on("pageerror", e => odd.push(String(e)));
      return p;
    };
    const text = (p: Page) => p.evaluate(() => document.body.innerText).catch(() => ""),
      until = async (p: Page, f: (s: string) => boolean, ms = 10_000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (f(await text(p))) return true;
          await sleep(80);
        }
        console.log("      (not seen)", f.toString().slice(0, 100));
        return false;
      };
    const tap = async (p: Page, l: string, sel = "button") => {
      for (let i = 0; i < 50; i++) {
        if (
          await p.evaluate(
            (l, sel) => {
              const b = [...document.querySelectorAll<HTMLButtonElement>(sel)]
                .filter(
                  b =>
                    !b.disabled &&
                    ((b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l ||
                      b.getAttribute("aria-label") === l ||
                      (/^Edit ./.test(l) && b.title === l)),
                )
                .pop();
              b?.click();
              return !!b;
            },
            l,
            sel,
          )
        )
          return;
        await sleep(80);
      }
      console.log("      (no button)", l);
    };
    const menu = async (p: Page, l: string) => {
        await tap(p, "More", ".bottombar button");
        await p.waitForSelector(".menu-item");
        await tap(p, l, ".menu-item");
      },
      type = async (p: Page, sel: string, s: string) => {
        await p.waitForSelector(sel);
        await p.click(sel, { count: 3 });
        await p.type(sel, s);
      };
    const start = async (p: Page, name: string) => {
        await until(p, s => s.includes("Your first name"));
        await type(p, "input[autocomplete=given-name]", name);
        await sleep(200);
      },
      past = async (p: Page) => {
        if (!readable) {
          await until(p, s => s.includes("last four characters"));
          await tap(p, "Later");
        }
        await until(p, s => s.includes("Groceries"));
      };
    const a = await phone();
    await a.goto(APP);
    await start(a, WORDS.person);
    await tap(a, "Start a new household");
    await past(a);
    // The list, a store, sections, another list
    await tap(a, "Add a store");
    await type(a, "input[aria-label='Store name']", WORDS.store);
    await tap(a, "Add");
    await sleep(300);
    await tap(a, "Done");
    await sleep(200);
    await type(a, "input[aria-label='Add an item']", `2 lb ${WORDS.item} (${WORDS.note})`);
    await a.keyboard.press("Enter");
    await until(a, s => s.includes(WORDS.item));
    await a.click(".list-name");
    await sleep(300);
    await tap(a, "New list");
    await sleep(300);
    const field = await a.$(".sheet input, .inline input");
    if (field) {
      await field.type(WORDS.list);
      await a.keyboard.press("Enter");
      await sleep(300);
    }
    await a.click(".list-name");
    await a.waitForSelector(".list-pick");
    await a.click(".list-pick"); // the first: Groceries
    await sleep(300);
    await menu(a, "Stores");
    await sleep(300);
    await a.evaluate(() => {
      const i = [...document.querySelectorAll<HTMLInputElement>(".sheet input")].find(i =>
        /section/i.test(`${i.placeholder} ${i.ariaLabel}`),
      );
      i?.focus();
    });
    await a.keyboard.type(WORDS.section);
    await a.keyboard.press("Enter");
    await sleep(300);
    await tap(a, "Done");
    await sleep(200);
    // Recipes, by hand and by import, and a meal
    await tap(a, "Recipes", ".bottombar button");
    await tap(a, "New recipe");
    await sleep(300);
    const r = await a.$$(".recipe-edit input, .recipe-edit textarea"),
      put = [WORDS.recipe, WORDS.source, "", `2 ${WORDS.ingredient}`, `${WORDS.step} it.`, "", WORDS.tag];
    for (const [i, el] of r.entries()) if (put[i]) await el.type(put[i]!);
    await tap(a, "Save recipe");
    await until(a, s => s.includes(WORDS.recipe));
    await tap(a, "All recipes");
    await menu(a, "Import and Sort");
    await tap(a, "Import shopping lists", ".menu-item");
    await type(a, "textarea[aria-label='Text to import']", `${WORDS.imported}\n${WORDS.also}`);
    await tap(a, "Read the text");
    await until(a, s => /Items \(\d\)/.test(s));
    await a.evaluate(() => (document.querySelector(".foot .primary") as HTMLElement).click());
    await until(a, s => /Added \d/.test(s));
    await tap(a, "Done");
    await sleep(200);
    await tap(a, "Meals", ".bottombar button");
    await until(a, s => s.includes("This week"));
    await a.evaluate(() =>
      (
        [...document.querySelectorAll("button")].find(b =>
          /^Add a meal on /.test(b.getAttribute("aria-label") ?? ""),
        ) as HTMLElement
      ).click(),
    );
    await sleep(300);
    await a.keyboard.type(WORDS.meal);
    await a.keyboard.press("Enter");
    await until(a, s => s.includes(WORDS.meal));
    await tap(a, "Plan", ".bottombar button");
    await sleep(200);
    // Shopping, error reports on, and someone else joins
    await tap(a, "Shop", ".bottombar button");
    await sleep(300);
    await a.evaluate(() => (document.querySelector("li.row button.check") as HTMLElement)?.click());
    await sleep(400);
    await a.evaluate(() => {
      localStorage.setItem("list.reports", JSON.stringify("yes"));
      setTimeout(() => {
        throw new Error("made to break");
      }, 0);
    });
    await sleep(500);
    await tap(a, "Plan", ".bottombar button");
    await menu(a, "Household");
    await until(a, s => s.includes("Invite a member"));
    if (!readable) await tap(a, "Create invite code");
    await until(a, s => /Code\s*[A-Z2-9]{4}-/.test(s));
    const code = (await text(a)).match(/Code\s*((?:[A-Z2-9]{4}-)+[A-Z2-9]{4})/)![1]!.replace(/-/g, "");
    await type(a, ".sheet label input", WORDS.renamed);
    await a.keyboard.press("Tab");
    await sleep(400);
    await tap(a, "Done");
    const b = await phone();
    await b.goto(readable ? `${APP}/join/${code}` : `${APP}/join#${code}`);
    await start(b, WORDS.second);
    await tap(b, "Join");
    await past(b);
    const both = await until(b, s => s.includes(WORDS.item));
    await type(b, "input[aria-label='Add an item']", `${WORDS.item} (${WORDS.note} again)`);
    await b.keyboard.press("Enter");
    await sleep(1200);
    if (!readable)
      check(
        "(the invite's code goes nowhere either)",
        !Buffer.concat(sent).includes(code) && !Buffer.concat(sent).includes(code.match(/.{4}/g)!.join("-")),
      );
    check(
      `(${readable ? "readable" : "encrypted"}: two phones used it all)`,
      both && !odd.filter(x => !/made to break/.test(x)).length,
      odd.join(" | "),
    );
    mark = sent.length;
    markAsked = asked.length;
    if (!readable) {
      // What someone asks for: only that goes out. Looking a product up, saving its page's link, and sending a receipt
      // the phone can't read.
      await tap(a, "Add a store");
      await type(a, "input[aria-label='Store name']", "Samsfield");
      await type(a, "input[aria-label='Store website']", "wegmans.com");
      await tap(a, "Add");
      await sleep(400);
      await tap(a, "Done");
      await sleep(300);
      await a.evaluate(
        w =>
          [...document.querySelectorAll<HTMLElement>("button[title^='Edit ']")].find(b => b.title.includes(w))?.click(),
        WORDS.item,
      );
      await sleep(500);
      const inStore = (l: string) =>
        a.evaluate(l => {
          const o = [...document.querySelectorAll(".storeopt")].find(e => e.textContent!.includes("Samsfield"));
          const b = [...(o?.querySelectorAll<HTMLElement>("button, a") ?? [])].find(
            b => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(l) || b.textContent?.trim() === l,
          );
          if (b?.tagName === "A") return (b as HTMLAnchorElement).href;
          b?.click();
          return b ? "ok" : "";
        }, l);
      await a.evaluate(() => {
        const b = [...document.querySelectorAll<HTMLElement>(".sheet button")].find(
          b => b.textContent?.trim() === "Samsfield",
        );
        b?.click();
      });
      await sleep(400);
      found1 = await inStore("Find");
      await sleep(1200);
      link = await inStore("Search");
      await inStore("Paste link");
      await sleep(200);
      const f = await a.$("input[aria-label='Product link at Samsfield']");
      if (f) {
        await f.type("https://www.wegmans.com/product/12345/oats");
        await sleep(200);
        await tap(a, "Save link");
      }
      await sleep(800);
      await a.keyboard.press("Escape");
      await sleep(300);
      await tap(a, "Scan receipt");
      await a.waitForSelector("input[aria-label='Receipt photo']");
      await ((await a.$("input[aria-label='Receipt photo']")) as any).uploadFile(
        fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)),
      );
      receipt = await until(a, s => s.includes("Send it to the server?"), 20_000);
      await tap(a, "Send");
      await sleep(1500);
    }
  } finally {
    await browser.close();
  }
  await sleep(500);
  for (const p of kids.reverse()) {
    p.kill();
    await sleep(300);
  }
  outside.close();
  const files: Record<string, string[]> = {};
  for (const d of fs.readdirSync(dir, { recursive: true, withFileTypes: true }))
    if (d.isFile()) {
      const p = path.join(d.parentPath, d.name),
        f = found(fs.readFileSync(p));
      if (f.length) files[path.relative(dir, p)] = f;
    }
  const later = Buffer.concat(sent.slice(mark)),
    got = {
      sent: found(Buffer.concat(sent.slice(0, mark))),
      files,
      said: found(Buffer.concat(out)),
      asked: found(Buffer.concat(asked.slice(0, markAsked))),
      frames: sent.length,
      after: {
        sent: found(later),
        asked: found(Buffer.concat(asked.slice(markAsked))),
        did: {
          find: later.includes("/api/products?"),
          page: later.includes("/api/page?"),
          photo: later.includes("POST http://127.0.0.1:4296/api/receipt?rows=1"),
          found1,
          receipt,
        },
        link: found(Buffer.from(link)),
        linked: !!link,
      },
    };
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(web, dist), { recursive: true, force: true });
  return got;
}
const control = await use(true),
  inFiles = new Set(Object.values(control.files).flat());
check(
  "a readable household's words are found in what phones send",
  Object.keys(WORDS).every(k => control.sent.includes(k)),
  `not found: ${Object.keys(WORDS).filter(k => !control.sent.includes(k))}`,
);
check(
  "…and in the server's files",
  Object.keys(WORDS).every(k => inFiles.has(k)),
  `not found: ${Object.keys(WORDS).filter(k => !inFiles.has(k))}`,
);
const locked = await use(false);
check(
  "an encrypted household's are in nothing its phones send",
  locked.sent.length === 0 && locked.frames > 20,
  `${locked.sent} (${locked.frames} sent)`,
);
check(
  "…in no file the server or the gateway writes",
  Object.keys(locked.files).length === 0,
  JSON.stringify(locked.files),
);
check("…in nothing they say", locked.said.length === 0, locked.said.join());
check("…and nobody outside is asked about them", locked.asked.length === 0, locked.asked.join());
check(
  "(someone looks a product up, saves a link, and sends a receipt's photo)",
  Object.values(locked.after.did).every(Boolean),
  JSON.stringify(locked.after.did),
);
check(
  "asked for, the item's name goes out and nothing else: not its note, not the store's name",
  locked.after.sent.join() === "item" && locked.after.asked.every(w => w === "item"),
  JSON.stringify(locked.after),
);
check(
  "the link to a store's own search has no note in it",
  !locked.after.link.includes("note"),
  JSON.stringify(locked.after.link),
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
