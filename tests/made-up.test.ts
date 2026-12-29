// The app in a language made up from its English (scripts/made-up.ts): every text in ⟦brackets⟧, with accents, 40 percent
// longer, in a page that runs from right to left. The demo is walked through: each button of each screen is pressed once.
// Letters outside of brackets were never given to a translator, or were put together from pieces of English. Numbers are in
// the digits of Arabic: 0 to 9 is what somebody typed, or was forgotten.
//   npm run test:made-up      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import type { Page } from "puppeteer-core";
import puppeteer from "./browser.ts";

const APP = "http://127.0.0.1:4280",
  MOST = 700,
  AT_ONCE = 9,
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url)),
  SHOW = process.argv.includes("--show");
mkdirSync(SHOTS, { recursive: true });
let passed = 0,
  failed = 0;
const check = (name: string, wrong: string[]) => {
  wrong.length ? failed++ : passed++;
  console.log(`${wrong.length ? "FAIL" : "PASS"}  ${name}`);
  for (const w of wrong.slice(0, 80)) console.log(`        ${w}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});

/** In the page: what it says outside of brackets, what has no room, and what can be pressed. */
const LOOK = `(() => {
  const APART = /[\\u2067\\u2068][^\\u2067-\\u2069]*\\u2069/g, OURS = /⟦[^⟦⟧]*⟧/g,
    bare = s => { for (let was = ""; was !== s; ) { was = s; s = s.replace(APART, " ").replace(OURS, " "); } return s; },
    // the name of the app, web addresses, a day or a currency as the browser says it in Arabic, a version
    known = s => s.replace(/7day Pantry|https?:\\S+|[\\w-]+\\.(?:com|me|org)\\b\\S*|\\b[A-Z]{3}\\b|\\bv?\\d[\\w.]*\\b/g, " ").replace(/\\p{Script=Arabic}/gu, " "),
    seen = e => e.checkVisibility?.({ visibilityProperty: true, opacityProperty: false }) ?? true,
    blocks = new Map(), out = { left: [], cut: [], digits: [], press: [], at: "" };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (!n.data.trim() || e.closest("[translate=no], .own, [lang]:not(html), script, style, textarea") !== null || !seen(e)) continue;
    let b = e;
    while (b.parentElement && getComputedStyle(b).display === "inline") b = b.parentElement;
    blocks.set(b, (blocks.get(b) ?? "") + n.data);
  }
  // a name typed with a number in it may stand in a text, and versions and web addresses have the digits they have
  const numbers = s => { const rest = s.replace(/https?:\\S+|\\bv?\\d+\\.\\d+\\.\\d+\\b|7d[aá][yý]/g, " ").replace(/[\\u2067\\u2068][^\\u2067-\\u2069]*[a-z]{4}[^\\u2067-\\u2069]*\\u2069/gi, " "); if (/[0-9]/.test(rest)) out.digits.push(rest.replace(/\\s+/g, " ").trim().slice(0, 90)); };
  const say = s => { numbers(s); const rest = known(bare(s)); if (/\\p{L}/u.test(rest)) out.left.push(rest.replace(/\\s+/g, " ").trim().slice(0, 90) + (rest.trim().length < 4 ? " in " + s.trim().slice(0, 80) : "")); };
  // a label may be what somebody typed, as it stands beside it
  const typed = new Set([...document.querySelectorAll("[translate=no], .own")].map(e => e.textContent.trim()));
  for (const s of blocks.values()) say(s);
  for (const e of document.querySelectorAll("[aria-label], [placeholder], [title], [aria-valuetext], img[alt]"))
    if (!e.closest("[translate=no], [lang]:not(html)") && seen(e))
      for (const a of ["aria-label", "placeholder", "title", "aria-valuetext", "alt"]) if (e.getAttribute(a) && !typed.has(e.getAttribute(a).trim())) say(e.getAttribute(a));
  const wide = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > wide + 1) out.cut.push("the page is " + document.documentElement.scrollWidth + " wide");
  for (const e of document.querySelectorAll("button, a, h1, h2, h3, label, p, summary, select")) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || !seen(e) || e.closest(".visually-hidden, .tabs, .strip, .swipe-bg, [class*=scroll]")) continue;
    if (r.right > wide + 1 || r.left < -1) out.cut.push("out: " + e.innerText.slice(0, 60));
    else if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth && getComputedStyle(e).overflowX !== "visible") out.cut.push("cut: " + e.innerText.slice(0, 60));
  }
  // a hint in a field (one with a name in it ends in dots where it has no room), and the choice a list shows
  const pen = document.createElement("canvas").getContext("2d");
  for (const e of document.querySelectorAll("input[placeholder], select")) {
    const says = e.placeholder ?? e.selectedOptions[0]?.text ?? "", s = getComputedStyle(e);
    if (!says || /[\\u2067\\u2068]/.test(says) || !e.getClientRects().length || (e.placeholder && e.value)) continue;
    pen.font = s.fontWeight + " " + s.fontSize + " " + s.fontFamily;
    const room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), needs = pen.measureText(says).width;
    if (needs > room + 1) out.cut.push("cut: " + says.slice(0, 60) + ", " + Math.round(needs - room) + " px short");
  }
  const sheets = document.querySelectorAll(".sheet"), top = sheets.length ? sheets[sheets.length - 1] : document.body, count = new Map();
  for (const e of top.querySelectorAll("button, summary, [role=button], [role=checkbox], [role=switch], input[type=checkbox], a[href^='#']")) {
    if (e.disabled || !seen(e) || !e.getClientRects().length) continue;
    const li = e.closest("li"), label = e.getAttribute("aria-label") ?? (li ? "" : e.innerText),
      key = [top.className, li?.className ?? "", e.className, label.replace(APART, "").replace(APART, "").replace(/\\d+/g, "#").slice(0, 70)].join("|").replace(/\\s+/g, " "),
      n = count.get(key) ?? 0;
    count.set(key, n + 1);
    if (n < (li && !label ? 2 : 1)) { const id = key + "|" + n; e.dataset.press = id; out.press.push(id); }
  }
  out.at = (top.querySelector("h1, h2")?.innerText ?? "").slice(0, 40);
  return out;
})()`;
type Look = { left: string[]; cut: string[]; digits: string[]; press: string[]; at: string };
/** Away from the demo, or to another language. */
const NOT = /Êxït|Şëé thé wëb|^[^|]*\|[^|]*\|[^|]*\|⟦(?:Ènglïsh)/;

const left = new Map<string, string>(),
  cut = new Map<string, string>(),
  digits = new Map<string, string>(),
  errors = new Map<string, string>(),
  known = new Set<string>(),
  queue: string[][] = [[]];
let screens = 0,
  busy = 0;
async function open(p: Page, path: string[]): Promise<Look | null> {
  await p.goto(`${APP}/demo?lang=ar-XB`);
  await p.waitForSelector(".row .price", { timeout: 9000 });
  let now = (await p.evaluate(LOOK)) as Look;
  for (const id of path) {
    const ok = await p.evaluate(
      `(() => { const e = [...document.querySelectorAll("[data-press]")].find(e => e.dataset.press === ${JSON.stringify(id)}); e?.click(); return !!e; })()`,
    );
    if (!ok) return null;
    await sleep(230);
    if (!p.url().startsWith(`${APP}/demo`)) return null;
    now = (await p.evaluate(LOOK)) as Look;
  }
  return now;
}
const started = Date.now();
async function walker(i: number) {
  const p = await (await browser.createBrowserContext()).newPage();
  let at = "the first screen";
  p.on("pageerror", e => void errors.set(e instanceof Error ? e.message : String(e), at));
  p.on("dialog", d => void d.dismiss());
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (;;) {
    const path = queue.shift();
    if (!path) {
      if (!busy) break;
      await sleep(40);
      continue;
    }
    busy++;
    at = path.map(x => x.split("|").slice(2, 4).join(" ").trim() || x).join(" > ") || at;
    try {
      const now = await open(p, path);
      if (now) {
        screens++;
        for (const s of now.left) if (!left.has(s)) left.set(s, at);
        for (const s of now.digits) if (!digits.has(s)) digits.set(s, at);
        for (const s of now.cut) if (!cut.has(s)) cut.set(s, at);
        for (const id of now.press)
          if (!known.has(id) && !NOT.test(id) && path.length < 5 && known.size < MOST) {
            known.add(id);
            queue.push([...path, id]);
          }
        if (SHOW) await p.screenshot({ path: `${SHOTS}made-up-${String(screens).padStart(3, "0")}.png` });
      }
    } catch (e) {
      errors.set(String(e).slice(0, 200), at);
    }
    busy--;
  }
  await p.browserContext().close();
}
await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => walker(i)));
const list = (m: Map<string, string>) => [...m].map(([s, at]) => `"${s}"  at ${at}`);
console.log(`${screens} screens in ${Math.round((Date.now() - started) / 1000)} s, ${known.size} buttons`);
check("the whole demo was walked through", screens > 150 ? [] : [`${screens} screens`]);
check("no error on any screen", list(errors));
check("every text can be translated", list(left));
check("every number is in the language's digits", list(digits));
check("every text has room when it is 40 percent longer", list(cut));
console.log(`\n${passed} passed, ${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
