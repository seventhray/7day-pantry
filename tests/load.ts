// Load test: many households of phones on one server, each phone subscribed to all the app subscribes to, changing its
// list. Times every change from the tap to the server's answer, and to each other phone in the household showing it, on
// one clock. Run by scripts/load-test.sh, on a scratch server.
//   LIST_URI=ws://127.0.0.1:3038 LIST_DB=load tsx tests/load.ts <households> <phones each> <seconds> <seconds between a phone's changes>
// LIST_SEALED=1: encrypted households. Every phone's work (locking, checking, applying) is then done here too, in one
// process.
import crypto from "node:crypto";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS as ALL } from "../shared/views.ts";
import { Keeper, wireOf } from "../shared/keeper.ts";
import { openDisk0 } from "./memory-disk.ts";

const SEALED = process.env.LIST_SEALED === "1";

const [HOUSEHOLDS, PHONES, SECONDS, GAP] = process.argv.slice(2).map(Number);
const URI = process.env.LIST_URI!,
  DB = process.env.LIST_DB!;
const VIEWS = [...ALL, "my_meals"];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomBytes(12).toString("base64url");
const code = () => Array.from(crypto.randomBytes(12), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
const change = () => ({ changeId: uid(), clientAt: BigInt(Date.now()) });
const pct = (a: number[], p: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);
const say = (label: string, a: number[]) => {
  a.sort((x, y) => x - y);
  console.log(
    `  ${label.padEnd(26)} half ${pct(a, 0.5).toFixed(0)} ms, 95% ${pct(a, 0.95).toFixed(0)} ms, 99% ${pct(a, 0.99).toFixed(0)} ms, slowest ${pct(a, 1).toFixed(0)} ms`,
  );
};

type Phone = { c: any; h: number; who: string; k?: Keeper };
type Sent = { at: number; waiting: Set<Phone>; answered: boolean };
const sent = new Map<string, Sent>(); // what a phone should come to show -> since when, and who has yet to
const delivery: number[] = [],
  answers: number[] = [],
  joins: number[] = [];
let refused = 0;

const open = async (h: number): Promise<Phone> => {
  const t = performance.now();
  const { c, who } = await new Promise<any>((res, rej) =>
    DbConnection.builder()
      .withUri(URI)
      .withDatabaseName(DB)
      .onConnect((c, id) => res({ c, who: id.toHexString() }))
      .onConnectError((_c, e) => rej(e))
      .build(),
  );
  const p: Phone = { c, h, who };
  for (const t of ["mySealed", "mySealedKey"])
    for (const w of ["onInsert", "onUpdate"]) c.db[t][w]?.(() => setTimeout(() => void p.k?.sync(), 0));
  const saw = (x: any) => {
    const s = sent.get(`${h}|${x.uid}|${x.checked}`);
    if (s?.waiting.delete(p)) delivery.push(performance.now() - s.at);
  };
  c.db.myItems.onInsert((_: any, x: any) => saw(x));
  c.db.myItems.onUpdate?.((_: any, _o: any, x: any) => saw(x));
  await new Promise<void>((res, rej) =>
    c
      .subscriptionBuilder()
      .onApplied(() => res())
      .onError(() => rej(new Error("subscribe")))
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  joins.push(performance.now() - t);
  return p;
};
const homes: { phones: Phone[]; list: string }[] = [];
/** What a phone sees of the others' changes, and how it sends its own. */
const events = (p: () => Phone) => ({
  changed() {},
  tell() {},
  broke: (e: unknown) => {
    console.log("broke:", (e as Error)?.message ?? e);
    refused++;
  },
  settled: (l: { id: string }[]) => {
    for (const o of l) {
      const s = sent.get(o.id);
      if (s?.waiting.delete(p())) delivery.push(performance.now() - s.at);
    }
  },
});
const send = (p: Phone, reducer: string, args: any): Promise<unknown> =>
  !p.k
    ? p.c.reducers[reducer](args)
    : p.k.send(args.changeId, reducer, { ...args, clientAt: Number(args.clientAt) }).then(o => {
        if (o.refused || o.void) throw new Error(o.refused ?? o.void);
      });
const ready = async (p: Phone) => {
  p.k!.attach(wireOf(p.c, p.who));
  for (let i = 0; i < 400 && p.k!.standing !== "current"; i++) await sleep(25);
  if (p.k!.standing !== "current") throw new Error(`not ready: ${p.k!.standing} ${p.k!.why}`);
};
const buildSealed = async (h: number) => {
  const list = uid(),
    first = await open(h);
  first.k = await Keeper.start(
    wireOf(first.c, first.who),
    openDisk0(),
    events(() => first),
    { name: "P0", label: "", home: "Load", listUid: list, currency: "USD", measures: "us" },
  );
  await ready(first);
  for (let i = 0; i < 25; i++)
    await send(first, "addItem", { ...change(), listUid: list, itemUid: uid(), name: `Thing ${i}`, qty: 1, note: "" });
  for (let b = 0; b < 2; b++)
    await send(first, "putRecipes", {
      ...change(),
      recipes: Array.from({ length: 25 }, (_, i) => ({
        recipeUid: uid(),
        name: `Recipe ${b}-${i}`,
        source: "",
        servings: "4",
        tags: "",
        ingredients: "2 cups of something\n".repeat(10).trim(),
        steps: "Stir it well and wait a while.\n".repeat(8).trim(),
        notes: "",
      })),
    });
  const code = await first.k.invite(),
    phones = [first];
  for (let i = 1; i < PHONES; i++) {
    const p = await open(h);
    p.k = await Keeper.join(
      wireOf(p.c, p.who),
      openDisk0(),
      events(() => p),
      { code, name: `P${i}`, label: "" },
    );
    await ready(p);
    phones.push(p);
  }
  homes[h] = { phones, list };
};
const build = async (h: number) => {
  if (SEALED) return buildSealed(h);
  const list = uid(),
    k = code(),
    first = await open(h);
  await first.c.reducers.createHousehold({ householdName: "Load", memberName: "P0", listUid: list, code: k });
  // A list and a recipe box as a household has after a while
  for (let i = 0; i < 25; i++)
    await first.c.reducers.addItem({
      ...change(),
      listUid: list,
      itemUid: uid(),
      name: `Thing ${i}`,
      qty: 1,
      note: "",
    });
  for (let b = 0; b < 2; b++)
    await first.c.reducers.putRecipes({
      ...change(),
      recipes: Array.from({ length: 25 }, (_, i) => ({
        recipeUid: uid(),
        name: `Recipe ${b}-${i}`,
        source: "",
        servings: "4",
        tags: "",
        ingredients: "2 cups of something\n".repeat(10).trim(),
        steps: "Do a thing for a while.\n".repeat(8).trim(),
        notes: "",
      })),
    });
  const phones = [first];
  for (let i = 1; i < PHONES; i++) {
    const p = await open(h);
    await p.c.reducers.join({ code: k, memberName: `P${i}` });
    phones.push(p);
  }
  homes[h] = { phones, list };
};
const t0 = Date.now();
for (let h = 0; h < HOUSEHOLDS; h += 10)
  await Promise.all(Array.from({ length: Math.min(10, HOUSEHOLDS - h) }, (_, i) => build(h + i)));
console.log(
  `${HOUSEHOLDS}${SEALED ? " encrypted" : ""} households of ${PHONES} phones, set up in ${((Date.now() - t0) / 1000).toFixed(0)} s; each phone changes something about every ${GAP} s, for ${SECONDS} s`,
);
await sleep(1000);
joins.length = 0;

const end = Date.now() + SECONDS * 1000;
const act = async (
  home: { phones: Phone[]; list: string },
  p: Phone,
  itemUid: string,
  checked: boolean,
  id: string,
  call: () => Promise<unknown>,
) => {
  const key = p.k ? id : `${p.h}|${itemUid}|${checked}`,
    s: Sent = { at: performance.now(), waiting: new Set(home.phones.filter(x => x !== p)), answered: false };
  sent.set(key, s);
  try {
    await call();
    s.answered = true;
    answers.push(performance.now() - s.at);
  } catch {
    refused++;
    sent.delete(key);
  }
};
const live = async (home: { phones: Phone[]; list: string }, p: Phone) => {
  await sleep(Math.random() * GAP * 1000);
  while (Date.now() < end) {
    const itemUid = uid(),
      a = change(),
      b = change();
    await act(home, p, itemUid, false, a.changeId, () =>
      send(p, "addItem", { ...a, listUid: home.list, itemUid, name: `Load ${itemUid}`, qty: 1, note: "" }),
    );
    await sleep(GAP * 500 * (0.5 + Math.random()));
    await act(home, p, itemUid, true, b.changeId, () =>
      send(p, "checkItemAt", { ...b, itemUid, checked: true, storeUid: "" }),
    );
    await sleep(GAP * 500 * (0.5 + Math.random()));
    await send(p, "deleteItem", { ...change(), itemUid });
  }
};
// Meanwhile phones come back from being closed: a whole new connection with everything on it
const returning = (async () => {
  while (Date.now() < end) {
    await sleep(500);
    const p = await open(-1);
    p.c.disconnect();
  }
})();
await Promise.all([...homes.flatMap(h => h.phones.map(p => live(h, p))), returning]);
await sleep(5000);
const late = [...sent.values()].reduce((n, s) => n + s.waiting.size, 0);
const all = sent.size;
console.log(
  `  ${all} changes, ${(all / SECONDS).toFixed(0)} a second; ${refused} refused; ${late} of ${all * (PHONES - 1)} deliveries never arrived`,
);
say("saved (server's answer)", answers);
say("on the others' phones", delivery);
say("a new connection, ready", joins);
process.exit(refused || late ? 1 : 0);
