// The Google Play images (docs/play): seven phone screenshots of the demo household, 1080 x 1920, and the feature
// graphic made with two of them. Five in the light look the app starts with, one in dark and compact, one of
// Appearance.
//   npm run play:shots      (needs npm run dev)
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const APP = "http://127.0.0.1:4280",
  OUT = fileURLToPath(new URL("../docs/play/", import.meta.url)),
  sleep = (n: number) => new Promise(r => setTimeout(r, n));
const b = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox", "--allow-file-access-from-files"],
});
try {
  const p = await b.newPage();
  await p.setViewport({ width: 405, height: 720, deviceScaleFactor: 1080 / 405, isMobile: true, hasTouch: true });
  const until = async (s: string) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await sleep(80))
      if ((await p.evaluate(() => document.body.innerText)).includes(s)) return;
    throw new Error(`"${s}" did not come`);
  };
  const tap = async (l: string) => {
    for (const end = Date.now() + 5000; Date.now() < end; await sleep(80))
      if (
        await p.evaluate(l => {
          const x = [...document.querySelectorAll("button")]
            .filter(x => !x.disabled && (x.getAttribute("aria-label") === l || x.textContent?.trim() === l))
            .at(-1);
          x?.click();
          return !!x;
        }, l)
      )
        return;
    throw new Error(`no button "${l}"`);
  };
  const start = (name: string) =>
    p.evaluate(n => {
      const x = [...document.querySelectorAll("button")].find(
        b => (b.textContent ?? "").trim().startsWith(n) && !(b.getAttribute("aria-label") ?? "").startsWith("Edit"),
      );
      x?.click();
    }, name);
  const shot = async (name: string) => {
    await p.evaluate(() => scrollTo(0, 0));
    await sleep(700);
    await p.screenshot({ path: `${OUT}${name}.png` });
    console.log(name);
  };
  await p.goto(`${APP}/demo`);
  await until("Coffee beans");
  await p.addStyleTag({ content: ".demo-bar { display: none !important; }" });
  await tap("Got it");
  await tap("Green Market");
  await shot("screen-2-plan");
  await tap("Shop");
  await until("items at Green Market");
  for (const n of ["Bananas", "Avocados", "Baby spinach"]) {
    await start(n);
    await sleep(120);
  }
  await until("Done shopping"); // the first one checked off starts the trip
  await shot("screen-1-shop"); // before the ones in the cart move down
  await tap("Meals");
  await until("Pizza night");
  await shot("screen-3-meals");
  await tap("Recipes");
  await until("Overnight Oats");
  await shot("screen-5-recipes");
  await start("Lemon Chicken");
  await until("Heat the oven");
  await shot("screen-4-recipe");
  // Dark and compact, with the recipe's ingredients on the list
  await tap("Add to list");
  const add = await p.waitForSelector(".add-ingredients button.primary");
  await p.$$eval(".add-ingredients li input", all => {
    for (const e of all as HTMLInputElement[]) if (!/^salt/i.test(e.getAttribute("aria-label")!)) e.click();
  });
  await add!.evaluate(b => (b as HTMLElement).click());
  await sleep(500);
  const appearance = async () => {
    await tap("More");
    await start("Appearance");
    await until("Brightness");
  };
  await appearance();
  await shot("screen-7-appearance");
  await tap("Compact");
  await tap("Dark");
  await tap("Done");
  await tap("Shop");
  await tap("All stores");
  await until("Lemons");
  await shot("screen-6-dark");
  await p.setViewport({ width: 1024, height: 500 });
  await p.goto(`file://${OUT}feature.html`);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: `${OUT}feature-1024x500.png` });
  console.log("feature");
} finally {
  await b.close();
}
