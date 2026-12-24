// What people delete leaves the database's files too, once a month (scripts/clean-history.sh): on a scratch server with
// made-up households.
//   npm run test:clean
import { fileURLToPath } from "node:url";
import { TOOLS } from "../gateway/settings.ts";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, wireOf, type Events } from "../shared/keeper.ts";
import { openDisk0 } from "./memory-disk.ts";
const root = fileURLToPath(new URL("..", import.meta.url)),
  S = TOOLS,
  keys = path.join(S, "config"),
  URL0 = "http://127.0.0.1:3047",
  DB = "shopping";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra.slice(0, 900) : ""}`);
};
const sleep = (n: number) => new Promise(r => setTimeout(r, n)),
  until = async (f: () => boolean, n = 10_000) => {
    const end = Date.now() + n;
    while (!f() && Date.now() < end) await sleep(25);
    return f();
  };
const uid = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-clean-")),
  data = path.join(dir, "stdb"),
  kids: ChildProcess[] = [];
const serve = async () => {
  const p = spawn(
    path.join(S, "bin/current/spacetimedb-standalone"),
    ["start", "--listen-addr", URL0.slice(7), "--data-dir", data, "--jwt-key-dir", keys],
    { stdio: "ignore" },
  );
  kids.push(p);
  for (
    let i = 0;
    i < 100 &&
    !(await fetch(`${URL0}/v1/ping`).then(
      r => r.ok,
      () => false,
    ));
    i++
  )
    await sleep(100);
  return p;
};
const stop = async (p: ChildProcess) => {
  p.kill();
  await until(() => p.exitCode !== null || p.signalCode !== null);
  await sleep(300);
};
const connect = async (token?: string, disk = openDisk0()) => {
  const {
    c,
    who,
    token: t,
  } = await new Promise<any>((res, rej) =>
    DbConnection.builder()
      .withUri(URL0.replace("http", "ws"))
      .withDatabaseName(DB)
      .withToken(token)
      .onConnect((c, id, token) => res({ c, who: id.toHexString(), token }))
      .onConnectError((_c, e) => rej(e))
      .build(),
  );
  await new Promise<void>(r =>
    c
      .subscriptionBuilder()
      .onApplied(() => r())
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  const x = {
    c,
    who,
    token: t as string,
    disk,
    k: undefined as unknown as Keeper,
    on: {
      changed() {},
      settled() {},
      tell() {},
      broke: (e: unknown) => console.log("      broke:", (e as Error)?.message ?? e),
    } as Events,
  };
  for (const tb of ["mySealed", "mySealedKey"])
    for (const w of ["onInsert", "onDelete", "onUpdate"]) c.db[tb][w]?.(() => setTimeout(() => void x.k?.sync(), 0));
  return x;
};
type Phone = Awaited<ReturnType<typeof connect>>;
const begin = async (name: string) => {
  const p = await connect();
  p.k = await Keeper.start(wireOf(p.c, p.who), p.disk, p.on, {
    name,
    label: `${name}'s made-up device`,
    home: "Home",
    listUid: uid(),
    currency: "USD",
    measures: "us",
  });
  p.k.attach(wireOf(p.c, p.who));
  await until(() => p.k.standing === "current");
  return p;
};
const add = async (p: Phone, name: string) => {
  const id = uid();
  await p.k.send(id, "addItemWithUnit", {
    changeId: id,
    clientAt: Date.now(),
    listUid: p.k.home.view("my_lists")[0]!.uid,
    itemUid: uid(),
    name,
    qty: 1,
    note: "",
    unit: "",
  });
};
const found = (d: string, words: Record<string, string | Buffer>) => {
  const all = fs
    .readdirSync(d, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile())
    .map(f => fs.readFileSync(path.join(f.parentPath, f.name)));
  return Object.entries(words)
    .filter(([, w]) => all.some(b => b.includes(w)))
    .map(([k]) => k);
};
const clean = (more: Record<string, string> = {}) =>
  spawnSync("scripts/clean-history.sh", {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      LIST_DATA: data,
      LIST_KEYS: keys,
      LIST_STDB_ROOT: S, // else the script takes the one in the home folder, as on the live server
      LIST_STATE: path.join(dir, "state"),
      LIST_NO_UNITS: "1",
      ...more,
    },
  });
try {
  fs.mkdirSync(data);
  let server = await serve();
  execFileSync("bin/stdb", ["publish", "--server", URL0, "--module-path", "server", "-y", DB], {
    cwd: root,
    stdio: "ignore",
  });
  const ann = await begin("Ann"),
    gus = await begin("Gus"),
    dee = await begin("Dee");
  await add(ann, "Apples");
  await add(gus, "Grapes");
  await add(dee, "Dates");
  await ann.c.reducers.sendFeedback({ text: "Annsfeedbackwords", version: "1", phone: "x" });
  await gus.c.reducers.sendFeedback({ text: "Gussfeedbackwords", version: "1", phone: "x" });
  // Someone who leaves takes along what they wrote to the developer
  const code = await ann.k.invite(),
    lou = await connect();
  lou.k = await Keeper.join(wireOf(lou.c, lou.who), lou.disk, lou.on, { code, name: "Lou", label: "" });
  lou.k.attach(wireOf(lou.c, lou.who));
  await until(() => lou.k.standing === "current");
  await lou.c.reducers.sendFeedback({ text: "Lousfeedbackwords", version: "1", phone: "x" });
  await lou.c.reducers.leaveSealed({ home: lou.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) });
  await until(() => !lou.c.db.myHousehold.count());
  lou.k.end();
  lou.c.disconnect();
  const box = (p: Phone) =>
    Buffer.from([...p.c.db.mySealedTail.iter()].sort((a: any, b: any) => Number(b.seq - a.seq))[0].box).subarray(
      30,
      70,
    );
  const words = {
      "its locked changes": box(gus),
      "its feedback": "Gussfeedbackwords",
      "the feedback of someone who left": "Lousfeedbackwords",
    },
    kept = { ID: ann.k.me.home, feedback: "Annsfeedbackwords", changes: box(ann) };
  await gus.c.reducers.leaveSealed({ home: gus.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) });
  check(
    "a household whose only member leaves is gone from the server",
    await until(() => !gus.c.db.myHousehold.count()),
  );
  await dee.c.reducers.deleteHousehold({}).catch((e: Error) => console.log("     ", e.message));
  await sleep(300);
  const at = JSON.stringify([...dee.c.db.myHousehold.iter()][0], (_, v) => (typeof v === "bigint" ? String(v) : v));
  for (const p of [ann, gus, dee]) {
    p.k.end();
    p.c.disconnect();
  }
  await sleep(300);
  await stop(server);
  const was = found(data, words);
  check("…but not from the database's files", was.length === 3, `${was}`);
  check(
    "a device's name is in none of them: the server never gets it to read",
    !found(data, { name: "Gus's made-up device" }).length,
  );
  let r = clean();
  check(
    "the clean-up runs",
    r.status === 0 && /history was deleted/.test(r.stdout),
    `${r.stdout.slice(-500)} ${r.stderr.slice(-500)}`,
  );
  check(
    "nothing of the deleted household is in the files after it",
    found(dir, words).length === 0,
    `${found(dir, words)}`,
  );
  check("…what is still there is", found(data, kept).length === 3, `${found(data, kept)}`);
  check("…and the old files are gone", fs.readdirSync(dir).join() === "state,stdb", fs.readdirSync(dir).join());
  server = await serve();
  const a2 = await connect(ann.token, ann.disk);
  a2.k = (await Keeper.load(a2.disk, a2.on))!;
  a2.k.attach(wireOf(a2.c, a2.who));
  await until(() => a2.k.standing === "current");
  await add(a2, "Almonds");
  check(
    "the others go on as if nothing had been",
    a2.who === ann.who &&
      a2.k.home
        .view("my_items")
        .map(x => x.name)
        .sort()
        .join() === "Almonds,Apples",
    `${a2.k.standing} ${a2.k.why}`,
  );
  const d2 = await connect(dee.token, dee.disk),
    now = JSON.stringify([...d2.c.db.myHousehold.iter()][0], (_, v) => (typeof v === "bigint" ? String(v) : v));
  check(
    "a household that is to be deleted in seven days still is",
    now === at &&
      Number(
        JSON.parse(
          JSON.stringify(
            (
              (await fetch(`${URL0}/v1/database/${DB}/sql`, {
                method: "POST",
                headers: {
                  authorization: `Bearer ${/^spacetimedb_token\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(keys, "cli.toml"), "utf8"))![1]}`,
                },
                body: "SELECT * FROM household_end",
              }).then(r => r.json())) as any
            )[0].rows.length,
          ),
        ),
      ) === 1,
    `${at} ${now}`,
  );
  a2.k.end();
  a2.c.disconnect();
  d2.c.disconnect();
  await sleep(200);
  await stop(server);
  // When it can't be done, nothing is lost
  r = clean({ LIST_KEYS: path.join(dir, "none") });
  check(
    "when it can't be done, the database stays as it was, and it says so",
    r.status !== 0 &&
      /as it was/.test(r.stderr) &&
      fs.existsSync(path.join(data, "replicas")) &&
      found(data, kept).length === 3,
    `${r.status} ${r.stderr.slice(-300)}`,
  );
  // As on the server: with the services stopped and started, by a stand-in for systemctl, and the nightly copy first.
  // The gateway's stand-in notes which database it was started on: what devices could have written into.
  const fake = path.join(dir, "fake"),
    copies = path.join(dir, "copies"),
    GATE = 3048;
  fs.mkdirSync(fake);
  fs.writeFileSync(
    path.join(fake, "systemctl"),
    `#!/bin/bash
shift; verb="$1"; shift
[ "$verb" != restart ] || { "$0" --user stop "$@"; exec "$0" --user start "$@"; }
echo "$verb $*" >> "$FAKE/log"
alive() { [ -f "$FAKE/$1" ] && kill -0 "$(cat "$FAKE/$1")" 2>/dev/null; }
end() { alive "$1" && kill "$(cat "$FAKE/$1")"; while alive "$1"; do sleep 0.1; done; rm -f "$FAKE/$1"; }
case "$verb $*" in stop*shopping-gateway*) end gate;; esac
case "$verb $*" in
  stop*shopping-stdb*) end pid;;
  start*shopping-stdb*) if ! alive pid; then echo x >> "$FAKE/starts"
    if [ -f "$FAKE/broken" ] && [ ! -e "$LIST_DATA/is-old" ]; then echo "did not start" >> "$FAKE/log"
    elif scripts/db-folders.sh settle; then setsid "$STDB/bin/current/spacetimedb-standalone" start --listen-addr 127.0.0.1:3047 --data-dir "$LIST_DATA" --jwt-key-dir "$LIST_KEYS" >/dev/null 2>&1 9>&- & echo $! > "$FAKE/pid"; fi; fi;;
esac
case "$verb $*" in start*shopping-gateway*) if ! alive gate; then echo "gateway on $([ -e "$LIST_DATA/is-old" ] && echo old || echo new)$(ls -d "$LIST_DATA".old-*/.may-go >/dev/null 2>&1 && echo ", looked at")" >> "$FAKE/log"
  setsid node -e 'require("http").createServer((q,r)=>r.end("ok")).listen(${GATE},"127.0.0.1")' >/dev/null 2>&1 9>&- & echo $! > "$FAKE/gate"; fi;; esac
# "opens": something else starts the gateway along with the database, as a deploy by hand would
if [ "$verb $*" = "start shopping-stdb" ] && [ -f "$FAKE/opens" ]; then "$0" --user start shopping-gateway; fi
case "$verb $*" in is-active*shopping-gateway*) alive gate; exit $?;; esac
exit 0
`,
    { mode: 0o755 },
  );
  // A stand-in for mv: "two": the system can't exchange folders in one step; "half": and the second of the two renames
  // fails
  fs.writeFileSync(
    path.join(fake, "mv"),
    `#!/bin/bash
how="$(cat "$FAKE/mv.how" 2>/dev/null)"; [ -z "$how" ] || [ "$1" != "--exchange" ] || exit 1
[ "$how" != half ] || [ "$2" != "$LIST_DATA.new" ] || { echo "mv: made to fail" >&2; exit 1; }
exec /usr/bin/mv "$@"
`,
    { mode: 0o755 },
  );
  const asLive = {
      LIST_NO_UNITS: "",
      LIST_LIVE: URL0,
      LIST_GATE: `http://127.0.0.1:${GATE}`,
      LIST_TRIES: "12",
      LIST_NOTIFY: "/bin/true",
      LIST_BACKUP_DIR: copies,
      FAKE: fake,
      STDB: S,
      PATH: `${fake}:${process.env.PATH}`,
    },
    env = { ...process.env, ...asLive, LIST_DATA: data, LIST_KEYS: keys };
  const log = () => {
      try {
        return fs.readFileSync(path.join(fake, "log"), "utf8");
      } catch {
        return "";
      }
    },
    set = (o: { broken?: boolean; opens?: boolean; mv?: string } = {}) => {
      for (const f of ["log", "starts", "broken", "opens", "mv.how"]) fs.rmSync(path.join(fake, f), { force: true });
      if (o.broken) fs.writeFileSync(path.join(fake, "broken"), "");
      if (o.opens) fs.writeFileSync(path.join(fake, "opens"), "");
      if (o.mv) fs.writeFileSync(path.join(fake, "mv.how"), o.mv);
      fs.writeFileSync(path.join(data, "is-old"), "");
    };
  const up = async () => (await fetch(`${URL0}/v1/ping`).catch(() => null))?.ok === true,
    waitUp = async () => {
      for (let i = 0; i < 80 && !(await up()); i++) await sleep(100);
      return up();
    },
    beside = () =>
      fs
        .readdirSync(dir)
        .filter(f => f.startsWith("stdb."))
        .map(f => f.replace(/-\d.*/, ""))
        .sort()
        .join();
  const ask = (q: string) =>
    JSON.parse(
      execFileSync("bin/stdb", ["sql", "-s", URL0, "--format", "json", DB, q], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    )[0]
      .rows.map((r: unknown[]) => JSON.stringify(r))
      .sort()
      .map((r: string) => JSON.parse(r)) as unknown[][];
  const ctl = (...a: string[]) => spawnSync("systemctl", ["--user", ...a], { env, cwd: root });
  set();
  ctl("start", "shopping-stdb", "shopping-gateway");
  await waitUp();
  ask("INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, false, 77)");
  const used = JSON.stringify(ask("SELECT * FROM sealed_use")),
    days = JSON.stringify(ask("SELECT * FROM home_day"));

  // The new one does not start: the old one goes back, and until then nobody could write
  set({ broken: true });
  r = clean(asLive);
  await waitUp();
  check(
    "a new database that does not start is taken out again, and the old one serves",
    r.status !== 0 &&
      /the old one is back/.test(r.stderr) &&
      (await up()) &&
      found(data, kept).length === 3 &&
      fs.existsSync(path.join(data, "is-old")) &&
      beside() === "stdb.bad",
    `${r.status} ${beside()} ${r.stdout.slice(-300)} ${r.stderr.slice(-400)}`,
  );
  check(
    "…and no device could write into the one that was given up",
    !/gateway on new/.test(log()) && /gateway on old/.test(log()),
    log(),
  );
  // The same, and the gateway was opened on the new one in between: what devices wrote there is not thrown away, and a
  // person is asked to look
  fs.writeFileSync(path.join(copies, "shopping-2026-01-01-000000.tar.zst.part"), "half a copy");
  set({ broken: true, opens: true });
  r = clean(asLive);
  check(
    "a new database devices could already write into is not put aside",
    r.status !== 0 &&
      /it stays in use/.test(r.stderr) &&
      !fs.existsSync(path.join(data, "is-old")) &&
      found(data, kept).length === 3 &&
      /stdb\.old/.test(beside()),
    `${r.status} ${beside()} ${r.stderr.slice(-400)}`,
  );
  check(
    "…and half a copy from a backup that was cut off is gone",
    !fs.readdirSync(copies).some(f => f.endsWith(".part")),
  );
  ctl("stop", "shopping-gateway", "shopping-stdb");
  for (const f of fs.readdirSync(dir)) if (f.startsWith("stdb.old-")) fs.rmSync(path.join(dir, f), { recursive: true });
  set();
  ctl("start", "shopping-stdb", "shopping-gateway");
  await waitUp();
  // A deploy and a rollback keep the files of the version they replace
  {
    const a = path.join(dir, "app-a"),
      b = path.join(dir, "app-b");
    for (const d of [a, b]) fs.mkdirSync(path.join(d, "assets"), { recursive: true });
    fs.writeFileSync(
      path.join(a, "index.html"),
      '<meta name="app-files" content="/assets/one-A.js /assets/same.js /assets/missing.js">',
    );
    fs.writeFileSync(path.join(a, "assets/one-A.js"), "a");
    fs.writeFileSync(path.join(a, "assets/same.js"), "a");
    fs.writeFileSync(path.join(b, "assets/same.js"), "b");
    const c = spawnSync(
      "bash",
      ["-euo", "pipefail", "-c", '. scripts/carry.sh; carry "$1" "$2"; carry "$1/none" "$2"', "-", a, b],
      { cwd: root, encoding: "utf8" },
    );
    check(
      "the files of the version replaced are carried along, over none that are there",
      c.status === 0 &&
        fs.readFileSync(path.join(b, "assets/one-A.js"), "utf8") === "a" &&
        fs.readFileSync(path.join(b, "assets/same.js"), "utf8") === "b",
      `${c.status} ${c.stderr}`,
    );
    for (const d of [a, b]) fs.rmSync(d, { recursive: true });
  }
  // The renames: not in one step, and then half of them
  set({ mv: "half" });
  r = clean(asLive);
  await waitUp();
  check(
    "with the second rename failing, the database is in its place again, and serves",
    r.status !== 0 &&
      /as it was/.test(r.stderr) &&
      (await up()) &&
      fs.existsSync(path.join(data, "is-old")) &&
      found(data, kept).length === 3 &&
      !/stdb\.old/.test(beside()) &&
      !/gateway on new/.test(log()),
    `${r.status} ${beside()} ${r.stderr.slice(-500)} ${log()}`,
  );
  // Cut off between the two: the machine went down
  ctl("stop", "shopping-gateway", "shopping-stdb");
  set();
  for (const f of fs.readdirSync(dir)) if (f.startsWith("stdb.bad-")) fs.rmSync(path.join(dir, f), { recursive: true });
  const settle = (more: Record<string, string> = {}) =>
    spawnSync("scripts/db-folders.sh", ["settle"], { cwd: root, encoding: "utf8", env: { ...env, ...more } });
  fs.renameSync(data, `${data}.old-20260101-000000`);
  fs.mkdirSync(path.join(`${data}.old-by-hand`, "replicas"), { recursive: true });
  r = settle();
  check(
    "with no database and no note of a swap, no folder beside it is put back",
    r.status !== 0 && !fs.existsSync(data) && beside() === "stdb.old,stdb.old-by-hand",
    `${r.status} ${r.stderr} ${beside()}`,
  );
  fs.writeFileSync(`${data}.swapping`, `${data}.old-20260101-000000\n`);
  r = settle();
  fs.rmSync(`${data}.old-by-hand`, { recursive: true });
  check(
    "cut off between the two, the one the swap noted is put back before the server starts",
    r.status === 0 && fs.existsSync(path.join(data, "is-old")) && beside() === "",
    `${r.status} ${r.stderr} ${beside()}`,
  );
  // Cut off after the exchange: the new one is in its place, and .new is the one before
  fs.cpSync(data, `${data}.new`, { recursive: true });
  fs.writeFileSync(`${data}.swapping`, `${data}.old-20260101-000001`);
  r = settle();
  check(
    "cut off after the exchange, the one before is kept whole and named for a person to look at",
    r.status === 0 &&
      beside() === "stdb.old" &&
      fs.existsSync(
        path.join(
          dir,
          fs.readdirSync(dir).find(f => f.startsWith("stdb.old-"))!,
          "is-old",
        ),
      ) &&
      /looked at/.test(r.stderr),
    `${r.status} ${r.stderr} ${beside()}`,
  );
  fs.rmSync(
    path.join(
      dir,
      fs.readdirSync(dir).find(f => f.startsWith("stdb.old-"))!,
    ),
    { recursive: true },
  );
  {
    const away = path.join(dir, "elsewhere");
    fs.renameSync(data, away);
    fs.symlinkSync(away, data);
    r = settle();
    check("a database folder that is a link is not swapped", r.status !== 0 && /link/.test(r.stderr));
    fs.unlinkSync(data);
    fs.renameSync(away, data);
  }
  {
    const none = spawnSync("scripts/db-folders.sh", ["settle"], {
      cwd: root,
      encoding: "utf8",
      env: { ...env, LIST_DATA: path.join(dir, "nowhere") },
    });
    check(
      "with no database at all the server is not started on an empty one",
      none.status !== 0 && !fs.existsSync(path.join(dir, "nowhere")),
    );
  }
  ctl("start", "shopping-stdb", "shopping-gateway");
  await waitUp();

  // And well, over what the runs before left; a folder nobody marked is none of its business
  set({ mv: "two" });
  fs.mkdirSync(`${data}.new`, { recursive: true });
  fs.writeFileSync(`${data}.half`, "");
  fs.mkdirSync(`${data}.old-by-hand`);
  r = clean(asLive);
  check(
    "the next run goes through, without the one-step exchange too, over what was left behind",
    r.status === 0 && (await waitUp()) && !fs.existsSync(path.join(data, "is-old")) && beside() === "stdb.old-by-hand",
    `${r.status} ${beside()} ${r.stdout.slice(-300)} ${r.stderr.slice(-400)}`,
  );
  check(
    "…leaves alone what it did not make, and says so",
    /to be looked at and deleted by hand: stdb.old-by-hand/.test(r.stderr),
    r.stderr.slice(-300),
  );
  fs.rmdirSync(`${data}.old-by-hand`);
  check(
    "…with a copy made before it, everything stopped while it works, and the gateway last",
    fs.readdirSync(copies).filter(f => f.endsWith(".tar.zst")).length >= 1 &&
      /stop shopping-gateway shopping-stdb\n(?:(?!start shopping-gateway).*\n)*start shopping-gateway\ngateway on new, looked at\n/.test(
        log(),
      ) &&
      !/gateway on new\n/.test(log()),
    log(),
  );
  check(
    "the server's own rules and counts go along",
    JSON.stringify(ask("SELECT * FROM server_rules")) === "[[0,false,77]]" &&
      JSON.stringify(ask("SELECT * FROM sealed_use")) === used &&
      JSON.stringify(ask("SELECT * FROM home_day")) === days &&
      used !== "[]",
    `${JSON.stringify(ask("SELECT * FROM server_rules"))} ${used}`,
  );
  set();
  r = clean(asLive);
  check(
    "…and again, in one step",
    r.status === 0 && (await waitUp()) && beside() === "",
    `${r.status} ${beside()} ${r.stderr.slice(-300)}`,
  );
  const a3 = await connect(ann.token, ann.disk);
  a3.k = (await Keeper.load(a3.disk, a3.on))!;
  a3.k.attach(wireOf(a3.c, a3.who));
  await until(() => a3.k.standing === "current");
  await add(a3, "Avocados");
  check(
    "the devices go on with it",
    a3.k.home
      .view("my_items")
      .map(x => x.name)
      .sort()
      .join() === "Almonds,Apples,Avocados",
    `${a3.k.standing}`,
  );
  a3.k.end();
  a3.c.disconnect();
  ctl("stop", "shopping-gateway", "shopping-stdb");
} finally {
  for (const p of kids) p.kill();
  for (const f of ["pid", "gate"])
    try {
      process.kill(Number(fs.readFileSync(path.join(dir, "fake", f), "utf8")));
    } catch {
      /* not running */
    }
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
