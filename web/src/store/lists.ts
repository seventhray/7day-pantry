// Lists, items, and what the household remembers of them.
import { type ForRecipe, type Item, asSpelled, namesOf } from "../overlay.ts";
import { LIST_KEY, app, bump, n, newId } from "./base.ts";
import { shown } from "./shown.ts";
import { queue } from "./outbox.ts";
import { offerUndo } from "./undo.ts";
import { sectionIn } from "../../../shared/speech.ts";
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
      .call("itemHistory", { key })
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

export const addList = (name: string) => {
  const listUid = newId();
  queue("addList", { listUid, name });
  return listUid;
};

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
  queue("deleteItem", { itemUid: item.uid });
  offerUndo(t("Removed {name}", { name: item.name }), () => {
    putBack(item);
  });
}

/**
 * Put an item back as it was, on a list (its own, or another when moving): name, quantity, note, recipes, section, and
 * bought or not.
 */
function putBack(x: Item, listUid = x.listUid) {
  const itemUid = newId();
  queue("addItemWithUnit", { listUid, itemUid, name: x.name, qty: x.qty, note: x.note, unit: x.unit });
  linkRecipes([{ itemUid, recipes: x.recipes ?? [] }]);
  if (x.sectionUid) queue("setSection", { itemUid, sectionUid: x.sectionUid });
  if (x.checked) queue("checkItemAt", { itemUid, checked: true, storeUid: x.boughtAt });
  if (x.checked && x.price >= 0) queue("setPrice", { itemUid, cents: x.price });
  return itemUid;
}

/** Several items at once, from Select on the list. One Undo puts them all back. */
export function removeItems(items: Item[]) {
  for (const x of items) queue("deleteItem", { itemUid: x.uid });
  offerUndo(
    items.length === 1
      ? t("Removed {name}", { name: items[0].name })
      : many(items.length, "Removed {n} item", "Removed {n} items"),
    () => {
      for (const x of items) putBack(x);
    },
  );
}

export function moveItems(items: Item[], listUid: string, listName: string) {
  // The other list merges a same-named open item into its own, and the moved row's id becomes another name for that
  // item. So Undo never deletes there: an item the list already had goes back to its own quantity and unit; only an
  // item the move brought is taken off (Undo deleted the other list's Milk).
  const there = shown().items.filter(y => y.listUid === listUid && !y.checked);
  const plan = items.map(x => ({ x, had: x.checked ? undefined : there.find(y => y.key === x.key) }));
  const made = plan.map(({ x }) => {
    queue("deleteItem", { itemUid: x.uid });
    return putBack(x, listUid);
  });
  offerUndo(many(items.length, "Moved {n} item to {list}", "Moved {n} items to {list}", { list: listName }), () => {
    plan.forEach(({ x, had }, i) => {
      if (had) {
        editItem(had.uid, had.name, had.qty, had.note, 2 | 4);
        linkRecipes([
          {
            itemUid: had.uid,
            recipes: (x.recipes ?? [])
              .filter(r => !had.recipes?.some(h => h.uid === r.uid))
              .map(r => ({ ...r, line: "" })),
          },
        ]);
        if (had.unit !== x.unit) queue("setUnit", { itemUid: had.uid, unit: had.unit });
      } else queue("deleteItem", { itemUid: made[i] });
      putBack(x);
    });
  });
}

export function checkItems(items: Item[], checked: boolean, storeUid = "") {
  for (const x of items)
    if (x.checked !== checked) queue("checkItemAt", { itemUid: x.uid, checked, storeUid: checked ? storeUid : "" });
}

export function setSections(items: Item[], sectionUid: string) {
  for (const x of items) queue("setSection", { itemUid: x.uid, sectionUid });
}
