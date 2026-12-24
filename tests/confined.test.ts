// The live gateway's confinement (deploy/shopping-gateway.service), tried with the gateway itself: started under that
// file's own rules against the development database, it does its work, and a program in its place finds nothing else.
//   npm run test:confined      needs npm run dev, and systemd 257 or newer
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url))),
  home = os.homedir(),
  dir = fs.mkdtempSync(path.join(home, ".cache/list-confined-")), // under the home folder, which the gateway doesn't see
  PORT = 4286,
  APP = `http://127.0.0.1:${PORT}`,
  UNIT = `list-confined-${process.pid}`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + String(extra).slice(0, 600) + ")" : ""}`);
};
const version = Number(
  /\d+/.exec(spawnSync("systemctl", ["--user", "--version"], { encoding: "utf8" }).stdout ?? "")?.[0],
);
if (!(version >= 257)) {
  console.log(`skipped: this needs systemd 257 or newer, for ${version || "none"} here\n\n0 passed, 0 failed`);
  process.exit(0);
}

// The rules as the file has them. Only the folders are this computer's: the state in a folder of the test's own.
const reports = path.join(dir, "reports"),
  token = path.join(dir, "cli.toml"),
  models = path.join(dir, "ocr-models");
for (const d of [reports, models]) fs.mkdirSync(d);
fs.copyFileSync(path.join(root, ".tools/spacetimedb/config/cli.toml"), token); // the development database's owner
fs.writeFileSync(path.join(dir, "secret"), "not for the gateway");
const text = fs.readFileSync(path.join(root, "deploy/shopping-gateway.service"), "utf8"),
  service = text.slice(text.indexOf("[Service]"), text.indexOf("[Install]")).split("\n");
const rules = service
  .filter(
    l => /^[A-Z]\w*=/.test(l) && !/^(Type|WorkingDirectory|EnvironmentFile|ExecStart|Restart|RestartSec)=/.test(l),
  )
  .map(l =>
    l
      .replaceAll("%h/Projects/shopping-list", root)
      .replaceAll("%h/.local/share/spacetimedb/config/cli.toml", token)
      .replaceAll("%h/.local/state/shopping-list", dir),
  );
check(
  "every folder in the file is known here",
  !rules.some(r => r.includes("%")),
  rules.filter(r => r.includes("%")).join(),
);
const confined = rules.flatMap(r => ["-p", r]);

const letters = (n: number) =>
  Array.from(crypto.randomBytes(n), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");

/** What a program sees that runs where the gateway does. */
function inside(code: string): any {
  const r = spawnSync(
    "systemd-run",
    [
      "--user",
      "--quiet",
      "--pipe",
      "--wait",
      "--collect",
      ...confined,
      `--working-directory=${root}`,
      process.execPath,
      "-e",
      code,
    ],
    { encoding: "utf8" },
  );
  try {
    return JSON.parse(r.stdout);
  } catch {
    return `${r.stdout} ${r.stderr}`;
  }
}
const env = {
  LIST_PORT: String(PORT),
  LIST_DB: "shopping-dev",
  LIST_STDB: "http://127.0.0.1:3011",
  LIST_ERRORS: path.join(reports, "errors.json"),
  LIST_OWNER_TOKEN_FILE: token,
  LIST_MODELS: models,
};
process.on("exit", () => {
  spawnSync("systemctl", ["--user", "stop", UNIT], { stdio: "ignore" });
  fs.rmSync(dir, { recursive: true, force: true });
});

{
  const seen = inside(`
    const fs = require("fs"), os = require("os"), cp = require("child_process");
    const ls = d => { try { return fs.readdirSync(d) } catch (e) { return e.code } };
    const can = f => { try { f(); return true } catch (e) { return e.code } };
    console.log(JSON.stringify({
      home: ls(os.homedir()), beside: ls(${JSON.stringify(dir)}), git: ls(${JSON.stringify(path.join(root, ".git"))}),
      session: ls("/run/user/${process.getuid!()}"), disks: ls("/mnt"), processes: ls("/proc").filter(n => /^[0-9]+$/.test(n)).length,
      project: can(() => fs.writeFileSync(${JSON.stringify(path.join(root, "confined-was-here"))}, "")),
      etc: can(() => fs.writeFileSync("/etc/confined-was-here", "")),
      reports: can(() => fs.writeFileSync(${JSON.stringify(path.join(reports, "try"))}, "")),
      signal: can(() => process.kill(${process.pid}, 0)),
      bus: cp.spawnSync("systemctl", ["--user", "is-system-running"], { encoding: "utf8" }).stdout?.trim(),
    }))`);
  const say = JSON.stringify(seen),
    top = path.relative(home, root).split(path.sep)[0];
  check(
    "of the home folder it sees the way to its own files",
    Array.isArray(seen.home) && seen.home.every((n: string) => [top, ".cache"].includes(n)),
    say,
  );
  check("…and beside those nothing", seen.beside?.sort().join() === "cli.toml,ocr-models,reports", say);
  check("no history, no other disks", ["EACCES", "EPERM"].includes(seen.git) && seen.disks?.length === 0, say);
  check(
    "not the session, so it can start nothing outside",
    seen.session === "ENOENT" && !/running|degraded/.test(seen.bus ?? ""),
    say,
  );
  check("no other programs, and it can't stop them", seen.processes < 8 && seen.signal === "ESRCH", say);
  check("it can write its reports", seen.reports === true, say);
  check("…and nothing else", seen.project === "EROFS" && seen.etc === "EROFS", say);
}

execFileSync("systemd-run", [
  "--user",
  "--quiet",
  "--collect",
  `--unit=${UNIT}`,
  ...confined,
  `--working-directory=${root}`,
  ...Object.entries(env).map(([k, v]) => `--setenv=${k}=${v}`),
  process.execPath,
  "gateway/main.ts",
]);
const log = () =>
  spawnSync("journalctl", ["--user", "-u", UNIT, "-n", "20", "--no-pager", "-o", "cat"], { encoding: "utf8" }).stdout;
let up = false;
for (let i = 0; i < 50 && !up; i++) {
  up = await fetch(`${APP}/api/none`).then(
    () => true,
    () => false,
  );
  if (!up) await sleep(100);
}
check("the gateway starts", up, log());
check(
  "an error report gets through",
  (await fetch(`${APP}/api/error`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "error", message: "Confined", stack: "", version: "none", phone: "test", at: "" }),
  }).then(r => r.status)) === 204 && /Confined/.test(fs.readFileSync(path.join(reports, "errors.json"), "utf8")),
  log(),
);
{
  // Something to import goes through the reader, a process of its own; whose it is, the database's owner reads.
  const db = "http://127.0.0.1:3011/v1",
    who = (await fetch(`${db}/identity`, { method: "POST" }).then(r => r.json())) as { token: string },
    authorization = `Bearer ${who.token}`;
  const made = await fetch(`${db}/database/shopping-dev/call/create_household`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(["Confined", "Ann", letters(16), letters(12)]),
  });
  const r = await fetch(`${APP}/api/import?type=text`, {
    method: "POST",
    headers: { authorization },
    body: "Pancakes\n\nIngredients\n2 cups flour\n1 egg\n\nDirections\nMix and fry.",
  });
  const said = await r.text();
  check(
    "it reads something to import",
    made.ok && r.status === 200 && /flour/.test(said),
    `${made.status} ${r.status} ${said} ${log()}`,
  );
}
{
  const at = Date.now();
  spawnSync("systemctl", ["--user", "stop", UNIT], { stdio: "ignore" });
  check("it stops at once when told to", Date.now() - at < 5000, `${Date.now() - at} ms`);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
