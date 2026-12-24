// When the app says it has no connection: only once an attempt to connect has failed, never while the first
// tries are under way. The page's WebSockets are dropped, refused or left without an answer, as phones and stores do.
//   npm run test:connection      (needs npm run dev)
import { canStart, later } from "./phones.ts";
import net from "node:net";
import puppeteer from "puppeteer-core";

const APP = "http://127.0.0.1:4280";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const silent = net
  .createServer(() => {
    /* takes the call and says nothing, as a dead zone does */
  })
  .listen(4298, "127.0.0.1");
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const p = await browser.newPage();
await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true });
// net: "" is the real server, "refuse" a closed port, "silent" one that never answers. Everything the screen says about
// the connection is written down with its time.
await p.evaluateOnNewDocument(`(() => {
  window.__ws = []; window.__said = []; const Real = window.WebSocket;
  window.WebSocket = class extends Real { constructor(u, q) { const ours = /\\/v1\\/database/.test(String(u)), net = ours && sessionStorage.getItem("net"); super(net === "refuse" ? "ws://127.0.0.1:4299" : net === "silent" ? "ws://127.0.0.1:4298" : u, q); if (ours) window.__ws.push(this); } };
  const note = () => { const s = document.querySelector("p.state")?.textContent ?? "", d = document.querySelector(".conn")?.className ?? "", l = window.__said[window.__said.length - 1]; if (!l || l.s !== s || l.d !== d) window.__said.push({ t: Math.round(performance.now()), s, d }); };
  new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
})()`);
type Said = { t: number; s: string; d: string };
const said = () => p.evaluate("window.__said") as Promise<Said[]>,
  now = () => p.evaluate("Math.round(performance.now())") as Promise<number>;
const text = () => p.evaluate(() => document.body.innerText);
const until = async (f: (s: string) => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text())) return true;
    await sleep(60);
  }
  return false;
};
const press = (l: string, sel = "button") =>
  p.evaluate(
    (l, sel) => {
      const b = [...document.querySelectorAll<HTMLElement>(sel)]
        .filter(b => b.textContent?.trim() === l || b.getAttribute("aria-label") === l)
        .pop();
      b?.click();
      return !!b;
    },
    l,
    sel,
  );
const net_ = (v: string) => p.evaluate(v => sessionStorage.setItem("net", v), v);
const drop = async () => {
  const n = await p.evaluate(
    "(() => { const open = window.__ws.filter(w => w.readyState < 2); open.forEach(w => w.close()); return open.length; })()",
  );
  if (!n) check("there is a connection to drop", false);
};
const dot = () => p.$eval(".conn", e => e.className);
const online = async (ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (/ok/.test(await dot().catch(() => ""))) return true;
    await sleep(60);
  }
  return false;
};

await p.goto(APP);
await until(s => s.includes("New household"));
await p.type("input[autocomplete=given-name]", "Ann");
await canStart(p);
await press("Start a new household");
await later(p);
await until(s => s.includes("Groceries"));
await p.type("input[aria-label='Add an item']", "Milk");
await p.keyboard.press("Enter");
await sleep(600);

await p.reload();
await online();
await sleep(300);
check(
  "opening the app says nothing about the connection while it connects",
  (await said()).every(x => !x.s),
  JSON.stringify(await said()),
);

let t0 = await now();
await drop();
await sleep(150);
check("a dropped connection shows on the dot alone", /busy/.test(await dot()), await dot());
await p.type("input[aria-label='Add an item']", "Eggs");
await p.keyboard.press("Enter");
check("…it comes back by itself", await online());
check(
  "…and nothing ever said Offline",
  (await said()).filter(x => x.t >= t0).every(x => !x.s),
  JSON.stringify((await said()).filter(x => x.t >= t0)),
);

await press("Shop", ".bottombar button");
await p.waitForSelector(".tripbar");
await p.evaluate(() => (document.querySelector("section.group li.row:not(.done) .check") as HTMLElement).click());
await until(s => s.includes("Done shopping"));
await sleep(600);
await drop();
await press("Done shopping");
const seen: string[] = [];
for (let i = 0; i < 200; i++) {
  const s = await p.$eval(".sheet", e => (e as HTMLElement).innerText).catch(() => "");
  if (/No connection/.test(s)) seen.push("No connection");
  if (/List is up to date/.test(s)) {
    seen.push("ok");
    break;
  }
  await sleep(50);
}
check("Done shopping just after a drop waits for the new connection", seen.join() === "ok", seen.slice(0, 3).join());
await press("Keep shopping");
await sleep(200);

await net_("refuse");
t0 = await now();
await drop();
await sleep(2500);
check(
  "refused at first, still only the dot",
  /busy/.test(await dot()) && (await said()).filter(x => x.t >= t0).every(x => !x.s),
  JSON.stringify((await said()).filter(x => x.t >= t0)),
);
check("once attempts keep failing, it says Offline", await until(s => /Offline\. Last synced/.test(s), 9000));
const first = (await said()).find(x => x.t >= t0 && x.s)!;
check("…no sooner than 4 seconds after the loss", !!first && first.t - t0 >= 3900, `${first?.t - t0} ms`);
await sleep(3500);
const flips = (await said()).filter(x => x.t > first.t);
check(
  "…and stays so through the next tries, without flickering",
  flips.every(x => /^Offline/.test(x.s) && /off/.test(x.d)),
  JSON.stringify(flips),
);
await press("Done shopping");
check("Done shopping says it at once then", await until(s => s.includes("No connection."), 800));
await press("Retry");
check(
  "…Retry tries again before it says so",
  (await until(s => s.includes("Checking…"), 600)) && (await until(s => s.includes("No connection."), 9000)),
);
await net_("");
check(
  "…and the check mends itself when the connection is back",
  await until(s => s.includes("List is up to date."), 15000),
);
await press("Keep shopping");
await sleep(200);
check("…the Offline line gone", (await online()) && !(await p.$("p.state")));

await net_("silent");
t0 = await now();
await drop();
check("a server that never answers is Offline too", await until(s => /Offline\./.test(s), 14000));
const quiet = (await said()).find(x => x.t >= t0 && x.s)!;
check(
  "…after about 8 seconds of trying",
  !!quiet && quiet.t - t0 > 7000 && quiet.t - t0 < 13000,
  `${quiet?.t - t0} ms`,
);
await net_("");
check("…and it still recovers", await online(25000));

// A phone that slept offline: what failed while it was away is not said on coming back
await net_("refuse");
await drop();
await until(s => /Offline\./.test(s), 12000);
const show = (v: string) =>
  p.evaluate(v => {
    Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, v);
await show("hidden");
await sleep(3300);
await net_("");
t0 = await now();
await show("visible");
check(
  "back in front, it connects without saying Offline again",
  (await online(8000)) && (await said()).filter(x => x.t > t0 + 60).every(x => !x.s),
  JSON.stringify((await said()).filter(x => x.t >= t0)),
);

await browser.close();
silent.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
