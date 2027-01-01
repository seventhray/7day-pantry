// A household on its phones (shared/home.ts, shared/local-db.ts): the same as the server makes of the same changes, the
// same on every phone, and the same again from a snapshot. Needs the development database, for the real server's
// answer.
//   npm run test:home [how many random changes]
import crypto from "node:crypto";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS, TABLES } from "../shared/views.ts";
import { readFileSync, readdirSync } from "node:fs";
import {
  Home,
  HOUSEHOLD_CHANGES,
  ONLY_HERE,
  REACH,
  RULES,
  helloWords,
  type Change,
  type Hello,
} from "../shared/home.ts";
import { codeKeys, keysFrom, newKeys, newSecret, sign, type Keys } from "../shared/seal.ts";
import { outOf } from "../shared/chain.ts";
import { applyOps, type Snapshot } from "../web/src/overlay.ts";

const URI = process.env.LIST_URI ?? "ws://127.0.0.1:3011",
  DB = process.env.LIST_DB ?? "shopping-dev",
  MANY = Number(process.argv[2]) || 1500,
  SEED = Number(process.argv[3]) || Date.now() % 1e9,
  ALL = process.argv[4] === "all";
// Where two things have one name, the rules take the first, and the server goes through rows in an order of its own
// that nobody promises. So what is on the screens is compared without the changes that make such pairs; "all" tries
// those too, for what is taken and refused.
const PAIRS = new Set(["renameKnown", "setAlso"]);
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "\n      " + extra : ""}`);
};
let s = SEED;
const rnd = (n: number) => {
    s = (s * 48271) % 2147483647;
    return s % n;
  },
  pick = <T>(a: T[]): T => a[rnd(a.length)]!,
  sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomBytes(12).toString("base64url"),
  code = () => Array.from(crypto.randomBytes(12), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
console.log(`seed ${SEED}`);

// Random changes, many of them about the same few things, some of them nonsense
const NAMES = [
    "Milk",
    "milk ",
    "Eggs",
    "Oat bars",
    "Bread",
    "Rye bread",
    "Zucchini",
    "Coffee",
    "Paper towels",
    "Crème fraîche",
    "Éclairs",
    "ÉCLAIRS",
    "Tea",
    "x".repeat(81),
    "",
  ],
  UNITS = ["", "", "", "lb", "oz", "ct", "bag"],
  STORES = ["walmart", "aldi", "custom", "bjs"];
const lists: string[] = [],
  items: string[] = [],
  stores: string[] = [],
  offers: string[] = [],
  recipes: string[] = [],
  meals: string[] = [],
  sections: string[] = [],
  ids: string[] = [];
/** The first list, which the scenes below add to. */
let kept = "";
const some = (a: string[]) => (a.length && rnd(12) ? pick(a) : uid()),
  made = (a: string[]) => {
    const u = uid();
    a.push(u);
    return u;
  };
const MADE: [number, () => [string, Record<string, unknown>]][] = [
  [
    10,
    () => [
      "addItemWithUnit",
      {
        listUid: some(lists),
        itemUid: made(items),
        name: pick(NAMES),
        qty: rnd(20),
        note: pick(["", "", "2%", "big ones"]),
        unit: pick(UNITS),
      },
    ],
  ],
  [2, () => ["addItem", { listUid: some(lists), itemUid: made(items), name: pick(NAMES), qty: 1 + rnd(3), note: "" }]],
  [8, () => ["checkItemAt", { itemUid: some(items), checked: rnd(3) > 0, storeUid: rnd(3) ? some(stores) : "" }]],
  [
    4,
    () => [
      "editItemFields",
      {
        itemUid: some(items),
        name: pick(NAMES),
        qty: 1 + rnd(9),
        note: pick(["", "ripe"]),
        fields: ALL ? 1 + rnd(7) : pick([2, 4, 6]),
      },
    ],
  ],
  [
    3,
    () => [
      "linkRecipes",
      {
        links: [
          {
            itemUid: some(items),
            recipeUid: some(recipes),
            name: pick(["Stew", "Pie", ""]),
            line: pick(["2 leeks", "1 egg", ""]),
          },
        ],
      },
    ],
  ],
  [2, () => ["deleteItem", { itemUid: some(items) }]],
  [4, () => ["moveItem", { itemUid: some(items), listUid: some(lists) }]],
  [
    3,
    () => [
      "restoreItem",
      {
        listUid: some(lists),
        itemUid: made(items),
        name: pick(NAMES),
        qty: 1 + rnd(9),
        unit: pick(UNITS),
        note: pick(["", "ripe"]),
        sectionUid: some(sections),
        checked: rnd(2) > 0,
        checkAt: Date.now() - rnd(1000),
        boughtAt: rnd(2) ? some(stores) : "",
        price: rnd(900) - 1,
        total: rnd(900) - 1,
        discount: rnd(100),
        paidQty: rnd(4),
        paidUnit: pick(UNITS),
        sizeQty: rnd(3),
        sizeUnit: pick(UNITS),
        currency: pick(["USD", "EUR", "", "XXX"]),
      },
    ],
  ],
  [2, () => ["clearChecked", { listUid: some(lists) }]],
  [3, () => ["setPrice", { itemUid: some(items), cents: rnd(900) - 1 }]],
  [
    2,
    () => [
      "setPaid",
      {
        itemUid: some(items),
        total: rnd(2000),
        discount: rnd(100),
        qty: rnd(4),
        unit: pick(UNITS),
        currency: pick(["USD", "EUR", "", "XXX"]),
      },
    ],
  ],
  [2, () => ["setUnit", { itemUid: some(items), unit: pick(UNITS) }]],
  [2, () => ["setSection", { itemUid: some(items), sectionUid: some(sections) }]],
  [1, () => ["addList", { listUid: made(lists), name: pick(["Party", "Camping", ""]) }]],
  [1, () => ["renameList", { listUid: some(lists), name: "List " + rnd(9) }]],
  [1, () => ["deleteList", { listUid: some(lists.filter(l => l !== kept)) }]],
  [1, () => ["setListStore", { listUid: some(lists), storeUid: some(stores) }]],
  [
    2,
    () => ["addStore", { storeUid: made(stores), kind: pick(STORES), name: pick(["Aldi", "Corner shop", "Walmart"]) }],
  ],
  [
    6,
    () => [
      "putOffer",
      {
        offerUid: rnd(2) ? some(offers) : made(offers),
        name: pick(NAMES),
        storeUid: some(stores),
        product: pick(["", "Big one", "Small one"]),
        url: "",
        cents: rnd(900),
        sizeQty: rnd(3),
        sizeUnit: pick(["", "lb", "oz", "ct"]),
      },
    ],
  ],
  [1, () => ["removeOffer", { offerUid: some(offers) }]],
  [1, () => ["setOfferPack", { offerUid: some(offers), count: rnd(5), how: pick(["each", "total"]), sure: true }]],
  [1, () => ["setOfferCode", { offerUid: some(offers), code: pick(["4011", "007874235186", "x"]) }]],
  [2, () => ["setStorePrice", { name: pick(NAMES), storeUid: some(stores), cents: rnd(500) - 1 }]],
  [2, () => ["linkOption", { optionUid: uid(), name: pick(NAMES), storeUid: some(stores), product: "", url: "" }]],
  [1, () => ["renameKnown", { from: pick(NAMES), to: pick(NAMES) }]],
  [2, () => ["setAlso", { name: pick(NAMES), also: pick(NAMES), on: rnd(3) > 0 }]],
  [1, () => ["forgetItem", { name: pick(NAMES) }]],
  [1, () => ["setKnownSection", { name: pick(NAMES), sectionUid: some(sections) }]],
  [
    2,
    () => [
      "putRecipe",
      {
        recipeUid: rnd(2) ? some(recipes) : made(recipes),
        name: pick(["Stew", "Pie", ""]),
        source: "",
        servings: "4",
        ingredients: "2 leeks\n1 egg " + rnd(50),
        steps: "Cook.",
        notes: "",
        tags: "",
      },
    ],
  ],
  [1, () => ["deleteRecipe", { recipeUid: some(recipes) }]],
  [
    2,
    () => [
      "putMeal",
      {
        mealUid: rnd(2) ? some(meals) : made(meals),
        day: `2026-12-${10 + rnd(19)}`,
        recipeUid: rnd(2) ? some(recipes) : "",
        text: "Dinner",
      },
    ],
  ],
  [1, () => ["deleteMeal", { mealUid: some(meals) }]],
  [1, () => ["learnReceipt", { pairs: [{ text: "GV MLK " + rnd(9), name: "Milk" }] }]],
  [1, () => ["noteReceipt", { print: "0123456789abcde" + rnd(9) }]],
  [1, () => ["addSection", { sectionUid: made(sections), name: pick(["Pets", "Garden"]) }]],
  [1, () => ["setSectionIcon", { sectionUid: some(sections), icon: pick(["leaf", "ice-cream"]) }]],
  [
    1,
    () => ["setSectionOrder", { storeUid: rnd(2) ? some(stores) : "", order: JSON.stringify([...sections].reverse()) }],
  ],
];
const known = MADE.filter(([, f]) => HOUSEHOLD_CHANGES.has(f()[0]) && (ALL || !PAIRS.has(f()[0]))),
  total = known.reduce((a, [n]) => a + n, 0);
lists.length = items.length = stores.length = offers.length = recipes.length = meals.length = sections.length = 0;
check(
  "every kind of change tried is one the household knows",
  MADE.every(([, f]) => HOUSEHOLD_CHANGES.has(f()[0])),
);
const next = (): [string, Record<string, unknown>] => {
  let n = rnd(total);
  for (const [w, f] of known) if ((n -= w) < 0) return f();
  return known[0]![1]();
};

// The real server
type Phone = { c: any; who: string };
const connect = () =>
  new Promise<Phone>((res, rej) => {
    DbConnection.builder()
      .withUri(URI)
      .withDatabaseName(DB)
      .onConnect((c, id) => res({ c, who: id.toHexString() }))
      .onConnectError((_c, e) => rej(e))
      .build();
  });
const ann = await connect(),
  bob = await connect(),
  join = code(),
  first = uid();
lists.push(first);
kept = first;
for (const p of [ann, bob])
  await new Promise<void>(r =>
    p.c
      .subscriptionBuilder()
      .onApplied(() => r())
      .subscribe([...VIEWS, "my_recipes", "my_meals"].map(v => `SELECT * FROM ${v}`)),
  );
await ann.c.reducers.createHousehold({ householdName: "Home", memberName: "Ann", listUid: first, code: join });
await bob.c.reducers.join({ code: join, memberName: "Bob" });
await sleep(200);
const account = (p: Phone) => String([...p.c.db.myAccount.iter()][0].accountId),
  log: Change[] = [],
  ID = "0".repeat(32),
  MARK = "a".repeat(64),
  keys = new Map<string, Keys>([
    [ann.who, newKeys()],
    [bob.who, newKeys()],
  ]);
/** A change as it comes out of its box (shared/keeper.ts): signed by the phone's key. */
const change = (
  h: Home,
  who: string,
  k: Keys,
  r: string,
  a: Record<string, unknown>,
  time = Date.now(),
  more: Partial<Change> = {},
): Change => ({
  seq: h.seq + 1,
  id: String(a.changeId ?? uid()),
  who,
  epoch: h.epoch,
  time,
  chain: String(h.seq + 1).padStart(64, "c"),
  ...(r === "rekey" ? { out: outOf(a.accounts as string[], a.phones as string[]) } : {}),
  said: { v: RULES, r, a, at: h.seq, chain: h.chain, digest: h.digest, by: k.sign.pub },
  ...more,
});
const hello = (
  who: string,
  k: Keys,
  acc: string,
  name: string,
  by: Hello["by"],
  prover?: Keys,
  start?: Hello["start"],
): Hello => {
  const h = { box: k.box.pub, sign: k.sign.pub, account: acc, by };
  return { ...h, label: "", name, start, proof: prover ? sign(prover.sign, ...helloWords(ID, who, h)) : "" };
};
const add = (p: Phone, reducer: string, args: Record<string, unknown>) => {
  const c = change(home, p.who, keys.get(p.who)!, reducer, args);
  log.push(c);
  return home.apply(c);
};
const home = new Home(ID),
  invite = newSecret("invite");
check(
  "a phone starts a household",
  !add(ann, "hello", {
    ...hello(ann.who, keys.get(ann.who)!, account(ann), "Ann", "start", undefined, {
      home: "Home",
      listUid: first,
      currency: "USD",
      measures: "us",
      mark: MARK,
    }),
  }).refused &&
    home.view("my_lists").length === 1 &&
    home.view("my_sections").length === 14,
);
check(
  "…and another joins by its invite",
  !add(ann, "invite", { code: invite }).refused &&
    !add(bob, "hello", {
      ...hello(bob.who, keys.get(bob.who)!, account(bob), "Bob", "invite", codeKeys(invite, "invite")),
    }).refused &&
    home.phones().length === 2,
);
// The server seeds its sections with IDs made from the household's number: here too, so the two can be compared.
const hid = [...ann.c.db.myHousehold.iter()][0].id,
  sec = (x: string) => x.replaceAll(`hh${hid}_`, "hh1_");
for (const x of ann.c.db.mySections.iter()) sections.push(x.uid);

const wire = (args: Record<string, any>) => ({
    ...args,
    ...("clientAt" in args ? { clientAt: BigInt(args.clientAt) } : {}),
  }),
  local = (v: any): any =>
    typeof v === "string"
      ? sec(v)
      : Array.isArray(v)
        ? v.map(local)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, local(x)]))
          : v;
let differ = 0,
  refusedBoth = 0;
const differed: string[] = [],
  kinds = new Set<string>();
let last: [string, Record<string, unknown>] | null = null;
for (let i = 0; i < MANY; i++) {
  const p: Phone = rnd(2) ? ann : bob,
    again: boolean = !!last && !rnd(40),
    one: [string, Record<string, unknown>] = again ? last! : next(),
    reducer: string = one[0],
    args = one[1],
    sent: Record<string, unknown> = again
      ? args
      : { changeId: uid(), clientAt: Date.now() - (rnd(6) ? 0 : rnd(20) * 1000), ...args };
  last = [reducer, sent];
  kinds.add(reducer);
  const said = await p.c.reducers[reducer](wire(sent)).then(
      () => null,
      (e: any) => String(e?.message ?? e),
    ),
    out = add(p, reducer, local(sent));
  if (!!said !== !!out.refused || out.fault || out.void) {
    differ++;
    if (differed.length < 5)
      differed.push(
        `${reducer} ${JSON.stringify(sent).slice(0, 200)}: server ${said ?? "ok"}, phone ${out.fault ?? out.refused ?? out.void ?? "ok"}`,
      );
  } else if (said) refusedBoth++;
}
await sleep(400);
check(
  `${MANY} random changes of ${kinds.size} kinds: taken or refused alike (${refusedBoth} refused)`,
  differ === 0,
  `${differ}: ${differed.join("\n      ")}`,
);
// What the screens read. The server's clock and numbers differ from the test's, so times it sets and made-up numbers
// are left out.
const LOOSE = new Set([
    "householdId",
    "lastAt",
    "joinedAt",
    "id",
    "createdAt",
    ...(process.argv.includes("strict") ? [] : ["nameAt"]),
  ]),
  STAMPED = new Set(["my_recipe_index", "my_recipes", "my_meals", "my_receipts"]),
  plain = (r: any) =>
    JSON.stringify(
      Object.fromEntries(
        Object.keys(r)
          .sort()
          .filter(k => !LOOSE.has(k))
          .map(k => [
            k,
            typeof r[k] === "bigint"
              ? String(r[k])
              : (r[k]?.toHexString?.() ??
                (typeof r[k] === "string" ? sec(r[k]).replace(new RegExp(`^${hid}:`), "1:") : r[k])),
          ]),
      ),
    );
const OTHER = new Set([
  "my_household",
  "my_members",
  "my_status",
  "my_applied_changes",
  "my_people",
  "my_account",
  "my_devices",
  "my_household_state",
  "my_code_made",
  "my_calendar_link",
  "my_region",
  "my_sealed",
  "my_taken_out",
  "my_sealed_tail",
  "my_sealed_key",
  "my_sealed_codes",
  "my_last_days",
  "my_phone_keys",
]);
for (const [i, v] of [...VIEWS, "my_meals", "my_recipes"].entries()) {
  if (OTHER.has(v)) continue;
  if (STAMPED.has(v)) LOOSE.add("addedAt");
  else LOOSE.delete("addedAt");
  const table = TABLES[i] ?? (v === "my_meals" ? "myMeals" : "myRecipes"),
    a = [...ann.c.db[table].iter()].map(plain).sort(),
    b = home.view(v).map(plain).sort();
  if (ALL) continue;
  if (v === "my_last_bought") {
    check(`${v}: the same ${a.length} items`, a.length === b.length);
    continue;
  }
  const at = a.findIndex((x, j) => x !== b[j]);
  check(
    `${v}: the same ${a.length} rows`,
    a.length === b.length && at < 0,
    `${a.length} and ${b.length}; ${a[at]}\n      ${b[at]}`,
  );
}

// Every phone the same, whenever it came in
const third = new Home(ID);
let middle: Home | null = null;
const half = log.length >> 1;
for (const c of log) {
  third.apply(structuredClone(c));
  if (c.seq === half) {
    const m = third.manifest();
    middle = Home.from(ID, JSON.parse(JSON.stringify(m)), n => third.piece(n).text);
  }
}
for (const c of log.slice(half)) middle!.apply(structuredClone(c));
check(
  "another phone that gets the same log has the same state",
  third.digest === home.digest,
  `${third.digest} ${home.digest}`,
);
check(
  "…and one that came in halfway, by a snapshot",
  middle!.digest === home.digest && middle!.seq === home.seq,
  `${middle!.digest} ${home.digest}`,
);
check(
  "…at every number it remembers",
  Array.from({ length: 100 }, (_, i) => home.seq - i).every(
    n => n <= half || middle!.at(n)?.digest === home.at(n)?.digest,
  ),
);
const a = home.manifest(),
  b = middle!.manifest();
check("…with snapshots alike to the letter", JSON.stringify(a) === JSON.stringify(b));
check("…and the same household check", home.check() === middle!.check() && /^[A-Z2-9]{12}$/.test(home.check()));
add(ann, "addItemWithUnit", {
  changeId: uid(),
  clientAt: Date.now(),
  listUid: first,
  itemUid: uid(),
  name: "One more thing",
  qty: 1,
  note: "",
  unit: "",
});
const c = home.manifest(),
  changed = Object.keys(c.pieces).filter(k => c.pieces[k] !== a.pieces[k]);
check(
  "one more item changes few of a snapshot's pieces",
  changed.length <= 3 && Object.keys(c.pieces).length > 20,
  `${changed.join()} of ${Object.keys(c.pieces).length}`,
);

// What counts for nothing, and who may do what
{
  const rows = () => home.db.tables,
    item = () => ({
      changeId: uid(),
      clientAt: Date.now(),
      listUid: first,
      itemUid: uid(),
      name: "Marzipan",
      qty: 1,
      note: "",
      unit: "",
    }),
    has = () =>
      rows()
        .item!.iter()
        .some((x: any) => x.key === "marzipan"),
    A = keys.get(ann.who)!,
    B = keys.get(bob.who)!,
    evil = newKeys(),
    go = (c: Change) => home.apply(c);
  const recipe = (name: string) => ({
      recipeUid: uid(),
      name,
      source: "",
      servings: "",
      ingredients: "",
      steps: "",
      notes: "",
      tags: "",
    }),
    recipes = rows().recipe!.size;
  const o1 = go(
    change(home, ann.who, A, "putRecipes", {
      changeId: uid(),
      clientAt: Date.now(),
      recipes: [recipe("Good"), recipe("")],
    }),
  );
  check(
    "a change that fails halfway leaves nothing behind",
    !!o1.refused && !o1.fault && rows().recipe!.size === recipes,
    JSON.stringify(o1),
  );
  check(
    "a change nobody on the list signed counts for nothing",
    go(change(home, ann.who, evil, "addItemWithUnit", item())).void === "stranger" && !has(),
  );
  check(
    "…nor one that did not open, or was locked with a key out of use",
    go(change(home, ann.who, A, "x", {}, Date.now(), { said: null })).void === "unreadable" &&
      go(change(home, ann.who, A, "addItemWithUnit", item(), Date.now(), { epoch: 9 })).void === "old key" &&
      !has(),
  );
  check(
    "the server's matters can't come this way",
    [
      "createHousehold",
      "removePerson",
      "setOwner",
      "join",
      "ping",
      "constructor",
      "__proto__",
      "startSealed",
      "toString",
    ].every(r => !!go(change(home, ann.who, A, r, {})).refused),
  );
  const c1 = change(home, bob.who, B, "addItemWithUnit", item());
  go(c1);
  const n1 = rows()
    .item!.iter()
    .find((x: any) => x.key === "marzipan")!;
  check(
    "who wrote a change is whoever signed it, whatever the server says",
    has() &&
      n1.addedBy === "Bob" &&
      !go(change(home, ann.who, B, "setUnit", { changeId: uid(), clientAt: Date.now(), itemUid: n1.uid, unit: "lb" }))
        .refused,
  );
  const q = () => rows().item!.uid.find(n1.uid).qty,
    was = q(),
    twice = go({ ...c1, seq: home.seq + 1 });
  check("the same change again counts once", twice.again === true && q() === was);
  for (let i = 0; i < REACH + 5; i++)
    go(
      change(home, bob.who, B, "setUnit", {
        changeId: uid(),
        clientAt: Date.now(),
        itemUid: n1.uid,
        unit: i % 2 ? "lb" : "oz",
      }),
    );
  check("…also when it is played back much later", go({ ...c1, seq: home.seq + 1 }).void === "stale" && q() === was);
  check("the list of done changes stays short", rows().done!.size < REACH + 60, String(rows().done!.size));
  check(
    "…and still knows what became of a phone's last ones",
    !!home.settled(log.filter(x => x.who === ann.who).at(-1)!.id),
  );

  {
    const h = Home.from(ID, home.manifest(), n => home.piece(n).text),
      g = (r: string, a: object) => {
        const o = h.apply(change(h, ann.who, A, r, { changeId: uid(), clientAt: Date.now(), ...a }));
        if (o.refused || o.void) console.log("      ", r, JSON.stringify(o));
      },
      [w, l] = h.view("my_stores").map((x: any) => x.uid) as [string, string],
      i = uid(),
      price = () => h.view("my_items").find((x: any) => x.uid === i)!.price;
    g("addItemWithUnit", { listUid: first, itemUid: i, name: "Oat milk", qty: 1, note: "", unit: "" });
    g("setStorePrice", { name: "Oat milk", storeUid: w, cents: 300 });
    g("setStorePrice", { name: "Oat milk", storeUid: l, cents: 450 });
    const seen: number[] = [];
    for (const [checked, storeUid] of [
      [true, w],
      [false, ""],
      [true, l],
      [true, w],
      [false, ""],
    ] as const) {
      g("checkItemAt", { itemUid: i, checked, storeUid });
      seen.push(price());
    }
    check(
      "a price goes with the store it is from, not along to the next",
      seen.join() === "300,-1,450,300,-1",
      seen.join(),
    );
    g("setPrice", { itemUid: i, cents: 275 });
    g("checkItemAt", { itemUid: i, checked: true, storeUid: l });
    g("checkItemAt", { itemUid: i, checked: false, storeUid: "" });
    check("…and one typed for the item stays with it", price() === 275, String(price()));
    // As in tests/overlay.test.ts: chicken by the pound, and receipts with no weight
    const c = uid(),
      of = (s: string) => h.view("my_store_prices").find((o: any) => o.key === "chicken" && o.storeUid === s),
      row = () => h.view("my_items").find((x: any) => x.uid === c)!,
      tick = (s: string) => {
        g("checkItemAt", { itemUid: c, checked: false, storeUid: "" });
        g("setPrice", { itemUid: c, cents: -1 });
        g("checkItemAt", { itemUid: c, checked: true, storeUid: s });
      };
    g("addItemWithUnit", { listUid: first, itemUid: c, name: "Chicken", qty: 24, note: "", unit: "oz" });
    g("putOfferFrom", {
      offerUid: `${w}|chicken`,
      name: "Chicken",
      storeUid: w,
      product: "",
      url: "",
      cents: 349,
      sizeQty: 1,
      sizeUnit: "lb",
      source: "receipt",
      pack: "",
    });
    tick(w);
    g("setPrice", { itemUid: c, cents: 1514 });
    check(
      "a package's price leaves the pound's alone",
      of(w)?.price === 349 && row().price === 1514,
      JSON.stringify([of(w)?.price, row().price]),
    );
    g("setPrice", { itemUid: c, cents: 399 });
    check("…and a pound's new price is taken", of(w)?.price === 399, String(of(w)?.price));
    g("putOfferFrom", {
      offerUid: `${l}|chicken`,
      name: "Chicken",
      storeUid: l,
      product: "",
      url: "",
      cents: 1514,
      sizeQty: 0,
      sizeUnit: "",
      source: "receipt",
      pack: "",
    });
    tick(l);
    check(
      "…and the last package's price is not taken for this one's, where a pound's is known",
      row().price === -1,
      String(row().price),
    );
  }
  const H = (who: string, k: Keys, ...m: Parameters<typeof hello> extends [any, any, ...infer X] ? X : never) =>
    go(change(home, who, k, "hello", { ...hello(who, k, ...m) }));
  check(
    "nobody gets on the list of phones without being vouched for",
    !!H("c1", evil, "77", "Eve", "start", undefined, {
      home: "X",
      listUid: uid(),
      currency: "USD",
      measures: "us",
      mark: MARK,
    }).refused &&
      !!H("c1", evil, "77", "Eve", "invite", evil).refused &&
      !!H("c1", evil, account(ann), "Eve", "recovery", evil).refused &&
      home.phones().length === 2,
  );
  check(
    "…and an invite is not for someone who is here already",
    !!H("c1", evil, account(ann), "Ann", "invite", codeKeys(invite, "invite")).refused,
  );
  const proof = hello("c1", evil, "77", "Eve", "invite", codeKeys(invite, "invite"));
  check(
    "…nor is one phone's word good for another",
    !!go(change(home, "c2", evil, "hello", { ...proof })).refused &&
      !!go(change(home, "c1", newKeys(), "hello", { ...proof })).refused,
  );
  const cat = newKeys(),
    late = Date.now() + 26 * 3600_000,
    copy = Home.from(ID, home.manifest(), n => home.piece(n).text);
  check(
    "an invite ends after a day",
    !!copy.apply(
      change(
        copy,
        "c3",
        cat,
        "hello",
        { ...hello("c3", cat, "78", "Cat", "invite", codeKeys(invite, "invite")) },
        late,
      ),
    ).refused,
  );
  check(
    "…and works until then, for a third",
    !H("c3", cat, "78", "Cat", "invite", codeKeys(invite, "invite")).refused && home.people().length === 3,
  );
  const code = newSecret("recovery"),
    ck = codeKeys(code, "recovery");
  go(change(home, "c3", cat, "recoveryKey", { box: ck.box.pub, sign: ck.sign.pub }));
  const cat2 = newKeys();
  check(
    "a recovery code signs one phone in, as its own person",
    !!H("c4", cat2, account(ann), "", "recovery", ck).refused &&
      !H("c4", cat2, "78", "", "recovery", ck).refused &&
      home.phones().filter(p => p.account === "78").length === 2 &&
      home.say("rekey") !== "",
  );
  check("…once", !!H("c5", newKeys(), "78", "", "recovery", ck).refused);
  // Another device of the same person's, let in by one of theirs
  {
    const dk = codeKeys(newSecret("device"), "device"),
      dev = newKeys(),
      of78 = () => home.phones().filter(p => p.account === "78").length,
      n = of78(),
      link = (sign: string, h = home, time = Date.now()) => h.apply(change(h, "c3", cat, "link", { sign }, time)),
      inn = (h: Home, who: string, k: Keys, acc: string, by: Keys, time = Date.now()) =>
        !h.apply(change(h, who, k, "hello", { ...hello(who, k, acc, "Someone else", "device", by) }, time)).refused,
      clone = () => Home.from(ID, home.manifest(), x => home.piece(x).text);
    check("no device gets in by a code its person never made", !inn(clone(), "d1", dev, "78", dk));
    check("a person's device can make a code for another", !link(dk.sign.pub).refused);
    check(
      "…which is for that person alone, and needs the code itself",
      !inn(clone(), "d1", dev, account(ann), dk) &&
        !inn(clone(), "d1", dev, "78", evil) &&
        !inn(clone(), "d1", dev, "78", codeKeys(newSecret("device"), "device")),
    );
    {
      const h = clone();
      check("…and works for a short time", !inn(h, "d1", dev, "78", dk, Date.now() + 2 * 3600_000));
    }
    {
      const h = clone();
      link("", h);
      check("…or until it is taken back", !inn(h, "d1", dev, "78", dk));
    }
    {
      const h = clone(),
        other = codeKeys(newSecret("device"), "device");
      link(other.sign.pub, h);
      check("a new one ends the one before", !inn(h, "d1", dev, "78", dk) && inn(h, "d1", dev, "78", other));
    }
    const word = { ...hello("d1", dev, "78", "", "device", dk) };
    check(
      "the server can't use it for a phone of its own",
      !!clone().apply(change(home, "d2", dev, "hello", word)).refused &&
        !!clone().apply(change(home, "d1", evil, "hello", word)).refused,
    );
    check(
      "with it a device signs in as that person, whose name stays",
      inn(home, "d1", dev, "78", dk) && of78() === n + 1 && home.people().find(p => p.account === "78")?.name === "Cat",
    );
    check("…once", !inn(home, "d3", newKeys(), "78", dk));
    check(
      "one device can sign out by itself, the others stay",
      !go(change(home, "d1", dev, "signOut", {})).refused &&
        of78() === n &&
        go(change(home, "d1", dev, "addItemWithUnit", item())).void === "stranger",
    );
    check(
      "…but not a person's only one",
      !!go(change(home, ann.who, A, "signOut", {})).refused && home.phones().some(p => p.who === ann.who),
    );
    link(codeKeys(newSecret("device"), "device").sign.pub);
  }
  const before = home.check(),
    M2 = "b".repeat(64),
    o2 = go(change(home, ann.who, A, "rekey", { epoch: home.epoch + 1, mark: M2, accounts: ["78"], phones: [] }));
  check(
    "new keys take a person out, and end the invite",
    !o2.refused &&
      home.epoch === 2 &&
      home.say("mark") === M2 &&
      home.phones().length === 2 &&
      !home.invite() &&
      !home.links().length &&
      !home.say("rekey") &&
      home.check() !== before,
  );
  {
    const h = Home.from(ID, home.manifest(), n => home.piece(n).text),
      e = h.epoch,
      o = h.apply({
        ...change(h, bob.who, B, "rekey", { epoch: e + 1, mark: "d".repeat(64), accounts: [account(ann)], phones: [] }),
        out: "",
      });
    check(
      "a new key that came as an ordinary change is none: nobody is taken out behind the server's back",
      o.void === "unknown" && h.epoch === e && h.phones().length === home.phones().length,
    );
  }
  check(
    "…who then can't do anything",
    go(change(home, "c3", cat, "addItemWithUnit", item())).void === "stranger" &&
      go(change(home, "c3", cat, "hello", { ...hello("c3", cat, "78", "Cat", "invite", codeKeys(invite, "invite")) }))
        .refused !== undefined,
  );
  check(
    "…and an epoch can't be skipped or gone back to",
    [1, 2, 4].every(
      epoch => !!go(change(home, ann.who, A, "rekey", { epoch, mark: M2, accounts: [], phones: [] })).refused,
    ),
  );
}

// What a household brings along when it moves
{
  const T0 = Date.now(),
    old = { ...home.db.tables },
    rows = Object.fromEntries(
      ["list", "item", "knownItem", "store", "section", "purchase", "purchaseDetail", "storePrice"].map(k => [
        k,
        old[k]!.iter().map((r: any) => ({
          ...r,
          householdId: 7n,
          ...("hk" in r ? { hk: r.hk.replace(/^1:/, "7:") } : {}),
        })),
      ]),
    );
  rows.purchase!.push({
    id: 5000n,
    householdId: 7n,
    key: "tea",
    name: "Tea",
    storeUid: "",
    price: 1,
    at: BigInt(T0),
    by: "Ann",
  });
  const A = keys.get(ann.who)!,
    h = Home.moved(ID, rows, {
      number: "7",
      name: "",
      mark: MARK,
      calendar: "",
      people: [{ account: "1", name: "Ann" }],
      phones: [{ who: ann.who, account: "1", box: A.box.pub, sign: A.sign.pub, label: "" }],
      done: [{ id: "already-done-1", who: ann.who }],
    }),
    same = (v: string) =>
      JSON.stringify(h.view(v).map(plain).sort()) === JSON.stringify(home.view(v).map(plain).sort());
  check(
    "a moved household shows what it showed",
    same("my_items") && same("my_known_items") && same("my_lists") && h.view("my_items").length > 5,
  );
  const g = (r: string, a: object, time = T0) =>
      h.apply(change(h, ann.who, A, r, { changeId: uid(), clientAt: time, ...a }, time)),
    it = h.view("my_items").find((x: any) => !x.checked)!;
  const o = [
    g("checkItemAt", { itemUid: it.uid, checked: true, storeUid: "" }),
    g("clearChecked", { listUid: it.listUid }),
    g("checkItemAt", { itemUid: h.view("my_items").find((x: any) => !x.checked)!.uid, checked: true, storeUid: "" }),
    g(
      "addItemWithUnit",
      { listUid: first, itemUid: uid(), name: "Bread", qty: 1, note: "", unit: "" },
      T0 + 50 * 3600_000,
    ),
  ];
  check(
    "…and goes on from there: bought, cleared, and added to days later",
    o.every(x => !x.refused && !x.fault),
    JSON.stringify(o),
  );
  check(
    "…with what was sent before the move not counted again",
    g("addItem", { changeId: "already-done-1", listUid: first, itemUid: uid(), name: "Tea", qty: 1, note: "" })
      .again === true,
  );
}

// The outcome of a fixed log: if this fails, a rule changed, and phones on two versions would come to differ. Raise
// RULES in shared/home.ts and set the new outcome.
{
  const h = new Home(ID),
    k = keysFrom(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
  let i = 0;
  const T0 = 1_800_000_000_000,
    g = (r: string, a: Record<string, unknown>) => {
      i++;
      h.apply(change(h, "aa", k, r, { changeId: `change-${i}`, clientAt: T0 + i, ...a }, T0 + i * 1000));
    };
  g("hello", {
    ...hello("aa", k, "1", "Ann", "start", undefined, {
      home: "Home",
      listUid: "list-0001",
      currency: "USD",
      measures: "us",
      mark: MARK,
    }),
  });
  g("addStore", { storeUid: "store-001", kind: "walmart", name: "Walmart" });
  const words = [
    ...new Set(
      [
        ...readFileSync(new URL("../shared/sections.ts", import.meta.url), "utf8").matchAll(
          /["'`]([a-z][a-z' ,]+)["'`]/g,
        ),
      ]
        .flatMap(m => m[1]!.split(","))
        .map(w => w.trim())
        .filter(w => w.length > 2),
    ),
  ]
    .sort()
    .slice(0, 2000);
  words.forEach((name, j) => {
    g("addItemWithUnit", {
      listUid: "list-0001",
      itemUid: `item-${1000 + j}`,
      name,
      qty: 1 + (j % 3),
      note: "",
      unit: ["", "lb", "ct"][j % 3],
    });
    if (j % 2) g("checkItemAt", { itemUid: `item-${1000 + j}`, checked: true, storeUid: "store-001" });
    if (j % 4 === 1) g("setPrice", { itemUid: `item-${1000 + j}`, cents: 100 + j });
    if (j % 25 === 24) g("clearChecked", { listUid: "list-0001" });
  });
  g("renameKnown", { from: words[1]!, to: "Something else" });
  g("setAlso", { name: words[2]!, also: words[3]!, on: true });
  g("putRecipe", {
    recipeUid: "recipe-01",
    name: "Stew",
    source: "",
    servings: "4",
    ingredients: "2 leeks",
    steps: "Cook.",
    notes: "",
    tags: "",
  });
  g("putMeal", { mealUid: "meal-0001", day: "2027-01-15", recipeUid: "recipe-01", text: "Stew" });
  const OUTCOME = {
    1: "8e6ffd317cf3b331",
    2: "8e6ffd317cf3b331",
    3: "8e6ffd317cf3b331",
    4: "8e6ffd317cf3b331",
    5: "8e6ffd317cf3b331",
    6: "8e6ffd317cf3b331",
    7: "8e6ffd317cf3b331",
    8: "8e6ffd317cf3b331",
    9: "8e6ffd317cf3b331",
    10: "8e6ffd317cf3b331",
  } as Record<number, string>;
  check(
    "a fixed log comes out as it always has under these rules",
    OUTCOME[RULES] === h.digest,
    `rules ${RULES}: ${h.digest}, ${words.length} words`,
  );
}

// A list for some of the household: who is shown what, and what becomes of it
{
  const T0 = 1_800_000_000_000,
    h = new Home(ID),
    [a, b, c] = [newKeys(), newKeys(), newKeys()],
    inv = newSecret("invite"),
    [L, P] = ["list-0001", "list-0002"];
  let i = 0;
  const g = (k: typeof a, who: string, r: string, args: Record<string, unknown>) =>
    h.apply(change(h, who, k, r, { changeId: `change-${++i}`, clientAt: T0 + i, ...args }, T0 + i * 1000));
  const ann = (r: string, x: Record<string, unknown>) => g(a, "aa", r, x),
    names = (view: string, account: string) =>
      h
        .view(view, account)
        .map(x => x.name ?? x.key)
        .sort()
        .join();
  ann(
    "hello",
    hello("aa", a, "1", "Ann", "start", undefined, {
      home: "Home",
      listUid: L,
      currency: "USD",
      measures: "us",
      mark: MARK,
    } as any) as any,
  );
  ann("invite", { code: inv });
  g(b, "bb", "hello", hello("bb", b, "2", "Bob", "invite", codeKeys(inv, "invite")) as any);
  g(c, "cc", "hello", hello("cc", c, "3", "Cat", "invite", codeKeys(inv, "invite")) as any);
  const add = (listUid: string, n: number, name: string) =>
    ann("addItemWithUnit", { listUid, itemUid: `item-000${n}`, name, qty: 1, note: "", unit: "" });
  add(L, 1, "Milk");
  const made = ann("addListFor", { listUid: P, name: "Party", accounts: ["2", "99"] });
  add(P, 2, "Cake");
  add(P, 3, "Milk");
  check("a list for some is made", !made.refused && h.view("my_lists", "1").length === 2, made.refused);
  check(
    "…with whoever made it and the people picked, and nobody who is not here",
    h
      .view("my_list_shares", "1")
      .map(s => s.account)
      .sort()
      .join() === "1,2",
  );
  check("…they see it", names("my_lists", "2") === "Groceries,Party" && names("my_items", "2") === "Cake,Milk,Milk");
  check(
    "…and the others do not, nor its items",
    names("my_lists", "3") === "Groceries" && names("my_items", "3") === "Milk",
  );
  check(
    "…nor are its items suggested to them, but for what the household knew",
    names("my_known_items", "3") === "Milk" && names("my_known_items", "1") === "Cake,Milk",
  );
  ann("setStorePrice", { name: "Cake", storeUid: "store-001", cents: 500 });
  ann("addStore", { storeUid: "store-001", kind: "aldi", name: "Aldi" });
  ann("checkItemAt", { itemUid: "item-0002", checked: true, storeUid: "store-001" });
  ann("setPrice", { itemUid: "item-0002", cents: 900 });
  ann("clearChecked", { listUid: P });
  check(
    "what was bought there is in their History alone",
    names("my_last_bought", "2") === "cake" &&
      names("my_last_bought", "3") === "" &&
      h.call("itemHistory", { key: "Cake" }, "1").length === 1 &&
      h.call("itemHistory", { key: "Cake" }, "3").length === 0,
  );
  check(
    "…and so are its prices",
    names("my_prices", "3") === "" && names("my_store_prices", "3") === "" && names("my_store_prices", "1") === "cake",
  );
  const only = ann("shareList", { listUid: L, everyone: false, accounts: [] });
  check("the last list everyone has stays everyone's", !only.refused && names("my_lists", "3") === "Groceries");
  ann("deleteList", { listUid: L });
  check("…and can't be deleted", names("my_lists", "3") === "Groceries");
  const other = g(c, "cc", "shareList", { listUid: P, everyone: true, accounts: [] });
  check("who does not see a list can't share it", !other.refused && names("my_lists", "3") === "Groceries");
  add(P, 4, "Candles");
  ann("moveItem", { itemUid: "item-0004", listUid: L });
  check("an item moved to everyone's list is everyone's", names("my_known_items", "3") === "Candles,Milk");
  ann("renameKnown", { from: "Cake", to: "Torte" });
  check(
    "another name for an item stays with them",
    names("my_known_items", "3") === "Candles,Milk" && names("my_known_items", "2") === "Candles,Milk,Torte",
  );
  add(P, 5, "Balloons");
  const back = Home.from(ID, h.manifest(), n => h.piece(n).text);
  check("a snapshot keeps who sees what", back.digest === h.digest && back.view("my_lists", "3").length === 1);
  ann("shareList", { listUid: P, everyone: true, accounts: [] });
  check(
    "shared with everyone, its items are everyone's",
    names("my_lists", "3") === "Groceries,Party" && names("my_known_items", "3").includes("Balloons"),
  );
  ann("shareList", { listUid: P, everyone: false, accounts: [] });
  check(
    "taken back, it is for one alone",
    names("my_lists", "2") === "Groceries" && names("my_lists", "1") === "Groceries,Party",
  );
  g(b, "bb", "addListFor", { listUid: "list-0003", name: "Gifts", accounts: [] });
  g(b, "bb", "addItemWithUnit", {
    listUid: "list-0003",
    itemUid: "item-0009",
    name: "Ring",
    qty: 1,
    note: "",
    unit: "",
  });
  check(
    "nobody else sees the list of another",
    names("my_lists", "1") === "Groceries,Party" && !names("my_known_items", "1").includes("Ring"),
  );
  g(b, "bb", "leave", {});
  check(
    "who leaves takes the lists nobody else had",
    !h.db.tables.list!.uid.find("list-0003") &&
      !h.db.tables.item!.uid.find("item-0009") &&
      !h.db.tables.knownItem!.iter().some(k => k.name === "Ring") &&
      !h.db.tables.listShare!.iter().some(s => s.account === "2"),
  );
}

// Items moved between lists, by the household's rules and as a device shows them before those answer
{
  type Go = [string, Record<string, unknown>];
  const T0 = 1_800_000_000_000,
    k = newKeys(),
    L = "list-0001",
    P = "list-0002";
  const after = (...all: Go[]) => {
    const h = new Home(ID);
    let i = 0;
    const g = ([r, a]: Go) =>
      h.apply(change(h, "aa", k, r, { changeId: `change-${++i}`, clientAt: T0 + i, ...a }, T0 + i * 1000));
    const start = { home: "Home", listUid: L, currency: "USD", measures: "us", mark: MARK };
    g(["hello", { ...hello("aa", k, "1", "Ann", "start", undefined, start as any) }]);
    g(["addStore", { storeUid: "store-001", kind: "aldi", name: "Aldi" }]);
    g(["addList", { listUid: P, name: "Party" }]);
    const none: Snapshot = {
      ...{ household: null, members: [{ identityHex: "me", name: "Ann" }], known: [], sections: [], options: [] },
      ...{ prices: [], storePrices: [], items: [], stores: [{ uid: "store-001", name: "Aldi", kind: "aldi" }] },
      lists: [L, P].map((uid, position) => ({ uid, name: uid, position, storeUid: "" })),
    } as any;
    all.forEach(g);
    const shown = applyOps(
      none,
      all.map(([reducer, a], j) => ({ reducer, args: { changeId: `c${j}`, clientAt: T0 + 9 + j, ...a } })),
      "me",
    );
    const say = (items: any[], paid: any[]) =>
      items
        .map(x => {
          const p = paid.find(p => p.itemUid === x.uid);
          return `${x.listUid === L ? "home" : "party"} ${x.qty}${x.unit} ${x.checked ? "bought" : "open"}${x.price >= 0 ? ` at ${x.price}` : ""}${p?.total >= 0 ? ` paid ${p.total} off ${p.discount}` : ""}${x.note ? ` (${x.note})` : ""}`;
        })
        .sort()
        .join(", ");
    return [say(h.view("my_items"), h.view("my_paid")), say(shown.items, shown.paid ?? [])];
  };
  const add = (listUid: string, itemUid: string, qty: number, unit: string, note = ""): Go => [
      "addItemWithUnit",
      { listUid, itemUid, name: "Milk", qty, unit, note },
    ],
    buy = (itemUid: string): Go => ["checkItemAt", { itemUid, checked: true, storeUid: "store-001" }],
    move = (itemUid: string, listUid: string): Go => ["moveItem", { itemUid, listUid }],
    A = "item-aaaa",
    B = "item-bbbb";
  const is = (name: string, all: Go[], want: string) => {
    const [rules, device] = after(...all);
    check(name, rules === want && device === want, `rules: ${rules}\n      device: ${device}\n      wanted: ${want}`);
  };
  is(
    "an item moved to a list deleted meanwhile stays",
    [add(L, A, 1, "L"), ["deleteList", { listUid: P }], move(A, P)],
    "home 1L open",
  );
  is(
    "1 L and 500 mL moved together are 1500 mL",
    [add(L, A, 1, "L"), add(P, B, 500, "mL"), move(B, L)],
    "home 1500mL open",
  );
  is(
    "…and 500 g with 1500 g 2 kg, once one is in kg",
    [add(L, A, 1, "kg"), add(P, B, 1000, "g"), move(B, L)],
    "home 2kg open",
  );
  is(
    "what can't be added up stays two items",
    [add(L, A, 1, "L"), add(P, B, 2, "pack"), move(B, L)],
    "home 1L open, home 2pack open",
  );
  is(
    "a bare name is any amount of it",
    [add(L, A, 1, ""), add(P, B, 2, "L", "whole"), move(B, L)],
    "home 2L open (whole)",
  );
  is(
    "open to a list where it was bought",
    [add(L, A, 1, "L"), buy(A), add(P, B, 2, "L"), move(B, L)],
    "home 1L bought, home 2L open",
  );
  is(
    "bought to a list where it is still open",
    [add(L, A, 1, "L"), add(P, B, 2, "L"), buy(B), move(B, L)],
    "home 1L open, home 2L bought",
  );
  is(
    "…and back again",
    [add(L, A, 1, "L"), add(P, B, 2, "L"), buy(B), move(B, L), move(B, P)],
    "home 1L open, party 2L bought",
  );
  is(
    "bought to a list where it was bought",
    [add(L, A, 1, "L"), buy(A), add(P, B, 2, "L"), buy(B), move(B, L)],
    "home 1L bought, home 2L bought",
  );
  const paid: Go[] = [
    add(P, B, 2, ""),
    buy(B),
    ["setPrice", { itemUid: B, cents: 300 }],
    ["setPaid", { itemUid: B, total: 500, discount: 100, qty: 2, unit: "", currency: "USD" }],
  ];
  is("what was paid moves along", [...paid, move(B, L)], "home 2 bought at 300 paid 500 off 100");
  const back = {
    listUid: P,
    itemUid: "item-cccc",
    name: "Milk",
    qty: 2,
    unit: "",
    note: "",
    sectionUid: "",
    checked: true,
  };
  const was = {
    checkAt: T0 + 5,
    boughtAt: "store-001",
    price: 300,
    total: 500,
    discount: 100,
    paidQty: 2,
    paidUnit: "",
  };
  const rest = { sizeQty: 0, sizeUnit: "", currency: "USD" };
  is(
    "…and comes back with an item removed by mistake, beside one added since",
    [...paid, ["deleteItem", { itemUid: B }], add(P, A, 1, ""), ["restoreItem", { ...back, ...was, ...rest }]],
    "party 1 open, party 2 bought at 300 paid 500 off 100",
  );
  is("1 L added to 500 mL on a list is 1500 mL", [add(L, A, 500, "mL"), add(L, B, 1, "L")], "home 1500mL open");
  is(
    "a price of its own isn't lost in another",
    [add(L, A, 1, ""), add(P, B, 1, ""), ["setPrice", { itemUid: B, cents: 250 }], move(B, L)],
    "home 1 open, home 1 open at 250",
  );
}

// Speed, at the size of a large household
const big = new Home(ID),
  bk = newKeys();
const go = (reducer: string, args: object) =>
  big.apply(change(big, "aa", bk, reducer, { changeId: uid(), clientAt: Date.now(), ...args }));
go("hello", {
  ...hello("aa", bk, "1", "Ann", "start", undefined, {
    home: "Home",
    listUid: "list00001",
    currency: "USD",
    measures: "us",
    mark: MARK,
  }),
});
let t = performance.now();
for (let i = 0; i < 200; i++)
  go("putRecipes", {
    recipes: Array.from({ length: 25 }, (_, j) => ({
      recipeUid: `recipe-${i}-${j}`,
      name: `Recipe ${i} ${j}`,
      source: "",
      servings: "4",
      ingredients: "2 leeks\n".repeat(12),
      steps: "Cook it slowly and stir. ".repeat(60),
      notes: "",
      tags: "",
    })),
  });
const put = performance.now() - t;
t = performance.now();
const m = big.manifest(),
  size = Object.keys(m.pieces).reduce((a, p) => a + big.piece(p).text.length, 0),
  out1 = performance.now() - t;
t = performance.now();
const back = Home.from(ID, m, p => big.piece(p).text),
  load = performance.now() - t;
t = performance.now();
for (let i = 0; i < 500; i++)
  go("addItemWithUnit", { listUid: "list00001", itemUid: uid(), name: `Thing ${i % 90}`, qty: 1, note: "", unit: "" });
const each = (performance.now() - t) / 500;
t = performance.now();
const m2 = big.manifest(),
  again = performance.now() - t;
console.log(
  `      5000 recipes: ${put.toFixed(0)} ms to take in, ${(size / 1e6).toFixed(1)} MB in ${Object.keys(m.pieces).length} pieces written in ${out1.toFixed(0)} ms, read in ${load.toFixed(0)} ms; then ${each.toFixed(2)} ms a change, and ${again.toFixed(0)} ms for a snapshot of what changed (${Object.keys(m2.pieces).filter(k => m2.pieces[k] !== m.pieces[k]).length} pieces)`,
);
check(
  "a household of 5000 recipes is held and read back whole",
  back.digest === m.digest && back.view("my_recipe_index").length === 5000,
);
const queued = [
  ...readdirSync(new URL("../web/src/store/", import.meta.url))
    .map(f => readFileSync(new URL(`../web/src/store/${f}`, import.meta.url), "utf8"))
    .join("\n")
    .matchAll(/\b(?:queue|put)\(\s*"(\w+)"/g),
].map(m => m[1]!);
check(
  `all ${new Set(queued).size} kinds of change the app makes are known here`,
  queued.length > 40 && queued.every(q => HOUSEHOLD_CHANGES.has(q) || ONLY_HERE.has(q)),
  queued.filter(q => !HOUSEHOLD_CHANGES.has(q)).join(),
);
ann.c.disconnect();
bob.c.disconnect();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
