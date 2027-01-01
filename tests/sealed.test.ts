// Encrypted households on the screen (docs/ENCRYPTION.md): starting, the recovery code, inviting by link, joining,
// taking someone out, signing in on a new phone, leaving, and moving a readable household over. Needs npm run dev.
//   npm run test:sealed
import { audit } from "./audit.ts";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";
import { execFileSync } from "node:child_process";

const APP = process.env.LIST_APP ?? "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url)),
  root = fileURLToPath(new URL("..", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra.slice(0, 600) + ")" : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const odd: string[] = [];
async function phone(who: string, agent = "") {
  const ctx = await browser.createBrowserContext(),
    p = await ctx.newPage();
  await ctx.overridePermissions(APP, ["clipboard-read", "clipboard-write"]);
  if (agent) await p.setUserAgent(agent);
  await p.setViewport({ width: 384, height: 795, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on("pageerror", e => {
    odd.push(`${who}: ${e instanceof Error ? e.message : e}`);
  });
  p.on("console", m => {
    const t = m.text();
    if (/household:|rule broke/.test(t) && !/storage does not answer|Error: refused/.test(t)) odd.push(`${who}: ${t}`);
  });
  return p;
}
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p).catch(() => ""))) return true;
    await sleep(80);
  }
  return false;
};
/** After starting or joining: the list, whatever lies over it. */
const inside = (p: Page) => p.waitForSelector(".bottombar", { timeout: 20_000 });
const tap = async (p: Page, label: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (
      await p.evaluate(l => {
        // Another household on the same device: the tour begins again.
        document.querySelector<HTMLElement>(".sheet:has(.tour) h2 button")?.click();
        const b = [...document.querySelectorAll("button")]
          .filter(x => !x.disabled && (x.getAttribute("aria-label") === l || x.textContent?.trim() === l))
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
const menu = async (p: Page, label: string) => {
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
const put = async (p: Page, sel: string, s: string) => {
  await p.waitForSelector(sel);
  await p.click(sel, { count: 3 });
  await p.type(sel, s);
};
const add = async (p: Page, name: string) => {
  await p.waitForSelector(".addbox input", { timeout: 6000 });
  await p.type(".addbox input", name);
  await p.keyboard.press("Enter");
};
const names = (p: Page) => p.$$eval("section.group .name", els => els.map(e => e.textContent));
const sql = (q: string) =>
  JSON.parse(
    execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q, "--format", "json"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
const codeOn = async (p: Page, n: number) =>
  ((await text(p)).match(new RegExp(`(?:[A-Z2-9]{4}-){${n - 1}}[A-Z2-9]{4}(?![-A-Z2-9])`))?.[0] ?? "").replace(
    /-/g,
    "",
  );

// Starting
const ann = await phone("Ann");
await ann.goto(APP);
await until(ann, s => s.includes("New household"));
await put(ann, "input[autocomplete=given-name]", "Ann");
await tap(ann, "Start a new household");
check(
  "a household starts with its list, and one line about the recovery code",
  await until(ann, s => s.includes("Groceries") && /No recovery code\s+Create/.test(s)),
  await text(ann),
);
await tap(ann, "Create a recovery code");
check(
  "Create shows one, and says what it is for",
  await until(ann, s => /last four characters/.test(s) && /can't be recovered/.test(s)),
  await text(ann),
);
await ann.screenshot({ path: SHOTS + "sealed-1-recovery.png" });
const rc = await codeOn(ann, 6);
check("the code has 24 characters", rc.length === 24, rc);
check(
  "it is not done until its last four letters are typed",
  await ann.$$eval("button", bs => bs.find(b => b.textContent === "Done")!.disabled),
);
await tap(ann, "Later");
check(
  "put off, a notice stays on the list",
  await until(ann, s => s.includes("Groceries") && s.includes("No recovery code")),
  await text(ann),
);
await ann.screenshot({ path: SHOTS + "sealed-2-notice.png" });
await ann.reload();
check("…also after the app is opened again", await until(ann, s => s.includes("No recovery code")));
await add(ann, "Milk");
check("an item goes on the list", await until(ann, s => s.includes("Milk")));
check(
  "the list is up to date",
  (await until(ann, s => !s.includes("Saving"))) &&
    (await ann.waitForSelector(".conn.ok", { timeout: 5000 }).then(
      () => true,
      () => false,
    )),
);

// Inviting and joining
await menu(ann, "Household");
await until(ann, s => s.includes("Create invite code"));
await tap(ann, "Create invite code");
check(
  "an invite shows its code and QR",
  (await until(ann, s => /Code\s*[A-Z2-9]{4}-/.test(s))) && !!(await ann.$("img.qr")),
);
const code = await codeOn(ann, 5);
check("…of 20 characters", code.length === 20, code);
check(
  "Household says it is encrypted, with no codes to compare",
  (await text(ann)).includes("Household data is encrypted.") && !/Household check|List check/.test(await text(ann)),
);
await ann.evaluate(() =>
  [...document.querySelectorAll("h3")].find(h => h.textContent === "Encryption")?.scrollIntoView(),
);
await ann.screenshot({ path: SHOTS + "sealed-3-household.png" });
await tap(ann, "Done");
const bob = await phone("Bob");
await bob.goto(`${APP}/join#${code}`);
check(
  "the link says whose household it is",
  await until(bob, s => /Ann invited you to join Home/.test(s)),
  await text(bob),
);
check("…and its code leaves the address at once", !(await bob.evaluate(() => location.href)).includes(code));
check(
  "the installed app's address has no code on Android",
  !(await bob.$eval("link[rel=manifest]", e => (e as HTMLLinkElement).href)).includes("join"),
);
await bob.screenshot({ path: SHOTS + "sealed-4-join.png" });
await put(bob, "input[autocomplete=given-name]", "Bob");
await tap(bob, "Join");
await inside(bob);
await tap(bob, "Create a recovery code");
check(
  "someone who joined isn't told that all is lost without a code",
  (await until(bob, s => s.includes("invite you again"))) && !(await text(bob)).includes("can't be recovered"),
  await text(bob),
);
await tap(bob, "Later");
check("the other phone has the list", await until(bob, s => s.includes("Milk")), await text(bob));
await add(bob, "Eggs");
check(
  "what one adds the other sees",
  await until(ann, s => s.includes("Eggs")),
  // Failed once on a busy computer (2026-12-24): where was it then?
  `${await text(ann)}\n--- there: ${await text(bob)}\n--- in the box: "${await bob.$eval(".addbox input", e => (e as HTMLInputElement).value).catch(() => "no box")}", focus on ${await bob.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`,
);
check(
  "the first phone hears who joined",
  await until(ann, s => s.includes("Bob joined the household")),
  await text(ann),
);
{
  const p = await phone(
    "iPhone",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
  );
  await p.goto(`${APP}/join#${code}`);
  await until(p, s => s.includes("Add to Home Screen"));
  const m = await p.$eval("link[rel=manifest]", async e => await (await fetch((e as HTMLLinkElement).href)).json());
  check(
    "on an iPhone the page keeps the code, and its manifest leaves the start to the page's address",
    (await p.evaluate(() => location.hash)).includes(code) && !("start_url" in m),
    JSON.stringify(m),
  );
  check("…and shows the code to copy", (await codeOn(p, 5)) === code);
  await p.close();
}

// Saving a recovery code, and using it
await tap(ann, "OK");
await tap(ann, "Create a recovery code");
await until(ann, s => s.includes("last four characters"));
const rc2 = await codeOn(ann, 6);
check("a new code each time", rc2.length === 24 && rc2 !== rc);
await ann.type(".recovery input", rc2.slice(-4).toLowerCase());
await tap(ann, "Done");
check(
  "once its last letters are typed it counts, and the notice goes",
  await until(ann, s => !/last four characters|No recovery code/.test(s) && s.includes("Milk")),
  await text(ann),
);
const ann2 = await phone("Ann's second");
await ann2.goto(APP);
await until(ann2, s => s.includes("New household"));
await tap(ann2, "Have a code?");
await tap(ann2, "I have a recovery code");
await ann2.type(".welcome input", rc2.match(/.{4}/g)!.join("-"));
await tap(ann2, "Sign in");
check(
  "it signed the new phone in as the same person, with no new code to save",
  await until(ann2, s => s.includes("Milk") && s.includes("Eggs") && !s.includes("last four characters"), 12_000),
  await text(ann2),
);
check("the phone of before hears of it", await until(ann, s => s.includes("New sign-in to your account")));
await add(ann2, "Bread");
check(
  "all three phones go on, on the new key",
  (await until(ann, s => s.includes("Bread"))) && (await until(bob, s => s.includes("Bread"))),
);
await sleep(5000);
await add(bob, "Butter");
check(
  "…also after it was changed",
  (await until(ann2, s => s.includes("Butter"))) && (await until(ann, s => s.includes("Butter"))),
);

// A list for one person's devices, and then for the other as well
{
  const lists = async (p: Page) => {
    await p.click(".list-name");
    await p.waitForSelector(".list-pick");
    return p.$$eval(".list-pick > :nth-child(2)", els => els.map(e => e.textContent).join());
  };
  const pick = (p: Page, name: string) =>
    p.evaluate(
      n =>
        [...document.querySelectorAll<HTMLElement>(".list-pick")]
          .find(b => b.querySelector(":nth-child(2)")?.textContent === n)!
          .click(),
      name,
    );
  await lists(ann);
  await tap(ann, "New list");
  await ann.waitForSelector(".share-with input");
  check(
    "a new list asks who to share it with, everyone at first",
    await ann.$eval(".share-with", e => e.textContent === "Share withBob" && e.querySelector("input")!.checked),
    await text(ann),
  );
  await ann.type("input[aria-label='List name']", "Gifts");
  await ann.click(".share-with input");
  await ann.screenshot({ path: SHOTS + "sealed-7-new-list.png" });
  await audit(ann, "accessibility of a new list", check);
  await ann.click(".new-list .primary");
  await until(ann, s => s.includes("Gifts"));
  await add(ann, "Ring");
  await until(ann, s => s.includes("Ring"));
  check(
    "a list of one's own is on one's other device",
    await (async () => {
      for (let i = 0; i < 40; i++) {
        const l = await lists(ann2);
        await tap(ann2, "Done");
        if (l === "Groceries,Gifts") return true;
        await sleep(200);
      }
      return false;
    })(),
  );
  await add(ann, "Butter");
  await sleep(1500);
  check("…and not on the other member's", (await lists(bob)) === "Groceries", await text(bob));
  await bob.screenshot({ path: SHOTS + "sealed-7-not-shared.png" });
  await tap(bob, "Done");
  await bob.type(".addbox input", "Rin");
  await sleep(300);
  check("…nor suggested there", !/Ring/.test(await text(bob)), await text(bob));
  for (let i = 0; i < 3; i++) await bob.keyboard.press("Backspace");
  await lists(ann);
  check("the lists say who sees it", (await text(ann)).includes("Only you"), await text(ann));
  await ann.screenshot({ path: SHOTS + "sealed-7-lists.png" });
  await tap(ann, "Edit lists");
  await ann.waitForSelector(".share-line");
  await ann.screenshot({ path: SHOTS + "sealed-7-edit.png" });
  await tap(ann, "Shared with: Everyone");
  check(
    "the last list everyone has says it stays",
    await until(ann, s => s.includes("One list must be shared with everyone.")),
  );
  await tap(ann, "Done");
  await tap(ann, "Shared with: Only you");
  await ann.waitForSelector(".share-with input");
  await ann.click(".share-with input");
  await sleep(1500);
  check("shared later, the other member has it", (await lists(bob)) === "Groceries,Gifts", await text(bob));
  await pick(bob, "Gifts");
  check("…with what is on it", await until(bob, s => s.includes("Ring")), await text(bob));
  await ann.click(".share-with input");
  check(
    "no longer shared, it leaves that screen",
    await until(bob, s => !s.includes("Ring") && s.includes("Milk")),
    await text(bob),
  );
  await ann.reload();
  await inside(ann);
  await lists(ann);
  await pick(ann, "Groceries");
  await until(ann, s => s.includes("Milk"));
}
await menu(bob, "Household");
await menu(ann, "Household");
check(
  "both devices say the household is encrypted",
  (await until(bob, s => s.includes("Household data is encrypted."))) &&
    (await until(ann, s => s.includes("Household data is encrypted."))),
);
await sleep(300);

// Taking someone out, and leaving
await tap(ann, "Manage Bob");
await sleep(200);
await ann.evaluate(() => ([...document.querySelectorAll(".people .danger-text")][0] as HTMLElement).click());
check("taking someone out asks first", await until(ann, s => s.includes("Remove Bob from the household?")));
await tap(ann, "Remove");
check(
  "someone taken out is told so, and sees nothing of it",
  await until(bob, s => s.includes("You were removed from the household.") && !s.includes("Milk"), 10_000),
  await text(bob),
);
await bob.screenshot({ path: SHOTS + "sealed-6-removed.png" });
await audit(bob, "accessibility of that message", check);
const heldBy = (p: Page, words: RegExp) =>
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
await tap(bob, "Continue");
await until(bob, s => s.includes("Your first name"));
check(
  "…and after Continue the phone holds nothing of it, nor its key",
  (await heldBy(bob, /Milk|Eggs|"keys"/)).length === 0,
  (await heldBy(bob, /Milk|Eggs|"keys"/)).join(),
);
check(
  "…and is off the list of people",
  await until(ann, s => !/\bBob\b/.test(s.split("Invite household member")[0]!)),
  await text(ann),
);
await tap(ann, "Done");
await add(ann, "Secret cake");
check("the others go on", await until(ann2, s => s.includes("Secret cake")));
await bob.reload();
await sleep(1500);
check("…and nothing of it comes back on that phone", !/Milk|Secret/.test(await text(bob)));
// Offline, closed and opened
await ann.evaluate(() => {
  (window as any).__x = 1;
});
const cdp = await ann.createCDPSession();
await cdp.send("Network.enable");
await cdp.send("Network.emulateNetworkConditions", {
  offline: true,
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
});
await add(ann, "Offline onions");
check("offline, an item still goes on", await until(ann, s => s.includes("Offline onions")));
await cdp.send("Network.emulateNetworkConditions", {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
check(
  "…and reaches the others once there is a connection",
  await until(ann2, s => s.includes("Offline onions"), 25_000),
);

// A readable household moves over
const eve = await phone("Eve"),
  fay = await phone("Fay");
await eve.goto(`${APP}/?readable`);
await until(eve, s => s.includes("New household"));
await put(eve, "input[autocomplete=given-name]", "Eve");
await tap(eve, "Start a new household");
await until(eve, s => s.includes("Groceries"));
for (const x of ["Rice", "Beans", "Apples"]) {
  await add(eve, x);
  await until(eve, s => s.includes(x));
}
await menu(eve, "Household");
await until(eve, s => s.includes("Not encrypted yet"));
const old = await codeOn(eve, 3);
await fay.goto(`${APP}/join/${old}`);
await put(fay, "input[autocomplete=given-name]", "Fay");
await tap(fay, "Join");
check("(a readable household with two phones)", old.length === 12 && (await until(fay, s => s.includes("Rice"))));
await sleep(800);
await tap(eve, "Encrypt household");
check(
  "it asks first, and says which phones get the key",
  await until(eve, s => /These 2 devices get the key/.test(s) && /Fay's/.test(s)),
  await text(eve),
);
await eve.screenshot({ path: SHOTS + "sealed-5-move.png" });
await tap(eve, "Encrypt");
check(
  "the household moves over",
  await until(eve, s => s.includes("Household data is encrypted."), 20_000),
  await text(eve),
);
await tap(eve, "Done");
check("…with everything on it", await until(eve, s => ["Rice", "Beans", "Apples"].every(x => s.includes(x))));
check(
  "the other phone goes on by itself",
  await until(fay, s => s.includes("Rice") && s.includes("No recovery code"), 10_000),
  await text(fay),
);
await add(fay, "Dates");
check("…and both can add", await until(eve, s => s.includes("Dates")));
const hid = sql("SELECT household_id FROM sealed_home")[0]
  .rows.map((r: any[]) => Number(r[0]))
  .sort((a: number, b: number) => b - a)[0];
check(
  "no readable row of it is left",
  ["item", "list", "known_item", "section", "store", "recipe", "meal"].every(
    t => sql(`SELECT * FROM ${t} WHERE household_id = ${hid}`)[0].rows.length === 0,
  ) &&
    sql(`SELECT name FROM member WHERE household_id = ${hid}`)[0].rows.every((r: any[]) => r[0] === "") &&
    sql(`SELECT name FROM household WHERE id = ${hid}`)[0].rows[0][0] === "",
);
await menu(fay, "Household");
await until(fay, s => s.includes("Leave household"));
await tap(fay, "Leave household");
await until(fay, s => s.includes("Leave the household?"));
await tap(fay, "Leave");
check(
  "someone who leaves starts over",
  await until(fay, s => s.includes("New household") || s.includes("Your first name")),
  await text(fay),
);
check("…and keeps nothing on the phone", (await heldBy(fay, /Rice|Beans/)).length === 0);
// Someone with two phones, one of them not ready when the household moves: it must cost the other nothing
{
  const hal = await phone("Hal"),
    h2 = await phone("Hal's second");
  await hal.goto(`${APP}/?readable`);
  await until(hal, s => s.includes("New household"));
  await put(hal, "input[autocomplete=given-name]", "Hal");
  await tap(hal, "Start a new household");
  await until(hal, s => s.includes("Groceries"));
  await add(hal, "Figs");
  await until(hal, s => s.includes("Figs"));
  await menu(hal, "Household");
  await tap(hal, "Create recovery code");
  await until(hal, s => s.includes("last four characters"));
  check("a household in words is not told its lists would be gone", !(await text(hal)).includes("can't be recovered"));
  const c1 = await codeOn(hal, 5);
  await hal.type(".recovery input", c1.slice(-4));
  await hal.evaluate(() =>
    ([...document.querySelectorAll(".recovery button")].find(b => b.textContent === "Done") as HTMLElement).click(),
  );
  await until(hal, s => /Created/.test(s));
  await tap(hal, "Done");
  await h2.goto(`${APP}/?readable`);
  await until(h2, s => s.includes("New household"));
  await tap(h2, "Have a code?");
  await tap(h2, "I have a recovery code");
  await h2.type(".welcome input", c1);
  await tap(h2, "Sign in");
  await until(h2, s => s.includes("Figs"));
  await sleep(600);
  const who2 = await h2.evaluate(
    () =>
      JSON.parse(
        atob(localStorage.getItem("list.token:shopping-dev")!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
      ).hex_identity as string,
  );
  await h2.goto("about:blank");
  execFileSync(
    "bin/stdb",
    ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", `DELETE FROM phone_key WHERE identity = 0x${who2}`],
    { cwd: root, stdio: "ignore" },
  );
  await sleep(300);
  await menu(hal, "Household");
  check("the phone that is not ready is named", await until(hal, s => /Not ready: Hal's/.test(s)), await text(hal));
  await tap(hal, "Encrypt household");
  await until(hal, s => s.includes("Encrypt the household?"));
  await tap(hal, "Encrypt");
  await until(hal, s => s.includes("Household data is encrypted."), 20_000);
  await tap(hal, "Done");
  await tap(hal, "Create a recovery code");
  await until(hal, s => s.includes("last four characters"));
  const c2 = await codeOn(hal, 6);
  await hal.type(".recovery input", c2.slice(-4));
  await hal.evaluate(() =>
    ([...document.querySelectorAll(".recovery button")].find(b => b.textContent === "Done") as HTMLElement).click(),
  );
  await until(hal, s => /Created/.test(s));
  await tap(hal, "Done");
  await add(hal, "Dates");
  await until(hal, s => s.includes("Dates"));
  await h2.goto(APP);
  check(
    "it has no key and says so, instead of an old list with a green dot",
    (await until(h2, s => s.includes("This device doesn't have the household's key") && !s.includes("Figs"))) &&
      !(await h2.$(".conn.ok")),
    await text(h2),
  );
  await tap(h2, "Remove this device");
  await until(h2, s => s.includes("Your other devices stay in"));
  await tap(h2, "Remove");
  check(
    "taking it out leaves the person's other phone in",
    (await until(h2, s => s.includes("Your first name"))) &&
      (await add(hal, "Grapes"), await until(hal, s => s.includes("Grapes"))),
    await text(hal),
  );
  await tap(h2, "Have a code?");
  await tap(h2, "I have a recovery code");
  await h2.type(".welcome input", c2);
  await tap(h2, "Sign in");
  check(
    "…and their recovery code still works",
    await until(h2, s => ["Figs", "Dates", "Grapes"].every(x => s.includes(x))),
    await text(h2),
  );
  await hal.close();
  await h2.close();
}
// The answer is lost just as a recovery code is used
{
  const kai = await phone("Kai");
  await kai.goto(APP);
  await until(kai, s => s.includes("New household"));
  await put(kai, "input[autocomplete=given-name]", "Kai");
  await tap(kai, "Start a new household");
  await inside(kai);
  await tap(kai, "Create a recovery code");
  await until(kai, s => s.includes("last four characters"));
  const c = await codeOn(kai, 6);
  await kai.type(".recovery input", c.slice(-4));
  await tap(kai, "Done");
  await until(kai, s => !s.includes("last four characters"));
  await until(kai, s => s.includes("Groceries"));
  await add(kai, "Quinces");
  await until(kai, s => s.includes("Quinces"));
  await sleep(600);
  await kai.close();
  const k2 = await phone("Kai's new");
  await k2.evaluateOnNewDocument(() => {
    const W = WebSocket;
    (window as any).WebSocket = class extends W {
      set onmessage(f: any) {
        super.onmessage = (e: any) => {
          if (!(this as any).mute) f(e);
        };
      }
      get onmessage() {
        return super.onmessage;
      }
      send(d: any) {
        super.send(d);
        const t = typeof d === "string" ? d : new TextDecoder("latin1").decode(d);
        if (/recover_?sealed/i.test(t) && !sessionStorage.getItem("once")) {
          sessionStorage.setItem("once", "1");
          (this as any).mute = true;
        }
      }
    };
  });
  await k2.goto(APP);
  await until(k2, s => s.includes("New household"));
  await tap(k2, "Have a code?");
  await tap(k2, "I have a recovery code");
  await k2.type(".welcome input", c);
  await tap(k2, "Sign in");
  await sleep(9500);
  check("(the answer was lost)", await k2.evaluate(() => sessionStorage.getItem("once") === "1"));
  check(
    "a lost answer to a recovery code costs nothing: the household comes when the connection does",
    await until(k2, s => s.includes("Quinces"), 40_000),
    await text(k2),
  );
  await sleep(5000);
  check("…and the code goes on working", !(await text(k2)).includes("No recovery code"), await text(k2));
  await k2.close();
}
// A phone that refuses IndexedDB, as some private windows do
{
  const ned = await phone("Ned");
  await ned.evaluateOnNewDocument(() => {
    IDBFactory.prototype.open = () => {
      throw new Error("refused");
    };
  });
  await ned.goto(APP);
  await until(ned, s => s.includes("New household"));
  await put(ned, "input[autocomplete=given-name]", "Ned");
  await tap(ned, "Start a new household");
  check(
    "without IndexedDB a household can be started all the same",
    await until(ned, s => s.includes("Groceries"), 15_000),
    await text(ned),
  );
  await add(ned, "Turnips");
  await until(ned, s => s.includes("Turnips"));
  await sleep(800);
  await ned.reload();
  check(
    "…and is there again after a restart, from the server",
    (await until(ned, s => s.includes("Turnips"), 15_000)) &&
      (await ned.waitForSelector(".conn.ok", { timeout: 8000 }).then(
        () => true,
        () => false,
      )),
    await text(ned),
  );
  await ned.close();
}
// Two tabs: one leaves and starts another household, the other hears of it late
{
  const oda = await phone("Oda");
  await oda.goto(APP);
  await until(oda, s => s.includes("New household"));
  await put(oda, "input[autocomplete=given-name]", "Oda");
  await tap(oda, "Start a new household");
  await inside(oda);
  await add(oda, "Leeks");
  await until(oda, s => s.includes("Leeks"));
  const o2 = await oda.browserContext().newPage();
  await o2.goto(APP);
  check("(a second tab shows it too)", await until(o2, s => s.includes("Leeks")));
  const first = await oda.evaluate(
    () => JSON.parse(localStorage.getItem("list.home:list:shopping-dev")!).home as string,
  );
  await oda.bringToFront();
  const inv = await (async () => {
    await menu(oda, "Household");
    await tap(oda, "Create invite code");
    await until(oda, s => /Code\s*[A-Z2-9]{4}-/.test(s));
    return codeOn(oda, 5);
  })();
  const pam = await phone("Pam");
  await pam.goto(`${APP}/join#${inv}`);
  await put(pam, "input[autocomplete=given-name]", "Pam");
  await tap(pam, "Join");
  await inside(pam);
  await until(pam, s => s.includes("Leeks"));
  await tap(oda, "Manage Pam");
  await tap(oda, "Promote to Admin");
  await sleep(500);
  await tap(oda, "Leave household");
  await until(oda, s => s.includes("Leave the household?"));
  await tap(oda, "Leave");
  await until(oda, s => s.includes("Your first name"));
  check(
    "a second tab forgets the household as well",
    await until(o2, s => s.includes("Your first name"), 10_000),
    await text(o2),
  );
  await oda.bringToFront();
  await put(oda, "input[autocomplete=given-name]", "Oda");
  await tap(oda, "Start a new household");
  await inside(oda);
  await oda.evaluate(left => new BroadcastChannel("list:list:shopping-dev").postMessage({ left }), first);
  await sleep(800);
  check(
    "word of it that comes late takes nothing from the household started since",
    await oda.evaluate(f => {
      const h = localStorage.getItem("list.home:list:shopping-dev");
      return !!h && JSON.parse(h).home !== f;
    }, first),
  );
  await add(oda, "Chives");
  await until(oda, s => s.includes("Chives"));
  await sleep(500);
  await oda.reload();
  check("…which opens again as it was", await until(oda, s => s.includes("Chives")), await text(oda));
  await oda.close();
  await pam.close();
}
// Changes that wait on a phone whose household moves, and which is not ready for it
{
  const lou = await phone("Lou"),
    max = await phone("Max");
  await lou.goto(`${APP}/?readable`);
  await until(lou, s => s.includes("New household"));
  await put(lou, "input[autocomplete=given-name]", "Lou");
  await tap(lou, "Start a new household");
  await until(lou, s => s.includes("Groceries"));
  await add(lou, "Radishes");
  await menu(lou, "Household");
  await until(lou, s => /Code/.test(s));
  const old = await codeOn(lou, 3);
  await tap(lou, "Done");
  await max.goto(`${APP}/join/${old}`);
  await put(max, "input[autocomplete=given-name]", "Max");
  await tap(max, "Join");
  await until(max, s => s.includes("Radishes"));
  await sleep(500);
  const net = await max.createCDPSession();
  await net.send("Network.enable");
  const signal = (on: boolean) =>
    net.send("Network.emulateNetworkConditions", {
      offline: !on,
      latency: 0,
      downloadThroughput: on ? -1 : 0,
      uploadThroughput: on ? -1 : 0,
    });
  const who = await max.evaluate(
    () =>
      JSON.parse(
        atob(localStorage.getItem("list.token:shopping-dev")!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
      ).hex_identity as string,
  );
  await signal(false);
  await add(max, "Sardines");
  await until(max, s => s.includes("Sardines"));
  execFileSync(
    "bin/stdb",
    ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", `DELETE FROM phone_key WHERE identity = 0x${who}`],
    { cwd: root, stdio: "ignore" },
  );
  await menu(lou, "Household");
  await until(lou, s => /Not ready: Max/.test(s));
  await tap(lou, "Encrypt household");
  await until(lou, s => s.includes("Encrypt the household?"));
  await tap(lou, "Encrypt");
  await until(lou, s => s.includes("Household data is encrypted."), 20_000);
  await tap(lou, "Create invite code");
  await until(lou, s => /Code\s*[A-Z2-9]{4}-/.test(s));
  const inv = await codeOn(lou, 5);
  await tap(lou, "Done");
  await signal(true);
  check(
    "a phone that was away and has no key says how much waits on it",
    await until(
      max,
      s =>
        s.includes("This device doesn't have the household's key") &&
        s.includes("1 change on this device hasn't synced yet"),
      40_000,
    ),
    await text(max),
  );
  await tap(max, "Remove this device");
  await until(max, s => s.includes("Remove this device from the household?") || s.includes("Remove this device?"));
  await tap(max, "Remove");
  await until(max, s => s.includes("Your first name"));
  await max.goto(`${APP}/join#${inv}`);
  await put(max, "input[autocomplete=given-name]", "Max");
  await tap(max, "Join");
  await inside(max);
  check(
    "…and once it is back in, what waited is on the list, for everyone",
    (await until(max, s => s.includes("Sardines"))) && (await until(lou, s => s.includes("Sardines"), 12_000)),
    await text(lou),
  );
  await lou.close();
  await max.close();
}
// The server is put back from a copy older than the household
{
  const ida = await phone("Ida");
  await ida.goto(APP);
  await until(ida, s => s.includes("New household"));
  await put(ida, "input[autocomplete=given-name]", "Ida");
  await tap(ida, "Start a new household");
  await inside(ida);
  await until(ida, s => s.includes("Groceries"));
  for (const x of ["Kiwis", "Lemons"]) {
    await add(ida, x);
    await until(ida, s => s.includes(x));
  }
  await sleep(800);
  const who = await ida.evaluate(
      () =>
        JSON.parse(
          atob(localStorage.getItem("list.token:shopping-dev")!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
        ).hex_identity as string,
    ),
    db = (q: string) =>
      execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
        cwd: root,
        stdio: "ignore",
      });
  await ida.goto("about:blank");
  for (const t of ["member", "device"]) db(`DELETE FROM ${t} WHERE identity = 0x${who}`);
  await ida.goto(APP);
  check(
    "a phone whose household the server lost says so, and that it still has it",
    await until(
      ida,
      s => s.includes("Your household is no longer on the server") && s.includes("still on this device"),
    ),
    await text(ida),
  );
  await ida.screenshot({ path: SHOTS + "sealed-8-gone.png" });
  await tap(ida, "Start over");
  check("…starting over asks first", await until(ida, s => s.includes("It may have the only copy")));
  await tap(ida, "Cancel");
  await tap(ida, "Restore household");
  await until(ida, s => s.includes("last four characters"), 15_000);
  await tap(ida, "Later");
  check(
    "…and one tap puts it back, with everything in it",
    await until(ida, s => s.includes("Kiwis") && s.includes("Lemons")),
    await text(ida),
  );
  await add(ida, "Melons");
  await until(ida, s => s.includes("Melons"));
  await ida.reload();
  check(
    "…to go on with, also after a restart",
    (await until(ida, s => ["Kiwis", "Lemons", "Melons"].every(x => s.includes(x)))) &&
      (await ida.waitForSelector(".conn.ok", { timeout: 6000 }).then(
        () => true,
        () => false,
      )),
    await text(ida),
  );
  await ida.close();
}
// A phone whose clock is wrong
{
  const jan = await phone("Jan");
  await jan.evaluateOnNewDocument(() => {
    if (sessionStorage.getItem("slow")) {
      const D = Date,
        off = 2 * 86400_000;
      (window as any).Date = class extends D {
        constructor(...a: any[]) {
          if (a.length) super(...(a as [any]));
          else super(D.now() - off);
        }
        static now() {
          return D.now() - off;
        }
      };
    }
  });
  await jan.goto(APP);
  await until(jan, s => s.includes("New household"));
  await put(jan, "input[autocomplete=given-name]", "Jan");
  await tap(jan, "Start a new household");
  await inside(jan);
  await until(jan, s => s.includes("Groceries"));
  await add(jan, "Nuts");
  await until(jan, s => s.includes("Nuts"));
  await sleep(600);
  await jan.evaluate(() => {
    sessionStorage.setItem("slow", "1");
  });
  await jan.reload();
  await add(jan, "Olives");
  check(
    "a phone whose clock is two days slow is told to check it, or goes on",
    await until(
      jan,
      s => s.includes("check this phone's date and time") || (s.includes("Olives") && !/waiting/.test(s)),
    ),
    await text(jan),
  );
  await jan.evaluate(() => sessionStorage.removeItem("slow"));
  await jan.reload();
  check(
    "…and with the clock right again everything is there",
    (await until(jan, s => s.includes("Nuts") && s.includes("Olives"))) &&
      (await jan.waitForSelector(".conn.ok", { timeout: 8000 }).then(
        () => true,
        () => false,
      )),
    await text(jan),
  );
  await jan.close();
}
// A phone that lost its keys, and not its sign-in
{
  const gus = await phone("Gus");
  await gus.goto(APP);
  await until(gus, s => s.includes("New household"));
  await put(gus, "input[autocomplete=given-name]", "Gus");
  await tap(gus, "Start a new household");
  await inside(gus);
  await tap(gus, "Create a recovery code");
  await until(gus, s => s.includes("last four characters"));
  const c = await codeOn(gus, 6);
  await gus.type(".recovery input", c.slice(-4));
  await tap(gus, "Done");
  await until(gus, s => !s.includes("last four characters"));
  await until(gus, s => s.includes("Groceries"));
  await add(gus, "Plums");
  await until(gus, s => s.includes("Plums"));
  await sleep(800);
  // Storage that never answers: the keys' other copy is enough
  await gus.evaluateOnNewDocument(() => {
    if (sessionStorage.getItem("hang")) IDBFactory.prototype.open = (() => ({})) as any;
  });
  await gus.evaluate(() => sessionStorage.setItem("hang", "1"));
  await gus.reload();
  check(
    "with storage that never answers, the household still comes, from the server",
    await until(gus, s => s.includes("Plums"), 25_000),
    await text(gus),
  );
  await gus.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("list.home"))
        (localStorage.setItem("x" + k, localStorage.getItem(k)!), localStorage.removeItem(k));
  });
  await gus.reload();
  check(
    "…and with neither copy to be read, it says so and asks nobody to leave",
    (await until(gus, s => s.includes("storage isn't responding"), 25_000)) && !(await text(gus)).includes("no key"),
    await text(gus),
  );
  await gus.evaluate(() => sessionStorage.removeItem("hang"));
  await gus.goto(`${APP}/icon.svg`);
  await gus.evaluate(async () => {
    for (const k of Object.keys(localStorage)) if (!k.startsWith("list.token")) localStorage.removeItem(k);
    for (const d of await indexedDB.databases())
      await new Promise<void>(r => {
        const q = indexedDB.deleteDatabase(d.name!);
        q.onsuccess = q.onerror = () => r();
      });
  });
  await gus.goto(APP);
  check(
    "a phone that lost its keys says so, with two ways on",
    await until(
      gus,
      s =>
        s.includes("This device doesn't have the household's key") &&
        s.includes("Recovery code") &&
        s.includes("Remove this device"),
    ),
    await text(gus),
  );
  await gus.screenshot({ path: SHOTS + "sealed-7-no-key.png" });
  await tap(gus, "Remove this device");
  check(
    "…taking it out asks first, and says what it can cost",
    await until(
      gus,
      s => s.includes("permanently deleted") && s.includes("If you have a recovery code, use it instead"),
    ),
  );
  await tap(gus, "Cancel");
  await tap(gus, "Recovery code");
  await gus.waitForSelector(".welcome input");
  await gus.type(".welcome input", c);
  await tap(gus, "Sign in");
  check(
    "…and the recovery code brings the household back on the same phone",
    await until(gus, s => s.includes("Plums")),
    await text(gus),
  );
  await gus.close();
}
// A receipt's photo, and the words of another, that wait on a device whose keys can't be read just now: whether the
// household is encrypted is not known, so it is not sent
{
  const ivy = await phone("Ivy");
  await ivy.goto(APP);
  await until(ivy, s => s.includes("New household"));
  await put(ivy, "input[autocomplete=given-name]", "Ivy");
  await tap(ivy, "Start a new household");
  await inside(ivy);
  await until(ivy, s => s.includes("Groceries"));
  await add(ivy, "Pears");
  await until(ivy, s => s.includes("Pears"));
  await sleep(1200);
  const there = await ivy.evaluate(
    `new Promise(done => { const q = indexedDB.open("list:shopping-dev"); q.onsuccess = () => { const tx = q.result.transaction(["kv", "scans", "photos"], "readwrite"), g = tx.objectStore("kv").get("snapshot"); g.onsuccess = () => { tx.objectStore("scans").put({ id: "scanwaiting00001", at: Date.now(), household: g.result.household.id, listUid: g.result.lists[0].uid, job: "", tries: 0, receipt: null, whole: false, error: "", review: null }, "scanwaiting00001"); tx.objectStore("photos").put(new ArrayBuffer(64), "scanwaiting00001"); tx.objectStore("scans").put({ id: "scanwaiting00002", at: Date.now(), household: g.result.household.id, listUid: g.result.lists[0].uid, job: "", tries: 0, receipt: null, whole: false, error: "", review: null, currency: "USD", ms: 9, said: {}, raw: { store: "Walmart", date: "", subtotal: 0, tax: 0, rounding: 0, total: 0, rows: [], lines: [{ text: "XQZ NEW THING", name: "Xqz new thing", match: "", price: 100, qty: 1, each: 100, discount: 0, size: "", weight: "", perWeight: 0, code: "4011" }] } }, "scanwaiting00002"); }; tx.oncomplete = () => { q.result.close(); done(true); }; }; })`,
  );
  await ivy.evaluateOnNewDocument(() => {
    if (!sessionStorage.getItem("nokeys")) return;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, v?: number) {
      return name.endsWith(":home") ? {} : open.call(this, name, v);
    } as any;
  });
  const sent: string[] = [];
  ivy.on("request", r => {
    if (new URL(r.url()).pathname.startsWith("/api/receipt")) sent.push(r.method());
  });
  await ivy.evaluate(() => {
    sessionStorage.setItem("nokeys", "1");
    for (const k of Object.keys(localStorage)) if (k.startsWith("list.home")) localStorage.removeItem(k);
  });
  await ivy.reload();
  await sleep(9000);
  check(
    "neither a receipt's photo nor its words are sent while the keys can't be read",
    !!there && !sent.length,
    `${there} ${sent} ${await text(ivy)}`,
  );
  await ivy.close();
}
// What the second check of the code found
{
  const db = (q: string) =>
      execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
        cwd: root,
        stdio: "ignore",
      }),
    idOn = (p: Page) =>
      p.evaluate(
        () =>
          JSON.parse(
            atob(localStorage.getItem("list.token:shopping-dev")!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
          ).hex_identity as string,
      );
  const begin = async (p: Page, name: string) => {
    await p.goto(APP);
    await until(p, s => s.includes("New household"));
    await put(p, "input[autocomplete=given-name]", name);
    await tap(p, "Start a new household");
    await inside(p);
    await until(p, s => s.includes("Groceries"));
  };
  const inviteFrom = async (p: Page) => {
    await menu(p, "Household");
    await until(p, s => s.includes("reate invite code") || s.includes("Replace code") || /Code\s*[A-Z2-9]{4}-/.test(s));
    if (!/Code\s*[A-Z2-9]{4}-/.test(await text(p))) await tap(p, "Create invite code");
    await until(p, s => /Code\s*[A-Z2-9]{4}-/.test(s));
    const c = await codeOn(p, 5);
    await tap(p, "Done");
    return c;
  };
  const comeIn = async (p: Page, code: string, name: string) => {
    await p.goto(`${APP}/join#${code}`);
    await put(p, "input[autocomplete=given-name]", name);
    await tap(p, "Join");
    await inside(p);
  };
  const lose = async (...ps: Page[]) => {
    for (const who of await Promise.all(ps.map(idOn)))
      for (const t of ["member", "device"]) db(`DELETE FROM ${t} WHERE identity = 0x${who}`);
  };
  const line = async (p: Page) => {
    const net = await p.createCDPSession();
    await net.send("Network.enable");
    return (on: boolean) =>
      net.send("Network.emulateNetworkConditions", {
        offline: !on,
        latency: 0,
        downloadThroughput: on ? -1 : 0,
        uploadThroughput: on ? -1 : 0,
      });
  };
  const gone = "Your household is no longer on the server";
  // The list comes first, with no code in the way
  {
    const first = (p: Page) =>
        p.evaluateOnNewDocument(() => {
          (window as any).__order = [];
          new MutationObserver(() => {
            const now = document.querySelector(".bottombar")
              ? "list"
              : /last four characters/.test(document.body?.innerText ?? "")
                ? "code"
                : "";
            const o = (window as any).__order as string[];
            if (now && o.at(-1) !== now) o.push(now);
          }).observe(document, { childList: true, subtree: true, characterData: true });
        }),
      order = (p: Page) => p.evaluate(() => ((window as any).__order as string[]).join());
    const tia = await phone("Tia"),
      t2 = await phone("Tia's new"),
      t3 = await phone("Tom");
    for (const p of [tia, t2, t3]) await first(p);
    await tia.goto(APP);
    await until(tia, s => s.includes("New household"));
    await put(tia, "input[autocomplete=given-name]", "Tia");
    await tap(tia, "Start a new household");
    await inside(tia);
    const seen = [await order(tia)];
    await tap(tia, "Create a recovery code");
    await until(tia, s => s.includes("last four characters"), 12_000);
    const c = await codeOn(tia, 6);
    await tia.type(".recovery input", c.slice(-4));
    await tap(tia, "Done");
    await until(tia, s => !s.includes("last four characters"));
    await until(tia, s => s.includes("Groceries"));
    const inv = await inviteFrom(tia);
    await t2.goto(APP);
    await until(t2, s => s.includes("New household"));
    await tap(t2, "Have a code?");
    await tap(t2, "I have a recovery code");
    await t2.type(".welcome input", c);
    await tap(t2, "Sign in");
    await until(t2, s => s.includes("Groceries"), 12_000);
    await sleep(4000);
    const straight = await order(t2);
    await comeIn(t3, (await inviteFrom(tia)) || inv, "Tom");
    await until(t3, s => s.includes("Groceries"));
    seen.push(await order(t3));
    check(
      "starting and joining each show the list, and nothing before it",
      seen.every(o => o === "list"),
      seen.join(" | "),
    );
    check("signing in with one goes to the list at once", straight === "list", straight);
    for (const p of [tia, t2, t3]) await p.close();
  }
  // The same person in a browser, by a code from their phone
  {
    const rae = await phone("Rae"),
      pc = await phone("Rae's computer");
    await pc.setViewport({ width: 1280, height: 800 });
    await pc.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
    );
    await rae.goto(APP);
    await until(rae, s => s.includes("New household"));
    await put(rae, "input[autocomplete=given-name]", "Rae");
    await tap(rae, "Start a new household");
    await inside(rae);
    await tap(rae, "Create a recovery code");
    await until(rae, s => s.includes("last four characters"), 12_000);
    const rc = await codeOn(rae, 6);
    await rae.type(".recovery input", rc.slice(-4));
    await tap(rae, "Done");
    await until(rae, s => !s.includes("last four characters"));
    await until(rae, s => s.includes("Groceries"));
    await add(rae, "Capers");
    await until(rae, s => s.includes("Capers"));
    await menu(rae, "Household");
    await tap(rae, "Add a device");
    await until(rae, s => /Can be used once/.test(s));
    const c = await codeOn(rae, 5);
    await sleep(300);
    await rae.evaluate(() =>
      [...document.querySelectorAll("h3")].find(h => h.textContent === "Devices")?.scrollIntoView(),
    );
    await rae.screenshot({ path: SHOTS + "sealed-10-device.png" });
    check(
      "a phone gives a code for another device, with a QR code and until when",
      c.length === 20 &&
        /Expires at \d/.test(await text(rae)) &&
        !!(await rae.$("img[alt='QR code for your other device']")),
      await text(rae),
    );
    await pc.goto(APP);
    await until(pc, s => s.includes("New household"));
    await tap(pc, "Have a code?");
    check("a browser's start page says how to get one", /Add a device/.test(await text(pc)));
    await pc.type(".welcome input:not([autocomplete=given-name])", c.toLowerCase());
    check(
      "typed there, it says whose it is, and asks for no name",
      (await until(pc, s => /Sign in as Rae, in Home/.test(s))) && !(await pc.$("input[autocomplete=given-name]")),
      await text(pc),
    );
    await pc.screenshot({ path: SHOTS + "sealed-11-browser.png" });
    // Someone who fills in a name first, and is quicker than the look-up
    {
      const q = await phone("Rae, in a hurry");
      await q.evaluateOnNewDocument(() => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (d) {
          const own = ArrayBuffer.isView(d)
            ? new Uint8Array(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength).slice()
            : d;
          setTimeout(() => send.call(this, own), 350);
        };
      });
      await q.goto(APP);
      await until(q, s => s.includes("New household"));
      await put(q, "input[autocomplete=given-name]", "Rae");
      await tap(q, "Have a code?");
      await q.type(".welcome input:not([autocomplete=given-name])", "AAAABBBBCCCCDDDDEEEE");
      await tap(q, "Join");
      check("a code that is none says so", await until(q, s => /This code has expired/.test(s), 10_000), await text(q));
      await q.close();
    }
    await tap(pc, "Sign in");
    check(
      "the browser has the list, with no new recovery code asked for",
      await until(
        pc,
        s => s.includes("Capers") && !s.includes("No recovery code") && !s.includes("last four characters"),
        12_000,
      ),
      await text(pc),
    );
    await pc.screenshot({ path: SHOTS + "sealed-12-browser-list.png" });
    check(
      "the phone sees it is used",
      await until(rae, s => s.includes("Your other device is now signed in") && /Computer Added/.test(s)),
      await text(rae),
    );
    check("…and has its recovery code still", /Created/.test(await text(rae)));
    await tap(rae, "Done");
    await tap(rae, "OK", 1500);
    await add(pc, "Olives");
    check("what one adds the other sees", await until(rae, s => s.includes("Olives"), 10_000), await text(rae));
    await pc.reload();
    check("the browser stays signed in", await until(pc, s => s.includes("Olives") && s.includes("Capers"), 10_000));
    await menu(pc, "Household");
    await tap(pc, "Sign out");
    check(
      "signing out asks first",
      await until(pc, s => s.includes("Sign out on this device?") && s.includes("Your other devices stay signed in")),
    );
    await pc.evaluate(() =>
      (document.querySelector(".confirm .danger-fill, .confirm .primary") as HTMLElement).click(),
    );
    check(
      "signed out, the browser keeps nothing",
      (await until(pc, s => s.includes("Your first name"), 12_000)) &&
        (await heldBy(pc, /Capers|Olives|"keys"/)).length === 0,
      await text(pc),
    );
    await add(rae, "Dill");
    await menu(rae, "Household");
    check(
      "…and the phone goes on, alone",
      await until(
        rae,
        s => !/Computer Added/.test(s) && s.includes("Dill") && /Created/.test(s) && !s.includes("Sign out"),
        12_000,
      ),
      await text(rae),
    );
    await tap(rae, "Done");
    // The code stays for as long as it works, and a quick Join uses it as what it is
    await menu(rae, "Household");
    await tap(rae, "Add a device");
    await until(rae, s => /Can be used once/.test(s));
    const c2 = await codeOn(rae, 5);
    await tap(rae, "Done");
    await menu(rae, "Household");
    check(
      "the sheet closed and opened, the code is there still",
      await until(rae, s => s.includes(c2.slice(0, 4)) && /Can be used once/.test(s)),
      await text(rae),
    );
    {
      const q = await phone("Rae's tablet");
      await q.evaluateOnNewDocument(() => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (d) {
          const own = ArrayBuffer.isView(d)
            ? new Uint8Array(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength).slice()
            : d;
          setTimeout(() => send.call(this, own), 300);
        };
      });
      await q.goto(APP);
      await until(q, s => s.includes("New household"));
      await put(q, "input[autocomplete=given-name]", "Rae");
      await tap(q, "Have a code?");
      await q.type(".welcome input:not([autocomplete=given-name])", c2);
      await tap(q, "Join");
      check(
        "Join tapped before it knew what the code is signs in all the same",
        await until(q, s => s.includes("Capers"), 15_000),
        await text(q),
      );
      await tap(rae, "Replace the invite code", 500);
      await q.close();
    }
    await until(rae, s => s.includes("Your other device is now signed in"));
    await tap(rae, "Done");
    await tap(rae, "OK", 1500);
    await pc.goto(`${APP}/join#${c}`);
    await until(pc, s => s.includes("Your first name"));
    await sleep(800);
    check("a used code signs nobody in", !/Sign in as/.test(await text(pc)));
    await rae.close();
    await pc.close();
  }
  // An invite opened by someone who has started a household already
  {
    const mia = await phone("Mia"),
      noa = await phone("Noa");
    await begin(mia, "Mia");
    await add(mia, "Mango");
    await begin(noa, "Noa");
    await add(noa, "Nougat");
    const inv = await inviteFrom(mia);
    await sleep(500);
    await noa.goto(`${APP}/join#${inv}`);
    check(
      "an invite opened inside a household asks, and says what is lost",
      await until(
        noa,
        s =>
          /Mia invited you to join their household, Home/.test(s) &&
          /only member/.test(s) &&
          /permanently deleted/.test(s),
        12_000,
      ),
      await text(noa),
    );
    await noa.screenshot({ path: SHOTS + "sealed-13-invited-elsewhere.png" });
    await tap(noa, "Cancel");
    await sleep(400);
    check("…and Cancel changes nothing", (await text(noa)).includes("Nougat") && !/invited you/.test(await text(noa)));
    await noa.reload();
    await until(noa, s => s.includes("Nougat"));
    await sleep(1500);
    check("…for good", !/invited you/.test(await text(noa)));
    {
      const mias = await mia.evaluate(
          () =>
            JSON.parse(
              atob(
                localStorage.getItem("list.token:shopping-dev")!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"),
              ),
            ).hex_identity as string,
        ),
        db = (q: string) =>
          execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
            cwd: root,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }),
        hh = /(\d+)\s*$/.exec(db(`SELECT household_id FROM member WHERE identity = X'${mias}'`).trim())?.[1];
      const until0 = /(\d+)\s*$/.exec(db(`SELECT until FROM sealed_invite WHERE household_id = ${hh}`).trim())?.[1];
      await noa.goto("about:blank");
      await noa.goto(`${APP}/join#${inv}`);
      await until(noa, s => /only member/.test(s), 12_000);
      db(`UPDATE sealed_invite SET until = 1 WHERE household_id = ${hh}`);
      await sleep(300);
      await tap(noa, "Leave and join");
      check(
        "an invite that ends while the question is open takes nobody out of anything",
        !!hh &&
          !!until0 &&
          (await until(noa, s => /This invite has expired/.test(s) && /Nothing was changed/.test(s), 12_000)),
        `${hh} ${until0} ${await text(noa)}`,
      );
      await tap(noa, "Cancel");
      await sleep(400);
      check("…and the list is still there", (await text(noa)).includes("Nougat"));
      db(`UPDATE sealed_invite SET until = ${until0} WHERE household_id = ${hh}`);
    }
    await noa.goto("about:blank");
    await noa.goto(`${APP}/join#${inv}`);
    await until(noa, s => /only member/.test(s), 12_000);
    // The other household gets a new key just as Noa comes in, so she is in it by the server's word and never let in:
    // what she had is still hers
    await noa.evaluate(`import("/@fs${root}shared/keeper.ts").then(m => { m.Keeper.prototype.greet = () => {}; })`);
    await tap(noa, "Leave and join");
    await until(noa, s => /Connecting|Loading|last four/.test(s) || !s.includes("Nougat"), 8000);
    await sleep(1500);
    await mia.bringToFront();
    await menu(mia, "Household");
    await tap(mia, "Turn off this code");
    await sleep(1500);
    await noa.bringToFront();
    check(
      "not let in after all, a person is told that the lists they had are still there",
      await until(noa, s => /previous household is still on this device/.test(s), 40_000),
      await text(noa),
    );
    await noa.screenshot({ path: SHOTS + "sealed-14-left-behind.png" });
    await noa.reload();
    await until(noa, s => /previous household is/.test(s), 20_000);
    await tap(noa, "Restore");
    check(
      "…and restoring them asks to save a new recovery code",
      await until(noa, s => s.includes("last four characters"), 30_000),
      await text(noa),
    );
    await tap(noa, "Later");
    check(
      "…with everything there, also after the app was closed",
      await until(noa, s => s.includes("Nougat") && !/previous household is/.test(s), 15_000),
      await text(noa),
    );
    await mia.bringToFront();
    await tap(mia, "Done");
    await sleep(300);
    const inv2 = await inviteFrom(mia);
    await noa.bringToFront();
    await noa.goto("about:blank");
    await noa.goto(`${APP}/join#${inv2}`);
    await until(noa, s => /only member/.test(s), 12_000);
    await tap(noa, "Leave and join");
    await inside(noa);
    check(
      "…and is in the other household, with nothing of the old one",
      await until(noa, s => s.includes("Mango") && !s.includes("Nougat"), 12_000),
      await text(noa),
    );
    check("…where the tour begins again", !!(await noa.$(".tour")));
    check(
      "nothing of the household left behind stays on the device",
      !(await noa.evaluate(() => Object.keys(localStorage).some(k => k.endsWith(":behind")))),
    );
    await mia.goto(`${APP}/join#${await inviteFrom(mia)}`);
    check(
      "one's own invite says so",
      await until(mia, s => s.includes("You're already in this household."), 12_000),
      await text(mia),
    );
    await tap(mia, "OK");
    await mia.close();
    // A recipe half typed
    await tap(noa, "Recipes");
    await tap(noa, "New recipe");
    await noa.waitForSelector(".recipe-edit input");
    await noa.type(".recipe-edit input", "Lost soup");
    await tap(noa, "Plan");
    await sleep(300);
    await tap(noa, "Recipes");
    await tap(noa, "New recipe");
    await noa.waitForSelector(".recipe-edit input");
    check(
      "a recipe half typed is there again",
      (await noa.$eval(".recipe-edit input", e => (e as HTMLInputElement).value)) === "Lost soup" &&
        /unsaved changes were restored/.test(await text(noa)),
      await text(noa),
    );
    await tap(noa, "Discard");
    await sleep(200);
    check("…until it is given up", (await noa.$eval(".recipe-edit input", e => (e as HTMLInputElement).value)) === "");
    await noa.close();
  }
  // A household that has handed in all it may for a day: said once, not asked every few seconds
  {
    const pam = await phone("Pam");
    await begin(pam, "Pam");
    await add(pam, "Papaya");
    await sleep(600);
    const db = (q: string) =>
        execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }),
      hid = /(\d+)\s*$/.exec(db(`SELECT household_id FROM member WHERE identity = X'${await idOn(pam)}'`).trim())?.[1];
    const calls = async () => Number(await pam.evaluate(() => (window as any).__asked ?? 0));
    await pam.evaluate(
      `import("/@fs${root}shared/keeper.ts").then(m => { const send = m.Keeper.prototype.send; m.Keeper.prototype.send = function (...a) { window.__asked = (window.__asked ?? 0) + 1; return send.apply(this, a); }; })`,
    );
    db(`UPDATE sealed_use SET bytes = ${64 * 1024 * 1024} WHERE household_id = ${hid}`);
    await sleep(300);
    await add(pam, "Quince");
    check(
      "over the day's limit it says so, and that nothing is lost",
      await until(pam, s => /reached today's sync limit/.test(s) && s.includes("Quince"), 12_000),
      `${hid} ${await text(pam)}`,
    );
    await pam.screenshot({ path: SHOTS + "sealed-15-day-full.png" });
    const n = await calls();
    await add(pam, "Radish");
    await sleep(12_500);
    check("…and the server is not asked again and again", n >= 1 && (await calls()) === n, `${n} ${await calls()}`);
    // What must not wait goes all the same: here a new key, as when someone is taken out
    check(
      "…and someone can still be kept out",
      (await pam.evaluate(`import("/src/store.ts").then(S => S.setJoining(false))`)) === "",
      await text(pam),
    );
    db(`UPDATE sealed_use SET day = 1 WHERE household_id = ${hid}`);
    await pam.reload();
    check(
      "the next day all of it goes",
      (await until(pam, s => s.includes("Radish") && !/sync limit/.test(s), 15_000)) &&
        (await until(pam, () => true)) &&
        !!(await pam.waitForSelector("button.conn.ok", { timeout: 15_000 }).catch(() => null)),
      await text(pam),
    );
    await pam.close();
  }
  // The copy left behind is found also when the note beside it could not be written
  {
    const uri = await phone("Uri"),
      vera = await phone("Vera");
    await begin(uri, "Uri");
    await add(uri, "Udon");
    await begin(vera, "Vera");
    await add(vera, "Vermicelli");
    await sleep(600);
    const inv = await inviteFrom(uri);
    await vera.evaluateOnNewDocument(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
        if (k.endsWith(":behind") || k === "list.behindfor") throw new DOMException("full", "QuotaExceededError");
        return set.call(this, k, v);
      };
    });
    await vera.goto("about:blank");
    await vera.goto(`${APP}/join#${inv}`);
    await until(vera, s => /only member/.test(s), 12_000);
    await vera.evaluate(`import("/@fs${root}shared/keeper.ts").then(m => { m.Keeper.prototype.greet = () => {}; })`);
    await tap(vera, "Leave and join");
    await until(vera, s => /Joining/.test(s), 8000);
    await sleep(1500);
    await uri.bringToFront();
    await menu(uri, "Household");
    await tap(uri, "Turn off this code");
    await sleep(1500);
    await vera.bringToFront();
    const note = await vera.evaluate(() =>
      Object.keys(localStorage)
        .filter(k => k.includes("behind"))
        .join(),
    );
    check(
      "without the note beside it, the household left behind is offered all the same",
      !note && (await until(vera, s => /previous household is/.test(s), 40_000)),
      `${note} ${await text(vera)}`,
    );
    await vera.reload();
    check(
      "…also after the app was closed",
      await until(vera, s => /previous household is/.test(s), 20_000),
      await text(vera),
    );
    await tap(vera, "Restore");
    await until(vera, s => s.includes("last four characters"), 30_000);
    await tap(vera, "Later");
    check("…and comes back whole", await until(vera, s => s.includes("Vermicelli"), 15_000), await text(vera));
    await vera.close();
    await uri.close();
  }
  // A copy left behind, and then two more moves: the copy is of the first household, and only that one lets it go
  {
    const ann = await phone("Ann"),
      rob = await phone("Rob"),
      cara = await phone("Cara"),
      dee = await phone("Dee");
    await begin(ann, "Ann");
    await begin(rob, "Rob");
    await add(rob, "Rutabaga");
    await begin(cara, "Cara");
    await add(cara, "Cabbage");
    await begin(dee, "Dee");
    await add(dee, "Dill");
    await sleep(600);
    const inv = await inviteFrom(ann);
    await rob.goto("about:blank");
    await rob.goto(`${APP}/join#${inv}`);
    await until(rob, s => /only member/.test(s), 12_000);
    await rob.evaluate(`import("/@fs${root}shared/keeper.ts").then(m => { m.Keeper.prototype.greet = () => {}; })`);
    await tap(rob, "Leave and join");
    await until(rob, s => /Joining/.test(s), 8000);
    await sleep(1500);
    await ann.bringToFront();
    await menu(ann, "Household");
    await tap(ann, "Turn off this code");
    await sleep(1500);
    await rob.bringToFront();
    await until(rob, s => /previous household is/.test(s), 40_000);
    await rob.reload();
    await until(rob, s => /previous household is/.test(s), 20_000);
    const inC = await inviteFrom(cara);
    await tap(rob, "Remove this device");
    await tap(rob, "Remove");
    await until(rob, s => s.includes("New household"), 15_000);
    await rob.goto("about:blank");
    await rob.goto(`${APP}/join#${inC}`);
    await until(rob, s => /invited you/.test(s), 12_000);
    if (await rob.$("input[autocomplete=given-name]")) await put(rob, "input[autocomplete=given-name]", "Rob");
    for (const b of ["Leave and join", "Join", "Join household"]) if (await tap(rob, b, 300)) break;
    await inside(rob);
    const inCara = await until(rob, s => s.includes("Cabbage"), 15_000);
    const offered = () => until(rob, s => /previous household is/.test(s), 20_000);
    check(
      "in a household joined since, the copy of the one before is still offered",
      inCara && (await offered()),
      await text(rob),
    );
    const inD = await inviteFrom(dee);
    await rob.goto("about:blank");
    await rob.goto(`${APP}/join#${inD}`);
    await until(rob, s => /invited you/.test(s), 12_000);
    await tap(rob, "Leave and join");
    await inside(rob);
    check(
      "…and still after going on to a third one",
      (await until(rob, s => s.includes("Dill"), 15_000)) && (await offered()),
      await text(rob),
    );
    // Alone in a household of his own, with that copy still there: leaving would need the place it is kept in, so he is
    // told what to do first
    await menu(rob, "Household");
    await tap(rob, "Leave household");
    await tap(rob, "Leave");
    await until(rob, s => s.includes("New household"), 15_000);
    await put(rob, "input[autocomplete=given-name]", "Rob");
    (await tap(rob, "Start a new household", 800)) || (await tap(rob, "New household"));
    await inside(rob);
    await add(rob, "Radish");
    await sleep(600);
    await cara.waitForFunction(
      () => JSON.parse(localStorage.getItem("list.home:list:shopping-dev") ?? "{}").ring?.epoch > 1,
      { timeout: 15_000 },
    ); // the code he knew ended when he left
    const inA = await inviteFrom(cara);
    check("someone who left finds the invite they knew replaced", inA.length === 20 && inA !== inC);
    await rob.goto("about:blank");
    await rob.goto(`${APP}/join#${inA}`);
    await until(rob, s => /only member/.test(s), 15_000);
    await tap(rob, "Leave and join");
    check(
      "with an earlier household's copy on the device, nobody leaves their own over it",
      await until(rob, s => /Restore or delete it first/.test(s), 15_000),
      await text(rob),
    );
    await tap(rob, "Cancel");
    check(
      "…and nothing has changed",
      (await until(rob, s => s.includes("Radish"))) && (await offered()),
      await text(rob),
    );
    // Storage that does not answer as the app starts: what is deleted meanwhile does not come back when it gives up
    await rob.evaluateOnNewDocument(() => {
      const open = IDBFactory.prototype.open;
      let first = true;
      IDBFactory.prototype.open = function (n: string, v?: number) {
        if (first && /:behind:home$/.test(n)) {
          first = false;
          return {} as IDBOpenDBRequest;
        }
        return open.call(this, n, v);
      };
    });
    await rob.reload();
    await offered();
    await tap(rob, "Delete");
    await sleep(300);
    await tap(rob, "Delete");
    const gone = await until(rob, s => !/previous household is/.test(s), 5000);
    await sleep(7500);
    check(
      "a copy deleted while storage was slow is not offered again",
      gone && !/previous household is/.test(await text(rob)),
      `${gone} ${await text(rob)}`,
    );
    // An invite noted as ended, that works again after a new key: its link opens it
    const eve = await phone("Eve"),
      again = await inviteFrom(dee);
    await eve.goto(APP);
    await until(eve, s => s.includes("New household"));
    await eve.evaluate(c => localStorage.setItem("list.dead", JSON.stringify(c)), again);
    await eve.goto("about:blank");
    await eve.goto(`${APP}/join#${again}`);
    check(
      "an invite noted as ended is asked about again when its link is opened",
      await until(eve, s => /Dee invited you/.test(s), 15_000),
      await text(eve),
    );
    await eve.close();
    // Clearing empties the storage also when no note of it can be written
    const left = await dee.evaluate(
      `import("/src/sealed.ts").then(async m => { const d = m.homeDisk("full-test"); await d.me({ home: "H" }); const set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; try { await d.clear(); } finally { Storage.prototype.setItem = set; } localStorage.removeItem("list.home:full-test"); return d.home(); })`,
    );
    check("a household is cleared from a device whose storage for notes is full", left === "", String(left));
    for (const x of [ann, rob, cara, dee]) await x.close();
  }
  // Codes typed by hand, one group short or in the wrong box
  {
    const una = await phone("Una"),
      sent: Buffer[] = [],
      net = await una.createCDPSession();
    await net.send("Network.enable");
    net.on("Network.webSocketFrameSent", e => {
      sent.push(Buffer.from(e.response.payloadData, e.response.opcode === 2 ? "base64" : "utf8"));
    });
    await una.goto(APP);
    await until(una, s => s.includes("New household"));
    const c20 = "QWERTYUPASDFGHJKLZXC",
      c12 = "MNBVCXZLKJHG";
    await tap(una, "Have a code?");
    await tap(una, "I have a recovery code");
    await una.type(".welcome input", c20);
    await tap(una, "Sign in");
    await sleep(1500);
    const said = await text(una);
    await una.reload();
    await until(una, s => s.includes("New household"));
    await put(una, "input[autocomplete=given-name]", "Una");
    await tap(una, "Have a code?");
    await una.type(".welcome input:not([autocomplete=given-name])", c12);
    const both = await una.$$eval("button", bs => bs.some(b => b.textContent === "New household" && !b.disabled));
    await tap(una, "Join");
    await sleep(1500);
    const all = Buffer.concat(sent).toString("latin1");
    check(
      "a code one group short, or in the wrong box, is never sent as it was typed",
      /recover_?by/i.test(all) &&
        /join_?by/i.test(all) &&
        ![c20, c12, c20.slice(0, 8), c12.slice(0, 8)].some(c => all.includes(c)),
      all.replace(/[^ -~]/g, "").slice(-300),
    );
    check("…and it says the code is not right", /code/i.test(said) && !/undefined|Error/.test(said), said);
    check("with a code typed, a new household is not offered", !both);
    await una.close();
  }
  // Safari on an iPhone, without installing
  {
    const p = await phone(
      "iPhone 2",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
    );
    await p.goto(APP);
    await until(p, s => s.includes("Add to Home Screen"));
    await p.evaluate(() =>
      ([...document.querySelectorAll("button")].find(b => /Safari/.test(b.textContent!)) as HTMLElement).click(),
    );
    check(
      "someone with an iPhone can go on in Safari",
      await until(p, s => s.includes("Your first name")),
      await text(p),
    );
    await p.close();
  }
  // Lost by the server with a change waiting, two tabs and a second person
  const uma = await phone("Uma"),
    vic = await phone("Vic");
  await begin(uma, "Uma");
  await add(uma, "Kale");
  await comeIn(vic, await inviteFrom(uma), "Vic");
  await until(vic, s => s.includes("Kale"));
  await sleep(600);
  const u2 = await uma.browserContext().newPage();
  await u2.goto(APP);
  await until(u2, s => s.includes("Kale"));
  const u = await line(uma),
    v2 = await line(u2);
  await uma.bringToFront();
  await u(false);
  await v2(false);
  await add(uma, "Walnuts");
  await until(uma, s => s.includes("Walnuts"));
  await sleep(500);
  await lose(uma, vic);
  await u(true);
  await v2(true);
  check(
    "(both of them see that the server lost the household)",
    (await until(uma, s => s.includes(gone), 40_000)) && (await until(vic, s => s.includes(gone), 40_000)),
    await text(uma),
  );
  await tap(uma, "Restore household");
  await until(uma, s => s.includes("last four characters"), 15_000);
  await tap(uma, "Later");
  check(
    "put back, what waited on the phone is on the list too",
    (await until(uma, s => s.includes("Kale") && s.includes("Walnuts"), 12_000)) &&
      !/could not be saved/.test(await text(uma)),
    await text(uma),
  );
  await u2.bringToFront();
  await u2.reload();
  check(
    "the app's other tab goes on with it",
    await until(u2, s => s.includes("Walnuts") && !s.includes(gone), 40_000),
    await text(u2),
  );
  await add(u2, "Pecans");
  await uma.bringToFront();
  check("…in both directions", await until(uma, s => s.includes("Pecans"), 12_000), await text(uma));
  await u2.close();
  await menu(uma, "Household");
  await until(uma, s => s.includes("Create invite code") || /Code\s*[A-Z2-9]{4}-/.test(s));
  if (await uma.evaluate(() => /Waiting/.test(document.body.innerText))) await sleep(500);
  await tap(uma, "Done");
  const inv = await inviteFrom(uma);
  await vic.goto(`${APP}/join#${inv}`);
  check(
    "the other person can join it with the invite they were sent",
    await until(vic, s => s.includes(gone) && s.includes("Join with the invite"), 15_000),
    await text(vic),
  );
  await vic.screenshot({ path: SHOTS + "sealed-9-gone-invited.png" });
  await tap(vic, "Join with the invite");
  await until(vic, s => s.includes("will be deleted from this device"));
  await tap(vic, "Join");
  await until(vic, s => s.includes("invited you to join"));
  await put(vic, "input[autocomplete=given-name]", "Vic");
  await tap(vic, "Join");
  await inside(vic);
  check(
    "…and has everything",
    await until(vic, s => ["Kale", "Walnuts", "Pecans"].every(x => s.includes(x))),
    await text(vic),
  );
  // Taken out of one household, in another since, which the server then loses
  await menu(uma, "Household");
  await tap(uma, "Manage Vic");
  await sleep(200);
  await uma.evaluate(() => ([...document.querySelectorAll(".people .danger-text")][0] as HTMLElement).click());
  await until(uma, s => s.includes("Remove Vic from the household?"));
  await tap(uma, "Remove");
  await until(vic, s => s.includes("You were removed from the household."), 12_000);
  await tap(uma, "Done");
  await tap(vic, "Continue");
  await until(vic, s => s.includes("Your first name"));
  await begin(vic, "Vic");
  await add(vic, "Cress");
  await until(vic, s => s.includes("Cress"));
  await sleep(700);
  await vic.goto("about:blank");
  {
    const t = await vic.browserContext().newPage();
    await t.goto(`${APP}/icon.svg`);
    await lose(t);
    await t.close();
  }
  await vic.goto(APP);
  check(
    "having been taken out of one household does not make the server's loss of the next look like that",
    await until(vic, s => s.includes(gone), 15_000),
    await text(vic),
  );
  await vic.close();
  // Leaving, and the answer is lost
  {
    const wes = await phone("Wes");
    await wes.evaluateOnNewDocument(() => {
      const W = WebSocket;
      (window as any).WebSocket = class extends W {
        set onmessage(f: any) {
          super.onmessage = (e: any) => {
            if (!(this as any).mute) f(e);
          };
        }
        get onmessage() {
          return super.onmessage;
        }
        send(d: any) {
          super.send(d);
          const t = typeof d === "string" ? d : new TextDecoder("latin1").decode(d);
          if (/leave_?sealed/i.test(t) && !sessionStorage.getItem("once")) {
            sessionStorage.setItem("once", "1");
            (this as any).mute = true;
          }
        }
      };
    });
    await comeIn(wes, await inviteFrom(uma), "Wes");
    await until(wes, s => s.includes("Kale"));
    await sleep(500);
    await menu(wes, "Household");
    await tap(wes, "Leave household");
    await until(wes, s => s.includes("Leave the household?"));
    await tap(wes, "Leave");
    await sleep(1000);
    check(
      "(the answer to leaving was lost)",
      (await wes.evaluate(() => sessionStorage.getItem("once") === "1")) &&
        !(await text(wes)).includes("Your first name"),
    );
    check(
      "someone who left starts over all the same, once the connection is back",
      (await until(wes, s => s.includes("Your first name"), 45_000)) && (await heldBy(wes, /Kale/)).length === 0,
      await text(wes),
    );
    await wes.close();
  }
  // Leaving without a connection does not happen, and later nothing takes it for done
  {
    const xia = await phone("Xia");
    await begin(xia, "Xia");
    await add(xia, "Fennel");
    await until(xia, s => s.includes("Fennel"));
    await sleep(500);
    const net = await line(xia);
    await net(false);
    await menu(xia, "Household");
    await tap(xia, "Leave household");
    await until(xia, s => /Leave the household\?|Delete/.test(s));
    await tap(xia, "Leave", 1500);
    await sleep(12_000);
    await net(true);
    await xia.goto(APP);
    await until(xia, s => s.includes("Fennel"));
    await xia.waitForSelector(".conn.ok", { timeout: 30_000 }).catch(() => {});
    await sleep(800);
    await xia.goto("about:blank");
    {
      const t = await xia.browserContext().newPage();
      await t.goto(`${APP}/icon.svg`);
      await lose(t);
      await t.close();
    }
    await xia.goto(APP);
    check(
      "a phone that could not leave keeps the household when the server loses it",
      await until(xia, s => s.includes(gone), 15_000),
      await text(xia),
    );
    await xia.close();
  }
  // Joining is held up, the household gets a new key meanwhile, and a new invite comes
  {
    const yan = await phone("Yan");
    await yan.evaluateOnNewDocument(() => {
      const W = WebSocket;
      (window as any).WebSocket = class extends W {
        constructor(u: any, p?: any) {
          super(localStorage.getItem("block") ? "ws://127.0.0.1:9/" : u, p);
        }
        set onmessage(f: any) {
          super.onmessage = (e: any) => {
            if (!(this as any).mute) f(e);
          };
        }
        get onmessage() {
          return super.onmessage;
        }
        send(d: any) {
          super.send(d);
          const t = typeof d === "string" ? d : new TextDecoder("latin1").decode(d);
          if (/join_?sealed/i.test(t) && !localStorage.getItem("once")) {
            localStorage.setItem("once", "1");
            localStorage.setItem("block", "1");
            (this as any).mute = true;
          }
        }
      };
    });
    const a = await inviteFrom(uma);
    await yan.goto(`${APP}/join#${a}`);
    await put(yan, "input[autocomplete=given-name]", "Yan");
    await tap(yan, "Join");
    await sleep(1500);
    await yan.goto("about:blank");
    await menu(uma, "Household");
    await tap(uma, "Replace the invite code");
    await until(uma, s => s.includes("Create a new invite code?"));
    await tap(uma, "Replace code");
    await until(uma, s => !s.includes("Create a new invite code?"));
    await sleep(1500);
    await tap(uma, "Done");
    const b = await inviteFrom(uma);
    check("(a new invite)", b.length === 20 && b !== a);
    await yan.goto(`${APP}/icon.svg`);
    await yan.evaluate(() => localStorage.removeItem("block"));
    await yan.goto(`${APP}/join#${b}`);
    await sleep(1500);
    const s0 = await text(yan);
    check("…which the screen offers", s0.includes("Join with the invite") && !/: .*: /.test(s0), s0);
    await tap(yan, "Join with the invite");
    await until(yan, s => s.includes("Your first name"));
    {
      await put(yan, "input[autocomplete=given-name]", "Yan");
      await tap(yan, "Join");
    }
    await inside(yan);
    check(
      "someone held up while joining gets in with the new invite",
      await until(yan, s => s.includes("Kale") && s.includes("Pecans")),
      `${s0}\n${await text(yan)}`,
    );
    const zoe = await phone("Zoe");
    await zoe.goto(`${APP}/join#${a}`);
    await until(zoe, s => s.includes("Your first name"));
    await put(zoe, "input[autocomplete=given-name]", "Zoe");
    await tap(zoe, "Join");
    check("an invite that has ended says so", await until(zoe, s => /ended|expired/.test(s), 12_000), await text(zoe));
    check(
      "…and leaves the box, so a new household can be started",
      await until(zoe, s => s.includes("New household")),
      await text(zoe),
    );
    await zoe.goto("about:blank");
    await zoe.goto(`${APP}/join#${a}`);
    check(
      "…and is not offered again: a new household can be started",
      await until(zoe, s => s.includes("New household")),
      await text(zoe),
    );
    await zoe.close();
    await yan.close();
  }
  // A household in words doesn't wait for storage that never answers
  {
    const abe = await phone("Abe");
    await abe.goto(`${APP}/?readable`);
    await until(abe, s => s.includes("New household"));
    await put(abe, "input[autocomplete=given-name]", "Abe");
    await tap(abe, "Start a new household");
    await until(abe, s => s.includes("Groceries"));
    await add(abe, "Dill");
    await until(abe, s => s.includes("Dill"));
    await sleep(600);
    await abe.evaluateOnNewDocument(() => {
      IDBFactory.prototype.open = (() => ({})) as any;
    });
    await abe.reload();
    check(
      "a household in words does not wait for storage that never answers",
      (await abe.waitForSelector(".conn.ok", { timeout: 4000 }).then(
        () => true,
        () => false,
      )) && (await text(abe)).includes("Dill"),
      await text(abe),
    );
    await abe.close();
  }
  await uma.close();
}
check("nothing went wrong on the way", odd.length === 0, odd.join(" | "));
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
