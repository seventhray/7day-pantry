// Devices that hear of changes late: a call is answered at once, and what others did shows seconds after.
//    npm run test:late
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, wireOf, type Events, type Wire } from "../shared/keeper.ts";
import { openDisk0 } from "./memory-disk.ts";

const URI = "ws://127.0.0.1:3011",
  DB = "shopping-dev";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra : ""}`);
};
const sleep = (n: number) => new Promise(r => setTimeout(r, n)),
  uid = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
const until = async (f: () => boolean, n = 15_000) => {
  const end = Date.now() + n;
  while (!f() && Date.now() < end) await sleep(20);
  return f();
};
const fails = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e: any) {
    return String(e?.message ?? e);
  }
};
process.on("unhandledRejection", e => check("nothing fails unseen", false, String((e as Error)?.message ?? e)));

type Phone = {
  name: string;
  c: any;
  who: string;
  wire: Wire;
  store: ReturnType<typeof openDisk0>;
  k: Keeper;
  broke: string[];
  on: Events;
};
/** late: the rows are read as they were so many ms ago. */
async function phone(name: string, late = 0): Promise<Phone> {
  const { c, who } = await new Promise<any>((res, rej) => {
    DbConnection.builder()
      .withUri(URI)
      .withDatabaseName(DB)
      .onConnect((c, id) => res({ c, who: id.toHexString() }))
      .onConnectError((_c, e) => rej(e))
      .build();
  });
  await new Promise<void>(r =>
    c
      .subscriptionBuilder()
      .onApplied(() => r())
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  const real = wireOf(c, who),
    read = () => ({
      account: real.account(),
      roster: real.roster(),
      home: real.home(),
      tail: real.tail(),
      key: real.key(),
      inviteUntil: real.inviteUntil(),
    });
  const seen = [{ at: 0, rows: read() }];
  let gone = false;
  const p = { name, c, who, store: openDisk0(), broke: [] as string[] } as Phone;
  const news = () => {
    if (gone) return;
    seen.push({ at: Date.now(), rows: read() });
    setTimeout(() => void p.k?.sync(), late + 5);
  };
  const then = () => {
    const t = Date.now() - late;
    let i = seen.length - 1;
    while (i > 0 && seen[i]!.at > t) i--;
    return seen[i]!.rows;
  };
  p.wire = !late
    ? real
    : {
        ...real,
        account: () => then().account,
        roster: () => then().roster,
        home: () => then().home,
        tail: () => then().tail,
        key: () => then().key,
        inviteUntil: () => then().inviteUntil,
      };
  p.on = { changed() {}, settled() {}, tell() {}, broke: e => p.broke.push(String((e as Error)?.message ?? e)) };
  for (const t of ["mySealed", "mySealedTail", "mySealedKey", "mySealedCodes", "myPeople", "myAccount"]) {
    const f = () => {
      setTimeout(news, 0);
    };
    c.db[t].onInsert(f);
    c.db[t].onDelete(f);
    c.db[t].onUpdate?.(f);
  }
  return p;
}
const begin = { label: "Test", listUid: "", home: "Home", currency: "USD", measures: "us" };
const add = (p: Phone, name: string) => {
  const id = uid();
  return p.k.send(id, "addItemWithUnit", {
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
const items = (p: Phone) =>
  p.k.home
    .view("my_items")
    .map(x => x.name)
    .sort()
    .join();
const even = (...ps: Phone[]) =>
  until(() =>
    ps.every(
      p => p.k.home.seq === ps[0]!.k.home.seq && p.k.home.digest === ps[0]!.k.home.digest && p.k.standing === "current",
    ),
  );
const calm = (...ps: Phone[]) => until(() => ps.every(p => !p.k.home.say("rekey"))).then(() => even(...ps));
const LATE = 2500,
  all: Phone[] = [];
const open = async (name: string, late = 0) => {
  const p = await phone(name, late);
  all.push(p);
  return p;
};

const ann = await open("Ann"),
  dan = await open("Dan", LATE);
ann.k = await Keeper.start(ann.wire, ann.store, ann.on, { ...begin, name: "Ann", listUid: uid() });
ann.k.attach(ann.wire);
await until(() => ann.k.standing === "current");
dan.k = await Keeper.join(dan.wire, dan.store, dan.on, { code: await ann.k.invite(), name: "Dan", label: "Test" });
dan.k.attach(dan.wire);
check(
  "a device that hears late joins",
  (await until(() => dan.k.standing === "current")) && (await calm(ann, dan)),
  `${dan.k.standing} ${dan.k.why}`,
);

{
  await ann.k.rekey();
  const e = await fails(add(dan, "Milk"));
  check(
    "a change made just as the household got a new key gets through",
    !e && (await calm(ann, dan)) && items(ann) === "Milk",
    `${e} ${items(ann)}`,
  );
}
{
  for (const n of ["A", "B", "C"]) await add(ann, n);
  const e = await fails(dan.k.rekey());
  check("a new key made just as others changed things gets through", !e && (await calm(ann, dan)), e);
}
{
  await ann.k.rekey();
  const e = await fails(dan.k.rekey());
  check(
    "two new keys at the same moment both get through",
    !e && (await calm(ann, dan)) && dan.k.home.epoch === ann.k.home.epoch,
    `${e} ${ann.k.home.epoch} ${dan.k.home.epoch}`,
  );
}
{
  const code = await dan.k.recovery(),
    lee = await open("Lee", LATE);
  lee.k = await Keeper.recover(lee.wire, lee.store, lee.on, { code, label: "" });
  await ann.k.rekey();
  lee.k.attach(lee.wire);
  check(
    "a recovery code gets in when the key changed on the way",
    (await until(() => lee.k.standing === "current", 25_000)) && lee.k.account === dan.k.account,
    `${lee.k.standing} ${lee.k.why}`,
  );
  // The key that follows a used code, by whichever device is first, and the removal of the one that came with it
  const e = await fails(dan.k.rekey([], [lee.who]));
  check(
    "…and that device is removed while the household is changing its key",
    !e && (await until(() => lee.k.standing === "out", 20_000)),
    `${e} ${lee.k.standing} ${lee.k.why}`,
  );
  await calm(ann, dan);
}
{
  const bob = await open("Bob", LATE);
  bob.k = await Keeper.join(bob.wire, bob.store, bob.on, { code: await ann.k.invite(), name: "Bob", label: "" });
  bob.k.attach(bob.wire);
  await until(() => bob.k.standing === "current");
  await calm(ann, dan, bob);
  await ann.k.rekey([bob.k.account]);
  const [e1, e2] = await Promise.all([fails(add(bob, "Too late")), fails(bob.k.snapshot())]);
  check(
    "a change from someone who was just removed is refused, and they find out",
    !!e1 && (await until(() => bob.k.standing === "out")) && !items(ann).includes("Too late"),
    `${e1} | ${e2} | ${bob.k.standing}`,
  );
  await calm(ann, dan);
}
{
  await add(ann, "Last");
  check(
    "after all that both have the same",
    (await calm(ann, dan)) && items(dan).includes("Last"),
    `${items(ann)} | ${items(dan)}`,
  );
}
for (const p of all)
  check(`${p.name}'s device met nothing it did not expect`, !p.broke.length, [...new Set(p.broke)].join("\n      "));
for (const p of all) {
  p.k?.end();
  p.c.disconnect();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
