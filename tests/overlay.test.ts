// The outbox overlay: what a phone shows while changes wait.
import {
  NOT_SOLD,
  pickOffer,
  applyOps,
  walkingOrder,
  forStore,
  leftAt,
  lookup,
  estimate,
  type Snapshot,
  type Op,
} from "../web/src/overlay.ts";
import { lastMeasured } from "../shared/totals.ts";
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? `  (${extra})` : ""}`);
};
const base = (items: Partial<Snapshot["items"][0]>[] = []): Snapshot => ({
  household: { name: "Home", code: "X" },
  members: [{ identityHex: "me", name: "Ann" }],
  known: [],
  lists: [{ uid: "L", name: "Groceries", position: 0, storeUid: "" }],
  stores: [
    { uid: "W", name: "Walmart", kind: "walmart", position: 0, sectionOrder: [], uses: 0 },
    { uid: "A", name: "Aldi", kind: "aldi", position: 1, sectionOrder: ["S2"], uses: 0 },
  ],
  sections: [
    { uid: "S1", name: "Produce", position: 0 },
    { uid: "S2", name: "Dairy & Eggs", position: 1 },
    { uid: "S3", name: "Frozen", position: 2 },
  ],
  options: [],
  prices: [],
  storePrices: [],
  items: items.map(x => ({
    uid: "?",
    listUid: "L",
    key: "",
    name: "",
    qty: 1,
    note: "",
    checked: false,
    addedBy: "",
    addedAt: 1,
    checkAt: 1,
    sectionUid: "",
    boughtAt: "",
    price: -1,
    unit: "",
    askedAt: 0,
    askedBy: "",
    ...x,
  })),
});
const add = (itemUid: string, name: string, qty = 1): Op => ({
  reducer: "addItem",
  args: { changeId: "c" + itemUid, clientAt: 10, listUid: "L", itemUid, name, qty, note: "" },
});
const qtyOf = (s: Snapshot, key: string) => s.items.filter(x => x.key === key).map(x => x.qty);

check(
  "a new item shows at once, added by this phone's name",
  JSON.stringify(applyOps(base(), [add("A", "Milk")], "me").items.map(x => [x.name, x.qty, x.addedBy])) ===
    '[["Milk",1,"Ann"]]',
);
check(
  "an add the server already applied is not counted twice",
  JSON.stringify(
    qtyOf(applyOps(base([{ uid: "A", key: "milk", name: "Milk", qty: 1 }]), [add("A", "Milk")], "me"), "milk"),
  ) === "[1]",
);
check(
  "an add of a name on the list raises its quantity",
  JSON.stringify(
    qtyOf(applyOps(base([{ uid: "B", key: "milk", name: "Milk", qty: 1 }]), [add("A", "milk", 2)], "me"), "milk"),
  ) === "[3]",
);
check(
  "a later change to the merged uid reaches the merged line",
  applyOps(
    base([{ uid: "B", key: "milk", name: "Milk" }]),
    [add("A", "Milk"), { reducer: "checkItem", args: { changeId: "c2", clientAt: 11, itemUid: "A", checked: true } }],
    "me",
  ).items[0].checked,
);
check(
  "adding a checked item brings it back with the new quantity",
  JSON.stringify(
    applyOps(
      base([{ uid: "B", key: "milk", name: "Milk", qty: 4, checked: true }]),
      [add("A", "Milk", 2)],
      "me",
    ).items.map(x => [x.checked, x.qty]),
  ) === "[[false,2]]",
);
check(
  "a deletion removes the line",
  applyOps(
    base([{ uid: "B", key: "milk", name: "Milk" }]),
    [{ reducer: "deleteItem", args: { changeId: "c3", clientAt: 12, itemUid: "B" } }],
    "me",
  ).items.length === 0,
);
check(
  "an add to a list that is gone shows nothing",
  applyOps(base(), [{ reducer: "addItem", args: { ...add("A", "Milk").args, listUid: "gone" } }], "me").items.length ===
    0,
);
check(
  "clear checked keeps the open items",
  JSON.stringify(
    applyOps(
      base([
        { uid: "A", key: "a", checked: true },
        { uid: "B", key: "b" },
      ]),
      [{ reducer: "clearChecked", args: { changeId: "c4", clientAt: 13, listUid: "L" } }],
      "me",
    ).items.map(x => x.uid),
  ) === '["B"]',
);
check(
  "a new item gets its section guessed from its name",
  applyOps(base(), [add("A", "Milk")], "me").items[0].sectionUid === "S2",
);
check(
  "a check-off at a store records the store; unchecking clears the store and keeps the price",
  (() => {
    const s1 = applyOps(
      base([{ uid: "B", key: "milk", name: "Milk" }]),
      [
        { reducer: "checkItemAt", args: { changeId: "c", clientAt: 5, itemUid: "B", checked: true, storeUid: "W" } },
        { reducer: "setPrice", args: { changeId: "d", clientAt: 6, itemUid: "B", cents: 349 } },
      ],
      "me",
    ).items[0];
    const s2 = applyOps(
      base([{ ...s1 }]),
      [{ reducer: "checkItemAt", args: { changeId: "e", clientAt: 7, itemUid: "B", checked: false, storeUid: "" } }],
      "me",
    ).items[0];
    return s1.boughtAt === "W" && s1.price === 349 && s2.boughtAt === "" && s2.price === 349;
  })(),
);
check(
  "a store's walking order puts its own sections first",
  walkingOrder(base().sections, base().stores[1])
    .map(s => s.uid)
    .join() === "S2,S1,S3",
);
{
  const pick = (icon: string) => ({
    reducer: "setSectionIcon",
    args: { changeId: icon, clientAt: 5, sectionUid: "S2", icon },
  });
  check(
    "a section's icon shows at once, the last one picked",
    applyOps(base(), [pick("egg"), pick("milk")], "me")
      .sections.map(s => s.icon ?? "-")
      .join() === "-,milk,-",
  );
}
{
  const go = (listUid: string) => ({ reducer: "deleteList", args: { changeId: listUid, clientAt: 5, listUid } }),
    of = base().lists[0]!.uid,
    add = { reducer: "addList", args: { changeId: "n", clientAt: 4, listUid: "NEW", name: "Party" } },
    one = applyOps(base([{ uid: "I", key: "milk" }]), [go(of)], "me"),
    two = applyOps(base([{ uid: "I", key: "milk" }]), [add, go(of), go("NEW")], "me");
  check("the last list can't be deleted", one.lists.length === 1 && one.items.some(x => x.listUid === of));
  check(
    "a deleted list goes with its items, and then the other is the last",
    two.lists.map(l => l.uid).join() === "NEW" && !two.items.some(x => x.listUid === of),
  );
}
const link = (uid: string, storeUid: string, product: string) => ({ uid, key: "coffee", storeUid, product, url: "" });
const withOpts = { ...base(), options: [link("o1", "W", "Great Value")] };
const its = [{ key: "coffee" }, { key: "milk" }] as any[];
const at = (storeUid: string, notAt = [] as ReturnType<typeof link>[]) => {
  const f = forStore(its, lookup({ ...withOpts, notAt }), storeUid);
  return [f.here, f.others].map(xs => xs.map(x => x.key).join()).join("|");
};
check("the store filter tells an item linked only at other stores from the rest", at("A") === "milk|coffee", at("A"));
check("…and has it here at its own store", at("W") === "coffee,milk|", at("W"));
check("…and nothing is for other stores with none picked", at("") === "coffee,milk|", at(""));
{
  const not = [link("o2", "A", NOT_SOLD)];
  check("an item a store doesn't have is in neither there", at("A", not) === "milk|", at("A", not));
  check("…and as before at the others", at("W", not) === "coffee,milk|", at("W", not));
  const old = { storePrices: [{ key: "coffee", storeUid: "A", price: 1 }] as any[] };
  check(
    "…and its old price there is no offer any more",
    !!lookup({ ...withOpts, ...old }).offers.get("coffee") &&
      !lookup({ ...withOpts, ...old, notAt: not }).offers.get("coffee"),
  );
}
{
  // Coffee has a product at Walmart; milk can be bought anywhere; bread is checked off.
  const left = (of: { storePrices?: any[]; notAt?: ReturnType<typeof link>[] } = {}) =>
    [...leftAt([...its, { key: "bread", checked: true }], lookup({ ...withOpts, ...of }), ["W", "A"])].join("|");
  check("a store says how many of the items left it would show", left() === "W,2|A,0", left());
  const priced = left({ storePrices: [{ key: "bread", storeUid: "A", price: 1 }] });
  check("…and no number for what can be bought anywhere, or is checked off", priced === "W,2|A,0", priced);
  const milk = left({ storePrices: [{ key: "milk", storeUid: "A", price: 1 }] });
  check("…while a price there counts as much as a product", milk === "W,2|A,1", milk);
  const not = left({ notAt: [link("o2", "W", NOT_SOLD)] });
  check("…and an item a store doesn't have is not counted there", not === "W,0|A,0", not);
}
check(
  "linking again at the same store replaces the product",
  applyOps(
    withOpts,
    [
      {
        reducer: "linkOption",
        args: {
          changeId: "f",
          clientAt: 8,
          optionUid: "o2",
          name: "Coffee",
          storeUid: "W",
          product: "Folgers",
          url: "",
        },
      },
    ],
    "me",
  )
    .options.map(o => o.product)
    .join() === "Folgers",
);
check(
  "removing a store removes its products and frees its lists",
  (() => {
    const r = applyOps(
      { ...withOpts, lists: [{ uid: "L", name: "G", position: 0, storeUid: "W" }] },
      [{ reducer: "removeStore", args: { changeId: "g", clientAt: 9, storeUid: "W" } }],
      "me",
    );
    return r.options.length === 0 && r.lists[0].storeUid === "" && r.stores.length === 1;
  })(),
);
check(
  "a unit change shows at once",
  applyOps(
    base([{ uid: "B", key: "milk", name: "Milk" }]),
    [{ reducer: "setUnit", args: { changeId: "u", clientAt: 5, itemUid: "B", unit: "gal" } }],
    "me",
  ).items[0].unit === "gal",
);
check(
  "a check-off at a store with a price fills it in, and a price paid updates the store",
  (() => {
    const b = {
      ...base([{ uid: "B", key: "milk", name: "Milk" }]),
      storePrices: [
        {
          uid: "W|milk",
          key: "milk",
          storeUid: "W",
          price: 300,
          at: 1,
          product: "",
          url: "",
          sizeQty: 0,
          sizeUnit: "",
        },
      ],
    };
    const r = applyOps(
      b,
      [{ reducer: "checkItemAt", args: { changeId: "a", clientAt: 5, itemUid: "B", checked: true, storeUid: "W" } }],
      "me",
    );
    const r2 = applyOps(
      r,
      [{ reducer: "setPrice", args: { changeId: "b", clientAt: 6, itemUid: "B", cents: 279 } }],
      "me",
    );
    return r.items[0].price === 300 && r2.storePrices.find(p => p.storeUid === "W")?.price === 279;
  })(),
);
check(
  "store prices are separate per store",
  applyOps(
    base(),
    [
      { reducer: "setStorePrice", args: { changeId: "c", clientAt: 5, name: "Milk", storeUid: "A", cents: 289 } },
      { reducer: "setStorePrice", args: { changeId: "d", clientAt: 6, name: "Milk", storeUid: "W", cents: 315 } },
    ],
    "me",
  ).storePrices.length === 2,
);
check(
  "adding with a unit: same unit adds, another replaces, bare keeps",
  (() => {
    let r = applyOps(
      base([{ uid: "C", key: "chicken", name: "Chicken", qty: 2, unit: "lb" }]),
      [
        {
          reducer: "addItemWithUnit",
          args: {
            changeId: "a1",
            clientAt: 5,
            listUid: "L",
            itemUid: "n1",
            name: "chicken",
            qty: 1,
            note: "",
            unit: "lb",
          },
        },
      ],
      "me",
    );
    const sum = r.items[0].qty === 3;
    r = applyOps(
      r,
      [
        {
          reducer: "addItemWithUnit",
          args: {
            changeId: "a2",
            clientAt: 6,
            listUid: "L",
            itemUid: "n2",
            name: "chicken",
            qty: 1,
            note: "",
            unit: "",
          },
        },
      ],
      "me",
    );
    const keep = r.items[0].qty === 3 && r.items[0].unit === "lb";
    r = applyOps(
      r,
      [
        {
          reducer: "addItemWithUnit",
          args: {
            changeId: "a3",
            clientAt: 7,
            listUid: "L",
            itemUid: "n3",
            name: "chicken",
            qty: 2,
            note: "",
            unit: "pack",
          },
        },
      ],
      "me",
    );
    return sum && keep && r.items[0].qty === 2 && r.items[0].unit === "pack";
  })(),
);
check(
  "an edit changes only its fields",
  (() => {
    const r = applyOps(
      base([{ uid: "Y", key: "yogurt", name: "Yogurt", qty: 4 }]),
      [
        {
          reducer: "editItemFields",
          args: { changeId: "e", clientAt: 5, itemUid: "Y", name: "Yogurt", qty: 1, note: "plain", fields: 4 },
        },
      ],
      "me",
    ).items[0];
    return r.qty === 4 && r.note === "plain";
  })(),
);
// Trip total estimates
const it = (o: object) =>
  ({
    uid: "i",
    listUid: "L",
    key: "k",
    name: "K",
    qty: 1,
    note: "",
    checked: false,
    addedBy: "me",
    addedAt: 0,
    checkAt: 0,
    sectionUid: "",
    boughtAt: "",
    price: -1,
    unit: "",
    ...o,
  }) as any;
const of = (o: object) =>
  ({
    uid: "o",
    key: "k",
    storeUid: "W",
    price: 500,
    at: 0,
    product: "",
    url: "",
    sizeQty: 0,
    sizeUnit: "",
    code: "",
    ...o,
  }) as any;
check("estimate: the item's own price wins", estimate(it({ price: 321 }), of({})) === 321);
// What a line comes to: checking off three at $2.50 made $7.50 into $2.50
{
  const store = { uid: "st", name: "S", kind: "", position: 0, sectionOrder: [], uses: 0 },
    offer = (x: object) => ({
      uid: "st|x",
      key: "x",
      storeUid: "st",
      price: 250,
      at: 1,
      product: "",
      url: "",
      sizeQty: 0,
      sizeUnit: "",
      ...x,
    });
  const base = (item: object, o: object) =>
    ({
      household: null,
      members: [],
      lists: [{ uid: "l", name: "L", position: 0, storeUid: "" }],
      known: [],
      stores: [store],
      sections: [],
      options: [],
      prices: [],
      items: [{ ...it({ uid: "i", listUid: "l", key: "x", name: "X" }), ...item }],
      storePrices: [offer(o)],
    }) as any;
  const ops = (...o: [string, object][]) =>
      o.map(([reducer, args], i) => ({
        reducer,
        args: { changeId: `c${i}`, clientAt: 10 + i, itemUid: "i", ...args },
      })) as any,
    cost = (s: any) =>
      estimate(
        s.items[0],
        s.storePrices[0],
        s.paid?.find((p: any) => p.itemUid === "i"),
      );
  const off = ["checkItemAt", { checked: true, storeUid: "st" }] as [string, object];
  for (const [name, item, o, want] of [
    ["three packages at $2.50", { qty: 3 }, {}, 750],
    ["two pounds at $4 a pound", { qty: 2, unit: "lb" }, { price: 400, sizeQty: 1, sizeUnit: "lb" }, 800],
    ["two pounds of a plain $4 typed from the shelf", { qty: 2, unit: "lb" }, { price: 400, source: "typed" }, 800],
    [
      "a pound and a half, by a receipt with no weight",
      { qty: 1.5, unit: "lb" },
      { price: 1514, source: "receipt" },
      1514,
    ],
    ["two pounds of what was paid, of no known weight", { qty: 2, unit: "lb" }, { price: 400, source: "paid" }, 400],
    ["three cans by a receipt", { qty: 3, unit: "can" }, { price: 100, source: "receipt" }, 300],
    ["24 oz at a store's plain $15.14", { qty: 24, unit: "oz" }, { price: 1514, source: "typed" }, 1514],
    ["500 g at a plain 2.10", { qty: 500, unit: "g" }, { price: 210 }, 210],
    ["750 mL at a plain $9", { qty: 750, unit: "mL" }, { price: 900 }, 900],
    ["2 L at a plain 1.10 typed from the shelf", { qty: 2, unit: "L" }, { price: 110, source: "typed" }, 220],
    ["half a pound of a 2 lb bag", { qty: 8, unit: "oz" }, { price: 600, sizeQty: 2, sizeUnit: "lb" }, 150],
    ["a dozen eggs", { qty: 1, unit: "dozen" }, { price: 300, sizeQty: 12, sizeUnit: "ct" }, 300],
  ] as const) {
    const s = base(item, o),
      after = applyOps(s, ops(off), "");
    check(
      `${name}: the same before and after it is checked off`,
      cost(s) === want && cost(after) === want,
      `${cost(s)} ${cost(after)} for ${want}`,
    );
  }
  const three = applyOps(base({ qty: 3 }, {}), ops(off, ["setPrice", { cents: 200 }]), "");
  check("a price put in by hand is for one, and the line is worked out", cost(three) === 600, String(cost(three)));
  const said = applyOps(
    base({ qty: 3 }, {}),
    ops(
      off,
      ["setPrice", { cents: 250 }],
      ["setPaid", { total: 650, discount: 100, qty: 3, unit: "", currency: "USD" }],
    ),
    "",
  );
  check("what a receipt says was paid is the line, discounts and all", cost(said) === 650, String(cost(said)));
  check(
    "…until a price is put in by hand, or it goes back on the list",
    cost(applyOps(said, ops(["setPrice", { cents: 200 }]), "")) === 600 &&
      cost(applyOps(said, ops(["checkItemAt", { checked: false, storeUid: "" }]), "")) === 750,
  );
  const much = applyOps(
    base({ qty: 1500, unit: "g" }, {}),
    ops(["addItemWithUnit", { listUid: "l", itemUid: "n", name: "X", qty: 500, note: "", unit: "g" }]),
    "",
  );
  check(
    "1,500 g and 500 g more is 2,000 g with no connection too",
    much.items[0]!.qty === 2000,
    String(much.items[0]!.qty),
  );
  const named = applyOps(
    { ...base({}, {}), known: [{ name: "X", count: 1, lastAt: 1, sectionUid: "" }] },
    ops(["setAlso", { name: "X", also: "Ex", on: true }]),
    "",
  );
  check(
    "another name for an item is there before the server answers",
    named.also?.some(a => a.key === "ex" && a.target === "x") === true,
    JSON.stringify(named.also),
  );
}
// Chicken: priced by the pound, sold in odd weights, and the receipt often leaves the weight out
{
  const at = (storeUid: string, o: object) => ({
      uid: `${storeUid}|x`,
      key: "x",
      storeUid,
      price: 1514,
      at: 5,
      product: "",
      url: "",
      sizeQty: 0,
      sizeUnit: "",
      source: "receipt",
      ...o,
    }),
    pound = (storeUid: string, o: object = {}) => at(storeUid, { price: 349, sizeQty: 1, sizeUnit: "lb", ...o });
  const s = (...offers: any[]) =>
      ({ ...base([{ uid: "i", key: "x", name: "X", qty: 24, unit: "oz" }]), storePrices: offers }) as Snapshot,
    go = (b: Snapshot, ...o: [string, object][]) =>
      applyOps(
        b,
        o.map(([reducer, args], i) => ({
          reducer,
          args: { changeId: `c${i}`, clientAt: 10 + i, itemUid: "i", ...args },
        })) as Op[],
        "",
      );
  const off: [string, object] = ["checkItemAt", { checked: true, storeUid: "A" }],
    cost = (b: Snapshot) =>
      estimate(
        b.items[0]!,
        b.storePrices.find(o => o.storeUid === "A"),
        b.paid?.find(p => p.itemUid === "i"),
      );
  const big = go(s(pound("A")), off, ["setPrice", { cents: 1514 }]),
    near = go(s(pound("A")), off, ["setPrice", { cents: 399 }]);
  check(
    "24 oz at $3.49 a pound is $5.24, checked off or not",
    cost(s(pound("A"))) === 524 && cost(go(s(pound("A")), off)) === 524,
  );
  check(
    "$15.14 paid for it is the whole package, and a pound still costs $3.49",
    cost(big) === 1514 && big.storePrices[0]!.price === 349,
    `${cost(big)} ${big.storePrices[0]!.price}`,
  );
  check(
    "…but $3.99 is a pound's new price",
    cost(near) === 599 && near.storePrices[0]!.price === 399,
    `${cost(near)} ${near.storePrices[0]!.price}`,
  );
  const plain = at("A", {}),
    by = (unit: string, ...all: any[]) => lastMeasured(plain, [plain, ...all], unit)?.uid ?? "";
  check(
    "a price with no size goes by the last one paid by the pound, at that store first",
    by("oz", pound("W"), pound("W", { uid: "newer", at: 9 })) === "newer" &&
      by("oz", pound("W", { at: 9 }), pound("A", { uid: "here" })) === "here",
  );
  check(
    "…not by one nobody paid, for a count, by volume, or in place of a pound's price from the shelf",
    by("oz", pound("W", { source: "typed" })) === "" &&
      by("ct", pound("W")) === "" &&
      by("", pound("W")) === "" &&
      by("lb", at("W", { sizeQty: 1, sizeUnit: "gal" })) === "" &&
      lastMeasured({ ...plain, source: "typed" }, [pound("W")], "lb") === null,
  );
  const cart = go(s(plain, pound("W")), off);
  check(
    "…and in the cart it is not taken for what the last package cost",
    cart.items[0]!.price === -1 && go(s(plain), off).items[0]!.price === 1514,
    String(cart.items[0]!.price),
  );
}
// Weight and volume are not each other: 1 L at $4 per 500 g came to $7.67
for (const [want, size] of [
  [
    { qty: 1, unit: "L" },
    { sizeQty: 500, sizeUnit: "g" },
  ],
  [
    { qty: 1, unit: "kg" },
    { sizeQty: 500, sizeUnit: "mL" },
  ],
  [
    { qty: 2, unit: "lb" },
    { sizeQty: 1, sizeUnit: "gal" },
  ],
] as const)
  check(
    `what ${want.qty} ${want.unit} at a price for ${size.sizeQty} ${size.sizeUnit} comes to, nobody can say`,
    estimate(it(want), of({ price: 400, ...size })) === null,
  );
check(
  "…but a gallon at a price for 128 oz, as cartons say it, is that price",
  estimate(it({ qty: 1, unit: "gal" }), of({ price: 400, sizeQty: 128, sizeUnit: "oz" })) === 400 &&
    estimate(it({ qty: 1, unit: "L" }), of({ price: 400, sizeQty: 500, sizeUnit: "mL" })) === 800,
);
{
  const o = (uid: string, price: number, sizeQty: number, sizeUnit: string) => of({ uid, price, sizeQty, sizeUnit });
  check(
    "the best value is not looked for between a weight and a volume",
    pickOffer([o("a", 300, 500, "g"), o("b", 500, 1, "kg"), o("c", 100, 1, "L")], "value")?.offer.uid === "b",
    pickOffer([o("a", 300, 500, "g"), o("b", 500, 1, "kg"), o("c", 100, 1, "L")], "value")?.offer.uid,
  );
}
// Milk at one store, put back, bought at another
{
  const st = (uid: string) => ({ uid, name: uid, kind: "", position: 0, sectionOrder: [], uses: 0 }),
    at = (storeUid: string, price: number) => ({
      uid: `${storeUid}|x`,
      key: "x",
      storeUid,
      price,
      at: 1,
      product: "",
      url: "",
      sizeQty: 0,
      sizeUnit: "",
    }),
    s = (o: object = {}, ...offers: any[]) =>
      ({
        household: null,
        members: [],
        lists: [{ uid: "l", name: "L", position: 0, storeUid: "" }],
        known: [],
        stores: [st("wal"), st("ald")],
        sections: [],
        options: [],
        prices: [],
        items: [{ ...it({ uid: "i", listUid: "l", key: "x", name: "X" }), ...o }],
        storePrices: offers,
      }) as any;
  const go = (b: any, ...o: [boolean, string][]) =>
      applyOps(
        b,
        o.map(([checked, storeUid], i) => ({
          reducer: "checkItemAt",
          args: { changeId: `c${i}`, clientAt: 10 + i, itemUid: "i", checked, storeUid },
        })) as any,
        "",
      ).items[0]!.price,
    both = [at("wal", 300), at("ald", 450)];
  check(
    "a price goes with the store, also with no connection",
    go(s({}, ...both), [true, "wal"]) === 300 &&
      go(s({}, ...both), [true, "wal"], [false, ""]) === -1 &&
      go(s({}, ...both), [true, "wal"], [false, ""], [true, "ald"]) === 450 &&
      go(s({}, ...both), [true, "wal"], [true, "ald"]) === 450,
  );
  check("…to a store without one, too", go(s({}, both[0]), [true, "wal"], [false, ""], [true, "ald"]) === -1);
  check(
    "…and one typed for the item stays",
    go(s({ price: 275 }, ...both), [true, "wal"], [false, ""], [true, "ald"]) === 275,
  );
}
check(
  "estimate: no price anywhere is unknown, not 0",
  estimate(it({}), undefined) === null && estimate(it({}), of({ price: -1 })) === null,
);
check("estimate: packages times the quantity", estimate(it({ qty: 3 }), of({ price: 250 })) === 750);
check(
  "estimate: 2 lb of a 1 lb pack is two packs' worth",
  estimate(it({ qty: 2, unit: "lb" }), of({ price: 400, sizeQty: 1, sizeUnit: "lb" })) === 800,
);
check(
  "estimate: 8 oz of a 1 lb pack is half",
  estimate(it({ qty: 8, unit: "oz" }), of({ price: 400, sizeQty: 1, sizeUnit: "lb" })) === 200,
);
// Receipt lines and store offers (a receipt folded a 5 lb bag into the only offer, a 2 lb one)
{
  const { receiptOffer } = await import("../web/src/overlay.ts");
  const o = (x: object) => ({
    uid: "o",
    key: "flour",
    storeUid: "s",
    price: 300,
    at: 1,
    product: "Flour 2 lb",
    url: "https://x/2",
    sizeQty: 2,
    sizeUnit: "lb",
    code: "",
    ...x,
  });
  const two = o({}),
    five = o({ uid: "o5", sizeQty: 5, product: "Flour 5 lb", url: "https://x/5" });
  const r = (offers: any[], size: any, code = "") => {
    const m = receiptOffer(offers, size, code);
    return m === null ? "new" : m === "unsure" ? "unsure" : m.uid;
  };
  console.log(
    r([two], { qty: 5, unit: "lb" }) === "new" ? "PASS" : "FAIL",
    " a different size is a new offer, not the only one overwritten",
  );
  console.log(r([two], { qty: 2, unit: "lb" }) === "o" ? "PASS" : "FAIL", " the same size is that offer");
  console.log(r([two], null) === "o" ? "PASS" : "FAIL", " no size on the line: the only offer");
  console.log(
    r([o({ sizeQty: 0, sizeUnit: "" })], { qty: 5, unit: "lb" }) === "o" ? "PASS" : "FAIL",
    " an offer with no size yet takes the line's",
  );
  console.log(r([o({ code: "111" })], null, "222") === "new" ? "PASS" : "FAIL", " a different barcode is a new offer");
  console.log(r([two, five], { qty: 5, unit: "lb" }) === "o5" ? "PASS" : "FAIL", " of several, the one the size names");
  console.log(r([two, five], null) === "unsure" ? "PASS" : "FAIL", " of several with nothing to go by: unsure");
  console.log(
    r([two, o({ uid: "oc", code: "333" })], null, "333") === "oc" ? "PASS" : "FAIL",
    " a matching barcode wins",
  );
  // BJ's prints BJLIQDISH100 for what its page calls Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.
  const soap = o({
      uid: "soap",
      product: "Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.",
      sizeQty: 100,
      sizeUnit: "oz",
    }),
    other = o({ uid: "dawn", product: "Dawn Ultra Dish Soap, 90 oz.", sizeQty: 90, sizeUnit: "oz" }),
    at = (offers: any[], text: string, code = "", size: any = null) => {
      const m = receiptOffer(offers, size, code, text, "BJ's");
      return m === null ? "new" : m === "unsure" ? "unsure" : m.uid;
    };
  check(
    "a receipt's short words find the product with the link",
    at([other, soap], "BJLIQDISH100", "88867017717") === "soap",
  );
  check("…but not in another size", at([other, soap], "BJLIQDISH64", "88867017717") === "new");
  check(
    "…nor one with another product number",
    at([o({ ...soap, code: "123456789012" })], "BJLIQDISH100", "88867017717") === "new",
  );
  check(
    "a number with and without its check digit is one product",
    at([other, o({ ...soap, product: "Soap", code: "888670177174" })], "ZZZ", "88867017717") === "soap",
  );
  const coffee = ["Classic Roast", "Decaf Classic Roast"].map((k, i) =>
    o({ uid: `c${i}`, product: `Member's Mark ${k} Ground Coffee, 40 oz.`, sizeQty: 40, sizeUnit: "oz" }),
  );
  check("words that fit two products choose neither", at(coffee, "MM COFFEE 40OZ") === "unsure");
}
// One product, or two
{
  const { sameProduct } = await import("../shared/same-product.ts");
  const no = [
    ["GV 2% MLK", "Great Value Whole Milk, 1 gal"],
    ["KS ORG EGGS", "Kirkland Signature Organic Peanut Butter"],
    ["SOAP", "Dish Soap"],
    ["MILD CHED 8OZ", "Sharp Cheddar Cheese, 8 oz"],
    ["", "Dish Soap"],
  ].filter(([a, b]) => sameProduct(a!, b!));
  check("other words, another number or a single word is no proof of one product", !no.length, no.join(" | "));
  const yes = [
    ["GV WHL MLK", "Great Value Whole Milk, 1 gal"],
    ["KS ORG PNT BTR", "Kirkland Signature Organic Peanut Butter"],
    ["BOUNTY 12CT", "Bounty Select-A-Size Paper Towels, 12 ct"],
  ].filter(([a, b]) => !sameProduct(a!, b!));
  check("short words of its name are", !yes.length, yes.join(" | "));
}
// One package, or two sizes of it
{
  const { otherBarcode, sizesAgree } = await import("../shared/same-product.ts"),
    { readSize } = await import("../shared/read-size.ts");
  const size = (t: string) => {
    const r = readSize(t);
    return { sizeQty: r?.size.qty ?? 0, sizeUnit: r?.size.unit ?? "", pack: r?.pack ?? null };
  };
  const wrong = [
    ["32 oz", "2 lb", "yes"],
    ["1 gal", "128 fl oz", "yes"],
    ["500 g", "17.6 oz", "yes"],
    ["12 x 12 fl oz", "12 ct", "yes"],
    ["12 x 12 fl oz", "144 fl oz", "yes"],
    ["12 ct, 18 oz", "18 oz", "yes"],
    ["12 x 12 fl oz", "12 fl oz", "maybe"],
    ["32 oz", "64 oz", "no"],
    ["12 ct", "24 ct", "no"],
    ["12 x 12 fl oz", "24 x 12 fl oz", "no"],
    ["12 x 12 fl oz", "6 ct", "no"],
    ["32 oz", "", "unknown"],
    ["12 ct", "50 oz", "unknown"],
    ["1 L", "500 g", "unknown"],
  ].filter(([a, b, is]) => [[a, b], [b, a]].some(([x, y]) => sizesAgree(size(x!), size(y!)) !== is)); // prettier-ignore
  check("two sizes are one, two, or can't be told", !wrong.length, wrong.join(" | "));
  check(
    "two barcodes are two products, and a store's own number says nothing",
    otherBarcode("088867017714", "011111111117") &&
      !otherBarcode("088867017714", "0088867017714") &&
      !otherBarcode("088867017714", "4512"),
  );
}
// Packs: by the ounce and by the piece
{
  const { pickOffer: best, receiptOffer: line, applyOps: go } = await import("../web/src/overlay.ts");
  const offer = (uid: string, price: number, sizeQty: number, sizeUnit: string, pack: any = null): any => ({
    uid,
    key: "bars",
    storeUid: uid,
    price,
    at: 1,
    product: "",
    url: "",
    sizeQty,
    sizeUnit,
    pack,
  });
  const each = { count: 12, how: "each", sure: true };
  check(
    "beside offers that only say how many, a pack counts by the piece",
    best([offer("a", 600, 12, "ct"), offer("b", 500, 18, "oz", each), offer("c", 900, 24, "ct")], "value")?.offer
      .uid === "c" && best([offer("a", 600, 12, "ct"), offer("b", 400, 18, "oz", each)], "value")?.offer.uid === "b",
  );
  check(
    "a receipt's size may be each one's, the whole's or the count",
    ["1.5 oz", "18 oz", "12 ct"].every(t => {
      const [q, u] = t.split(" ");
      const m = line([offer("b", 500, 18, "oz", each), offer("d", 500, 40, "oz")], { qty: Number(q), unit: u }, "");
      return m !== null && m !== "unsure" && m.uid === "b";
    }),
  );
  const st = { ...base(), storePrices: [offer("b", 500, 18, "oz")] },
    op = (reducer: string, args: object): any => ({ reducer, args: { changeId: "c1234567", clientAt: 5, ...args } });
  const a = go(st, [op("setOfferPack", { offerUid: "b", count: 12, how: "total", sure: false })], "me").storePrices[0];
  check(
    "a pack shows at once, and goes when the size is another",
    a.pack?.count === 12 &&
      a.pack.how === "total" &&
      !go(
        st,
        [
          op("setOfferPack", { offerUid: "b", count: 12, how: "total", sure: false }),
          op("putOffer", {
            offerUid: "b",
            name: "bars",
            storeUid: "b",
            product: "",
            url: "",
            cents: 500,
            sizeQty: 9,
            sizeUnit: "oz",
          }),
        ],
        "me",
      ).storePrices.find(p => p.uid === "b")?.pack,
  );
}

// Other names for an item: shown at once, offline too
{
  const { applyOps: go, called, noting } = await import("../web/src/overlay.ts");
  const base: any = {
    household: { name: "", code: "" },
    members: [{ identityHex: "me", name: "Ann" }],
    lists: [{ uid: "L" }],
    sections: [],
    options: [],
    prices: [],
    stores: [],
    also: [],
    known: [
      { name: "Cookies", count: 3, lastAt: 1, sectionUid: "" },
      { name: "Oreos", count: 1, lastAt: 1, sectionUid: "" },
    ],
    storePrices: [
      { uid: "w|cookies", key: "cookies", storeUid: "w", price: 250, at: 1, product: "" },
      { uid: "w|oreos", key: "oreos", storeUid: "w", price: 499, at: 1, product: "" },
    ],
    items: [],
  };
  const op = (reducer: string, args: object) => ({
      reducer,
      args: { changeId: "c".repeat(12) + reducer + JSON.stringify(args).length, clientAt: 5, ...args },
    }),
    it = (name: string, uid: string, more = {}) =>
      op("addItemWithUnit", { listUid: "L", itemUid: uid, name, qty: 1, note: "", unit: "", ...more });
  const join = op("setAlso", { name: "cookies", also: "Oreos", on: true });
  const a = go(base, [join, it("oreos", "1"), it("Cookies", "2")] as any, "me");
  check(
    "another name is the item at once, with the name in its note",
    a.items.length === 1 && a.items[0].name === "Cookies" && a.items[0].note === "oreos" && a.items[0].qty === 2,
    JSON.stringify(a.items),
  );
  check(
    "…its price a product beside the item's own",
    a.storePrices
      .map((p: any) => `${p.key}:${p.product}:${p.price}`)
      .sort()
      .join() === "cookies::250,cookies:Oreos:499" && new Set(a.storePrices.map((p: any) => p.uid)).size === 2,
    JSON.stringify(a.storePrices),
  );
  const b = go(
    base,
    [
      it("Cookies", "1"),
      it("Oreos", "2"),
      join,
      op("editItemFields", { itemUid: "2", name: "", qty: 5, note: "", fields: 2 }),
    ] as any,
    "me",
  );
  check(
    "…two lines become one, and a change meant for the second still finds it",
    b.items.length === 1 && b.items[0].qty === 5 && b.items[0].note === "Oreos",
    JSON.stringify(b.items),
  );
  const c = go(
    base,
    [join, op("setAlso", { name: "Cookies", also: "OREOS", on: false }), it("Oreos", "1")] as any,
    "me",
  );
  check("…taken back, it is apart", c.items[0].name === "Oreos" && !c.also!.length, JSON.stringify([c.items, c.also]));
  check(
    "a name is found in any capitals and spacing",
    called([{ key: "oreos", name: "Oreos", target: "cookies" }], base.known, " OREOS ").name === "Cookies" &&
      called([], base.known, "x").said === "",
  );
  check(
    "a name already in the note is not said twice",
    noting("Oreos", "double oreos") === "double oreos" && noting("Oreos", "big bag") === "big bag, Oreos",
  );
}

// The recipes an item is for: shown at once, and read out of notes from before there were links
{
  const { applyOps: go, fromNotes } = await import("../web/src/overlay.ts");
  const op = (reducer: string, args: object, i = 0): any => ({
      reducer,
      args: { changeId: `r${i}${reducer}`, clientAt: 5 + i, ...args },
    }),
    st: any = { ...base(), items: [], lists: [{ uid: "L" }], also: [], known: [] };
  const add = (uid: string, name: string) =>
      op("addItemWithUnit", { listUid: "L", itemUid: uid, name, qty: 1, note: "", unit: "" }),
    link = (itemUid: string, recipeUid: string, line: string) =>
      op("linkRecipes", { links: [{ itemUid, recipeUid, name: recipeUid, line }] });
  const it = (...ops: any[]) =>
    go(st, ops, "me")
      .items.map(x => `${x.name} ${(x.recipes ?? []).map(r => `${r.name}=${r.line}`).join()}`)
      .join(" | ");
  check(
    "a recipe shows on its item at once, each ingredient once",
    it(
      add("1", "Limes"),
      link("1", "stew", "2 limes"),
      link("1", "stew", "2 limes"),
      link("1", "pie", "1 lime"),
      link("1", "stew", "zest"),
    ) === "Limes stew=2 limes; zest,pie=1 lime",
    it(add("1", "Limes"), link("1", "stew", "2 limes"), link("1", "pie", "1 lime")),
  );
  check(
    "…taken off, and gone once it is bought and wanted again",
    it(add("1", "Limes"), link("1", "stew", "2 limes"), link("1", "stew", "")) === "Limes " &&
      it(
        add("1", "Limes"),
        link("1", "stew", "2 limes"),
        op("checkItemAt", { itemUid: "1", checked: true, storeUid: "" }),
        add("2", "Limes"),
      ) === "Limes ",
  );
  const long = "Spicy Cilantro Lime Creamy Chicken ( Green Chicken)",
    box = [
      { uid: "g", name: long },
      { uid: "c", name: "Green Chicken" },
      { uid: "s", name: "Stew" },
      { uid: "p", name: "Pea Stew" },
    ];
  const read = (note: string) => {
    const x = fromNotes([{ uid: "1", note } as any], box)[0]!;
    return `${x.note}|${(x.recipes ?? []).map(r => `${r.uid}=${r.line}`).join("|")}`;
  };
  {
    const r = (recipes: any[]) =>
      fromNotes([{ uid: "1", note: "", recipes } as any], box)[0]!
        .recipes!.map(x => x.name)
        .join();
    check(
      "a renamed recipe goes by its new name, a deleted one by its last",
      r([
        { uid: "s", name: "Old stew", line: "x" },
        { uid: "gone", name: "Pie", line: "y" },
      ]) === "Stew,Pie",
    );
  }
  for (const [note, want] of [
    [`${long}: 2 limes, juiced`, "|g=2 limes, juiced"],
    [`ripe ones, ${long}: 1 cup cilantro; Stew ×2: 2 leeks`, "ripe ones|g=1 cup cilantro|s=2 leeks"],
    ["Pea Stew: 1 leek; Stew: 1 leek", "|p=1 leek|s=1 leek"],
    ["for the Stew: 2", "for the Stew: 2|"],
    ["Aldi: the big one", "Aldi: the big one|"],
    ["Stew", "Stew|"],
  ] as const)
    check(`a note from before: ${note.slice(0, 40)}`, read(note) === want, read(note));
}

process.exit(failed ? 1 : 0);
