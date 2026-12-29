// The app in its other languages: every screen of the demo is opened in each, and nothing on it is still English that
// has a translation, nor wider than the screen. Then a household started on a device set to German.
//   npm run test:languages      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";
import { languageFile } from "../scripts/words.ts";
import type { Words } from "../web/src/words.ts";

const APP = "http://127.0.0.1:4280",
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
mkdirSync(SHOTS, { recursive: true });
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
async function device(lang: string, zone: string) {
  const p = await (await browser.createBrowserContext()).newPage();
  p.on("pageerror", e => check(`${lang}: no error on the page`, false, e instanceof Error ? e.message : String(e)));
  await p.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
  await p.emulateTimezone(zone);
  await p.evaluateOnNewDocument(
    `Object.defineProperty(navigator, "language", { get: () => "${lang}" }); Object.defineProperty(navigator, "languages", { get: () => ["${lang}"] });`,
  );
  await (await p.createCDPSession()).send("Emulation.setLocaleOverride", { locale: lang });
  return p;
}
const run = (p: Page, expression: string) => p.evaluate(expression) as Promise<any>;
const text = (p: Page) => run(p, "document.body.innerText") as Promise<string>;
const until = async (p: Page, expression: string, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60))
    if (await run(p, expression).catch(() => false)) return true;
  return false;
};
/** Everything said on the screen: its texts, and the labels a screen reader says. Not what people typed (bdi). */
const SAID = `(() => {
  const said = new Set(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (e.closest("[translate=no], [lang=en], script, style, option")) continue;
    if (n.data.trim()) said.add(n.data.trim());
  }
  for (const e of document.querySelectorAll("[aria-label], [placeholder], [title]"))
    for (const a of ["aria-label", "placeholder", "title"]) if (e.getAttribute(a)) said.add(e.getAttribute(a).trim());
  return [...said];
})()`;
/** What sticks out of the screen, or is cut off in a button or a tab. */
const CUT = `(() => {
  const wide = document.documentElement.clientWidth, out = [];
  if (document.documentElement.scrollWidth > wide + 1) out.push("the page is " + document.documentElement.scrollWidth + " wide");
  for (const e of document.querySelectorAll("button, h1, h2, h3, label, .menu-item b")) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || e.closest(".visually-hidden, .tabs, .strip, [class*=scroll]")) continue;
    if (r.right > wide + 1 || r.left < -1) out.push("out: " + e.innerText.slice(0, 50));
    else if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth && getComputedStyle(e).overflow !== "visible") out.push("cut: " + e.innerText.slice(0, 50));
  }
  // a hint in a field, and the choice a list shows (clientWidth of a field is without its padding already in Chromium)
  const pen = document.createElement("canvas").getContext("2d");
  for (const e of document.querySelectorAll("input[placeholder], select")) {
    const says = e.placeholder ?? e.selectedOptions[0]?.text ?? "", s = getComputedStyle(e);
    if (!says || !e.getClientRects().length || (e.placeholder && e.value)) continue;
    pen.font = s.fontWeight + " " + s.fontSize + " " + s.fontFamily;
    const room = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((n, k) => n - parseFloat(s[k]), e.getBoundingClientRect().width), needs = pen.measureText(says).width;
    if (needs > room + 1) out.push("cut: " + says.slice(0, 60) + ", " + Math.round(needs - room) + " px short");
  }
  return [...new Set(out)];
})()`;

/** Is Done pushed off by a page's heading, on a narrow screen with a font half as wide again? Devices have their own. */
const PUSHED = `(() => {
  const h = document.querySelector(".sheet h2"), title = h?.querySelector("span"), page = h?.parentElement;
  if (!h || !page) return false;
  const size = parseFloat(getComputedStyle(title).fontSize);
  page.style.width = "300px";
  title.style.fontSize = size * 1.5 + "px";
  const off = h.querySelector("button").getBoundingClientRect().right > page.getBoundingClientRect().right;
  page.style.width = title.style.fontSize = "";
  return off;
})()`;

const LANGUAGES = [
  ["es", "es-MX", "America/Mexico_City", "miércoles", "2 kg de papas", "Frutas y verduras", "Papas"],
  ["fr", "fr-FR", "Europe/Paris", "mercredi", "2 kg de pommes de terre", "Fruits et légumes", "Pommes de terre"],
  ["de", "de-DE", "Europe/Berlin", "Mittwoch", "2 kg Kartoffeln", "Obst und Gemüse", "Kartoffeln"],
  ["it", "it-IT", "Europe/Rome", "mercoledì", "2 kg di patate", "Frutta e verdura", "Patate"],
  ["pt-BR", "pt-BR", "America/Sao_Paulo", "quarta-feira", "2 kg de batatas", "Hortifrúti", "Batatas"],
  ["nl", "nl-NL", "Europe/Amsterdam", "woensdag", "2 kg aardappelen", "Groente & fruit", "Aardappelen"],
  ["pl", "pl-PL", "Europe/Warsaw", "środa", "2 kg ziemniaków", "Warzywa i owoce", "Ziemniaki"],
  ["tr", "tr-TR", "Europe/Istanbul", "çarşamba", "yarım kilo domates", "Meyve ve Sebze", "Domates"],
  ["id", "id-ID", "Asia/Jakarta", "rabu", "3 ons tomat", "Buah & Sayur", "Tomat"],
  ["vi", "vi-VN", "Asia/Ho_Chi_Minh", "thứ tư", "3 lạng thịt bò", "Thịt & hải sản", "Thịt bò"],
  ["ja", "ja-JP", "Asia/Tokyo", "水曜日", "豚肉300g", "肉・魚", "豚肉"],
  ["ko", "ko-KR", "Asia/Seoul", "수요일", "삼겹살 한 근", "정육·수산", "삼겹살"],
  ["ar", "ar-EG", "Africa/Cairo", "الأربعاء", "نصف كيلو طماطم", "خضار وفواكه", "طماطم"],
  ["hi", "hi-IN", "Asia/Kolkata", "बुधवार", "आधा किलो टमाटर", "फल और सब्ज़ियाँ", "टमाटर"],
  ["ml", "ml-IN", "Asia/Kolkata", "ബുധൻ", "അര കിലോ തക്കാളി", "പഴം, പച്ചക്കറി", "തക്കാളി"],
] as const;
await Promise.all(
  LANGUAGES.map(async ([l, lang, zone, wednesday, typed, section, name]) => {
    const has: Words = languageFile(l).words,
      english = new Set(
        Object.keys(has).filter(k => typeof has[k] === "string" && has[k] !== k && !has[k + ""]!.includes("{")),
      ),
      /** A text that is the English of one text and the translation of another is no sign: "Menu". */ own = new Set(
        Object.values(has).flat(),
      ),
      p = await device(lang, zone),
      left = new Map<string, string>(),
      cut = new Map<string, string>(),
      pushed: string[] = [];
    let screens = 0;
    const look = async (where: string) => {
      screens++;
      for (const s of (await run(p, SAID)) as string[])
        if (english.has(s) && !own.has(s) && !left.has(s)) left.set(s, where);
      for (const s of (await run(p, CUT)) as string[]) if (!cut.has(s)) cut.set(s, where);
    };
    await p.goto(`${APP}/demo`);
    await p.waitForSelector(".row .price");
    check(`${l}: the page says its language`, (await run(p, "document.documentElement.lang")) === l);
    await look("the first screen");
    // each tab, and what its buttons open
    const tabs = (await run(p, `document.querySelectorAll(".bottombar button").length`)) as number;
    for (let i = 0; i < tabs; i++) {
      await run(p, `document.querySelectorAll(".bottombar button")[${i}].click()`);
      await sleep(350);
      await look(`tab ${i + 1}`);
      if (i === 3 || (await text(p)).toLowerCase().includes(wednesday.toLowerCase()))
        if (!left.has("days")) left.set("days", "seen");
      if (i === 3) {
        const lines = (await run(
          p,
          `[".page-top > *", ".page > .inline > button"].map(s => [...document.querySelectorAll(s)].map(e => e.getBoundingClientRect()).every((r, i, all) => r.top < all[0].bottom && all[0].top < r.bottom && r.right <= innerWidth) && document.querySelectorAll(s).length)`,
        )) as (number | false)[];
        check(`${l}: the recipes' buttons take two lines on a narrow screen`, lines.join() === "2,2", lines.join());
      }
    }
    check(`${l}: the days are in the language too`, left.delete("days"));
    // every entry of More, which is the last tab
    const more = `document.querySelectorAll(".bottombar button")[${tabs - 1}].click()`;
    if (!(await until(p, `document.querySelectorAll(".menu-item").length > 3`, 1500))) await run(p, more);
    await until(p, `document.querySelectorAll(".menu-item").length > 3`);
    const items = (await run(p, `document.querySelectorAll(".menu-item").length`)) as number;
    for (let i = 0; i < items; i++) {
      if (!(await run(p, `document.querySelectorAll(".menu-item").length > ${i}`))) {
        await p.goto(`${APP}/demo`);
        await p.waitForSelector(".row .price");
        await run(p, more);
        await until(p, `document.querySelectorAll(".menu-item").length > ${i}`);
      }
      const label = (await run(p, `document.querySelectorAll(".menu-item")[${i}].innerText`)) as string;
      await run(p, `document.querySelectorAll(".menu-item")[${i}].click()`);
      await sleep(350);
      await look(`More, ${label.split("\n")[0]}`);
      if (await run(p, PUSHED)) pushed.push(label.split("\n")[0]!);
      await p.keyboard.press("Escape");
      await sleep(250);
    }
    check(`${l}: a page's heading leaves room for Done in a wide font`, !pushed.length, pushed.join(", "));
    // an item's page and a recipe
    await p.goto(`${APP}/demo`);
    await p.waitForSelector(".row .price");
    await p.type(".addbox input, input[enterkeyhint]", typed);
    await p.keyboard.press("Enter");
    await until(p, `[...document.querySelectorAll(".row bdi")].some(e => e.textContent === ${JSON.stringify(name)})`);
    const under = (await run(
      p,
      `(() => {
        const row = [...document.querySelectorAll(".row")].find(r => r.innerText.includes(${JSON.stringify(name)}));
        let e = row; while (e && !(e.previousElementSibling && /^H[23]$/.test(e.previousElementSibling.tagName))) e = e.previousElementSibling ?? e.parentElement;
        return e ? e.previousElementSibling.innerText : "";
      })()`,
    )) as string;
    check(`${l}: "${typed}" is ${name}, in ${section}`, under.toLowerCase().includes(section.toLowerCase()), under);
    await run(p, `document.querySelector(".row .what").click()`);
    await sleep(400);
    await look("an item");
    await p.screenshot({ path: `${SHOTS}language-${l}.png` as `${string}.png` });
    check(
      `${l}: nothing is left in English on ${screens} screens`,
      !left.size,
      [...left]
        .map(([s, at]) => `"${s}" at ${at}`)
        .join("; ")
        .slice(0, 1500),
    );
    check(
      `${l}: every text has room`,
      !cut.size,
      [...cut]
        .map(([s, at]) => `${s} at ${at}`)
        .join("; ")
        .slice(0, 1500),
    );
    await p.browserContext().close();
  }),
);
// Icons beside the sections, and the flags: the same in every language, so once
{
  const p = await device("en-US", "America/New_York");
  await p.goto(`${APP}/demo`);
  await p.waitForSelector(".row .price");
  const icons = (await run(
    p,
    `[...document.querySelectorAll("section.group h3")].map(h => h.querySelector(".sec-icon svg[aria-hidden]")?.innerHTML)`,
  )) as string[];
  check(
    "each section has an icon of its own",
    icons.length > 4 && icons.every(Boolean) && new Set(icons).size === icons.length,
    String(icons.length),
  );
  await run(p, `[...document.querySelectorAll(".bottombar button")].at(-1).click()`);
  await until(p, `document.querySelectorAll(".menu-item").length > 3`);
  await run(
    p,
    `[...document.querySelectorAll(".menu-item")].find(b => b.innerText.startsWith("Language and Accessibility")).click()`,
  );
  await until(p, `!!document.querySelector("select[aria-label=Language]")`);
  const offered = (await run(
    p,
    `[...document.querySelector("select[aria-label=Language]").options].map(o => [o.textContent.trim(), o.getAttribute("aria-label")])`,
  )) as [string, string | null][];
  check(
    "each language has the flags of its countries, which its name for a screen reader leaves out",
    offered.length === LANGUAGES.length + 2 &&
      offered[0]!.join() === "System," &&
      offered
        .slice(1)
        .every(
          ([shown, said]) =>
            !!said && / (?:[\u{1F1E6}-\u{1F1FF}]{2}){1,3}$/u.test(shown) && shown.startsWith(`${said} `),
        ),
    JSON.stringify(offered),
  );
  await p.browserContext().close();
}
// A better wording: found by what the screen says, seen at once, sent without a sign-in, and there after a start
{
  const p = await device("es-MX", "America/Mexico_City"),
    sent: string[] = [];
  p.on("request", r => {
    if (r.url().endsWith("/api/wording") && r.method() === "POST")
      sent.push(`${r.headers()["authorization"] ?? "no sign-in"} ${r.postData()}`);
  });
  await p.goto(APP);
  await until(p, `!!document.querySelector("input[autocomplete=given-name]")`);
  await p.type("input[autocomplete=given-name]", "Ana");
  const press = (l: string) =>
      run(
        p,
        `[...document.querySelectorAll("button")].filter(b => (b.querySelector("b") ?? b).textContent.trim() === ${JSON.stringify(l)}).pop()?.click()`,
      ),
    has: Words = languageFile("es").words,
    says = (k: string) => has[k] as string,
    toLanguage = async () => {
      await run(p, `[...document.querySelectorAll(".bottombar button")].at(-1).click()`);
      await until(p, `document.querySelectorAll(".menu-item").length > 3`);
      await press(says("Language and Accessibility"));
      await until(p, `document.body.innerText.includes(${JSON.stringify(says("Improve a translation"))})`);
    };
  await until(p, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === ${JSON.stringify(says("New household"))} && !b.disabled)`); // prettier-ignore
  await press(says("New household"));
  await until(p, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === ${JSON.stringify(says("Later"))})`); // prettier-ignore
  await press(says("Later"));
  await until(p, `!!document.querySelector(".bottombar")`);
  await toLanguage();
  await press(says("Improve a translation"));
  await until(p, `!!document.querySelector(".sheet input")`);
  await p.type(".sheet input", says("Text size"));
  await run(p, `document.querySelector(".sheet .menu-item").click()`);
  await until(p, `!!document.querySelector(".sheet textarea")`);
  await p.type(".sheet textarea", "YA ");
  await press(says("Send"));
  await until(p, `document.body.innerText.includes(${JSON.stringify(says("This device shows your wording now. Everyone else gets it after a review."))})`); // prettier-ignore
  await sleep(300);
  await p.reload();
  await until(p, `!!document.querySelector(".bottombar")`);
  await toLanguage();
  check(
    "a better wording is on the device at once and after a start, and goes out without a sign-in",
    (await text(p)).includes("YA ") &&
      sent.length === 1 &&
      sent[0]!.startsWith('no sign-in {"wordings":[{"language":"es"'),
    sent.join(" | "),
  );
  await p.browserContext().close();
}
console.log(`\n${passed} passed, ${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
