// A receipt read on the phone the steps around the models (shared/ocr-steps.ts), and the built app reading
// tests/fixtures/receipt.jpg with the real models behind the gateway (port 4295), beside a stand-in for the server's
// reader. Needs the development database, and the models (skipped without).
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";
import { boxesOf, smallestRect, wordsOf, flatWidth, type Point } from "../shared/ocr-steps.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const ocr = JSON.parse(fs.readFileSync(new URL("./fixtures/receipt-ocr.json", import.meta.url), "utf8"));

// The steps
const near = (a: Point, b: Point, d = 1.5) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= d;
const level = smallestRect([
    [10, 5],
    [50, 5],
    [50, 15],
    [10, 15],
    [30, 10],
  ])!,
  slant = smallestRect(
    (
      [
        [0, 0],
        [40, 0],
        [40, 10],
        [0, 10],
      ] as Point[]
    ).map(([x, y]): Point => [x * 0.98 - y * 0.199, x * 0.199 + y * 0.98]),
  )!;
check(
  "the smallest box around points, level or slanted",
  near(level.quad[0], [10, 5]) &&
    near(level.quad[2], [50, 15]) &&
    Math.abs(slant.w - 40) < 0.5 &&
    Math.abs(slant.h - 10) < 0.5,
  JSON.stringify([level, slant]),
);
const map = new Float32Array(100 * 60);
for (let y = 20; y < 26; y++) for (let x = 10; x < 60; x++) map[y * 100 + x] = 0.9;
for (let y = 40; y < 46; y++) for (let x = 10; x < 60; x++) map[y * 100 + x] = 0.35;
map[5] = 0.9;
const found = boxesOf(map, 100, 60, 200, 120);
check(
  "a patch of text is one box, grown and in the photo's size; a faint one and a speck are none",
  found.length === 1 && found[0]![0][0] < 20 && found[0]![0][1] < 40 && found[0]![1][0] > 120 && found[0]![2][1] > 50,
  JSON.stringify(found),
);
const p = new Float32Array(6 * 5);
[0, 1, 1, 0, 1, 4].forEach((c, t) => {
  p[t * 5 + c] = 0.9;
});
check(
  "letters: repeats are one, a blank between makes two, the last letter is a space",
  wordsOf(p, 0, 6, 5, ["A", "B", "C"]).text === "AA ",
  JSON.stringify(wordsOf(p, 0, 6, 5, ["A", "B", "C"])),
);
check(
  "a box standing on end is laid down",
  flatWidth([
    [0, 0],
    [10, 0],
    [10, 100],
    [0, 100],
  ]).onEnd &&
    flatWidth([
      [0, 0],
      [10, 0],
      [10, 100],
      [0, 100],
    ]).width === 480,
);

const models = process.env.LIST_MODELS ?? fileURLToPath(new URL("../.tools/ocr-models", import.meta.url));
if (!fs.existsSync(path.join(models, "v6s/chars.json"))) {
  console.log(`\nno models in ${models}: the browser part is skipped\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

// The app, the gateway, and stand-ins for the server's reader and its language model
const asked: string[] = [];
let photos = 0;
const stand = http.createServer(async (req, res) => {
  const parts: Buffer[] = [];
  for await (const c of req) parts.push(c);
  res.setHeader("content-type", "application/json");
  if (req.url === "/ocr") {
    photos++;
    return void res.end(JSON.stringify(ocr));
  }
  const m = JSON.parse(Buffer.concat(parts).toString()).messages,
    text = String(m[1].content);
  asked.push(text);
  const said = text.includes("MLK") ? "Whole milk = Milk" : `${text.toLowerCase()} = none`;
  res.end(JSON.stringify({ choices: [{ message: { content: said } }] }));
});
await new Promise<void>(r => stand.listen(8894, "127.0.0.1", () => r()));
const web = fileURLToPath(new URL("../web/", import.meta.url)),
  APP = "http://127.0.0.1:4295",
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-phone-ocr-"));
execFileSync("npx", ["vite", "build", "--outDir", "dist-phone", "--emptyOutDir"], {
  cwd: web,
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
const gw = spawn("node", ["gateway/main.ts"], {
  env: {
    ...process.env,
    LIST_ERRORS: path.join(dir, "errors.json"),
    LIST_CACHE: path.join(dir, "cache.json"),
    LIST_PORT: "4295",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-phone",
    LIST_MODELS: models,
    LIST_OCR: "http://127.0.0.1:8894/ocr",
    LIST_LLM: "http://127.0.0.1:8894/llm",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
for (let i = 0; i < 60; i++) {
  if ((await fetch(APP).catch(() => null))?.ok) break;
  await sleep(200);
}
const head = async (u: string, h: Record<string, string> = {}) => (await fetch(APP + u, { headers: h })).headers;
check(
  "the page is as it was for everyone else, and walled off for a phone in an encrypted household",
  !(await head("/")).get("cross-origin-opener-policy") &&
    (await head("/", { cookie: "a=b; list-test=1" })).get("cross-origin-opener-policy") === "same-origin",
);
const status = async (u: string) => (await fetch(APP + u)).status;
check(
  "only the models are served from their folder",
  (await status("/ocr-models/v6s/chars.json")) === 200 &&
    (await status("/ocr-models/..%2f..%2fproducts.json")) === 404 &&
    (await status("/ocr-models/v6s/nothing.onnx")) === 404 &&
    (await status("/ocr-models/")) === 404,
);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
  protocolTimeout: 180000,
});
try {
  const q = await browser.newPage(),
    blocked: string[] = [],
    got: string[] = [],
    posts: string[] = [];
  await q.setViewport({ width: 384, height: 795, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  q.on("console", m => {
    if (/receipt:|error/i.test(m.text())) console.log("console:", m.text().slice(0, 400));
    if (/Content Security Policy|Refused to/i.test(m.text())) blocked.push(m.text().slice(0, 200));
  });
  q.on("request", r => {
    if (/ocr-models/.test(r.url())) got.push(r.url());
    if (/api\/receipt/.test(r.url()) && r.method() === "POST")
      posts.push(
        `${r.headers()["content-type"]} ${/json/.test(r.headers()["content-type"] ?? "") ? r.postData() : ""}`,
      );
  });
  const text = () => q.evaluate(() => document.body.innerText),
    until = async (g: (s: string) => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (g(await text().catch(() => ""))) return true;
        await sleep(100);
      }
      return false;
    };
  const press = (l: string, sel = "button") =>
    q.evaluate(
      (l, sel) => {
        const b = [...document.querySelectorAll<HTMLElement>(sel)]
          .filter(
            b =>
              (b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l || b.getAttribute("aria-label") === l,
          )
          .pop();
        b?.click();
        return !!b;
      },
      l,
      sel,
    );
  await q.goto(APP);
  await until(s => s.includes("New household"));
  await q.type("input[autocomplete=given-name]", "Ann");
  await canStart(q);
  await press("Start a new household");
  await later(q);
  await until(s => s.includes("Groceries"));
  for (const n of ["Milk", "Paper towels"]) {
    await q.type("input[aria-label='Add an item']", n);
    await q.keyboard.press("Enter");
    await sleep(150);
  }
  await press("Add a store");
  await sleep(300);
  await q.type("input[aria-label='Store name']", "Walmart");
  await press("Add");
  await sleep(400);
  await press("Done");
  await sleep(300);
  const scan = async (ms = 20000) => {
    await press("Scan receipt");
    await q.waitForSelector("input[aria-label='Receipt photo']");
    await ((await q.$("input[aria-label='Receipt photo']")) as any).uploadFile(
      fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url)),
    );
    if (ms) await until(s => s.includes("7 lines"), ms);
  };
  // The household is encrypted: the phone reads its receipts, and nothing of them is sent unasked (docs/ENCRYPTION.md)
  const labels = () =>
      q.evaluate(() =>
        [...document.querySelectorAll(".receipt-pick")].map(b => b.getAttribute("aria-label")).join("|"),
      ),
    away = async () => {
      await press("Cancel the receipt");
      await sleep(400);
      await press("Discard");
      await sleep(300);
    };
  const setting = async (group: string, v: string) => {
    await press("More", ".bottombar button");
    await q.waitForSelector(".menu-item");
    await press("Settings", ".menu-item");
    await until(s => s.includes("Suggest product names from receipts"));
    await q.evaluate(
      (g, v) =>
        (
          [...document.querySelectorAll(`[aria-label='${g}'] button`)].find(b => b.textContent === v) as HTMLElement
        ).click(),
      group,
      v,
    );
    await sleep(200);
    await press("Done");
    await sleep(300);
  };
  // Without room for the reader, and then without a signal
  const net = await q.createCDPSession(),
    drop = async () => {
      await press("Cancel");
      await until(s => !s.includes("Scan a receipt") && !/receipt on this device|Receipt waiting/.test(s));
    };
  await net.send("Storage.overrideQuotaForOrigin", { origin: APP, quotaSize: 1_000_000 });
  await scan(0);
  check(
    "with too little storage for the reader it says so, and asks before the photo goes",
    (await until(
      s => /Not enough storage on this device for the receipt reader \(45 MB\)\. Send it to the server\?/.test(s),
      20_000,
    )) &&
      photos === 0 &&
      !posts.length,
    (await text()).slice(-300),
  );
  await drop();
  await net.send("Storage.overrideQuotaForOrigin", { origin: APP });
  await q.setOfflineMode(true);
  await scan(0);
  check(
    "with no signal and no reader yet it waits, and says for what",
    await until(s => s.includes("Waiting for a connection. The receipt will be read automatically.")),
    (await text()).slice(-300),
  );
  await drop();
  await q.setOfflineMode(false);
  await q.evaluate(() => caches.delete("ocr-models"));
  await q.setCacheEnabled(false);
  got.length = 0;
  // The first three tries for its program break off, a few seconds apart: it used to give up after two.
  let cut = 0;
  net.on("Fetch.requestPaused", e => {
    if (cut < 3) {
      cut++;
      void net.send("Fetch.failRequest", { requestId: e.requestId, errorReason: "ConnectionReset" });
    } else void net.send("Fetch.continueRequest", { requestId: e.requestId });
  });
  await net.send("Fetch.enable", { patterns: [{ urlPattern: "*/ocr-models/ort-*.wasm" }] });
  await scan(60000);
  await net.send("Fetch.disable");
  await q.setCacheEnabled(true);
  check(
    "the first receipt brings the reader to the phone, with a download that breaks off three times, and is read there",
    (await until(s => /Read on this device in [\d.]+ s\. The photo stayed here\./.test(s), 60000)) &&
      cut === 3 &&
      got.length === 7 &&
      (await text()).includes("Total $45.83"),
    (await text()).slice(0, 400),
  );
  await until(s => !s.includes("Matching names"));
  await sleep(500);
  check(
    "…and nothing of it is sent, not even the words of lines nobody knows",
    photos === 0 && !posts.length && !asked.length,
    JSON.stringify([photos, posts]),
  );
  check("…which keep their printed words", (await labels()).includes("Bounty 6 dbl rl: New product"), await labels());
  await away();
  await q.reload();
  await until(s => s.includes("Paper towels"));
  check("from the next start the page may use several cores", await q.evaluate(() => crossOriginIsolated));
  await setting("Suggest product names from receipts", "On");
  await scan();
  check("a receipt is read again, with names asked for", await until(s => /Read on this device/.test(s), 60000));
  await until(s => !s.includes("Matching names"));
  console.log("      " + ((await text()).match(/Read on this device in [\d.]+ s/)?.[0] ?? ""));
  const said = JSON.parse(posts[0]?.replace("application/json ", "") ?? "{}") as {
    lines?: { text: string }[];
    names?: string[];
  };
  check(
    "asked for names, the server gets the unknown lines' words and item names, and no photo, price or sum",
    photos === 0 &&
      posts.length === 1 &&
      !!said.lines?.some(l => l.text.includes("BOUNTY 6 DBL RL")) &&
      !!said.names?.includes("Paper towels") &&
      Object.keys(said).sort().join() === "lines,names" &&
      !/3\.48|11\.97|44\.99|SUBTOTAL/.test(posts[0]!),
    JSON.stringify([photos, posts]),
  );
  await q.screenshot({
    path: fileURLToPath(new URL("./screens/36-phone-ocr.png", import.meta.url)) as `${string}.png`,
  });
  await press("Confirm receipt");
  await until(s => s.includes("marked bought"));
  await press("Done");
  await sleep(1500);
  // The same receipt again, with no signal at all: everything on it is known now
  const first = got.length;
  posts.length = 0;
  await q.setOfflineMode(true);
  await scan();
  check(
    "with no signal, a receipt of known lines is read and named whole",
    (await until(
      s => /Read on this device in/.test(s) && !s.includes("Matching names") && !s.includes("New names will load"),
      60000,
    )) && !posts.length,
    JSON.stringify(posts) + (await text()).slice(0, 500),
  );
  check("…and that it was confirmed before", (await text()).includes("This receipt was confirmed on"), await labels());
  await q.setOfflineMode(false);
  await away();
  // A phone too slow for it
  await q.evaluate(() => localStorage.setItem("list.reader", JSON.stringify({ at: Date.now(), n: 2 })));
  photos = 0;
  posts.length = 0;
  await scan(0);
  check(
    "a phone that is too slow asks before the photo goes to the server",
    (await until(s =>
      /had trouble with the last receipts, so it didn't try this one\. Send it to the server\?/.test(s),
    )) &&
      photos === 0 &&
      !posts.length,
    (await text()).slice(-300),
  );
  await q.screenshot({
    path: fileURLToPath(new URL("./screens/36b-ask-photo.png", import.meta.url)) as `${string}.png`,
  });
  await press("Send");
  check(
    "…and after a yes it does",
    (await until(
      s =>
        s.includes("7 lines") &&
        s.includes("Read by the server: the reader on this device had trouble with the receipts before."),
      20000,
    )) && photos === 1,
    (await text()).slice(-400),
  );
  await q.evaluate(() => localStorage.setItem("list.reader", JSON.stringify({ at: Date.now(), n: 3 })));
  await away();
  photos = 0;
  posts.length = 0;
  await scan(0);
  await until(s => /didn't try this one/.test(s));
  await press("Try again on this device");
  check(
    "…and asked to try again, it reads it after all, and sends nothing",
    (await until(s => /\d+ lines/.test(s) && /Read on this device/.test(s), 40000)) &&
      photos === 0 &&
      !posts.length &&
      !(await q.evaluate(() => localStorage.getItem("list.reader"))),
    `${photos} ${posts.length} ${(await text()).slice(-300)}`,
  );
  check("the reader is fetched once", got.length === first, `${first} ${got.length}`);
  check("nothing was blocked by the page's rules", !blocked.length, blocked.join("\n"));
} finally {
  await browser.close();
  gw.kill();
  stand.close();
  fs.rmSync(path.join(web, "dist-phone"), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
