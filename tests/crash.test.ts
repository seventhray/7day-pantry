// Error reports (shared/errors.ts, scripts/errors.ts, web/src/crash.ts): what they leave out, how they are kept, and
// the built app breaking for real behind the gateway (port 4283). Needs the development database.
import { fileURLToPath } from "node:url";
import { canStart, later } from "./phones.ts";
import { audit } from "./audit.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";
import { asReport, plainMessage, plainStack } from "../shared/errors.ts";
import { addReport, readFaults, writeFaults } from "../gateway/errors.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-errors-")),
  file = path.join(dir, "errors.json"),
  maps = path.join(dir, "maps");

// Nobody's words get into a report
for (const [said, want] of [
  [`Cannot read properties of undefined (reading 'length')`, `Cannot read properties of undefined (reading 'length')`],
  [`Cannot read properties of undefined (reading 'oat milk')`, `Cannot read properties of undefined (reading …)`],
  [`Unexpected token 'M', "Milk, eggs, McDonald's" is not valid JSON`, `Unexpected token (broken JSON)`],
  [`JSON Parse error: Unexpected identifier "Milk"`, `JSON Parse error (broken JSON)`],
  [`bad thing “Aunt Jo’s stew” here`, `bad thing … here`],
  ["can't find `Rye bread` in `", "can't find … in …"],
  [`left open "Milk and`, `left open …`],
  [`GET https://list.example.com/join/ABCD1234?x=1 failed for ann@example.com`, `GET (link) failed for (address)`],
  [`row 0123456789abcdef0123 of 1234567 gone`, `row (code) of (number) gone`],
] as const)
  check(`"${said.slice(0, 48)}" loses its words`, plainMessage(said) === want, plainMessage(said));
check(
  "a stack keeps only places in the code",
  plainStack(
    "TypeError: no 'Milk'\n    at Ax (https://list.viiono.me/assets/index-AbC123xy.js:9:1234)\n    at https://list.viiono.me/assets/index-AbC123xy.js?t=5:10:5\n    at <anonymous>",
  ) === "Ax index-AbC123xy.js:9:1234\nindex-AbC123xy.js:10:5",
  plainStack("TypeError: no 'Milk'\n    at Ax (https://list.viiono.me/assets/index-AbC123xy.js:9:1234)"),
);
check(
  "…Safari's too",
  plainStack(
    "render@https://list.viiono.me/assets/index-AbC123xy.js:9:1234\n@https://list.viiono.me/assets/x.js:1:2",
  ) === "render index-AbC123xy.js:9:1234\nx.js:1:2",
);
check(
  "what is no report is refused",
  asReport(null) === null &&
    asReport({ kind: "ad", message: "x" }) === null &&
    asReport({ kind: "error", message: "" }) === null,
);
// One entry a fault
const one = {
  kind: "error",
  message: "x is not a function",
  stack: "Ax (https://a/assets/index-AAAAAAAA.js:9:12)\nat b (https://a/assets/index-AAAAAAAA.js:9:12)",
  version: "aaa1111",
  phone: "Android Chrome 131",
  doing: "shop online",
};
addReport(one, file);
addReport({ ...one, phone: "iPhone or iPad Version 18" }, file);
addReport({ ...one, message: "y is not a function" }, file);
let f = readFaults(file);
check(
  "the same fault twice is one entry, counted",
  f.length === 2 && f.some(x => x.n === 2 && x.phones.length === 2),
  JSON.stringify(f),
);
writeFaults(
  f.map(x => ({ ...x, told: true })),
  file,
);
addReport(one, file);
f = readFaults(file);
check(
  "…told once, it is no news",
  f.every(x => x.told),
);
addReport({ ...one, stack: one.stack.replaceAll("AAAAAAAA", "BBBBBBBB"), version: "bbb2222" }, file);
f = readFaults(file);
check(
  "…until a new version has it as well",
  f.length === 2 && f.filter(x => !x.told).length === 1 && f.find(x => !x.told)!.versions.join() === "aaa1111,bbb2222",
  JSON.stringify(f),
);
for (let i = 0; i < 320; i++)
  addReport(
    {
      ...one,
      message: `fault ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]}`,
    },
    file,
  );
check("at most 300 are kept", readFaults(file).length === 300);
writeFaults([], file);

// The built app
const web = fileURLToPath(new URL("../web/", import.meta.url)),
  dist = path.join(web, "dist-crash");
execFileSync("npx", ["vite", "build", "--outDir", "dist-crash", "--emptyOutDir"], {
  cwd: web,
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
// As web/vite.config.ts has it: the public copy names the commit of the original in the file COMMIT.
const version = (
  fs.existsSync("COMMIT")
    ? fs.readFileSync("COMMIT", "utf8")
    : execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" })
).trim();
fs.mkdirSync(path.join(maps, version), { recursive: true });
const mapFiles = fs.readdirSync(path.join(dist, "assets")).filter(n => n.endsWith(".map"));
for (const n of mapFiles) fs.copyFileSync(path.join(dist, "assets", n), path.join(maps, version, n));
const APP = "http://127.0.0.1:4283",
  env = {
    ...process.env,
    LIST_ERRORS: file,
    LIST_MAPS: maps,
    LIST_CACHE: path.join(dir, "cache.json"),
    LIST_PORT: "4283",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-crash",
    LIST_IP_HEADER: "cf-connecting-ip",
  };
const gw = spawn("node", ["gateway/main.ts"], { env, stdio: "ignore" });
for (let i = 0; i < 60; i++) {
  if ((await fetch(APP).catch(() => null))?.ok) break;
  await sleep(200);
}
check(
  "the source maps are never served",
  mapFiles.length > 0 && (await fetch(`${APP}/assets/${mapFiles[0]}`)).status === 404,
);
const post = (body: string, ip = "9.9.9.9") =>
  fetch(`${APP}/api/error`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body,
  }).then(r => r.status);
check(
  "nonsense, too much, and a phone posing as the server are refused",
  (await post("{")) === 400 &&
    (await post(JSON.stringify({ ...one, stack: "x".repeat(20000) }))) === 400 &&
    (await post(JSON.stringify({ ...one, kind: "server" }))) === 400 &&
    !readFaults(file).length,
);
let ok = 0,
  no = 0;
for (let i = 0; i < 25; i++) {
  const s = await post(JSON.stringify(one), "8.8.8.8");
  if (s === 204) ok++;
  else if (s === 429) no++;
}
check("one address can send 20 an hour", ok === 20 && no === 5, `${ok} ${no}`);
writeFaults([], file);

const src = fs.readFileSync(new URL("./ui.test.ts", import.meta.url), "utf8"),
  exe = /executablePath: ([^,\n]+)/.exec(src)![1]!;
const browser = await puppeteer.launch({
  executablePath: new Function("process", `return ${exe}`)(process) as string,
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const p = await browser.newPage();
  await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
  const text = () => p.evaluate(() => document.body.innerText),
    until = async (g: (s: string) => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (g(await text().catch(() => ""))) return true;
        await sleep(80);
      }
      return false;
    };
  const press = (l: string, sel = "button") =>
    p.evaluate(
      (l, sel) => {
        const b = [...document.querySelectorAll<HTMLElement>(sel)]
          .filter(b => (b.querySelector("b")?.textContent ?? b.textContent)?.trim() === l)
          .pop();
        b?.click();
        return !!b;
      },
      l,
      sel,
    );
  const kept = async (n: number) => {
    for (let i = 0; i < 40; i++) {
      if (readFaults(file).length >= n) break;
      await sleep(100);
    }
    return readFaults(file);
  };
  await p.goto(APP);
  await until(s => s.includes("New household"));
  await p.type("input[autocomplete=given-name]", "Ann");
  await canStart(p);
  await p.click("button[aria-label='Start a new household']");
  await later(p);
  await until(s => s.includes("Groceries"));
  await p.type("input[aria-label='Add an item']", "Oat milk");
  await p.keyboard.press("Enter");
  await until(s => s.includes("Oat milk"));
  const crash = async () => {
    await p.evaluate(() => localStorage.setItem("list.apart", "5"));
    await press("More", ".bottombar button");
    await p.waitForSelector(".menu-item");
    await press("Import and Sort", ".menu-item");
    await until(s => s.includes("Find duplicates"));
    await press("Find duplicates", ".menu-item");
  };
  await crash();
  check(
    "a screen that breaks says so, and that the lists are safe",
    await until(s => s.includes("Something went wrong") && s.includes("Changes made on this device are saved.")),
    (await text()).slice(0, 300),
  );
  check(
    "…with nothing sent before it is allowed",
    (await sleep(800), readFaults(file).length === 0) && (await text()).includes("Send error reports?"),
  );
  await p.screenshot({ path: fileURLToPath(new URL("./screens/35-crash.png", import.meta.url)) as `${string}.png` });
  await audit(p, "accessibility of that screen", check);
  await press("Allow");
  f = await kept(1);
  check(
    "allowed, the report arrives",
    f.length === 1 &&
      f[0]!.kind === "screen" &&
      /not iterable/.test(f[0]!.message) &&
      f[0]!.version === version &&
      /tab|list online/.test(f[0]!.doing),
    JSON.stringify(f),
  );
  check(
    "…with nothing from the list, nor who it was",
    !/oat|milk|\bann\b|groceries/i.test(fs.readFileSync(file, "utf8")),
    fs.readFileSync(file, "utf8").slice(0, 600),
  );
  const shown = execFileSync("node", ["scripts/errors.ts"], { env, encoding: "utf8" });
  check(
    "…and reads as places in the source",
    /src\/store\/recipes\.ts:\d+/.test(shown) && /Duplicates\.tsx:\d+/.test(shown),
    shown,
  );
  await p.evaluate(() => localStorage.removeItem("list.apart"));
  await press("Reload");
  check(
    "Reload brings the list back, with what was added",
    await until(s => s.includes("Oat milk") && !s.includes("Something went wrong")),
  );
  await crash();
  await until(s => s.includes("Something went wrong"));
  await sleep(700);
  check("the same fault is sent once a day", readFaults(file)[0]!.n === 1);
  await p.evaluate(() => localStorage.removeItem("list.apart"));
  await press("Reload");
  await until(s => s.includes("Oat milk"));
  await p.evaluate(() =>
    dispatchEvent(
      new ErrorEvent("error", {
        message: `Uncaught TypeError: "Oat milk" is odd`,
        filename: `${location.origin}/assets/index.js`,
      }),
    ),
  );
  f = await kept(2);
  check(
    "an error with no screen of its own is reported too, its words gone",
    f.some(x => x.kind === "error" && x.message === "Uncaught TypeError: … is odd"),
    JSON.stringify(f.map(x => x.message)),
  );
  const today = await p.evaluate(() => localStorage.getItem("list.reports.sent") ?? "");
  check(
    "what was reported today is kept as a code, without the message",
    Object.keys(JSON.parse(today || "{}")).length === 2 && !/iterable|odd|error/i.test(today),
    today,
  );
  await p.evaluate(() => {
    for (const m of ["TypeError: Failed to fetch", "ResizeObserver loop limit exceeded"])
      dispatchEvent(new ErrorEvent("error", { message: m, filename: `${location.origin}/assets/index.js` }));
    dispatchEvent(new ErrorEvent("error", { message: "extension broke", filename: "chrome-extension://x/y.js" }));
  });
  await sleep(700);
  check(
    "no signal, browser notices and other people's code are not",
    readFaults(file).length === 2,
    JSON.stringify(readFaults(file).map(x => x.message)),
  );
  await p.evaluate(() => localStorage.setItem("list.reports.sent", '{"abc error|Oat milk is odd|":"2026-12-26"}'));
  await p.reload();
  await until(s => s.includes("Oat milk"));
  await sleep(500);
  check("an ordinary reload is no crash", readFaults(file).length === 2);
  check(
    "…and clears the messages an older version kept",
    (await p.evaluate(() => localStorage.getItem("list.reports.sent"))) === null,
  );
  const second = await p.browserContext().newPage();
  await second.goto(APP);
  await second.waitForFunction(() => document.body.innerText.includes("Oat milk"));
  await sleep(500);
  check("a second tab beside it is no crash", readFaults(file).length === 2, JSON.stringify(readFaults(file).at(-1)));
  await second.close();
  await p.bringToFront();
  await p.evaluate(() =>
    localStorage.setItem("list.alive", JSON.stringify({ at: Date.now(), doing: "", version: "x" })),
  );
  await p.reload();
  await until(s => s.includes("Oat milk"));
  await sleep(500);
  check("…nor is a mark that an older version left", readFaults(file).length === 2);
  await until(s => s.includes("Oat milk"));
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // or it notes what it does every 10 s
  const cdp = await p.createCDPSession(),
    crashed = new Promise(r => cdp.once("Inspector.targetCrashed", r));
  await cdp.send("Inspector.enable");
  void cdp.send("Page.crash").catch(() => {});
  await Promise.race([crashed, sleep(5000)]);
  await p.reload();
  await until(s => s.includes("Oat milk"));
  f = await kept(3);
  check(
    "a page that crashes is noticed when the tab loads it again, with what it was doing",
    f.some(x => x.kind === "died" && /before list online/.test(x.doing)),
    JSON.stringify(f.at(-1)),
  );
  const told = path.join(dir, "told"),
    notify = path.join(dir, "notify");
  fs.writeFileSync(notify, `#!/bin/bash\nprintf '%s\\n' "$@" >> ${told}\n`, { mode: 0o755 });
  for (let i = 0; i < 2; i++)
    execFileSync("node", ["scripts/errors.ts", "--notify"], { env: { ...env, LIST_NOTIFY: notify } });
  const alert = fs.readFileSync(told, "utf8");
  check(
    "an alert says how many, once, and not what",
    alert.startsWith("7day Pantry: 3 new errors\n") && alert.split("\n").length === 3 && !/iterable|odd/.test(alert),
    alert,
  );
  await press("More", ".bottombar button");
  await p.waitForSelector(".menu-item");
  await press("Settings", ".menu-item");
  await until(s => s.includes("Send error reports"));
  await p.evaluate(() =>
    (
      [...document.querySelectorAll("[aria-label='Send error reports'] button")].find(
        b => b.textContent === "Off",
      ) as HTMLElement
    ).click(),
  );
  await p.evaluate(() =>
    dispatchEvent(new ErrorEvent("error", { message: "after no", filename: `${location.origin}/assets/index.js` })),
  );
  await sleep(700);
  check(
    "turned off in Settings, nothing more is sent or kept",
    readFaults(file).length === 3 && (await p.evaluate(() => localStorage.getItem("list.reports.waiting"))) === null,
  );
  const q = await browser.newPage();
  await q.goto(new URL("/licenses", p.url()).href);
  await audit(q, "accessibility of the licenses", check);
} finally {
  await browser.close();
  gw.kill();
  fs.rmSync(dist, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
