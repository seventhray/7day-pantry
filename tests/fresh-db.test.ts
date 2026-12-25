// A new database in the place of the old one (scripts/fresh-db.ts; docs/ENCRYPTION.md, "Moving a household over", step
// 5): phones go on with it as if nothing had happened, nobody else can put rows in it, and none of the old one's words
// are in its files. Two servers of its own.
//   npm run test:fresh
import { fileURLToPath } from "node:url";
import { TOOLS } from "../gateway/settings.ts";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, wireOf, type Events } from "../shared/keeper.ts";
import { newKeys } from "../shared/seal.ts";
import { openDisk0 } from "./memory-disk.ts";

const root = fileURLToPath(new URL("..", import.meta.url)),
  S = TOOLS,
  keys = path.join(S, "config"),
  OLD = "http://127.0.0.1:3045",
  NEW = "http://127.0.0.1:3046",
  DB = "shopping";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra.slice(0, 700) : ""}`);
};
const sleep = (n: number) => new Promise(r => setTimeout(r, n)),
  until = async (f: () => boolean, n = 10_000) => {
    const end = Date.now() + n;
    while (!f() && Date.now() < end) await sleep(25);
    return f();
  };
const uid = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8),
  fails = async (p: Promise<unknown>) => {
    try {
      await p;
      return "";
    } catch (e: any) {
      return String(e?.message ?? e);
    }
  };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-fresh-")),
  kids: ChildProcess[] = [];
const serve = async (url: string, data: string) => {
  fs.mkdirSync(data, { recursive: true });
  kids.push(
    spawn(
      path.join(S, "bin/current/spacetimedb-standalone"),
      ["start", "--listen-addr", url.slice(7), "--data-dir", data, "--jwt-key-dir", keys],
      { stdio: "ignore" },
    ),
  );
  for (
    let i = 0;
    i < 100 &&
    !(await fetch(`${url}/v1/ping`).then(
      r => r.ok,
      () => false,
    ));
    i++
  )
    await sleep(100);
  execFileSync("bin/stdb", ["publish", "--server", url, "--module-path", "server", "-y", DB], {
    cwd: root,
    stdio: "ignore",
  });
  // One household in words is made here, as there were before encryption: a server makes none unless told to.
  if (url === OLD)
    execFileSync(
      "bin/stdb",
      ["sql", "-s", url, DB, "INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, true, 100)"],
      { cwd: root, stdio: "ignore" },
    );
};
type Phone = { c: any; who: string; token: string; k: Keeper; disk: ReturnType<typeof openDisk0>; on: Events };
const connect = async (url: string, p: Partial<Phone> = {}): Promise<Phone> => {
  const { c, who, token } = await new Promise<any>((res, rej) =>
    DbConnection.builder()
      .withUri(url.replace("http", "ws"))
      .withDatabaseName(DB)
      .withToken(p.token)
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
    ...p,
    c,
    who,
    token,
    disk: p.disk ?? openDisk0(),
    on: {
      changed() {},
      settled() {},
      tell() {},
      broke: (e: unknown) => console.log("      broke:", (e as Error)?.message ?? e),
    },
  } as Phone;
  for (const t of ["mySealed", "mySealedKey"])
    for (const w of ["onInsert", "onDelete", "onUpdate"]) c.db[t][w]?.(() => setTimeout(() => void x.k?.sync(), 0));
  return x;
};
const attach = async (p: Phone) => {
  p.k.attach(wireOf(p.c, p.who));
  await until(() => p.k.standing === "current");
  return p;
};
const send = (p: Phone, r: string, a: object) => {
  const id = uid();
  return p.k.send(id, r, { changeId: id, clientAt: Date.now(), ...a });
};
const list = (p: Phone) => p.k.home.view("my_lists")[0]!.uid,
  items = (p: Phone) =>
    p.k.home
      .view("my_items")
      .map(x => x.name)
      .sort()
      .join();
const copy = () =>
  spawnSync("node", ["scripts/fresh-db.ts", OLD, NEW, path.join(keys, "cli.toml")], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, LIST_PIECE: "60000" },
  });
try {
  await serve(OLD, path.join(dir, "old"));
  // One household that was in words and moved over, and one still in words
  const ann = await connect(OLD),
    bob = await connect(OLD),
    code = "ABCDEFGHJKLM",
    l = uid(),
    k = new Map([
      [ann.who, newKeys()],
      [bob.who, newKeys()],
    ]),
    at = () => ({ changeId: uid(), clientAt: BigInt(Date.now()) });
  await ann.c.reducers.createHousehold({ householdName: "Zanzihome", memberName: "Quillonar", listUid: l, code });
  await bob.c.reducers.join({ code, memberName: "Brandywix" });
  await ann.c.reducers.addItem({
    ...at(),
    listUid: l,
    itemUid: uid(),
    name: "Zanzifruit",
    qty: 2,
    note: "Quibbernote",
  });
  // Text that does not pack, so that pieces of the snapshot are longer than one call is allowed here
  const noise = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(30_000)), b => b.toString(36).padStart(2, "0"))
      .join("")
      .slice(0, 55_000);
  for (let i = 0; i < 5; i++)
    await ann.c.reducers.putRecipes({
      ...at(),
      recipes: Array.from({ length: 20 }, (_, j) => ({
        recipeUid: uid(),
        name: `Flumgudge ${i} ${j}`,
        source: "",
        servings: "",
        ingredients: "",
        steps: noise(),
        notes: "",
        tags: "",
      })),
    });
  for (const p of [ann, bob])
    await p.c.reducers.registerKeys({ box: k.get(p.who)!.box.pub, sign: k.get(p.who)!.sign.pub });
  await sleep(300);
  await ann.c.reducers.sendFeedback({ text: "All good", version: "1", phone: "x" });
  let r = copy();
  check(
    "while a household is still in words, it refuses",
    r.status !== 0 && /not encrypted yet/.test(r.stderr),
    r.stderr || r.error?.message,
  );
  ann.k = await Keeper.move(wireOf(ann.c, ann.who), ann.disk, ann.on, {
    keys: k.get(ann.who)!,
    number: String([...ann.c.db.myHousehold.iter()][0].id),
    name: "Zanzihome",
    calendar: "",
    people: [...ann.c.db.myPeople.iter()].map((p: any) => ({ account: String(p.accountId), name: p.name })),
    phones: [...ann.c.db.myPhoneKeys.iter()].map((p: any) => ({
      who: p.who,
      account: String(p.accountId),
      box: p.box,
      sign: p.sign,
      label: p.label,
    })),
    alike: () => "",
    progress() {},
  });
  await attach(ann);
  await until(() => !!bob.c.db.mySealedKey.count());
  bob.k = (await Keeper.adopt(wireOf(bob.c, bob.who), bob.disk, bob.on, k.get(bob.who)!))!;
  await attach(bob);
  await send(bob, "addItemWithUnit", {
    listUid: list(bob),
    itemUid: uid(),
    name: "Grumbleroot",
    qty: 1,
    note: "",
    unit: "",
  });
  const rc = await bob.k.recovery();
  await until(() => ann.k.home.seq === bob.k.home.seq && ann.k.standing === "current");
  await sleep(3500);
  await until(() => ann.k.home.seq === bob.k.home.seq);
  await bob.k.keepCopy();
  // The newest household was deleted before the copy: its number is not given out again
  const gil = await connect(OLD);
  gil.k = await Keeper.start(wireOf(gil.c, gil.who), gil.disk, gil.on, {
    name: "Gil",
    label: "",
    home: "Gone",
    listUid: uid(),
    currency: "USD",
    measures: "us",
  });
  await attach(gil);
  const goneNo = [...gil.c.db.myHousehold.iter()][0].id as bigint;
  await gil.c.reducers.leaveSealed({ home: gil.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) });
  await until(() => !gil.c.db.myHousehold.count());
  gil.k.end();
  gil.c.disconnect();
  await serve(NEW, path.join(dir, "new"));
  const eve = await connect(NEW);
  check(
    "nobody but the owner can put rows in",
    (
      await Promise.all(
        [
          ["loadStart", { household: 1n, account: 1n, membership: 1n, feedback: 1n }],
          ["loadRows", { table: "household", rows: [] }],
          ["loadBox", { table: "sealedPart", key: "1:x", more: "00" }],
          ["loadDone", {}],
        ].map(([n, a]) => fails(eve.c.reducers[n as string](a))),
      )
    ).every(x => /takes no rows/.test(x)),
  );
  r = copy();
  check(
    "once all are encrypted, everything goes over and is the same",
    r.status === 0 && /every row is the same/.test(r.stdout),
    `${r.stdout.slice(-300)} ${r.stderr.slice(-400)}`,
  );
  const looks = execFileSync("bin/stdb", ["sql", "-s", NEW, DB, "SELECT at FROM unopened_check"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  check(
    "…and before any device connects, one look for households nobody opens is set, at a time",
    looks.split("\n").filter(l => /Time =/.test(l)).length === 1 && !looks.includes("Interval"),
    looks,
  );
  check(
    "…boxes too long for one call among it",
    /sealed_part: \d+, [1-9]\d* of them in pieces/.test(r.stdout),
    r.stdout.slice(0, 600),
  );
  r = copy();
  check(
    "…once: the new one is closed after it",
    r.status !== 0 && /takes no rows|413|already/.test(r.stderr),
    r.stderr.slice(0, 300),
  );
  // The phones find the new one under the old address, with the sign-in they have
  for (const p of [ann, bob]) {
    p.k.end();
    p.c.disconnect();
  }
  const a2 = await connect(NEW, { token: ann.token, disk: ann.disk }),
    b2 = await connect(NEW, { token: bob.token, disk: bob.disk });
  a2.k = (await Keeper.load(a2.disk, a2.on))!;
  b2.k = (await Keeper.load(b2.disk, b2.on))!;
  await attach(a2);
  await attach(b2);
  check(
    "phones go on with it by the sign-in they have",
    a2.who === ann.who &&
      a2.k.standing === "current" &&
      b2.k.standing === "current" &&
      a2.k.home.digest === b2.k.home.digest &&
      items(a2) === "Grumbleroot,Zanzifruit",
    `${a2.k.standing} ${a2.k.why} ${b2.k.standing} ${b2.k.why}`,
  );
  await send(a2, "addItemWithUnit", {
    listUid: list(a2),
    itemUid: uid(),
    name: "Tintinnab",
    qty: 1,
    note: "",
    unit: "",
  });
  check("…and write in it", await until(() => items(b2).includes("Tintinnab")));
  const cat = await connect(NEW);
  cat.k = await Keeper.recover(wireOf(cat.c, cat.who), cat.disk, cat.on, { code: rc, label: "" });
  await attach(cat);
  check(
    "…a recovery code made before still signs in, and fetches everything",
    cat.k.standing === "current" && cat.k.home.view("my_recipes").length === 100,
    `${cat.k.standing} ${cat.k.why}`,
  );
  eve.k = await Keeper.start(wireOf(eve.c, eve.who), eve.disk, eve.on, {
    name: "Eve",
    label: "",
    home: "Home",
    listUid: uid(),
    currency: "USD",
    measures: "us",
  });
  await attach(eve);
  const no = (p: Phone) => [...p.c.db.myHousehold.iter()][0].id as bigint;
  check(
    "a household started since gets a number of its own, also when the last one before was deleted",
    eve.k.standing === "current" && no(eve) > no(a2) && no(eve) > goneNo,
    `${no(eve)} ${goneNo}`,
  );
  for (const p of [a2, b2, cat, eve]) {
    p.k.end();
    p.c.disconnect();
  }
  await sleep(300);
  for (const p of kids) p.kill();
  await sleep(800);
  const words = [
      "Zanzihome",
      "Quillonar",
      "Brandywix",
      "Zanzifruit",
      "Quibbernote",
      "Flumgudge",
      "Grumbleroot",
      "Tintinnab",
    ],
    found = (d: string) => {
      const all = fs
        .readdirSync(path.join(dir, d), { recursive: true, withFileTypes: true })
        .filter(f => f.isFile())
        .map(f => fs.readFileSync(path.join(f.parentPath, f.name)));
      return words.filter(w => all.some(b => b.includes(w)));
    };
  check("the old one's files still have what was written in words", found("old").length >= 6, found("old").join());
  check("…and the new one's have none of it", found("new").length === 0, found("new").join());
} finally {
  for (const p of kids) p.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
