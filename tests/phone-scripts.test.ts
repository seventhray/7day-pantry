// Receipts in Russian, Arabic and Malayalam (tests/fixtures/, drawn for this) read on the device, by the built app with the real models:
// a device in such a language, or with one picked in Settings, brings one more reader, and each receipt goes to the one it is for. Needs the development
// database, and the models (skipped without).
import { unshared } from "./receipts.ts";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "./browser.ts";
import { MODEL, scriptFiles, type Script } from "../shared/reader-files.ts";
import { canStart, later } from "./phones.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const file = (f: string) => fileURLToPath(new URL(f, import.meta.url)),
  models = process.env.LIST_MODELS ?? file("../.tools/ocr-models");
const needed = [
  ...Object.values(MODEL),
  ...(["Cyrl", "Arab", "Mlym"] as const).flatMap(s => Object.values(scriptFiles(s))),
];
if (!needed.every(f => fs.existsSync(path.join(models, f)))) {
  console.log(`no models in ${models}: skipped`);
  process.exit(0);
}
const APP = "http://127.0.0.1:4303",
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-phone-scripts-"));
execFileSync("npx", ["vite", "build", "--outDir", "dist-scripts", "--emptyOutDir"], {
  cwd: file("../web/"),
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
const gw = spawn("node", ["gateway/main.ts"], {
  env: {
    ...process.env,
    LIST_ERRORS: path.join(dir, "errors.json"),
    LIST_CACHE: path.join(dir, "cache.json"),
    LIST_PORT: "4303",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-scripts",
    LIST_MODELS: models,
    LIST_OCR: "",
    LIST_LLM: "",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
for (let i = 0; i < 60 && !(await fetch(APP).catch(() => null))?.ok; i++) await sleep(200);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
  protocolTimeout: 180000,
});

async function reads(languages: string[], photo: string, script: Script, wants: string[], lines: number, pick = false) {
  const p = await (await browser.createBrowserContext()).newPage(),
    sent: string[] = [];
  p.on("request", r => {
    if (/api\/receipt/.test(r.url())) sent.push(r.url());
  });
  p.on("console", m => {
    if (/receipt:|error/i.test(m.text())) console.log(`${languages[0]}: console: ${m.text().slice(0, 300)}`);
  });
  await p.setViewport({ width: 384, height: 1400, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(`
    Object.defineProperty(Navigator.prototype, "languages", { get: () => ${JSON.stringify(languages)} });
    Object.defineProperty(Navigator.prototype, "language", { get: () => ${JSON.stringify(languages[0])} });
    try { localStorage.setItem("list.language", "en"); } catch {} // the device's language picks the reader, and the buttons are pressed in English
  `);
  const until = async (g: (s: string) => boolean, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(100))
        if (g(await p.evaluate(() => document.body.innerText).catch(() => ""))) return true;
      return false;
    },
    press = (l: string) =>
      p.evaluate(l => {
        [...document.querySelectorAll<HTMLElement>("button")]
          .filter(b => b.textContent?.trim() === l || b.getAttribute("aria-label") === l)
          .pop()
          ?.click();
      }, l);
  await p.goto(APP);
  await until(s => s.includes("New household"));
  await p.type("input[autocomplete=given-name]", "Ann");
  await canStart(p);
  await press("Start a new household");
  await later(p);
  await until(s => s.includes("Groceries"));
  if (pick) {
    const its = "select[aria-label='Additional script recognition']";
    await press("More");
    await p.waitForSelector(".menu-item");
    await p.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".menu-item")]
        .find(b => /^Language and Accessibility/.test(b.innerText))!
        .click(),
    );
    await p.waitForSelector(its);
    const before = await p.$eval(its, s => (s as HTMLSelectElement).value);
    await p.select(its, script);
    check(
      `${languages[0]}: no other language for receipts is set, and one can be picked`,
      before === "" && (await until(s => /The download is \d+ MB/.test(s))),
      before,
    );
    await press("Done");
    await press("List");
  }
  await press("Scan receipt");
  await unshared(p);
  await p.waitForSelector("input[aria-label='Receipt photo']");
  await ((await p.$("input[aria-label='Receipt photo']")) as any).uploadFile(file(`./fixtures/${photo}`));
  const ready = await until(s => s.includes(`${lines} lines`), 30_000);
  await press("Review");
  await until(s => /Read on this device/.test(s));
  const said = (
    await p.evaluate(() =>
      [document.body.innerText, ...[...document.querySelectorAll("input")].map(i => i.value)].join("\n"),
    )
  ).replace(/,/g, ".");
  check(
    `${languages[0]}: ${photo} is read on the device by the reader it is for`,
    ready && wants.every(w => said.includes(w)) && !sent.length,
    `${wants.filter(w => !said.includes(w)).join(" | ")} not in: ${said.slice(0, 900)}`,
  );
  const has = await p.evaluate(async () =>
    (await (await caches.open("ocr-models")).keys())
      .map(r => new URL(r.url).pathname)
      .filter(f => /^\/ocr-models\/(?!v6s|ort-)/.test(f)),
  );
  check(
    `${languages[0]}: it brought the ${script} reader and no other`,
    has.sort().join() ===
      Object.values(scriptFiles(script))
        .map(f => `/ocr-models/${f}`)
        .sort()
        .join(),
    has.join(),
  );
  await p.browserContext().close();
}
try {
  await Promise.all([
    reads(["ru-RU", "ru"], "receipt-ru.jpg", "Cyrl", ["Сыр российский 200г", "Хлеб бородинский", "495.79"], 5),
    reads(["ar-EG", "ar"], "receipt-ar.jpg", "Arab", ["خبز أبيض", "70.70"], 4),
    reads(["uk", "en"], "receipt.jpg", "Cyrl", ["Bananas"], 7),
    reads(
      ["en-US"],
      "receipt-ml.jpg",
      "Mlym",
      ["മട്ട അരി 5kg", "വെളിച്ചെണ്ണ 1l", "മല്ലിപ്പൊടി", "Amul butter", "930.50"],
      9,
      true,
    ),
  ]);
} finally {
  await browser.close();
  gw.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
