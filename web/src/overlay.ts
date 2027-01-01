// The outbox's changes applied on top of the server's rows, the way the server will apply them (server/src),
// so a change shows at once. Pure, for the unit test.
import { kindOfSite, siteOf } from "../../shared/stores.ts";
import { alike, atOdds } from "../../shared/letters.ts";
import { keyOf } from "./parse.ts";
import { isWeight, unitPrice, type Pack } from "../../shared/sizes.ts";
import {
  addLine,
  addQty,
  joins,
  lastMeasured,
  lineTotal,
  priceFits,
  sameOnList,
  sizeOf,
  together,
} from "../../shared/totals.ts";
import { guessSection } from "../../shared/sections.ts";
import { sameCode, sameProduct, sizesAgree } from "../../shared/same-product.ts";

export type Item = {
  uid: string;
  listUid: string;
  key: string;
  name: string;
  qty: number;
  note: string;
  checked: boolean;
  addedBy: string;
  askedAt: number;
  askedBy: string;
  addedAt: number;
  checkAt: number;
  sectionUid: string;
  boughtAt: string;
  price: number;
  unit: string;
  /** The recipes it is on the list for, each with its ingredient. */ recipes?: ForRecipe[];
};
/** said: only the item's note says so, in words, as items added before 2026-12-24 do. */
export type ForRecipe = { uid: string; name: string; line: string; said?: boolean };
export type List = {
  uid: string;
  name: string;
  position: number;
  storeUid: string;
  /** The members it is shared with. None: everyone. */ accounts?: string[];
};
export type Known = { name: string; count: number; lastAt: number; sectionUid: string };
export type Member = { identityHex: string; name: string };
export type Household = { name: string; code: string; id?: string }; // id: absent in a copy saved before 2026-12-22
export type Store = {
  uid: string;
  name: string;
  kind: string;
  /** Its website's domain and search page, when it is no built-in kind (shared/stores.ts). */ site?: string;
  search?: string;
  /** What its prices are in, when picked for it. */ currency?: string;
  position: number;
  sectionOrder: string[];
  uses: number;
};
export type Section = { uid: string; name: string; position: number; /** The picture picked for it. */ icon?: string };
export type Option = { uid: string; key: string; storeUid: string; product: string; url: string };
/**
 * A store without the item is kept as a link there with this for its product, so that everything that keeps and sends
 * links does so with this too. A real link there takes its place. shown() has them apart, as notAt.
 */
export const NOT_SOLD = "Not sold here";
export type Price = { key: string; storeUid: string; price: number; at: number };
/** An offer: what an item costs at a store now, as a product and package size when known. -1 and 0 mean unknown. */
export type StorePrice = {
  uid: string;
  key: string;
  storeUid: string;
  price: number;
  at: number;
  product: string;
  url: string;
  sizeQty: number;
  sizeUnit: string;
  code?: string;
  source?: string;
  /** Several in it, with a measure: the size above is the whole package's. */ pack?: Pack | null;
};

/**
 * The offer to show for an item, from those given: the lowest price, or the best value (lowest price per ounce or per
 * item). Best value compares offers with a known size in the measure most of them share; without sizes it falls back to
 * the lowest price.
 */
/**
 * currency: what a store's prices are in. Offers in different currencies are not compared: those in home's are, else
 * the first one's.
 */
export function pickOffer(
  all: StorePrice[],
  mode: "lowest" | "value",
  currency?: (storeUid: string) => string,
  home = "",
): { offer: StorePrice; per: ReturnType<typeof unitPrice> } | null {
  let priced = all.filter(o => o.price >= 0);
  if (!priced.length) return null;
  if (currency) {
    const c = priced.some(o => currency(o.storeUid) === home) ? home : currency(priced[0].storeUid);
    priced = priced.filter(o => currency(o.storeUid) === c);
  }
  const withPer = priced.map(o => ({
    offer: o,
    per: unitPrice(o.price, o.sizeQty > 0 ? { qty: o.sizeQty, unit: o.sizeUnit } : null),
  }));
  if (mode === "value") {
    const sized = withPer.filter(x => x.per);
    // A pack counts both ways: by its measure, and by the piece beside offers that only say how many.
    // Weights and volumes are not compared with each other either: those more offers have.
    const some = sized.filter(x => x.per!.family === "oz"),
      poured = some.filter(x => x.per!.volume),
      weighed = some.filter(x => isWeight(x.offer.sizeUnit)),
      less = poured.length >= weighed.length ? weighed : poured;
    const oz = poured.length && weighed.length ? some.filter(x => !less.includes(x)) : some,
      each = sized.flatMap(x =>
        x.per!.family === "each"
          ? [x]
          : x.offer.pack
            ? [{ ...x, per: { family: "each" as const, cents: x.offer.price / x.offer.pack.count } }]
            : [],
      );
    const pool = oz.length >= each.length ? oz : each;
    if (pool.length) return pool.sort((a, b) => a.per!.cents - b.per!.cents)[0];
  }
  return withPer.sort((a, b) => a.offer.price - b.offer.price)[0];
}
/** A recipe in the household's recipe box. Ingredients and steps are one per line. */
export type Recipe = {
  uid: string;
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
  at: number;
  addedBy: string;
  addedAt: number;
  /**
   * Its text is not on this phone yet, or is an older one: never written back (editing it would erase the real text).
   */
  partial?: boolean;
};
/** A recipe's text, kept on the phone apart from the lists and fetched once for each change (at). */
export type RecipeText = { uid: string; at: number; ingredients: string; steps: string; notes: string };
/** A planned meal: a recipe (recipeUid) or words alone, on a day (YYYY-MM-DD). */
export type Meal = {
  uid: string;
  day: string;
  recipeUid: string;
  text: string;
  at: number;
  addedBy: string;
  addedAt: number;
};
/** The household's currency and measures. */
export type Region = { currency: string; measures: "us" | "metric" };
/** When an item was last bought, where ('' unknown) and for how much (-1 unknown). */
export type LastBought = { key: string; at: number; storeUid: string; price: number };
/** A person in the household: an account, with its role and how many phones it has. */
export type Person = {
  accountId: string;
  name: string;
  owner: boolean;
  joinedAt: number;
  phones: number;
  /** The last day a phone of theirs was here, as days since 1970; 0: not known. */ day?: number;
  /** When they made themselves an admin; 0: they did not. */ claimedAt?: number;
};
/** This phone's account: its phones, and when its recovery code was made (0: none). */
export type Account = {
  accountId: string;
  recoveryAt: number;
  phones: { identityHex: string; label: string; addedAt: number }[];
};
/** deleteAt: 0 unless an owner is deleting the household. */
export type HouseholdState = {
  joinOff: boolean;
  /** The join code works until then; 0: there is none. */ codeUntil: number;
  deleteAt: number;
  deleteBy: string;
  /** After how many days without anyone opening the app the server deletes it. Unknown: not said. */ goesAfter?: number;
};
export type Snapshot = {
  household: Household | null;
  members: Member[];
  lists: List[];
  items: Item[];
  known: Known[];
  stores: Store[];
  sections: Section[];
  options: Option[];
  prices: Price[];
  storePrices: StorePrice[];
  /** The stores said not to have an item. */ notAt?: Option[];
  recipes?: Recipe[];
  meals?: Meal[];
  lastBought?: LastBought[];
  also?: Also[];
  /** What bought lines came to. */ paid?: Paid[];
  /** Printed words a receipt taught, and the item each is. */ printed?: { text: string; name: string }[];
  /** Receipts confirmed before. */ receipts?: { print: string; at: number; by: string }[];
  region?: Region;
  /** The secret in the calendar link; '' for none. */ calendar?: string;
  people?: Person[];
  account?: Account | null;
  home?: HouseholdState;
};
/**
 * A waiting change. household and identity: where and by whom it was made (absent in changes from before 2026-12-22).
 */
export type Op = { reducer: string; args: Record<string, unknown>; household?: string; identity?: string };
const n = (v: unknown) => (typeof v === "bigint" ? Number(v) : Number(v ?? 0));
const str = (v: unknown) => String(v ?? "");

/**
 * What a bought line came to, by its item (server: item_paid). total -1: worked out from the item's price, which is for
 * this size.
 */
export type Paid = {
  itemUid: string;
  total: number;
  discount: number;
  qty: number;
  unit: string;
  sizeQty: number;
  sizeUnit: string;
  currency: string;
};
const UNPAID = { total: -1, discount: 0, qty: 0, unit: "" };
/** Another name for an item. key and target as names are compared. */
export type Also = { key: string; name: string; target: string };
/** The item a name stands for, and the name said when it is another one for it. */
export function called(
  also: Also[] | undefined,
  known: { name: string }[],
  name: string,
): { name: string; key: string; said: string } {
  const key = keyOf(name),
    a = also?.find(x => x.key === key);
  return a
    ? {
        name: known.find(k => keyOf(k.name) === a.target)?.name ?? a.target,
        key: a.target,
        said: name.replace(/\s+/g, " ").trim(),
      }
    : { name, key, said: "" };
}
/**
 * A name as the household spells it, where it has it already: "İncir" for "incir", which the rules would take for
 * another item. They can't see it themselves, as they go by the same plain comparison on every device.
 */
export function asSpelled(
  d: { known: { name: string }[]; items: { name: string }[]; also?: Also[] },
  name: string,
): string {
  const key = keyOf(name),
    names = namesOf(d);
  if (names.some(n => keyOf(n) === key)) return name;
  const like = keyOf(alike(name));
  return names.find(n => keyOf(alike(n)) === like && !atOdds(n, name)) ?? name;
}
/** Every name the household has for something to buy. */
export const namesOf = (d: { known: { name: string }[]; items: { name: string }[]; also?: Also[] }): string[] => [
  ...new Set([...d.known.map(k => k.name), ...d.items.map(x => x.name), ...(d.also ?? []).map(a => a.name)]),
];
/** The name said, in the note, so whoever shops knows which. */
export const noting = (said: string, note: string) =>
  !said || note.toLowerCase().includes(said.toLowerCase()) ? note : (note ? `${note}, ${said}` : said).slice(0, 200);

const withRecipe = (list: ForRecipe[] = [], r: ForRecipe): ForRecipe[] =>
  list.some(x => x.uid === r.uid)
    ? list.map(x => (x.uid === r.uid ? { ...r, line: addLine(r.line, x.line) } : x))
    : [...list, r];
/**
 * Items added from a recipe before there were links say it in their note: "Stew: 2 leeks; Soup ×2: 1 leek". Where that
 * names a recipe of the box, the item shows it as one, and the note is what a person wrote. A linked recipe goes by the
 * name it has now.
 */
export function fromNotes(items: Item[], recipes: { uid: string; name: string }[] = []): Item[] {
  if (!recipes.length || !items.some(x => x.recipes?.length || x.note.includes(": "))) return items;
  const now = new Map(recipes.map(r => [r.uid, r.name]));
  items = items.map(x =>
    x.recipes?.some(r => now.has(r.uid) && now.get(r.uid) !== r.name)
      ? { ...x, recipes: x.recipes.map(r => ({ ...r, name: now.get(r.uid) ?? r.name })) }
      : x,
  );
  const box = recipes.map(r => ({ uid: r.uid, name: r.name.replace(/\s+/g, " ").trim() })).filter(r => r.name);
  return items.map(x => {
    if (!x.note.includes(": ")) return x;
    const found: { at: number; end: number; r: { uid: string; name: string } }[] = [];
    for (const r of box)
      for (let i = x.note.indexOf(r.name); i >= 0; i = x.note.indexOf(r.name, i + 1)) {
        const head = /^(?: ×\d+)?: /.exec(x.note.slice(i + r.name.length));
        if (head && (i === 0 || /[;,] $/.test(x.note.slice(0, i))))
          found.push({ at: i, end: i + r.name.length + head[0].length, r });
      }
    const heads = found
      .sort((a, b) => a.at - b.at || b.end - a.end)
      .filter((f, i, all) => !all.slice(0, i).some(p => f.at < p.end));
    if (!heads.length) return x;
    const bare = (s: string) => s.replace(/[;,]?\s*$/, "");
    let list = x.recipes ?? [];
    heads.forEach((h, i) => {
      const line = bare(x.note.slice(h.end, heads[i + 1]?.at));
      if (line) list = withRecipe(list, { ...h.r, line, said: true });
    });
    return { ...x, note: bare(x.note.slice(0, heads[0].at)), recipes: list };
  });
}

/** Apply the outbox's changes on top of the rows, the way the server will. */
export function applyOps(base: Snapshot, ops: Op[], identityHex: string): Snapshot {
  const items = base.items.map(x => ({ ...x }));
  let lists = base.lists.map(l => ({ ...l }));
  let stores = base.stores.map(s => ({ ...s }));
  const sections = base.sections.map(s => ({ ...s }));
  let options = base.options.map(o => ({ ...o }));
  let storePrices = (base.storePrices ?? []).map(p => ({ ...p }));
  let recipes = (base.recipes ?? []).map(r => ({ ...r }));
  let meals = (base.meals ?? []).map(m => ({ ...m }));
  const putStorePrice = (key: string, storeUid: string, price: number, at: number) => {
    const uid = `${storeUid}|${key}`,
      old = storePrices.find(p => p.uid === uid);
    if (old && old.at > at) return;
    storePrices = storePrices.filter(p => p !== old);
    if (price >= 0)
      storePrices.push({ product: "", url: "", sizeQty: 0, sizeUnit: "", ...old, uid, key, storeUid, price, at });
  };
  const offersAt = (key: string, storeUid: string) => storePrices.filter(p => p.key === key && p.storeUid === storeUid);
  const known = base.known.map(k => ({ ...k }));
  let lastBought = base.lastBought ?? [],
    also = base.also ?? [];
  let printed = base.printed ?? [];
  const paid = new Map((base.paid ?? []).map(p => [p.itemUid, p])),
    putPaid = (uid: string, change: Partial<Paid>) =>
      paid.set(uid, { itemUid: uid, ...UNPAID, sizeQty: 0, sizeUnit: "", currency: "", ...paid.get(uid), ...change });
  const alias = new Map<string, string>();
  const me = base.members.find(m => m.identityHex === identityHex)?.name ?? "";
  const withMe = (accounts: string[]) => [...new Set([...(base.account ? [base.account.accountId] : []), ...accounts])];
  const find = (uid: string) => items.find(x => x.uid === (alias.get(uid) ?? uid));
  /** As on the server: part of the same item there, where nothing is lost by it. */
  const joinThere = (x: Item, at: number) => {
    const j = joins(items, x);
    if (!j) return "";
    const { into, qty, unit } = j;
    Object.assign(into, { qty, unit, note: noting(x.note, into.note), askedAt: at, askedBy: x.askedBy });
    for (const r of x.recipes ?? []) into.recipes = withRecipe(into.recipes, r);
    items.splice(items.indexOf(x), 1);
    return into.uid;
  };
  const sectionFor = (name: string) => {
    const k = known.find(x => keyOf(x.name) === keyOf(name));
    if (k?.sectionUid && sections.some(s => s.uid === k.sectionUid)) return k.sectionUid;
    const g = guessSection(name);
    return sections.find(s => s.name === g)?.uid ?? "";
  };
  for (const { reducer, args: a } of ops) {
    const at = n(a.clientAt);
    if (reducer === "addItem" || reducer === "addItemWithUnit") {
      if (items.some(x => x.uid === a.itemUid)) continue; // the server has it already: its answer is on the way
      const c = called(also, known, str(a.name)),
        key = c.key;
      const same = sameOnList(
          items.filter(x => x.listUid === a.listUid),
          key,
          str(a.unit ?? "").trim(),
        ),
        bought = !!same?.checked;
      if (same) {
        alias.set(str(a.itemUid), same.uid);
        // As on the server: same unit adds up, a new amount in another unit replaces it, a bare re-add keeps the unit.
        const u = str(a.unit ?? "").trim();
        if (same.checked) {
          same.checked = false;
          same.qty = n(a.qty);
          same.unit = u;
          same.checkAt = at;
          same.boughtAt = "";
          same.price = -1;
          paid.delete(same.uid);
          same.recipes = [];
          same.askedAt = at;
          same.askedBy = me;
        } else if (u === same.unit) {
          same.qty = addQty(same.qty, n(a.qty));
          same.askedAt = at;
          same.askedBy = me;
        } else if (u) {
          Object.assign(same, together(same, { qty: n(a.qty), unit: u }) ?? { qty: n(a.qty), unit: u });
          same.askedAt = at;
          same.askedBy = me;
        }
        same.note = c.said
          ? bought
            ? noting(c.said, str(a.note))
            : noting(c.said, same.note)
          : bought
            ? str(a.note) || same.note
            : noting(str(a.note), same.note);
      } else if (lists.some(l => l.uid === a.listUid)) {
        items.push({
          uid: str(a.itemUid),
          listUid: str(a.listUid),
          key,
          name: c.name,
          qty: n(a.qty),
          note: noting(c.said, str(a.note)),
          checked: false,
          addedBy: me,
          addedAt: at,
          askedAt: at,
          askedBy: me,
          checkAt: at,
          sectionUid: sectionFor(c.name),
          boughtAt: "",
          price: -1,
          unit: str(a.unit ?? "").trim(),
        });
      }
    } else if (reducer === "checkItem" || reducer === "checkItemAt") {
      const x = find(str(a.itemUid));
      if (x) {
        const from = x.boughtAt;
        x.checked = Boolean(a.checked);
        x.checkAt = at;
        x.boughtAt = x.checked ? str(a.storeUid ?? "") : "";
        // As on the server: the last store's own price does not go along.
        const last =
            reducer === "checkItemAt" && from && from !== x.boughtAt && x.price >= 0
              ? offersAt(x.key, from).filter(o => o.price >= 0)
              : [],
          dropped = last.length === 1 && last[0]!.price === x.price;
        if (dropped) x.price = -1;
        const priced = x.boughtAt && x.price < 0 ? offersAt(x.key, x.boughtAt).filter(o => o.price >= 0) : [];
        if (
          priced.length === 1 &&
          !lastMeasured(
            priced[0],
            storePrices.filter(o => o.key === x.key),
            x.unit,
          )
        ) {
          x.price = priced[0].price;
          const s = sizeOf(priced[0], x.unit);
          putPaid(x.uid, { ...UNPAID, sizeQty: s.qty, sizeUnit: s.unit });
        } else if (dropped || (!x.checked && paid.has(x.uid)))
          putPaid(x.uid, dropped ? { ...UNPAID, sizeQty: 0, sizeUnit: "" } : UNPAID);
      }
    } else if (reducer === "editItem" || reducer === "editItemFields") {
      const x = find(str(a.itemUid)),
        f = reducer === "editItem" ? 7 : n(a.fields);
      if (x) {
        const c = called(also, known, str(a.name));
        if (f & 1) {
          x.name = c.name;
          x.key = c.key;
        }
        if (f & 2) x.qty = n(a.qty);
        if (f & 4) x.note = str(a.note);
        if (f & 1) x.note = noting(c.said, x.note);
      }
    } else if (reducer === "linkRecipes") {
      for (const l of (a.links ?? []) as { itemUid: string; recipeUid: string; name: string; line: string }[]) {
        const x = find(l.itemUid);
        if (x)
          x.recipes = l.line
            ? withRecipe(x.recipes, { uid: l.recipeUid, name: l.name, line: l.line })
            : (x.recipes ?? []).filter(r => r.uid !== l.recipeUid);
      }
    } else if (reducer === "moveItem") {
      const x = find(str(a.itemUid));
      if (x && x.listUid !== a.listUid && lists.some(l => l.uid === a.listUid)) {
        x.listUid = str(a.listUid);
        if (!x.checked) Object.assign(x, { askedAt: at, askedBy: me });
        joinThere(x, at);
      }
    } else if (reducer === "restoreItem") {
      if (items.some(x => x.uid === a.itemUid) || !lists.some(l => l.uid === a.listUid)) continue;
      const c = called(also, known, str(a.name)),
        x: Item = {
          uid: str(a.itemUid),
          listUid: str(a.listUid),
          key: c.key,
          name: c.name,
          qty: n(a.qty),
          note: noting(c.said, str(a.note)),
          checked: !!a.checked,
          addedBy: me,
          addedAt: at,
          askedAt: at,
          askedBy: me,
          checkAt: a.checked ? Math.min(at, n(a.checkAt)) : at,
          sectionUid: str(a.sectionUid),
          boughtAt: str(a.boughtAt),
          price: n(a.price),
          unit: str(a.unit).trim(),
        };
      items.push(x);
      if (n(a.total) >= 0 || n(a.sizeQty) > 0 || a.currency)
        putPaid(x.uid, {
          total: n(a.total),
          discount: n(a.discount),
          qty: n(a.paidQty),
          unit: str(a.paidUnit),
          sizeQty: n(a.sizeQty),
          sizeUnit: str(a.sizeUnit),
          currency: str(a.currency),
        });
      const into = joinThere(x, at);
      if (into) alias.set(x.uid, into);
    } else if (reducer === "deleteItem") {
      const x = find(str(a.itemUid));
      if (x) items.splice(items.indexOf(x), 1);
    } else if (reducer === "setKnownSection") {
      const key = keyOf(str(a.name));
      for (const k of known) if (keyOf(k.name) === key) k.sectionUid = str(a.sectionUid);
      for (const x of items) if (x.key === key) x.sectionUid = str(a.sectionUid);
    } else if (reducer === "setOfferPack") {
      storePrices = storePrices.map(p =>
        p.uid === a.offerUid
          ? {
              ...p,
              pack:
                n(a.count) > 1
                  ? { count: n(a.count), how: str(a.how) === "total" ? "total" : "each", sure: !!a.sure }
                  : null,
            }
          : p,
      );
    } else if (reducer === "setAlso" && !a.on) {
      also = also.filter(x => !(x.key === keyOf(str(a.also)) && x.target === called(also, known, str(a.name)).key));
    } else if (reducer === "renameKnown" || reducer === "setAlso") {
      // As the server does it, near enough until its rows arrive: everything kept by the old name goes to the new one.
      // Another name stays, as a product of its own at each store and in the note.
      const joined = reducer === "setAlso",
        said = str(joined ? a.also : "")
          .replace(/\s+/g, " ")
          .trim(),
        from = keyOf(joined ? said : str(a.from));
      const c = called(joined ? also : also.filter(x => x.target !== from), known, str(joined ? a.name : a.to)),
        name = c.name.replace(/\s+/g, " ").trim(),
        to = c.key;
      if (joined && from === to) continue;
      also = also.filter(x => x.key !== (joined ? from : to)).map(x => (x.target === from ? { ...x, target: to } : x));
      if (joined) {
        also.push({ key: from, name: said, target: to });
        storePrices = storePrices.map(p =>
          p.key === from
            ? {
                ...p,
                product: p.product || said,
                uid: p.uid === `${p.storeUid}|${from}` ? `${str(a.changeId).slice(0, 56)}-${p.storeUid}` : p.uid,
              }
            : p,
        );
        for (const x of [...items])
          if (x.key === from) {
            const same = items.find(y => y.listUid === x.listUid && y.key === to && y.checked === x.checked);
            x.note = noting(said, x.note);
            if (same) {
              if (x.unit === same.unit) same.qty = addQty(same.qty, x.qty);
              same.note = noting(x.note, same.note);
              for (const r of x.recipes ?? []) same.recipes = withRecipe(same.recipes, r);
              alias.set(x.uid, same.uid);
              items.splice(items.indexOf(x), 1);
            }
          }
      }
      const old = known.find(k => keyOf(k.name) === from),
        there = from === to ? undefined : known.find(k => keyOf(k.name) === to);
      if (!name || (!old && !joined)) continue;
      if (!old) {
        /* it was never an item of its own */
      } else if (there) {
        there.count += old.count;
        there.lastAt = Math.max(there.lastAt, old.lastAt);
        known.splice(known.indexOf(old), 1);
      } else old.name = name;
      const linked = new Set(options.filter(o => o.key === to).map(o => o.storeUid));
      if (from !== to) {
        options = options
          .filter(o => o.key !== from || !linked.has(o.storeUid))
          .map(o => (o.key === from ? { ...o, key: to } : o));
        storePrices = storePrices
          .filter(p => !(p.uid === `${p.storeUid}|${from}` && storePrices.some(q => q.uid === `${p.storeUid}|${to}`)))
          .map(p =>
            p.key === from
              ? { ...p, key: to, uid: p.uid === `${p.storeUid}|${from}` ? `${p.storeUid}|${to}` : p.uid }
              : p,
          );
        lastBought = lastBought.map(p => (p.key === from ? { ...p, key: to } : p));
      }
      for (const x of items)
        if (x.key === from) {
          x.name = name;
          x.key = to;
        }
    } else if (reducer === "forgetItem") {
      const i = known.findIndex(k => keyOf(k.name) === keyOf(str(a.name)));
      if (i >= 0) known.splice(i, 1);
    } else if (reducer === "clearChecked") {
      for (let i = items.length - 1; i >= 0; i--)
        if (items[i].listUid === a.listUid && items[i].checked) items.splice(i, 1);
    } else if (reducer === "addList" || reducer === "addListFor") {
      if (!lists.some(l => l.uid === a.listUid))
        lists.push({
          uid: str(a.listUid),
          name: str(a.name),
          position: Math.max(-1, ...lists.map(l => l.position)) + 1,
          storeUid: "",
          ...(reducer === "addListFor" ? { accounts: withMe(a.accounts as string[]) } : {}),
        });
    } else if (reducer === "shareList") {
      const l = lists.find(l => l.uid === a.listUid);
      if (l && (a.everyone || l.accounts || lists.filter(x => !x.accounts).length > 1))
        l.accounts = a.everyone ? undefined : withMe(a.accounts as string[]);
    } else if (reducer === "renameList") {
      lists = lists.map(l => (l.uid === a.listUid ? { ...l, name: str(a.name) } : l));
    } else if (reducer === "deleteList") {
      const gone = lists.find(l => l.uid === a.listUid);
      if (gone && (gone.accounts || lists.filter(l => !l.accounts).length > 1)) {
        lists = lists.filter(l => l.uid !== a.listUid);
        for (let i = items.length - 1; i >= 0; i--) if (items[i].listUid === a.listUid) items.splice(i, 1);
      }
    } else if (reducer === "setListStore") {
      lists = lists.map(l => (l.uid === a.listUid ? { ...l, storeUid: str(a.storeUid) } : l));
    } else if (reducer === "setSection") {
      const x = find(str(a.itemUid));
      if (x) {
        x.sectionUid = str(a.sectionUid);
        const k = known.find(k => keyOf(k.name) === x.key);
        if (k) k.sectionUid = x.sectionUid;
      }
    } else if (reducer === "setUnit") {
      const x = find(str(a.itemUid));
      if (x) x.unit = str(a.unit).trim();
    } else if (reducer === "setPrice") {
      const x = find(str(a.itemUid));
      if (x) {
        x.price = n(a.cents);
        const offers = x.checked && x.boughtAt && x.price >= 0 ? offersAt(x.key, x.boughtAt) : [],
          whole = offers.length === 1 && !priceFits(offers[0], x.price);
        if (paid.has(x.uid)) putPaid(x.uid, whole ? { ...UNPAID, sizeQty: 0, sizeUnit: "" } : UNPAID);
        if (x.checked && x.boughtAt && x.price >= 0 && !whole) {
          if (offers.length === 1) {
            if (offers[0].at <= at) {
              offers[0].price = x.price;
              offers[0].at = at;
              offers[0].source = "paid";
            }
          } else if (!offers.length) putStorePrice(x.key, x.boughtAt, x.price, at);
        }
      }
    } else if (reducer === "learnReceipt") {
      const m = new Map(printed.map(p => [p.text, p.name]));
      for (const p of a.pairs as { text: string; name: string }[]) m.set(p.text, p.name);
      printed = [...m].map(([text, name]) => ({ text, name }));
    } else if (reducer === "setPaid") {
      const x = find(str(a.itemUid));
      if (x)
        putPaid(x.uid, {
          total: n(a.total),
          discount: n(a.discount),
          qty: Number(a.qty) || 0,
          unit: str(a.unit),
          ...(a.currency ? { currency: str(a.currency) } : {}),
        });
    } else if (reducer === "putOffer" || reducer === "putOfferFrom") {
      const uid = str(a.offerUid),
        old = storePrices.find(p => p.uid === uid);
      if (!old || old.at <= at) {
        storePrices = storePrices.filter(p => p !== old);
        storePrices.push({
          uid,
          key: keyOf(str(a.name)),
          storeUid: str(a.storeUid),
          price: n(a.cents),
          at,
          product: str(a.product).trim(),
          url: str(a.url).trim(),
          sizeQty: Number(a.sizeQty) || 0,
          sizeUnit: str(a.sizeUnit).trim(),
          code: old?.code,
          source: a.source === undefined ? old?.source : str(a.source),
          pack:
            old && old.sizeQty === (Number(a.sizeQty) || 0) && old.sizeUnit === str(a.sizeUnit).trim()
              ? old.pack
              : null,
        });
      }
    } else if (reducer === "setOfferCode") {
      storePrices = storePrices.map(p => (p.uid === a.offerUid ? { ...p, code: str(a.code) } : p));
    } else if (reducer === "removeOffer") {
      storePrices = storePrices.filter(p => p.uid !== a.offerUid);
    } else if (reducer === "setStorePrice") {
      putStorePrice(keyOf(str(a.name)), str(a.storeUid), n(a.cents), at);
    } else if (reducer === "addSection") {
      if (!sections.some(s => s.uid === a.sectionUid))
        sections.push({ uid: str(a.sectionUid), name: str(a.name), position: sections.length });
    } else if (reducer === "setSectionIcon") {
      const s = sections.find(s => s.uid === a.sectionUid);
      if (s) s.icon = str(a.icon);
    } else if (reducer === "setSectionOrder") {
      let order: string[] = [];
      try {
        order = JSON.parse(str(a.order));
      } catch {
        /* the server refuses it too */
      }
      if (!a.storeUid)
        order.forEach((u, i) => {
          const s = sections.find(s => s.uid === u);
          if (s) s.position = i;
        });
      else
        stores = stores.map(s =>
          s.uid === a.storeUid ? { ...s, sectionOrder: order.filter(u => sections.some(x => x.uid === u)) } : s,
        );
    } else if (reducer === "setStoreOrder") {
      let order: string[] = [];
      try {
        order = JSON.parse(str(a.order));
      } catch {
        /* the server refuses it too */
      }
      const listed = order.filter(u => stores.some(s => s.uid === u));
      const rest = [...stores]
        .sort((x, y) => x.position - y.position)
        .map(s => s.uid)
        .filter(u => !listed.includes(u));
      const all = [...listed, ...rest];
      stores = stores.map(s => ({ ...s, position: all.indexOf(s.uid) }));
    } else if (reducer === "addStore") {
      if (!stores.some(s => s.uid === a.storeUid))
        stores.push({
          uid: str(a.storeUid),
          name: str(a.name),
          kind: str(a.kind),
          position: stores.reduce((m, s) => Math.max(m, s.position + 1), 0),
          sectionOrder: [],
          uses: 0,
        });
    } else if (reducer === "setStoreSite") {
      const st = stores.find(x => x.uid === a.storeUid),
        site = siteOf(str(a.site));
      if (st) {
        st.kind = site ? kindOfSite(site) : "other";
        st.site = st.kind === "other" ? site : "";
        st.search = st.kind === "other" ? str(a.search) : "";
        st.currency = str(a.currency);
      }
    } else if (reducer === "renameStore") {
      stores = stores.map(s => (s.uid === a.storeUid ? { ...s, name: str(a.name) } : s));
    } else if (reducer === "removeStore") {
      stores = stores.filter(s => s.uid !== a.storeUid);
      options = options.filter(o => o.storeUid !== a.storeUid);
      storePrices = storePrices.filter(p => p.storeUid !== a.storeUid);
      lists = lists.map(l => (l.storeUid === a.storeUid ? { ...l, storeUid: "" } : l));
    } else if (reducer === "linkOption") {
      const key = keyOf(str(a.name));
      options = options.filter(o => !(o.key === key && o.storeUid === a.storeUid));
      options.push({ uid: str(a.optionUid), key, storeUid: str(a.storeUid), product: str(a.product), url: str(a.url) });
    } else if (reducer === "unlinkOption") {
      options = options.filter(o => o.uid !== a.optionUid);
    } else if (reducer === "putRecipe" || reducer === "putRecipes") {
      const where = new Map(recipes.map((r, i) => [r.uid, i])); // an import is thousands: looked up, not searched
      recipes = [...recipes];
      for (const b of reducer === "putRecipes" ? (a.recipes as Record<string, unknown>[]) : [a]) {
        const i = where.get(str(b.recipeUid)),
          old = i === undefined ? undefined : recipes[i];
        if (old && old.at > at) continue;
        const row = {
          uid: str(b.recipeUid),
          name: str(b.name).trim(),
          source: str(b.source),
          servings: str(b.servings),
          ingredients: str(b.ingredients),
          steps: str(b.steps),
          notes: str(b.notes),
          tags: str(b.tags),
          at,
          addedBy: old?.addedBy ?? me,
          addedAt: old?.addedAt ?? at,
        };
        if (i !== undefined) recipes[i] = row;
        else where.set(row.uid, recipes.push(row) - 1);
      }
    } else if (reducer === "deleteRecipe") {
      recipes = recipes.filter(r => r.uid !== a.recipeUid);
    } else if (reducer === "putMeal") {
      const old = meals.find(m => m.uid === a.mealUid);
      if (old && old.at > at) continue;
      const row = {
        uid: str(a.mealUid),
        day: str(a.day),
        recipeUid: str(a.recipeUid),
        text: str(a.text).trim(),
        at,
        addedBy: old?.addedBy ?? me,
        addedAt: old?.addedAt ?? at,
      };
      meals = old ? meals.map(m => (m === old ? row : m)) : [...meals, row];
    } else if (reducer === "deleteMeal") {
      meals = meals.filter(m => m.uid !== a.mealUid);
    }
  }
  return {
    ...base,
    items,
    lists,
    stores,
    sections,
    options,
    known,
    lastBought,
    also,
    printed,
    paid: [...paid.values()],
    storePrices,
    recipes,
    meals,
  };
}

/** Sections in walking order: the store's own order first (when it has one), then the rest in the household's order. */
export function walkingOrder(sections: Section[], store: Store | undefined): Section[] {
  const byPos = [...sections].sort((a, b) => a.position - b.position);
  if (!store?.sectionOrder.length) return byPos;
  const first = store.sectionOrder.map(u => byPos.find(s => s.uid === u)).filter((s): s is Section => !!s);
  return [...first, ...byPos.filter(s => !first.includes(s))];
}

/** Items under their sections, in walking order, each section's in the order they were added. */
export function inSections(items: Item[], sections: Section[], store: Store | undefined) {
  const order = walkingOrder(sections, store),
    groups = order.map(sec => ({ sec, items: items.filter(x => x.sectionUid === sec.uid) }));
  const loose = items.filter(x => !order.some(sec => sec.uid === x.sectionUid));
  const other = groups.find(g => g.sec.name === "Other");
  if (other) other.items.push(...loose);
  else if (loose.length) groups.push({ sec: { uid: "", name: "Other", position: 999 }, items: loose });
  for (const g of groups) g.items.sort((a, b) => a.addedAt - b.addedAt);
  return groups;
}

/**
 * What a store filter makes of the items. here: with a product at that store, or with no product anywhere. others: for
 * other stores. The rest that store is said not to have.
 */
export function forStore(items: Item[], ix: Pick<Lookup, "options" | "notAt">, storeUid: string) {
  if (!storeUid) return { here: items, others: [] };
  const sold = items.filter(x => !ix.notAt.has(`${x.key}|${storeUid}`)),
    isHere = (x: Item) => {
      const mine = ix.options.get(x.key) ?? [];
      return mine.length === 0 || mine.some(o => o.storeUid === storeUid);
    };
  return { here: sold.filter(isHere), others: sold.filter(x => !isHere(x)) };
}
/**
 * How many items each store would show that are still to get. 0 for one that none of them has a product or a price at:
 * what can be bought anywhere is no reason to go there.
 */
export function leftAt(items: Item[], ix: Pick<Lookup, "options" | "offers" | "notAt">, storeUids: string[]) {
  const open = items.filter(x => !x.checked);
  return new Map(
    storeUids.map(uid => {
      const { here } = forStore(open, ix, uid),
        own = here.some(x => [ix.options, ix.offers].some(of => of.get(x.key)?.some(o => o.storeUid === uid)));
      return [uid, own ? here.length : 0];
    }),
  );
}

export function groupBy<T>(xs: T[], key: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const g = m.get(k);
    if (g) g.push(x);
    else m.set(k, [x]);
  }
  return m;
}
/**
 * The household's product links, offers and paid prices by item key, built once per change to them rather than searched
 * for every row (206 times faster at 500 items and 10,000 prices). lastPaid is the newest
 * price per item and store.
 */
export type Lookup = {
  options: Map<string, Option[]>;
  offers: Map<string, StorePrice[]>;
  lastPaid: Map<string, Price>;
  /** "key|storeUid" of every store said not to have an item. Its prices are left out of offers. */ notAt: Set<string>;
};
export function lookup(d: Pick<Snapshot, "options" | "storePrices" | "prices" | "notAt">): Lookup {
  const { options, storePrices: offers, prices } = d,
    notAt = new Set((d.notAt ?? []).map(o => `${o.key}|${o.storeUid}`));
  const lastPaid = new Map<string, Price>();
  for (const p of prices) {
    const k = `${p.key}|${p.storeUid}`,
      o = lastPaid.get(k);
    if (!o || p.at > o.at) lastPaid.set(k, p);
  }
  return {
    options: groupBy(options, o => o.key),
    offers: groupBy(
      offers.filter(p => !notAt.has(`${p.key}|${p.storeUid}`)),
      p => p.key,
    ),
    lastPaid,
    notAt,
  };
}

/**
 * About what a line comes to, in cents, or null when nobody knows (never 0). What was paid for it wins; else the item's
 * own price, which is for one (paid says which size), times how much is wanted; else the chosen offer's, the same way
 * (shared/totals.ts).
 */
export function estimate(x: Item, offer?: StorePrice, paid?: Paid): number | null {
  if (x.checked && paid && paid.total >= 0) return paid.total;
  if (x.price >= 0)
    return lineTotal(
      x.price,
      x,
      paid && paid.sizeQty > 0
        ? { qty: paid.sizeQty, unit: paid.sizeUnit }
        : offer && offer.price === x.price
          ? sizeOf(offer, x.unit)
          : null,
    );
  return !offer || offer.price < 0 ? null : lineTotal(offer.price, x, sizeOf(offer, x.unit));
}

/**
 * The store offer a receipt line is: the same barcode, else the one whose product the printed words are, else the same
 * size, else the store's only offer when nothing tells them apart. null: a new offer (a different size or barcode is a
 * different product, never written over the old one's product and link). "unsure": several offers and nothing to choose by.
 */
/** Whether a size printed on a receipt can be this offer's: the whole package's, each one's, or how many. */
export const sameSize = (o: StorePrice, size: { qty: number; unit: string }) =>
  ["yes", "maybe"].includes(sizesAgree(o, { sizeQty: size.qty, sizeUnit: size.unit }));

/** Whether these printed words are the offer's product. */
export const isProduct = (o: StorePrice, text: string) =>
  !!text && !!o.product && sameProduct(text, o.product, o.sizeQty > 0 ? { qty: o.sizeQty } : null);

export function receiptOffer(
  offers: StorePrice[],
  size: { qty: number; unit: string } | null | undefined,
  code: string,
  text = "",
  store = "",
): StorePrice | null | "unsure" {
  const other = (o: StorePrice) => !!code && !!o.code && !sameCode(o.code, code, store);
  const byCode = code ? offers.find(o => o.code && !other(o)) : undefined;
  if (byCode) return byCode;
  const byWords = offers.filter(o => !other(o) && !(size && o.sizeQty > 0 && !sameSize(o, size)) && isProduct(o, text));
  if (byWords.length === 1) return byWords[0]!;
  const bySize = size ? offers.find(o => sameSize(o, size)) : undefined;
  if (bySize && !other(bySize)) return bySize;
  if (offers.length === 1) {
    const o = offers[0];
    const differs = other(o) || (!!size && o.sizeQty > 0 && !sameSize(o, size));
    return differs ? null : o;
  }
  if (offers.length > 1 && !size && !code) return "unsure";
  return null;
}
