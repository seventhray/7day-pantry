// A server of somebody's own, as npm start runs it with nothing set: the app works, what the server doesn't have isn't
// shown, and what was saved is there after a restart. Starts everything itself, in a temporary folder.
//   npm run test:own
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const PORT = 4288,
  URL0 = `http://localhost:${PORT}`,
  DIST = "web/dist-test-own",
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-own-"));
process.env.LIST_APP = URL0;
const { add, begin, check, done, menu, phone, root, sleep, tap, text, until } = await import("./household.ts");
execFileSync("bin/stdb", ["build", "--module-path", "server"], { cwd: root, stdio: "ignore" });
execFileSync("npx", ["vite", "build", "--outDir", "../" + DIST, "--emptyOutDir"], {
  cwd: path.join(root, "web"),
  stdio: "ignore",
});

const kept = path.join(dir, "kept here"); // with a space, as people have
const env: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("LIST_"))),
  LIST_FOLDER: kept,
  LIST_PRODUCTS: path.join(kept, "products"), // none, also on a computer that has them
  LIST_PORT: String(PORT),
  LIST_DB_PORT: "3044",
  LIST_DIST: DIST,
};
let server: ChildProcess | undefined;
process.on("exit", () => {
  server?.kill("SIGTERM");
  fs.rmSync(dir, { recursive: true, force: true });
});
/** Started: true. Ended by itself instead: what it said. */
async function start(more: NodeJS.ProcessEnv = {}): Promise<true | string> {
  let said = "";
  const s = (server = spawn(process.execPath, ["scripts/start.ts"], { cwd: root, env: { ...env, ...more } }));
  s.stdout!.on("data", d => {
    said += d;
  });
  s.stderr!.on("data", d => {
    said += d;
  });
  for (let i = 0; i < 200; i++) {
    if (s.exitCode !== null) return `${s.exitCode}: ${said}`;
    if (
      await fetch(URL0).then(
        r => r.ok,
        () => false,
      )
    )
      return true;
    await sleep(100);
  }
  return `no answer: ${said}`;
}
const stop = () =>
  new Promise<void>(ok => {
    server!.once("exit", () => ok());
    server!.kill("SIGTERM");
  });
const gone = async (port: number) =>
  !(await fetch(`http://127.0.0.1:${port}/`).then(
    () => true,
    () => false,
  ));

{
  const up = await start();
  check("the server starts with nothing set", up === true, up);
}
const page = await fetch(URL0).then(r => r.text()),
  privacy = await fetch(`${URL0}/privacy`).then(r => r.text());
check(
  "its page names what it doesn't have",
  page.includes('<meta name="without" content="search pictures names numbers looked receipts android">'),
  page.slice(0, 300),
);
check(
  "the privacy page is the general one",
  privacy.includes("What the server knows") && !/viiono|7daypantry\.com|Cloudflare|Proton/.test(privacy + page),
);
check("a search it can't do is refused", (await fetch(`${URL0}/api/products?kind=walmart&q=milk`)).status === 404);
const at = (host: string) =>
  new Promise<number>((ok, no) =>
    http
      .get({ host: "127.0.0.1", port: PORT, path: "/", headers: { host, "x-forwarded-proto": "http" } }, r => {
        r.resume();
        ok(r.statusCode!);
      })
      .on("error", no),
  );
check(
  "nobody is sent to another address",
  (await Promise.all(["pantry.example", "www.7daypantry.com", "7daypantry.com"].map(at))).every(c => c === 200),
);

const ann = await phone("Ann");
await begin(ann, "Ann");
await add(ann, "Milk");
check(
  "a household starts, and takes an item",
  await until(ann, s => s.includes("Milk") && /dairy & eggs/i.test(s)),
  await text(ann),
);
check("receipts are offered: the device reads them", /Scan receipt/.test(await text(ann)));
await ann.click("button[aria-label='Add a store']");
await ann.waitForSelector("input[aria-label='Store name']");
await ann.type("input[aria-label='Store name']", "Walmart");
await sleep(150);
await ann.evaluate(() => (document.querySelector("[aria-label=Suggestions] button") as HTMLElement).click());
await until(ann, s => s.includes("Added Walmart."));
await tap(ann, "Done");
await tap(ann, "Edit Milk");
if (await until(ann, s => s.includes("Buy at"), 3000)) {
  await tap(ann, "Show Walmart");
  await ann.waitForSelector(".storeopt");
  const buttons = await ann.$$eval(".storeopt button, .storeopt a", bs => bs.map(b => b.textContent?.trim()));
  check(
    "a store has Search and Paste link, and no Find",
    buttons.includes("Search") && buttons.includes("Paste link") && !buttons.includes("Find"),
    buttons.join(),
  );
  await tap(ann, "Done");
} else check("an item opens", false, await text(ann));
await menu(ann, "Import and Sort");
check(
  "imports don't offer photos",
  (await until(ann, s => s.includes("From a link, text or a file"))) && !/photo/i.test(await text(ann)),
  await text(ann),
);
await ann.evaluate(() =>
  (
    [...document.querySelectorAll(".menu-item")].find(
      b => b.querySelector("b")?.textContent === "Import recipes",
    ) as HTMLElement
  ).click(),
);
await ann.waitForSelector("textarea");
const picture = path.join(dir, "list.png");
fs.copyFileSync(path.join(root, "web/public/icon-180.png"), picture);
check(
  "…nor does the page",
  !/photo|screenshot/i.test(await text(ann)) && (await ann.$$("input[type=file]")).length === 1,
  await text(ann),
);
await (await ann.$("input[type=file]"))!.uploadFile(picture);
check(
  "a picture picked as a file is turned down",
  await until(ann, s => s.includes("This server can't read pictures.")),
  await text(ann),
);
await ann.goto(URL0);
await until(ann, s => s.includes("Milk"));

await stop();
check("stopped, nothing is left running", (await gone(PORT)) && (await gone(3044)));
await add(ann, "Bread");
{
  const up = await start();
  check("it starts again", up === true, up);
}
await ann.reload();
check(
  "what was saved is there, with what was added meanwhile",
  await until(ann, s => s.includes("Milk") && s.includes("Bread")),
  await text(ann),
);
await stop();
const part = (name: string) => path.join(kept, name),
  away = (name: string) => path.join(dir, `away-${name}`),
  nothingRuns = async () => (await gone(PORT)) && (await gone(3044));
/** It doesn't start, says why, and leaves nothing running. */
async function refused(name: string, says: string, also = () => true) {
  const up = await start();
  check(name, typeof up === "string" && up.startsWith(`1: ${says}`) && also() && (await nothingRuns()), up);
}
fs.renameSync(part("db"), away("db"));
await refused(
  "with its database gone it doesn't start with an empty one",
  "The database is missing",
  () => !fs.existsSync(part("db")),
);
fs.mkdirSync(part("db"));
await refused(
  "…nor with an empty folder in its place",
  "The database is missing",
  () => !fs.readdirSync(part("db")).length,
);
fs.mkdirSync(part("db/replicas/1"), { recursive: true });
await refused("…nor with what is left of one", "The database in ");
fs.rmSync(part("db"), { recursive: true });
fs.renameSync(away("db"), part("db"));

fs.renameSync(part("keys"), away("keys"));
await refused(
  "without its keys it doesn't make new ones",
  "The server's keys are missing",
  () => !fs.existsSync(part("keys")),
);
fs.renameSync(away("keys"), part("keys"));
{
  const owner = part("keys/cli.toml"),
    was = fs.readFileSync(owner, "utf8");
  fs.writeFileSync(owner, 'spacetimedb_token = "not this one"\n');
  await refused("when the database turns the app down, nothing is left running", "The database refused");
  fs.writeFileSync(owner, was);
}
{
  // Stopped in the middle of the very first start, and started again
  const more = { LIST_FOLDER: path.join(dir, "another") },
    first = start(more);
  while (await gone(3044)) await sleep(20);
  await stop();
  await first;
  check("stopped while it starts, nothing is left running", await nothingRuns());
  const up = await start(more);
  check("…and the next start goes through", up === true, up);
  await stop();
}
{
  const up = await start({ LIST_USAGE_FROM: "2026-12-01", LIST_USAGE_PORT: "4270" });
  check("…and with the database back it does", up === true, up);
  let usage = "";
  for (let i = 0; i < 50 && !usage; i++) {
    usage = await fetch("http://127.0.0.1:4270").then(
      r => r.text(),
      () => "",
    );
    if (!usage) await sleep(100);
  }
  check("a page with how many use it, where that is set", usage.includes('>Households</h2><p class="big">1<'), usage);
  check(
    "…which the app is told of",
    (await fetch(URL0).then(r => r.text())).includes('<meta name="usage-from" content="2026-12-01">'),
  );
}
await ann.reload();
check(
  "…with everything",
  await until(ann, s => s.includes("Milk") && s.includes("Bread") && !/offline|connect/i.test(s)),
  await text(ann),
);
await stop();
fs.rmSync(path.join(root, DIST), { recursive: true, force: true });
await done();
