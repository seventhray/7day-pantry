// Shared by the browser suites about encrypted households: a phone of its own, and what a person does on it.
import { fileURLToPath } from "node:url";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
export type { Page };
export const APP = process.env.LIST_APP ?? "http://127.0.0.1:4280",
  root = fileURLToPath(new URL("..", import.meta.url));
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const odd: string[] = [];
export const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + String(extra).slice(0, 600) + ")" : ""}`);
};
// A fresh copy has no folder for the pictures.
mkdirSync(root + "tests/screens", { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
/** expected: what this suite brings about itself, and is no surprise. */
export async function phone(who: string, expected?: RegExp) {
  const ctx = await browser.createBrowserContext(),
    p = await ctx.newPage();
  await ctx.overridePermissions(APP, ["clipboard-read", "clipboard-write"]);
  await p.setViewport({ width: 384, height: 795, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on("pageerror", e => {
    const t = `${e instanceof Error ? e.message : e}`;
    if (!expected?.test(t)) odd.push(`${who}: ${t}`);
  });
  p.on("console", m => {
    const t = m.text();
    if (/household:|rule broke/.test(t) && !expected?.test(t)) odd.push(`${who}: ${t}`);
  });
  return p;
}
export async function done() {
  check("nothing went wrong on the way", odd.length === 0, odd.join(" | "));
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
export const db = (q: string) =>
  execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
/** The number of the household a phone is in. */
export const houseOf = async (p: Page) =>
  Number(
    /(\d+)\s*$/.exec(
      db(
        `SELECT household_id FROM sealed_home WHERE pub = '${await p.evaluate(`import("/src/store.ts").then(() => JSON.parse(localStorage.getItem("list.home:list:shopping-dev")).home)`)}'`,
      ).trim(),
    )?.[1],
  );
export const text = (p: Page) => p.evaluate(() => document.body.innerText);
export const until = async (p: Page, f: (s: string) => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p).catch(() => ""))) return true;
    await sleep(80);
  }
  return false;
};
export const tap = async (p: Page, label: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (
      await p.evaluate(l => {
        const b = [...document.querySelectorAll("button")]
          .filter(
            x =>
              !x.disabled &&
              (x.getAttribute("aria-label") === l ||
                x.textContent?.trim() === l ||
                (/^Edit ./.test(l) && x.title === l)),
          )
          .at(-1);
        b?.click();
        return !!b;
      }, label)
    )
      return true;
    await sleep(80);
  }
  return false;
};
export const menu = async (p: Page, label: string) => {
  await tap(p, "More");
  await p.waitForSelector(".menu-item");
  await p.evaluate(
    l =>
      (
        [...document.querySelectorAll(".menu-item")].find(b => b.querySelector("b")?.textContent === l) as HTMLElement
      ).click(),
    label,
  );
};
export const put = async (p: Page, sel: string, s: string) => {
  await p.waitForSelector(sel);
  await p.click(sel, { count: 3 });
  await p.type(sel, s);
};
export const add = async (p: Page, name: string) => {
  await p.waitForSelector(".addbox input", { timeout: 6000 });
  await p.type(".addbox input", name);
  await p.keyboard.press("Enter");
};
export const codeOn = async (p: Page, n: number) =>
  ((await text(p)).match(new RegExp(`(?:[A-Z2-9]{4}-){${n - 1}}[A-Z2-9]{4}(?![-A-Z2-9])`))?.[0] ?? "").replace(
    /-/g,
    "",
  );
export const heldBy = (p: Page, words: RegExp) =>
  p.evaluate(async src => {
    const re = new RegExp(src),
      left: string[] = [];
    for (const d of await indexedDB.databases())
      await new Promise<void>(r => {
        const q = indexedDB.open(d.name!);
        q.onsuccess = () => {
          const db = q.result,
            names = [...db.objectStoreNames];
          if (!names.length) {
            db.close();
            return r();
          }
          const tx = db.transaction(names);
          for (const n of names) {
            const g = tx.objectStore(n).getAll();
            g.onsuccess = () => {
              if (re.test(JSON.stringify(g.result))) left.push(`${d.name}.${n}`);
            };
          }
          tx.oncomplete = () => {
            db.close();
            r();
          };
        };
      });
    if (re.test(JSON.stringify({ ...localStorage }))) left.push("localStorage");
    return left;
  }, words.source);
/** After starting or joining: the list, whatever lies over it. */
export const inside = (p: Page) => p.waitForSelector(".bottombar", { timeout: 20_000 });
export const begin = async (p: Page, name: string) => {
  await p.goto(APP);
  await until(p, s => s.includes("New household"));
  await put(p, "input[autocomplete=given-name]", name);
  await tap(p, "Start a new household");
  await inside(p);
  await until(p, s => s.includes("Groceries"));
};
export const inviteFrom = async (p: Page) => {
  await menu(p, "Household");
  await until(p, s => s.includes("reate invite code") || s.includes("Replace code") || /Code\s*[A-Z2-9]{4}-/.test(s));
  if (!/Code\s*[A-Z2-9]{4}-/.test(await text(p))) await tap(p, "Create invite code");
  await until(p, s => /Code\s*[A-Z2-9]{4}-/.test(s));
  const c = await codeOn(p, 5);
  await tap(p, "Done");
  return c;
};
