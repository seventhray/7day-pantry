// Lists, items, and what the household remembers of them.
import { type ForRecipe, type Item, type List, type Paid, type Snapshot, asSpelled, namesOf } from "../overlay.ts";
import { LIST_KEY, app, bump, n, newId } from "./base.ts";
import { shown } from "./shown.ts";
import { queue } from "./outbox.ts";
import { offerUndo } from "./undo.ts";
import { sectionIn } from "../../../shared/speech.ts";
import { joins } from "../../../shared/totals.ts";
import { keyOf } from "../parse.ts";
import { t, many } from "../words.ts";

export const currentListUid = () => {
  try {
    return localStorage.getItem(LIST_KEY) ?? "";
  } catch {
    return "";
  }
};

export const setCurrentList = (uid: string) => {
  try {
    localStorage.setItem(LIST_KEY, uid);
  } catch {
    /* this visit */
  }
  bump();
};

export const addItem = (listUid: string, typed: string, qty: number, note: string, unit = "") => {
  const itemUid = newId(),
    name = asSpelled(shown(), typed),
    section = newSection(name, unit);
  queue("addItemWithUnit", { listUid, itemUid, name, qty, note, unit });
  if (section) setSection(itemUid, section);
  return itemUid;
};
/**
 * The section for a name the household has never used, by the words of the language in use. The household's rules guess
 * from English words, as they are the same on every device, whatever its language.
 */
function newSection(name: string, unit: string): string {
  const d = shown(),
    key = keyOf(name),
    guess = sectionIn(name);
  if (!guess || namesOf(d).some(k => keyOf(k) === key)) return "";
  const canned = (unit === "can" || unit === "jar") && (guess === "Produce" || guess === "Meat & Seafood");
  return d.sections.find(s => s.name === (canned ? "Pantry" : guess))?.uid ?? "";
}

/**
 * More of an item the list has already, asked for with the +. Its popup is gone by then, so what the item is now is said
 * at the bottom, with Undo.
 */
export function addMore(x: Item, name: string, qty: number, note: string, unit: string, say: (now: Item) => string) {
  addItem(x.listUid, name, qty, note, unit);
  const now = shown().items.find(y => y.uid === x.uid) ?? x;
  offerUndo(say(now), () => {
    editItem(x.uid, x.name, x.qty, x.note, 2 | 4);
    if (now.unit !== x.unit) setUnit(x.uid, x.unit);
  });
}

export const setUnit = (itemUid: string, unit: string) => queue("setUnit", { itemUid, unit });

export const checkItem = (itemUid: string, checked: boolean, storeUid = "") =>
  queue("checkItemAt", { itemUid, checked, storeUid });

/** The recipes items are on the list for, several items in one change. */
export function linkRecipes(links: { itemUid: string; recipes: ForRecipe[] }[]) {
  const all = links.flatMap(l =>
    l.recipes.map(r => ({ itemUid: l.itemUid, recipeUid: r.uid, name: r.name, line: r.line })),
  );
  if (all.length) queue("linkRecipes", { links: all });
}

/** Change an item's name, quantity or note; fields is which of them changed (1 name, 2 quantity, 4 note). */
export const editItem = (itemUid: string, name: string, qty: number, note: string, fields: number) => {
  // Recipes only the old note named are linked now, as the new note doesn't.
  if (fields & 4)
    linkRecipes([
      {
        itemUid,
        recipes:
          shown()
            .items.find(x => x.uid === itemUid)
            ?.recipes?.filter(r => r.said) ?? [],
      },
    ]);
  queue("editItemFields", { itemUid, name, qty, note, fields });
};

export const deleteItem = (itemUid: string) => queue("deleteItem", { itemUid });
export const clearChecked = (listUid: string) => queue("clearChecked", { listUid });

/** A remembered item's section, and its name everywhere: products, prices and purchases go along. */
export const setKnownSection = (name: string, sectionUid: string) => queue("setKnownSection", { name, sectionUid });

export const renameKnown = (from: string, to: string) => queue("renameKnown", { from, to });

/** Another name for an item, or no longer one. */
export const setAlso = (name: string, also: string, on: boolean) => queue("setAlso", { name, also, on });

/** Take a name out of the household's memory. */
export const forgetItem = (name: string) => queue("forgetItem", { name });

export type Bought = { at: number; storeUid: string; price: number; by: string };

/** An item's purchases, newest first; null without a connection. */
export async function itemHistory(key: string): Promise<Bought[] | null> {
  if (app.keeper)
    return app.keeper.home
      .call("itemHistory", { key }, app.keeper.account)
      .map(p => ({ at: n(p.at), storeUid: p.storeUid, price: p.price, by: p.by }));
  if (!app.conn || app.state !== "online") return null;
  try {
    return ((await (app.conn.procedures as any).itemHistory({ key })) as any[]).map(p => ({
      at: n(p.at),
      storeUid: p.storeUid,
      price: p.price,
      by: p.by,
    }));
  } catch {
    return null;
  }
}

/** accounts: the members it is shared with; null: everyone. */
export const addList = (name: string, accounts: string[] | null = null) => {
  const listUid = newId();
  if (accounts) queue("addListFor", { listUid, name, accounts });
  else queue("addList", { listUid, name });
  return listUid;
};
export const shareList = (listUid: string, accounts: string[] | null) =>
  queue("shareList", { listUid, everyone: !accounts, accounts: accounts ?? [] });
/** The household's other members: those a list can be shared with. */
export const othersIn = (d: Pick<Snapshot, "people" | "account">) =>
  d.account ? (d.people ?? []).filter(p => p.accountId !== d.account!.accountId) : [];
/** A list everyone has always stays. */
export const isLastOpen = (lists: List[], l: List) => !l.accounts && lists.filter(x => !x.accounts).length < 2;

export const renameList = (listUid: string, name: string) => queue("renameList", { listUid, name });
export const deleteList = (listUid: string) => queue("deleteList", { listUid });
export const setListStore = (listUid: string, storeUid: string) => queue("setListStore", { listUid, storeUid });
export const setSection = (itemUid: string, sectionUid: string) => queue("setSection", { itemUid, sectionUid });
export const setPrice = (itemUid: string, cents: number) => queue("setPrice", { itemUid, cents });

/**
 * What a receipt says was paid for a line: all of it, after discounts. Sent after setPrice, which is what one costs.
 */
export const setPaid = (
  itemUid: string,
  p: { total: number; discount: number; qty: number; unit: string; currency: string },
) => queue("setPaid", { itemUid, ...p });

/** Remove an item, keeping it for six seconds so it can be put back. */
export function removeItem(item: Item) {
  const paid = paidFor(item);
  queue("deleteItem", { itemUid: item.uid });
  offerUndo(t("Removed {name}", { name: item.name }), () => putBack(item, paid));
}

/** What was paid for an item, to put back with it. */
const paidFor = (x: Item) => shown().paid?.find(p => p.itemUid === x.uid);

/** Put a removed item back as it was: amount, note, recipes, section, bought or not, and what was paid. */
function putBack(x: Item, paid?: Paid) {
  const itemUid = newId();
  queue("restoreItem", {
    listUid: x.listUid,
    itemUid,
    name: x.name,
    qty: x.qty,
    unit: x.unit,
    note: x.note,
    sectionUid: x.sectionUid,
    checked: x.checked,
    checkAt: x.checkAt,
    boughtAt: x.boughtAt,
    price: x.price,
    total: paid?.total ?? -1,
    discount: paid?.discount ?? 0,
    paidQty: paid?.qty ?? 0,
    paidUnit: paid?.unit ?? "",
    sizeQty: paid?.sizeQty ?? 0,
    sizeUnit: paid?.sizeUnit ?? "",
    currency: paid?.currency ?? "",
  });
  linkRecipes([{ itemUid, recipes: x.recipes ?? [] }]);
}

/** Several items at once, from Select on the list. One Undo puts them all back. */
export function removeItems(items: Item[]) {
  const paid = items.map(paidFor);
  for (const x of items) queue("deleteItem", { itemUid: x.uid });
  offerUndo(
    items.length === 1
      ? t("Removed {name}", { name: items[0].name })
      : many(items.length, "Removed {n} item", "Removed {n} items"),
    () => {
      items.forEach((x, i) => putBack(x, paid[i]));
    },
  );
}

export function moveItems(items: Item[], listUid: string, listName: string) {
  // An item keeps its place in everything: it is moved, not removed and added. Only one that becomes part of the same
  // item there is gone, and Undo gives both their own amounts back.
  const plan = items.map(x => {
    const joined = joins(shown().items, { ...x, listUid }),
      paid = paidFor(x);
    queue("moveItem", { itemUid: x.uid, listUid });
    return { x, paid, had: joined?.into, unit: joined?.unit };
  });
  offerUndo(many(items.length, "Moved {n} item to {list}", "Moved {n} items to {list}", { list: listName }), () => {
    for (const { x, paid, had, unit } of plan) {
      if (!had) {
        queue("moveItem", { itemUid: x.uid, listUid: x.listUid });
        continue;
      }
      editItem(had.uid, had.name, had.qty, had.note, 2 | 4);
      if (had.unit !== unit) queue("setUnit", { itemUid: had.uid, unit: had.unit });
      linkRecipes([
        {
          itemUid: had.uid,
          recipes: (x.recipes ?? [])
            .filter(r => !had.recipes?.some(h => h.uid === r.uid))
            .map(r => ({ ...r, line: "" })),
        },
      ]);
      // Not there as part of the other after all, where another device changed that one first: then it is still itself.
      queue("deleteItem", { itemUid: x.uid });
      putBack(x, paid);
    }
  });
}

export function checkItems(items: Item[], checked: boolean, storeUid = "") {
  for (const x of items)
    if (x.checked !== checked) queue("checkItemAt", { itemUid: x.uid, checked, storeUid: checked ? storeUid : "" });
}

export function setSections(items: Item[], sectionUid: string) {
  for (const x of items) queue("setSection", { itemUid: x.uid, sectionUid });
}
