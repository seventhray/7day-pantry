// What the demo household is made of (demo-apart.ts): a stand-in for the server that keeps the log in this page,
// storage that is gone with it, and what is on the lists. Everything above that is the app itself.
import { chainOf, FIRST_CHAIN } from "../../shared/chain.ts";
import type { Store } from "../../shared/keeper.ts";
import type { openDisk } from "./disk.ts";
import type { homeDisk } from "./sealed.ts";
import type * as S from "./store.ts";
import { NOT_HERE } from "./demo-apart.ts";

/** The household lives as long as the page, so nothing has to be read back. */
export const demoHome = (): ReturnType<typeof homeDisk> =>
  ({
    load: async () => null,
    me: async () => {},
    changes: async () => {},
    recent: async () => [],
    lost: async () => {},
    copy: async () => {},
    clear: async () => {},
    tidy: async () => {},
    home: async () => "",
  }) satisfies Store & Record<string, unknown>;
export const demoDisk = (): ReturnType<typeof openDisk> => ({
  load: async () => ({ ops: [], snapshot: undefined, texts: [] }),
  ops: async () => [],
  putOps: async () => {},
  dropOps: async () => {},
  saveTexts: async () => {},
  clear: async () => {},
  scans: async () => [],
  photo: async () => undefined,
  saveScan: async () => {
    throw new Error("kept in this page");
  },
  dropScan: async () => {},
  saveSnapshot: async () => {},
  owed: () => false,
  tidy: async () => {},
}); // (a receipt that is not on disk stays in memory: scans.ts)

type Change = {
  key: string;
  cid: string;
  seq: bigint;
  id: string;
  who: string;
  epoch: number;
  time: bigint;
  chain: string;
  box: Uint8Array;
  out: string;
};
/**
 * The server's part for one household with one device (server/src/sealed.ts, startSealed, sealChange, commitSnapshot).
 * Whatever else it is asked, it says no.
 */
export function demoServer(changed: () => void) {
  const who = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join(""),
    began = BigInt(Date.now());
  let home: Record<string, any> | null = null;
  const log: Change[] = [],
    parts = new Map<string, { id: string; epoch: number; box: Uint8Array }>(),
    told = () => {
      setTimeout(changed, 0);
    };
  const rows: Record<string, () => unknown[]> = {
    mySealed: () => [home],
    mySealedTail: () => log.slice(-12),
    mySealedCodes: () => [{ inviteUntil: 0n, recoveryAt: began, plan: "" }],
    myHousehold: () => [{ id: 1n, name: "", code: "" }],
    myPeople: () => [{ accountId: 1n, name: "", role: "owner", joinedAt: began, phones: 1 }],
    myAccount: () => [{ accountId: 1n, recoveryAt: began }],
    myDevices: () => [{ identity: { toHexString: () => who }, label: "", addedAt: began }],
    myHouseholdState: () => [{ joinOff: false, deleteAt: 0n, deleteBy: "" }],
    myLastDays: () => [{ accountId: 1n, day: Math.floor(Date.now() / 86_400_000), claimedAt: 0n }],
  };
  const calls: Record<string, (a: any) => void> = {
    startSealed: a => {
      home = {
        householdId: 1n,
        pub: a.home,
        log: a.log,
        rules: a.rules,
        epoch: 1,
        seq: 0n,
        time: began,
        chain: FIRST_CHAIN,
        snap: 0n,
        manifest: "",
        first: 1n,
        bytes: 0n,
        snapEpoch: 0,
      };
      told();
    },
    sealChange: a => {
      if (!home || log.some(c => c.id === a.id)) return;
      const seq = home.seq + 1n,
        now = BigInt(Date.now()),
        time = now > home.time ? now : home.time,
        chain = chainOf(home.chain, {
          seq: Number(seq),
          time: Number(time),
          who,
          epoch: 1,
          id: a.id,
          out: "",
          box: a.box,
        });
      log.push({ key: `1:${seq}`, cid: `1:${a.id}`, seq, id: a.id, who, epoch: 1, time, chain, box: a.box, out: "" });
      home = { ...home, seq, time, chain };
      told();
    },
    putPart: a => {
      parts.set(a.id, { id: a.id, epoch: a.epoch, box: a.box });
    },
    commitSnapshot: a => {
      home = { ...home, snap: a.seq, manifest: a.manifest, snapEpoch: 1, rules: a.rules };
      told();
    },
    ping: () => {},
    reportSync: () => {},
  };
  const answers: Record<string, (a: any) => unknown> = {
    sealedChanges: a => log.slice(Number(a.after)),
    sealedParts: a => (a.ids as string[]).flatMap(id => parts.get(id) ?? []),
  };
  const all = (of: Record<string, (a: any) => unknown>) =>
    new Proxy(
      {},
      {
        get: (_, name: string) => async (a: unknown) => {
          if (!of[name]) throw Object.assign(new Error(NOT_HERE), { name: "SenderError" });
          return of[name](a);
        },
      },
    );
  return {
    who,
    conn: {
      db: new Proxy({}, { get: (_, t: string) => ({ iter: () => (home && rows[t]?.()) || [] }) }),
      reducers: all(calls),
      procedures: all(answers),
      disconnect: () => {},
    },
  };
}

// ---- what is in it

const DAY = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** On the list: how many, of what, a note, and the price at each of the two stores, in cents. */
const ITEMS: [number, string, string, string, number, number][] = [
  [6, "", "Bananas", "", 29, 35],
  [3, "", "Avocados", "ripe", 99, 125],
  [1, "", "Baby spinach", "", 349, 399],
  [1, "", "Cherry tomatoes", "", 299, 329],
  [2, "lb", "Chicken thighs", "", 349, 379],
  [1, "", "Whole milk", "", 389, 369],
  [1, "", "Greek yogurt", "plain", 549, 599],
  [1, "", "Sourdough bread", "", 499, 450],
  [1, "", "Olive oil", "", 1099, 1199],
  [1, "", "Coffee beans", "", 1249, 1399],
];
const RECIPES: { name: string; servings: string; tags: string; ingredients: string; steps: string; notes?: string }[] =
  [
    {
      name: "Lemon Chicken with Potatoes",
      servings: "4 servings",
      tags: "Dinner, Family Favorites",
      ingredients:
        "2 lb chicken thighs\n1 1/2 lb small potatoes, halved\n2 lemons\n4 cloves garlic, minced\n3 tbsp olive oil\n1 tsp dried oregano\nSalt and pepper",
      steps:
        "Heat the oven to 425°F.\nToss the potatoes with half of the oil and a pinch of salt on a large sheet pan.\nMix the juice of one lemon with the garlic, oregano and the rest of the oil. Coat the chicken.\nSet the chicken on the potatoes. Slice the other lemon and add it to the pan.\nRoast for 40 to 45 minutes, until the chicken reaches 175°F.",
      notes: "Leftovers are good in a salad.",
    },
    {
      name: "Black Bean Tacos",
      servings: "4 servings",
      tags: "Dinner, Quick",
      ingredients: "2 cans black beans\n8 corn tortillas\n1 avocado\n1 lime\n1 cup salsa",
      steps:
        "Drain the beans and warm them with half of the salsa.\nHeat the tortillas in a dry pan.\nFill them with beans, sliced avocado and the rest of the salsa. Squeeze the lime over the top.",
    },
    {
      name: "Tomato Soup",
      servings: "6 servings",
      tags: "Lunch, Soups",
      ingredients: "2 cans whole tomatoes\n1 onion, chopped\n2 tbsp butter\n2 cups vegetable broth\n1/2 cup cream",
      steps:
        "Cook the onion in the butter until soft, about 8 minutes.\nAdd the tomatoes and broth. Simmer for 20 minutes.\nBlend until smooth, then stir in the cream.",
    },
    {
      name: "Vegetable Fried Rice",
      servings: "4 servings",
      tags: "Dinner, Quick",
      ingredients:
        "3 cups cooked rice\n2 eggs\n1 cup frozen peas\n2 carrots, diced\n3 tbsp soy sauce\n1 tbsp vegetable oil",
      steps:
        "Fry the carrots in the oil for 4 minutes. Add the peas.\nPush the vegetables aside and scramble the eggs in the pan.\nAdd the rice and soy sauce. Stir until everything is hot.",
    },
    {
      name: "Spinach and Feta Omelet",
      servings: "2 servings",
      tags: "Breakfast, Quick",
      ingredients: "4 eggs\n2 cups baby spinach\n1/2 cup feta cheese\n1 tbsp butter",
      steps:
        "Cook the spinach in the butter until it wilts.\nPour in the beaten eggs. Cook until almost set.\nAdd the feta and fold.",
    },
    {
      name: "Banana Oat Pancakes",
      servings: "3 servings",
      tags: "Breakfast, Family Favorites",
      ingredients: "2 bananas\n2 eggs\n1 cup rolled oats\n1/2 cup milk\n1 tsp cinnamon",
      steps:
        "Blend everything until smooth.\nCook small pancakes in a lightly oiled pan, about 2 minutes on each side.",
    },
    {
      name: "Overnight Oats",
      servings: "2 servings",
      tags: "Breakfast",
      ingredients: "1 cup rolled oats\n1 cup milk\n1/2 cup Greek yogurt\n1 tbsp honey",
      steps: "Stir everything together in a jar.\nChill overnight.",
    },
  ];
const MEALS: [number, string][] = [
  [0, "Lemon Chicken with Potatoes"],
  [1, "Black Bean Tacos"],
  [2, "Tomato Soup"],
  [3, "Vegetable Fried Rice"],
  [4, "Leftovers"],
  [5, "Pizza night"],
  [6, "Banana Oat Pancakes"],
];

/** Filled as a person would, through the app's own changes. */
export function fill(
  app: Pick<typeof S, "addItem" | "addList" | "addStore" | "setStorePrice" | "putOffer" | "putRecipe" | "putMeal">,
  listUid: string,
  /** Meat is weighed and priced by the kilo, and not by the pound. */ metric = false,
) {
  const a = app.addStore("Green Market"),
    b = app.addStore("Corner Grocer");
  for (const [qty, unit, name, note, at, bt] of ITEMS) {
    const meat = unit === "lb";
    app.addItem(listUid, name, meat && metric ? 1 : qty, note, meat && metric ? "kg" : unit);
    for (const [store, cents] of [
      [a, at],
      [b, bt],
    ] as const)
      if (meat)
        app.putOffer({
          name,
          storeUid: store,
          product: "",
          url: "",
          cents: metric ? cents * 2 + 51 : cents, // 7.49 a kilo, 3.49 a pound
          sizeQty: 1,
          sizeUnit: metric ? "kg" : "lb",
          source: "receipt",
        });
      else app.setStorePrice(name, store, cents);
  }
  const other = app.addList("Hardware store");
  for (const n of ["Light bulbs", "Picture hooks"]) app.addItem(other, n, 1, "");
  const uid = new Map(RECIPES.map(r => [r.name, app.putRecipe({ source: "", notes: "", ...r })]));
  // The seven days before as well, for whoever looks back.
  for (const [n, text] of MEALS)
    for (const day of [n - 7, n]) app.putMeal({ day: DAY(day), recipeUid: uid.get(text), text });
}
