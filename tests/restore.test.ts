// The weekly test of a backup (scripts/restore-test.sh), on a made-up one: a copy that is whole passes, as a server
// takes only encrypted households, and one that isn't fails with the reason. Servers and folders of its own.
//   npm run test:restore
import { fileURLToPath } from "node:url";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOLS } from "../gateway/settings.ts";

const root = fileURLToPath(new URL("..", import.meta.url)),
  URL0 = "http://127.0.0.1:3048",
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-restore-")),
  home = path.join(dir, "home"),
  tools = path.join(home, ".local/share/spacetimedb"),
  data = path.join(dir, "stdb"),
  backups = path.join(dir, "backups");
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra.slice(-900) : ""}`);
};
const sleep = (n: number) => new Promise(r => setTimeout(r, n)),
  up = () =>
    fetch(`${URL0}/v1/ping`).then(
      r => r.ok,
      () => false,
    );
/** Something done on the made-up live server, which is stopped again after it. */
async function served(what: () => void) {
  const p = spawn(
    path.join(TOOLS, "bin/current/spacetimedb-standalone"),
    ["start", "--listen-addr", URL0.slice(7), "--data-dir", data, "--jwt-key-dir", path.join(tools, "config")],
    { stdio: "ignore" },
  );
  try {
    for (let i = 0; i < 100 && !(await up()); i++) await sleep(100);
    what();
  } finally {
    p.kill("SIGINT");
    for (let i = 0; i < 100 && p.exitCode === null && p.signalCode === null; i++) await sleep(50);
  }
}
const stdb = (...args: string[]) => execFileSync("bin/stdb", args, { cwd: root, stdio: "ignore" }),
  tryIt = () =>
    execFileSync("node", ["--import", "tsx", "--import", "./tests/with-rules.mjs", "scripts/restore-try.ts", URL0], {
      cwd: root,
    }),
  copy = (name: string, ...what: string[]) => {
    const to = path.join(backups, `shopping-${name}.tar.zst`);
    execFileSync("tar", ["-C", "/", "--zstd", "-cf", to, ...what.map(x => x.slice(1))]);
    return to;
  },
  restore = (file: string) => {
    const r = spawnSync("scripts/restore-test.sh", [file], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, HOME: home, LIST_DATA: data, LIST_BACKUP_DIR: backups, LIST_NO_UNITS: "1" },
    });
    return { code: r.status, said: r.stdout + r.stderr };
  };
try {
  fs.mkdirSync(tools, { recursive: true });
  fs.mkdirSync(backups);
  fs.symlinkSync(path.join(TOOLS, "bin"), path.join(tools, "bin"));
  fs.cpSync(path.join(TOOLS, "config"), path.join(tools, "config"), { recursive: true });
  const keys = path.join(tools, "config");
  await served(() => {
    stdb("publish", "--server", URL0, "--module-path", "server", "-y", "shopping");
    tryIt();
  });
  let r = restore(copy("whole", data, keys));
  check(
    "a whole copy passes: its rows are there, and it takes a new encrypted household",
    r.code === 0 &&
      /sealed_home: 1 restored/.test(r.said) &&
      /read back by a second device/.test(r.said) &&
      /restore test passed/.test(r.said),
    r.said,
  );
  r = restore(copy("no-keys", data));
  check(
    "one without the keys fails, and says so",
    r.code !== 0 && /signing keys are not in the copy/.test(r.said),
    r.said,
  );
  await served(() =>
    stdb("sql", "-s", URL0, "shopping", "INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, false, 0)"),
  );
  r = restore(copy("refuses", data, keys));
  check(
    "one whose server takes no change fails, with the server's reason",
    r.code !== 0 && /no new households can be created today/.test(r.said) && /it refuses a change/.test(r.said),
    r.said,
  );
  check(
    "nothing is left behind",
    fs.readdirSync(backups).every(f => f.endsWith(".tar.zst")),
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
