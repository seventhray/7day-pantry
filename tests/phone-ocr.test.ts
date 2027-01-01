// A receipt read on the phone the steps around the models (shared/ocr-steps.ts), and the built app reading
// tests/fixtures/receipt.jpg with the real models behind the gateway (port 4295), beside a stand-in for the server's
// reader. Needs the development database, and the models (skipped without).
import { unshared } from "./receipts.ts";
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import puppeteer, { type HTTPRequest } from "puppeteer-core";
import { boxesOf, smallestRect, wordsOf, flatWidth, largerSide, type Point } from "../shared/ocr-steps.ts";
import { holds, readRows } from "../shared/receipt-names.ts";
import { MODEL } from "../shared/reader-files.ts";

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
// Small print is read again, larger, and the reading that holds together better counts
{
  const small = (by: number) => ({
      ...ocr,
      width: ocr.width * by,
      height: ocr.height * by,
      lines: ocr.lines.map((l: any) => ({ ...l, box: l.box.map((v: number) => v * by), high: 33 * by })),
    }),
    missed = { ...ocr, lines: ocr.lines.filter((l: any) => !l.text.startsWith("12.98")) },
    of = (o: any) => holds(readRows(o, { stores: ["Walmart"] }));
  check(
    "only small print is read again: as large as it takes, within limits",
    largerSide(small(1), 1600) === 0 &&
      largerSide(small(0.5), 1600) === Math.round(450 * (40 / 16.5)) &&
      largerSide(small(0.2), 1600) === 450 &&
      largerSide({ ...small(0.5), width: 1500, height: 2000 }, 1600) === 2400 &&
      largerSide({ ...ocr, lines: [] }, 1600) === 0,
    JSON.stringify([1, 0.5, 0.2].map(n => largerSide(small(n), 1600))),
  );
  check(
    "a reading whose sums agree is worth more than one with a price missing",
    of(ocr).adds && !of(missed).adds && of(ocr).worth > of(missed).worth,
    JSON.stringify([of(ocr), of(missed)]),
  );
}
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
if (!Object.values(MODEL).every(f => fs.existsSync(path.join(models, f)))) {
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
  asked.push(Buffer.concat(parts).toString());
  res.statusCode = 503;
  res.end();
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
    posts: string[] = [],
    names: { headers: Record<string, string>; body: string }[] = [],
    prices: { headers: Record<string, string>; body: string }[] = [],
    watch = (r: HTTPRequest) => {
      if (/api\/prices/.test(r.url()) && r.method() === "POST")
        prices.push({ headers: r.headers(), body: r.postData() ?? "" });
    };
  await q.setViewport({ width: 384, height: 795, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  q.on("console", m => {
    if (/receipt:|error/i.test(m.text())) console.log("console:", m.text().slice(0, 400));
    if (/Content Security Policy|Refused to/i.test(m.text())) blocked.push(m.text().slice(0, 200));
  });
  q.on("request", r => {
    if (/ocr-models/.test(r.url())) got.push(r.url());
    if (/api\/names/.test(r.url()) && r.method() === "POST")
      names.push({ headers: r.headers(), body: r.postData() ?? "" });
    watch(r);
    if (/api\/receipt/.test(r.url()) && r.method() === "POST")
      posts.push(
        `${r.headers()["content-type"]} ${/json/.test(r.headers()["content-type"] ?? "") ? r.postData() : ""}`,
      );
  });
  let on = q; // the device in hand
  const text = () => on.evaluate(() => document.body.innerText),
    until = async (g: (s: string) => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (g(await text().catch(() => ""))) return true;
        await sleep(100);
      }
      return false;
    };
  const press = (l: string, sel = "button") =>
    on.evaluate(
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
  let share = "Don't share";
  const scan = async (ms = 20000, file = fileURLToPath(new URL("./fixtures/receipt.jpg", import.meta.url))) => {
    await press("Scan receipt");
    await unshared(on, share);
    await on.waitForSelector("input[aria-label='Receipt photo']");
    await ((await on.$("input[aria-label='Receipt photo']")) as any).uploadFile(file);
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
    await on.waitForSelector(".menu-item");
    await press("Settings", ".menu-item");
    await until(s => s.includes("Share receipt names and prices"));
    await on.evaluate(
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
  // The first receipt asks about the shared lists before anything else
  const question = (s: string) => s.includes("Share receipt names and prices?");
  await press("Scan receipt");
  check(
    "the first receipt asks whether to share, before the photo",
    (await until(question)) && !(await on.$("input[aria-label='Receipt photo']")),
  );
  await q.screenshot({
    path: fileURLToPath(new URL("./screens/36c-share.png", import.meta.url)) as `${string}.png`,
  });
  await press("Cancel");
  await press("Scan receipt");
  check("…closed without an answer, it asks again", await until(question));
  await press("Don't share");
  check(
    "…an answer leads on to the photo",
    await on.waitForSelector("input[aria-label='Receipt photo']", { timeout: 3000 }).then(
      () => true,
      () => false,
    ),
  );
  await press("Cancel");
  await press("Scan receipt");
  await sleep(300);
  check("…and it isn't asked again", !question(await text()));
  await press("Cancel");
  // From two settings to one: what both said stands, and where they differed it is asked again
  const before = async (names: string, prices: string) => {
    await on.evaluate(
      (n, p) => {
        for (const [k, v] of [
          ["list.share", ""],
          ["list.names", n],
          ["list.prices", p],
        ] as const)
          v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k);
      },
      names,
      prices,
    );
    await press("Scan receipt");
    await sleep(300);
    const asked = question(await text());
    await press("Cancel");
    return asked;
  };
  const was = [
    await before("yes", "yes"),
    await before("no", "no"),
    await before("yes", ""),
    await before("yes", "no"),
  ];
  check(
    "two settings that agreed are the answer, and others are asked about",
    was.join() === "false,false,true,true",
    was.join(),
  );
  await on.evaluate(() => {
    localStorage.removeItem("list.names");
    localStorage.removeItem("list.prices");
  });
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
  // A download that was under way when the signal went still goes on; it isn't the one looked at next.
  for (let n = -1; n !== got.length; await sleep(3000)) n = got.length;
  await q.evaluate(async () => {
    await caches.delete("ocr-models");
    // What the version before had
    await (await caches.open("ocr-models")).put("/ocr-models/v6s/read.onnx", new Response("old"));
  });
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
    (await until(s => /Read on this device in [\d.]+ s\. The photo wasn't sent\./.test(s), 60000)) &&
      cut === 3 &&
      got.length === 7 &&
      (await text()).includes("Total $45.83"),
    JSON.stringify([cut, got, (await text()).slice(0, 400)]),
  );
  await sleep(500);
  {
    const kept = (await q.evaluate(async () =>
      (await (await caches.open("ocr-models")).keys()).map(r => new URL(r.url).pathname),
    )) as string[];
    check(
      "…and the file it takes the place of is thrown away",
      !kept.includes("/ocr-models/v6s/read.onnx") && Object.values(MODEL).every(f => kept.includes(`/ocr-models/${f}`)),
      JSON.stringify(kept),
    );
  }
  check(
    "…and nothing of it is sent, not even the words of lines nobody knows",
    photos === 0 && !posts.length && !asked.length,
    JSON.stringify([photos, posts]),
  );
  check(
    "…which get a name in plain words",
    (await labels()).includes("Item for Bounty 6 dbl rl: Paper towels"),
    await labels(),
  );
  await away();
  await q.reload();
  await until(s => s.includes("Paper towels"));
  check("from the next start the page may use several cores", await q.evaluate(() => crossOriginIsolated));
  await scan();
  check("a receipt is read again", await until(s => /Read on this device/.test(s), 60000));
  console.log("      " + ((await text()).match(/Read on this device in [\d.]+ s/)?.[0] ?? ""));
  await q.screenshot({
    path: fileURLToPath(new URL("./screens/36-phone-ocr.png", import.meta.url)) as `${string}.png`,
  });
  const pick = async (line: string, choice: string) => {
    await q.evaluate(
      n => (document.querySelector(`.receipt-pick[aria-label^='Item for ${n}']`) as HTMLElement | null)?.click(),
      line,
    );
    await until(s => s.includes("Pick an item"));
    await press(choice);
    await until(s => !s.includes("Pick an item"));
  };
  await pick("Gv blk beans", "Ignore");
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
    (await until(s => /Read on this device in/.test(s), 60000)) &&
      !posts.length &&
      (await labels()).includes("Item for Bounty 6 dbl rl: Paper towels"),
    JSON.stringify(posts) + (await text()).slice(0, 500),
  );
  check(
    "…and a line that was ignored is ignored from the start",
    (await labels()).includes("Item for Gv blk beans: Ignore"),
    await labels(),
  );
  check("…and that it was confirmed before", (await text()).includes("This receipt was confirmed on"), await labels());
  await q.setOfflineMode(false);
  await away();
  // The same photo made small, with a price painted out, so its sums can't agree
  const little = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "receipt-")), "small.jpg"),
    drawn = await q.evaluate(
      async b64 => {
        const send = Worker.prototype.postMessage as (this: Worker, m: any, ...rest: any[]) => void;
        Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
          if (m?.side) ((window as any).asks ??= []).push([m.side, m.turn]);
          return send.call(this, m, ...rest);
        };
        const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))])),
          c = Object.assign(document.createElement("canvas"), { width: 450, height: 406 }),
          g = c.getContext("2d")!;
        g.drawImage(img, 0, 0, 450, 406);
        g.fillStyle = "#eee";
        g.fillRect(248, 145, 70, 20);
        return c.toDataURL("image/jpeg", 0.8).split(",")[1]!;
      },
      fs.readFileSync(new URL("./fixtures/receipt.jpg", import.meta.url), "base64"),
    );
  fs.writeFileSync(little, Buffer.from(drawn, "base64"));
  await scan(0, little);
  const both = await until(s => /\d+ lines/.test(s) && /Read on this device/.test(s), 40000),
    asks = await q.evaluate(() => (window as any).asks);
  check(
    "small print whose sums don't agree is read again on the device, larger, and sent nowhere",
    both && asks?.length === 2 && asks[0][0] === 1600 && asks[1][0] > 450 && asks[1][1] === 0 && !posts.length,
    JSON.stringify([both, asks, posts]),
  );
  fs.rmSync(path.dirname(little), { recursive: true });
  await away();
  // A phone too slow for it
  await q.evaluate(() => localStorage.setItem("list.reader", JSON.stringify({ at: Date.now(), n: 2 })));
  photos = 0;
  posts.length = 0;
  await scan(0);
  check(
    "a phone that is too slow asks before the photo goes to the server",
    (await until(s =>
      /had trouble with your last receipts, so it didn't try this one\. Send it to the server\?/.test(s),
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
      s => s.includes("7 lines") && s.includes("The server read this receipt because this device couldn't."),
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
  // A corrected name goes to the shared list (shared/shared-names.ts), once sharing is on
  const correct = async (from: string, to: string) => {
    await q.evaluate(
      n => (document.querySelector(`.receipt-pick[aria-label^='Item for ${n}']`) as HTMLElement | null)?.click(),
      from,
    );
    await q.waitForSelector("input[aria-label='Search your items']", { timeout: 5000 });
    await q.type("input[aria-label='Search your items']", to);
    await press(`New product: ${to}`);
    await until(s => !s.includes("Pick an item"));
  };
  await correct("Gv lg eggs", "Brown eggs");
  check("not shared, nothing has gone out", !names.length, JSON.stringify(names));
  // Hidden, switched on in Settings, and opened again
  await press("Hide");
  await setting("Share receipt names and prices", "On");
  await press("Review the receipt");
  await until(s => s.includes("Total $"));
  await press("Confirm receipt");
  await until(s => s.includes("marked bought"));
  for (let i = 0; i < 40 && !names.length; i++) await sleep(100);
  const went = JSON.parse(names[0]?.body ?? "{}") as { names?: Record<string, string>[] };
  check(
    "confirmed, that line goes out alone: its text, number, chain and new name, a mark, and no sign-in or cookie",
    names.length === 1 &&
      went.names?.length === 1 &&
      went.names[0]!.name === "Brown eggs" &&
      went.names[0]!.text === "GV LG EGGS 18CT" &&
      went.names[0]!.store === "Walmart" &&
      Object.keys(went.names[0]!).sort().join() === "code,mark,name,store,text" &&
      !/authorization|cookie/.test(Object.keys(names[0]!.headers).join()),
    JSON.stringify(names),
  );
  await press("Done");
  const waits = () =>
    on.evaluate(
      () =>
        JSON.parse(localStorage.getItem("list.prices.waiting") ?? "[]") as {
          at: number;
          line: Record<string, unknown>;
        }[],
    );
  check(
    "a receipt that was confirmed before sends no prices again",
    !(await waits()).length && !prices.length,
    JSON.stringify([await waits(), prices]),
  );
  // Another household, on another device
  const other = await browser.createBrowserContext(),
    o = await other.newPage();
  await o.setViewport({ width: 384, height: 795, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  o.on("request", r => watch(r));
  await o.goto(APP);
  await o.waitForFunction(() => document.body.innerText.includes("New household"));
  const theirs = async () =>
    o.evaluate(async () => {
      const c = await caches.open("receipt-names"),
        r = await c.match("/api/names");
      return r ? await r.text() : "";
    });
  let list = "";
  for (let i = 0; i < 80 && !list.includes("Brown eggs"); i++) {
    list = await theirs();
    await sleep(100);
  }
  check("another household's device has the name, and not whose it is", /"Brown eggs",1\]/.test(list), list);
  // Its prices, once it has said yes (shared/shared-prices.ts)
  on = o;
  await o.type("input[autocomplete=given-name]", "Bob");
  await canStart(o);
  await press("Start a new household");
  await later(o);
  await until(s => s.includes("Groceries"));
  await press("Add a store");
  await sleep(300);
  await o.type("input[aria-label='Store name']", "Walmart");
  await press("Add");
  await sleep(400);
  await press("Done");
  await sleep(300);
  share = "Share";
  await scan(60000);
  await until(s => /Read on this device/.test(s), 40000);
  await press("Confirm receipt");
  await until(s => s.includes("marked bought"));
  await press("Done");
  const queue = await waits(),
    hours = queue.map(w => (w.at - Date.now()) / 3600_000);
  check(
    "shared, a confirmed receipt's lines wait for a time of their own within two days",
    queue.length >= 4 &&
      hours.every(h => h > -0.1 && h < 48) &&
      Math.max(...hours) - Math.min(...hours) > 1 &&
      !prices.length,
    JSON.stringify([hours, prices]),
  );
  await o.evaluate(() => {
    const all = JSON.parse(localStorage.getItem("list.prices.waiting")!) as { at: number }[];
    localStorage.setItem("list.prices.waiting", JSON.stringify(all.map((w, i) => (i ? { ...w, at: i } : w))));
    dispatchEvent(new Event("online"));
  });
  for (let i = 0; i < 80 && prices.length < queue.length - 1; i++) await sleep(100);
  await sleep(500);
  const sent = prices.map(p => JSON.parse(p.body) as { price: Record<string, unknown> });
  check(
    "each goes out by itself when its time has come: what it says, what it is and cost, chain and month, a mark, and no sign-in or cookie",
    prices.length === queue.length - 1 &&
      sent.every(
        s =>
          Object.keys(s).join() === "price" &&
          Object.keys(s.price).sort().join() === "cents,code,currency,mark,month,name,per,store,text" &&
          s.price["store"] === "Walmart" &&
          /^\d{4}-\d\d$/.test(String(s.price["month"])),
      ) &&
      new Set(sent.map(s => s.price["mark"])).size === sent.length &&
      !prices.some(p => p.headers["referer"] || /authorization|cookie/.test(Object.keys(p.headers).join())),
    JSON.stringify(prices),
  );
  check("the one whose time hasn't come stays", (await waits()).length === 1, JSON.stringify(await waits()));
  let paid = "";
  for (let i = 0; i < 60 && !paid.includes("USD"); i++) {
    paid = await (await fetch(`${APP}/api/prices`)).text();
    await sleep(100);
  }
  check(
    "the server has them for everyone, with no mark and no day",
    paid.includes('"Walmart"') && !/[0-9a-f]{32}/.test(paid) && !/\d{4}-\d\d/.test(paid),
    paid,
  );
  await setting("Share receipt names and prices", "Off");
  check("turned off, what still waits is dropped", !(await waits()).length, JSON.stringify(await waits()));
  await o.screenshot({
    path: fileURLToPath(new URL("./screens/36d-shared-prices.png", import.meta.url)) as `${string}.png`,
  });
  on = q;
  await other.close();
  await setting("Share receipt names and prices", "Off");
  names.length = 0;
  await scan();
  await until(s => /Read on this device/.test(s), 40000);
  await correct("Bananas", "Green bananas");
  await press("Confirm receipt");
  await until(s => s.includes("marked bought"));
  await sleep(1500);
  check("switched off, nothing goes out", !names.length, JSON.stringify(names));
  await press("Done");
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
