// Browser test: two phones in Chromium against the development server (npm run dev).
// Screenshots go to tests/screens/.
//   npm run test:ui
import { still } from "./still.ts";
import { fileURLToPath } from "node:url";
import { canStart, inviteOn, later } from "./phones.ts";
import fs from "node:fs";
import { addFiveFor } from "./five-stores.ts";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = process.env.LIST_APP ?? "http://127.0.0.1:4280";
const SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const phone = async () => {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on("pageerror", e => console.log("page error:", e instanceof Error ? e.message : e));
  p.on("console", m => {
    const t = m.text();
    if (t.startsWith("[list]") || /error|fail/i.test(t)) console.log(`${(p as any).who ?? "?"} ${t.slice(0, 300)}`);
  });
  return p;
};
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p))) return true;
    await sleep(100);
  }
  return false;
};
const clickText = (p: Page, label: string) =>
  p.evaluate(l => {
    const b = [...document.querySelectorAll("button")].find(
      x => x.getAttribute("aria-label") === l || x.textContent?.trim() === l,
    ) as HTMLButtonElement | undefined;
    b?.click();
    return !!b;
  }, label);
/** Another list, by way of the name at the top. */
const toList = async (p: Page, name: string) => {
  await p.click(".list-name");
  await p.waitForSelector(".list-pick");
  await p.evaluate(
    n =>
      ([...document.querySelectorAll(".list-pick")].find(b => b.children[1]!.textContent === n) as HTMLElement).click(),
    name,
  );
  await p.waitForFunction(() => !document.querySelector(".list-pick"));
};
const listShown = (p: Page) =>
  p.$eval(".list-name", e => (e as HTMLElement).innerText.replace(/^[^:]*:\s*/, "").trim());
const into = (p: Page, label: string) =>
  p.evaluate(
    l =>
      (
        [...document.querySelectorAll(".sheet .menu-item")].find(
          b => b.querySelector("b")?.textContent === l,
        ) as HTMLElement
      ).click(),
    label,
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
/** The changes waiting in a phone's storage (web/src/disk.ts), for a failure's message. */
const waitingOf = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<string>(resolve => {
        const q = indexedDB.open("list:shopping-dev");
        q.onsuccess = () => {
          const all = q.result.transaction("ops").objectStore("ops").getAll();
          all.onsuccess = () => {
            q.result.close();
            resolve(JSON.stringify(all.result));
          };
        };
        q.onerror = () => resolve("no storage");
      }),
  );
const codeOf = (s: string) => (s.match(/Code\s*([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/)?.[1] ?? "").replace(/-/g, "");
const rowNames = (p: Page, scope = "section.group") => p.$$eval(`${scope} .name`, els => els.map(e => e.textContent));
const type = async (p: Page, sel: string, s: string) => {
  await p.waitForSelector(sel, { visible: true }); // a tab or sheet that is still opening
  await p.click(sel, { count: 3 });
  await p.type(sel, s);
};

const ann = await phone(),
  bob = await phone();
(ann as any).who = "Ann";
(bob as any).who = "Bob";

// Ann starts a household
await ann.goto(APP);
await until(ann, s => s.includes("New household"));
await type(ann, "input[autocomplete=given-name]", "Ann");
await canStart(ann);
await clickText(ann, "Start a new household");
await later(ann);
await until(ann, s => s.includes("Groceries"));
await addFiveFor(ann);
check(
  "a household starts, on Groceries",
  await until(ann, s => s.includes("Groceries") && s.includes("Nothing to buy")),
);
await ann.screenshot({ path: SHOTS + "1-empty.png" });
{
  const barTo = (l: string) =>
    ann.evaluate(
      l => ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLElement).click(),
      l,
    );
  const box = () => ann.$("input[aria-label='Add an item']");
  const plan = (await text(ann)).includes("Type an item in the box above.") && !!(await box());
  await barTo("Shop");
  check(
    "an empty list names what is there to add with: the box in Plan, the + button in Shop",
    plan &&
      (await until(ann, s => s.includes("Tap the + button to add an item.") && !s.includes("box above"))) &&
      !(await box()) &&
      !!(await ann.$("button.fab")),
    (await text(ann)).slice(0, 300),
  );
  await barTo("Plan");
  await until(ann, s => s.includes("box above"));
}

// The household sheet shows a QR code and the code
await menu(ann, "Household");
await until(ann, s => s.includes("Recovery code"));
const code = await inviteOn(ann);
check("the household sheet shows the code and a QR", !!code && !!(await ann.$("img.qr")));
await ann.screenshot({ path: SHOTS + "2-household.png" });
await clickText(ann, "Done");

// Bob joins from a join link, in the browser (Android shares storage with its installed app)
await bob.goto(`${APP}/join#${code}`);
await until(bob, s => s.includes("Join"));
const manifest = await bob.$eval("link[rel=manifest]", e => (e as HTMLLinkElement).href);
const m = await (await fetch(manifest)).json();
check("a join link's manifest has no code in it", m.start_url === "/" && !manifest.includes(code));
check(
  "…and colors the phone's bars like the page, never green",
  m.theme_color === "#fcf8f1" && m.background_color === "#fcf8f1",
  JSON.stringify(m),
);
check(
  "the code is filled in from the link",
  (await bob.$eval("input[autocapitalize=characters]", e => (e as HTMLInputElement).value)) === code,
);
check(
  "the page declares one manifest, made by its script",
  (await bob.$$("link[rel=manifest]")).length === 1 &&
    !(await (await fetch(`${APP}/join`)).text()).includes('href="/manifest.webmanifest"'),
);
// Pasting the whole link, or the code with dashes, fills the code in.
const paste = (p: Page, sel: string, v: string) =>
  p.evaluate(
    (sel, v) => {
      const el = document.querySelector(sel) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    sel,
    v,
  );
await paste(bob, "input[autocapitalize=characters]", `Join our household on 7day Pantry ${APP}/join#${code}`);
check(
  "a pasted join link fills in just the code",
  (await bob.$eval("input[autocapitalize=characters]", e => (e as HTMLInputElement).value)) === code,
);
await paste(bob, "input[autocapitalize=characters]", code.replace(/(.{4})(?=.)/g, "$1-").toLowerCase());
check(
  "…and so does the code with dashes, in small letters",
  (await bob.$eval("input[autocapitalize=characters]", e => (e as HTMLInputElement).value)) === code,
);
await type(bob, "input[autocomplete=given-name]", "Bob");
await sleep(300);
await clickText(bob, "Join");
await later(bob);
check("Bob joins and sees the list", await until(bob, s => s.includes("Groceries")));

// Adding, live
await type(ann, "input[aria-label='Add an item']", "2 milk (2%)");
await ann.keyboard.press("Enter");
check(
  "Ann's item shows on Bob's phone",
  await until(bob, s => s.includes("Milk") && s.includes("×2") && s.includes("2%")),
);
await type(bob, "input[aria-label='Add an item']", "Eggs");
await bob.keyboard.press("Enter");
await type(bob, "input[aria-label='Add an item']", "Bread");
await bob.keyboard.press("Enter");
const both = await until(ann, s => s.includes("Eggs") && s.includes("Bread"));
check(
  "Bob's items show on Ann's phone",
  both,
  `Bob has ${JSON.stringify(await rowNames(bob))}, Ann has ${JSON.stringify(await rowNames(ann))}`,
);
if (!both) {
  console.log("BOB SCREEN:", JSON.stringify(await text(bob)));
  console.log("BOB INPUT:", await bob.$eval("input[aria-label='Add an item']", e => (e as HTMLInputElement).value));
  console.log("BOB OUTBOX:", await waitingOf(bob));
}

// Many changes in a row: each one reaches the other phone (an outbox once dropped the change after one the server had
// answered)
const rush = ["Apples", "Butter", "Carrots", "Dates", "Flour", "Garlic", "Honey", "Jam"];
for (const r of rush) {
  await bob.type("input[aria-label='Add an item']", r);
  await bob.keyboard.press("Enter");
}
check(
  "eight quick adds all reach the other phone",
  await until(ann, s => rush.every(r => s.includes(r)), 8000),
  JSON.stringify((await rowNames(ann)).filter(n => !rush.includes(n ?? ""))),
);
for (const r of rush) {
  await bob.evaluate(
    n =>
      (
        document.querySelector(`:is(button[aria-label="Edit ${n}"], button[title="Edit ${n}"])`) as HTMLButtonElement
      )?.click(),
    r,
  );
  await bob.waitForSelector("button.danger");
  await bob.evaluate(() => (document.querySelector("button.danger") as HTMLButtonElement)?.click());
}
check("…and eight quick deletes too", await until(ann, s => rush.every(r => !s.includes(r)), 8000));

// Swipes: right is bought, left is remove (with undo); a short drag is neither
const swipe = async (p: Page, name: string, by: number) => {
  const box = await p.evaluate(n => {
    const li = [...document.querySelectorAll("li.row")].find(l => l.querySelector(".name")?.textContent?.startsWith(n));
    li?.scrollIntoView({ block: "center" });
    const r = li?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, name);
  if (!box) return false;
  await p.mouse.move(box.x, box.y);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(box.x + (by * i) / 8, box.y + 2);
  await p.mouse.up();
  return true;
};
await type(ann, "input[aria-label='Add an item']", "Swipe test");
await ann.keyboard.press("Enter");
await until(bob, s => s.includes("Swipe test"));
const openNames0 = (p: Page) => p.$$eval("section.group .name", els => els.map(e => e.textContent ?? ""));
// Plan is for planning: nothing is checked off there. A tap opens the item.
const goTab = (p: Page, l: string) =>
  p.evaluate(
    l =>
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLButtonElement).click(),
    l,
  );
const endTrip = async (p: Page) => {
  await clickText(p, "Done shopping");
  await p.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      b => b.textContent === "End trip" && !(b as HTMLButtonElement).disabled,
    ),
  );
  await clickText(p, "End trip");
  await sleep(400);
};
await swipe(bob, "Swipe test", 160);
await sleep(500);
check(
  "in Plan, swiping right checks nothing off",
  (await openNames0(bob)).some(n => n.startsWith("Swipe test")) &&
    !(await text(ann)).match(/Recently bought[\s\S]*Swipe test/),
);
check("…there is no box to check", !(await bob.$("section.group [role=checkbox], section.group .box")));
await bob.evaluate(() =>
  (
    [...document.querySelectorAll("section.group .check")].find(b =>
      b.textContent?.startsWith("Swipe test"),
    ) as HTMLElement
  ).click(),
);
check("…and a tap opens the item", await until(bob, s => s.includes("Quantity") && s.includes("Buy at")));
await clickText(bob, "Done");
await sleep(300);
await goTab(bob, "Shop");
await bob.waitForSelector(".tripbar");
await swipe(bob, "Swipe test", 40);
await sleep(400);
check(
  "a short drag does nothing",
  (await rowNames(bob)).some(n => n?.startsWith("Swipe test")),
);
// Holding past the distance does nothing until release; sliding back first cancels
{
  const box = await bob.evaluate(() => {
    const li = [...document.querySelectorAll("li.row")].find(l =>
      l.querySelector(".name")?.textContent?.startsWith("Swipe test"),
    );
    li?.scrollIntoView({ block: "center" });
    const r = li!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await bob.mouse.move(box.x, box.y);
  await bob.mouse.down();
  for (let i = 1; i <= 8; i++) await bob.mouse.move(box.x + 20 * i, box.y + 2);
  await sleep(600);
  check(
    "held past the distance, nothing happens yet",
    (await rowNames(bob)).some(n => n?.startsWith("Swipe test")) &&
      !(await text(ann)).match(/Recently bought[\s\S]*Swipe test/),
  );
  check("…and the color fills in to show letting go will act", (await bob.$("li.row .swipe-bg.right.armed")) !== null);
  for (let i = 7; i >= 1; i--) await bob.mouse.move(box.x + 20 * i, box.y + 2);
  await bob.mouse.up();
  await sleep(600);
  check(
    "sliding back before letting go does nothing",
    (await rowNames(bob)).some(n => n?.startsWith("Swipe test")),
  );
}
await swipe(bob, "Swipe test", 160);
check(
  "swiping right marks an item bought, on both phones",
  (await until(ann, s => /Recently bought[\s\S]*Swipe test/.test(s))) &&
    !(await openNames0(ann)).some(n => n.startsWith("Swipe test")),
);
await swipe(bob, "Swipe test", 160);
const openNames = (p: Page) => p.$$eval("section.group .name", els => els.map(e => e.textContent ?? ""));
let back = false;
for (let i = 0; i < 50 && !back; i++) {
  back = (await openNames(ann)).some(n => n.startsWith("Swipe test"));
  if (!back) await sleep(100);
}
check("swiping right on a bought item puts it back on the list", back);
await goTab(bob, "Plan");
await sleep(400); // nothing in the cart: no trip to end
await swipe(bob, "Swipe test", -160);
check(
  "swiping left removes it, with an Undo bar",
  (await until(bob, s => s.includes("Removed Swipe test"))) && (await until(ann, s => !s.includes("Swipe test"))),
);
await bob.screenshot({ path: SHOTS + "7-undo.png" });
await clickText(bob, "Undo");
check(
  "Undo puts it back on both phones",
  (await until(ann, s => s.includes("Swipe test"))) && (await until(bob, s => !s.includes("Removed Swipe test"))),
);
await bob.evaluate(() =>
  (
    document.querySelector(
      `:is(button[aria-label="Edit Swipe test"], button[title="Edit Swipe test"])`,
    ) as HTMLButtonElement
  )?.click(),
);
check(
  "⋯ opens the item sheet, with Delete at the bottom",
  (await until(bob, s => s.includes("Quantity") && s.includes("Delete"))) &&
    (await bob.evaluate(() => {
      const b = [...document.querySelectorAll(".sheet button, [role=dialog] button")].pop();
      return b?.textContent === "Delete";
    })),
);
await bob.screenshot({ path: SHOTS + "8-sheet.png" });
await bob.evaluate(() => (document.querySelector("button.danger") as HTMLButtonElement)?.click());
check("Delete in the sheet removes it", await until(ann, s => !s.includes("Swipe test")));

// Suggestions
await type(ann, "input[aria-label='Add an item']", "eg");
check("typing suggests a known item", await until(ann, s => /Eggs · on list/.test(s)));
await ann.screenshot({ path: SHOTS + "3-suggest.png" });
await clickText(ann, "Eggs · on list");
await sleep(200);
check("a suggestion already on the list says so", await until(ann, s => s.includes("Eggs is already on the list")));
await clickText(ann, "Add one more");
check("…and Add one more raises its quantity", await until(bob, s => /Eggs\s*×2/.test(s)));

// Check off and recently bought
await goTab(bob, "Shop");
await bob.waitForSelector(".tripbar");
await bob.evaluate(() =>
  ([...document.querySelectorAll(".check")].find(b => b.textContent?.startsWith("Bread")) as HTMLButtonElement).click(),
);
check(
  "a check-off moves the item to recently bought on both phones",
  (await until(ann, s => s.includes("Recently bought"))) && !(await rowNames(ann)).some(n => n?.startsWith("Bread")),
);
await ann.screenshot({ path: SHOTS + "4-bought.png" });
await endTrip(bob);

// The connection dot, and the look settings
const dot = (p: Page) => p.$eval("button.conn", e => e.className.replace("conn", "").trim()).catch(() => "none");
check("connected, the dot is green", (await dot(bob)) === "ok");
await bob.click("button.conn");
check(
  "tapping the dot says so in words",
  await until(bob, s => s.includes("Up to date.") && /Last synced (just now|1 minute ago)/.test(s)),
);
await bob.click("button.conn");
await menu(bob, "Appearance");
await until(bob, s => s.includes("Brightness"));
await clickText(bob, "Dark");
await bob.click("button[aria-label=Magenta]");
await clickText(bob, "Done");
await menu(bob, "Language and Accessibility");
await until(bob, s => s.includes("Text size"));
for (let i = 0; i < 4; i++) await bob.click("button[aria-label='Larger text']"); // 5% each
const look = await bob.evaluate(() => ({
  mode: document.documentElement.dataset.mode,
  accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
  bg: getComputedStyle(document.documentElement).backgroundColor,
  font: getComputedStyle(document.body).fontFamily,
  saved: localStorage.getItem("list.theme"),
}));
check(
  "the look applies at once: dark, magenta, in Inter",
  look.mode === "dark" && look.accent === "#ee93bb" && look.bg === "rgb(25, 25, 28)" && /Inter/.test(look.font),
  JSON.stringify(look),
);
check(
  "…the font files load",
  await bob.evaluate(async () => {
    await document.fonts.ready;
    return (
      document.fonts.check("16px 'Inter Variable'") &&
      document.fonts.check("600 16px 'EB Garamond Variable'") &&
      [...document.fonts].some(f => /EB Garamond/.test(f.family) && f.status === "loaded")
    );
  }),
);
await bob.screenshot({ path: SHOTS + "9-theme.png" });
await bob.reload();
await until(bob, s => s.includes("Groceries"));
check(
  "in dark, the installed app's bars are the dark page's color",
  await (async () => {
    const href = await bob.$eval("link[rel=manifest]", e => (e as HTMLLinkElement).href);
    const dm = await (await fetch(href)).json();
    return dm.theme_color === "#19191c" && dm.background_color === "#19191c";
  })(),
);
check(
  "…and stays after reopening, with the text at 120%",
  await bob.evaluate(
    () =>
      getComputedStyle(document.documentElement).fontSize === "20.4px" &&
      document.documentElement.dataset.mode === "dark" &&
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() === "#ee93bb",
  ),
);
// Color themes, Black, and a color of one's own
await menu(bob, "Appearance");
await until(bob, s => s.includes("Color theme"));
const painted = () =>
  bob.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return {
      bg: s.getPropertyValue("--bg").trim(),
      surface: s.getPropertyValue("--surface").trim(),
      accent: s.getPropertyValue("--accent").trim(),
      page: getComputedStyle(document.body).backgroundColor,
      bar: document.querySelector("meta[name=theme-color]")!.getAttribute("content"),
    };
  });
await clickText(bob, "Black");
const black = await painted();
check(
  "Black is a true black page, the phone's bar too",
  black.page === "rgb(0, 0, 0)" && black.bar === "#000000",
  JSON.stringify(black),
);
check(
  "Default is what the app starts with",
  (await bob.evaluate(
    () =>
      [...document.querySelectorAll("[aria-label='Color theme'] button")].find(
        b => b.getAttribute("aria-pressed") === "true",
      )?.textContent,
  )) === "Default",
);
const soft = black;
await clickText(bob, "Vibrant");
const full = await painted();
await clickText(bob, "Material");
const tonal = await painted();
check(
  "Default has a softer accent than Vibrant, Material tints the cards",
  soft.accent !== full.accent &&
    tonal.accent === full.accent &&
    tonal.surface !== full.surface &&
    tonal.bg === "#000000",
  JSON.stringify([soft, full, tonal]),
);
await bob.click("button[aria-label=Custom]");
const field = (n: string) => `.own-color label:nth-child(${n === "Hex" ? 1 : 2}) input`,
  inField = (n: string) => bob.$eval(field(n), e => (e as HTMLInputElement).value);
await bob.type(field("RGB"), "255, 200, 0");
await sleep(150);
check(
  "a color of one's own by its RGB numbers, with the hex code filled in",
  (await painted()).accent === "#ffc800" &&
    (await inField("Hex")) === "#ffc800" &&
    (await inField("RGB")) === "255, 200, 0",
  JSON.stringify([await painted(), await inField("Hex"), await inField("RGB")]),
);
// The picker: a square of shades over a slider of hues
await bob.$eval(".picker", e => e.scrollIntoView({ block: "center" }));
await sleep(150);
const sq = await still(await bob.$(".picker-square")),
  scrolled = () => bob.$eval(".sheet", e => e.scrollTop),
  sat = await scrolled();
await bob.mouse.move(sq.x + sq.width / 2, sq.y + sq.height / 2);
await bob.mouse.down();
await bob.mouse.move(sq.x + sq.width - 1, sq.y + sq.height / 4, { steps: 5 });
await sleep(150);
const dragged = [await inField("Hex"), await inField("RGB")];
check(
  "dragging in the picker's square sets the shade as it goes, in both fields",
  /^#[bc][0-9a-f]9[4-7]0[0-3]$/.test(dragged[0]!) && /^19\d, 1(4[89]|5[01]), [0-3]$/.test(dragged[1]!),
  dragged.join(" / "),
);
await bob.mouse.move(sq.x + sq.width + 40, sq.y - 30, { steps: 3 });
await bob.mouse.up();
await sleep(150);
check(
  "…past its edge is its corner, the full color",
  (await inField("Hex")) === "#ffc800" && (await scrolled()) === sat,
  await inField("Hex"),
);
const bar0 = await still(await bob.$(".picker-hue"));
await bob.mouse.click(bar0.x + bar0.width / 2, bar0.y + bar0.height / 2);
await sleep(150);
check(
  "the slider sets the hue",
  /^#00f[c-f]f[c-f]$|^#00ff[c-f]./.test(await inField("Hex")) && (await painted()).accent === (await inField("Hex")),
  await inField("Hex"),
);
await bob.focus(".picker-square");
for (let i = 0; i < 60; i++) await bob.keyboard.press("ArrowDown");
await sleep(100);
const dark0 = await inField("Hex");
for (let i = 0; i < 60; i++) await bob.keyboard.press("ArrowUp");
await sleep(100);
check(
  "arrow keys move the shade, and through black the hue is kept",
  dark0 === "#000000" && /^#00f/.test(await inField("Hex")),
  `${dark0} ${await inField("Hex")}`,
);
await bob.screenshot({ path: SHOTS + "9c-picker.png" });
await type(bob, field("Hex"), "ffc800");
await sleep(150);
check(
  "…or by its hex code, which fills in the RGB",
  (await painted()).accent === "#ffc800" && (await inField("RGB")) === "255, 200, 0",
  JSON.stringify([await painted(), await inField("RGB")]),
);
await clickText(bob, "Light");
await sleep(100);
const pale = (await painted()).accent;
check(
  "…one too pale for a light page is shown darker, and said so",
  pale !== "#ffc800" && (await text(bob)).includes(`Shown as ${pale} so text stays readable.`),
  pale,
);
await type(bob, field("Hex"), "#12");
await sleep(100);
check(
  "…half a code changes nothing, and says why",
  (await painted()).accent === pale && (await text(bob)).includes("Not a hex code yet."),
);
await bob.type(field("Hex"), "3456");
await sleep(100);
await clickText(bob, "Dark");
await clickText(bob, "Material");
await sleep(100);
await bob.screenshot({ path: SHOTS + "9b-material.png" });
const kept0 = await painted();
await bob.reload();
await until(bob, s => s.includes("Groceries"));
const after0 = await painted();
check(
  "…and all of it is kept",
  JSON.stringify(kept0) === JSON.stringify(after0) &&
    (await (await fetch(await bob.$eval("link[rel=manifest]", e => (e as HTMLLinkElement).href))).json())
      .theme_color === kept0.bg,
  JSON.stringify([kept0, after0]),
);
await bob.evaluate(() => {
  localStorage.removeItem("list.theme");
  localStorage.removeItem("list.bars");
});

// Offline: Bob's changes wait, show at once, and go through on reconnect
await bob.setOfflineMode(true);
await bob.evaluate(() => window.dispatchEvent(new Event("offline")));
await type(bob, "input[aria-label='Add an item']", "Coffee");
await bob.keyboard.press("Enter");
await goTab(bob, "Shop");
await bob.waitForSelector(".tripbar");
await bob.evaluate(() =>
  ([...document.querySelectorAll(".check")].find(b => b.textContent?.startsWith("Milk")) as HTMLButtonElement).click(),
);
check("offline, a change shows at once on the phone", (await text(bob)).includes("Coffee"));
const waiting = await until(bob, s => /\d+ changes? waiting/.test(s) && /Offline\. Last synced/.test(s), 15000);
check("offline, the screen says changes are waiting", waiting, (await text(bob)).slice(0, 200));
check("…and the dot is grey", (await dot(bob)) === "off");
await bob.screenshot({ path: SHOTS + "5-offline.png" });
await sleep(500);
check("offline changes do not reach Ann yet", !(await text(ann)).includes("Coffee"));
// Done shopping, offline: the check says it couldn't reach the server and that changes are only on this phone.
const bar = (l: string) =>
  bob.evaluate(
    l =>
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLButtonElement).click(),
    l,
  );
await bar("Shop");
await until(bob, s => s.includes("Done shopping"));
await clickText(bob, "Done shopping");
check(
  "Done shopping offline warns: no server, changes only on this phone",
  await until(bob, s => s.includes("No connection.") && s.includes("Some changes haven't synced yet.")),
  (await text(bob)).slice(-400),
);
await clickText(bob, "End trip");
await bar("Plan");
await bob.setOfflineMode(false);
check("on reconnect, the waiting changes reach Ann", await until(ann, s => s.includes("Coffee"), 20000));
let milkOpen = true;
for (let i = 0; i < 50 && milkOpen; i++) {
  milkOpen = (await rowNames(ann)).some(n => n?.startsWith("Milk"));
  if (milkOpen) await sleep(100);
}
check("…including the check-off", !milkOpen);
if (milkOpen) {
  console.log("BOB OUTBOX:", await waitingOf(bob));
  console.log("BOB SCREEN:", JSON.stringify(await text(bob)));
  console.log("ANN SCREEN:", JSON.stringify(await text(ann)));
  await sleep(10000);
  console.log("10 s LATER, BOB OUTBOX:", await waitingOf(bob), "ANN:", JSON.stringify(await rowNames(ann)));
}
const noteGone = await until(bob, s => !/changes? waiting|Saving \d/.test(s), 10000);
check("…and the waiting note goes away", noteGone);
if (!noteGone)
  console.log("BOB OUTBOX:", await waitingOf(bob), "SCREEN:", JSON.stringify((await text(bob)).slice(0, 200)));

// A connection that died without a word: what waits goes over a new one soon after the signal is back.
{
  await bob.evaluate(() => {
    const dead = new WeakSet<WebSocket>(),
      send = WebSocket.prototype.send;
    let all = true;
    WebSocket.prototype.send = function (this: WebSocket, ...a: Parameters<typeof send>) {
      if (all) dead.add(this);
      if (!dead.has(this)) send.apply(this, a);
    };
    (window as any).signalBack = () => {
      all = false;
      window.dispatchEvent(new Event("online"));
    };
  });
  await type(bob, "input[aria-label='Add an item']", "Fennel");
  await bob.keyboard.press("Enter");
  await sleep(300);
  await bob.evaluate(() => (window as any).signalBack());
  const t = Date.now(),
    came = await until(ann, s => s.includes("Fennel"), 12000);
  check("a change on a dead connection gets through within seconds of the signal", came && Date.now() - t < 5500);
  await bob.evaluate(() =>
    (
      document.querySelector(':is(button[aria-label="Edit Fennel"], button[title="Edit Fennel"])') as HTMLButtonElement
    ).click(),
  );
  await bob.waitForSelector("button.danger");
  await bob.evaluate(() => (document.querySelector("button.danger") as HTMLButtonElement).click());
  await until(ann, s => !s.includes("Fennel"));
}

// A reload opens from the saved copy and stays joined
await bob.reload();
check(
  "after a reload the phone is still in, with the list",
  await until(bob, s => s.includes("Coffee") && s.includes("Groceries")),
);

// Clear checked
await clickText(ann, "Clear");
check("clear empties recently bought on both phones", await until(bob, s => !s.includes("Recently bought")));
await ann.screenshot({ path: SHOTS + "6-list.png" });

/** Undo goes with the first tap after its six seconds. */
const undoGone = async () => {
  for (let i = 0; i < 45 && (await ann.$(".undo")); i++) {
    await ann.evaluate(() => document.body.click());
    await sleep(200);
  }
};
// The floating add button
const fab = () =>
  ann.$eval("button.fab", e => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, spot: (e as HTMLElement).dataset.spot };
  });
const [vw, vh] = await ann.evaluate(() => [innerWidth, innerHeight]);
await undoGone();
await sleep(300);
let f = await fab();
const lineAt = await ann.$eval(".nocode", e => e.getBoundingClientRect().top); // no recovery code yet
check(
  "a round add button floats at the bottom right, above the tabs and the line on them",
  f.spot === "br" && f.x > vw - 60 && f.y > lineAt - 80 && f.y < lineAt - 28 && lineAt < vh - 64,
  JSON.stringify([f, lineAt]),
);
await ann.click(".list-name");
check(
  "the list's name opens the lists: the one on screen marked, what is left on each, a new one, and their names",
  (await until(ann, s => s.includes("New list") && s.includes("Edit lists"))) &&
    (await ann.$$eval(".list-pick", els =>
      els.map(e => `${e.textContent} ${e.getAttribute("aria-current")}`).join(),
    )) === `Groceries${await ann.$eval(".tab", e => e.getAttribute("title"))} true`,
  await ann.$$eval(".list-pick", els => els.map(e => `${e.textContent} ${e.getAttribute("aria-current")}`).join()),
);
await clickText(ann, "Edit lists");
check(
  "…which can be changed right there, with a way back",
  (await until(ann, s => s.includes("Back"))) && !!(await ann.$("input[aria-label='Name of the list Groceries']")),
);
check("…and the only list has no button to delete it", !(await ann.$(".listrow button")));
await clickText(ann, "Back");
await until(ann, s => s.includes("New list"));
await clickText(ann, "New list");
await ann.waitForSelector(".sheet input");
await ann.type(".sheet input", "Party");
await ann.keyboard.press("Enter");
await until(ann, s => s.startsWith("Party") || s.includes("Party"));
await sleep(300);
await ann.click(".list-name");
await until(ann, s => s.includes("Edit lists"));
await clickText(ann, "Edit lists");
await ann.waitForSelector("button[aria-label='Delete Party']");
await ann.click("button[aria-label='Delete Party']");
check(
  "a list can be deleted, and the app asks first",
  await until(ann, s => s.includes("Delete Party? Items on this list will not be deleted from history.")),
);
await ann.click(".confirm .danger-fill");
check(
  "…then it is gone, and the one that is left is on screen",
  await ann
    .waitForFunction(
      () =>
        document.querySelectorAll(".listrow").length === 1 &&
        document.querySelector(".list-name")?.textContent?.endsWith("Groceries"),
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    ),
);
await clickText(ann, "Back");
await until(ann, s => s.includes("New list"));
await clickText(ann, "Done");
await sleep(300);
await ann.click("button.fab");
check(
  "a tap opens an add box for the list on screen, ready to type",
  (await until(ann, s => s.includes("Add to Groceries"))) &&
    (await ann.evaluate(
      () =>
        document.activeElement?.closest(".sheet") !== null &&
        document.activeElement?.getAttribute("aria-label") === "Add an item",
    )),
);
const popup = async () => !!(await ann.$(".sheet[aria-label^='Add to']"));
const plus = async (n: string) => {
  await ann.click("button.fab");
  await ann.waitForSelector(".sheet input[aria-label='Add an item']");
  await ann.keyboard.type(n);
  await ann.keyboard.press("Enter");
  await sleep(300);
};
await ann.keyboard.type("Butter");
await ann.keyboard.press("Enter");
check(
  "…it closes once the item is added, which is on the other phone at once",
  (await until(ann, s => !s.includes("Add to Groceries"))) && (await until(bob, s => s.includes("Butter"))),
);
await plus("Jam");
check("…and again", !(await popup()) && (await until(bob, s => s.includes("Jam"))));
await plus("3 Jam");
check(
  "more of what is on the list: it closes, and says what the item is now, with Undo",
  !(await popup()) && (await until(ann, s => s.includes("Jam is now ×4, and was ×1"))),
  await text(ann),
);
await ann.click(".undo button");
check("…which takes it back", await until(bob, s => /Jam/.test(s) && !/Jam ×/.test(s)));
await plus("Jam");
check(
  "a name on the list already adds nothing, so it stays open and says so",
  (await popup()) && (await until(ann, s => s.includes("Jam is already on the list"))),
);
await ann.click(".sheet .already button[aria-label='Add one more']");
check("…and one more closes it", (await until(ann, s => s.includes("Jam is now ×2, and was ×1"))) && !(await popup()));
await ann.click(".undo button");
await sleep(300);
await undoGone();
await sleep(300);
const resting = (await fab()).y;
await ann.evaluate(() =>
  (
    document.querySelector(`:is(button[aria-label="Edit Jam"], button[title="Edit Jam"])`) as HTMLButtonElement
  )?.click(),
);
await until(ann, s => s.includes("Added by "));
await ann.evaluate(() => (document.querySelector("button.danger") as HTMLButtonElement)?.click());
await until(ann, s => s.includes("Removed Jam"));
await sleep(300);
check("it rises above the Undo bar while one shows", resting - (await fab()).y === 64, `${resting} ${(await fab()).y}`);
await undoGone();
await sleep(300);
// Drag it up and to the left; it snaps to the top left.
f = await fab();
await ann.mouse.move(f.x, f.y);
await ann.mouse.down();
for (let i = 1; i <= 10; i++) await ann.mouse.move(f.x - ((f.x - 40) * i) / 10, f.y - ((f.y - 200) * i) / 10);
await ann.mouse.up();
await sleep(400);
f = await fab();
check("dragged, it snaps to the nearest corner", f.spot === "tl" && f.x < 60, JSON.stringify(f));
check("…without opening the add box", !(await text(ann)).includes("Add to Groceries"));
// Dragged near the middle of the bottom edge, it rests there.
await ann.mouse.move(f.x, f.y);
await ann.mouse.down();
for (let i = 1; i <= 10; i++)
  await ann.mouse.move(f.x + ((vw / 2 + 10 - f.x) * i) / 10, f.y + ((vh - 60 - f.y) * i) / 10);
await ann.mouse.up();
await sleep(400);
f = await fab();
check("…or to the middle of an edge", f.spot === "bc" && Math.abs(f.x - vw / 2) < 2, JSON.stringify(f));
await ann.reload();
await until(ann, s => s.includes("Groceries"));
check("this phone keeps the spot", (await fab()).spot === "bc");
await ann.focus("button.fab");
await ann.keyboard.press("ArrowRight");
check("arrow keys move it too", (await fab()).spot === "br");
await menu(ann, "Language and Accessibility");
await until(ann, s => s.includes("+ button position"));
check(
  "Language and Accessibility has the languages, text size and + button, in that order",
  /^Language and Accessibility\s*Done\s*Language[\s\S]*Additional receipt language[\s\S]*Text size: 100%[\s\S]*\+ button position/.test(
    await ann.$eval(".sheet", e => (e as HTMLElement).innerText),
  ),
  await ann.$eval(".sheet", e => (e as HTMLElement).innerText.slice(0, 600)),
);
await ann.$eval("select[aria-label='+ button position']", e => e.scrollIntoView({ block: "center" }));
await ann.screenshot({ path: SHOTS + "11-fab-settings.png" });
await ann.select("select[aria-label='+ button position']", "tl");
await clickText(ann, "Done");
await until(ann, s => !s.includes("+ button position"));
f = await fab();
check("…and so does its setting, without dragging", f.spot === "tl" && f.x < 60, JSON.stringify(f));
await menu(ann, "Language and Accessibility");
await until(ann, s => s.includes("+ button position"));
await ann.select("select[aria-label='+ button position']", "br");
await clickText(ann, "Done");
await until(ann, s => !s.includes("+ button position"));
await ann.screenshot({ path: SHOTS + "11-fab.png" });

// Rows stay put under the finger
for (const n of [
  "Apples",
  "Bananas",
  "Carrots",
  "Lettuce",
  "Onions",
  "Peppers",
  "Potatoes",
  "Tomatoes",
  "Rice",
  "Flour",
  "Sugar",
  "Pasta",
  "Oats",
  "Beans",
  "Soup",
  "Salt",
  "Chips",
  "Crackers",
  "Soap",
  "Shampoo",
]) {
  await type(ann, "input[aria-label='Add an item']", n);
  await ann.keyboard.press("Enter");
  await sleep(60);
}
await until(bob, s => s.includes("Shampoo") && s.includes("Apples"), 8000);
const yOf = (p: Page, name: string) =>
  p.evaluate(n => {
    const el = [...document.querySelectorAll("section.group .name > span")].find(e => e.firstChild?.textContent === n);
    return el ? Math.round(el.getBoundingClientRect().y) : null;
  }, name);
// So far that all of Produce, where the next one goes, is above the screen
await bob.evaluate(() => {
  const produce = [...document.querySelectorAll("section.group")].find(
    s => s.querySelector("h3")?.textContent === "Produce",
  )!;
  scrollBy(
    0,
    produce.getBoundingClientRect().bottom - document.querySelector("header")!.getBoundingClientRect().bottom + 20,
  );
});
await sleep(300);
const pick = await bob.evaluate(() => {
  const els = [...document.querySelectorAll("section.group .name > span")].map(e => ({
    n: e.firstChild?.textContent ?? "",
    y: e.getBoundingClientRect().y,
  }));
  return els.find(e => e.y > 300 && e.y < 600)?.n ?? "";
});
const before = await yOf(bob, pick);
await type(ann, "input[aria-label='Add an item']", "Grapes");
await ann.keyboard.press("Enter");
await until(bob, s => s.includes("Grapes"));
await sleep(300);
const after = await yOf(bob, pick);
check(
  "an item added above by someone else leaves the row under the finger in place",
  before !== null && before === after,
  `${pick} ${before} -> ${after}`,
);
// Checking a row off: the row below must not slide into the finger's spot at once.
await goTab(bob, "Shop");
await bob.waitForSelector(".tripbar");
await sleep(300);
await bob.evaluate(() => scrollTo(0, 60));
await sleep(200);
const rowsY = await bob.evaluate(() =>
  [...document.querySelectorAll("section.group .name > span")]
    .map(e => ({ n: e.firstChild?.textContent ?? "", y: Math.round(e.getBoundingClientRect().y) }))
    .filter(r => r.y > 200 && r.y < 600),
);
const [r1, r2] = rowsY;
await bob.evaluate(
  n =>
    (
      [...document.querySelectorAll("section.group li.row")]
        .find(e => e.querySelector(".name > span")?.firstChild?.textContent === n)
        ?.querySelector("button.check") as HTMLButtonElement
    ).click(),
  r1.n,
);
await sleep(150);
const r2y = await yOf(bob, r2.n);
check(
  "checking an item off doesn't slide the next row under the finger",
  r2y !== null && Math.abs(r2y - r2.y) < 2,
  `${r2.n} ${r2.y} -> ${r2y}`,
);
check(
  "…the checked row stays in place, crossed out",
  await bob.evaluate(
    n =>
      !![...document.querySelectorAll("section.group li.row.done")].find(
        e => e.querySelector(".name > span")?.firstChild?.textContent === n,
      ),
    r1.n,
  ),
);
const cartNames = (p: Page) =>
  p.$$eval("section.cart .name > span", els => els.map(e => e.firstChild?.textContent ?? ""));
check(
  "…and goes to In the cart, at the bottom, after a pause",
  (await until(bob, s => s.includes("In the cart (1)"), 6000)) &&
    (await cartNames(bob)).join() === r1.n &&
    (await bob.evaluate(() => {
      const c = document.querySelector("section.cart")!.getBoundingClientRect().top;
      return [...document.querySelectorAll("section.group")].every(g => g.getBoundingClientRect().top < c);
    })),
);
check(
  "…without the page following it there",
  (await bob.evaluate(() => scrollY)) < 120,
  String(await bob.evaluate(() => scrollY)),
);
await endTrip(bob);
check(
  "End trip moves it to Recently bought",
  await until(bob, s => s.includes("Recently bought") && s.indexOf(r1.n) > s.indexOf("Recently bought")),
);

// Shopping: the Shop tab, a trip, the trip total
const tabBtn = (p: Page, label: string) =>
  p.evaluate(
    l =>
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLButtonElement).click(),
    label,
  );
await bob.evaluate(() => scrollTo(0, 0));
await tabBtn(bob, "Shop");
await bob.waitForSelector(".tripbar");
await sleep(300);
const inBar = () =>
  bob.evaluate(() => {
    const [f, bar, sums, done] = [".fab", ".tripbar", ".trip-sums", ".tripbar .primary"].map(q =>
      document.querySelector(q)?.getBoundingClientRect(),
    );
    return (
      !!f &&
      !!bar &&
      !!sums &&
      f.top >= bar.top &&
      f.bottom <= bar.bottom &&
      f.right <= bar.right &&
      sums.right <= f.left &&
      (!done || done.right <= f.left - 4)
    );
  });
check("in Shop the + is in the shopping bar, over no item and nothing the bar says", await inBar());
check(
  "the Shop tab hides the add box, with no status line over the list",
  !(await text(bob)).includes("Up to date.") && !(await bob.$("input[aria-label='Add an item']")),
);
const barSays = () => bob.$eval(".tripbar", e => (e as HTMLElement).innerText.replace(/\s+/g, " ")),
  whole = () =>
    bob.$$eval(".trip-sums span", els =>
      els.every(e => e.scrollWidth <= e.clientWidth + 1 && getComputedStyle(e).textOverflow !== "ellipsis"),
    );
check(
  "…and a look at it is no trip: how many items there are, and nothing to be done with",
  /^\d+ items\b/.test(await barSays()) && !/in the cart|Done shopping|\$0\.00/.test(await text(bob)),
  await barSays(),
);
{
  const tick = () => bob.evaluate(() => (document.querySelector("section.group li.row .check") as HTMLElement).click());
  await tick();
  check(
    "…the first item checked off starts one",
    await until(bob, s => /in the cart/.test(s) && s.includes("Done shopping")),
    await barSays(),
  );
  check("…with all that the bar says to be read", await whole(), await barSays());
  await sleep(250);
  check("…and room for Done shopping beside the +", await inBar());
  await tick();
  check(
    "…and put back at once, there is none",
    await until(bob, s => !s.includes("Done shopping") && !/in the cart/.test(s)),
    await barSays(),
  );
  await sleep(300);
}
const firstOpen = await bob.evaluate(
  () =>
    (document.querySelector("section.group li.row:not(.done) .name > span") as HTMLElement).firstChild?.textContent ??
    "",
);
await bob.evaluate(
  n =>
    (
      [...document.querySelectorAll("section.group li.row")]
        .find(e => e.querySelector(".name > span")?.firstChild?.textContent === n)
        ?.querySelector("button.check") as HTMLButtonElement
    ).click(),
  firstOpen,
);
await sleep(4000); // past the 3 seconds a checked row waits in its place
check(
  "a checked item is in the cart for the whole trip, one line high",
  (await cartNames(bob)).includes(firstOpen) &&
    (await bob.$eval("section.cart li.row", e => e.getBoundingClientRect().height)) < 50,
  String(await bob.$eval("section.cart li.row", e => e.getBoundingClientRect().height)),
);
await bob.screenshot({ path: SHOTS + "15b-cart.png", fullPage: true });
check(
  "…and counts in the cart, with no $0 for a price nobody knows",
  (await until(bob, s => /1 in the cart/.test(s))) && !/\$0\.00/.test(await text(bob)),
);
check("…with prices nobody knows said so, never $0", /with no price/.test(await text(bob)));
await type(ann, "input[aria-label='Add an item']", "Lemons");
await ann.keyboard.press("Enter");
check(
  "an item someone adds mid-trip shows as New",
  (await until(bob, s => s.includes("Lemons"))) &&
    (await bob.evaluate(() => !!document.querySelector("li.row .new-tag"))),
);
check(
  "…and a banner names it until reviewed",
  await until(bob, s => /1 item added while shopping\s*Lemons/.test(s)),
  (await text(bob)).slice(0, 500),
);
// More of an item already on the list counts too, though it merges into the old row.
const already = await ann.evaluate(
  () =>
    [...document.querySelectorAll("section.group li.row:not(.done) .name > span")]
      .map(e => e.firstChild?.textContent ?? "")
      .find(n => n && n !== "Lemons") ?? "",
);
await type(ann, "input[aria-label='Add an item']", already);
await ann.keyboard.press("Enter");
await sleep(200);
await clickText(ann, "Add one more");
check(
  "…more of an item already there counts as added too",
  await until(bob, s => new RegExp(`2 items added while shopping\\s*${already} · Lemons`).test(s)),
  `${already}: ${(await text(bob)).slice(0, 300)}`,
);
await clickText(bob, "Review");
check(
  "Review lists who asked and when",
  await until(bob, s => s.includes("Added while shopping") && /Lemons[^\n]*Ann, (just now|1 minute ago)/.test(s)),
);
await bob.screenshot({ path: SHOTS + "18-incoming.png" });
await clickText(bob, "Got it");
check(
  "…and Got it clears the banner, the New tags staying",
  (await until(bob, s => !s.includes("added while shopping"))) &&
    (await bob.evaluate(() => document.querySelectorAll("li.row .new-tag").length >= 2)),
);
await bob.reload();
check(
  "the app reopens on the Shop tab during a trip",
  await until(bob, s => s.includes("Done shopping") && /in the cart/.test(s), 8000),
);
await bob.screenshot({ path: SHOTS + "14-shop.png" });
await bob.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
await sleep(300);
await bob.screenshot({ path: SHOTS + "15-shop-dark.png" });
await bob.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
await clickText(bob, "Done shopping");
check(
  "Done shopping checks with the server first",
  await until(bob, s => s.includes("List is up to date.") && s.includes("All changes saved.")),
  (await text(bob)).slice(-400),
);
check(
  "…and lists what's still on the list, marking new additions",
  await until(
    bob,
    s => /Still on the list \(\d+\)/.test(s) && /Lemons[^\n]*added (just now|1 minute ago) by Ann/.test(s),
  ),
  (await text(bob)).slice(-600),
);
await bob.screenshot({ path: SHOTS + "17-checkout.png" });
await clickText(bob, "Keep shopping");
check(
  "…Keep shopping goes back to the trip",
  await until(bob, s => s.includes("Done shopping") && !s.includes("Still on the list")),
);
await clickText(bob, "Done shopping");
await until(bob, s => s.includes("All changes saved."));
await clickText(bob, "End trip");
check(
  "End trip ends it: back to the list, the item under Recently bought",
  (await until(bob, s => s.includes("Recently bought") && s.indexOf(firstOpen) > s.indexOf("Recently bought"))) &&
    !!(await bob.$("input[aria-label='Add an item']")),
);
await sleep(300); // the page has slid in
await bob.screenshot({ path: SHOTS + "13-list-tabs.png" });

// What a finger can hit, which is more than what shows (style.css, Touch areas)
{
  const small =
    (await bob.evaluate(`(() => { const out = []; for (const e of document.querySelectorAll("button, a, input")) { if (!e.offsetParent) continue; const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; if (r.top < 0 || r.bottom > innerHeight || x < 0 || x > innerWidth) continue;
  const on = (a, b) => { const t = document.elementFromPoint(a, b); return !!t && (t === e || e.contains(t)); }; if (!on(x, y) || ![[x, r.top + 2], [x, r.bottom - 2], [r.left + 4, y], [r.right - 4, y]].every(q => on(...q))) continue;      /* partly under the + or a bar */
    let h = 1, w = 1; for (const d of [-1, 1]) { for (let k = 1; k < 40 && on(x, y + d * k); k++) h++; for (let k = 1; k < 40 && on(x + d * k, y); k++) w++; } if (h < 40 || w < 40) out.push((e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 24) + " " + w + "x" + h); } return out; })()`)) as string[];
  check(
    "everything to tap on the list is 44 px or close to it, also where two are near each other",
    !small.length,
    small.join(", "),
  );
}
await bob.evaluate(() => (document.querySelector("button[aria-label^='Edit ']") as HTMLButtonElement).click());
await until(bob, s => s.includes("Quantity"));
await bob.screenshot({ path: SHOTS + "12-stepper.png" });

// Select: several items at once
await clickText(bob, "Done");
const home = await listShown(bob);
await bob.click(".list-name");
await until(bob, s => s.includes("New list"));
await clickText(bob, "New list");
await bob.waitForSelector("input[aria-label='List name']");
await bob.type("input[aria-label='List name']", "Party");
await bob.keyboard.press("Enter");
await until(bob, s => s.includes("Party"));
// The other list already has Plates: a move merges into them, and Undo must leave them as they were.
await type(bob, "input[aria-label='Add an item']", "2 Plates");
await bob.keyboard.press("Enter");
await until(bob, s => s.includes("Plates"));
await toList(bob, home);
for (const n of ["Plates", "Cups", "Napkins"]) {
  await type(bob, "input[aria-label='Add an item']", n);
  await bob.keyboard.press("Enter");
}
await until(bob, s => s.includes("Napkins"));
const tapRow = (p: Page, n: string) =>
  p.evaluate(
    n =>
      (
        [...document.querySelectorAll("li.row")]
          .find(li => li.querySelector(".name")?.textContent?.startsWith(n))
          ?.querySelector("button.check") as HTMLButtonElement
      ).click(),
    n,
  );
await clickText(bob, "Select");
check("Select opens the action bar", await until(bob, s => s.includes("0 selected")));
await tapRow(bob, "Plates");
await tapRow(bob, "Cups");
check(
  "…a tap picks a row, without checking it off",
  (await until(bob, s => s.includes("2 selected"))) &&
    (await bob.$$eval("li.row.selected", els => els.filter(e => !e.classList.contains("done")).length)) === 2,
);
check(
  "…and Merge takes the place of Edit when two are picked",
  (await bob.$eval(".select-actions button", b => b.textContent)) === "Merge",
);
await bob.screenshot({ path: SHOTS + "16-select.png" });
await clickText(bob, "Move");
await bob.waitForSelector(".select-actions button.on");
check(
  "…and the action that is open is filled in, not only in another color",
  await bob.$$eval(".select-actions button", bs => {
    const all = bs.map(b => ({ open: b.ariaExpanded === "true", ground: getComputedStyle(b).backgroundColor })),
      open = all.filter(b => b.open);
    return open.length === 1 && !all.some(b => !b.open && b.ground === open[0]!.ground);
  }),
);
await bob.evaluate(() =>
  (
    [...document.querySelectorAll(".select-pick button")].find(b => b.textContent === "Party") as HTMLButtonElement
  ).click(),
);
check(
  "Move takes them to another list, with Undo",
  (await until(bob, s => s.includes("Moved 2 items to Party"))) &&
    !(await openNames(bob)).some(n => /^(Plates|Cups)/.test(n)),
);
await clickText(bob, "Undo");
check("…and Undo brings them back", await until(bob, s => s.includes("Plates") && s.includes("Cups")));
await toList(bob, "Party");
check(
  "…leaving the other list as it was: its own Plates ×2 kept",
  await until(bob, s => /Plates\s*×2/.test(s) && !s.includes("Cups")),
  (await openNames(bob)).join("|"),
);
await toList(bob, home);
await until(bob, s => s.includes("Napkins"));
// Undo of a move onto the same item in another unit, and Select across stores.
{
  const add = async (what: string) => {
    await type(bob, "input[aria-label='Add an item']", what);
    await bob.keyboard.press("Enter");
  };
  const moveTo = async (n: string, list: string) => {
    await clickText(bob, "Select");
    await until(bob, s => s.includes("0 selected"));
    await tapRow(bob, n);
    await until(bob, s => s.includes("1 selected"));
    await clickText(bob, "Move");
    await bob.evaluate(
      l =>
        ([...document.querySelectorAll(".select-pick button")].find(b => b.textContent === l) as HTMLElement).click(),
      list,
    );
  };
  await toList(bob, "Party");
  await add("500 mL cider");
  await until(bob, s => s.includes("Cider"));
  await toList(bob, home);
  await add("1 L cider");
  await until(bob, s => s.includes("Cider"));
  await toList(bob, "Party");
  await moveTo("Cider", home);
  await until(bob, s => s.includes(`Moved 1 item to ${home}`));
  await toList(bob, home);
  check("1 L and 500 mL moved together are 1500 mL", await until(bob, s => /Cider[^]{0,12}1,?500 mL/.test(s)));
  await clickText(bob, "Undo");
  check("…and Undo gives this list its 1 L back", await until(bob, s => /Cider[^]{0,12}1 L/.test(s)));
  await toList(bob, "Party");
  check("…and the other its 500 mL", await until(bob, s => /Cider[^]{0,12}500 mL/.test(s)));
  await toList(bob, home);
  await clickText(bob, "Select");
  await tapRow(bob, "Cider");
  await until(bob, s => s.includes("1 selected"));
  await bob.evaluate(() =>
    (
      [...document.querySelectorAll("[aria-label='Store'] button")].find(b =>
        b.textContent?.includes("Aldi"),
      ) as HTMLElement
    ).click(),
  );
  check("another store starts Select over", await until(bob, s => !s.includes("1 selected")));
  await bob.evaluate(() => (document.querySelector("[aria-label='Store'] button") as HTMLElement).click());
  await until(bob, s => s.includes("Cider"));
}
// A long press on a row starts Select with that row picked.
const box = await bob.evaluate(() => {
  const li = [...document.querySelectorAll("li.row")].find(li =>
    li.querySelector(".name")?.textContent?.startsWith("Napkins"),
  )!;
  li.scrollIntoView({ block: "center" });
  const r = li.querySelector(".name")!.getBoundingClientRect();
  return { x: r.x + 20, y: r.y + r.height / 2 };
});
await bob.mouse.move(box.x, box.y);
await bob.mouse.down();
await sleep(700);
await bob.mouse.up();
check(
  "a long press starts Select with that row",
  (await until(bob, s => s.includes("1 selected"))) &&
    (await bob.$$eval("li.row.selected .name", els => els.map(e => e.textContent ?? "")))[0]?.startsWith("Napkins"),
);
check(
  "…without checking it off",
  !(await bob.$$eval("li.row.done .name", els => els.map(e => e.textContent ?? ""))).some(n => n.startsWith("Napkins")),
);
await tapRow(bob, "Cups");
await bob.evaluate(() =>
  (
    [...document.querySelectorAll(".select-actions button")].find(b => b.textContent === "Remove") as HTMLElement
  ).click(),
);
check(
  "Remove takes them off together, with one Undo",
  (await until(bob, s => s.includes("Removed 2 items"))) &&
    !(await openNames(bob)).some(n => /^(Napkins|Cups)/.test(n)) &&
    !(await bob.$(".selectbar")),
);
// A quick tap on + opens the add sheet and it stays open (only a long hold worked)
await bob.tap(".fab");
await sleep(600);
check("a quick tap on + opens the add sheet, and it stays open", !!(await bob.$(".sheet[aria-label^='Add to']")));
// A finger is never quite still, and with the Undo bar there the + rests above its place
{
  await bob.keyboard.press("Escape");
  await sleep(400);
  if (!(await bob.$(".undo"))) {
    await clickText(bob, "Select");
    await sleep(200);
    await tapRow(bob, "Soap");
    await bob.evaluate(() =>
      (
        [...document.querySelectorAll(".select-actions button")].find(b => b.textContent === "Remove") as HTMLElement
      ).click(),
    );
    await sleep(700);
  }
  const at = await bob.$eval(".fab", e => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }),
    undo = !!(await bob.$(".undo"));
  await bob.touchscreen.touchStart(at.x, at.y);
  await sleep(30);
  await bob.touchscreen.touchMove(at.x + 1, at.y + 2);
  await sleep(30);
  await bob.touchscreen.touchEnd();
  await sleep(600);
  check(
    "…also when the finger moves a little, with the Undo bar there",
    undo && !!(await bob.$(".sheet[aria-label^='Add to']")),
    `${undo} ${await bob.$$eval(".sheet", e => e.map(x => x.getAttribute("aria-label")).join())}`,
  );
}
await bob.tap(".backdrop");
await sleep(400); // the backdrop's middle: above the sheet at the bottom? fall back to a corner below
if (await bob.$(".sheet[aria-label^='Add to']")) {
  await bob.touchscreen.tap(20, 20);
  await sleep(400);
}
check("…and a tap on the backdrop still closes it", !(await bob.$(".sheet[aria-label^='Add to']")));
// Back (Android's Back left the app mid-trip, leaving a dark screen)
const tabTo = (p: Page, l: string) =>
  p.evaluate(
    l =>
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLButtonElement).click(),
    l,
  );
const goBack = async (p: Page) => {
  await p.evaluate(() => history.back());
  await sleep(400);
};
const alive = (p: Page) => p.$eval("#root", e => e.childElementCount > 0);
const planShown = async (p: Page) =>
  !!(await p.$("input[aria-label='Add an item']")) && !(await text(p)).includes("Done shopping");
const untilPlan = async (p: Page, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await planShown(p)) return true;
    await sleep(100);
  }
  return false;
};
await bob.evaluate(() =>
  (
    [...document.querySelectorAll(".bottombar button")].find(b => b.textContent === "More") as HTMLButtonElement
  ).click(),
);
await bob.waitForSelector(".menu-item");
await goBack(bob);
check("Back closes an open sheet", !(await bob.$(".menu-item")) && (await alive(bob)) && (await planShown(bob)));
await clickText(bob, "Select");
await until(bob, s => s.includes("0 selected"));
await goBack(bob);
check("Back ends Select", !(await bob.$(".selectbar")) && (await planShown(bob)));
await tabTo(bob, "Shop");
await bob.waitForSelector(".tripbar");
await tabTo(bob, "Meals");
await until(bob, s => s.includes("This week"));
await goBack(bob);
const inShop = () =>
  bob.waitForSelector(".tripbar", { timeout: 5000 }).then(
    () => true,
    () => false,
  );
check("Back goes to the tab before", await inShop());
await goBack(bob);
check(
  "…and again, to Plan",
  await untilPlan(bob),
  JSON.stringify(await bob.evaluate(() => [history.state, history.length, document.body.innerText.slice(0, 200)])),
);
await tabTo(bob, "Shop");
await bob.waitForSelector(".tripbar");
await tabTo(bob, "Plan");
await untilPlan(bob);
await bob.reload();
await untilPlan(bob, 10000);
await goBack(bob);
check("after a reload, Back still goes to the tab before", (await inShop()) && (await alive(bob)));
await bob.evaluate(() => (document.querySelector("section.group li.row:not(.done) .check") as HTMLElement).click());
await until(bob, s => s.includes("Done shopping"));
await clickText(bob, "Done shopping");
// Greyed out while the app checks with the server: a press before that does nothing (this check failed once)
await bob.waitForFunction(() =>
  [...document.querySelectorAll("button")].some(
    b => b.textContent === "End trip" && !(b as HTMLButtonElement).disabled,
  ),
);
await clickText(bob, "End trip");
check("End trip goes back to Plan", await untilPlan(bob));
await goBack(bob);
await sleep(300);
check("after End trip, Back does not reopen Shop", (await alive(bob)) && !(await bob.$(".tripbar")));
// How well changes got through this run, as the phone counted it (release roadmap 6)
const counted = await bob.evaluate(() => JSON.parse(localStorage.getItem("list.syncStats") ?? "{}"));
check(
  "the phone counts its saves, and none went missing",
  counted.saves?.reduce((a: number, b: number) => a + b, 0) > 5 &&
    counted.missing === 0 &&
    counted.catchups?.some((n: number) => n > 0),
  JSON.stringify(counted),
);

// The status popup, and compact items
await tabTo(bob, "Plan");
await sleep(300);
await bob.click("button.conn");
check("a tap on the dot shows the status", await until(bob, s => s.includes("Up to date.")));
await sleep(300);
await bob.screenshot({ path: SHOTS + "19-status.png" });
await bob.evaluate(() => document.body.click());
check("…which goes with the next tap", await until(bob, s => !s.includes("Up to date."), 2000));
const heights = () => bob.$$eval("section.group li.row", els => els.map(e => (e as HTMLElement).offsetHeight));
// One checked off just now stays in its place for 3 seconds, and would be missing from the second look.
await bob.waitForFunction(() => !document.querySelector("section.group li.row.done"), { timeout: 8000 });
const tall = await heights();
await menu(bob, "Appearance");
await until(bob, s => s.includes("Spacious"));
await clickText(bob, "Compact");
await clickText(bob, "Done");
await sleep(300);
const short = await heights();
check(
  "compact items take less room, each one line",
  short.length === tall.length && short.every((h, i) => h < tall[i]) && Math.max(...short) <= 40,
  `${tall} -> ${short}`,
);
check(
  "…between dashed lines, with the margins of the field above",
  await bob.evaluate(() => {
    const e = document.querySelector("section.group .items")!,
      c = getComputedStyle(e),
      r = e.getBoundingClientRect(),
      f = document
        .querySelector("input[aria-label='Add an item'], input[placeholder='Add an item']")!
        .getBoundingClientRect();
    return (
      c.borderRadius === "0px" &&
      c.borderLeftWidth === "0px" &&
      getComputedStyle(e.querySelector(".row")!).borderBottomStyle === "dashed" &&
      Math.abs(r.left - f.left) < 1 &&
      Math.abs(r.right - f.right) < 1
    );
  }),
);
await bob.screenshot({ path: SHOTS + "20-compact.png" });
await bob.reload();
await bob.waitForSelector("[aria-label='All stores']", { timeout: 10_000 });
await sleep(400);
check("…and stay so", Math.max(...(await heights())) <= 40);
{
  // The name comes first: a long note once broke "Cilantro" in two
  for (const n of ["Cilantro", "Jalapeno peppers", "Limes"]) {
    await bob.type(
      "input[aria-label='Add an item']",
      `2 ${n} (from the spicy lime chicken that we had on Sunday, with the green sauce)`,
    );
    await bob.keyboard.press("Enter");
    await until(bob, s => s.includes(n));
  }
  await sleep(300);
  const lines = () =>
    bob.$$eval("section.group li.row .name", els =>
      els.map(e => {
        const s = e.querySelector("span")!,
          n = e.querySelector<HTMLElement>(".note:not(.price)");
        return {
          t: s.textContent!,
          h: Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight)),
          note: n ? n.offsetWidth : -1,
          cut: n ? n.scrollWidth > n.clientWidth : false,
        };
      }),
    );
  const l = await lines(),
    long = l.filter(x => /^(Cilantro|Jalapeno|Limes)/.test(x.t));
  check(
    "a long note leaves the whole name on its line, and has the rest",
    long.length === 3 && l.every(x => x.h === 1) && long.every(x => x.cut && x.note > 40),
    JSON.stringify(l),
  );
  await bob.screenshot({ path: SHOTS + "20b-compact-notes.png" });
  for (const n of ["Cilantro", "Jalapeno peppers", "Limes"]) {
    await bob.click(`:is(button[aria-label='Edit ${n}'], button[title='Edit ${n}'])`);
    await sleep(250);
    await clickText(bob, "Delete");
    await sleep(250);
  }
}
await menu(bob, "Appearance");
await until(bob, s => s.includes("Spacious"));
await clickText(bob, "Spacious");
await clickText(bob, "Done");

// Already on the list
await toList(bob, home);
await sleep(200);
const put = async (p: Page, s: string) => {
  await type(p, "input[aria-label='Add an item']", s);
  await p.keyboard.press("Enter");
  await sleep(250);
};
await put(ann, "Couscous");
await until(bob, s => s.includes("Couscous"));
await put(bob, "couscous");
check(
  "a name that is on the list already is said, not added twice",
  /Couscous is already on the list, added by Ann just now/.test(await text(bob)) &&
    !/Couscous\s*×/.test(await text(bob)),
  (await text(bob)).slice(0, 400),
);
await bob.screenshot({ path: SHOTS + "23-already.png" });
await clickText(bob, "Add one more");
check(
  "…with one more a tap away, on both phones",
  (await until(ann, s => /Couscous\s*×2/.test(s))) && /It is now ×2, and was ×1/.test(await text(bob)),
);
await clickText(bob, "Undo");
check("…which can be put back", (await until(ann, s => !/Couscous\s*×2/.test(s))) && !(await bob.$(".already")));
await put(bob, "3 couscous");
check(
  "an amount is added, and the total said",
  /It is now ×4, and was ×1/.test(await text(bob)) && (await until(ann, s => /Couscous\s*×4/.test(s))),
);
await bob.type("input[aria-label='Add an item']", "x");
await sleep(100);
check("the note goes when the next item is typed", !(await bob.$(".already")));
await type(bob, "input[aria-label='Add an item']", "");
await bob.keyboard.press("Backspace");
await bob.evaluate(() =>
  (
    document.querySelector(':is(button[aria-label="Edit Couscous"], button[title="Edit Couscous"])') as HTMLElement
  ).click(),
);
await until(bob, s => s.includes("Added by "));
await clickText(bob, "Delete item");
await sleep(300);

// History
await toList(bob, home);
await sleep(200);
for (const n of ["Quinoa", "Raisins"]) {
  await type(bob, "input[aria-label='Add an item']", n);
  await bob.keyboard.press("Enter");
}
await until(bob, s => s.includes("Raisins"));
const drop = (n: string) =>
  bob.evaluate(n => {
    (document.querySelector(`:is(button[aria-label="Edit ${n}"], button[title="Edit ${n}"])`) as HTMLElement).click();
  }, n);
await drop("Quinoa");
await until(bob, s => s.includes("Added by "));
await clickText(bob, "Delete item");
await sleep(300);
await goTab(bob, "Shop");
await bob.waitForSelector(".tripbar");
await tapRow(bob, "Raisins");
await until(bob, s => s.includes("In the cart (1)"), 6000);
await endTrip(bob);
await clickText(bob, "History");
const pastNames = () => bob.$$eval(".past-name b", els => els.map(e => e.textContent ?? ""));
check(
  "History has what was entered and is off the list, bought or not",
  (await pastNames()).includes("Quinoa") && (await pastNames()).includes("Raisins"),
  (await pastNames()).join(),
);
const openNow = (await openNames(bob)).map(n => n.replace(/\s*×.*$/, "").trim());
check("…and nothing that is on it", !(await pastNames()).some(n => openNow.includes(n)), openNow.join());
const pastRows = () =>
  bob.$$eval(".past-name", els =>
    els.map(
      e =>
        `${e.closest("section")?.querySelector("h3")?.textContent ?? "-"} | ${e.querySelector("b")!.textContent} | ${e.querySelector(".muted")?.textContent ?? ""}`,
    ),
  );
check(
  "…under its day, with when it was last added and last bought",
  (await pastRows()).some(r => /^Today \| Raisins \| Added today · Bought today/.test(r)) &&
    (await pastRows()).some(r => /^Today \| Quinoa \| Added today · Not bought yet/.test(r)),
  (await pastRows()).join("\n"),
);
await clickText(bob, "A to Z");
await sleep(150);
check(
  "…and by name there are no days above them",
  (await pastRows()).every(r => r.startsWith("- |")) && (await pastRows()).some(r => /Raisins \| Added today/.test(r)),
  (await pastRows()).join("\n"),
);
await clickText(bob, "Recent");
await sleep(150);
const boxAt = () => bob.$eval("input[aria-label='Search history']", e => Math.round(e.getBoundingClientRect().top));
const boxWas = await boxAt();
await bob.type("input[aria-label='Search history']", "quin");
await sleep(200);
check(
  "the search box stays where it is, in the top half, as results narrow",
  (await boxAt()) === boxWas && boxWas < 390,
  `${boxWas} ${await boxAt()}`,
);
check("search narrows it", (await pastNames()).join() === "Quinoa", (await pastNames()).join());
await bob.screenshot({ path: SHOTS + "21-past.png" });
await bob.evaluate(() => (document.querySelector(".past button[aria-label^='Add Quinoa']") as HTMLElement).click());
check(
  "Add puts it back on the list, on the other phone too",
  (await until(ann, s => s.includes("Quinoa"))) && !(await pastNames()).includes("Quinoa"),
);
await type(bob, "input[aria-label='Search history']", "rais");
await sleep(200);
await bob.click(".past-name");
await until(bob, s => s.includes("Purchases"));
check(
  "an item in History opens as one on the list does: name, section, stores",
  await until(
    bob,
    s => s.includes("Section") && s.includes("Buy at") && s.includes("Added today") && s.includes("Purchases"),
  ),
);
await bob.evaluate(() => {
  const all = [...document.querySelectorAll<HTMLElement>(".sheet .chip.outline")];
  all.find(b => b.getAttribute("aria-label") === "Show Aldi")!.click();
});
await sleep(300);
await type(bob, "input[aria-label='Price at Aldi']", "2.75");
await bob.keyboard.press("Tab");
await sleep(300);
await bob.screenshot({ path: SHOTS + "22-history-item.png" });
await type(bob, ".sheet:last-of-type label input[maxlength='80']", "Golden raisins");
await sleep(100);
await bob.evaluate(() => {
  const all = [...document.querySelectorAll<HTMLElement>("[role=dialog][aria-label=Item] h2 button")];
  all[all.length - 1].click();
});
await sleep(400);
await type(bob, "input[aria-label='Search history']", "raisins");
await sleep(300);
check("a new name keeps, back in History", (await pastNames()).join() === "Golden raisins", (await pastNames()).join());
await bob.evaluate(() =>
  (document.querySelector(".past button[aria-label^='Add Golden raisins']") as HTMLElement).click(),
);
check(
  "…and its price comes along when it is added",
  await until(ann, s => /Golden raisins[\s\S]{0,40}\$2\.75/.test(s)),
  (await text(ann)).slice(0, 500),
);
await clickText(bob, "Done");
await sleep(200);
await drop("Golden raisins");
await until(bob, s => s.includes("Added by "));
await clickText(bob, "Delete item");
await sleep(300);
await clickText(bob, "History");
await sleep(200);
await bob.type("input[aria-label='Search history']", "rais");
await sleep(200);
await bob.click(".past-name");
await until(bob, s => s.includes("Purchases"));
await clickText(bob, "Forget this item");
await sleep(300);
check("Forget takes a name out", (await pastNames()).length === 0, (await pastNames()).join());
await clickText(bob, "Done");

// Meals starts today and goes seven days on, then the screen, feedback
await tabTo(bob, "Meals");
await until(bob, s => s.includes("This week"));
{
  const heads = () => bob.$$eval(".days h3", e => e.map(x => (x.textContent ?? "").replace(/\s+/g, " ").trim())),
    dated = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    };
  const now = await heads();
  check(
    "Meals starts today and shows seven days",
    now.length === 7 && now[0] === `${dated(0)} Today` && now[6] === dated(6),
    now.join(),
  );
  check("…none of them past", !(await bob.$(".day.past")));
  // Over midnight the first day moves on, with the page left open
  await bob.evaluate(() => {
    const Real = Date,
      w = window as any;
    w.__Date = Real;
    w.Date = class extends Real {
      constructor(...a: any[]) {
        if (a.length) super(...(a as [any]));
        else super(Real.now() + 86_400_000);
      }
    };
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await sleep(300);
  const after = await heads();
  check("…and moves on after midnight", after[0] === `${dated(1)} Today` && after[6] === dated(7), after.join());
  await bob.evaluate(() => {
    const w = window as any;
    w.Date = w.__Date;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await sleep(300);
}
// A finger across Meals changes the days
{
  const over = async (dx: number, dy: number) => {
    const at = await bob.$eval(".days .day:nth-child(3)", e => {
      const r = e.getBoundingClientRect();
      return { x: innerWidth / 2, y: r.y + r.height / 2 };
    });
    await bob.touchscreen.touchStart(at.x, at.y);
    for (let i = 1; i <= 8; i++) {
      await bob.touchscreen.touchMove(at.x + (dx * i) / 8, at.y + (dy * i) / 8);
      await sleep(16);
    }
    const half = await bob.$eval(".week", e => (e as HTMLElement).style.transform);
    await bob.touchscreen.touchEnd();
    await sleep(350);
    return half;
  };
  const shown = () => bob.$eval(".week-nav b", e => e.textContent ?? ""),
    days = () => bob.$eval(".days h3 .muted", e => e.textContent ?? ""),
    now = await days();
  const half = await over(-120, 4),
    next = await days(),
    said = await shown();
  check(
    "a swipe left on Meals goes to the seven days after, and the days go along with the finger",
    next !== now && said !== "This week" && /translateX\(-/.test(half),
    `${now} ${next} ${said} ${half}`,
  );
  await over(120, 4);
  check("…a swipe right goes back", (await days()) === now && (await shown()) === "This week");
  await over(120, 4);
  const before = await days();
  check("…and on to the seven days before", before !== now && before !== next, before);
  await over(-120, 4);
  await over(-40, 2);
  check(
    "…a short one changes nothing, and the days go back to their place",
    (await days()) === now &&
      (await bob.$eval(
        ".week",
        e =>
          (e as HTMLElement).style.transform === "" &&
          Math.abs(e.getBoundingClientRect().left - e.parentElement!.getBoundingClientRect().left) < 40,
      )),
  );
  // A week may fit on the screen
  await bob.evaluate(() => (document.body.style.minHeight = "200vh"));
  const y0 = await bob.evaluate(() => scrollY);
  await over(-30, -160);
  await sleep(300);
  check(
    "…and up or down scrolls the page",
    (await days()) === now && (await bob.evaluate(() => scrollY)) > y0,
    `${y0} ${await bob.evaluate(() => scrollY)}`,
  );
  await bob.evaluate(() => scrollTo(0, 0));
  await bob.evaluate(() => (document.body.style.minHeight = ""));
  await bob.evaluate(() => (document.querySelector(".days .day-head button") as HTMLElement).click());
  await bob.waitForSelector("input[aria-label=Meal]");
  await bob.type("input[aria-label=Meal]", "Dumplings");
  await over(-120, 4);
  check(
    "…not while a meal is being typed",
    (await days()) === now &&
      (await bob.$eval("input[aria-label=Meal]", e => (e as HTMLInputElement).value === "Dumplings")),
  );
  await clickText(bob, "Cancel");
  await sleep(100);
}
// The dates open a month to pick a day from
{
  const title = () => bob.$eval(".sheet .week-nav b", e => e.textContent ?? ""),
    monthOf = (n: number) => {
      const d = new Date();
      return new Date(d.getFullYear(), d.getMonth() + n, 1).toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
      });
    };
  await bob.click(".go-to");
  await bob.waitForSelector(".month");
  const today = String(new Date().getDate()),
    now = new Date();
  const seen = await bob.evaluate(() => ({
    now: document.querySelector(".month-day.today")?.textContent,
    shown: document.querySelectorAll(".month-day.shown").length,
    days: document.querySelectorAll(".month-day").length,
    column: (() => {
      const box = document.querySelector(".month")!.getBoundingClientRect(),
        r = document.querySelector(".month-day")!.getBoundingClientRect();
      return Math.floor((r.x + r.width / 2 - box.x) / (box.width / 7));
    })(),
    first: document.querySelector(".month > span")!.textContent,
  }));
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  check(
    "the dates on Meals open this month, with today and the days on screen marked",
    (await title()) === monthOf(0) &&
      seen.now === today &&
      seen.shown === Math.min(7, last - now.getDate() + 1) &&
      seen.days === last,
    JSON.stringify(seen),
  );
  check(
    "…its first day under the right weekday, weeks starting as the region's do",
    seen.first === "Sun" && seen.column === new Date(now.getFullYear(), now.getMonth(), 1).getDay(),
    JSON.stringify(seen),
  );
  await bob.click("button[aria-label='Month before']");
  await sleep(250);
  const back = await title();
  const at = await bob.$eval(".month", e => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const across = async (dx: number) => {
    await bob.touchscreen.touchStart(at.x, at.y);
    for (let i = 1; i <= 8; i++) {
      await bob.touchscreen.touchMove(at.x + (dx * i) / 8, at.y);
      await sleep(16);
    }
    await bob.touchscreen.touchEnd();
    await sleep(350);
  };
  await across(120);
  const further = await title();
  await across(-120);
  check(
    "…the arrows and a swipe go through the months",
    back === monthOf(-1) && further === monthOf(-2) && (await title()) === monthOf(-1),
    `${back} ${further} ${await title()}`,
  );
  await bob.evaluate(() => ([...document.querySelectorAll(".month-day")][9] as HTMLElement).click());
  await sleep(350);
  const heads = await bob.$$eval(".days h3 .muted", e => e.map(x => x.textContent)),
    want = new Date(now.getFullYear(), now.getMonth() - 1, 10).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  check(
    "…and a tap on a day starts the plan there",
    !(await bob.$(".month")) && heads.length === 7 && heads[0] === want,
    heads.join(),
  );
  await clickText(bob, "Today");
  await sleep(250);
  check("…with Today to come back", (await bob.$eval(".week-nav b", e => e.textContent)) === "This week");
}
// As text: tsx wraps named functions in a helper the page does not have.
await bob.evaluate(
  `window.locks = 0; if (navigator.wakeLock) navigator.wakeLock.request = async () => { window.locks++; return { release: async () => { window.locks--; } }; };`,
);
const locks = () => bob.evaluate(() => (window as any).locks);
const none = await locks();
await tabTo(bob, "Recipes");
await until(bob, s => s.includes("New recipe"));
const stew = async () => {
  await bob.evaluate(() => (document.querySelector(".recipe-row") as HTMLElement).click());
  await sleep(300);
  const n = await locks();
  await clickText(bob, "All recipes");
  await sleep(200);
  return n;
};
for (const n of ["Zucchini bread", "🍓 Oat bars", "Apple pie"]) {
  await clickText(bob, "New recipe");
  await sleep(150);
  await type(bob, ".recipe-edit input", n);
  await type(bob, ".recipe-edit textarea", n === "Apple pie" ? "6 apples" : "2 cups flour\n1 egg\n1 cup milk");
  await clickText(bob, "Save recipe");
  await sleep(350);
  await clickText(bob, "All recipes");
  await sleep(200);
}
const reading = await stew(),
  done = await locks();
// Tabs and sheets move as they open, unless the device asks for less motion
{
  const moves = (l: string) =>
    bob.evaluate(async l => {
      ([...document.querySelectorAll(".bottombar button")].find(b => b.textContent === l) as HTMLElement).click();
      await new Promise(r => requestAnimationFrame(r));
      return document
        .getAnimations()
        .filter(a => Number(a.effect!.getComputedTiming().duration) > 1)
        .map(a => (a as any).animationName ?? "page");
    }, l); // with less motion, what is left lasts a hundredth of a millisecond
  await tabTo(bob, "Plan");
  await sleep(400);
  const tab = await moves("Meals");
  await sleep(400);
  const sheet = await moves("More");
  await clickText(bob, "Done");
  await sleep(300);
  check(
    "a tab's page slides in, and a sheet rises",
    tab.includes("page") && sheet.includes("rise") && sheet.includes("dim"),
    JSON.stringify([tab, sheet]),
  );
  await bob.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const still = await moves("Plan");
  await sleep(200);
  check(
    "…and not with less motion asked for",
    still.length === 0 && (await bob.evaluate(() => document.querySelector(".bottombar .on")?.textContent === "Plan")),
    JSON.stringify(still),
  );
  await bob.emulateMediaFeatures([]);
}
await menu(bob, "Settings");
await clickText(bob, "No");
await clickText(bob, "Done");
await sleep(300);
await tabTo(bob, "Recipes");
await sleep(200);
const off = await stew();
await menu(bob, "Settings");
await clickText(bob, "Yes");
await clickText(bob, "Done");
await sleep(300);
check(
  "the screen stays on while a recipe is read, and not when turned off",
  none === 0 && reading === 1 && done === 0 && off === 0,
  `${none} ${reading} ${done} ${off}`,
);
await tabTo(bob, "Recipes");
await sleep(200);
const order = () =>
  bob.$$eval(".recipe-row b", els =>
    els
      .map(e => e.textContent)
      .filter(t => /Zucchini|Oat|Apple/.test(t!))
      .join(),
  );
check(
  "recipes sort by their first letter, whatever stands before it",
  (await order()) === "Apple pie,🍓 Oat bars,Zucchini bread",
  await order(),
);
const sorted = async (by: string) => {
    await bob.select("select[aria-label='Sort recipes']", by);
    await sleep(150);
    return order();
  },
  AZ = "Apple pie,🍓 Oat bars,Zucchini bread",
  ZA = "Zucchini bread,🍓 Oat bars,Apple pie";
check("…and the other way", (await sorted("name down")) === ZA && (await sorted("name up")) === AZ);
const newest = await sorted("new down"),
  oldest = await sorted("new up"),
  few = await sorted("few up"),
  most = await sorted("few down");
check(
  "…by when they were added, or how many ingredients, either way",
  newest === AZ && oldest === ZA && few.startsWith("Apple pie") && most.endsWith("Apple pie"),
  `${newest} / ${oldest} / ${few} / ${most}`,
);
const chosen = () =>
  bob.$eval("select[aria-label='Sort recipes']", e => (e as HTMLSelectElement).selectedOptions[0]!.text);
check("…in one menu that says how", (await chosen()) === "Most ingredients");
await bob.reload();
await until(bob, s => s.includes("New recipe"));
check("…and the choice is kept", (await chosen()) === "Most ingredients");
await bob.evaluate(() => localStorage.setItem("list.recipeSort", "made"));
await bob.reload();
await until(bob, s => s.includes("New recipe"));
check("…one kept by an older version too", (await chosen()) === "Recently made");
await sorted("name up");
await tabTo(bob, "Plan");
await sleep(200);
// One tab for both
await menu(bob, "Settings");
check(
  "Settings has the lists, tabs, screen, currency and units, in that order",
  (await bob.evaluate(() =>
    /^Settings\s*Done\s*Lists[\s\S]*Combine Plan and Shop tabs\?[\s\S]*Keep the screen on[\s\S]*Currency[\s\S]*Units of measure[\s\S]*Takes effect for entire household\. Override store currencies in Store settings\./.test(
      (document.querySelector(".sheet") as HTMLElement).innerText,
    ),
  )) &&
    !/Find duplicates|Test features|First day of the week|Text size|button position|receipt language/.test(
      await text(bob),
    ),
  (await text(bob)).slice(0, 400),
);
await bob.screenshot({ path: SHOTS + "32-settings.png" });
await clickText(bob, "On");
await clickText(bob, "Done");
await sleep(300);
const barNames = () => bob.$$eval(".bottombar button", els => els.map(e => e.textContent).join());
check(
  "Settings can combine Plan and Shop in one tab",
  (await barNames()) === "Lists,Meals,Recipes,More",
  await barNames(),
);
await goTab(bob, "Lists");
await sleep(300);
for (const n of ["Rusks", "Dates"]) {
  await type(bob, "input[aria-label='Add an item']", n);
  await bob.keyboard.press("Enter");
}
await until(bob, s => s.includes("Dates"));
check(
  "…with the add box, boxes to check, and no trip until one is",
  !!(await bob.$("section.group .box")) && !(await text(bob)).includes("Done shopping"),
);
await bob.evaluate(() =>
  (
    [...document.querySelectorAll("section.group .check")].find(b => b.textContent?.startsWith("Rusks")) as HTMLElement
  ).click(),
);
check(
  "…the first one checked off shows the cart's total in one small line, with no Done shopping, and never $0 for a price nobody knows",
  (await until(bob, s => /1 in the cart/.test(s))) &&
    !(await bob.$eval(".tripbar", e => e.textContent!)).includes("$") &&
    !(await text(bob)).includes("Done shopping") &&
    (await bob.$eval(".tripbar", e => e.getBoundingClientRect().height)) < 34 &&
    !!(await bob.$("input[aria-label='Add an item']")),
  String(await bob.$eval(".tripbar", e => e.getBoundingClientRect().height)),
);
check("…and goes to the cart", await until(bob, s => s.includes("In the cart (1)"), 6000));
await bob.screenshot({ path: SHOTS + "15c-one-tab.png" });
check("…with Scan receipt still there", (await text(bob)).includes("Scan receipt"));
await bob.evaluate(() => {
  const t = JSON.parse(localStorage.getItem("list.trip")!);
  localStorage.setItem("list.trip", JSON.stringify({ ...t, last: Date.now() - 61 * 60_000 }));
});
await bob.reload();
check(
  "…until an hour after the last one, when it is Recently bought",
  await until(bob, s => /Recently bought[\s\S]*Rusks/.test(s) && !s.includes("In the cart") && !/in the cart/.test(s)),
);
await menu(bob, "Settings");
await clickText(bob, "Off");
await clickText(bob, "Done");
await sleep(300);
check("…and back to two", (await barNames()) === "Plan,Shop,Meals,Recipes,More", await barNames());
// Duplicates
await goTab(bob, "Plan");
await sleep(200);
for (const n of ["Brocoli", "Broccoli", "Rye loaf", "Seeded rye loaf"]) {
  await type(bob, "input[aria-label='Add an item']", n);
  await bob.keyboard.press("Enter");
  await sleep(150);
}
await until(bob, s => s.includes("Seeded rye loaf"));
await goTab(bob, "Recipes");
await until(bob, s => s.includes("New recipe"));
for (const [n, i] of [
  ["Plum Cake", "2 cups flour\n6 plums\n1 cup sugar\n2 eggs"],
  ["Easy Plum Cake", "2 cups flour\n8 plums\n1 cup sugar\n2 eggs"],
]) {
  await clickText(bob, "New recipe");
  await sleep(150);
  await type(bob, ".recipe-edit input", n!);
  await type(bob, ".recipe-edit textarea", i!);
  await clickText(bob, "Save recipe");
  await sleep(350);
  await clickText(bob, "All recipes");
  await sleep(200);
}
await menu(bob, "Import and Sort");
await sleep(200);
await into(bob, "Find duplicates");
// Which of the two comes first is not promised: a pair is called by its names in their order.
const pairs = () =>
  bob.$$eval(".sheet .dupe", els => els.map(e => e.getAttribute("aria-label")!.split(" and ").sort().join(" and ")));
const inPair = (pair: string, b: string) =>
  bob.evaluate(
    (p, b) =>
      (
        [
          ...([...document.querySelectorAll(".sheet .dupe")]
            .find(
              e =>
                e.getAttribute("aria-label")!.split(" and ").sort().join(" and ") ===
                p.split(" and ").sort().join(" and "),
            )
            ?.querySelectorAll("button") ?? []),
        ].findLast(e => e.textContent === b) as HTMLElement
      ).click(),
    pair,
    b,
  );
check(
  "Duplicates finds items entered under two names",
  (await until(bob, s => s.includes("Items ("))) &&
    (await pairs()).includes("Broccoli and Brocoli") &&
    (await pairs()).includes("Rye loaf and Seeded rye loaf"),
  (await pairs()).join(" | "),
);
await inPair("Rye loaf and Seeded rye loaf", "Keep both");
await sleep(200);
check(
  "…a pair kept is not shown again",
  !(await pairs()).includes("Rye loaf and Seeded rye loaf") && (await text(bob)).includes("Show 1 kept"),
);
await inPair("Brocoli and Broccoli", "Merge");
await sleep(200);
await bob.evaluate(() =>
  (
    [...document.querySelectorAll("[aria-label='Name to keep'] button")].find(
      b => b.textContent === "Broccoli",
    ) as HTMLElement
  ).click(),
);
await sleep(100);
await bob.screenshot({ path: SHOTS + "33-duplicates.png" });
await inPair("Brocoli and Broccoli", "Merge");
check(
  "…and Merge makes two one, for everyone",
  (await until(bob, s => s.includes("Merged Brocoli into Broccoli."))) &&
    !(await pairs()).includes("Broccoli and Brocoli"),
);
check(
  "…its row gone from the list on the other phone",
  await (async () => {
    for (let i = 0; i < 40; i++) {
      const n = (await rowNames(ann)).map(x => x ?? "");
      if (!n.some(x => /^Brocoli/.test(x)) && n.some(x => /^Broccoli/.test(x))) return true;
      await sleep(100);
    }
    return false;
  })(),
  (await rowNames(ann)).join(" | "),
);
await bob.evaluate(() => ([...document.querySelectorAll("[aria-label='Look for'] button")][1] as HTMLElement).click());
check(
  "…and recipes saved twice",
  await (async () => {
    for (let i = 0; i < 40; i++) {
      if ((await pairs()).includes("Easy Plum Cake and Plum Cake")) return true;
      await sleep(100);
    }
    return false;
  })(),
  (await pairs()).join(" | "),
);
await inPair("Plum Cake and Easy Plum Cake", "Merge");
await sleep(200);
await bob.screenshot({ path: SHOTS + "34-duplicate-recipes.png" });
await inPair("Plum Cake and Easy Plum Cake", "Merge");
check(
  "…merged into one",
  (await until(bob, s => s.includes("Merged into Plum Cake."))) &&
    !(await pairs()).some(p => p!.includes("Easy Plum Cake")),
  (await pairs()).join(" | "),
);
await clickText(bob, "Undo");
await sleep(300);
check(
  "…and Undo brings both back",
  await (async () => {
    for (let i = 0; i < 40; i++) {
      if ((await pairs()).some(p => /Plum Cake/.test(p!) && /Easy Plum Cake/.test(p!))) return true;
      await sleep(100);
    }
    return false;
  })(),
  (await pairs()).join(" | "),
);
await bob.keyboard.press("Escape");
await sleep(300);
await bob.keyboard.press("Escape");
await sleep(300);
await goTab(bob, "Plan");
await menu(bob, "Send feedback");
await until(bob, s => s.includes("Report a problem"));
await bob.type(".sheet textarea", "The list is great");
await bob.type(".sheet input[type=email]", "bob@");
await sleep(100);
await clickText(bob, "Send");
check(
  "an email address that can't be one is pointed out, and nothing is sent",
  await until(bob, s => s.includes("Enter a valid email address.")),
);
await bob.type(".sheet input[type=email]", "example.com");
await clickText(bob, "Send");
check("feedback is sent", await until(bob, s => s.includes("Feedback sent. Thank you.")));
await clickText(bob, "Done");
await tabTo(bob, "Plan");

// People, owners, recovery (release roadmap 5)
const inSheet = (p: Page) => p.$eval(".sheet", e => (e as HTMLElement).innerText).catch(() => "");
const untilSheet = async (p: Page, f: (s: string) => boolean) => {
  for (let i = 0; i < 60; i++) {
    if (f(await inSheet(p))) return true;
    await sleep(100);
  }
  return false;
};
await tabTo(ann, "Plan");
await tabTo(bob, "Plan");
await sleep(300);
await menu(bob, "Household");
const greyed = (p: Page, l: string) =>
  p.evaluate(
    l =>
      ([...document.querySelectorAll(".sheet button")].find(b => b.textContent === l) as HTMLButtonElement | undefined)
        ?.disabled,
    l,
  );
check(
  "a member sees who the admin is, and no admin's controls",
  (await untilSheet(bob, s => /Ann\s*Admin/.test(s))) &&
    !/Manage|Replace code|invite code\n|Turn off/.test(await inSheet(bob)),
  await inSheet(bob),
);
check(
  "a member can leave, and sees that only an admin can delete",
  (await greyed(bob, "Leave household")) === false &&
    (await greyed(bob, "Delete household")) === true &&
    (await inSheet(bob)).includes("Only an admin can delete the household."),
);
await clickText(bob, "Done");
await menu(ann, "Household");
await untilSheet(ann, s => s.includes("Recovery code"));
check(
  "the only admin can't leave, and it says why",
  (await greyed(ann, "Leave household")) === true &&
    (await greyed(ann, "Delete household")) === false &&
    (await inSheet(ann)).includes(
      "You are the only household admin. Either promote another member to admin to leave, or delete the household for all members.",
    ),
  (await inSheet(ann)).slice(-300),
);
await clickText(ann, "Create recovery code");
await untilSheet(ann, s => /[A-Z2-9]{4}(-[A-Z2-9]{4}){5}/.test(s));
const rescue = (await inSheet(ann)).match(/[A-Z2-9]{4}(?:-[A-Z2-9]{4}){5}/)?.[0] ?? "";
check("an admin makes a recovery code, shown once", !!rescue);
await ann.evaluate(() => document.querySelector(".recovery")?.scrollIntoView({ block: "center" }));
await ann.screenshot({ path: SHOTS + "17-recovery.png" });
await ann.type(".sheet .recovery input", rescue.slice(-4));
await sleep(100);
await ann.evaluate(() =>
  ([...document.querySelectorAll(".recovery button")].find(b => b.textContent === "Done") as HTMLElement).click(),
);
await untilSheet(ann, s => /Created/.test(s));
check("the invite code says how long it works", /Expires \w+ at \d/.test(await inSheet(ann)));
await clickText(ann, "Turn off this code");
check(
  "turned off, there is no code to show",
  (await untilSheet(ann, s => s.includes("Create invite code"))) &&
    !/Code [A-Z2-9]{4}-/.test(await inSheet(ann)) &&
    !(await ann.$("img.qr")),
);
await clickText(ann, "Create invite code");
check("…until an admin makes one", (await untilSheet(ann, s => /Expires/.test(s))) && !!(await ann.$("img.qr")));
const row = () => ann.$eval(".recovery-row", e => (e as HTMLElement).innerText.replace(/\s+/g, " ")).catch(() => "");
check(
  "…then only that there is one: whose, hidden, and since when",
  /^Ann ••••-••••-••••-••••-••••-•••• Created \w+, \w+ \d+ Delete$/.test(await row()) &&
    !(await inSheet(ann)).includes(rescue),
  await row(),
);
await ann.evaluate(() => document.querySelector(".sheet")!.scrollTo(0, 0));
await ann.screenshot({ path: SHOTS + "18-household.png" });
await clickText(ann, "Done");
const spare = await phone();
(spare as any).who = "Spare";
await spare.goto(APP);
await until(spare, s => s.includes("Recovery code"));
await clickText(spare, "Have a code?");
await clickText(spare, "I have a recovery code");
await spare.type("input[autocomplete=off]", rescue.toLowerCase());
await sleep(200);
await clickText(spare, "Sign in");
await later(spare);
check(
  "a new phone signs in with it, lists and all",
  !!(await spare.waitForSelector("[aria-label='All stores']", { timeout: 10_000 }).catch(() => null)),
);
check(
  "…and the old phone hears of it",
  await until(ann, s => s.includes("New sign-in to your account"), 8000),
  (await text(ann)).slice(0, 300),
);
await clickText(ann, "OK");
check("…until OK", await until(ann, s => !s.includes("New sign-in to your account")));
await menu(spare, "Household");
check(
  "the new phone is the admin, and lists the old one",
  await untilSheet(spare, s => s.includes("Other devices") && s.includes("Delete household")),
);
await clickText(spare, "Delete household");
await sleep(200);
await clickText(spare, "Delete in 7 days");
check(
  "deleting shows on every phone, with the day",
  await until(bob, s => /This household will be deleted on \w+, \w+ \d+\. Ann asked for it/.test(s), 8000),
  (await text(bob)).slice(0, 300),
);
await clickText(spare, "Done");
await clickText(spare, "Keep it");
check("…and an admin can keep it", await until(bob, s => !s.includes("will be deleted on"), 8000));
await menu(spare, "Household");
await untilSheet(spare, s => s.includes("Manage"));
await spare.evaluate(() => (document.querySelector("button[aria-label='Manage Bob']") as HTMLElement).click());
await sleep(200);
await spare.evaluate(() =>
  ([...document.querySelectorAll(".people button")].find(b => b.textContent === "Remove") as HTMLElement).click(),
);
await sleep(200);
await spare.evaluate(() => (document.querySelector(".confirm .danger-fill") as HTMLElement).click());
check(
  "a removed person's phone says so, the lists gone",
  (await until(bob, s => s.includes("You were removed from the household."), 8000)) &&
    !(await bob.$("[aria-label='All stores']")),
);
await clickText(bob, "Continue");
check("…and goes back to the start", await until(bob, s => s.includes("Your first name"), 8000));
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
