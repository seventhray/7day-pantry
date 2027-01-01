// The server's rows as the screens use them. An encrypted household's come from this device's own state.
import { rowsOf, type Rows } from "../sealed.ts";
import type { DbConnection } from "../module_bindings/index.ts";
import type { ForRecipe, Recipe, Snapshot } from "../overlay.ts";
import { packFrom } from "../../../shared/read-size.ts";
import { type Pack } from "../../../shared/sizes.ts";
import type { Keeper } from "../../../shared/keeper.ts";
import { daysFor } from "../../../shared/unopened.ts";
import { HOME_REGION, app, bump, n, parseOrder } from "./base.ts";
import { withText } from "./recipe-texts.ts";
import { sealedOn, sealedRow } from "./household.ts";

function siteRow(db: Rows, uid: string) {
  const w = [...db.myStoreSites.iter()].find((w: any) => w.storeUid === uid);
  return { site: String(w?.site ?? ""), search: String(w?.search ?? ""), currency: String(w?.currency ?? "") };
}

/** After how many days without anyone opening the app this household goes, as the server counts (shared/unopened.ts). */
function goesAfter(c: DbConnection, people: number) {
  const s = sealedOn(c) && sealedRow(c);
  return s ? daysFor(people, n(s.seq), n(s.bytes)) : undefined;
}

function accountOf(db: Rows) {
  const a = [...db.myAccount.iter()][0];
  return a
    ? {
        accountId: String(a.accountId),
        recoveryAt: n(a.recoveryAt),
        phones: [...db.myDevices.iter()].map((d: any) => ({
          identityHex: d.identity.toHexString(),
          label: d.label,
          addedAt: n(d.addedAt),
        })),
      }
    : null;
}

const lastDays = (c: DbConnection) =>
  new Map(
    [...(c.db as any).myLastDays.iter()].map((x: any) => [
      String(x.accountId),
      { day: x.day as number, claimedAt: n(x.claimedAt) },
    ]),
  );

const recipesOf = (k: Keeper): Recipe[] =>
  k.home.view("my_recipes").map((r: any) => ({
    uid: r.uid,
    name: r.name,
    source: r.source,
    servings: r.servings,
    tags: r.tags,
    at: n(r.at),
    addedBy: r.addedBy,
    addedAt: n(r.addedAt),
    ingredients: r.ingredients,
    steps: r.steps,
    notes: r.notes,
  }));

/** The server's rows as the screen uses them, saved for the next launch. */
export function fromServer(c: DbConnection): Snapshot {
  const db = sealedOn(c) ? rowsOf(app.keeper!, c) : (c.db as unknown as Rows);
  const h = [...db.myHousehold.iter()][0];
  const links = new Map<string, ForRecipe[]>();
  for (const r of [...db.myItemRecipes.iter()].sort(
    (a: any, b: any) => Number(a.at - b.at) || (a.hk < b.hk ? -1 : 1),
  ) as any[])
    links.set(r.itemUid, [...(links.get(r.itemUid) ?? []), { uid: r.recipeUid, name: r.name, line: r.line }]);
  const icons = new Map([...db.mySectionIcons.iter()].map((x: any): [string, string] => [x.sectionUid, x.icon]));
  const packs = new Map(
    [...db.myOfferPacks.iter()].map((x: any): [string, Pack] => [
      x.offerUid,
      { count: x.count, how: x.how === "total" ? "total" : "each", sure: x.sure },
    ]),
  );
  const shares = new Map<string, string[]>();
  for (const s of db.myListShares?.iter() ?? []) shares.set(s.listUid, [...(shares.get(s.listUid) ?? []), s.account]);
  return {
    household: h ? { id: String(h.id), name: h.name, code: h.code } : null,
    members: [...db.myMembers.iter()].map((m: any) => ({ identityHex: m.identity.toHexString(), name: m.name })),
    lists: [...db.myLists.iter()].map((l: any) => ({
      uid: l.uid,
      name: l.name,
      position: l.position,
      storeUid: l.storeUid,
      ...(shares.has(l.uid) ? { accounts: shares.get(l.uid) } : {}),
    })),
    items: [...db.myItems.iter()].map((x: any) => ({
      uid: x.uid,
      listUid: x.listUid,
      key: x.key,
      name: x.name,
      qty: x.qty,
      note: x.note,
      checked: x.checked,
      addedBy: x.addedBy,
      addedAt: n(x.addedAt),
      askedAt: n(x.askedAt ?? 0n) || n(x.addedAt),
      askedBy: x.askedBy || x.addedBy,
      checkAt: n(x.checkAt),
      sectionUid: x.sectionUid,
      boughtAt: x.boughtAt,
      price: x.price,
      unit: x.unit ?? "",
      ...(links.has(x.uid) ? { recipes: links.get(x.uid) } : {}),
    })),
    known: [...db.myKnownItems.iter()].map((k: any) => ({
      name: k.name,
      count: k.count,
      lastAt: n(k.lastAt),
      sectionUid: k.sectionUid,
    })),
    stores: [...db.myStores.iter()].map((x: any) => ({
      uid: x.uid,
      name: x.name,
      kind: x.kind,
      ...siteRow(db, x.uid),
      position: x.position,
      sectionOrder: parseOrder(x.sectionOrder),
      uses: x.uses ?? 0,
    })),
    sections: [...db.mySections.iter()].map((x: any) => ({
      uid: x.uid,
      name: x.name,
      position: x.position,
      ...(icons.has(x.uid) ? { icon: icons.get(x.uid) } : {}),
    })),
    options: [...db.myOptions.iter()].map((o: any) => ({
      uid: o.uid,
      key: o.key,
      storeUid: o.storeUid,
      product: o.product,
      url: o.url,
    })),
    storePrices: [...db.myStorePrices.iter()].map((p: any) => ({
      uid: p.uid,
      key: p.key,
      storeUid: p.storeUid,
      price: p.price,
      at: Number(p.at),
      product: p.product,
      url: p.url,
      sizeQty: p.sizeQty,
      sizeUnit: p.sizeUnit,
      code: p.code ?? "",
      source: p.source ?? "",
      // A size saved before packs were kept is one if its product's name says so: a guess, to be settled.
      pack: packs.get(p.uid) ?? (p.sizeQty > 0 ? packFrom(p.product, { qty: p.sizeQty, unit: p.sizeUnit }) : null),
    })),
    prices: [...db.myPrices.iter()].map((p: any) => ({
      key: p.key,
      storeUid: p.storeUid,
      price: p.price,
      at: n(p.at),
    })),
    calendar: String([...db.myCalendarLink.iter()][0]?.token ?? ""),
    region:
      [...db.myRegion.iter()].map((r: any) => ({
        currency: r.currency,
        measures: r.measures === "metric" ? ("metric" as const) : ("us" as const),
      }))[0] ?? HOME_REGION,
    also: [...db.myAlsoCalled.iter()].map((x: any) => ({ key: x.key, name: x.name, target: x.target })),
    paid: [...db.myPaid.iter()].map((p: any) => ({
      itemUid: p.itemUid,
      total: p.total,
      discount: p.discount,
      qty: p.qty,
      unit: p.unit,
      sizeQty: p.sizeQty,
      sizeUnit: p.sizeUnit,
      currency: p.currency,
    })),
    printed: [...db.myReceiptNames.iter()].map((x: any) => ({ text: x.text, name: x.name })),
    receipts: [...db.myReceipts.iter()].map((x: any) => ({ print: x.print, at: n(x.at), by: x.by })),
    lastBought: [...db.myLastBought.iter()].map((p: any) => ({
      key: p.key,
      at: n(p.at),
      storeUid: p.storeUid,
      price: p.price,
    })),
    people: [...db.myPeople.iter()].map((p: any) => ({
      accountId: String(p.accountId),
      name: p.name,
      owner: p.role === "owner",
      joinedAt: n(p.joinedAt),
      phones: p.phones,
      ...lastDays(c).get(String(p.accountId)),
    })),
    account: accountOf(db),
    home: {
      joinOff: false,
      deleteAt: 0,
      deleteBy: "",
      ...[...db.myHouseholdState.iter()]
        .map((h: any) => ({ joinOff: h.joinOff, deleteAt: n(h.deleteAt), deleteBy: h.deleteBy }))
        .at(0),
      codeUntil: [...db.myCodeMade.iter()].map((c: any) => n(c.at) && n(c.at) + 24 * 3600_000)[0] ?? 0,
      goesAfter: goesAfter(c, [...db.myPeople.iter()].length),
    },
    recipes: sealedOn(c)
      ? recipesOf(app.keeper!)
      : [...db.myRecipeIndex.iter()].map((r: any) =>
          withText({
            uid: r.uid,
            name: r.name,
            source: r.source,
            servings: r.servings,
            tags: r.tags,
            at: n(r.at),
            addedBy: r.addedBy,
            addedAt: n(r.addedAt),
          }),
        ),
    meals: [...(db.myMeals?.iter() ?? [])].map((m: any) => ({
      uid: m.uid,
      day: m.day,
      recipeUid: m.recipeUid,
      text: m.text,
      at: n(m.at),
      addedBy: m.addedBy,
      addedAt: n(m.addedAt),
    })),
  };
}

/** With no connection yet: the saved copy has no recipe texts, and this phone's own state does. */
export function fillRecipes() {
  if (
    app.keeper &&
    !app.serverRead &&
    app.cache.household &&
    app.keeper.home.seq &&
    app.cache.recipes?.some(r => r.partial)
  ) {
    app.cache = { ...app.cache, recipes: recipesOf(app.keeper) };
    bump();
  }
}
