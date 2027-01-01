// Integration test: several phones against the development database (npm run dev).
//   npm run build:server && npm run publish:dev && npm run generate && npm run test:server
// Each run makes a fresh household, so it can run again without a reset.
import { fileURLToPath } from "node:url";
import { addFive } from "./five-stores.ts";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS as ALL } from "../shared/views.ts";

const URI = process.env.LIST_URI ?? "ws://127.0.0.1:3011",
  DB = process.env.LIST_DB ?? "shopping-dev";
const VIEWS = [...ALL, "my_recipes", "my_meals"];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const settle = () => sleep(300);
const uid = () => crypto.randomBytes(12).toString("base64url");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => ALPHABET[b % 32]).join("");
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};

type Phone = { conn: DbConnection };
function connect(token?: string): Promise<Phone & { token: string }> {
  return new Promise((resolve, reject) => {
    DbConnection.builder()
      .withUri(URI)
      .withDatabaseName(DB)
      .withToken(token)
      .onConnect((conn, _id, tok) => resolve({ conn, token: tok }))
      .onConnectError((_c, e) => reject(e))
      .build();
  });
}
function subscribe(p: Phone) {
  return new Promise<void>((resolve, reject) =>
    p.conn
      .subscriptionBuilder()
      .onApplied(() => resolve())
      .onError((ctx: any) => reject(new Error(String(ctx?.event?.message ?? ctx))))
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
}
const call = async (p: Phone, name: string, args: any) => {
  try {
    await (p.conn.reducers as any)[name](args);
    return null;
  } catch (e: any) {
    return String(e?.message ?? e);
  }
};
const rows = (p: Phone, view: string): any[] => [...(p.conn.db as any)[view].iter()];
const items = (p: Phone) => rows(p, "myItems");
const byName = (p: Phone, name: string) => items(p).find(x => x.name === name);
let clock = BigInt(Date.now());
const at = () => (clock += 1000n);
const change = () => ({ changeId: uid(), clientAt: at() });

const ann = await connect(),
  bob = await connect(),
  cat = await connect(),
  eve = await connect();
for (const p of [ann, bob, cat, eve]) await subscribe(p);

// Households and joining
const groceries = uid();
check(
  "a code that is not 12 code characters is refused",
  (await call(ann, "createHousehold", {
    householdName: "Home",
    memberName: "Ann",
    listUid: groceries,
    code: "SHORT",
  })) !== null &&
    (await call(ann, "createHousehold", {
      householdName: "Home",
      memberName: "Ann",
      listUid: groceries,
      code: "OOOOOOOOOOOO",
    })) !== null,
);
const annCode = newCode();
check(
  "a phone starts a household with the code it made",
  (await call(ann, "createHousehold", {
    householdName: "Home",
    memberName: "Ann",
    listUid: groceries,
    code: annCode,
  })) === null,
);
await settle();
const home = rows(ann, "myHousehold")[0];
check(
  "it gets a join code and a Groceries list",
  !!home && /^[A-Z2-9]{12}$/.test(home.code) && rows(ann, "myLists")[0]?.name === "Groceries",
);
check(
  "a second household from the same phone is refused",
  (await call(ann, "createHousehold", { householdName: "X", memberName: "Ann", listUid: uid(), code: newCode() })) !==
    null,
);
check(
  "a code already taken is refused",
  (await call(eve, "createHousehold", { householdName: "X", memberName: "Eve", listUid: uid(), code: annCode })) !==
    null,
);
check(
  "before joining, a phone sees nothing",
  rows(bob, "myLists").length === 0 && rows(bob, "myHousehold").length === 0,
);
check(
  "adding before joining is refused",
  (await call(bob, "addItem", { ...change(), listUid: groceries, itemUid: uid(), name: "Milk", qty: 1, note: "" })) !==
    null,
);
await call(bob, "join", { code: "WRONGCODE2", memberName: "Bob" });
await settle();
check(
  "a wrong code is a soft message",
  rows(bob, "myStatus")[0]?.status.includes("invalid or has already been used") && rows(bob, "myMembers").length === 0,
);
check(
  "a code is read without case or spaces",
  (await call(bob, "join", {
    code: " " + home.code.toLowerCase().slice(0, 5) + " " + home.code.slice(5),
    memberName: "Bob",
  })) === null,
);
await call(cat, "join", { code: home.code, memberName: "Cat" });
await settle();
check(
  "joined phones see the household and its lists",
  rows(bob, "myMembers").length === 3 && rows(cat, "myLists").length === 1,
);
check("a household's rows stay in it", rows(eve, "myLists").length === 0);
for (let i = 0; i < 5; i++) await call(eve, "join", { code: "NOPE" + i + "ABCDE", memberName: "Eve" });
await call(eve, "join", { code: home.code, memberName: "Eve" });
await settle();
check(
  "five wrong codes lock joining, even with the right one",
  rows(eve, "myMembers").length === 0 && /Too many/.test(rows(eve, "myStatus")[0]?.status ?? ""),
);

// Adding, live
const milk = uid();
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: milk, name: "  Milk ", qty: 1, note: "" });
await settle();
check("an item shows on the other phones", byName(bob, "Milk")?.qty === 1 && byName(cat, "Milk")?.addedBy === "Ann");
const milk2 = uid();
await call(bob, "addItem", { ...change(), listUid: groceries, itemUid: milk2, name: "milk", qty: 2, note: "2%" });
await settle();
check(
  "the same name again raises the quantity, one line",
  items(ann).filter(x => x.key === "milk").length === 1 &&
    byName(ann, "Milk")?.qty === 3 &&
    byName(ann, "Milk")?.note === "2%",
);
await call(bob, "checkItem", { ...change(), itemUid: milk2, checked: true });
await settle();
check("a change through the merged ID reaches the one line", byName(ann, "Milk")?.checked === true);
await call(cat, "addItem", { ...change(), listUid: groceries, itemUid: uid(), name: "Milk", qty: 1, note: "" });
await settle();
check(
  "adding a checked item brings it back with the new quantity",
  byName(ann, "Milk")?.checked === false && byName(ann, "Milk")?.qty === 1,
);
const known = rows(ann, "myKnownItems").find(k => k.name.toLowerCase() === "milk");
check("names are learned with a count", known?.count === 3);

// The outbox contract
const eggs = uid(),
  eggsChange = change();
await call(ann, "addItem", { ...eggsChange, listUid: groceries, itemUid: eggs, name: "Eggs", qty: 1, note: "" });
check(
  "a change sent twice applies once",
  (await call(ann, "addItem", { ...eggsChange, listUid: groceries, itemUid: eggs, name: "Eggs", qty: 1, note: "" })) ===
    null,
);
await settle();
check("…so the quantity is still one", byName(ann, "Eggs")?.qty === 1);
check(
  "the phone sees which of its changes were applied",
  rows(ann, "myAppliedChanges").some(c => c.changeId === eggsChange.changeId) &&
    !rows(bob, "myAppliedChanges").some(c => c.changeId === eggsChange.changeId),
);
const early = at(),
  late = at();
await call(bob, "editItem", { changeId: uid(), clientAt: late, itemUid: eggs, name: "Eggs", qty: 12, note: "" });
await call(cat, "editItem", { changeId: uid(), clientAt: early, itemUid: eggs, name: "Eggs", qty: 6, note: "large" });
await settle();
check("an older edit arriving later loses on the field it changed", byName(ann, "Eggs")?.qty === 12);
check("…and still sets a field nobody changed later", byName(ann, "Eggs")?.note === "large");
await call(ann, "deleteItem", { ...change(), itemUid: eggs });
await settle();
check("a deletion removes the item everywhere", !byName(cat, "Eggs"));
check(
  "an edit to a deleted item does nothing, without an error",
  (await call(bob, "editItem", { ...change(), itemUid: eggs, name: "Eggs", qty: 2, note: "" })) === null &&
    !byName(ann, "Eggs"),
);
check(
  "a check-off of a deleted item does nothing, without an error",
  (await call(cat, "checkItem", { ...change(), itemUid: eggs, checked: true })) === null,
);
check(
  "an add to a removed list does nothing, without an error",
  (await call(ann, "addItem", { ...change(), listUid: uid(), itemUid: uid(), name: "Bread", qty: 1, note: "" })) ===
    null,
);
check(
  "bad input is a real error",
  (await call(ann, "addItem", {
    ...change(),
    listUid: groceries,
    itemUid: uid(),
    name: "x".repeat(81),
    qty: 1,
    note: "",
  })) !== null &&
    (await call(ann, "addItem", {
      ...change(),
      listUid: groceries,
      itemUid: uid(),
      name: "Bread",
      qty: 0,
      note: "",
    })) !== null,
);

// Check off and clear
const bread = uid();
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: bread, name: "Bread", qty: 1, note: "" });
await call(bob, "checkItem", { ...change(), itemUid: bread, checked: true });
const oldUncheck = { changeId: uid(), clientAt: clock - 100_000n };
await call(cat, "checkItem", { ...oldUncheck, itemUid: bread, checked: false });
await settle();
check("an offline uncheck older than the check-off is ignored", byName(ann, "Bread")?.checked === true);
await call(ann, "clearChecked", { ...change(), listUid: groceries });
await settle();
check("clear checked empties recently bought and keeps the rest", !byName(bob, "Bread") && !!byName(bob, "Milk"));

// Lists
const costco = uid();
await call(cat, "addList", { ...change(), listUid: costco, name: "Costco" });
await call(bob, "renameList", { changeId: uid(), clientAt: clock - 50_000n, listUid: costco, name: "Old name" });
await settle();
check(
  "a list is added, and an older rename loses",
  rows(ann, "myLists").find(l => l.uid === costco)?.name === "Costco",
);
await call(ann, "addItem", { ...change(), listUid: costco, itemUid: uid(), name: "Milk", qty: 1, note: "" });
await settle();
check("the same name on another list is its own line", items(ann).filter(x => x.key === "milk").length === 2);

// A list for some of the household: the server sends its rows to them alone
{
  const id = (n: string) => String(rows(ann, "myPeople").find(p => p.name === n)!.accountId),
    sees = (p: typeof ann, list: string, item: string) =>
      [
        rows(p, "myLists").some(l => l.uid === list),
        items(p).some(x => x.name === item),
        rows(p, "myKnownItems").some(k => k.name === item),
        rows(p, "myListShares").some(x => x.listUid === list),
      ].join(),
    gifts = uid(),
    ring = uid();
  await call(ann, "addListFor", { ...change(), listUid: gifts, name: "Gifts", accounts: [id("Cat")] });
  await call(ann, "addItem", { ...change(), listUid: gifts, itemUid: ring, name: "Ring", qty: 1, note: "" });
  await settle();
  const all = "true,true,true,true",
    none = "false,false,false,false";
  check(
    "a list shared with one member is sent to both",
    sees(ann, gifts, "Ring") === all && sees(cat, gifts, "Ring") === all,
  );
  check("…and nothing of it to the rest", sees(bob, gifts, "Ring") === none, sees(bob, gifts, "Ring"));
  await call(ann, "checkItem", { ...change(), itemUid: ring, checked: true });
  await call(ann, "clearChecked", { ...change(), listUid: gifts });
  const past = async (p: typeof ann) =>
    ((await (p.conn.procedures as any).itemHistory({ key: "ring" })) as any[]).length;
  check("…nor what was bought from it", (await past(cat)) === 1 && (await past(bob)) === 0);
  await call(ann, "shareList", { ...change(), listUid: gifts, everyone: false, accounts: [] });
  await settle();
  check("taken off it, a member no longer gets it", !rows(cat, "myLists").some(l => l.uid === gifts));
  await call(ann, "shareList", { ...change(), listUid: gifts, everyone: true, accounts: [] });
  await settle();
  check(
    "shared with everyone, everyone gets it",
    [ann, bob, cat].every(p => rows(p, "myLists").some(l => l.uid === gifts)),
  );
  await call(ann, "deleteList", { ...change(), listUid: gifts });
  await settle();
}

// Staying in
const again = await connect(bob.token);
await subscribe(again);
check("a phone reconnecting with its token is still in", rows(again, "myLists").length === 2);
const bobId = rows(ann, "myMembers")
  .find(m => m.name === "Bob")
  .identity.toHexString();
await call(ann, "removeMember", { identityHex: bobId });
await settle();
check(
  "a lost phone is removed by an owner",
  rows(again, "myLists").length === 0 &&
    (await call(again, "addItem", { ...change(), listUid: groceries, itemUid: uid(), name: "X", qty: 1, note: "" })) !==
      null,
);

// ---- Milestone 4: sections, stores, products, prices
check("a new household starts with no stores: it adds its own", rows(ann, "myStores").length === 0);
await addFive(ann.conn as any);
await settle();
const stores = rows(ann, "myStores"),
  sections = rows(ann, "mySections");
check(
  "stores are added, and a household starts with 14 sections",
  stores.length === 5 && sections.length === 14 && stores.some(x => x.kind === "samsclub"),
);
const sec = (n: string) => sections.find(x => x.name === n)!.uid;
const store = (k: string) => stores.find(x => x.kind === k)!.uid;
const bananas = uid();
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: bananas, name: "Bananas", qty: 1, note: "" });
await settle();
check("a new item gets its section from its name", byName(cat, "Bananas")?.sectionUid === sec("Produce"));
const widget = uid();
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: widget, name: "Gizmo", qty: 1, note: "" });
await settle();
check("an unknown name gets no section", byName(ann, "Gizmo")?.sectionUid === "");
await call(cat, "setSection", { ...change(), itemUid: widget, sectionUid: sec("Household") });
await settle();
await call(ann, "deleteItem", { ...change(), itemUid: widget });
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: uid(), name: "Gizmo", qty: 1, note: "" });
await settle();
check("a section the household taught is used the next time", byName(ann, "Gizmo")?.sectionUid === sec("Household"));
await call(cat, "setSection", { ...change(), itemUid: bananas, sectionUid: sec("Produce") });
check(
  "an older section change loses",
  (await call(ann, "setSection", { changeId: uid(), clientAt: 1n, itemUid: bananas, sectionUid: sec("Frozen") })) ===
    null && (await settle(), byName(ann, "Bananas")?.sectionUid === sec("Produce")),
);
const order = JSON.stringify([sec("Frozen"), sec("Produce"), "not-a-section"]);
await call(ann, "setSectionOrder", { ...change(), storeUid: store("aldi"), order });
await settle();
check(
  "a store keeps its own walking order, without unknown sections",
  rows(cat, "myStores").find(x => x.uid === store("aldi"))?.sectionOrder ===
    JSON.stringify([sec("Frozen"), sec("Produce")]),
);
const iconOf = (p: Phone, name: string) => rows(p, "mySectionIcons").find(x => x.sectionUid === sec(name))?.icon;
await call(ann, "setSectionIcon", { ...change(), sectionUid: sec("Produce"), icon: "carrot" });
await call(ann, "setSectionIcon", { ...change(), sectionUid: sec("Frozen"), icon: "star" });
await call(cat, "setSectionIcon", { ...change(), sectionUid: sec("Frozen"), icon: "ice-cream" });
await call(ann, "setSectionIcon", { changeId: uid(), clientAt: 1n, sectionUid: sec("Frozen"), icon: "box" });
await settle();
check(
  "a section's icon is the household's, and the newest choice stays",
  iconOf(cat, "Produce") === "carrot" && iconOf(ann, "Frozen") === "ice-cream",
);
check(
  "…with no other text as an icon, and none for a section that isn't theirs",
  (await call(ann, "setSectionIcon", { ...change(), sectionUid: sec("Produce"), icon: "<b>" })) !== null &&
    (await call(ann, "setSectionIcon", { ...change(), sectionUid: "not-a-section", icon: "box" })) === null &&
    (await settle(), rows(ann, "mySectionIcons").length === 2),
);
await call(ann, "setListStore", { ...change(), listUid: groceries, storeUid: store("aldi") });
await settle();
check("a list is tied to a store", rows(cat, "myLists").find(l => l.uid === groceries)?.storeUid === store("aldi"));

{
  const party = uid(),
    late = uid(),
    lists = () => rows(cat, "myLists").map(l => l.uid),
    bought = uid();
  await call(ann, "addList", { ...change(), listUid: party, name: "Party" });
  for (const [itemUid, name] of [
    [uid(), "Balloons"],
    [bought, "Party hats"],
  ])
    await call(ann, "addItem", { ...change(), listUid: party, itemUid, name, qty: 1, note: "" });
  await call(ann, "checkItem", { ...change(), itemUid: bought, checked: true });
  await settle();
  const before = items(cat).length;
  await call(cat, "deleteList", { ...change(), listUid: party });
  await call(ann, "addItem", { ...change(), listUid: party, itemUid: late, name: "Cake", qty: 1, note: "" });
  await settle();
  check(
    "a list is deleted with its items, and what is added to it later",
    !lists().includes(party) && items(cat).length === before - 2,
  );
  const hats = (await (cat.conn.procedures as any).itemHistory({ key: "party hats" })) as any[];
  check("…and what was bought from it stays in the history", hats.length === 1, String(hats.length));
  check(
    "…as do the names of everything that was on it",
    ["Balloons", "Party hats"].every(n => rows(cat, "myKnownItems").some(k => k.name === n)),
  );
  await call(ann, "addList", { ...change(), listUid: uid(), name: "Another" });
  await settle();
  const all = rows(cat, "myLists"),
    another = all.find(l => l.name === "Another")!.uid;
  check("a new list comes after the others", new Set(all.map(l => l.position)).size === all.length);
  await call(ann, "deleteList", { ...change(), listUid: another });
  await settle();
}

// Options: one per item name and store, kept by name
const opt1 = uid();
await call(ann, "linkOption", {
  ...change(),
  optionUid: opt1,
  name: "Bananas",
  storeUid: store("walmart"),
  product: "Bananas, each",
  url: "https://www.walmart.com/ip/44390948",
});
await call(cat, "linkOption", {
  ...change(),
  optionUid: uid(),
  name: "bananas",
  storeUid: store("walmart"),
  product: "Organic bananas",
  url: "https://www.walmart.com/ip/1",
});
await settle();
check(
  "linking again at the same store replaces the product",
  rows(ann, "myOptions")
    .filter(o => o.key === "bananas")
    .map(o => o.product)
    .join() === "Organic bananas",
);
check(
  "a link must be https",
  (await call(ann, "linkOption", {
    ...change(),
    optionUid: uid(),
    name: "Bananas",
    storeUid: store("aldi"),
    product: "x",
    url: "javascript:alert(1)",
  })) !== null,
);
check(
  "eve, outside the household, cannot link to its store",
  (await call(eve, "linkOption", {
    ...change(),
    optionUid: uid(),
    name: "x",
    storeUid: store("aldi"),
    product: "x",
    url: "",
  })) !== null,
);

// Per-store prices
const optionsBefore = rows(ann, "myOptions").length;
await call(ann, "setStorePrice", { ...change(), name: "Bananas", storeUid: store("aldi"), cents: 59 });
await call(ann, "setStorePrice", { ...change(), name: "Bananas", storeUid: store("walmart"), cents: 64 });
await settle();
check(
  "each store keeps its own price",
  rows(cat, "myStorePrices")
    .filter(p => p.key === "bananas")
    .map(p => p.price)
    .sort()
    .join() === "59,64",
);
check("a store price does not assign the item to any store", rows(ann, "myOptions").length === optionsBefore);
check(
  "eve cannot set a price at the household's store",
  (await call(eve, "setStorePrice", { ...change(), name: "Bananas", storeUid: store("aldi"), cents: 1 })) !== null &&
    rows(ann, "myStorePrices").find(p => p.key === "bananas" && p.storeUid === store("aldi"))?.price === 59 &&
    rows(eve, "myStorePrices").length === 0,
);

// Units
await call(cat, "setUnit", { ...change(), itemUid: bananas, unit: " bunch " });
await settle();
check("a unit is saved, trimmed, for everyone", byName(ann, "Bananas")?.unit === "bunch");
check(
  "a unit over 24 characters is refused",
  (await call(cat, "setUnit", { ...change(), itemUid: bananas, unit: "x".repeat(25) })) !== null,
);
check(
  "eve cannot set a unit on the household's item",
  (await call(eve, "setUnit", { ...change(), itemUid: bananas, unit: "lb" })) !== null &&
    byName(ann, "Bananas")?.unit === "bunch",
);

// Check off at a store, a price, and the purchase record
await call(cat, "checkItemAt", { ...change(), itemUid: bananas, checked: true, storeUid: store("walmart") });
await settle();
check(
  "checking off at Walmart takes Walmart's price as paid",
  byName(ann, "Bananas")?.price === 64,
  String(byName(ann, "Bananas")?.price),
);
await call(cat, "setPrice", { ...change(), itemUid: bananas, cents: 129 });
await settle();
check(
  "…and paying $1.29 at Walmart makes that Walmart's price",
  rows(ann, "myStorePrices").find(p => p.key === "bananas" && p.storeUid === store("walmart"))?.price === 129,
);
check(
  "checked off at a store, with a price",
  byName(ann, "Bananas")?.boughtAt === store("walmart") && byName(ann, "Bananas")?.price === 129,
);
check(
  "a price beyond any store's is refused",
  (await call(cat, "setPrice", { ...change(), itemUid: bananas, cents: 200_000_000 })) !== null,
);
await call(ann, "clearChecked", { ...change(), listUid: groceries });
await settle();
check(
  "clearing makes a purchase record with the store and price",
  rows(bob, "myPrices").length === 0 &&
    rows(ann, "myPrices").some(p => p.key === "bananas" && p.price === 129 && p.storeUid === store("walmart")),
);
const bananaOffer = rows(ann, "myStorePrices").find(p => p.key === "bananas" && p.storeUid === store("walmart"))!;
check("a price paid at checkout says so", bananaOffer?.source === "paid", bananaOffer?.source);
const srcOffer = uid();
await call(cat, "putOfferFrom", {
  ...change(),
  offerUid: srcOffer,
  name: "Bananas",
  storeUid: store("walmart"),
  product: "Organic bananas",
  url: "",
  cents: 89,
  sizeQty: 0,
  sizeUnit: "",
  source: "receipt",
});
await settle();
check(
  "an offer keeps where its price came from",
  rows(ann, "myStorePrices").find(p => p.uid === srcOffer)?.source === "receipt",
);
await call(cat, "putOffer", {
  ...change(),
  offerUid: srcOffer,
  name: "Bananas",
  storeUid: store("walmart"),
  product: "Organic bananas",
  url: "",
  cents: 95,
  sizeQty: 0,
  sizeUnit: "",
});
await settle();
check(
  "…and an older phone's change keeps the source it had",
  rows(ann, "myStorePrices").find(p => p.uid === srcOffer)?.source === "receipt",
);
check(
  "an unknown source is refused",
  (await call(cat, "putOfferFrom", {
    ...change(),
    offerUid: uid(),
    name: "Bananas",
    storeUid: store("walmart"),
    product: "",
    url: "",
    cents: 1,
    sizeQty: 0,
    sizeUnit: "",
    source: "rumor",
  })) !== null,
);
// How many an offer's package holds, and what its measure is of
{
  const offerUid = uid(),
    of = () => rows(ann, "myOfferPacks").find(p => p.offerUid === offerUid),
    put = (sizeQty: number, extra = {}) =>
      call(ann, "putOffer", {
        ...change(),
        offerUid,
        name: "Fig bars",
        storeUid: store("walmart"),
        product: "Fig bars, 12 ct, 18 oz",
        url: "",
        cents: 899,
        sizeQty,
        sizeUnit: "oz",
        ...extra,
      });
  await put(18);
  await call(ann, "setOfferPack", { ...change(), offerUid, count: 12, how: "total", sure: false });
  await settle();
  check(
    "a pack keeps its count and what the measure is of",
    of()?.count === 12 &&
      of()?.how === "total" &&
      of()?.sure === false &&
      rows(cat, "myOfferPacks").some(p => p.offerUid === offerUid),
  );
  await put(18, { cents: 950 });
  await settle();
  check("…when only the price changes", of()?.count === 12);
  await put(216);
  await settle();
  check("…and not when the size does", !of());
  await call(ann, "setOfferPack", { ...change(), offerUid, count: 12, how: "each", sure: true });
  await settle();
  check("…until it is said again", of()?.how === "each" && of()?.sure === true);
  check(
    "a pack is of each or in all",
    (await call(ann, "setOfferPack", { ...change(), offerUid, count: 12, how: "some", sure: true })) !== null,
  );
  check(
    "another household can't change it",
    (await call(eve, "setOfferPack", { ...change(), offerUid, count: 3, how: "each", sure: true })) !== null ||
      (await settle(), of()?.count === 12),
  );
  await call(ann, "removeOffer", { ...change(), offerUid });
  await settle();
  check("a removed offer takes its pack along", !of());
}

// Other names for an item
{
  const li = rows(ann, "myLists")[0].uid,
    known = (n: string) => rows(ann, "myKnownItems").filter(k => k.name === n),
    also = () =>
      rows(ann, "myAlsoCalled")
        .map(x => `${x.name}>${x.target}`)
        .sort()
        .join();
  const add = async (p: Phone, name: string, note = "", qty = 1) => {
    const itemUid = uid();
    await call(p, "addItemWithUnit", { ...change(), listUid: li, itemUid, name, qty, note, unit: "" });
    await settle();
    return itemUid;
  };
  const on = (n: string) => rows(ann, "myItems").filter(x => x.name === n),
    price = (n: string) =>
      rows(ann, "myStorePrices")
        .filter(p => p.key === n.toLowerCase())
        .map(p => `${p.product || "-"}:${p.price}`)
        .sort()
        .join();
  await add(ann, "Biscuits");
  await add(ann, "Oreos", "double", 2);
  await call(ann, "setStorePrice", { ...change(), name: "Biscuits", storeUid: store("walmart"), cents: 250 });
  await call(ann, "setStorePrice", { ...change(), name: "Oreos", storeUid: store("walmart"), cents: 499 });
  await call(ann, "learnReceipt", { ...change(), pairs: [{ text: "OREO ORIG", name: "Oreos" }] });
  await settle();
  check(
    "another name joins the item it is for",
    (await call(cat, "setAlso", { ...change(), name: "biscuits", also: "Oreos", on: true })) === null &&
      (await settle(), also() === "Oreos>biscuits" && known("Oreos").length === 0 && known("Biscuits").length === 1),
    also(),
  );
  check(
    "…on the list the two are one line, with both amounts and the name in the note",
    on("Oreos").length === 0 &&
      on("Biscuits").length === 1 &&
      on("Biscuits")[0].qty === 3 &&
      /double/.test(on("Biscuits")[0].note) &&
      /Oreos/.test(on("Biscuits")[0].note),
    JSON.stringify(on("Biscuits").map(x => [x.qty, x.note])),
  );
  check(
    "…at the store both prices stay, one as a product called by its name",
    price("Biscuits") === "-:250,Oreos:499" && price("Oreos") === "",
    price("Biscuits"),
  );
  check(
    "…and what receipts print for it goes along",
    /Biscuits/.test(
      (await import("node:child_process")).execFileSync(
        "bin/stdb",
        [
          "sql",
          "-s",
          "http://127.0.0.1:3011",
          "shopping-dev",
          `SELECT name, at FROM receipt_name WHERE text = 'OREO ORIG'`,
        ],
        { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ),
    ),
  );
  await call(ann, "deleteItem", { ...change(), itemUid: on("Biscuits")[0].uid });
  await settle();
  await add(cat, "OREOS");
  check(
    "typed by the other name, in any capitals, it is the item, with the name in its note",
    on("Biscuits").length === 1 && on("Biscuits")[0].note === "OREOS" && on("Biscuits")[0].key === "biscuits",
    JSON.stringify(on("Biscuits").map(x => x.note)),
  );
  await add(ann, "Biscuits", "plain ones");
  check(
    "…the item's own name adds to it, and its note joins the one there",
    on("Biscuits").length === 1 && on("Biscuits")[0].qty === 2 && on("Biscuits")[0].note === "OREOS, plain ones",
    JSON.stringify(on("Biscuits").map(x => [x.qty, x.note])),
  );
  await call(ann, "setAlso", { ...change(), name: "Biscuits", also: "Digestives", on: true });
  await settle();
  await add(ann, "digestives");
  check(
    "…a second other name is noted beside the first",
    /OREOS, plain ones, digestives/.test(on("Biscuits")[0].note),
    on("Biscuits")[0]?.note,
  );
  await call(ann, "renameKnown", { ...change(), from: "Biscuits", to: "Cookies" });
  await settle();
  check("a renamed item keeps its other names", also() === "Digestives>cookies,Oreos>cookies", also());
  await call(ann, "renameKnown", { ...change(), from: "Cookies", to: "Digestives" });
  await settle();
  check(
    "…and can take one of them as its own",
    also() === "Oreos>digestives" && known("Digestives").length === 1,
    also(),
  );
  await call(ann, "setAlso", { ...change(), name: "Digestives", also: "Oreos", on: false });
  await settle();
  await add(ann, "Oreos");
  check(
    "a name taken back is an item of its own again",
    also() === "" && on("Oreos").length === 1 && on("Digestives").length === 1,
    also(),
  );
  await call(ann, "setAlso", { ...change(), name: "Digestives", also: "digestives", on: true });
  await settle();
  check("an item is not another name for itself", also() === "");
  await call(ann, "setAlso", { ...change(), name: "Oreos", also: "Choc sandwich", on: true });
  await call(ann, "setAlso", { ...change(), name: "Digestives", also: "Oreos", on: true });
  await settle();
  check("joined, an item brings its other names", also() === "Choc sandwich>digestives,Oreos>digestives", also());
  await call(ann, "forgetItem", { ...change(), name: "Digestives" });
  await settle();
  check("a forgotten item takes its other names with it", also() === "", also());
  const eli = await connect();
  await subscribe(eli);
  await call(eli, "createHousehold", { householdName: "", memberName: "Eli", listUid: uid(), code: newCode() });
  await settle();
  await call(eli, "setAlso", { ...change(), name: "Digestives", also: "Crackers", on: true });
  await settle();
  check(
    "another household's names are its own",
    rows(eli, "myAlsoCalled").length === 1 && !also().includes("Crackers"),
    JSON.stringify([rows(eli, "myAlsoCalled").length, rows(eli, "myHousehold").length, also()]),
  );
  eli.conn.disconnect();
}

// The receipt dictionary: what a household's receipts print for its items (DESIGN.md, Receipts)
check(
  "receipt words and their items are learned",
  (await call(cat, "learnReceipt", {
    ...change(),
    pairs: [
      { text: "GV WHL MLK GAL", name: "Milk" },
      { text: "bad words!", name: "X" },
    ],
  })) === null,
);
check(
  "…a receipt over 120 lines is refused",
  (await call(cat, "learnReceipt", {
    ...change(),
    pairs: Array.from({ length: 121 }, (_, i) => ({ text: `L${i}`, name: "X" })),
  })) !== null,
);
check(
  "…and a phone outside a household can't teach one",
  (await call(eve, "learnReceipt", { ...change(), pairs: [{ text: "GV WHL MLK GAL", name: "Poison" }] })) !== null,
);
await call(cat, "removeOffer", { ...change(), offerUid: srcOffer });
await settle();
await call(cat, "setOfferCode", { ...change(), offerUid: bananaOffer.uid, code: "4011" });
await settle();
check(
  "a barcode number is saved with a store price",
  rows(ann, "myStorePrices").find(p => p.uid === bananaOffer.uid)?.code === "4011",
);
check(
  "…a code that isn't 4 to 14 digits is refused",
  (await call(cat, "setOfferCode", { ...change(), offerUid: bananaOffer.uid, code: "12a" })) !== null,
);
await call(cat, "putOffer", {
  ...change(),
  offerUid: bananaOffer.uid,
  name: "Bananas",
  storeUid: store("walmart"),
  product: "",
  url: "",
  cents: 135,
  sizeQty: 0,
  sizeUnit: "",
});
await settle();
check(
  "…and kept when the price changes",
  rows(ann, "myStorePrices").find(p => p.uid === bananaOffer.uid)?.code === "4011",
);
check(
  "another household can't set it",
  (await call(eve, "setOfferCode", { ...change(), offerUid: bananaOffer.uid, code: "1234" })) !== null ||
    rows(ann, "myStorePrices").find(p => p.uid === bananaOffer.uid)?.code === "4011",
);
check(
  "a purchase counts as a use of its store",
  rows(ann, "myStores").find(x => x.uid === store("walmart"))?.uses === 1 &&
    rows(ann, "myStores").find(x => x.uid === store("aldi"))?.uses === 0,
  String(rows(ann, "myStores").find(x => x.uid === store("walmart"))?.uses),
);
// Store order: the newest order wins, and stores it leaves out keep their place after it
const order0 = [...rows(ann, "myStores")].sort((a, b) => a.position - b.position).map(x => x.uid);
await call(cat, "setStoreOrder", { ...change(), order: JSON.stringify([order0[2], order0[0]]) });
await settle();
const order1 = [...rows(ann, "myStores")].sort((a, b) => a.position - b.position).map(x => x.uid);
check(
  "a store order puts the named stores first",
  JSON.stringify(order1) === JSON.stringify([order0[2], order0[0], order0[1], ...order0.slice(3)]),
  JSON.stringify(order1),
);
await call(ann, "setStoreOrder", {
  changeId: uid(),
  clientAt: BigInt(Date.now() - 60_000),
  order: JSON.stringify([...order0].reverse()),
});
await settle();
check(
  "an older order sent later does not undo a newer one",
  JSON.stringify([...rows(ann, "myStores")].sort((a, b) => a.position - b.position).map(x => x.uid)) ===
    JSON.stringify(order1),
);
check("a bad store order is refused", (await call(ann, "setStoreOrder", { ...change(), order: "nope" })) !== null);
check(
  "another household's store order is ignored",
  (await call(eve, "setStoreOrder", { ...change(), order: JSON.stringify(order0) })) !== null,
);
await call(ann, "addItem", { ...change(), listUid: groceries, itemUid: uid(), name: "Bananas", qty: 1, note: "" });
await settle();
check(
  "the product link is still there when the item comes back",
  rows(ann, "myOptions").some(o => o.key === "bananas"),
);

// Stores
const corner = uid();
await call(ann, "addStore", { ...change(), storeUid: corner, name: "Corner Market", kind: "nonsense" });
await settle();
check("a local store is added, as an other store", rows(cat, "myStores").find(x => x.uid === corner)?.kind === "other");
const site = (u: string) => rows(ann, "myStoreSites").find(x => x.storeUid === u);
const web = (p: Phone, u: string, s: string, search = "", currency = "") =>
  call(p, "setStoreSite", { ...change(), storeUid: u, site: s, search, currency });
await web(cat, corner, "https://www.Wegmans.com/shop?x=1", "https://www.wegmans.com/shop/search?query=%s");
await settle();
check(
  "any store takes a website, as its domain, and a search page",
  site(corner)?.site === "wegmans.com" && site(corner)?.search.includes("%s"),
);
check(
  "…a search page elsewhere, or without a place for the words, is refused",
  (await web(cat, corner, "wegmans.com", "https://evil.example/s?q=%s")) !== null &&
    (await web(cat, corner, "wegmans.com", "https://www.wegmans.com/s?q=milk")) !== null,
);
check(
  "…and so is what is no website, or an address inside a network",
  (await web(cat, corner, "not a site")) !== null &&
    (await web(cat, corner, "127.0.0.1")) !== null &&
    (await web(cat, corner, "localhost")) !== null,
);
await web(eve, corner, "evil.example");
await settle();
check("another household can't change it", site(corner)?.site === "wegmans.com");
await web(cat, corner, "target.com");
await web(cat, corner, "www.walmart.com");
await settle();
check(
  "a built-in store's website makes it that store",
  rows(ann, "myStores").find(x => x.uid === corner)?.kind === "walmart" && site(corner)?.site === "",
);
await web(cat, corner, "walmart.com", "", "CAD");
await settle();
check(
  "a store can have its own currency, a known one",
  site(corner)?.currency === "CAD" && (await web(cat, corner, "", "", "XXX")) !== null,
);
check(
  "the household has a currency and measures",
  (await call(cat, "setRegion", { currency: "EUR", measures: "metric" })) === null &&
    (await call(cat, "setRegion", { currency: "XXX", measures: "us" })) !== null,
);
await settle();
check(
  "…the same on every phone, and no other household's",
  rows(ann, "myRegion")[0]?.currency === "EUR" && rows(eve, "myRegion").length === 0,
);
await call(cat, "setRegion", { currency: "USD", measures: "us" });
await web(cat, corner, "");
await settle();
check(
  "a website can be taken off",
  rows(ann, "myStores").find(x => x.uid === corner)?.kind === "other" && site(corner)?.site === "",
);
await call(ann, "removeStore", { ...change(), storeUid: store("walmart") });
await settle();
check(
  "removing a store removes its products",
  !rows(ann, "myOptions").some(o => o.storeUid === store("walmart")) &&
    !rows(ann, "myStores").some(x => x.kind === "walmart"),
);
await call(ann, "seedDefaults", {});
await settle();
check("seeding defaults does nothing for a household that has stores", rows(ann, "myStores").length === 5);

// ---- Review fixes
// Editing one field never puts back another phone's change to a different field
await call(ann, "addItemWithUnit", {
  ...change(),
  listUid: groceries,
  itemUid: uid(),
  name: "Yogurt",
  qty: 1,
  note: "",
  unit: "",
});
await settle();
const yogurt = byName(ann, "Yogurt").uid;
await call(ann, "editItemFields", { ...change(), itemUid: yogurt, name: "Yogurt", qty: 4, note: "", fields: 2 });
await settle();
await call(cat, "editItemFields", { ...change(), itemUid: yogurt, name: "Yogurt", qty: 1, note: "plain", fields: 4 });
await settle();
check(
  "a note edit leaves a quantity another phone just set",
  byName(ann, "Yogurt")?.qty === 4 && byName(ann, "Yogurt")?.note === "plain",
  JSON.stringify({ q: byName(ann, "Yogurt")?.qty, n: byName(ann, "Yogurt")?.note }),
);

// A fast clock cannot win every later conflict
const future = BigInt(Date.now()) + 86_400_000n;
await call(cat, "editItemFields", {
  changeId: uid(),
  clientAt: future,
  itemUid: yogurt,
  name: "Yogurt",
  qty: 9,
  note: "",
  fields: 2,
});
await settle();
await new Promise(r => setTimeout(r, 1500));
await call(ann, "editItemFields", {
  changeId: uid(),
  clientAt: BigInt(Date.now()) + 61_500n,
  itemUid: yogurt,
  name: "Yogurt",
  qty: 2,
  note: "",
  fields: 2,
});
await settle();
check(
  "a phone a day ahead is held to a minute ahead, so a later change still wins",
  byName(ann, "Yogurt")?.qty === 2,
  String(byName(ann, "Yogurt")?.qty),
);
const ancient = BigInt(Date.now()) - 29n * 86_400_000n;
await call(ann, "editItemFields", {
  changeId: uid(),
  clientAt: ancient,
  itemUid: yogurt,
  name: "Yogurt",
  qty: 7,
  note: "",
  fields: 2,
});
await settle();
check("a change older than the server remembers IDs for is dropped", byName(ann, "Yogurt")?.qty === 2);

// Adding with a unit: one change; units decide how amounts combine
await call(ann, "addItemWithUnit", {
  ...change(),
  listUid: groceries,
  itemUid: uid(),
  name: "Chicken",
  qty: 2,
  note: "",
  unit: "lb",
});
await settle();
check(
  "an item and its unit arrive together",
  byName(ann, "Chicken")?.qty === 2 && byName(ann, "Chicken")?.unit === "lb",
);
await call(cat, "addItemWithUnit", {
  ...change(),
  listUid: groceries,
  itemUid: uid(),
  name: "chicken",
  qty: 1,
  note: "",
  unit: "lb",
});
await settle();
check("the same unit adds up: 3 lb", byName(ann, "Chicken")?.qty === 3 && byName(ann, "Chicken")?.unit === "lb");
await call(cat, "addItemWithUnit", {
  ...change(),
  listUid: groceries,
  itemUid: uid(),
  name: "chicken",
  qty: 1,
  note: "",
  unit: "",
});
await settle();
check(
  "a bare re-add keeps 3 lb (no 4 lb from 3 lb + 1)",
  byName(ann, "Chicken")?.qty === 3 && byName(ann, "Chicken")?.unit === "lb",
);
await call(cat, "addItemWithUnit", {
  ...change(),
  listUid: groceries,
  itemUid: uid(),
  name: "chicken",
  qty: 2,
  note: "",
  unit: "pack",
});
await settle();
check(
  "another unit replaces the amount: 2 pack",
  byName(ann, "Chicken")?.qty === 2 && byName(ann, "Chicken")?.unit === "pack",
);

// Removing a phone changes the code; the removed phone cannot rejoin with the old one
const dan = await connect();
await subscribe(dan);
const oldCode = rows(ann, "myHousehold")[0].code;
await call(dan, "join", { code: oldCode, memberName: "Dan" });
await settle();
const danId = rows(ann, "myMembers")
  .find(m => m.name === "Dan")
  ?.identity.toHexString();
check("Dan joins with the code", !!danId);
await call(ann, "removeMemberNewCode", { identityHex: danId, newCode: newCode() });
await settle();
const code2 = rows(ann, "myHousehold")[0].code;
check("removing Dan makes a new code", code2 !== oldCode && rows(ann, "myMembers").every(m => m.name !== "Dan"));
await call(dan, "join", { code: oldCode, memberName: "Dan" });
await settle();
check(
  "Dan cannot rejoin with the old code",
  rows(dan, "myMembers").length === 0 &&
    /invalid or has already been used/.test(rows(dan, "myStatus")[0]?.status ?? ""),
);
check("a member can't make a new code", (await call(cat, "newCode", { newCode: newCode() })) !== null);
await call(ann, "newCode", { newCode: newCode() });
await settle();
check("an owner can make a new code", rows(ann, "myHousehold")[0].code !== code2);
check("a bad code is refused", (await call(ann, "newCode", { newCode: "short" })) !== null);
check("the connection check answers a member", (await call(cat, "ping", {})) === null);
dan.conn.disconnect();

// The recipe box
const recipeUid = uid();
const recipe = {
  recipeUid,
  name: "  Weeknight   Chili ",
  source: "https://example.com/chili",
  servings: "6",
  ingredients: "1 lb beef\r\n\n\n\n1 onion\u0007",
  steps: "Brown.\nSimmer.",
  notes: "",
  tags: "Dinner",
};
await call(ann, "putRecipe", { ...change(), ...recipe });
await settle();
const saved = rows(cat, "myRecipes").find(r => r.uid === recipeUid);
check("a recipe is saved and shared with the household", saved?.name === "Weeknight Chili" && saved?.addedBy === "Ann");
check(
  "…its lines tidied: blank runs cut, control characters out",
  saved?.ingredients === "1 lb beef\n\n1 onion",
  JSON.stringify(saved?.ingredients),
);
check("…and another household can't see it", !rows(eve, "myRecipes").some(r => r.uid === recipeUid));
const older = { ...change(), clientAt: BigInt(Number(saved!.at) - 5000) };
await call(cat, "putRecipe", { ...older, ...recipe, name: "Old name" });
await settle();
check(
  "an older change doesn't overwrite a newer one",
  rows(ann, "myRecipes").find(r => r.uid === recipeUid)?.name === "Weeknight Chili",
);
await call(cat, "putRecipe", { ...change(), ...recipe, name: "Chili" });
await settle();
check("a newer change wins", rows(ann, "myRecipes").find(r => r.uid === recipeUid)?.name === "Chili");
check(
  "a recipe needs a name",
  (await call(ann, "putRecipe", { ...change(), ...recipe, recipeUid: uid(), name: " " })) !== null,
);
check(
  "a huge ingredient list is refused",
  (await call(ann, "putRecipe", { ...change(), ...recipe, recipeUid: uid(), ingredients: "x\n".repeat(400) })) !== null,
);
await call(eve, "putRecipe", { ...change(), ...recipe, name: "Taken" });
await settle();
check("another household can't change it", rows(ann, "myRecipes").find(r => r.uid === recipeUid)?.name === "Chili");
await call(eve, "deleteRecipe", { ...change(), recipeUid });
await settle();
check(
  "…or delete it",
  rows(ann, "myRecipes").some(r => r.uid === recipeUid),
);
await call(cat, "deleteRecipe", { ...change(), recipeUid });
await settle();
check("a member deletes it for everyone", !rows(ann, "myRecipes").some(r => r.uid === recipeUid));
// Imports save 25 recipes to a change, counted once.
const batch = [1, 2, 3].map(i => ({ ...recipe, recipeUid: uid(), name: `Batch ${i}` }));
check(
  "a batch of recipes saves in one change",
  (await call(ann, "putRecipes", { ...change(), recipes: batch })) === null,
);
await settle();
check(
  "…all of them, shared",
  batch.every(b => rows(cat, "myRecipes").some(r => r.uid === b.recipeUid && r.addedBy === "Ann")),
);
const tooMany = Array.from({ length: 26 }, (_, i) => ({ ...recipe, recipeUid: uid(), name: `Many ${i}` }));
check("more than 25 at once is refused", (await call(ann, "putRecipes", { ...change(), recipes: tooMany })) !== null);
const oneBad = [
  { ...recipe, recipeUid: uid(), name: "Fine" },
  { ...recipe, recipeUid: uid(), name: " " },
];
check(
  "one bad recipe fails the whole batch",
  (await call(ann, "putRecipes", { ...change(), recipes: oneBad })) !== null,
);
await settle();
check("…saving none of it", !rows(ann, "myRecipes").some(r => r.name === "Fine"));
for (const b of batch) await call(ann, "deleteRecipe", { ...change(), recipeUid: b.recipeUid });
await settle();

// Meals
const mealUid = uid();
await call(ann, "putMeal", { ...change(), mealUid, day: "2026-12-22", recipeUid, text: "  Chili " });
await settle();
const meal = rows(cat, "myMeals").find(r => r.uid === mealUid);
check(
  "a planned meal is shared with the household",
  meal?.day === "2026-12-22" && meal?.text === "Chili" && meal?.recipeUid === recipeUid && meal?.addedBy === "Ann",
);
check("…and another household can't see it", !rows(eve, "myMeals").some(r => r.uid === mealUid));
check(
  "a meal needs a real day",
  (await call(ann, "putMeal", { ...change(), mealUid: uid(), day: "Tuesday", recipeUid: "", text: "Soup" })) !== null,
);
check(
  "a meal needs a name",
  (await call(ann, "putMeal", { ...change(), mealUid: uid(), day: "2026-12-22", recipeUid: "", text: " " })) !== null,
);
await call(cat, "putMeal", { ...change(), mealUid, day: "2026-12-23", recipeUid: "", text: "Leftovers" });
await settle();
check(
  "a meal can move to another day, or become words",
  rows(ann, "myMeals").find(r => r.uid === mealUid)?.day === "2026-12-23" &&
    rows(ann, "myMeals").find(r => r.uid === mealUid)?.text === "Leftovers",
);
await call(eve, "deleteMeal", { ...change(), mealUid });
await settle();
check(
  "another household can't take it off",
  rows(ann, "myMeals").some(r => r.uid === mealUid),
);
await call(cat, "deleteMeal", { ...change(), mealUid });
await settle();
check("a member takes it off for everyone", !rows(ann, "myMeals").some(r => r.uid === mealUid));

// What a phone is sent stays bounded (release roadmap 3)
{
  const texts = (p: Phone, uids: string[]): Promise<any[] | null> =>
    (p.conn.procedures as any).recipeTexts({ uids }).catch(() => null);
  const r = uid(),
    gone = uid();
  await call(ann, "putRecipe", {
    ...change(),
    recipeUid: r,
    name: "Bounded soup",
    source: "",
    servings: "4",
    ingredients: "2 onions\n1 carrot",
    steps: "Simmer.",
    notes: "Good cold.",
    tags: "",
  });
  await settle();
  const row = rows(cat, "myRecipeIndex").find(x => x.uid === r);
  check(
    "a recipe's index row has no text",
    row?.name === "Bounded soup" && !("ingredients" in row) && !("steps" in row),
  );
  const got = await texts(cat, [r, gone]);
  check(
    "a member asks for its text, and a missing recipe is left out",
    got?.length === 1 &&
      got[0].ingredients === "2 onions\n1 carrot" &&
      got[0].steps === "Simmer." &&
      got[0].at === row?.at,
  );
  check("another household gets nothing", (await texts(eve, [r]))?.length === 0);
  check("more than 100 at once is refused", (await texts(cat, Array.from({ length: 101 }, uid))) === null);
  const big = Array.from({ length: 8 }, uid);
  for (const u of big)
    await call(ann, "putRecipe", {
      ...change(),
      recipeUid: u,
      name: "Big",
      source: "",
      servings: "",
      ingredients: "",
      steps: ("x".repeat(99) + " ").repeat(590).trim(),
      notes: "",
      tags: "",
    });
  const part = await texts(cat, big);
  check(
    "a big answer stops early, and the rest can be asked for",
    !!part && part.length > 0 && part.length < 8,
    String(part?.length),
  );
  for (const u of [r, ...big]) await call(ann, "deleteRecipe", { ...change(), recipeUid: u });
  // Bought twice at one store: the phone gets the last price alone
  for (const cents of [300, 350]) {
    const x = uid();
    await call(ann, "addItem", {
      ...change(),
      listUid: groceries,
      itemUid: x,
      name: "Bounded beans",
      qty: 1,
      note: "",
    });
    await call(ann, "checkItemAt", { ...change(), itemUid: x, checked: true, storeUid: store("aldi") });
    await call(ann, "setPrice", { ...change(), itemUid: x, cents });
    await call(ann, "clearChecked", { ...change(), listUid: groceries });
    await settle();
  }
  // What a line came to, kept with the purchase for good
  const q0 = (s: string) => {
    const o = JSON.parse(
      execFileSync("bin/stdb", ["sql", "-s", URI.replace("ws", "http"), DB, s, "--format", "json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    )[0];
    const c = o.schema.elements.map((e: any) => e.name.some);
    return o.rows.map((r: any[]) => Object.fromEntries(c.map((n: string, i: number) => [n, r[i]])));
  };
  const bill = (u: string) => rows(cat, "myPaid").find(x => x.itemUid === u),
    detail = (key: string) => {
      const p = q0(`SELECT id FROM purchase WHERE key = '${key}'`).at(-1);
      return p && q0(`SELECT * FROM purchase_detail WHERE purchase_id = ${p.id}`)[0];
    };
  const buy = async (name: string, qty: number, unit: string, price: number, size: [number, string]) => {
    const x = uid(),
      offerUid = uid();
    await call(ann, "putOffer", {
      ...change(),
      offerUid,
      name,
      storeUid: store("aldi"),
      product: "",
      url: "",
      cents: price,
      sizeQty: size[0],
      sizeUnit: size[1],
    });
    await call(ann, "addItemWithUnit", { ...change(), listUid: groceries, itemUid: x, name, qty, note: "", unit });
    await call(cat, "checkItemAt", { ...change(), itemUid: x, checked: true, storeUid: store("aldi") });
    await settle();
    return x;
  };
  const jars = await buy("Billed jars", 3, "", 250, [0, ""]),
    ham = await buy("Billed ham", 2, "lb", 400, [1, "lb"]),
    nuts = await buy("Billed nuts", 1, "", 500, [0, ""]);
  check(
    "checked off, an item keeps the size its price is for, and who bought it",
    bill(ham)?.sizeQty === 1 && bill(ham)?.sizeUnit === "lb" && bill(ham)?.total === -1 && bill(ham)?.by === "Cat",
    JSON.stringify(bill(ham), (_k, v) => (typeof v === "bigint" ? Number(v) : v)),
  );
  await call(ann, "setPaid", {
    ...change(),
    itemUid: nuts,
    total: 450,
    discount: 50,
    qty: 1,
    unit: "",
    currency: "USD",
  });
  await settle();
  check("what a receipt says was paid is kept", bill(nuts)?.total === 450 && bill(nuts)?.discount === 50);
  check(
    "…a total from another household, or a wild one, is not",
    (await call(eve, "setPaid", {
      ...change(),
      itemUid: nuts,
      total: 1,
      discount: 0,
      qty: 1,
      unit: "",
      currency: "USD",
    })) !== undefined &&
      (await call(ann, "setPaid", {
        ...change(),
        itemUid: nuts,
        total: -5,
        discount: 0,
        qty: 1,
        unit: "",
        currency: "",
      })) !== null &&
      (await settle(), bill(nuts)?.total === 450),
  );
  check("another household sees none of it", !rows(eve, "myPaid").length);
  await call(ann, "clearChecked", { ...change(), listUid: groceries });
  await settle();
  const dj = detail("billed jars"),
    dh = detail("billed ham"),
    dn = detail("billed nuts");
  check(
    "the purchase has the line's total: three at $2.50, two pounds at $4",
    dj?.total === 750 && dj?.qty === 3 && dh?.total === 800 && dh?.unit === "lb" && dh?.size_unit === "lb",
    JSON.stringify([dj, dh]),
  );
  check(
    "…the discount, the currency and the buyer",
    dn?.total === 450 && dn?.discount === 50 && dn?.currency === "USD" && dn?.by === "Cat",
    JSON.stringify(dn),
  );
  check(
    "…and nothing is left of the line itself",
    !rows(cat, "myPaid").some(x => [jars, ham, nuts].includes(x.itemUid)),
  );
  // The recipes an item is for
  const forIt = (u: string, who = cat) =>
      rows(who, "myItemRecipes")
        .filter(r => r.itemUid === u)
        .map(r => `${r.name}: ${r.line}`)
        .sort()
        .join(" | "),
    link = (itemUid: string, recipeUid: string, name: string, line: string, who = ann) =>
      call(who, "linkRecipes", { ...change(), links: [{ itemUid, recipeUid, name, line }] });
  const leeks = uid(),
    dill = uid();
  for (const [u, name] of [
    [leeks, "Linked leeks"],
    [dill, "Linked dill"],
  ] as const)
    await call(ann, "addItemWithUnit", {
      ...change(),
      listUid: groceries,
      itemUid: u,
      name,
      qty: 1,
      note: "mine",
      unit: "",
    });
  await link(leeks, "recipe-stew", "Stew", "2 leeks");
  await link(leeks, "recipe-stew", "Stew", "2 leeks");
  await link(leeks, "recipe-stew", "Stew", "1 leek top");
  await link(leeks, "recipe-pie1", "Pie", "1 leek");
  await link(dill, "recipe-pie1", "Pie", "dill");
  await settle();
  check(
    "an item says which recipes it is for, each ingredient once, apart from its note",
    forIt(leeks) === "Pie: 1 leek | Stew: 2 leeks; 1 leek top" && byName(ann, "Linked leeks")?.note === "mine",
    forIt(leeks),
  );
  await link(leeks, "recipe-evil", "Evil", "x", eve);
  await settle();
  check(
    "…another household neither adds to it nor sees it",
    !/Evil/.test(forIt(leeks)) && !rows(eve, "myItemRecipes").length,
  );
  await link(leeks, "recipe-pie1", "Pie", "");
  await settle();
  check("…a link can be taken off", forIt(leeks) === "Stew: 2 leeks; 1 leek top", forIt(leeks));
  await call(ann, "setAlso", { ...change(), name: "Linked leeks", also: "Linked dill", on: true });
  await settle();
  check(
    "…two items made one keep the recipes of both",
    forIt(leeks) === "Pie: dill | Stew: 2 leeks; 1 leek top" && !forIt(dill),
    forIt(leeks),
  );
  await link(dill, "recipe-soup", "Soup", "dill tops");
  await settle();
  check("…and a link meant for the second finds it", /Soup: dill tops/.test(forIt(leeks)), forIt(leeks));
  await call(cat, "checkItemAt", { ...change(), itemUid: leeks, checked: true, storeUid: store("aldi") });
  await call(ann, "addItemWithUnit", {
    ...change(),
    listUid: groceries,
    itemUid: uid(),
    name: "Linked leeks",
    qty: 1,
    note: "",
    unit: "",
  });
  await settle();
  check(
    "…bought and wanted again, it is for none of them",
    !!byName(ann, "Linked leeks") && !forIt(leeks),
    forIt(leeks),
  );
  await link(leeks, "recipe-stew", "Stew", "2 leeks");
  await call(ann, "deleteItem", { ...change(), itemUid: leeks });
  await settle();
  check(
    "…deleted, nothing of it stays",
    !rows(cat, "myItemRecipes").length,
    JSON.stringify(rows(cat, "myItemRecipes").map(r => r.itemUid)),
  );
  // The phone's sums and the server's are one rule: 1,500 g and 500 g
  const flour = uid();
  for (const [u, n] of [
    [flour, 1500],
    [uid(), 500],
  ] as const)
    await call(ann, "addItemWithUnit", {
      ...change(),
      listUid: groceries,
      itemUid: u,
      name: "Billed flour",
      qty: n,
      note: "",
      unit: "g",
    });
  await settle();
  check("large amounts add up", byName(ann, "Billed flour")?.qty === 2000);
  await call(ann, "deleteItem", { ...change(), itemUid: flour });
  // A receipt confirmed once is known to everyone
  const print = "0123456789abcdef";
  for (const p of [ann, cat]) await call(p, "noteReceipt", { ...change(), print });
  await settle();
  check(
    "a confirmed receipt is known to the household once, with who did it",
    rows(cat, "myReceipts")
      .filter(r => r.print === print)
      .map(r => r.by)
      .join() === "Ann" && !rows(eve, "myReceipts").length,
  );
  const paid = rows(cat, "myPrices").filter(p => p.key === "bounded beans");
  check(
    "of an item's purchases at a store, the phone gets the last price",
    paid.length === 1 && paid[0].price === 350,
    JSON.stringify(paid.map(p => p.price)),
  );
  check("a phone gets at most 200 of its change receipts", rows(ann, "myAppliedChanges").length <= 200);
}

// Accounts, owners, recovery and deletion (release roadmap 5), in a household of their own
{
  const P = async () => {
    const p = await connect();
    await subscribe(p);
    return p;
  };
  const people = (p: Phone) => rows(p, "myPeople"),
    person = (p: Phone, n: string) => people(p).find(x => x.name === n);
  const status = (p: Phone) => String(rows(p, "myStatus")[0]?.status ?? "");
  const [oma, kid, uncle, fresh, thief] = [await P(), await P(), await P(), await P(), await P()];
  const list = uid(),
    code = newCode();
  await call(oma, "createHousehold", { householdName: "Home", memberName: "Oma", listUid: list, code });
  await call(kid, "join", { code, memberName: "Kid" });
  await call(uncle, "join", { code, memberName: "Uncle" });
  await settle();
  check(
    "whoever starts a household owns it; those who join are members",
    person(kid, "Oma")?.role === "owner" && person(kid, "Kid")?.role === "member" && people(kid).length === 3,
  );
  const kidId = person(oma, "Kid").accountId,
    omaId = person(oma, "Oma").accountId;
  check(
    "a member can't remove people, turn joining off, make owners or delete the household",
    (
      await Promise.all([
        call(kid, "removePerson", { accountId: omaId, newCode: newCode() }),
        call(kid, "setJoining", { on: false }),
        call(kid, "setOwner", { accountId: kidId, owner: true }),
        call(kid, "deleteHousehold", {}),
      ])
    ).every(x => x !== null),
  );
  const omaPhone = rows(kid, "myMembers")
    .find(m => m.name === "Oma")
    .identity.toHexString();
  check(
    "…nor through the calls older versions make",
    (await call(kid, "removeMemberNewCode", { identityHex: omaPhone, newCode: newCode() })) !== null &&
      (await call(kid, "removeMember", { identityHex: omaPhone })) !== null,
  );
  check(
    "the last owner can't step down or leave",
    (await call(oma, "setOwner", { accountId: omaId, owner: false })) !== null &&
      (await call(oma, "leaveHousehold", {})) !== null,
  );
  await call(oma, "setJoining", { on: false });
  await call(fresh, "join", { code, memberName: "New" });
  await settle();
  check(
    "with joining off, the code lets nobody in, and says why",
    people(oma).length === 3 && /isn't letting new people join/.test(status(fresh)),
    status(fresh),
  );
  await call(oma, "setJoining", { on: true });

  // A code works for 24 hours
  const { execFileSync: run } = await import("node:child_process");
  const age = (hours: number) =>
    run(
      "bin/stdb",
      [
        "sql",
        "-s",
        "http://127.0.0.1:3011",
        "shopping-dev",
        `UPDATE code_made SET at = ${Date.now() - hours * 3600_000} WHERE household_id = ${rows(oma, "myHousehold")[0].id}`,
      ],
      { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "ignore" },
    );
  age(24.1);
  const lateP = await P();
  await call(lateP, "join", { code, memberName: "Late" });
  await settle();
  check(
    "a code over 24 hours old lets nobody in, and says so",
    people(oma).length === 3 && /has expired/.test(status(lateP)),
    status(lateP),
  );
  age(23.9);
  await call(lateP, "join", { code, memberName: "Late" });
  await settle();
  check("…and one a little younger does", !!person(oma, "Late"));
  await call(oma, "removePerson", { accountId: person(oma, "Late").accountId, newCode: newCode() });
  await settle();
  await call(lateP, "join", { code: rows(oma, "myHousehold")[0].code, memberName: "Late" });
  await settle();
  check("removing someone leaves no working code", people(oma).length === 3 && rows(oma, "myCodeMade")[0].at === 0n);
  lateP.conn.disconnect();

  // The calendar link: an owner's to make
  const secret = () => crypto.randomBytes(24).toString("base64url"),
    one = secret();
  check(
    "a member can't make a calendar link, an owner can",
    (await call(kid, "setCalendarLink", { token: one })) !== null &&
      (await call(oma, "setCalendarLink", { token: one })) === null,
  );
  await settle();
  check(
    "…the household sees it, and nobody else",
    rows(kid, "myCalendarLink")[0]?.token === one && rows(eve, "myCalendarLink").length === 0,
  );
  check(
    "a short or odd secret is refused",
    (await call(oma, "setCalendarLink", { token: "short" })) !== null &&
      (await call(oma, "setCalendarLink", { token: "' OR 1=1 --".padEnd(32, "x") })) !== null,
  );
  const two = secret();
  await call(oma, "setCalendarLink", { token: two });
  await settle();
  check(
    "a new one takes its place",
    rows(kid, "myCalendarLink").length === 1 && rows(kid, "myCalendarLink")[0].token === two,
  );
  await call(oma, "setCalendarLink", { token: "" });
  await settle();
  check("…and it can be taken away", rows(kid, "myCalendarLink").length === 0);

  // A recovery code
  const hash = (c: string) => crypto.createHash("sha256").update(c).digest("hex");
  const rc = "ABCDEFGHJKLMNPQRSTUV";
  check("a recovery code is kept", (await call(oma, "setRecovery", { hash: hash(rc) })) === null);
  await settle();
  check(
    "…and only its owner sees that there is one",
    rows(oma, "myAccount")[0].recoveryAt > 0n && rows(kid, "myAccount")[0].recoveryAt === 0n,
  );
  await call(thief, "recover", { code: "ABCDEFGHJKLMNPQRSTUW", label: "x" });
  await settle();
  check(
    "a wrong recovery code is refused",
    rows(thief, "myHousehold").length === 0 && /invalid or has already been used/.test(status(thief)),
  );
  await call(fresh, "recover", { code: "abcde-fghjk-lmnpq-rstuv", label: "iPhone" });
  await settle();
  check(
    "the right one signs a new phone in, as the same person and an owner",
    person(fresh, "Oma")?.role === "owner" &&
      person(fresh, "Oma")?.phones === 2 &&
      people(fresh).length === 3 &&
      rows(fresh, "myDevices").some(d => d.label === "iPhone") &&
      rows(fresh, "myLists").length === 1,
  );
  await call(thief, "recover", { code: rc, label: "x" });
  await settle();
  check("…once", rows(thief, "myHousehold").length === 0 && rows(oma, "myAccount")[0].recoveryAt === 0n);
  await call(fresh, "removeMemberNewCode", { identityHex: omaPhone, newCode: newCode() });
  await settle();
  check(
    "the new phone takes the lost one out, and the person stays",
    rows(oma, "myHousehold").length === 0 && rows(oma, "myAccount").length === 0 && person(kid, "Oma")?.phones === 1,
  );

  {
    const mark = "a".repeat(63);
    await call(kid, "setRecovery", { hash: mark + "1" });
    await settle();
    const had = rows(kid, "myAccount")[0].recoveryAt > 0n;
    await call(uncle, "deleteRecovery", {});
    await settle();
    const still = rows(kid, "myAccount")[0].recoveryAt > 0n;
    await call(kid, "deleteRecovery", {});
    await settle();
    check(
      "a recovery code can be deleted, by the person it is for only",
      had && still && rows(kid, "myAccount")[0].recoveryAt === 0n,
    );
  }
  // Names, owners, leaving
  await call(fresh, "renameMember", { memberName: "Grandma" });
  await settle();
  check(
    "a new name shows for the person",
    !!person(kid, "Grandma") && rows(kid, "myMembers").some(m => m.name === "Grandma"),
  );
  await call(fresh, "setOwner", { accountId: kidId, owner: true });
  await settle();
  await call(kid, "deleteHousehold", {});
  await settle();
  const due = Number(rows(uncle, "myHouseholdState")[0]?.deleteAt ?? 0n) - Date.now();
  check(
    "an owner can delete it: everyone sees the day, seven days on",
    due > 6.9 * 86400_000 &&
      due <= 7 * 86400_000 &&
      rows(uncle, "myHouseholdState")[0].deleteBy === "Kid" &&
      rows(uncle, "myLists").length === 1,
  );
  await call(thief, "join", { code: rows(kid, "myHousehold")[0].code, memberName: "T" });
  await settle();
  check("…nobody new joins meanwhile", !person(kid, "T"));
  check(
    "a member can't stop it, another owner can",
    (await call(uncle, "keepHousehold", {})) !== null && (await call(fresh, "keepHousehold", {})) === null,
  );
  await settle();
  check("…and then it is not being deleted", rows(uncle, "myHouseholdState")[0].deleteAt === 0n);
  await call(fresh, "leaveHousehold", {});
  await settle();
  check(
    "an owner leaves once there is another, and takes nothing along",
    rows(fresh, "myHousehold").length === 0 && rows(fresh, "myDevices").length === 0 && people(kid).length === 2,
  );
  const uncleId = person(kid, "Uncle").accountId,
    before = rows(kid, "myHousehold")[0].code;
  await call(kid, "removePerson", { accountId: uncleId, newCode: newCode() });
  await settle();
  check(
    "an owner removes a person, and the code changes",
    rows(uncle, "myHousehold").length === 0 && people(kid).length === 1 && rows(kid, "myHousehold")[0].code !== before,
  );
  check("alone, you delete rather than leave", (await call(kid, "leaveHousehold", {})) !== null);

  // The end of the seven days, brought forward by hand as the database's owner
  const { execFileSync } = await import("node:child_process");
  const root = fileURLToPath(new URL("..", import.meta.url)),
    sqlOwner = (q: string) =>
      execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", q], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
  await call(kid, "addItem", { ...change(), listUid: list, itemUid: uid(), name: "Last milk", qty: 1, note: "" });
  await call(kid, "putRecipe", {
    ...change(),
    recipeUid: uid(),
    name: "Last soup",
    source: "",
    servings: "",
    ingredients: "1 leek",
    steps: "",
    notes: "",
    tags: "",
  });
  await call(kid, "deleteHousehold", {});
  await settle();
  const hid = String(rows(kid, "myHousehold")[0].id);
  check(
    "the end can't be called from a phone",
    (await call(kid, "endHousehold", {
      timer: { id: 1n, at: { tag: "Time", value: 0n }, householdId: BigInt(hid) },
    })) !== null || rows(kid, "myHousehold").length === 1,
  );
  const having = () =>
    [
      "household_state",
      "member",
      "membership",
      "list",
      "item",
      "store",
      "section",
      "section_icon",
      "recipe",
      "known_item",
      "store_price",
      "purchase",
      "meal",
      "item_option",
      "receipt_name",
      "also_called",
      "offer_pack",
      "list_share",
      "kept_for",
    ]
      .filter(tb => /^ *\d/m.test(sqlOwner(`SELECT household_id FROM ${tb} WHERE household_id = ${hid}`)))
      .join(",");
  let left = having();
  check(
    "…before the end it is all still there",
    ["member", "membership", "list", "item", "section", "recipe", "known_item"].every(tb =>
      left.split(",").includes(tb),
    ),
    left,
  );
  sqlOwner(`UPDATE household_state SET delete_at = 1 WHERE household_id = ${hid}`);
  execFileSync(
    "bin/stdb",
    [
      "call",
      "-s",
      "http://127.0.0.1:3011",
      "shopping-dev",
      "end_household",
      JSON.stringify({ id: 0, at: { Time: { __timestamp_micros_since_unix_epoch__: 1 } }, household_id: Number(hid) }),
    ],
    { cwd: root, stdio: "ignore" },
  );
  left = having();
  await settle();
  check(
    "after the seven days nothing of the household is left",
    left === "" && rows(kid, "myHousehold").length === 0 && rows(kid, "myAccount").length === 0,
    left,
  );
  for (const p of [oma, kid, uncle, fresh, thief]) p.conn.disconnect();
}

// Delivery counts (release roadmap 6): added up by day, once every nine minutes a phone, and nobody can read them from
// a phone
{
  const { execFileSync } = await import("node:child_process");
  const n = () =>
    Number(
      execFileSync(
        "bin/stdb",
        [
          "sql",
          "-s",
          "http://127.0.0.1:3011",
          "shopping-dev",
          `SELECT n FROM sync_stat WHERE key = '${new Date().toISOString().slice(0, 10)}|saves|1'`,
        ],
        { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).match(/^ *(\d+)/m)?.[1] ?? 0,
    );
  const counts = {
      saves: [0, 3, 0, 0, 0, 0, 0],
      catchups: [1, 0, 0, 0, 0, 0, 0],
      waited: 0,
      refused: 0,
      missing: 0,
      reconnects: 0,
    },
    before = n();
  check(
    "a phone's counts are added to the day's",
    (await call(cat, "reportSync", counts)) === null && n() === before + 3,
  );
  await call(cat, "reportSync", counts);
  check("…a second report right after is not", n() === before + 3);
  check("a report of the wrong shape is refused", (await call(ann, "reportSync", { ...counts, saves: [1] })) !== null);
  check(
    "no phone can read the counts",
    await new Promise<boolean>(r =>
      ann.conn
        .subscriptionBuilder()
        .onApplied(() => r(false))
        .onError(() => r(true))
        .subscribe(["SELECT * FROM sync_stat"]),
    ),
  );
}

// Recently bought is a day; then a purchase record, and the name stays among past items
{
  const { execFileSync } = await import("node:child_process");
  const old = (u: string, hours: number) =>
    execFileSync(
      "bin/stdb",
      [
        "sql",
        "-s",
        "http://127.0.0.1:3011",
        "shopping-dev",
        `UPDATE item SET check_at = ${Date.now() - hours * 3600_000} WHERE uid = '${u}'`,
      ],
      { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "ignore" },
    );
  const [a, b, c] = [uid(), uid(), uid()];
  for (const [u, name] of [
    [a, "Old oats"],
    [b, "New nuts"],
    [c, "Open olives"],
  ])
    await call(cat, "addItem", { ...change(), listUid: groceries, itemUid: u, name, qty: 1, note: "" });
  for (const u of [a, b])
    await call(cat, "checkItemAt", { ...change(), itemUid: u, checked: true, storeUid: store("aldi") });
  await call(cat, "setPrice", { ...change(), itemUid: a, cents: 275 });
  old(a, 24.1);
  old(b, 23.9);
  await call(cat, "ping", {});
  await settle();
  check(
    "an item bought over a day ago leaves the list, a newer one and an open one stay",
    !byName(ann, "Old oats") && !!byName(ann, "New nuts") && !!byName(ann, "Open olives"),
  );
  const last = rows(ann, "myLastBought").find(x => x.key === "old oats");
  check(
    "…kept as a purchase, with its store and price",
    last?.price === 275 &&
      last.storeUid === store("aldi") &&
      rows(ann, "myKnownItems").some(k => k.name === "Old oats"),
  );
  const history = (p: Phone, key: string) => (p.conn.procedures as any).itemHistory({ key });
  check(
    "its purchases can be asked for, by the household alone",
    (await history(ann, "Old Oats")).length === 1 && (await history(eve, "Old Oats")).length === 0,
  );
  await call(ann, "forgetItem", { ...change(), name: "Old oats" });
  await settle();
  check(
    "a name can be forgotten; the purchase stays",
    !rows(cat, "myKnownItems").some(k => k.name === "Old oats") && (await history(ann, "Old oats")).length === 1,
  );
  for (const u of [b, c]) await call(cat, "deleteItem", { ...change(), itemUid: u });
  // Renamed from History: everything kept by the name goes along, and joins what is there
  const offers = (key: string) => rows(ann, "myStorePrices").filter(p => p.key === key);
  const mk = async (name: string, cents: number) => {
    const u = uid();
    await call(cat, "addItem", { ...change(), listUid: groceries, itemUid: u, name, qty: 1, note: "" });
    await call(cat, "putOfferFrom", {
      ...change(),
      offerUid: `${store("aldi")}|${name.toLowerCase()}`,
      name,
      storeUid: store("aldi"),
      product: "",
      url: "",
      cents,
      sizeQty: 0,
      sizeUnit: "",
      source: "typed",
    });
    await call(cat, "checkItemAt", { ...change(), itemUid: u, checked: true, storeUid: store("aldi") });
    await call(cat, "clearChecked", { ...change(), listUid: groceries });
  };
  await mk("Tumeric", 199);
  await call(cat, "putOfferFrom", {
    ...change(),
    offerUid: uid(),
    name: "Tumeric",
    storeUid: store("aldi"),
    product: "Ground 2 oz",
    url: "",
    cents: 249,
    sizeQty: 2,
    sizeUnit: "oz",
    source: "typed",
  });
  await call(cat, "setKnownSection", { ...change(), name: "Tumeric", sectionUid: sec("Frozen") });
  await call(ann, "renameKnown", { ...change(), from: "Tumeric", to: "Turmeric" });
  await settle();
  const known = (n: string) => rows(ann, "myKnownItems").find(k => k.name === n);
  check(
    "a rename takes products, prices, section and purchases along",
    !known("Tumeric") &&
      known("Turmeric")?.sectionUid === sec("Frozen") &&
      offers("tumeric").length === 0 &&
      offers("turmeric")
        .map(p => p.price)
        .sort()
        .join() === "199,249" &&
      (await history(ann, "Turmeric")).length === 1,
    JSON.stringify(offers("turmeric").map(p => p.price)),
  );
  await mk("Tumeric", 179);
  await settle();
  await call(ann, "renameKnown", { ...change(), from: "Tumeric", to: "turmeric" });
  await settle();
  check(
    "renamed to one that is there, the two become one, the newer price kept",
    rows(ann, "myKnownItems").filter(k => k.name.toLowerCase() === "turmeric").length === 1 &&
      !known("Tumeric") &&
      offers("turmeric")
        .map(p => p.price)
        .sort()
        .join() === "179,249" &&
      (await history(ann, "Turmeric")).length === 2,
    JSON.stringify(offers("turmeric").map(p => p.price)),
  );
  await call(eve, "renameKnown", { ...change(), from: "turmeric", to: "Stolen" });
  await settle();
  check("another household can't rename it", !!known("turmeric"));
}

// Feedback: kept for whoever runs the app, never shown to a phone
{
  const send = (p: Phone, text: string) => call(p, "sendFeedback", { text, version: "abc1234", phone: "iPhone" });
  check("feedback is taken", (await send(cat, "The + button hides an item")) === null);
  check(
    "empty or endless feedback is not",
    (await send(cat, "  ")) !== null && (await send(cat, "x".repeat(2001))) !== null,
  );
  for (let i = 0; i < 9; i++) await send(cat, `More ${i}`);
  check("…nor more than ten a day from one person", (await send(cat, "One more")) !== null);
  check(
    "no phone can read it",
    await new Promise<boolean>(r =>
      ann.conn
        .subscriptionBuilder()
        .onApplied(() => r(false))
        .onError(() => r(true))
        .subscribe(["SELECT * FROM feedback"]),
    ),
  );
}

// A household from before accounts: the rows it would lack are taken away, and one connection check brings them
{
  const { execFileSync } = await import("node:child_process");
  const q = (x: string) =>
    execFileSync("bin/stdb", ["sql", "-s", "http://127.0.0.1:3011", "shopping-dev", x], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  const hid = String(rows(ann, "myHousehold")[0].id),
    n = rows(ann, "myMembers").length;
  for (const d of rows(ann, "myMembers")) q(`DELETE FROM device WHERE identity = 0x${d.identity.toHexString()}`);
  for (const x of rows(ann, "myPeople")) q(`DELETE FROM account WHERE id = ${x.accountId}`);
  q(`DELETE FROM membership WHERE household_id = ${hid}`);
  await settle();
  check(
    "(an older household has no people yet)",
    rows(ann, "myPeople").length === 0 && rows(ann, "myMembers").length === n,
  );
  await call(cat, "seedAccounts", {});
  await settle();
  const people = rows(ann, "myPeople");
  check(
    "an older household gets an account for each phone, and whoever joined first owns it",
    people.length === n &&
      people
        .filter(x => x.role === "owner")
        .map(x => x.name)
        .join() === "Ann" &&
      rows(ann, "myAccount").length === 1,
    JSON.stringify(people.map(x => [x.name, x.role])),
  );
}

for (const p of [ann, bob, cat, eve, again]) p.conn.disconnect();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
