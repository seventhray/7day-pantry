// The confinement of the live services (deploy/shopping-gateway.service, shopping-stdb.service, shopping-tunnel.service).
// The gateway and a database are started under those files' own rules and do their work, and a program in the place of any
// of the three finds nothing else. The tunnel's own program is not needed: only what one in its place sees is tried.
//   npm run test:confined      needs npm run dev, and systemd 257 or newer
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url))),
  home = os.homedir(),
  dir = fs.mkdtempSync(path.join(home, ".cache/list-confined-")), // under the home folder, which the gateway doesn't see
  PORT = 4286,
  USAGE_PORT = 4271,
  APP = `http://127.0.0.1:${PORT}`,
  UNIT = `list-confined-${process.pid}`,
  DB = `list-confined-db-${process.pid}`,
  USAGE = `list-confined-usage-${process.pid}`,
  DB_PORT = 3018;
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
  token = path.join(dir, "cli.toml");
fs.mkdirSync(reports);
fs.copyFileSync(path.join(root, ".tools/spacetimedb/config/cli.toml"), token); // the development database's owner
fs.writeFileSync(path.join(dir, "secret"), "not for the gateway");
function rulesOf(unit: string, folders: [string, string][]) {
  const text = fs.readFileSync(path.join(root, "deploy", unit), "utf8"),
    service = text.slice(text.indexOf("[Service]"), text.indexOf("[Install]")).split("\n");
  const rules = service
    .filter(
      l => /^[A-Z]\w*=/.test(l) && !/^(Type|WorkingDirectory|EnvironmentFile|ExecStart|Restart|RestartSec)=/.test(l),
    )
    .map(l => folders.reduce((s, [there, here]) => s.replaceAll(there, here), l));
  check(
    `every folder in ${unit} is known here`,
    !rules.some(r => r.includes("%")),
    rules.filter(r => r.includes("%")).join(),
  );
  return rules.flatMap(r => ["-p", r]);
}
/** What a unit starts its program through. systemd 257 kills the first process of a PID list of its own at once. */
function through(unit: string) {
  const bash = /^ExecStart=(\/bin\/bash) (-c) '([^']+)' \S/m.exec(
    fs.readFileSync(path.join(root, "deploy", unit), "utf8"),
  );
  check(`${unit} starts its program through bash, so that a stop waits for it`, !!bash);
  return bash ? bash.slice(1) : [];
}
const confined = rulesOf("shopping-gateway.service", [
  ["%h/Projects/shopping-list", root],
  ["%h/.local/share/spacetimedb/config/cli.toml", token],
  ["%h/.local/state/shopping-list", dir],
]);

const letters = (n: number) =>
  Array.from(crypto.randomBytes(n), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");

/** What a program sees that runs where the gateway does. */
function inside(code: string, rules = confined, at = root): any {
  const r = spawnSync(
    "systemd-run",
    [
      "--user",
      "--quiet",
      "--pipe",
      "--wait",
      "--collect",
      ...rules,
      `--working-directory=${at}`,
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
  LIST_USAGE_FROM: "2026-12-01",
  LIST_OWNER_TOKEN_FILE: token,
};
process.on("exit", () => {
  spawnSync("systemctl", ["--user", "stop", UNIT, DB, USAGE], { stdio: "ignore" });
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
  check("…and beside those nothing", seen.beside?.sort().join() === "cli.toml,reports", say);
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
  ...through("shopping-gateway.service"),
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

{
  // The usage page, under its own file's rules
  const usage = path.join(dir, "usage"),
    port = USAGE_PORT,
    unit = "shopping-usage.service",
    rules = rulesOf(unit, [
      ["%h/Projects/shopping-list", root],
      ["%h/.local/share/spacetimedb/config/cli.toml", token],
      ["%h/.local/state/shopping-list", dir],
    ]);
  fs.mkdirSync(usage, { mode: 0o700 });
  execFileSync("systemd-run", [
    "--user",
    "--quiet",
    "--collect",
    `--unit=${USAGE}`,
    ...rules,
    `--working-directory=${root}`,
    ...Object.entries({ ...env, LIST_USAGE_DIR: usage, LIST_USAGE_FROM: "2026-12-01", LIST_USAGE_HOST: "lo" }).map(
      ([k, v]) => `--setenv=${k}=${v}`,
    ),
    `--setenv=LIST_USAGE_PORT=${port}`,
    ...through(unit),
    process.execPath,
    "scripts/usage.ts",
    "--serve",
  ]);
  const ask = (host: string) =>
    new Promise<string>(done =>
      http
        .get({ host: "127.0.0.1", port, headers: { host } }, r => {
          let s = `${r.statusCode} `;
          r.on("data", d => (s += d)).on("end", () => done(s));
        })
        .on("error", () => done("")),
    );
  let said = "";
  for (let i = 0; i < 50 && !said; i++) if (!(said = await ask(`127.0.0.1:${port}`))) await sleep(100);
  check("the usage page counts the households", /^200 .*Households<\/h2><p class="big">[1-9]/s.test(said), said);
  const file = path.join(usage, "days.json");
  check("…saves the day's totals for its owner alone", (fs.statSync(file).mode & 0o77) === 0 && JSON.parse(fs.readFileSync(file, "utf8")).length === 1); // prettier-ignore
  // The gateway's count, and the computer's own: the second look at that comes after 4 seconds
  let kept: any;
  for (let i = 0; i < 40 && !(kept?.computer && kept.work); i++) {
    await sleep(250);
    await ask(`127.0.0.1:${port}`);
    kept = JSON.parse(fs.readFileSync(file, "utf8"))[0];
  }
  check("…has what the gateway did, and how hard the computer works", kept?.work?.sent > 0 && kept.computer?.cpu > 0 && kept.computer.own >= 0, JSON.stringify(kept)); // prettier-ignore
  const card = spawnSync("nvidia-smi", ["-L"]).status === 0;
  check("…and the graphics card, where there is one", !card || kept?.computer?.gpuSeconds > 0, JSON.stringify(kept));
  // The price of electricity, typed on the page
  const price = async (origin: string) =>
      (await fetch(`http://127.0.0.1:${port}/prices`, { method: "POST", redirect: "manual", headers: { origin }, body: new URLSearchParams({ price: "0.41", monthly: "3" }) })).status, // prettier-ignore
    costs = () => fetch(`http://127.0.0.1:${port}/?view=server`).then(r => r.text());
  check("the page starts with a usual price", (await costs()).includes('value="0.3"'));
  check("…another site can't change it", (await price("https://example.com")) === 403 && (await costs()).includes('value="0.3"')); // prettier-ignore
  check("…the page can", (await price(`http://127.0.0.1:${port}`)) === 303 && /value="0.41"[^]*value="3"/.test(await costs())); // prettier-ignore
  check("…and doesn't answer to another site's name", (await ask("example.com")).startsWith("403"));
  spawnSync("systemctl", ["--user", "stop", USAGE], { stdio: "ignore" });
}

// What a program sees of the folders the other two have: names it finds, and what it may write.
const look = (folders: string[], write: string[]) => `
  const fs = require("fs"), os = require("os");
  const ls = d => { try { return fs.readdirSync(d).sort().join() } catch (e) { return e.code } };
  const can = d => { try { fs.writeFileSync(d + "/try", ""); fs.rmSync(d + "/try"); return true } catch (e) { return e.code } };
  console.log(JSON.stringify({
    seen: ${JSON.stringify(folders)}.map(ls), write: ${JSON.stringify(write)}.map(can), git: ls(${JSON.stringify(path.join(root, ".git"))}),
    session: ls("/run/user/${process.getuid!()}"), processes: ls("/proc").split(",").filter(n => /^[0-9]+$/.test(n)).length,
  }))`;

{
  const keys = path.join(dir, "keys"),
    data = path.join(dir, "data"),
    LIVE = "/mnt/fast/shopping-list/stdb", // where the file has the data, on this computer too
    bin = path.join(root, ".tools/spacetimedb/bin"),
    from = path.join(root, ".tools/spacetimedb/config");
  for (const d of [keys, data]) fs.mkdirSync(d);
  for (const f of ["id_ecdsa", "id_ecdsa.pub", "cli.toml"]) fs.copyFileSync(path.join(from, f), path.join(keys, f));
  const rules = rulesOf("shopping-stdb.service", [
    ["%h/.local/share/spacetimedb/bin", bin],
    ["%h/.local/share/spacetimedb/config", keys],
    [`BindPaths=${LIVE}`, `BindPaths=${data}:${LIVE}`],
  ]);
  const seen = inside(look([keys, dir, "/mnt", "/mnt/fast"], [LIVE, keys, bin]), rules, "/"),
    say = JSON.stringify(seen);
  check("the database sees its keys, without the owner's sign-in", seen.seen?.[0] === "id_ecdsa,id_ecdsa.pub", say);
  check(
    "…its data, and nothing beside either",
    seen.seen?.slice(1).join(" ") === "keys fast shopping-list" && seen.git === "ENOENT",
    say,
  );
  check("…and writes its data alone", seen.write?.join() === "true,EROFS,EROFS", say);
  check("…no session and no other programs", seen.session === "ENOENT" && seen.processes < 8, say);

  const url = `http://127.0.0.1:${DB_PORT}`,
    owner = /spacetimedb_token = "([^"]+)"/.exec(fs.readFileSync(path.join(keys, "cli.toml"), "utf8"))![1]!,
    headers = { authorization: `Bearer ${owner}`, connection: "close" };
  const bash = through("shopping-stdb.service");
  through("shopping-tunnel.service");
  const start = async () => {
    execFileSync("systemd-run", [
      "--user",
      "--quiet",
      "--collect",
      `--unit=${DB}`,
      ...rules,
      ...bash,
      path.join(fs.realpathSync(path.join(bin, "current")), "spacetimedb-standalone"),
      ...["start", "--listen-addr", `127.0.0.1:${DB_PORT}`, "--data-dir", LIVE, "--jwt-key-dir", keys],
    ]);
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(`${url}/v1/ping`, { headers }).then(
          r => r.ok,
          () => false,
        )
      )
        return true;
      await sleep(50);
    }
    return false;
  };
  const stop = () => {
      const at = Date.now();
      spawnSync("systemctl", ["--user", "stop", DB], { stdio: "ignore" });
      return Date.now() - at;
    },
    dbLog = () =>
      spawnSync("journalctl", ["--user", "-u", DB, "-n", "20", "--no-pager", "-o", "cat"], { encoding: "utf8" }).stdout,
    sql = (q: string) =>
      fetch(`${url}/v1/database/confined/sql`, { method: "POST", headers, body: q }).then(async r => {
        if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
        return (await r.json()) as { rows: unknown[][] }[];
      });
  check("a database starts under the same rules", await start(), dbLog());
  const put = await fetch(`${url}/v1/database/confined?host_type=Js`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/javascript" },
    body: fs.readFileSync(path.join(root, "server/dist/bundle.js")),
  });
  check("…and takes the app's module", put.ok, `${put.status} ${await put.text()} ${dbLog()}`);
  // Devices hold a connection open, and changes come in until the last moment: the nightly copy stops it amid those.
  const socket = new WebSocket(`${url.replace("http", "ws")}/v1/database/confined/subscribe`, "v1.json.spacetimedb"),
    open = await new Promise<boolean>(r => {
      socket.onopen = () => r(true);
      socket.onerror = () => r(false);
    });
  let day = 0,
    on = true;
  const confirmed: number[] = [];
  const writers = Array.from({ length: 4 }, async () => {
    while (on) {
      const d = ++day;
      try {
        await sql(`INSERT INTO home_day (day, homes) VALUES (${d}, 1)`);
        confirmed.push(d);
      } catch {
        return;
      }
    }
  });
  await sleep(600);
  const ms = stop();
  on = false;
  await Promise.all(writers);
  check("it stops at once, with a device connected", open && ms < 5000, `connected: ${open}, ${ms} ms`);
  check("…by itself, not killed", !/SIGKILL|status=9|Failed with/.test(dbLog()), dbLog());
  const again = await start(),
    there = new Set(
      (await sql("SELECT day FROM home_day").catch(() => [{ rows: [] }]))[0]!.rows.map(r => Number(r[0])),
    );
  check(
    "after a stop amid changes, all it had confirmed is there",
    again && confirmed.length > 20 && confirmed.every(d => there.has(d)),
    `${confirmed.length} confirmed, ${there.size} there ${dbLog()}`,
  );
  stop();
}

{
  const cloud = path.join(dir, "cloudflared"),
    set = path.join(dir, "deploy");
  for (const d of [cloud, set]) fs.mkdirSync(d);
  for (const f of ["cert.pem", "0-1-2.json", "3-4-5.json"]) fs.writeFileSync(path.join(cloud, f), f, { mode: 0o400 });
  fs.symlinkSync("0-1-2.json", path.join(cloud, "7day-pantry.json"));
  for (const f of ["shopping.yml", "live.env"]) fs.writeFileSync(path.join(set, f), "");
  const rules = rulesOf("shopping-tunnel.service", [
    ["%h/Projects/shopping-list/deploy", set],
    ["%h/.cloudflared", cloud],
  ]);
  const seen = inside(look([cloud, set, dir], [cloud, set, "/etc"]), rules, "/"),
    say = JSON.stringify(seen);
  check(
    "the tunnel sees its settings and its own key alone",
    seen.seen?.join(" ") === "7day-pantry.json shopping.yml cloudflared,deploy",
    say,
  );
  check(
    "…writes nothing, and sees no session and no other programs",
    seen.write?.every((w: unknown) => w !== true) && seen.session === "ENOENT" && seen.processes < 8,
    say,
  );
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
