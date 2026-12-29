// The tour of the tabs: when it comes, what it leaves as it was, and that it comes once.
// npm run dev must run.
import puppeteer, { type Page } from "puppeteer-core";
import { canStart, inviteOn } from "./phones.ts";

const APP = "http://127.0.0.1:4280";
let passed = 0,
  failed = 0;
const ok = (what: string, good: boolean, more: unknown = "") => {
  good ? passed++ : failed++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}${good ? "" : ` ${JSON.stringify(more)}`}`);
};
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function device(path = "/") {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
  p.on("pageerror", e => ok("no error on the page", false, String(e)));
  await p.goto(APP + path);
  return p;
}
const see = (p: Page, what: string) => p.waitForSelector(what, { timeout: 15_000 });
const title = (p: Page) => p.evaluate(() => document.querySelector(".sheet:has(.tour) h2 span")?.textContent ?? "");
const lit = (p: Page) => p.evaluate(() => document.querySelector(".bottombar .on")?.textContent ?? "");
async function tap(p: Page, label: string) {
  await p.waitForFunction(
    l => [...document.querySelectorAll("button")].some(b => (b.querySelector("b") ?? b).textContent!.trim() === l),
    { timeout: 8000 },
    label,
  );
  await p.evaluate(l => {
    [...document.querySelectorAll("button")]
      .filter(b => (b.querySelector("b") ?? b).textContent!.trim() === l)
      .at(-1)!
      .click();
  }, label);
  await wait(350);
}
/** Past the recovery code, and no further. */
const code = (p: Page) => tap(p, "Later");
async function start(p: Page, name: string) {
  await see(p, "input[autocomplete=given-name]");
  await p.type("input[autocomplete=given-name]", name);
  await canStart(p);
  await p.evaluate(() =>
    [...document.querySelectorAll("button")].find(b => b.ariaLabel === "Start a new household")!.click(),
  );
}

// ---- a new household
const ann = await device();
await start(ann, "Ann");
await see(ann, "button");
await code(ann);
await see(ann, ".tour");
ok("it comes after the recovery code", (await title(ann)) === "Welcome to 7day Pantry", await title(ann));
await wait(300);
ok(
  "each card has a Skip button that can be seen as one, and hit",
  await ann.evaluate(() => {
    const b = document.querySelector<HTMLElement>(".sheet h2 button")!,
      r = b.getBoundingClientRect();
    return b.textContent === "Skip" && getComputedStyle(b).borderTopWidth === "1px" && r.height >= 24;
  }),
);
await tap(ann, "Show me");
const seen: string[] = [];
for (let i = 0; i < 5; i++) {
  const [a, b] = [await title(ann), await lit(ann)];
  seen.push(a);
  ok(`${a}: its tab is lit`, a === b, b);
  ok(
    `${a}: nothing is cut off`,
    await ann.evaluate(() => {
      const s = document.querySelector(".sheet")!,
        bar = document.querySelector(".bottombar")!.getBoundingClientRect();
      return s.scrollHeight <= s.clientHeight + 1 && s.getBoundingClientRect().bottom <= bar.top + 1;
    }),
  );
  if (i === 1) {
    await tap(ann, "Back");
    ok("Back goes to the card before", (await title(ann)) === "Plan", await title(ann));
    await tap(ann, "Next");
  }
  if (i < 4) await tap(ann, "Next");
}
ok("all five tabs in their order", seen.join() === "Plan,Shop,Meals,Recipes,More", seen);
await tap(ann, "Done");
ok("Done closes it, on the tab it began on", !(await title(ann)) && (await lit(ann)) === "Plan", await lit(ann));
await ann.reload();
await see(ann, ".bottombar");
await wait(700);
ok("once: not at the next start", !(await title(ann)));

// ---- from Help, on another tab
await tap(ann, "Recipes");
const trail = await ann.evaluate(() => history.length);
await tap(ann, "More");
await tap(ann, "Help");
await tap(ann, "Take the tour");
ok("Help has it again", (await title(ann)) === "Welcome to 7day Pantry" && (await lit(ann)) === "Plan", await lit(ann));
await tap(ann, "Show me");
await tap(ann, "Next");
await tap(ann, "Skip");
ok("Skip leads back to the tab one was on", !(await title(ann)) && (await lit(ann)) === "Recipes", await lit(ann));
ok("the device's Back has no tabs of the tour to go through", (await ann.evaluate(() => history.length)) <= trail + 1, [
  trail,
  await ann.evaluate(() => history.length),
]);

// ---- someone who has had the app for long, and a trip
await ann.evaluate(() => {
  localStorage.removeItem("list.hint.tour");
  localStorage.setItem("list.trip", JSON.stringify({ since: Date.now() - 1000, last: Date.now() }));
});
await ann.reload();
await see(ann, ".bottombar");
await wait(700);
ok("not during a shopping trip", !(await title(ann)));
await ann.evaluate(() => localStorage.removeItem("list.trip"));
await ann.reload();
await see(ann, ".tour");
ok("a device that has had the app for long sees it too", true);
await ann.keyboard.press("Escape");
await wait(350);
ok("Escape is Skip", !(await title(ann)));

// ---- joining
await tap(ann, "More");
await tap(ann, "Household");
const invite = await inviteOn(ann),
  bob = await device(`/join#${invite}`);
await see(bob, "input[autocomplete=given-name]");
await bob.type("input[autocomplete=given-name]", "Bob");
await wait(1000);
await tap(bob, "Join");
await bob.waitForFunction(
  () =>
    document.querySelector(".tour") || [...document.querySelectorAll("button")].some(b => b.textContent === "Later"),
  { timeout: 15_000 },
);
if (!(await title(bob))) await code(bob);
await see(bob, ".tour");
ok("whoever joins sees it", (await title(bob)) === "Welcome to 7day Pantry");
await tap(bob, "Skip");

// ---- the demo
const demo = await device("/demo");
await see(demo, ".tour");
ok("the demo begins with it", (await title(demo)) === "Welcome to 7day Pantry");
await tap(demo, "Skip");
ok("…and goes on", (await lit(demo)) === "Plan" && !(await title(demo)));

await browser.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
