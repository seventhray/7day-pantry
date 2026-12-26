// Encrypted households between phones (shared/keeper.ts) over the real development server: joining, syncing, snapshots,
// new keys, recovery, a server put back from an old copy, and one that lies. npm run test:keeper
import { fileURLToPath } from "node:url";
import { HOME_MAX, NO_ROOM, SMALL_BOX, SMALL_MAX } from "../shared/room.ts";
import { execFileSync } from "node:child_process";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS } from "../shared/views.ts";
import {
  Keeper,
  SNAPSHOT_AFTER,
  wireOf,
  type ChangeRow,
  type Events,
  type HomeRow,
  type Store,
  type Wire,
} from "../shared/keeper.ts";
import {
  lookupOf,
  hashBox,
  hex,
  markOf,
  newKeys,
  newRing,
  newSecret,
  nextRing,
  random,
  sealFor,
  sealTo,
  sign,
  type Keys,
  type Ring,
} from "../shared/seal.ts";
import { Home, RULES } from "../shared/home.ts";
import { chainOf } from "../shared/chain.ts";
import { hash2 } from "../shared/local-db.ts";
import { unopened } from "../shared/out.ts";
import { openDisk0 } from "./memory-disk.ts";

const URI = "ws://127.0.0.1:3011",
  DB = "shopping-dev",
  root = fileURLToPath(new URL("..", import.meta.url));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra : ""}`);
};
const sleep = (n: number) => new Promise(r => setTimeout(r, n)),
  uid = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
const until = async (f: () => boolean, n = 10_000) => {
  const end = Date.now() + n;
  while (!f() && Date.now() < end) await sleep(20);
  return f();
};
const sql = (q: string) =>
  JSON.parse(
    execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", DB, q, "--format", "json"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
const fails = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e: any) {
    return String(e?.message ?? e);
  }
};

type Phone = {
  c: any;
  who: string;
  token: string;
  wire: Wire;
  store: ReturnType<typeof openDisk0>;
  k: Keeper;
  told: string[];
  broke: string[];
  on: Events;
};
async function phone(token?: string): Promise<Phone> {
  const { c, who, tok } = await new Promise<any>((res, rej) => {
    DbConnection.builder()
      .withUri(URI)
      .withDatabaseName(DB)
      .withToken(token)
      .onConnect((c, id, tok) => res({ c, who: id.toHexString(), tok }))
      .onConnectError((_c, e) => rej(e))
      .build();
  });
  await new Promise<void>(r =>
    c
      .subscriptionBuilder()
      .onApplied(() => r())
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  const p = {
    c,
    who,
    token: tok,
    wire: wireOf(c, who),
    store: openDisk0(),
    told: [] as string[],
    broke: [] as string[],
  } as Phone;
  p.on = {
    changed() {},
    settled() {},
    tell: w => p.told.push(w),
    broke: e => p.broke.push(String((e as Error)?.message ?? e)),
  };
  for (const t of ["mySealed", "mySealedTail", "mySealedKey", "myPeople"]) {
    const f = () => {
      setTimeout(() => void p.k?.sync(), 0);
    };
    c.db[t].onInsert(f);
    c.db[t].onDelete(f);
    c.db[t].onUpdate?.(f);
  }
  return p;
}
const begin = { label: "Test", listUid: "", home: "Home", currency: "USD", measures: "us" };
const start = async (p: Phone, name: string) => {
  p.k = await Keeper.start(p.wire, p.store, p.on, { ...begin, name, listUid: uid() });
  p.k.attach(p.wire);
  await until(() => p.k.standing === "current");
  return p;
};
const join = async (p: Phone, code: string, name: string) => {
  p.k = await Keeper.join(p.wire, p.store, p.on, { code, name, label: "Test" });
  p.k.attach(p.wire);
  await until(() => p.k.standing === "current" || p.k.standing === "out");
  return p;
};
const add = (p: Phone, name: string, more: object = {}) =>
  p.k.send(uid(), "addItemWithUnit", {
    clientAt: Date.now(),
    listUid: p.k.home.view("my_lists")[0]!.uid,
    itemUid: uid(),
    name,
    qty: 1,
    note: "",
    unit: "",
    ...more,
  });
/** As the keeper sends it: the change ID is the rules' too. */
const items = (p: Phone) =>
    p.k.home
      .view("my_items")
      .map(x => x.name)
      .sort()
      .join(),
  even = (...ps: Phone[]) =>
    until(() =>
      ps.every(
        p =>
          p.k.home.seq === ps[0]!.k.home.seq && p.k.home.digest === ps[0]!.k.home.digest && p.k.standing === "current",
      ),
    );
{
  const send = Keeper.prototype.send;
  Keeper.prototype.send = function (id, r, a, via, more) {
    return send.call(this, id, r, r === "hello" || "changeId" in a ? a : { ...a, changeId: id }, via, more);
  };
}

// Starting and joining
const [ann, bob, cat, eve] = [await phone(), await phone(), await phone(), await phone()];
await start(ann, "Ann");
check(
  "a household starts encrypted, with its list and sections",
  ann.k.standing === "current" &&
    ann.k.home.view("my_lists")[0]?.name === "Groceries" &&
    ann.k.home.view("my_sections").length === 14 &&
    ann.k.home.people()[0]?.name === "Ann",
);
const code = await ann.k.invite();
check(
  "an invite is 20 characters, and the same when asked again",
  /^[A-Z2-9]{20}$/.test(code) && (await ann.k.invite()) === code,
);
check(
  "…says who it is from before anyone joins",
  JSON.stringify(await Keeper.peek(bob.wire, code)) ===
    JSON.stringify({ from: "Ann", home: "Home", use: "invite", pub: ann.k.me.home }),
);
check(
  "a code that is not one joins nothing",
  /ended|expired/.test(
    await fails(Keeper.join(eve.wire, eve.store, eve.on, { code: newSecret("invite"), name: "Eve", label: "" })),
  ) && !eve.c.db.myHousehold.count(),
);
await join(bob, code, "Bob");
await even(ann, bob);
check(
  "another phone joins with it, and both have the same state",
  bob.k.standing === "current" &&
    ann.k.home.digest === bob.k.home.digest &&
    ann.k.home
      .people()
      .map(p => p.name)
      .sort()
      .join() === "Ann,Bob",
);
check("…and the same household check", ann.k.home.check() === bob.k.home.check());
await add(ann, "Milk");
await add(bob, "Eggs");
await even(ann, bob);
check(
  "what one adds the other has",
  items(ann) === "Eggs,Milk" &&
    items(bob) === "Eggs,Milk" &&
    bob.k.home.view("my_items").find(x => x.name === "Milk")!.addedBy === "Ann",
);
await Promise.all([...Array(30)].flatMap((_, i) => [add(ann, `A thing ${i}`), add(bob, `B thing ${i}`)]));
await even(ann, bob);
check(
  "sixty at once from two phones come out the same on both",
  ann.k.home.digest === bob.k.home.digest && ann.k.home.view("my_items").length === 62,
  `${ann.k.home.view("my_items").length}`,
);
check("a change the rules refuse says so", /name/.test((await add(ann, "")).refused ?? ""));
const id0 = uid(),
  l0 = ann.k.home.view("my_lists")[0]!.uid,
  one = { clientAt: Date.now(), listUid: l0, itemUid: uid(), name: "Milk", qty: 1, note: "", unit: "" },
  q0 = () => ann.k.home.view("my_items").find(x => x.name === "Milk")!.qty;
await ann.k.send(id0, "addItemWithUnit", one);
const q1 = q0();
await ann.k.send(id0, "addItemWithUnit", one);
check("the same change sent twice counts once", q0() === q1 && q1 === 2);

// What the server has
{
  const hid = Number(ann.c.db.mySealed.iter().next().value.householdId),
    all =
      Buffer.concat(
        ((await ann.wire.ask("sealedChanges", { after: 0n })) as any[]).map(c => Buffer.from(c.box)),
      ).toString("latin1") +
      JSON.stringify([
        sql(`SELECT * FROM household WHERE id = ${hid}`),
        sql(`SELECT * FROM member WHERE household_id = ${hid}`),
        sql(`SELECT * FROM item WHERE household_id = ${hid}`),
        sql(`SELECT * FROM list WHERE household_id = ${hid}`),
      ]);
  // (Three letters come up by chance in this many bytes: the names are looked for in the rows alone.)
  check(
    "the server has no names, items or lists of theirs",
    !/Milk|thing|Groceries/.test(all) && !/Ann|Bob/.test(all.slice(all.lastIndexOf("[[{"))),
  );
  const sizes = [...ann.c.db.mySealedTail.iter()].map((c: any) => c.box.length);
  check("small changes are all of one size", new Set(sizes).size === 1, sizes.join());
}

// Snapshots
SNAPSHOT_AFTER.changes = 40;
check(
  "a snapshot is made when the log is long",
  await until(() => {
    void ann.k.sync();
    return ann.wire.home()!.snap > 0;
  }, 8000),
);
const parts1 = sql("SELECT id, now FROM sealed_part")[0].rows.length;
await add(ann, "One more");
await even(ann, bob);
await join(cat, code, "Cat");
await even(ann, bob, cat);
check("a phone that joins later starts from it", cat.k.home.digest === ann.k.home.digest && items(cat) === items(ann));
void parts1;
{
  // Bob is away for longer than the log is kept
  bob.k.detach();
  const was = bob.k.home.seq;
  for (let i = 0; i < 130; i++) {
    await add(ann, `Later ${i % 20}`, { qty: 1 + (i % 3) });
    if (i % 50 === 49) await ann.k.snapshot();
  }
  await until(() => ann.wire.home()!.first > was + 1, 9000);
  check(
    "old changes leave the server once two snapshots hold them",
    ann.wire.home()!.first > was + 1,
    JSON.stringify([ann.wire.home()!.first, was]),
  );
  bob.k.attach(bob.wire);
  await even(ann, bob);
  check("a phone long away catches up by the snapshot", bob.k.home.digest === ann.k.home.digest);
}
{
  const s0 = ann.wire.home()!;
  const n0 = sql("SELECT id FROM sealed_part")[0].rows.length;
  await add(ann, "Radishes");
  await ann.k.snapshot();
  const s1 = ann.wire.home()!,
    n1 = sql("SELECT id FROM sealed_part")[0].rows.length;
  check(
    "a snapshot after one change hands in only the pieces that changed",
    s1.snap > s0.snap && n1 - n0 <= 5,
    `${n1 - n0}`,
  );
}

// Closed and opened again
{
  const b2 = await Keeper.load(bob.store, bob.on);
  bob.k.end();
  bob.k = b2!;
  check(
    "a phone that starts again has its household before it has a connection",
    b2!.home.digest === ann.k.home.digest && items(bob) === items(ann),
  );
  bob.k.attach(bob.wire);
  await add(bob, "After a restart");
  await even(ann, bob, cat);
  check("…and goes on", items(ann).includes("After a restart") && ann.k.home.digest === cat.k.home.digest);
}

// Recovery
const rc = await cat.k.recovery();
check("a recovery code is 24 characters", /^[A-Z2-9]{24}$/.test(rc));
const cat2 = await phone();
cat2.k = await Keeper.recover(cat2.wire, cat2.store, cat2.on, { code: rc, label: "New" });
cat2.k.attach(cat2.wire);
await until(() => cat2.k.standing === "current");
check(
  "it signs a new phone in as the same person",
  cat2.k.standing === "current" && cat2.k.account === cat.k.account && cat2.k.home.people().length === 3,
);
await until(() => ann.k.home.epoch === 2, 15_000);
await even(ann, bob, cat, cat2);
check(
  "…and the household has a new key after it, which every phone took",
  ann.k.home.epoch === 2 && [ann, bob, cat, cat2].every(p => p.k.standing === "current" && p.k.home.epoch === 2),
  [ann, bob, cat, cat2].map(p => `${p.k.standing} ${p.k.home.epoch}`).join(),
);
check(
  "…and the invite from before goes on under it",
  (await until(() => ann.k.home.invite()?.code === code && ann.wire.inviteUntil() > 0, 15_000)) &&
    (await Keeper.peek(eve.wire, code))?.from !== undefined,
);
await add(cat2, "From the new phone");
await even(ann, bob, cat, cat2);
check("…and it goes on", items(ann).includes("From the new phone"));

{
  // The code goes on working, from the day it was made
  const una = await start(await phone(), "Una"),
    code = await una.k.recovery(),
    made = Number(sql(`SELECT at FROM sealed_recovery WHERE account_id = ${una.k.account}`)[0].rows[0][0]),
    stop: Wire = {
      ...eve.wire,
      call: async () => {
        throw new Error("it went on");
      },
    },
    tried = (code: string) => fails(Keeper.recover(stop, eve.store, eve.on, { code, label: "" })),
    more: Phone[] = [];
  for (const label of ["Second", "Third"]) {
    const e = una.k.home.epoch,
      p = await phone();
    p.k = await Keeper.recover(p.wire, p.store, p.on, { code, label });
    p.k.attach(p.wire);
    await until(() => p.k.standing === "current");
    check(
      `the same recovery code signs in one after the other (${label})`,
      p.k.standing === "current" && p.k.account === una.k.account,
      `${p.k.standing} ${p.k.why}`,
    );
    check(
      "…and is no longer kept on the device it was typed into",
      (await until(() => !p.k.me.code)) && !JSON.stringify((await p.store.load())!.me).includes(code),
    );
    await until(() => una.k.home.epoch > e, 15_000);
    more.push(p);
    await even(una, ...more);
  }
  check(
    "…with the day it was made",
    Number(([...una.c.db.mySealedCodes.iter()][0] as any).recoveryAt) === made && made > 0,
    `${made}`,
  );
  check("…also under the newest key", /went on/.test(await tried(code)));
  const c2 = await una.k.recovery();
  check("a new one ends it", /invalid/.test(await tried(code)) && /went on/.test(await tried(c2)));
  await una.k.noRecovery();
  check("…and deleted, there is none", /invalid/.test(await tried(c2)));
  for (const p of [una, ...more]) {
    p.k.end();
    p.c.disconnect();
  }
}
{
  // Cut off between coming in and making the code work again: it is made up for at the next start. Not once there is a
  // new one
  const vic = await start(await phone(), "Vic"),
    code = await vic.k.recovery(),
    cut = (w: Wire): Wire => ({
      ...w,
      call: async (r, a) => {
        if (r === "setSealedRecovery") throw new Error("no connection");
        return w.call(r, a);
      },
    }),
    comeIn = async () => {
      const p = await phone();
      p.k = await Keeper.recover(p.wire, p.store, p.on, { code, label: "" });
      p.k.attach(cut(p.wire));
      await until(() => p.k.standing === "current");
      await until(() => !vic.k.home.say("rekey"), 15_000);
      await until(() => !p.k.home.say("rekey") && p.k.standing === "current");
      return p;
    },
    again = async (p: Phone) => {
      p.k.end();
      p.k = (await Keeper.load(p.store, p.on))!;
      p.k.attach(p.wire);
      await until(() => p.k.standing === "current" && !p.k.me.code, 15_000);
    };
  const two = await comeIn(),
    was = two.k.me.code;
  await again(two);
  const three = await comeIn();
  check(
    "a device cut off as it came in makes the code work again when it is back",
    was === code && three.k.standing === "current" && three.k.account === vic.k.account,
    `${was === code} ${three.k.standing} ${three.k.why}`,
  );
  const c2 = await vic.k.recovery();
  await until(() => three.k.home.recoveries().length === 1);
  await again(three);
  const eva = await phone(),
    stop: Wire = {
      ...eva.wire,
      call: async () => {
        throw new Error("it went on");
      },
    };
  check(
    "…and leaves alone a new one made since",
    /invalid/.test(await fails(Keeper.recover(stop, eva.store, eva.on, { code, label: "" }))) &&
      /went on/.test(await fails(Keeper.recover(stop, eva.store, eva.on, { code: c2, label: "" }))),
  );
  for (const p of [vic, two, three, eva]) {
    p.k?.end();
    p.c.disconnect();
  }
}

{
  // A code made just after a new key, before there is a snapshot under it: whoever comes in by it waits for that, and
  // does not start with nothing
  const wes = await start(await phone(), "Wes");
  await add(wes, "Turnips");
  wes.k.detach();
  wes.k.attach({
    ...wes.wire,
    call: async (r, a) => {
      if (r === "commitSnapshot") throw new Error("no connection");
      return wes.wire.call(r, a);
    },
  });
  await until(() => wes.k.standing === "current");
  await wes.k.rekey();
  const code = await wes.k.recovery(),
    two = await phone();
  two.k = await Keeper.recover(two.wire, two.store, two.on, { code, label: "" });
  two.k.attach(two.wire);
  await sleep(700);
  const early = `${two.k.standing} ${two.k.home.seq}`;
  wes.k.detach();
  wes.k.attach(wes.wire);
  check(
    "a device that has only the new key waits for the snapshot under it",
    early === "behind 0" && (await until(() => two.k.standing === "current", 15_000)) && items(two) === "Turnips",
    `${early} ${two.k.standing} ${two.k.why}`,
  );
  // With a connection, the snapshot is there before the code is
  await wes.k.rekey();
  await wes.k.recovery();
  const h = wes.wire.home()!;
  check("…which a new recovery code brings along", h.snapEpoch === h.epoch, JSON.stringify([h.snapEpoch, h.epoch]));
  for (const p of [wes, two]) {
    p.k.end();
    p.c.disconnect();
  }
}

// Taking someone out
const ring1 = structuredClone(cat.k.me.ring),
  rc2 = await bob.k.recovery();
check("only an admin takes people out", /only an admin/.test(await fails(bob.k.rekey([cat.k.account]))));
await ann.k.rekey([cat.k.account]);
await until(() => cat.k.standing === "out" && cat2.k.standing === "out");
await even(ann, bob);
check(
  "a removed person's phones are all out",
  cat.k.standing === "out" &&
    cat2.k.standing === "out" &&
    ann.k.home.people().length === 2 &&
    ann.k.home.phones().length === 2,
);
await add(ann, "A secret");
await even(ann, bob);
{
  const row = [...ann.c.db.mySealedTail.iter()].at(-1) as any;
  let opened = false;
  for (const e of [1, 2, 3])
    try {
      (await import("../shared/seal.ts")).openFrom(ring1, "change", row.id, e, row.box);
      opened = true;
    } catch {
      /* as it should be */
    }
  check("…and what they had opens nothing written since", !opened && row.epoch === 3 && !ring1.keys[3]);
}
check("…while those who stay have the new key", items(bob).includes("A secret"));
{
  const b2 = await phone();
  b2.k = await Keeper.recover(b2.wire, b2.store, b2.on, { code: rc2, label: "" });
  b2.k.attach(b2.wire);
  await until(() => b2.k.standing === "current");
  check(
    "a recovery code made before new keys still works after them",
    b2.k.standing === "current" && b2.k.home.people().length === 2,
  );
  await even(ann, bob, b2);
  await until(() => ann.k.home.epoch === 4 && b2.k.home.epoch === 4, 15_000);
  await even(ann, bob, b2);
  await b2.k.rekey([], [bob.who]);
  await until(() => bob.k.standing === "out" && ann.k.home.phones().length === 2);
  check("a person takes out a phone of their own", bob.k.standing === "out" && ann.k.home.phones().length === 2);
  await even(ann, b2);
  // Leaving
  const acc = b2.k.account;
  await b2.k.leave();
  await until(() => ann.k.home.epoch === 6, 15_000);
  check(
    "when someone leaves, the next phone makes a new key",
    ann.k.home.epoch === 6 && !ann.k.home.people().some(p => p.account === acc),
    `${ann.k.home.epoch}`,
  );
  check("…and nothing of the household stays on the phone that left", (await b2.store.load()) === null);
  b2.c.disconnect();
}

// A server put back from an older copy
const code2 = await ann.k.invite();
const dan = await join(await phone(), code2, "Dan");
await even(ann, dan);
SNAPSHOT_AFTER.changes = 1000;
{
  const h = ann.wire.home()!,
    hid = Number(h.householdId),
    old = h.seq;
  const cells = sql(`SELECT chain, time FROM sealed_change WHERE key = '${hid}:${old}'`)[0].rows[0] as [string, number];
  for (let i = 0; i < 6; i++) await add(ann, `Newer ${i}`);
  await even(ann, dan);
  const had = ann.k.home.view("my_items").length;
  ann.k.detach();
  dan.k.detach();
  for (let n = old + 1; n <= old + 6; n++) sql(`DELETE FROM sealed_change WHERE key = '${hid}:${n}'`);
  sql(`UPDATE sealed_home SET seq = ${old}, chain = '${cells[0]}', time = ${cells[1]} WHERE household_id = ${hid}`);
  // Someone who was behind writes on the old copy before the others are back.
  const d2 = await phone(dan.token);
  d2.store = dan.store;
  await sleep(100);
  ann.k.attach(ann.wire);
  await until(() => ann.told.includes("went back"));
  check(
    "a phone that has more than the server puts it back, and says so",
    ann.told.includes("went back") && ann.wire.home()!.seq > old + 6 && ann.k.home.view("my_items").length === had,
  );
  dan.k.attach(dan.wire);
  await even(ann, dan);
  check(
    "…and the others go on from there",
    dan.k.standing === "current" &&
      dan.k.home.digest === ann.k.home.digest &&
      dan.k.home.view("my_items").length === had,
    dan.k.standing + " " + dan.k.why,
  );
  d2.c.disconnect();
}
{
  // This time a phone that was behind has already written on the old copy, past the number the others had.
  const h = ann.wire.home()!,
    hid = Number(h.householdId);
  await add(ann, "Common ground");
  await even(ann, dan);
  const old = ann.wire.home()!.seq,
    cells = sql(`SELECT chain, time FROM sealed_change WHERE key = '${hid}:${old}'`)[0].rows[0] as [string, number];
  dan.k.detach();
  for (let i = 0; i < 3; i++) await add(ann, `Only Ann has ${i}`);
  ann.k.detach();
  for (let n = old + 1; n <= old + 3; n++) sql(`DELETE FROM sealed_change WHERE key = '${hid}:${n}'`);
  sql(`UPDATE sealed_home SET seq = ${old}, chain = '${cells[0]}', time = ${cells[1]} WHERE household_id = ${hid}`);
  await sleep(200);
  dan.k.attach(dan.wire);
  await until(() => dan.k.standing === "current");
  for (let i = 0; i < 5; i++) await add(dan, `Only Dan has ${i}`);
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current" && items(ann).includes("Only Dan has 4"));
  await even(ann, dan);
  const all = items(ann);
  check(
    "two phones that went different ways after that come together, with nothing lost",
    [0, 1, 2].every(i => all.includes(`Only Ann has ${i}`)) &&
      [0, 1, 2, 3, 4].every(i => all.includes(`Only Dan has ${i}`)) &&
      items(dan) === all,
    `${ann.k.standing} ${dan.k.standing} ${dan.k.why}`,
  );
}

// The same with more phones, each of which has something the others lack: whatever comes back first, nothing is lost
{
  const c3 = await ann.k.invite(),
    eli = await join(await phone(), c3, "Eli"),
    all = [ann, dan, eli];
  await even(...all);
  /**
   * The server as it was: its last number, hash, time and key. (What it had by then is still there: no snapshot is
   * taken in between.)
   */
  const put = (was: HomeRow) => {
    const hid = Number(was.householdId);
    // As the server has them now: a phone may not have heard of the last one yet, and a change that stays behind would
    // stand in the way of a later one with its number.
    for (const [key] of sql(`SELECT key FROM sealed_change WHERE seq > ${was.seq}`)[0].rows as [string][])
      if (key.startsWith(`${hid}:`)) sql(`DELETE FROM sealed_change WHERE key = '${key}'`);
    sql(
      `UPDATE sealed_home SET seq = ${was.seq}, chain = '${was.chain}', time = ${was.time}, epoch = ${was.epoch} WHERE household_id = ${hid}`,
    );
  };
  const r = (p: Phone) =>
    items(p)
      .split(",")
      .filter(x => /^R\d/.test(x))
      .join();
  const away = async (p: Phone, reopen = false) => {
    if (reopen) {
      await p.k.keepCopy();
      p.k.end();
      p.k = (await Keeper.load(p.store, p.on))!;
    } else p.k.detach();
  };
  const has = (p: Phone, ...n: string[]) => n.every(x => items(p).split(",").includes(x));
  // Ann is behind and comes back first; Eli has more, and comes later
  await even(...all);
  const n1 = ann.wire.home()!;
  await add(ann, "R1 all");
  await even(...all);
  ann.k.detach();
  await add(eli, "R1 only Eli");
  await add(dan, "R1 only Dan");
  await even(dan, eli);
  await away(dan);
  await away(eli);
  put(n1);
  await sleep(150);
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current" && ann.wire.home()!.log === ann.k.me.log);
  await add(ann, "R1 Ann after");
  await add(ann, "R1 Ann after 2");
  eli.k.attach(eli.wire);
  await until(() => eli.k.standing === "current");
  dan.k.attach(dan.wire);
  const w1 = ["R1 all", "R1 only Eli", "R1 only Dan", "R1 Ann after", "R1 Ann after 2"];
  await until(() => all.every(p => has(p, ...w1)), 15_000);
  await even(...all);
  check(
    "a phone that has more than the one that put the household back adds to it, and wipes nothing",
    all.every(p => has(p, ...w1)),
    all.map(p => `${p.k.standing} ${p.k.why} ${r(p)}`).join("\n      "),
  );
  // Dan is behind and writes on the old copy; Ann, closed and opened since, puts it back; Eli has something nobody else
  // has
  await add(ann, "R2 all");
  await even(...all);
  const n2 = ann.wire.home()!;
  await away(dan);
  await add(eli, "R2 Ann and Eli");
  await even(ann, eli);
  await away(ann, true);
  await add(eli, "R2 only Eli");
  await until(() => has(eli, "R2 only Eli"));
  await away(eli, true);
  put(n2);
  await sleep(150);
  dan.k.attach(dan.wire);
  await until(() => dan.k.standing === "current");
  for (let i = 0; i < 4; i++) await add(dan, `R2 Dan ${i}`);
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current" && ann.wire.home()!.log === ann.k.me.log);
  eli.k.attach(eli.wire);
  const w2 = ["R2 all", "R2 Ann and Eli", "R2 only Eli", "R2 Dan 0", "R2 Dan 1", "R2 Dan 2", "R2 Dan 3"];
  await until(() => all.every(p => has(p, ...w2)), 15_000);
  await even(...all);
  check(
    "…also with apps closed and opened in between, whichever has what",
    all.every(p => has(p, ...w2)),
    all.map(p => `${p.k.standing} ${p.k.why} ${r(p)}`).join("\n      "),
  );
  check(
    "…and nothing counts twice",
    all.every(p =>
      p.k.home
        .view("my_items")
        .filter(x => /^R[12]/.test(x.name))
        .every(x => x.qty === 1),
    ),
    JSON.stringify(
      ann.k.home
        .view("my_items")
        .filter(x => /^R[12]/.test(x.name))
        .map(x => [x.name, x.qty]),
    ),
  );
  // Someone was taken out after the copy was made; a phone that has not heard of it comes back first
  await even(...all);
  const n3 = ann.wire.home()!;
  await away(dan);
  ann.k.attach({
    ...ann.wire,
    call: async (r, a) => {
      if (r === "commitSnapshot") throw new Error("no connection");
      return ann.wire.call(r, a);
    },
  });
  await until(() => ann.k.standing === "current");
  await ann.k.rekey([eli.k.account]);
  await until(() => eli.k.standing === "out");
  await until(() => ann.k.standing === "current");
  await away(ann);
  await sleep(200);
  put(n3);
  await sleep(150);
  dan.k.attach(dan.wire);
  await sleep(300);
  await add(dan, "R3 Dan");
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current" && dan.k.standing === "current" && has(ann, "R3 Dan"), 15_000);
  await even(ann, dan);
  check(
    "someone taken out after the copy was made stays out, whoever comes back first",
    [ann, dan].every(p => !p.k.home.phones().some(x => x.who === eli.who)) && has(dan, "R3 Dan"),
    JSON.stringify([ann.k.standing, dan.k.standing, ann.k.home.phones().length, dan.k.home.phones().length]),
  );
  eli.k.end();
  eli.c.disconnect();
}
// A household of three put back in turns, someone taken out meanwhile, and changes that hang together
{
  const c4 = await ann.k.invite(),
    fio = await join(await phone(), c4, "Fio"),
    gil = await join(await phone(), c4, "Gil"),
    hold = (p: Phone) =>
      ({
        ...p.wire,
        call: async (n: string, a: Record<string, unknown>) => {
          if (n === "commitSnapshot") throw new Error("no connection");
          return p.wire.call(n, a);
        },
      }) as Wire,
    all = [ann, dan, fio];
  await even(ann, dan, fio, gil);
  const was = ann.wire.home()!,
    put = (w: HomeRow) => {
      const hid = Number(w.householdId);
      for (let i = w.seq + 1; i <= ann.wire.home()!.seq; i++)
        sql(`DELETE FROM sealed_change WHERE key = '${hid}:${i}'`);
      sql(
        `UPDATE sealed_home SET seq = ${w.seq}, chain = '${w.chain}', time = ${w.time}, epoch = ${w.epoch} WHERE household_id = ${hid}`,
      );
    };
  for (const p of all) {
    p.k.detach();
    p.k.attach(hold(p));
  }
  await until(() => all.every(p => p.k.standing === "current"));
  const milk = uid(),
    eggs = uid(),
    l = ann.k.home.view("my_lists")[0]!.uid;
  const at = () => ({ clientAt: Date.now() });
  await ann.k.send(uid(), "addItemWithUnit", {
    ...at(),
    listUid: l,
    itemUid: milk,
    name: "T milk",
    qty: 1,
    note: "",
    unit: "",
  });
  await ann.k.send(uid(), "addItemWithUnit", {
    ...at(),
    listUid: l,
    itemUid: eggs,
    name: "T eggs",
    qty: 1,
    note: "",
    unit: "",
  });
  await even(...all);
  await dan.k.send(uid(), "editItemFields", {
    ...at(),
    itemUid: milk,
    name: "T milk",
    qty: 3,
    note: "the blue one",
    fields: 6,
  });
  await dan.k.send(uid(), "checkItemAt", { ...at(), itemUid: eggs, checked: true, storeUid: "" });
  await even(...all);
  fio.k.detach();
  await ann.k.rekey([gil.k.account]);
  await until(() => gil.k.standing === "out");
  await even(ann, dan);
  await add(ann, "T not for Gil");
  await even(ann, dan);
  ann.k.detach();
  dan.k.detach();
  put(was);
  await sleep(200);
  // Fio has not heard that Gil is out, and puts the household back first; then Dan, who has; then Ann
  fio.k.attach(fio.wire);
  await until(() => fio.k.standing === "current");
  await add(fio, "T Fio after");
  gil.k.attach(gil.wire);
  await sleep(300);
  dan.k.attach(dan.wire);
  await until(() => dan.k.standing === "current");
  ann.k.attach(ann.wire);
  await until(
    () =>
      all.every(
        p =>
          p.k.standing === "current" &&
          !p.k.home.phones().some(x => x.who === gil.who) &&
          items(p).includes("T not for Gil"),
      ),
    25_000,
  );
  await even(...all);
  const m = ann.k.home.view("my_items").find(x => x.name === "T milk"),
    e = ann.k.home.view("my_items").find(x => x.name === "T eggs");
  check(
    "put back by one who had not heard, someone taken out is out again by himself",
    all.every(p => !p.k.home.phones().some(x => x.who === gil.who)) && gil.k.standing === "out",
    `${gil.k.standing} ${all.map(p => p.k.home.phones().length)}`,
  );
  check(
    "changes about each other's items come back in their order",
    m?.qty === 3 && m.note === "the blue one" && e?.checked === true && items(ann).includes("T Fio after"),
    JSON.stringify([m?.qty, m?.note, e?.checked]),
  );
  gil.k.end();
  gil.c.disconnect();
  // The server went back, others went on in the same log, and its snapshots have passed the one who had more
  await even(...all);
  const w2 = ann.wire.home()!;
  dan.k.detach();
  await add(ann, "T Ann 1");
  await add(ann, "T Ann 2");
  await until(() => items(ann).includes("T Ann 2"));
  await ann.k.keepCopy();
  ann.k.detach();
  put(w2);
  await sleep(150);
  dan.k.attach(dan.wire);
  await until(() => dan.k.standing === "current");
  for (let k = 0; k < 3; k++) {
    await add(dan, `T Dan ${k}`);
    await dan.k.rekey();
    await until(() => dan.wire.home()!.snapEpoch === dan.wire.home()!.epoch, 8000);
  }
  ann.k.attach(ann.wire);
  await until(() => all.every(p => ["T Ann 1", "T Ann 2", "T Dan 2"].every(x => items(p).includes(x))), 15_000);
  check(
    "what only one phone had is there even when the household's snapshots have gone past it",
    all.every(p => ["T Ann 1", "T Ann 2", "T Dan 0", "T Dan 2"].every(x => items(p).includes(x))),
    all.map(p => `${p.k.standing} ${p.k.why}`).join(),
  );
  await even(...all);
  // The app is closed in the middle of taking another phone's log
  await ann.k.rekey([fio.k.account]);
  await until(() => fio.k.standing === "out");
  fio.k.end();
  fio.c.disconnect();
  await even(ann, dan);
}
// New rules on a household whose snapshot is at its last change, as after a new key
{
  await ann.k.rekey();
  await until(() => ann.wire.home()!.snap === ann.wire.home()!.seq, 8000);
  const h = ann.wire.home()!;
  sql(`UPDATE sealed_home SET rules = 0 WHERE household_id = ${Number(h.householdId)}`);
  await until(() => ann.wire.home()!.rules === 0, 2000);
  await add(dan, "T new rules");
  await even(ann, dan);
  check(
    "new rules start also where the snapshot is at the last change",
    h.snap === h.seq && ann.wire.home()!.rules === RULES && items(ann).includes("T new rules"),
    JSON.stringify([h.snap, h.seq, ann.wire.home()!.rules]),
  );
}
// A snapshot under the key before, that reaches the server just after the key changed
{
  await even(ann, dan);
  await add(ann, "T before the key");
  await even(ann, dan);
  let free = () => {},
    asked = false;
  const held = new Promise<void>(r => {
      free = r;
    }),
    slow = {
      ...ann.wire,
      call: async (n: string, a: Record<string, unknown>) => {
        if (n === "commitSnapshot" && !asked) {
          asked = true;
          await held;
        }
        return ann.wire.call(n, a);
      },
    } as Wire;
  ann.k.detach();
  ann.k.attach(slow);
  await until(() => ann.k.standing === "current");
  const made = ann.k.snapshot();
  await until(() => asked);
  await dan.k.rekey();
  free();
  const took = await made;
  check("a snapshot under the key before does not count once the key has changed", took === false, String(took));
  ann.k.detach();
  ann.k.attach(ann.wire);
  await until(() => ann.wire.home()!.snapEpoch === ann.wire.home()!.epoch);
  check(
    "…so an invite and a new key work right after",
    (await ann.k.invite()).length === 20 &&
      (await dan.k.rekey().then(
        () => true,
        () => false,
      )),
  );
  await even(ann, dan);
}
// The server went back to before someone joined, and the one who puts the household back never heard of them; the keys
// have the same number
{
  const c = await ann.k.invite();
  await even(ann, dan);
  const w = ann.wire.home()!,
    hid = Number(w.householdId);
  await add(dan, "T Dan alone");
  await even(ann, dan);
  dan.k.detach();
  const hal = await join(await phone(), c, "Hal");
  await even(ann, hal);
  await ann.k.rekey();
  await even(ann, hal);
  await until(() => ann.wire.home()!.snapEpoch === ann.wire.home()!.epoch);
  ann.k.detach();
  hal.k.detach();
  const snap = ann.wire.home()!,
    last = snap.seq;
  for (let i = w.seq + 1; i <= last; i++) sql(`DELETE FROM sealed_change WHERE key = '${hid}:${i}'`);
  sql(
    `UPDATE sealed_home SET seq = ${w.seq}, chain = '${w.chain}', time = ${w.time}, epoch = ${w.epoch}, snap = ${w.snap}, manifest = '${w.manifest}', snap_epoch = ${w.snapEpoch} WHERE household_id = ${hid}`,
  );
  await sleep(200);
  dan.k.attach(dan.wire);
  await until(() => dan.k.standing === "current" && dan.wire.home()!.log !== w.log);
  const n = dan.k.home.epoch;
  hal.k.attach(hal.wire);
  await until(() => ["out", "no key"].includes(hal.k.standing));
  await sleep(400);
  check(
    "someone the household's others never heard of is told so, and doesn't wait for a key",
    hal.k.standing === "out" && /no longer in the household/.test(hal.k.why),
    `${hal.k.standing} ${hal.k.why} key ${n} ${hal.k.home.epoch}`,
  );
  hal.k.end();
  await hal.wire
    .call("leaveSealed", { home: ann.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) })
    .catch(() => {});
  hal.c.disconnect();
  dan.k.detach();
  dan.k.attach(dan.wire);
  ann.k.attach(ann.wire);
  await even(ann, dan);
  check(
    "…and the others go on together",
    items(ann).includes("T Dan alone") && items(dan).includes("T before the key"),
  );
}
// An invite somebody has been sent, and a new key
{
  const eli = await start(await phone(), "Eli"),
    code = await eli.k.invite(),
    ends = eli.k.home.invite()!.until,
    rc = await eli.k.recovery(),
    e0 = eli.k.home.epoch,
    two = await phone();
  two.k = await Keeper.recover(two.wire, two.store, two.on, { code: rc, label: "" });
  two.k.attach(two.wire);
  await until(() => two.k.standing === "current");
  await until(() => eli.k.home.epoch > e0, 15_000);
  const fay = await phone(),
    t0 = Date.now();
  fay.k = await Keeper.join(fay.wire, fay.store, fay.on, { code, name: "Fay", label: "" });
  fay.k.attach(fay.wire);
  await until(() => fay.k.standing === "current" || fay.k.standing === "out");
  check(
    "an invite still works after a recovery code was used, under the new key",
    eli.k.home.epoch > e0 && fay.k.standing === "current" && eli.k.home.invite()?.code === code,
    `${eli.k.home.epoch} ${fay.k.standing} ${fay.k.why} ${Date.now() - t0} ms`,
  );
  check(
    "…and ends when it was going to, on the server too",
    (await until(() => eli.wire.inviteUntil() > 0)) &&
      eli.k.home.invite()?.until === ends &&
      eli.wire.inviteUntil() <= ends,
    `${eli.k.home.invite()?.until} ${ends} ${eli.wire.inviteUntil()}`,
  );
  // The server without the invite the household shows: whoever may, hands it in again
  sql(`DELETE FROM sealed_invite WHERE household_id = ${Number(eli.wire.home()!.householdId)}`);
  await sleep(200);
  await add(eli, "Endives");
  check("an invite the server lost is handed in again", await until(() => eli.wire.inviteUntil() > 0, 15_000));
  // Someone who leaves knows the code: then it ends, also when a recovery code is used right after
  const rc2 = await eli.k.recovery(),
    e1 = eli.k.home.epoch;
  await fay.k.leave();
  const three = await phone();
  three.k = await Keeper.recover(three.wire, three.store, three.on, { code: rc2, label: "" });
  three.k.attach(three.wire);
  await until(() => eli.k.home.epoch > e1, 15_000);
  await sleep(3500);
  const gus = await phone(),
    no = await fails(Keeper.join(gus.wire, gus.store, gus.on, { code, name: "Gus", label: "" }));
  check(
    "…and ends when someone has left, whatever else happened",
    /expired/.test(no) && eli.k.home.invite()?.code !== code,
    `${no} ${eli.k.home.invite()?.code === code}`,
  );
  // Turned off by hand, it stays off
  const c2 = await eli.k.invite();
  await eli.k.rekey();
  await sleep(3500);
  check("…and when it is turned off", !eli.k.home.invite() && !eli.wire.inviteUntil());
  void c2;
  for (const p of [eli, two, three, fay, gus]) {
    p.k?.end();
    p.c.disconnect();
  }
}
// A recovery code is used, and someone leaves while the new key is on its way: the invite they know ends all the same
{
  const ida = await start(await phone(), "Ida"),
    code = await ida.k.invite(),
    jo = await phone(),
    noKey = (w: Wire): Wire => ({
      ...w,
      call: async (r, a) => {
        if (r === "rekey" || r === "offerInvite") throw new Error("no connection");
        return w.call(r, a);
      },
    });
  jo.k = await Keeper.join(jo.wire, jo.store, jo.on, { code, name: "Jo", label: "" });
  jo.k.attach(noKey(jo.wire));
  await until(() => jo.k.standing === "current");
  await until(() => !ida.k.home.say("rekey"), 15_000);
  const rc = await ida.k.recovery(),
    e0 = ida.k.home.epoch;
  let left = false;
  ida.k.detach();
  ida.k.attach({
    ...ida.wire,
    call: async (r, a) => {
      if (r === "rekey" && !left) {
        left = true;
        await jo.k.leave();
      }
      return ida.wire.call(r, a);
    },
  });
  const kim = await phone();
  kim.k = await Keeper.recover(kim.wire, kim.store, kim.on, { code: rc, label: "" });
  kim.k.attach(noKey(kim.wire));
  await until(() => ida.k.home.epoch > e0 && left, 15_000);
  await sleep(3500);
  const lou = await phone(),
    no = await fails(Keeper.join(lou.wire, lou.store, lou.on, { code, name: "Lou", label: "" }));
  check(
    "…also when they leave while the key after a recovery code is being made",
    left && /expired/.test(no) && ida.k.home.invite()?.code !== code,
    `${left} ${no} ${ida.k.home.invite()?.code === code}`,
  );
  for (const p of [ida, jo, kim, lou]) {
    p.k?.end();
    p.c.disconnect();
  }
}
// An invite a member who is no admin puts in the household's state: no admin's device hands it in for them
{
  const ada = await start(await phone(), "Ada"),
    code = await ada.k.invite(),
    ben = await phone();
  ben.k = await Keeper.join(ben.wire, ben.store, ben.on, { code, name: "Ben", label: "" });
  ben.k.attach(ben.wire);
  await until(() => ben.k.standing === "current");
  await ada.k.rekey();
  await until(() => !ada.k.home.invite() && !ada.wire.inviteUntil() && !ben.k.home.invite(), 15_000);
  const own = newSecret("invite");
  await ben.k.tell("invite", { code: own });
  await until(() => ada.k.home.invite()?.code === own);
  await sleep(5000);
  const cy = await phone();
  check(
    "an invite a member who is no admin made is not handed in by an admin's device",
    !ada.wire.inviteUntil() && !(await Keeper.peek(cy.wire, own)),
    `${ada.wire.inviteUntil()}`,
  );
  const fresh = await ada.k.invite();
  check(
    "…nor when the admin opens the invite: they get a code of their own",
    fresh !== own &&
      ada.k.home.invite()?.code === fresh &&
      !(await Keeper.peek(cy.wire, own)) &&
      (await Keeper.peek(cy.wire, fresh))?.use === "invite",
  );
  for (const p of [ada, ben, cy]) {
    p.k?.end();
    p.c.disconnect();
  }
}
// Going over from one household to another: in one step, or not at all
{
  const uma = await start(await phone(), "Uma"),
    vic = await start(await phone(), "Vic"),
    code = await uma.k.invite(),
    hid = (p: Phone) => Number(p.wire.home()!.householdId),
    homes = (id: number) =>
      Number(sql(`SELECT household_id FROM sealed_home WHERE household_id = ${id}`)[0].rows.length);
  await add(uma, "Ugli");
  await add(vic, "Vanilla");
  const was = hid(vic),
    name = { name: "Vic", label: "Test" };
  sql(`UPDATE sealed_invite SET until = 1 WHERE household_id = ${hid(uma)}`);
  await sleep(200);
  const late = await fails(vic.k.switchTo({ code, ...name }, true));
  check(
    "with an invite that has ended nobody goes anywhere",
    /expired/.test(late) && hid(vic) === was && items(vic) === "Vanilla" && !vic.k.me.next,
    late,
  );
  const c2 = await uma.k.invite(),
    look = lookupOf(c2, "invite"),
    raw = await fails(
      vic.wire.call("switchSealed", {
        lookup: "0".repeat(64),
        home: vic.k.me.home,
        id: uid(),
        rules: 0,
        epoch: 0,
        box: new Uint8Array(0),
      }),
    );
  check(
    "…nor when it ends between the question and the step: the server undoes all of it",
    /expired/.test(raw) && homes(was) === 1 && hid(vic) === was,
    raw,
  );
  void look;
  const wes = await join(await phone(), await vic.k.invite(), "Wes");
  await until(() => vic.k.home.people().length === 2);
  const two = await fails(vic.k.switchTo({ code: c2, ...name }, true));
  check(
    "nor is a household ended that someone else is in by now",
    /someone else has joined/.test(two) && homes(was) === 1 && !vic.k.me.next,
    two,
  );
  const sole = await fails(vic.k.switchTo({ code: c2, ...name }, false));
  check("…nor left without an admin", /admin/.test(sole) && hid(vic) === was && !vic.k.me.next, sole);
  // Wes is no admin and may go; the others see that he has gone, and his answer is lost on the way
  const call = wes.wire.call;
  wes.wire.call = async (r, a) => {
    await call(r, a);
    if (r === "switchSealed") throw new Error("timeout: no answer");
  };
  const lost = await fails(wes.k.switchTo({ code: c2, name: "Wes", label: "Test" }, false));
  wes.wire.call = call;
  check(
    "when the answer is lost, however it is, the keys of both are on the phone",
    /timeout/.test(lost) && !!wes.k.me.next?.hello && wes.wire.home()?.pub === wes.k.me.next.home,
    `${lost} ${wes.wire.home()?.pub === uma.k.me.home}`,
  );
  const again = (await Keeper.load(wes.store, wes.on))!;
  wes.k = await Keeper.goOver(wes.store, wes.on, again);
  wes.k.attach(wes.wire);
  check(
    "…and it goes on from there after a restart",
    (await until(() => wes.k.standing === "current")) && items(wes) === "Ugli",
    `${wes.k.standing} ${wes.k.why}`,
  );
  check(
    "those left behind see that he has gone, and their household goes on",
    (await until(() => vic.k.home.people().length === 1 && vic.k.standing === "current")) && items(vic) === "Vanilla",
    `${vic.k.home.people().length} ${vic.k.standing}`,
  );
  // Vic is the only one there now: it ends as he goes, and its copy can be had back
  const kept = openDisk0();
  await vic.k.keepIn(kept);
  const c3 = await uma.k.invite();
  await vic.k.switchTo({ code: c3, ...name }, true);
  vic.k = await Keeper.goOver(vic.store, vic.on, vic.k);
  vic.k.attach(vic.wire);
  check(
    "the only person of a household goes over, and it ends",
    (await until(() => vic.k.standing === "current")) && items(vic) === "Ugli" && homes(was) === 0,
    `${vic.k.standing} ${items(vic)} ${homes(was)}`,
  );
  await vic.k.leave();
  await until(() => !vic.wire.home());
  const old = (await Keeper.load(kept, vic.on))!;
  vic.k = await Keeper.again(vic.wire, vic.store, vic.on, old, name);
  vic.k.attach(vic.wire);
  check(
    "what was left behind can be put back whole",
    (await until(() => vic.k.standing === "current")) && items(vic) === "Vanilla",
    `${vic.k.standing} ${items(vic)}`,
  );
  for (const p of [uma, vic, wes]) {
    p.k.end();
    p.c.disconnect();
  }
}
// What a household may hand in, and how many there may be a day
{
  const zed = await start(await phone(), "Zed"),
    hid = Number(zed.wire.home()!.householdId),
    day = Math.floor(Date.now() / 86_400_000);
  check(
    "boxes with keys are small",
    /bad key/.test(
      await fails(
        zed.wire.call("setInvite", { home: zed.k.me.home, lookup: "a".repeat(64), box: new Uint8Array(70_000) }),
      ),
    ),
  );
  sql(`UPDATE sealed_use SET bytes = ${64 * 1024 * 1024} WHERE household_id = ${hid}`);
  await sleep(200);
  const said = await fails(
    zed.wire.call("sealChange", { home: zed.k.me.home, id: uid(), rules: RULES, epoch: 1, box: new Uint8Array(600) }),
  );
  check("over a day's worth a household waits for the next", /today's limit/.test(said), said);
  sql(`UPDATE sealed_use SET day = ${day - 1} WHERE household_id = ${hid}`);
  await sleep(200);
  await add(zed, "Tomorrow's milk");
  check("…and goes on then", items(zed) === "Tomorrow's milk");
  // Full: small changes go on, so that something can be deleted, and past that only what must
  {
    const was = Number(zed.wire.home()!.bytes),
      change = (size: number) =>
        fails(
          zed.wire.call("sealChange", {
            home: zed.k.me.home,
            id: uid(),
            rules: RULES,
            epoch: zed.k.home.epoch,
            box: new Uint8Array(size),
          }),
        ),
      has = async (n: number) => {
        sql(`UPDATE sealed_home SET bytes = ${n} WHERE household_id = ${hid}`);
        await until(() => Number(zed.wire.home()!.bytes) === n);
      };
    await has(HOME_MAX);
    const big = await change(SMALL_BOX + 1);
    await add(zed, "Vinegar");
    check(
      "a full household takes small changes and no large ones",
      big.includes(NO_ROOM) && items(zed).includes("Vinegar"),
      `${big} ${items(zed)}`,
    );
    await has(SMALL_MAX);
    const small = await change(600);
    check("…up to a point", small.includes(NO_ROOM), small);
    const epoch = zed.k.home.epoch;
    await zed.k.rekey();
    check(
      "…and past it a new key can still be made, as when someone is taken out",
      await until(() => zed.k.home.epoch === epoch + 1 && zed.k.standing === "current"),
      `${zed.k.home.epoch} ${zed.k.standing}`,
    );
    await has(was);
  }
  sql(`UPDATE server_rules SET homes_a_day = 1 WHERE id = 0`);
  await sleep(200);
  const no = await phone(),
    full = await fails(Keeper.start(no.wire, no.store, no.on, { ...begin, name: "No", listUid: uid() }));
  sql(`UPDATE server_rules SET homes_a_day = 1000000 WHERE id = 0`);
  check("only so many households are started a day", /no new households can be created today/.test(full), full);
  sql(`UPDATE server_rules SET readable = false WHERE id = 0`);
  await sleep(200);
  const old = await fails(
    no.c.reducers.createHousehold({ householdName: "X", memberName: "X", listUid: uid(), code: "ABCDEFGHJKLM" }),
  );
  sql(`UPDATE server_rules SET readable = true WHERE id = 0`);
  check("and none in words, where that is off", /no longer supported/.test(old), old);
  zed.k.end();
  zed.c.disconnect();
  no.c.disconnect();
}
// Another device of the same person's
{
  const pia = await start(await phone(), "Pia"),
    rc = await pia.k.recovery(),
    inv = await pia.k.invite(),
    epoch = pia.k.home.epoch;
  await add(pia, "Olives");
  const { code, sign } = await pia.k.device(),
    ends = pia.k.home.links()[0]!.until,
    web = await phone();
  check(
    "a code for another device says whose it is, before it is used",
    JSON.stringify(await Keeper.peek(web.wire, code)) ===
      JSON.stringify({ from: "Pia", home: "Home", use: "device", pub: pia.k.me.home }) &&
      ends > Date.now() + 8 * 60_000 &&
      ends < Date.now() + 11 * 60_000,
  );
  check(
    "…and is no invite and no recovery code",
    /ended|expired/.test(await fails(Keeper.join(web.wire, web.store, web.on, { code, name: "X", label: "" }))) &&
      !web.c.db.myHousehold.count(),
  );
  web.k = await Keeper.link(
    {
      ...web.wire,
      call: async (n, a) => {
        await web.wire.call(n, a);
        throw new Error("timeout: no answer");
      },
    } as Wire,
    web.store,
    web.on,
    { code, label: "Computer" },
  ).catch(async () => (await Keeper.load(web.store, web.on))!);
  web.k.attach(web.wire);
  await until(() => web.k.standing === "current");
  await even(pia, web);
  check(
    "a browser signs in with it, as the same person, also when the answer was lost",
    web.k.standing === "current" &&
      web.k.account === pia.k.account &&
      items(web) === "Olives" &&
      pia.k.home.people().length === 1 &&
      pia.k.home.phones().length === 2,
    `${web.k.standing} ${web.k.why}`,
  );
  check("the phone that made it knows that it is used", pia.k.deviceCode(sign) === "used");
  await add(web, "Capers");
  await even(pia, web);
  check(
    "…and what it adds is that person's, on every phone",
    pia.k.home.view("my_items").find(x => x.name === "Capers")?.addedBy === "Pia",
  );
  const two = await phone();
  check(
    "the code is Can be used once",
    /ended|expired/.test(await fails(Keeper.link(two.wire, two.store, two.on, { code, label: "" }))) &&
      !two.c.db.myHousehold.count(),
  );
  check(
    "the recovery code and the invite are as they were, with the same key",
    pia.k.home.epoch === epoch &&
      [...pia.c.db.mySealedCodes.iter()][0].recoveryAt > 0n &&
      (await Keeper.peek(two.wire, inv))?.use === "invite",
  );
  const h = pia.wire.home()!,
    due = (time: number) => (pia.k as any).due({ ...h, time });
  const waits = due(Date.now() + 2 * 3600_000);
  await pia.k.rekey();
  await until(() => pia.wire.home()!.snapEpoch === pia.wire.home()!.epoch);
  await pia.k.device();
  await even(pia, web);
  check(
    "a new key follows the code, but not while an invite is out",
    waits === null && due(Date.now()) === null && due(Date.now() + 2 * 3600_000) === "key",
    String([waits, due(Date.now()), due(Date.now() + 2 * 3600_000)]),
  );
  const a = await pia.k.device(),
    b = await pia.k.device();
  check(
    "a new code ends the one before",
    (await Keeper.peek(two.wire, a.code)) === null && (await Keeper.peek(two.wire, b.code))?.use === "device",
  );
  check("…as the phone knows of both", pia.k.deviceCode(a.sign) === "ended" && pia.k.deviceCode(b.sign) === "open");
  await pia.k.noDevice();
  check("…and it can be taken back", (await Keeper.peek(two.wire, b.code)) === null);
  const c = await pia.k.device();
  sql(`UPDATE sealed_link SET until = 1 WHERE household_id = ${Number(h.householdId)}`);
  await sleep(200);
  check(
    "after its ten minutes it opens nothing",
    /ended|expired/.test(await fails(Keeper.link(two.wire, two.store, two.on, { code: c.code, label: "" }))),
  );
  const e = pia.k.home.epoch;
  await web.k.signOut();
  await until(() => pia.k.home.phones().length === 1 && pia.k.home.epoch > e && pia.k.standing === "current");
  check(
    "a device signs out alone: it keeps nothing, and the others get a new key",
    pia.k.home.phones().length === 1 &&
      pia.k.home.epoch > e &&
      (await web.store.load()) === null &&
      !web.c.db.myHousehold.count() &&
      pia.k.home.people().length === 1,
    `${pia.k.home.phones().length} ${pia.k.home.epoch} ${e}`,
  );
  check(
    "…but not a person's only one",
    /only device/.test(await fails(pia.k.signOut())) && pia.k.home.phones().length === 1,
  );
  await until(() => pia.k.standing === "current");
  // Right after a device has signed out, when a new key is owed: that comes first, not in the middle of the code's ten
  // minutes
  const d0 = await pia.k.device();
  await sleep(1500);
  check(
    "a code made while a new key is owed is good all the same",
    pia.k.deviceCode(d0.sign) === "open" && (await Keeper.peek(two.wire, d0.code))?.use === "device",
  );
  await pia.k.rekey();
  check("a new key ends a code, and the phone doesn't take it for used", pia.k.deviceCode(d0.sign) === "ended");
  // A device the server lists and the household does not: it used a code and never got in
  const h1 = await pia.k.device();
  await two.wire.call("joinLink", { lookup: lookupOf(h1.code, "device") });
  await sleep(300);
  check("(the server counts it)", [...pia.c.db.myDevices.iter()].length === 2 && !pia.k.others.length);
  check(
    "signing out next to a device that never got in is refused, and nothing is lost",
    /only device/.test(await fails(pia.k.signOut())) &&
      (await pia.store.load()) !== null &&
      [...pia.c.db.myDevices.iter()].length === 2 &&
      items(pia).includes("Olives"),
  );
  await two.wire.call("leaveSealed", { home: pia.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) });
  const d = await pia.k.device();
  web.k = await Keeper.link(web.wire, web.store, web.on, { code: d.code, label: "Computer" });
  web.k.attach(web.wire);
  await until(() => web.k.standing === "current");
  check(
    "it can come back with another code",
    web.k.standing === "current" && web.k.account === pia.k.account,
    web.k.why,
  );
  two.k = await Keeper.recover(two.wire, two.store, two.on, { code: rc, label: "" });
  two.k.attach(two.wire);
  await until(() => two.k.standing === "current", 15_000);
  check(
    "after all that the recovery code still works",
    two.k.standing === "current" && two.k.account === pia.k.account,
    `${two.k.standing} ${two.k.why}`,
  );
  for (const p of [pia, web, two]) {
    p.k.end();
    p.c.disconnect();
  }
}
// Steps broken off halfway
{
  const flaky = (w: Wire, name: string, when: "before" | "after", times = 1): Wire => ({
    ...w,
    call: async (r, a) => {
      if (r !== name || times-- <= 0) return w.call(r, a);
      if (when === "after") await w.call(r, a);
      throw new Error("no connection");
    },
  });
  const old = await ann.k.recovery();
  ann.k.detach();
  ann.k.attach(flaky(ann.wire, "setSealedRecovery", "before"));
  await until(() => ann.k.standing === "current");
  const e = await fails(ann.k.recovery());
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current");
  const p = await phone();
  p.k = await Keeper.recover(p.wire, p.store, p.on, { code: old, label: "" });
  p.k.attach(p.wire);
  await until(() => p.k.standing === "current");
  check(
    "a new recovery code that did not get through leaves the old one working",
    !!e && p.k.standing === "current" && p.k.account === ann.k.account,
    `${e} ${p.k.standing} ${p.k.why}`,
  );
  await until(() => !ann.k.home.say("rekey"), 15_000);
  await even(ann, dan, p);
  await ann.k.rekey([], [p.who]);
  await until(() => p.k.standing === "out");
  p.k.end();
  p.c.disconnect();
  await even(ann, dan);
  // The household is put back as a new one, over a connection that keeps breaking
  const q = await start(await phone(), "Quin");
  await add(q, "Walnuts");
  await until(() => items(q) === "Walnuts");
  await q.k.keepCopy();
  for (const t of ["member", "device"]) sql(`DELETE FROM ${t} WHERE identity = 0x${q.who}`);
  await until(() => q.k.standing === "out");
  let left = 0;
  for (const [name, when] of [
    ["startSealed", "after"],
    ["putPart", "before"],
    ["putPart", "after"],
    ["replaceLog", "after"],
  ] as const) {
    q.k.end();
    const held = (await Keeper.load(q.store, q.on))!;
    if (held.me.next === undefined && !held.home.phones().length) break;
    try {
      q.k = held;
      q.k = await Keeper.again(flaky(q.wire, name, when), q.store, q.on, held, { name: "Quin", label: "" });
    } catch {
      left++;
    }
  }
  q.k.end();
  q.k = (await Keeper.load(q.store, q.on))!;
  if (q.k.me.next) q.k = await Keeper.again(q.wire, q.store, q.on, q.k, { name: "Quin", label: "" });
  q.k.attach(q.wire);
  await until(() => q.k.standing === "current");
  await add(q, "Hazelnuts");
  check(
    "putting a household back survives a connection that breaks at every step",
    left === 4 && q.k.standing === "current" && items(q) === "Hazelnuts,Walnuts",
    `${left} ${q.k.standing} ${q.k.why} ${items(q)}`,
  );
  q.k.end();
  q.c.disconnect();
}
{
  // An upload that broke off goes on where it was, and leaves nothing behind
  const count = () =>
    sql(`SELECT id FROM sealed_part WHERE household_id = ${Number(ann.wire.home()!.householdId)}`)[0].rows
      .length as number;
  let puts = 0;
  const stops: Wire = {
    ...ann.wire,
    call: async (r, a) => {
      if (r === "putPart" && ++puts > 5) throw new Error("no connection");
      return ann.wire.call(r, a);
    },
  };
  await until(() => !ann.k.home.say("rekey"));
  await even(ann, dan);
  dan.k.detach();
  ann.k.detach();
  ann.k.attach(stops);
  await until(() => ann.k.standing === "current");
  await ann.k.rekey();
  await sleep(3200);
  const s0 = ann.wire.home()!.snap,
    n0 = count();
  for (let i = 0; i < 6; i++) {
    puts = 0;
    await fails(ann.k.snapshot());
  }
  const n1 = count();
  ann.k.attach(ann.wire);
  await until(() => ann.k.standing === "current");
  await ann.k.snapshot();
  check(
    "an upload that breaks off again and again does not pile up, and gets there",
    n1 - n0 <= 30 && (await until(() => ann.wire.home()!.snap > s0, 5000)),
    `${n0} ${n1} ${s0} ${ann.wire.home()!.snap}`,
  );
  dan.k.attach(dan.wire);
  await even(ann, dan);
}

// A piece of a snapshot comes back to what it was: a recipe is added beside another, changed and deleted. Its ID is then
// the one it had, and the server let go of that piece two snapshots ago.
{
  dan.k.detach();
  const first = uid(),
    beside = (() => {
      for (;;) {
        const u = uid();
        if (hash2(u)[0] % 64 === hash2(first)[0] % 64) return u;
      }
    })();
  const said: string[] = [];
  const step = async (r: string, a: Record<string, unknown>) => {
    await ann.k.send(uid(), r, { clientAt: Date.now(), ...a });
    await until(() => ann.k.standing === "current");
    said.push(await fails(ann.k.snapshot()));
  };
  const recipe = (recipeUid: string, name: string) => ({
    recipes: [{ recipeUid, name, source: "", servings: "", ingredients: "1 egg", steps: "", notes: "", tags: "" }],
  });
  const now = () => JSON.stringify(ann.k.home.manifest().pieces[`recipe:${hash2(first)[0] % 64}`]);
  await step("putRecipes", recipe(first, "Stew"));
  const before = now();
  await step("putRecipes", recipe(beside, "Soup"));
  await step("putRecipes", recipe(beside, "Pie"));
  const between = now();
  await step("deleteRecipe", { recipeUid: beside });
  check("(a piece of the household is what it was)", before === now() && before !== between, `${before} ${now()}`);
  check("a piece that comes back is handed in again", said.join("") === "", said.join(" | "));
  const h = ann.wire.home()!;
  check("…and the snapshot is there", h.snap === h.seq, `${h.snap} ${h.seq}`);
  dan.k.attach(dan.wire);
  await even(ann, dan);
}

// Two phones that come to differ by a fault in the app
{
  ann.k.home.db.tables.item!.insert({
    ...ann.k.home.db.tables.item!.iter()[0]!,
    uid: "from-nowhere",
    name: "Ghost",
    key: "ghost",
  });
  check("(one phone's state is made wrong)", ann.k.home.digest !== dan.k.home.digest);
  await add(dan, "A");
  await add(dan, "B");
  await until(() => !items(ann).includes("Ghost"));
  await even(ann, dan);
  check(
    "a phone whose state is wrong finds out by the others' changes, and builds it anew",
    !items(ann).includes("Ghost") &&
      ann.k.home.digest === dan.k.home.digest &&
      ann.broke.some(x => /this one was wrong/.test(x)),
  );
}

// A server that lies. The wire is the real one with one thing changed.
{
  const lie = async (change: (w: Wire, real: Wire) => Partial<Wire>, then?: () => Promise<unknown>) => {
    const p = dan,
      told: string[] = [],
      held: Store = {
        load: async () => ({ me: structuredClone(saved.me), copy: saved.copy, changes: [...saved.changes] }),
        me: async () => {},
        changes: async () => {},
        copy: async () => {},
        recent: async () => [],
        lost: async () => {},
        clear: async () => {},
      },
      k = (await Keeper.load(held, { changed() {}, settled() {}, tell: w => told.push(w), broke() {} }))!,
      w: Wire = { ...p.wire };
    Object.assign(w, change(w, p.wire));
    k.attach(w);
    await then?.();
    for (let i = 0; i < 15; i++) {
      await k.sync();
      await sleep(20);
    }
    const s = {
      standing: k.standing,
      why: k.why,
      told,
      items: k.home
        .view("my_items")
        .map(x => x.name)
        .join(),
      epoch: k.home.epoch,
      ring: k.me.ring,
    };
    k.end();
    return s;
  };
  await dan.k.keepCopy();
  dan.k.detach();
  const saved = (await dan.store.load())!;
  const bad = (r: ChangeRow, box: Uint8Array): ChangeRow => ({ ...r, box });
  const real = () => ann.wire.home()!,
    base = dan.k.home;
  await add(ann, "Honest one");
  await add(ann, "Honest two");
  await until(() => dan.wire.home()!.seq === real().seq);
  const alter =
    (f: (r: ChangeRow) => ChangeRow) =>
    (_w: Wire, r: Wire): Partial<Wire> => {
      const rows = () => {
        let chain = base.chain;
        return r
          .tail()
          .filter(x => x.seq > base.seq)
          .sort((a, b) => a.seq - b.seq)
          .map(f)
          .map(x => ({ ...x, chain: (chain = chainOf(chain, x)) }));
      };
      return {
        tail: rows,
        home: () => ({ ...r.home()!, chain: rows().at(-1)!.chain }),
        call: async () => {
          throw new Error("refused");
        },
      };
    };
  const a = await lie(
    alter(r => {
      const b = r.box.slice();
      b[40]! ^= 1;
      return bad(r, b);
    }),
  );
  check(
    "a change whose box was tampered with counts for nothing, and the phone says so",
    !a.items.includes("Honest") && a.told.includes("unreadable"),
  );
  const b = await lie(alter(r => ({ ...r, time: 5 })));
  check("a stamp that goes back stops the phone", b.standing === "stopped", b.standing);
  const c = await lie(alter(r => ({ ...r, time: Date.now() + 40 * 24 * 3600_000 })));
  check("…and one far ahead holds it up, to look again", c.standing === "clock", c.standing);
  const evil = newKeys(),
    epoch = real().epoch,
    planted = nextRing({ ...dan.k.me.ring, epoch }),
    mine = { ...planted, keys: { ...planted.keys } };
  const d = await lie((_w, r) => ({
    home: () => ({ ...r.home()!, epoch: epoch + 1 }),
    key: () => ({ epoch: epoch + 1, box: sealTo(dan.k.me.keys.box.pub, "phone", mine) }),
  }));
  check("a key the server made is not taken", d.epoch === epoch && !d.ring.keys[epoch + 1]);
  const fake = (id: string, r: string, args: object, e = epoch) => ({
    id,
    box: sealFor({ ...dan.k.me.ring, epoch: e }, "change", id, {
      m: JSON.stringify({ v: 1, r, a: args, at: base.seq, chain: base.chain, digest: base.digest }),
      by: evil.sign.pub,
      sig: "0".repeat(128),
    }),
  });
  const e1 = await lie(
    alter(r => ({
      ...r,
      ...fake(r.id, "addItemWithUnit", {
        changeId: r.id,
        clientAt: Date.now(),
        listUid: "x",
        itemUid: uid(),
        name: "Planted",
        qty: 1,
        note: "",
        unit: "",
      }),
    })),
  );
  check("a change signed by nobody on the list counts for nothing", !e1.items.includes("Planted"));
  const snap0 = real();
  const f = await lie((_w, r) => ({
    home: () => ({
      ...r.home()!,
      log: "f".repeat(32),
      snap: snap0.seq + 50,
      seq: snap0.seq + 50,
      chain: "0".repeat(64),
    }),
  }));
  check(
    "another log that no phone of the household signed is not taken",
    f.standing !== "current" &&
      f.items ===
        base
          .view("my_items")
          .map(x => x.name)
          .join(),
    f.standing,
  );
  // A household made up by the server, or by it and someone who left with an older key: handed to a phone as the
  // snapshot it should take
  const forged = (ring: Ring, by: Keys, box: Ring, epoch: number, log = real().log) => {
    const id = dan.k.me.home,
      base0 = dan.k.home,
      h = Home.moved(
        id,
        {},
        {
          number: "1",
          name: "Home",
          mark: markOf(ring, epoch),
          calendar: "",
          people: [{ account: "9", name: "Ann" }],
          phones: [{ who: "ee", account: "9", box: by.box.pub, sign: by.sign.pub, label: "" }, ...base0.phones()],
          done: [],
        },
      );
    h.renew({ seq: base0.seq + 700, time: Date.now(), chain: "f".repeat(64), epoch, mark: markOf(ring, epoch) });
    const m = h.manifest(),
      boxes = new Map<string, Uint8Array>(),
      parts: Record<string, object> = {},
      lock = { ...ring, epoch };
    for (const n of Object.keys(m.pieces)) {
      const p = hex(random(16)),
        b = sealFor(lock, "part", p, h.piece(n).text);
      boxes.set(p, b);
      parts[n] = { id: p, epoch, sha: hashBox(b) };
    }
    const mid = hex(random(16)),
      text = JSON.stringify({ ...m, epoch, parts });
    boxes.set(
      mid,
      sealFor(lock, "part", mid, { m: text, by: by.sign.pub, sig: sign(by.sign, "snapshot", id, log, text) }),
    );
    return (_w: Wire, r: Wire): Partial<Wire> => ({
      home: () => ({
        ...r.home()!,
        log,
        epoch,
        seq: h.seq,
        snap: h.seq,
        first: h.seq + 1,
        chain: h.chain,
        manifest: mid,
      }),
      key: () => ({ epoch: box.epoch, box: sealTo(dan.k.me.keys.box.pub, "phone", box) }),
      tail: () => [],
      ask: async (_p, a) =>
        (a.ids as string[]).filter(i => boxes.has(i)).map(i => ({ id: i, epoch, box: boxes.get(i)! })),
      call: async () => {
        throw new Error("refused");
      },
    });
  };
  const held = (x: Awaited<ReturnType<typeof lie>>) =>
    x.standing !== "current" &&
    x.items ===
      base
        .view("my_items")
        .map(i => i.name)
        .join();
  const his = { ...newRing(), home: dan.k.me.home },
    mk = (e: number): Ring => ({ ...his, epoch: e, keys: { [e]: his.keys[1]! } });
  const h1 = await lie(forged(mk(epoch), evil, mk(epoch), epoch));
  check(
    "a household the server made up is not taken, with its key in the phone's box",
    held(h1) && h1.ring.keys[epoch] === dan.k.me.ring.keys[epoch],
    h1.standing,
  );
  const h2 = await lie(forged(mk(epoch + 1), evil, mk(epoch + 1), epoch + 1));
  check("…nor with a newer key than the phone has", held(h2) && !h2.ring.keys[epoch + 1], h2.standing);
  const before1 = { ...dan.k.me.ring, epoch: epoch - 1, keys: { [epoch - 1]: "c".repeat(64) } },
    h3 = await lie(forged({ ...before1 }, evil, dan.k.me.ring, epoch - 1));
  check("…nor one under a key that is out of use", held(h3), h3.standing);
  const h4 = await lie(forged(mk(epoch + 1), evil, nextRing({ ...mk(epoch), links: dan.k.me.ring.links }), epoch + 1));
  check("…nor with a chain of keys that starts at one of its own", held(h4) && h4.epoch === epoch, h4.standing);
  const h5 = await lie(forged(mk(epoch + 1), evil, mk(epoch + 1), epoch + 1, "e".repeat(32)));
  check("…nor as a new log", held(h5), h5.standing);
  {
    // A server that says it went back, and plays an old change of Ann's again as if it were news
    const id = uid(),
      it = ann.k.home.view("my_items").find(x => x.name === "Honest one")!;
    await ann.k.send(id, "editItemFields", {
      clientAt: Date.now(),
      itemUid: it.uid,
      name: "Honest one",
      qty: 7,
      note: "",
      fields: 2,
    });
    await sleep(100);
    const old = ann.wire.tail().find(c => c.id === id)!;
    const got: string[] = [],
      sees: string[] = [];
    const saved2 = await (async () => {
        await ann.k.keepCopy();
        return (await ann.store.load())!;
      })(),
      k = (await Keeper.load(
        {
          load: async () => ({ me: structuredClone(saved2.me), copy: saved2.copy, changes: [] }),
          me: async () => {},
          changes: async () => {},
          copy: async () => {},
          recent: async () => [],
          lost: async () => {},
          clear: async () => {},
        },
        { changed() {}, settled() {}, tell: w => sees.push(w), broke() {} },
      ))!;
    k.home.db.tables.done!.id.delete(id); // as it is once 500 more changes have come
    const n = k.home.seq,
      row: ChangeRow = { ...old, seq: n + 1, time: Date.now(), chain: "" };
    row.chain = chainOf("f".repeat(64), row);
    k.attach({
      ...ann.wire,
      home: () => ({ ...ann.wire.home()!, seq: n + 1, chain: row.chain, first: n + 1, snap: 0 }),
      tail: () => [row],
      ask: async (p, a) =>
        p === "sealedChanges" ? (Number((a as any).after) <= n ? [{ ...row }] : []) : ann.wire.ask(p, a),
      call: async r => {
        got.push(r);
        if (r === "replaceLog") throw new Error("refused");
      },
    });
    k.home.db.tables.item!.uid.update({ ...k.home.db.tables.item!.uid.find(it.uid), qty: 1 });
    for (let i = 0; i < 4; i++) {
      await k.sync();
      await sleep(30);
    }
    check(
      "an old change played back as news from a server that went back is left out",
      k.home.db.tables.item!.uid.find(it.uid).qty === 1 && got.includes("replaceLog"),
      JSON.stringify([k.home.db.tables.item!.uid.find(it.uid).qty, got.length]),
    );
    k.end();
  }
  {
    // The keys behind a recovery code, swapped by the server with the help of someone who saw the code's public half
    const code = await ann.k.recovery(),
      { codeKeys } = await import("../shared/seal.ts"),
      fakeRing = mk(epoch),
      pub = codeKeys(code, "recovery").box.pub,
      wire: Wire = {
        ...eve.wire,
        ask: async (p, a) =>
          ((await eve.wire.ask(p, a)) as any[]).map(r => ({
            ...r,
            epoch,
            box: sealTo(pub, "recovery", { ...fakeRing, home: r.home }),
          })),
        call: async () => {
          throw new Error("it went on");
        },
      };
    check(
      "a recovery code is not led into a household the server made up",
      /other keys/.test(await fails(Keeper.recover(wire, eve.store, eve.on, { code, label: "" }))),
    );
    check(
      "…and with the real one it goes on",
      /went on/.test(
        await fails(Keeper.recover({ ...wire, ask: eve.wire.ask }, eve.store, eve.on, { code, label: "" })),
      ),
    );
  }
  const g = await lie((_w, r) => ({ home: (): HomeRow => ({ ...r.home()!, rules: 99 }) }));
  check("a household on newer rules asks for a newer app, and nothing is sent", g.standing === "old app");
  dan.k.attach(dan.wire);
  await even(ann, dan);
  check(
    "…and the phone goes on with the honest server",
    dan.k.standing === "current" && items(dan).includes("Honest two"),
  );
}

// A new version of the app with other rules, on a household from before it
{
  const hid = Number(ann.wire.home()!.householdId);
  sql(`UPDATE sealed_home SET rules = 0 WHERE household_id = ${hid}`);
  await until(() => ann.wire.home()!.rules === 0, 2000);
  await Promise.all([add(ann, "Under new rules"), add(dan, "Under them too")]);
  await even(ann, dan);
  const h = ann.wire.home()!;
  check(
    "the first phone with new rules starts them from a snapshot, and no change is lost",
    h.rules === RULES &&
      h.snap > 0 &&
      ["Under new rules", "Under them too"].every(n => items(ann).includes(n) && items(dan).includes(n)),
    JSON.stringify([h.rules, h.snap]),
  );
}

// Coming in with a newer app than the household has seen, and nobody there who could start its rules: the only device
// is lost
for (const by of ["recovery", "invite", "device"] as const) {
  const one = await start(await phone(), "One"),
    code =
      by === "recovery" ? await one.k.recovery() : by === "invite" ? await one.k.invite() : (await one.k.device()).code;
  await add(one, "Plums");
  const hid = Number(one.wire.home()!.householdId);
  one.k.end();
  one.c.disconnect();
  await sleep(300);
  sql(`UPDATE sealed_home SET rules = ${RULES - 1} WHERE household_id = ${hid}`);
  const two = await phone(),
    h = { code, label: "" };
  two.k =
    by === "recovery"
      ? await Keeper.recover(two.wire, two.store, two.on, h)
      : by === "device"
        ? await Keeper.link(two.wire, two.store, two.on, h)
        : await Keeper.join(two.wire, two.store, two.on, { ...h, name: "Two" });
  two.k.attach(two.wire);
  await until(() => two.k.standing === "current", 15_000);
  check(
    `a code gets in after an update, with nobody else there (${by})`,
    two.k.standing === "current" && items(two) === "Plums",
    `${two.k.standing} | ${two.k.why}`,
  );
  check(
    "…and starts the new rules",
    (await until(() => two.wire.home()!.rules === RULES, 15_000)) &&
      !(await add(two, "Pears")).refused &&
      items(two) === "Pears,Plums",
  );
  two.k.end();
  two.c.disconnect();
}

// Joining and signing in just as the household gets a new key
{
  const c1 = await ann.k.invite(),
    kim = await phone();
  kim.k = await Keeper.join(kim.wire, kim.store, kim.on, { code: c1, name: "Kim", label: "" });
  await ann.k.rekey();
  kim.k.attach(kim.wire);
  await until(() => kim.k.standing === "out");
  check(
    "someone whose invite ended while they were joining is told to ask for a new one",
    kim.k.standing === "out" && /Ask for a new invite/.test(kim.k.why),
    `${kim.k.standing} ${kim.k.why}`,
  );
  kim.k.end();
  await kim.wire.call("leaveSealed", { home: ann.k.me.home, id: uid(), rules: 0, epoch: 0, box: new Uint8Array(0) });
  check("…and that phone can take itself out", !kim.c.db.myHousehold.count());
  kim.c.disconnect();
  await even(ann, dan);
  const rc = await dan.k.recovery(),
    lee = await phone();
  lee.k = await Keeper.recover(lee.wire, lee.store, lee.on, { code: rc, label: "" });
  await ann.k.rekey();
  lee.k.attach(lee.wire);
  await until(() => lee.k.standing === "current", 15_000);
  check(
    "a recovery code still gets in when the key changed on the way",
    lee.k.standing === "current" && lee.k.account === dan.k.account,
    `${lee.k.standing} ${lee.k.why}`,
  );
  await until(() => !ann.k.home.say("rekey") && !lee.k.me.code, 15_000);
  await even(ann, dan, lee);
  await dan.k.rekey([], [lee.who]);
  await until(() => lee.k.standing === "out");
  lee.k.end();
  lee.c.disconnect();
  await even(ann, dan);
}
// A household in words moves over, by a phone whose clock is ahead
{
  const mo = await phone(),
    nat = await phone(),
    code = Array.from({ length: 12 }, () => "ABCDEFGHJK"[Math.floor(Math.random() * 10)]).join(""),
    kids = [mo, nat],
    ks = new Map(kids.map(p => [p.who, newKeys()])),
    list = uid();
  await mo.c.reducers.createHousehold({ householdName: "Home", memberName: "Mo", listUid: list, code });
  await nat.c.reducers.join({ code, memberName: "Nat" });
  await mo.c.reducers.addItem({
    changeId: uid(),
    clientAt: BigInt(Date.now()),
    listUid: list,
    itemUid: uid(),
    name: "Bread",
    qty: 1,
    note: "",
  });
  const o = () => ({
    keys: ks.get(mo.who)!,
    number: String([...mo.c.db.myHousehold.iter()][0].id),
    name: "Home",
    calendar: "",
    people: [...mo.c.db.myPeople.iter()].map((p: any) => ({ account: String(p.accountId), name: p.name })),
    phones: [...mo.c.db.myPhoneKeys.iter()]
      .filter((p: any) => p.box)
      .map((p: any) => ({ who: p.who, account: String(p.accountId), box: p.box, sign: p.sign, label: p.label })),
    progress() {},
    alike: () => "",
  });
  check(
    "a phone whose keys are not with the server can't move the household away from itself",
    /not ready yet/.test(await fails(Keeper.move(mo.wire, mo.store, mo.on, o()))) &&
      [...mo.c.db.myItems.iter()].length === 1,
  );
  for (const p of kids) await p.c.reducers.registerKeys({ box: ks.get(p.who)!.box.pub, sign: ks.get(p.who)!.sign.pub });
  await sleep(150);
  const real = Date.now;
  Date.now = () => real() + 90_000;
  mo.k = await Keeper.move(mo.wire, mo.store, mo.on, o());
  Date.now = real;
  mo.k.attach(mo.wire);
  await until(() => !!nat.wire.home());
  nat.k = (await Keeper.adopt(nat.wire, nat.store, nat.on, ks.get(nat.who)!))!;
  nat.k.attach(nat.wire);
  await until(() => nat.k.standing === "current" && mo.k.standing === "current");
  await add(nat, "Eggs");
  await add(mo, "Butter");
  await even(mo, nat);
  check(
    "a household moved by a phone whose clock is ahead goes on at once",
    mo.k.standing === "current" && nat.k.standing === "current" && items(nat) === "Bread,Butter,Eggs",
    `${mo.k.standing} ${mo.k.why} ${items(nat)}`,
  );
  const old = [...nat.c.db.myLists.iter()];
  check(
    "an app from before is told to start again, on a list whose changes will count",
    old.length === 1 && old[0].name === "Close the app and open it again" && old[0].uid === list,
  );
  // Admins from before a claim
  const a = mo.wire.account(),
    b = nat.wire.account();
  sql(`UPDATE last_day SET day = 100 WHERE account_id = ${a}`);
  await nat.wire.call("claimAdmin", {});
  const pia = await phone();
  await join(pia, await nat.k.invite(), "Pia");
  await even(mo, nat, pia);
  await nat.wire.call("setOwner", { accountId: BigInt(pia.wire.account()), owner: true });
  check(
    "who claimed to be an admin can't take the old one out, nor by their phones, nor through someone else",
    (
      await Promise.all(
        [
          nat.k.rekey([a]),
          nat.k.rekey([], [mo.who]),
          pia.k.rekey([a]),
          pia.wire.call("setOwner", { accountId: BigInt(a), owner: false }),
        ].map(fails),
      )
    ).every(x => /for 30 days/.test(x)),
  );
  check(
    "…and the old one can take them out",
    !(await fails(mo.k.rekey([b]))) && (await until(() => nat.k.standing === "out")),
  );
  for (const p of [mo, nat, pia]) {
    p.k.end();
    p.c.disconnect();
  }
}

// Households nobody opens: 12 months, or 30 days with one member, 5 changes and 8 KB, and 7 days
{
  const today = Math.floor(Date.now() / 86_400_000),
    run = (name: string, args: object) =>
      execFileSync("bin/stdb", ["call", "-s", "http://127.0.0.1:3011", DB, name, JSON.stringify(args)], {
        cwd: root,
        stdio: "ignore",
      });
  const look = () => run("check_unopened", { id: 0, at: { Time: { __timestamp_micros_since_unix_epoch__: 1 } } }),
    hid = (p: Phone) => Number(p.c.db.mySealed.iter().next().value.householdId),
    away = (p: Phone, days: number) =>
      void sql(`UPDATE last_day SET day = ${today - days} WHERE account_id = ${p.wire.account()}`),
    due = (h: number) =>
      Number(sql(`SELECT delete_at FROM household_state WHERE household_id = ${h}`)[0]?.rows?.[0]?.[0] ?? 0),
    here = (h: number) => sql(`SELECT id FROM household WHERE id = ${h}`)[0].rows.length === 1,
    changes = (p: Phone) => Number(p.c.db.mySealed.iter().next().value.seq),
    /** The look that is set: how many there are, and in how many hours the first comes. */
    next = () => {
      const at = sql("SELECT at FROM unopened_check")[0].rows.map((r: any) => JSON.stringify(r[0]));
      return [at.length, (Number(/\d{12,}/.exec(at[0] ?? "")?.[0] ?? 0) / 1000 - Date.now()) / 3600_000] as const;
    },
    end = (h: number, late = 1000) => {
      sql(`UPDATE household_state SET delete_at = ${Date.now() - late} WHERE household_id = ${h}`);
      run("end_household", { id: 0, at: { Time: { __timestamp_micros_since_unix_epoch__: 1 } }, household_id: h });
    };
  const [uma, val, wyn, xia, yan] = [await phone(), await phone(), await phone(), await phone(), await phone()];
  await start(uma, "Uma");
  await start(val, "Val");
  await start(wyn, "Wyn");
  await start(yan, "Yan");
  await join(xia, await wyn.k.invite(), "Xia");
  await even(wyn, xia);
  check("starting a household is its first change", changes(uma) === 1, String(changes(uma)));
  for (let i = 0; i < 5; i++) await add(uma, `Thing ${i}`);
  for (let i = 0; i < 6; i++) await add(val, `Thing ${i}`);
  await add(yan, "Much", { note: "x".repeat(100) });
  const [u, v, w, y] = [hid(uma), hid(val), hid(wyn), hid(yan)];
  sql(`UPDATE sealed_home SET bytes = 8193 WHERE household_id = ${y}`);
  check("Uma made 5 changes and Val 6", changes(uma) === 6 && changes(val) === 7, `${changes(uma)} ${changes(val)}`);
  const [looks, hours] = next();
  check(
    "a device sees to it that a look is set, once and at a time, and the day it began is noted",
    looks === 1 && hours > 0 && hours <= 24 && Number(sql("SELECT day FROM unopened_since")[0].rows[0][0]) === today,
  );
  for (const p of [uma, val, wyn, xia, yan]) away(p, 400);
  look();
  check("nothing from before the server began to look counts", ![u, v, w, y].some(due));
  check("a look sets the next one, a day on", next()[0] === 1 && next()[1] > 23.9, String(next()));
  sql(`UPDATE unopened_since SET day = ${today - 1000}`);
  for (const p of [uma, val, wyn, xia, yan]) away(p, 29);
  look();
  check("29 days are not enough for any", ![u, v, w, y].some(due));
  for (const p of [uma, val, wyn, xia, yan]) away(p, 30);
  look();
  const left = due(u) - Date.now();
  check("30 days are, with one member and 5 changes: 7 days on", left > 6.9 * 86_400_000 && left <= 7 * 86_400_000);
  check("…not with 6 changes, two members, or over 8 KB", ![v, w, y].some(due), `${due(v)} ${due(w)} ${due(y)}`);
  uma.k.end();
  uma.c.disconnect();
  const back = await phone(uma.token);
  check(
    "opening the app alone stops it, before the device sees any of it",
    !due(u) && [...back.c.db.myHouseholdState.iter()].every((x: any) => x.deleteAt === 0n),
  );
  for (const p of [val, wyn, yan]) away(p, 364);
  away(xia, 364);
  look();
  check("364 days are not enough for the others", ![v, w, y].some(due));
  for (const p of [val, wyn, yan]) away(p, 365);
  look();
  check("365 days are", due(v) > Date.now() && due(y) > Date.now());
  check("…but one member of two is enough to keep a household", !due(w));
  away(xia, 365);
  look();
  look();
  check(
    "looking again starts nothing twice",
    due(w) > Date.now() && sql(`SELECT id FROM household_end WHERE household_id = ${v}`)[0].rows.length === 1,
  );
  away(xia, 3);
  end(w);
  check("someone was there after all: it stays, and is not set to go any more", here(w) && !due(w));
  end(v, 2 * 86_400_000);
  check(
    "a deletion that is two days late, as in a backup put back, waits seven days more",
    here(v) && due(v) > Date.now() + 6.9 * 86_400_000,
  );
  end(v);
  await sleep(400);
  check(
    "nobody was: it is gone, with its member",
    !here(v) &&
      sql(`SELECT key FROM sealed_change WHERE key = '${v}:1'`)[0].rows.length === 0 &&
      Number(val.c.db.myHousehold.count()) === 0 &&
      Number(val.c.db.myAccount.count()) === 0,
  );
  const told = ([...val.c.db.myStatus.iter()][0] as any)?.status;
  check(
    "…its device is told for how long nobody opened the app",
    told === unopened(365) && /12 months\.$/.test(told),
    told,
  );
  check("…and not that it is out, so it keeps its data", ([...val.c.db.myTakenOut.iter()][0] as any)?.pub === "");
  val.k = await Keeper.again(val.wire, val.store, val.on, val.k, { name: "Val", label: "Test" });
  val.k.attach(val.wire);
  check(
    "…which brings all of it back",
    await until(() => val.k.standing === "current" && val.k.home.view("my_items").length === 6),
    `${val.k.standing} ${val.k.home.view("my_items").length}`,
  );
  check("…and the device is told nothing any more", ([...val.c.db.myStatus.iter()][0] as any)?.status === "");
  await wyn.c.reducers.deleteHousehold({});
  await sleep(200);
  away(wyn, 1);
  wyn.k.end();
  wyn.c.disconnect();
  const wyn2 = await phone(wyn.token);
  check("a deletion an admin asked for is not stopped by opening the app", due(w) > Date.now());
  sql(`UPDATE unopened_since SET day = ${today}`); // or the daily look takes this database's old households for unopened
  for (const p of [val, xia, yan, wyn2, back]) {
    p.k?.end();
    p.c.disconnect();
  }
}

// Admins
{
  check(
    "nobody claims to be an admin while one is around",
    /last 30 days/.test(await fails(dan.wire.call("claimAdmin", {}))),
  );
  const acc = ann.wire.account();
  sql(`UPDATE last_day SET day = ${Math.floor(Date.now() / 86400_000) - 40} WHERE account_id = ${acc}`);
  await dan.wire.call("claimAdmin", {});
  const roles = () => [...dan.c.db.myPeople.iter()].map((p: any) => p.role).join();
  await sleep(100);
  check("after 30 days without one, they do", roles() === "owner,owner");
  check(
    "…without taking the old one's place",
    /for 30 days/.test(await fails(dan.wire.call("setOwner", { accountId: BigInt(acc), owner: false }))) &&
      /for 30 days/.test(await fails(dan.k.rekey([ann.k.account]))),
  );
}
check(
  "readable changes are refused, in words that make an old app keep them",
  /connect/.test(
    await fails(
      ann.c.reducers.addItemWithUnit({
        changeId: uid(),
        clientAt: BigInt(Date.now()),
        listUid: uid(),
        itemUid: uid(),
        name: "In words",
        qty: 1,
        note: "",
        unit: "",
      }),
    ),
  ) &&
    /connect/.test(
      await fails(
        ann.c.reducers.addList({ changeId: uid(), clientAt: BigInt(Date.now()), listUid: uid(), name: "In words" }),
      ),
    ) &&
    /connect/.test(await fails(ann.c.reducers.renameMember({ memberName: "Ann" }))) &&
    /connect/.test(await fails(ann.c.reducers.seedDefaults({}))),
);
const odd = [ann, bob, cat, cat2, dan].flatMap(p => p.broke).filter(x => !/two devices differ|^no connection$/.test(x));
check("no phone met anything it did not expect", odd.length === 0, odd.slice(0, 6).join("\n      "));
for (const p of [ann, bob, cat, cat2, dan, eve]) {
  p.k?.end();
  p.c.disconnect();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
