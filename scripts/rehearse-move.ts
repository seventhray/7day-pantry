// Moves a household over to encryption (docs/ENCRYPTION.md) on a server started from a backup, and compares everything
// before and after. For a copy only: it gives two of the household's phones new sign-ins of its own. Prints counts and
// times, never contents.
//   node --import tsx --import ./tests/with-rules.mjs scripts/rehearse-move.ts <http://127.0.0.1:port> <cli.toml of the copy>
import fs from "node:fs";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { openDisk0 } from "../tests/memory-disk.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, MOVED, wireOf, type Events } from "../shared/keeper.ts";
import { newKeys } from "../shared/seal.ts";

const [url, cli] = process.argv.slice(2) as [string, string];
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url ?? "") || url.endsWith(":3030") || url.endsWith(":4190"))
  throw new Error("a copy on this computer only");
const token = fs.readFileSync(cli, "utf8").match(/^spacetimedb_token\s*=\s*"([^"]+)"/m)![1]!,
  DB = "shopping";
const sql = async (q: string) => {
  const r = await fetch(`${url}/v1/database/${DB}/sql`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: q,
  });
  if (!r.ok) throw new Error(`${q.slice(0, 40)}…: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as any)[0].rows as any[][];
};
const hex = (v: any) => String(Array.isArray(v) ? v[0] : (v?.__identity__ ?? v)).replace(/^0x/, "");
let bad = 0;
const check = (what: string, ok: boolean, more = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${more ? `: ${more}` : ""}`);
};
const wait = (ms: number) => new Promise(r => setTimeout(r, ms)),
  until = async (f: () => boolean, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!f() && Date.now() < end) await wait(50);
    return f();
  };

type Phone = {
  c: any;
  who: string;
  k: Keeper | null;
  keys: ReturnType<typeof newKeys>;
  disk: ReturnType<typeof openDisk0>;
  on: Events;
  broke: string[];
};
async function phone(): Promise<Phone> {
  const { c, who } = await new Promise<any>((res, rej) =>
      DbConnection.builder()
        .withUri(url.replace("http", "ws"))
        .withDatabaseName(DB)
        .onConnect((c, id) => res({ c, who: id.toHexString() }))
        .onConnectError((_c, e) => rej(e))
        .build(),
    ),
    broke: string[] = [];
  return {
    c,
    who,
    k: null,
    keys: newKeys(),
    disk: openDisk0(),
    broke,
    on: {
      changed() {},
      settled() {},
      tell: w => broke.push(w),
      broke: e => broke.push(String((e as Error)?.message ?? e)),
    },
  };
}
const listen = (p: Phone) =>
  new Promise<void>(r =>
    p.c
      .subscriptionBuilder()
      .onApplied(() => {
        for (const t of ["mySealed", "mySealedKey"])
          for (const w of ["onInsert", "onDelete", "onUpdate"])
            p.c.db[t][w]?.(() => setTimeout(() => void p.k?.sync(), 0));
        r();
      })
      .subscribe([...VIEWS, "my_meals", "my_recipes"].map(v => `SELECT * FROM ${v}`)),
  );

// The largest household: an admin's phone, and another person's
const count = async (tb: string, hid: string) => (await sql(`SELECT * FROM ${tb} WHERE household_id = ${hid}`)).length;
const homes = (await sql("SELECT id FROM household")).map(r => String(r[0])),
  sizes = await Promise.all(
    homes.map(
      async h => [h, (await count("recipe", h)) + (await count("item", h)) + (await count("known_item", h))] as const,
    ),
  ),
  hid = [...sizes].sort((a, b) => b[1] - a[1])[0]![0];
const roles = await sql(`SELECT account_id, role FROM membership WHERE household_id = ${hid}`),
  devices = (await sql("SELECT identity, account_id FROM device")).map(r => [hex(r[0]), String(r[1])] as const);
const admin = String(roles.find(r => r[1] === "owner")![0]),
  other = String(roles.find(r => String(r[0]) !== admin)?.[0] ?? "");
console.log(`${homes.length} households; this one has ${roles.length} people, ${devices.length} phones`);
const as = async (p: Phone, account: string) => {
  const id = devices.find(d => d[1] === account)![0];
  for (const t of ["device", "member"]) await sql(`UPDATE ${t} SET identity = 0x${p.who} WHERE identity = 0x${id}`);
};
const ann = await phone(),
  bob = other ? await phone() : null;
await as(ann, admin);
if (bob) await as(bob, other);
await listen(ann);
if (bob) await listen(bob);
for (const p of [ann, bob]) if (p) await p.c.reducers.registerKeys({ box: p.keys.box.pub, sign: p.keys.sign.pub });
await wait(300);

// Before
const snake = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()),
  WORDS = [
    "my_lists",
    "my_list_shares",
    "my_items",
    "my_known_items",
    "my_stores",
    "my_sections",
    "my_section_icons",
    "my_options",
    "my_prices",
    "my_store_prices",
    "my_recipe_index",
    "my_recipes",
    "my_meals",
    "my_last_bought",
    "my_store_sites",
    "my_region",
    "my_also_called",
    "my_offer_packs",
    "my_paid",
    "my_item_recipes",
    "my_receipts",
    "my_receipt_names",
  ];
const loose = new Set(["householdId", "hk"]),
  plain = (r: any) =>
    JSON.stringify(
      Object.keys(r)
        .filter(k => !loose.has(k))
        .sort()
        .map(k => [k, typeof r[k] === "bigint" ? String(r[k]) : r[k]]),
    ),
  rows = (it: Iterable<any>) => [...it].map(plain).sort();
const before = new Map(WORDS.map(v => [v, rows(ann.c.db[snake(v)].iter())])),
  db = ann.c.db,
  tables: [string, string][] = MOVED.map(t => [t, t.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)]);
const had = new Map<string, number>();
for (const [t, name] of tables) had.set(t, await count(name, hid));
console.log(
  "rows: " +
    [...had]
      .filter(x => x[1])
      .map(([t, n]) => `${n} ${t}`)
      .join(", "),
);
const names = new Map([...db.myPeople.iter()].map((p: any) => [String(p.accountId), p.name as string]));

// The move
const t0 = Date.now();
ann.k = await Keeper.move(wireOf(ann.c, ann.who), ann.disk, ann.on, {
  keys: ann.keys,
  number: hid,
  name: [...db.myHousehold.iter()][0].name,
  calendar: [...db.myCalendarLink.iter()][0]?.token ?? "",
  progress() {},
  alike: () => "",
  people: [...names].map(([account, name]) => ({ account, name })),
  phones: [...db.myPhoneKeys.iter()]
    .filter((p: any) => p.box)
    .map((p: any) => ({ who: p.who, account: String(p.accountId), box: p.box, sign: p.sign, label: p.label })),
});
ann.k.attach(wireOf(ann.c, ann.who));
check(
  "moved",
  await until(() => ann.k!.standing === "current"),
  `${Date.now() - t0} ms, ${[...db.mySealed.iter()][0]?.bytes} bytes locked`,
);

// After
for (const v of WORDS) {
  const a = before.get(v)!,
    b = rows(ann.k.home.view(v));
  check(v, JSON.stringify(a) === JSON.stringify(b), `${a.length} before, ${b.length} after`);
}
for (const [t, name] of tables) {
  const left = await count(name, hid);
  if (had.get(t) || left) check(`${name} on the server`, left === 0, `${left} rows left`);
}
check(
  "no names left with the server",
  (await sql(`SELECT name FROM member WHERE household_id = ${hid}`)).every(r => r[0] === "") &&
    (await sql(`SELECT name FROM household WHERE id = ${hid}`))[0]![0] === "" &&
    (await sql("SELECT id, name FROM account")).filter(r => names.has(String(r[0]))).every(r => r[1] === ""),
);
if (bob) {
  const t1 = Date.now();
  bob.k = await Keeper.adopt(wireOf(bob.c, bob.who), bob.disk, bob.on, bob.keys);
  bob.k?.attach(wireOf(bob.c, bob.who));
  check(
    "the other person's phone takes it over",
    !!bob.k && (await until(() => bob.k!.standing === "current")) && bob.k.home.digest === ann.k.home.digest,
    `${Date.now() - t1} ms`,
  );
  const list = bob.k!.home.view("my_lists")[0]!.uid,
    change = (n: number) => ({ changeId: `rehearse-${Date.now()}-${n}`, clientAt: Date.now() }),
    a1 = change(1),
    a2 = change(2);
  const o = [
    await bob.k!.send(a1.changeId, "addItemWithUnit", {
      ...a1,
      listUid: list,
      itemUid: "rehearsal1",
      name: "Rehearsal",
      qty: 1,
      note: "",
      unit: "",
    }),
    await ann.k.send(a2.changeId, "checkItemAt", { ...a2, itemUid: "rehearsal1", checked: true, storeUid: "" }),
  ];
  check(
    "both go on, on the same state",
    o.every(x => !x.refused && !x.void && !x.fault) &&
      (await until(() => ann.k!.home.digest === bob.k!.home.digest && ann.k!.home.seq === bob.k!.home.seq)),
  );
}
const back = await Keeper.load(ann.disk, ann.on);
check("closed and opened again, it is the same", back?.home.digest === ann.k.home.digest);
for (const p of [ann, bob])
  if (p) {
    check("nothing unexpected on a phone", p.broke.length === 0, p.broke.join(" | ").slice(0, 200));
    p.k?.end();
    p.c.disconnect();
  }
console.log(bad ? `\n${bad} FAILED` : "\nthe move holds");
process.exit(bad ? 1 : 0);
