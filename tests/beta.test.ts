// The way to the Android app's test group: offered on Android in the browser, and to nobody else. And what the first
// page shows a visitor.
//   npm run test:beta       (needs npm run dev)
import { fileURLToPath } from "node:url";
import { later as past } from "./phones.ts";
import fs from "node:fs";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url)),
  GROUP = "https://groups.google.com/g/7day-pantry-closed-testing/about";
const ANDROID =
    "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  WINDOW =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36",
  IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  ASK = "Help test the Android app.",
  LINE = "Android beta",
  NEXT = "Joined the group?",
  APP_LINE = "Get the Android app",
  OPT_IN = "https://play.google.com/apps/testing/com.sevendaypantry.app";
const BOTH = [GROUP, OPT_IN].join();
fs.mkdirSync(SHOTS, { recursive: true });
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
  args: ["--no-sandbox"],
});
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
        const b = [...document.querySelectorAll<HTMLElement>("button:not(:disabled), a")]
          .filter(x => x.getAttribute("aria-label") === l || x.textContent?.trim() === l)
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
const inMenu = async (p: Page) => {
  await p.evaluate(() =>
    ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === "More") as HTMLElement).click(),
  );
  await until(p, s => s.includes("Send feedback"));
  const there = (await text(p)).includes(LINE);
  await tap(p, "Done");
  await sleep(200);
  return there;
};
/** Someone who only opened the page. */
async function visitor(agent: string, at = "/") {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (agent) await p.setUserAgent(agent);
  await p.goto(APP + at);
  await until(p, s => s.includes("Privacy policy"));
  await sleep(500);
  return p;
}
const steps = (p: Page) => p.$$eval(".android-test a", all => all.map(a => a.getAttribute("href")).join()),
  demoLink = (p: Page) =>
    p.$$eval("a", all => all.find(a => a.textContent === "Try the demo")?.getAttribute("href") ?? "");
/** Someone in a new household with one thing on the list. The code is put off, or noted as saved. */
async function someone(agent: string, before?: (p: Page) => Promise<unknown>) {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (agent) await p.setUserAgent(agent);
  await before?.(p);
  await p.goto(APP);
  await until(p, s => s.includes("New household"));
  await p.type("input[autocomplete=given-name]", "Ruth");
  await tap(p, "Start a new household");
  return p;
}
/** Saves a recovery code from the notice on the list, as a person does. */
const save = async (p: Page) => {
  await p.waitForSelector(".bottombar");
  await tap(p, "Create a recovery code");
  await until(p, s => s.includes("last four characters"));
  const code = await p.$eval(".join-code", e => e.textContent!.trim());
  await p.type(".recovery input", code.slice(-4));
  await sleep(100);
  await p.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>(".recovery button")]
      .find(b => b.textContent === "Done" && !b.disabled)
      ?.click(),
  );
  await until(p, s => !s.includes("last four characters"));
};
const add = async (p: Page, name: string) => {
  await p.waitForSelector(".addbox input");
  await p.type(".addbox input", name);
  await p.keyboard.press("Enter");
  await until(p, s => s.includes(name));
};

try {
  await Promise.all([
    (async () => {
      const p = await someone(ANDROID);
      await save(p);
      await add(p, "Radish");
      check("the notice waits for the other questions", !(await text(p)).includes(ASK));
      await tap(p, "Got it");
      await until(p, s => s.includes("Send error reports?"));
      check("…one at a time", !(await text(p)).includes(ASK));
      await tap(p, "No");
      check(
        "on Android, the list asks for testers",
        await until(p, s => s.includes(ASK)),
        (await text(p)).slice(0, 400),
      );
      await p.screenshot({ path: SHOTS + "beta-1-notice.png" });
      await tap(p, "Not now");
      check("…and stops when told so", await until(p, s => !s.includes(ASK)));
      await p.reload();
      await until(p, s => s.includes("Radish"));
      await sleep(500);
      check("…for good, with no second step", !(await text(p)).includes(ASK) && !(await text(p)).includes(NEXT));
      check("More keeps the way there", await inMenu(p));
      await p.evaluate(() =>
        (
          [...document.querySelectorAll(".bottombar button")].find(b => b.textContent === "More") as HTMLElement
        ).click(),
      );
      await until(p, s => s.includes(LINE));
      await p.screenshot({ path: SHOTS + "beta-2-more.png" });
      const looks = await p.evaluate(
        l =>
          [
            [...document.querySelectorAll("a.menu-item")].find(a => a.textContent!.includes(l))!,
            document.querySelector("button.menu-item")!,
          ].map(e => {
            const c = getComputedStyle(e);
            return [c.color, c.textDecorationLine, c.fontSize].join();
          }),
        LINE,
      );
      check("…as a line like the others", looks[0] === looks[1], looks.join(" | "));
      check(
        "…to the group's page",
        (await p.evaluate(
          l => [...document.querySelectorAll("a")].find(a => a.textContent!.includes(l))?.href,
          LINE,
        )) === GROUP,
      );
      check(
        "…and the app's own page under it",
        (await p.evaluate(
          l =>
            [...document.querySelectorAll("a.menu-item")].find(a => a.textContent!.includes(l))?.getAttribute("href"),
          APP_LINE,
        )) === OPT_IN,
      );
    })(),
    (async () => {
      const p = await visitor(ANDROID);
      check("on Android, the first page asks a visitor", (await text(p)).includes(ASK) && (await steps(p)) === BOTH);
      check(
        "…with the way to the demo below signing up",
        (await demoLink(p)) === "/demo" &&
          (await p.$$eval("button, a", all => all.map(e => e.textContent).join("|"))) ===
            "Try the demo|New household|Have a code?|1. Join group|2. Get app|Privacy policy",
      );
      const main = () => p.$$eval("main button", all => all.map(b => `${b.textContent}${b.matches(".primary:enabled") ? "!" : ""}`)); // prettier-ignore
      check(
        "the keyboard stays away until it's asked for",
        (await p.evaluate(() => document.activeElement?.tagName)) !== "INPUT",
      );
      await tap(p, "Start a new household");
      check(
        "without a name, New household says what is missing and goes there",
        (await until(p, s => s.includes("Enter your first name."))) &&
          (await p.evaluate(() => document.activeElement?.getAttribute("autocomplete"))) === "given-name",
      );
      await p.type("input", "Vic");
      check("…until something is typed", !(await text(p)).includes("Enter your first name."));
      check("a name is all it takes to start", (await main()).includes("New household!"), (await main()).join());
      check(
        "…so Join isn't there without a code",
        !(await main()).some(b => b.startsWith("Join")),
        (await main()).join(),
      );
      check("the features are under that", /New household[^]*Have a code\?\s+Help test the Android app[^]*Get app\s+Features\s+Plan meals/.test(await text(p)), await text(p)); // prettier-ignore
      await p.evaluate(() => scrollTo(0, 0));
      await p.screenshot({ path: SHOTS + "beta-4-first.png", fullPage: true });
      await tap(p, "Have a code?");
      const box = "input[placeholder^='From an invite']",
        top = () => p.$eval(box, e => Math.round(e.getBoundingClientRect().top)),
        was = await top();
      await p.type(box, "ABCD");
      check("with a code typed, Join is there and the box hasn't moved", (await main()).includes("Join") && (await top()) === was); // prettier-ignore
      check(
        "…and nobody starts a household by mistake",
        !(await main()).some(b => b.startsWith("New household")),
        (await main()).join(),
      );
      await p.screenshot({ path: SHOTS + "beta-4b-code.png", fullPage: true });
      await tap(p, "Back");
      check("Back forgets the code and keeps the name", (await main()).includes("New household!") && (await p.$eval("input", e => e.value)) === "Vic" && !(await p.$(box))); // prettier-ignore
      await Promise.all([p.waitForNavigation(), tap(p, "Try the demo")]);
      await until(p, s => s.includes("Bananas"));
      check("…and so does the demo", (await text(p)).includes(ASK) && (await steps(p)) === BOTH);
      check("…before the tip about the circle", !(await text(p)).includes("Tap the circle"));
      await p.screenshot({ path: SHOTS + "beta-5-demo.png" });
      await tap(p, "Not now");
      check("…until told to stop", await until(p, s => !s.includes(ASK) && s.includes("Tap the circle")));
      check("…with the way there in More", await inMenu(p));
    })(),
    (async () => {
      // Chrome's password manager, as far as a page sees it
      const manager = (p: Page) =>
        p.evaluateOnNewDocument(() => {
          navigator.credentials.store = async (c: any) =>
            void localStorage.setItem("test.kept", `${c.id}|${c.password}`);
          navigator.credentials.get = async () =>
            ({ password: localStorage.getItem("test.kept")?.split("|")[1] }) as unknown as Credential;
        });
      const p = await someone(ANDROID, manager);
      await p.waitForSelector(".bottombar");
      const full = "Household can't be recovered if this device is lost.";
      check("a new household is told in one line that it has no recovery code", (await until(p, s => s.includes("No recovery code"))) && !(await text(p)).includes(full)); // prettier-ignore
      await add(p, "Radish");
      await add(p, "Leeks");
      check("…also with two things in it", !(await text(p)).includes(full));
      await p.screenshot({ path: SHOTS + "beta-8-line.png" });
      await add(p, "Plums");
      check("…and in full once there are three", await until(p, s => s.includes(full)));
      await p.screenshot({ path: SHOTS + "beta-9-full.png" });
      await tap(p, "Create a recovery code");
      await until(p, s => s.includes("last four characters"));
      await p.screenshot({ path: SHOTS + "beta-10-code.png" });
      const code = await p.$eval(".join-code", e => e.textContent!.trim());
      await tap(p, "Save to password manager");
      await sleep(200);
      check("the browser's password manager gets the code under the person's name", (await p.evaluate(() => localStorage.getItem("test.kept"))) === `Ruth|${code}`); // prettier-ignore
      check("…and the last characters are still asked for", await p.$$eval(".recovery button", bs => bs.find(b => b.textContent === "Done")!.disabled)); // prettier-ignore
      const q = await (await browser.createBrowserContext()).newPage();
      await q.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await manager(q);
      await q.goto(APP);
      await until(q, s => s.includes("New household"));
      await q.evaluate(c => localStorage.setItem("test.kept", `Ruth|${c}`), code);
      await tap(q, "Have a code?");
      await tap(q, "I have a recovery code");
      await q.screenshot({ path: SHOTS + "beta-11-recover.png" });
      await tap(q, "Use password manager");
      check(
        "signing in, it fills in the code",
        (await until(q, s => !s.includes("Use password manager"))) &&
          (await q.$$eval("button", bs => bs.some(b => b.textContent === "Sign in" && !b.disabled))),
      );
      const w = await someone(WINDOW, manager);
      await w.waitForSelector(".bottombar");
      await tap(w, "Create a recovery code");
      await until(w, s => s.includes("last four characters"));
      check("the Android app's window has no such button", !(await text(w)).includes("password manager"));
    })(),
    (async () => {
      const p = await visitor(ANDROID, "/join#ABCD-EFGH-JKLM-NPQR-STUV");
      check("someone invited isn't asked", !(await text(p)).includes(ASK) && (await demoLink(p)) === "");
      check(
        "…and sees Join and no features",
        /Join/.test(await text(p)) && !/New household|Features/.test(await text(p)),
      );
      await p.screenshot({ path: SHOTS + "beta-4c-invited.png", fullPage: true });
    })(),
    (async () => {
      const p = await visitor("");
      check("a visitor at a computer sees the demo only", (await demoLink(p)) === "/demo" && !(await steps(p)));
      await p.screenshot({ path: SHOTS + "beta-6-computer.png", fullPage: true });
    })(),
    (async () => {
      const p = await visitor(WINDOW);
      check("the app's own window doesn't ask", (await demoLink(p)) === "/demo" && !(await steps(p)));
      const q = await visitor(WINDOW + " Reddit/2026.50.0");
      check("…and another app's window does", (await steps(q)) === BOTH);
    })(),
    (async () => {
      const p = await visitor(IPHONE);
      check(
        "an iPhone has the demo too, before the app is on its Home Screen",
        (await text(p)).includes("Home Screen") && (await demoLink(p)) === "/demo" && !(await steps(p)),
        (await text(p)).slice(0, 200),
      );
      check("…and the features", (await text(p)).includes("Share shopping lists"));
      await p.screenshot({ path: SHOTS + "beta-7-iphone.png", fullPage: true });
    })(),
    (async () => {
      const p = await someone(ANDROID);
      await save(p);
      await add(p, "Radish");
      await tap(p, "Got it");
      await tap(p, "No");
      await until(p, s => s.includes(ASK));
      const ctx = p.browserContext(),
        opened = new Promise<string>(y =>
          ctx.on("targetcreated", t => {
            if (t.url().includes("google") || t.type() === "page") y(t.url());
          }),
        );
      await tap(p, "Join group");
      check(
        "Join group opens a page of its own",
        await Promise.race([opened.then(() => true), sleep(4000).then(() => false)]),
      );
      check("…and the second step takes its place", await until(p, s => !s.includes(ASK) && s.includes(NEXT)));
      await p.bringToFront();
      await p.reload();
      check("…still there after a reload", await until(p, s => s.includes("Radish") && s.includes(NEXT)));
      await p.screenshot({ path: SHOTS + "beta-3-app.png" });
      check(
        "…to the page for testers",
        (await p.evaluate(() =>
          [...document.querySelectorAll<HTMLAnchorElement>(".hint a")]
            .find(a => a.textContent === "Get app")
            ?.getAttribute("href"),
        )) === OPT_IN,
      );
      await tap(p, "Not now");
      check("…and stops when told so", await until(p, s => !s.includes(NEXT)));
    })(),
    (async () => {
      const p = await someone(ANDROID);
      await past(p);
      await add(p, "Radish");
      await tap(p, "Got it");
      await sleep(300);
      await tap(p, "No", 1500);
      await sleep(500);
      check(
        "without a recovery code, that comes first",
        !(await text(p)).includes(ASK) && (await text(p)).includes("No recovery code"),
        (await text(p)).slice(0, 300),
      );
    })(),
    (async () => {
      const p = await someone(ANDROID, p =>
        p.evaluateOnNewDocument(() => {
          if (!sessionStorage.getItem("opened")) {
            sessionStorage.setItem("opened", "1");
            Object.defineProperty(document, "referrer", { value: "android-app://com.sevendaypantry.app/" });
          }
        }),
      );
      await save(p);
      await add(p, "Radish");
      await tap(p, "Got it");
      await tap(p, "No");
      await sleep(600);
      check(
        "the app from Google Play doesn't ask for testers of itself",
        !(await text(p)).includes(ASK) && !(await inMenu(p)),
        (await text(p)).slice(0, 300),
      );
      await p.reload();
      await until(p, s => s.includes("Radish"));
      await sleep(500);
      check("…nor when it loads again", !(await text(p)).includes(ASK) && !(await inMenu(p)));
    })(),
    (async () => {
      // As the page of a server that isn't the app's own (gateway/files.ts)
      const p = await someone(ANDROID, p =>
        p.evaluateOnNewDocument(`new MutationObserver((_, o) => {
          if (!document.head) return;
          const m = document.createElement("meta");
          m.name = "without";
          m.content = "android";
          document.head.append(m);
          o.disconnect();
        }).observe(document, { childList: true, subtree: true })`),
      );
      await save(p);
      await add(p, "Radish");
      await tap(p, "Got it");
      await tap(p, "No");
      await sleep(600);
      check("another server's app doesn't ask", !(await text(p)).includes(ASK) && !(await inMenu(p)));
    })(),
    (async () => {
      const p = await someone("");
      await save(p);
      await add(p, "Radish");
      await tap(p, "Got it");
      await tap(p, "No");
      await sleep(600);
      check("a computer is not asked", !(await text(p)).includes(ASK) && !(await inMenu(p)));
    })(),
  ]);
} finally {
  await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
