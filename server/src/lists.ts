// Lists, their items, and what the household remembers of them.
import { MAX_QTY, addLine, joins, lastMeasured, priceFits, sameOnList, sizeOf, together } from "../../shared/totals.ts";
import { SenderError, t } from "spacetimedb/server";
import { CURRENCIES, MAX_PRICE } from "../../shared/money.ts";
import { spacetimedb } from "./tables.ts";
import {
  KEEP_CHANGES_MS,
  MAX_ITEMS,
  MAX_LISTS,
  MAX_NOTE,
  called,
  checkName,
  checkNote,
  checkQty,
  checkUid,
  clampAt,
  currencyAt,
  dropBeside,
  findItem,
  keyOf,
  learn,
  memberOf,
  noting,
  nowMs,
  recordPurchase,
  sectionFor,
  seen,
  tidy,
} from "./common.ts";
import { accountOf, keepFor, moveKept, sharedWith } from "./shares.ts";
import { dropPack, offersAt, putStorePrice } from "./stores.ts";

const RECIPES_EACH = 20;

/** An item is for this recipe as well, or for another of its ingredients. */
function putRecipeLink(ctx: any, row: any, r: { recipeUid: string; name: string; line: string; at: bigint }) {
  const hk = `${row.uid}|${r.recipeUid}`,
    old = ctx.db.itemRecipe.hk.find(hk);
  if (old) ctx.db.itemRecipe.hk.update({ ...old, name: r.name, line: addLine(r.line, old.line) });
  else if ([...ctx.db.itemRecipe.itemUid.filter(row.uid)].length < RECIPES_EACH)
    ctx.db.itemRecipe.insert({
      hk,
      householdId: row.householdId,
      itemUid: row.uid,
      recipeUid: r.recipeUid,
      name: r.name,
      line: r.line,
      at: r.at,
    });
}

/** Change what is known of a line's cost, keeping the rest. */
function putPaid(ctx: any, row: any, change: Record<string, unknown>) {
  const old = ctx.db.itemPaid.itemUid.find(row.uid),
    next = {
      itemUid: row.uid,
      householdId: row.householdId,
      total: -1,
      discount: 0,
      qty: 0,
      unit: "",
      sizeQty: 0,
      sizeUnit: "",
      currency: "",
      by: "",
      at: 0n,
      ...old,
      ...change,
    };
  if (old) ctx.db.itemPaid.itemUid.update(next);
  else ctx.db.itemPaid.insert(next);
}

/** The section a remembered item goes in when it is next added, and where it is on the lists now. */
export const setKnownSection = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string(), sectionUid: t.string() },
  (ctx, { changeId, clientAt, name, sectionUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const sec = ctx.db.section.uid.find(sectionUid),
      key = keyOf(name),
      k = ctx.db.knownItem.hk.find(`${m.householdId}:${key}`);
    if (sectionUid && (!sec || sec.householdId !== m.householdId)) return;
    if (k) ctx.db.knownItem.hk.update({ ...k, sectionUid });
    for (const x of [...ctx.db.item.householdId.filter(m.householdId)])
      if (x.key === key && clientAt >= x.sectionAt) ctx.db.item.uid.update({ ...x, sectionUid, sectionAt: clientAt });
  },
);

/**
 * Rename a remembered item everywhere, from History: its products, prices, purchases and the words receipts use for it
 * go along, and so do lines with that name on the lists. A name the household has already is joined with: its own
 * product at a store, and the newer price, stay.
 */
export const renameKnown = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), from: t.string(), to: t.string() },
  (ctx, { changeId, clientAt, from, to }) => {
    const m = memberOf(ctx),
      id = m.householdId;
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    let name = checkName(to),
      b = keyOf(name);
    const a = keyOf(from),
      old = ctx.db.knownItem.hk.find(`${id}:${a}`),
      other = ctx.db.alsoCalled.hk.find(`${id}:${b}`);
    if (!old) return;
    // Renamed to one of its own other names: that is its name now. To another item's: it joins that item.
    if (other && other.target === a) ctx.db.alsoCalled.hk.delete(other.hk);
    else if (other) {
      const c = called(ctx, id, name);
      name = c.name;
      b = c.key;
    }
    if (a === b) ctx.db.knownItem.hk.update({ ...old, name });
    else moveName(ctx, id, a, b, name);
    for (const x of [...ctx.db.item.householdId.filter(id)])
      if (x.key === a && clientAt >= x.nameAt) ctx.db.item.uid.update({ ...x, name, key: b, nameAt: clientAt });
  },
);

/**
 * Everything kept by the name a goes to b. also: a stays as another name for b, so its price at a store stays too, as a
 * product called by it (Oreos and the store's own cookies are both Cookies, each with its price); renamed, only the
 * newer price does.
 */
function moveName(ctx: any, id: bigint, a: string, b: string, name: string, also?: { name: string; uid: string }) {
  const old = ctx.db.knownItem.hk.find(`${id}:${a}`),
    there = ctx.db.knownItem.hk.find(`${id}:${b}`);
  if (old) {
    ctx.db.knownItem.hk.delete(old.hk);
    if (there)
      ctx.db.knownItem.hk.update({
        ...there,
        name,
        count: there.count + old.count,
        lastAt: there.lastAt > old.lastAt ? there.lastAt : old.lastAt,
        sectionUid: there.sectionUid || old.sectionUid,
      });
    else ctx.db.knownItem.insert({ ...old, hk: `${id}:${b}`, name });
    moveKept(ctx, id, a, b, !!there);
  }
  const linked = new Set(
    [...ctx.db.itemOption.householdId.filter(id)].filter((o: any) => o.key === b).map((o: any) => o.storeUid),
  );
  for (const o of [...ctx.db.itemOption.householdId.filter(id)])
    if (o.key === a) {
      if (linked.has(o.storeUid)) ctx.db.itemOption.uid.delete(o.uid);
      else ctx.db.itemOption.uid.update({ ...o, key: b });
    }
  let n = 0;
  for (const p of [...ctx.db.storePrice.householdId.filter(id)]) {
    if (p.key !== a) continue;
    // The plain price at a store is known by its uid, which has the name in it.
    const isPlain = p.uid === `${p.storeUid}|${a}`;
    if (also) {
      const row = { ...p, key: b, product: p.product || also.name };
      if (!isPlain) {
        ctx.db.storePrice.uid.update(row);
        continue;
      }
      const uid = `${also.uid.slice(0, 56)}-${n++}`;
      ctx.db.storePrice.uid.delete(p.uid);
      ctx.db.storePrice.insert({ ...row, uid });
      movePack(ctx, p.uid, uid);
      continue;
    }
    if (!isPlain) {
      ctx.db.storePrice.uid.update({ ...p, key: b });
      continue;
    }
    const uid = `${p.storeUid}|${b}`,
      same = ctx.db.storePrice.uid.find(uid);
    ctx.db.storePrice.uid.delete(p.uid);
    if (!same) ctx.db.storePrice.insert({ ...p, uid, key: b });
    else if (same.at < p.at) ctx.db.storePrice.uid.update({ ...p, uid, key: b });
    if (!same || same.at < p.at) movePack(ctx, p.uid, uid);
    else dropPack(ctx, p.uid);
  }
  for (const p of [...ctx.db.purchase.householdId.filter(id)])
    if (p.key === a) ctx.db.purchase.id.update({ ...p, key: b, name });
  for (const r of [...ctx.db.receiptName.householdId.filter(id)])
    if (keyOf(r.name) === a) ctx.db.receiptName.hk.update({ ...r, name });
  for (const x of [...ctx.db.alsoCalled.householdId.filter(id)])
    if (x.target === a) {
      if (x.key === b) ctx.db.alsoCalled.hk.delete(x.hk);
      else ctx.db.alsoCalled.hk.update({ ...x, target: b });
    }
}

const movePack = (ctx: any, from: string, to: string) => {
  dropPack(ctx, to);
  const x = ctx.db.offerPack.offerUid.find(from);
  if (x) {
    ctx.db.offerPack.offerUid.delete(from);
    ctx.db.offerPack.insert({ ...x, offerUid: to });
  }
};

const ALSO_EACH = 20;
const ALSO_MAX = 500;

/**
 * Another name for an item, or no longer one. A name that was an item of its own joins this one: its products, prices,
 * purchases and place on the lists come along, with the name in the note. Taken back, the name is apart again from then
 * on; what joined stays.
 */
export const setAlso = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string(), also: t.string(), on: t.bool() },
  (ctx, { changeId, clientAt, name, also, on }) => {
    const m = memberOf(ctx),
      id = m.householdId;
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const said = checkName(also),
      a = keyOf(said),
      c = called(ctx, id, checkName(name)),
      b = c.key,
      hk = `${id}:${a}`,
      was = ctx.db.alsoCalled.hk.find(hk);
    if (!on) {
      if (was && was.target === b && was.at <= clientAt) ctx.db.alsoCalled.hk.delete(hk);
      return;
    }
    if (a === b) return;
    if (!was) {
      const all = [...ctx.db.alsoCalled.householdId.filter(id)];
      if (all.filter((x: any) => x.target === b).length >= ALSO_EACH)
        throw new SenderError(`an item has at most ${ALSO_EACH} other names`);
      if (all.length >= ALSO_MAX) throw new SenderError(`a household keeps at most ${ALSO_MAX} other names`);
    }
    const k = ctx.db.knownItem.hk.find(`${id}:${b}`);
    if (!k) learn(ctx, id, c.name, nowMs(ctx));
    const main = k?.name ?? c.name;
    if (!was) moveName(ctx, id, a, b, main, { name: said, uid: changeId });
    const row = { hk, householdId: id, key: a, name: said, target: b, at: clientAt };
    if (was) ctx.db.alsoCalled.hk.update(row);
    else ctx.db.alsoCalled.insert(row);
    for (const x of [...ctx.db.item.householdId.filter(id)]) {
      if (x.key !== a) continue;
      const same = [...ctx.db.item.listUid.filter(x.listUid)].find((y: any) => y.key === b && y.checked === x.checked);
      if (!same) {
        ctx.db.item.uid.update({ ...x, name: main, key: b, note: noting(said, x.note) });
        continue;
      }
      ctx.db.item.uid.update({
        ...same,
        qty: x.unit === same.unit ? Math.min(MAX_QTY, same.qty + x.qty) : same.qty,
        note: noting(said, noting(x.note, same.note)),
      });
      // Two bought lines made one: what was paid for both, if both are known.
      const pa = ctx.db.itemPaid.itemUid.find(x.uid),
        pb = ctx.db.itemPaid.itemUid.find(same.uid);
      if (pa || pb)
        putPaid(
          ctx,
          same,
          pa && pb && pa.total >= 0 && pb.total >= 0
            ? {
                total: pa.total + pb.total,
                discount: pa.discount + pb.discount,
                qty: pa.unit === pb.unit && pa.qty > 0 && pb.qty > 0 ? pa.qty + pb.qty : 0,
              }
            : { total: -1, qty: 0 },
        );
      for (const r of [...ctx.db.itemRecipe.itemUid.filter(x.uid)]) putRecipeLink(ctx, same, r);
      dropBeside(ctx, x.uid);
      ctx.db.item.uid.delete(x.uid);
      ctx.db.itemAlias.insert({ uid: x.uid, target: same.uid });
    }
  },
);

/**
 * Take a name out of the household's memory (a typing mistake): no longer suggested, nor in History. Purchases stay.
 */
export const forgetItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string() },
  (ctx, { changeId, clientAt, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const hk = `${m.householdId}:${keyOf(name)}`,
      k = ctx.db.knownItem.hk.find(hk);
    if (!k || k.lastAt > clientAt) return; // entered again since: kept
    ctx.db.knownItem.hk.delete(hk);
    ctx.db.keptFor.hk.delete(`${m.householdId}:k:${keyOf(name)}`);
    for (const x of [...ctx.db.alsoCalled.householdId.filter(m.householdId)])
      if (x.target === keyOf(name)) ctx.db.alsoCalled.hk.delete(x.hk);
  },
);

function addListCore(ctx: any, householdId: bigint, clientAt: bigint, listUid: string, name: string): boolean {
  checkUid(listUid);
  const n = tidy(name);
  if (!n || n.length > 40) throw new SenderError("a list name is 1 to 40 characters");
  if (ctx.db.list.uid.find(listUid)) return false;
  const lists = [...ctx.db.list.householdId.filter(householdId)];
  if (lists.length >= MAX_LISTS) throw new SenderError(`a household keeps at most ${MAX_LISTS} lists`);
  ctx.db.list.insert({
    uid: listUid,
    householdId,
    name: n,
    position: Math.max(-1, ...lists.map((l: any) => l.position)) + 1, // one before it may be gone
    nameAt: clientAt,
    storeUid: "",
    storeAt: 0n,
  });
  return true;
}

export const addList = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), name: t.string() },
  (ctx, { changeId, clientAt, listUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    addListCore(ctx, m.householdId, clientAt, listUid, name);
  },
);

/** The list is for these people of the household, and whoever says so. */
function shareWith(ctx: any, householdId: bigint, listUid: string, accounts: string[]) {
  const here = (a: string) =>
    ctx.onPhone
      ? !!ctx.db.person.account.find(a)
      : /^\d{1,20}$/.test(a) &&
        [...ctx.db.membership.accountId.filter(BigInt(a))].some((x: any) => x.householdId === householdId);
  for (const s of [...ctx.db.listShare.listUid.filter(listUid)]) ctx.db.listShare.hk.delete(s.hk);
  for (const account of new Set([accountOf(ctx), ...accounts.filter(here)]))
    ctx.db.listShare.insert({ hk: `${listUid}|${account}`, householdId, listUid, account });
}

/** A new list for some of the household. In one change, so the others never see it. */
export const addListFor = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    name: t.string(),
    accounts: t.array(t.string()),
  },
  (ctx, { changeId, clientAt, listUid, name, accounts }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (addListCore(ctx, m.householdId, clientAt, listUid, name)) shareWith(ctx, m.householdId, listUid, accounts);
  },
);

/** The household's lists that are everyone's. One always stays. */
const openLists = (ctx: any, householdId: bigint) =>
  [...ctx.db.list.householdId.filter(householdId)].filter((l: any) => !sharedWith(ctx, l.uid).length);

/** Who a list is shared with: everyone, those who join later as well, or these. */
export const shareList = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    everyone: t.bool(),
    accounts: t.array(t.string()),
  },
  (ctx, { changeId, clientAt, listUid, everyone, accounts }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid),
      now = sharedWith(ctx, listUid);
    if (!l || l.householdId !== m.householdId) return;
    if (now.length && !now.includes(accountOf(ctx))) return; // taken off it meanwhile
    if (everyone) for (const s of [...ctx.db.listShare.listUid.filter(listUid)]) ctx.db.listShare.hk.delete(s.hk);
    else {
      if (!now.length && openLists(ctx, m.householdId).length < 2) return;
      shareWith(ctx, m.householdId, listUid, accounts);
    }
    for (const x of [...ctx.db.item.listUid.filter(listUid)]) keepFor(ctx, m.householdId, `k:${x.key}`, listUid, false);
  },
);

export const renameList = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), name: t.string() },
  (ctx, { changeId, clientAt, listUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a list name is 1 to 40 characters");
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId || clientAt < l.nameAt) return;
    ctx.db.list.uid.update({ ...l, name: n, nameAt: clientAt });
  },
);

/**
 * Delete a list and what is on it. What was bought stays in the purchases, as when the list is cleared. The last list
 * stays, whichever of two devices asked first.
 */
export const deleteList = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string() },
  (ctx, { changeId, clientAt, listUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId) return;
    const shares = [...ctx.db.listShare.listUid.filter(listUid)];
    if (!shares.length && openLists(ctx, m.householdId).length < 2) return;
    for (const x of [...ctx.db.item.listUid.filter(listUid)]) {
      if (x.checked) recordPurchase(ctx, x);
      else dropBeside(ctx, x.uid);
      ctx.db.item.uid.delete(x.uid);
    }
    for (const s of shares) ctx.db.listShare.hk.delete(s.hk);
    ctx.db.list.uid.delete(listUid);
  },
);

/** The store a list is usually shopped at, or '' for none. */
export const setListStore = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), storeUid: t.string() },
  (ctx, { changeId, clientAt, listUid, storeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId || clientAt < l.storeAt) return;
    const st = ctx.db.store.uid.find(storeUid);
    if (storeUid && (!st || st.householdId !== m.householdId)) return;
    ctx.db.list.uid.update({ ...l, storeUid, storeAt: clientAt });
  },
);

/**
 * Add an item, or add to the same item already on the list. Amounts that can be one add up ("2 lb" and "1 lb", "1 L" and
 * "500 mL": totals.ts). A new amount that can't be added replaces the old one, being the newer intent; a bare re-add of
 * an item with a unit keeps it. One bought already comes back with this amount. The new uid then names the item there.
 */
function addItemCore(
  ctx: any,
  m: any,
  clientAt: bigint,
  listUid: string,
  itemUid: string,
  name: string,
  qty: number,
  note: string,
  unit: string,
) {
  checkUid(itemUid);
  const c = called(ctx, m.householdId, checkName(name)),
    n = c.name,
    key = c.key,
    q = checkQty(qty),
    nt = noting(c.said, checkNote(note)),
    u = tidy(unit);
  if (u.length > 24) throw new SenderError("a unit is at most 24 characters");
  const l = ctx.db.list.uid.find(listUid);
  if (!l || l.householdId !== m.householdId) return; // the list was removed while this phone was offline
  if (ctx.db.item.uid.find(itemUid) || ctx.db.itemAlias.uid.find(itemUid)) return;
  learn(ctx, m.householdId, n, nowMs(ctx), listUid);
  const same: any = sameOnList([...ctx.db.item.listUid.filter(listUid)] as any[], key, u);
  if (same) {
    ctx.db.itemAlias.insert({ uid: itemUid, target: same.uid });
    if (same.checked) recordPurchase(ctx, same);
    let row;
    const asked = { askedAt: clientAt, askedBy: m.name };
    if (same.checked)
      row = {
        ...same,
        ...asked,
        checked: false,
        checkAt: clientAt,
        qty: q,
        qtyAt: clientAt,
        unit: u,
        unitAt: clientAt,
        boughtAt: "",
        price: -1,
        priceAt: clientAt,
      };
    else if (u === same.unit) row = { ...same, ...asked, qty: Math.min(MAX_QTY, same.qty + q), qtyAt: clientAt };
    else if (u) {
      const sum = together(same, { qty: q, unit: u }) ?? { qty: q, unit: u };
      row = { ...same, ...asked, ...sum, qtyAt: clientAt, unitAt: clientAt };
    } else row = { ...same };
    // A bought item asked for by another of its names is wanted as that; one still to buy, as both. Another note joins
    // the one there is ("2%", then "whole"); for one that was bought, the new one is what is meant now.
    const wanted = c.said
      ? same.checked
        ? nt
        : noting(c.said, row.note)
      : same.checked
        ? nt || row.note
        : noting(nt, row.note);
    if (wanted !== row.note) {
      row.note = wanted;
      row.noteAt = clientAt;
    }
    ctx.db.item.uid.update(row);
    return;
  }
  if ([...ctx.db.item.householdId.filter(m.householdId)].length >= MAX_ITEMS)
    throw new SenderError(`a household keeps at most ${MAX_ITEMS} items`);
  ctx.db.item.insert({
    uid: itemUid,
    householdId: m.householdId,
    listUid,
    key,
    name: n,
    qty: q,
    note: nt,
    checked: false,
    addedBy: m.name,
    addedAt: clientAt,
    nameAt: clientAt,
    qtyAt: clientAt,
    noteAt: clientAt,
    checkAt: clientAt,
    sectionUid: sectionFor(ctx, m.householdId, n),
    sectionAt: 0n,
    boughtAt: "",
    price: -1,
    priceAt: 0n,
    unit: u,
    unitAt: u ? clientAt : 0n,
    askedAt: clientAt,
    askedBy: m.name,
  });
}

/** The first version, kept for changes queued on phones before addItemWithUnit existed. */
export const addItem = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
  },
  (ctx, { changeId, clientAt, listUid, itemUid, name, qty, note }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    addItemCore(ctx, m, clientAt, listUid, itemUid, name, qty, note, "");
  },
);

/** Add an item with its unit in one change, so the amount and the unit never arrive apart. */
export const addItemWithUnit = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
    unit: t.string(),
  },
  (ctx, { changeId, clientAt, listUid, itemUid, name, qty, note, unit }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    addItemCore(ctx, m, clientAt, listUid, itemUid, name, qty, note, unit);
  },
);

/**
 * Items added from recipes: which recipe each is for, and the ingredient. An empty ingredient takes the link off. An
 * item that is gone is passed over.
 */
export const linkRecipes = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    links: t.array(
      t.object("RecipeLink", { itemUid: t.string(), recipeUid: t.string(), name: t.string(), line: t.string() }),
    ),
  },
  (ctx, { changeId, clientAt, links }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (links.length > MAX_ITEMS) throw new SenderError(`up to ${MAX_ITEMS} ingredients at a time`);
    for (const l of links) {
      checkUid(l.recipeUid);
      const row = findItem(ctx, m.householdId, l.itemUid),
        name = tidy(l.name).slice(0, 200),
        line = tidy(l.line).slice(0, MAX_NOTE);
      if (!row || !name) continue;
      if (line) putRecipeLink(ctx, row, { recipeUid: l.recipeUid, name, line, at: clientAt });
      else if (ctx.db.itemRecipe.hk.find(`${row.uid}|${l.recipeUid}`))
        ctx.db.itemRecipe.hk.delete(`${row.uid}|${l.recipeUid}`);
    }
  },
);

export const checkItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), checked: t.bool() },
  (ctx, { changeId, clientAt, itemUid, checked }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.checkAt) return;
    ctx.db.item.uid.update({ ...row, checked, checkAt: clientAt });
  },
);

/**
 * Change an item's name, quantity or note. Each field takes the change only if it is newer than that field's last
 * change.
 */
export const editItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), name: t.string(), qty: t.u32(), note: t.string() },
  (ctx, { changeId, clientAt, itemUid, name, qty, note }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const c = called(ctx, m.householdId, checkName(name)),
      n = c.name,
      q = checkQty(qty),
      nt = noting(c.said, checkNote(note));
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row) return;
    const next = { ...row };
    if (clientAt >= row.nameAt && n !== row.name) {
      next.name = n;
      next.key = c.key;
      next.nameAt = clientAt;
    }
    if (clientAt >= row.qtyAt && q !== row.qty) {
      next.qty = q;
      next.qtyAt = clientAt;
    }
    if (clientAt >= row.noteAt && nt !== row.note) {
      next.note = nt;
      next.noteAt = clientAt;
    }
    ctx.db.item.uid.update(next);
    if (next.name !== row.name) learn(ctx, m.householdId, n, nowMs(ctx), row.listUid);
  },
);

/**
 * Change only the fields this phone changed: bit 1 name, 2 quantity, 4 note. Fields left out keep whatever other phones
 * set, so editing a note never puts back a quantity someone else just changed.
 */
export const editItemFields = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
    fields: t.u8(),
  },
  (ctx, { changeId, clientAt, itemUid, name, qty, note, fields }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row) return;
    const next = { ...row };
    if (fields & 1) {
      const c = called(ctx, m.householdId, checkName(name));
      if (clientAt >= row.nameAt && c.name !== row.name) {
        next.name = c.name;
        next.key = c.key;
        next.nameAt = clientAt;
      }
      if (c.said && !(fields & 4)) next.note = noting(c.said, row.note);
    }
    if (fields & 2) {
      const q = checkQty(qty);
      if (clientAt >= row.qtyAt && q !== row.qty) {
        next.qty = q;
        next.qtyAt = clientAt;
      }
    }
    if (fields & 4) {
      const nt = checkNote(note);
      if (clientAt >= row.noteAt && nt !== row.note) {
        next.note = nt;
        next.noteAt = clientAt;
      }
    }
    ctx.db.item.uid.update(next);
    if (next.name !== row.name) learn(ctx, m.householdId, next.name, nowMs(ctx), row.listUid);
  },
);

/** Delete an item. A deletion beats any edit or check-off, so it applies whatever its time. */
export const deleteItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string() },
  (ctx, { changeId, itemUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (row) {
      dropBeside(ctx, row.uid);
      ctx.db.item.uid.delete(row.uid);
    }
  },
);

/** An item just put on a list becomes part of the same one there, where nothing is lost by it. Returns what it is in. */
function joinThere(ctx: any, row: any, at: bigint): string {
  const j = joins([...ctx.db.item.listUid.filter(row.listUid)] as any[], row);
  if (!j) return row.uid;
  const { into, qty, unit } = j,
    note = noting(row.note, into.note);
  for (const r of [...ctx.db.itemRecipe.itemUid.filter(row.uid)]) putRecipeLink(ctx, into, r);
  dropBeside(ctx, row.uid);
  ctx.db.item.uid.delete(row.uid);
  ctx.db.item.uid.update({
    ...into,
    qty,
    qtyAt: at,
    unit,
    unitAt: at,
    ...(note === into.note ? {} : { note, noteAt: at }),
    askedAt: at,
    askedBy: row.askedBy,
  });
  return into.uid;
}

/**
 * Move an item to another list, as it is: bought or not, with its price, receipt and recipes. It stays where it is when
 * the other list is gone. Where it became part of another, a change still on its way to this one does nothing.
 */
export const moveItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), listUid: t.string() },
  (ctx, { changeId, clientAt, itemUid, listUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const old = findItem(ctx, m.householdId, itemUid),
      l = ctx.db.list.uid.find(listUid);
    if (!old || !l || l.householdId !== m.householdId || old.listUid === listUid) return;
    const row = { ...old, listUid, ...(old.checked ? {} : { askedAt: clientAt, askedBy: m.name }) };
    ctx.db.item.uid.update(row);
    keepFor(ctx, m.householdId, `k:${row.key}`, listUid, false);
    joinThere(ctx, row, clientAt);
  },
);

/** Put a removed item back as it was, with what was paid for it. Its recipes follow in linkRecipes. */
export const restoreItem = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    unit: t.string(),
    note: t.string(),
    sectionUid: t.string(),
    checked: t.bool(),
    checkAt: t.f64(),
    boughtAt: t.string(),
    price: t.i32(),
    total: t.i32(),
    discount: t.i32(),
    paidQty: t.f64(),
    paidUnit: t.string(),
    sizeQty: t.f64(),
    sizeUnit: t.string(),
    currency: t.string(),
  },
  (ctx, a) => {
    const m = memberOf(ctx);
    if (seen(ctx, a.changeId)) return;
    const at = clampAt(ctx, a.clientAt);
    if (at === 0n) return;
    checkUid(a.itemUid);
    const c = called(ctx, m.householdId, checkName(a.name)),
      unit = tidy(a.unit),
      paidUnit = tidy(a.paidUnit),
      sizeUnit = tidy(a.sizeUnit);
    if ([unit, paidUnit, sizeUnit].some(u => u.length > 24)) throw new SenderError("a unit is at most 24 characters");
    if (
      ![a.total, a.discount].every(n => Number.isInteger(n) && n >= -1 && n <= MAX_PRICE * 10) ||
      ![a.paidQty, a.sizeQty].every(n => n >= 0 && n <= MAX_QTY) ||
      !(Number.isInteger(a.price) && a.price >= -1 && a.price <= MAX_PRICE) ||
      !(a.checkAt >= 0 && a.checkAt <= Number.MAX_SAFE_INTEGER)
    )
      throw new SenderError("that is not a price");
    if (a.currency && !CURRENCIES.includes(a.currency)) throw new SenderError("an unknown currency");
    const l = ctx.db.list.uid.find(a.listUid);
    if (!l || l.householdId !== m.householdId) return;
    if (ctx.db.item.uid.find(a.itemUid) || ctx.db.itemAlias.uid.find(a.itemUid)) return;
    if ([...ctx.db.item.householdId.filter(m.householdId)].length >= MAX_ITEMS)
      throw new SenderError(`a household keeps at most ${MAX_ITEMS} items`);
    const sec = ctx.db.section.uid.find(a.sectionUid),
      st = ctx.db.store.uid.find(a.boughtAt),
      then = BigInt(Math.trunc(a.checkAt));
    const row = {
      uid: a.itemUid,
      householdId: m.householdId,
      listUid: a.listUid,
      key: c.key,
      name: c.name,
      qty: checkQty(a.qty),
      note: noting(c.said, checkNote(a.note)),
      checked: a.checked,
      addedBy: m.name,
      addedAt: at,
      nameAt: at,
      qtyAt: at,
      noteAt: at,
      checkAt: a.checked && then < at ? then : at,
      sectionUid: sec?.householdId === m.householdId ? a.sectionUid : "",
      sectionAt: at,
      boughtAt: a.checked && st?.householdId === m.householdId ? a.boughtAt : "",
      price: a.price,
      priceAt: at,
      unit,
      unitAt: at,
      askedAt: at,
      askedBy: m.name,
    };
    ctx.db.item.insert(row);
    const { total, discount, paidQty: qty, sizeQty, currency } = a;
    if (total >= 0 || sizeQty > 0 || currency)
      putPaid(ctx, row, {
        ...{ total, discount: Math.max(0, discount), qty, unit: paidUnit, sizeQty, sizeUnit, currency },
        ...{ by: m.name, at },
      });
    const into = joinThere(ctx, row, at);
    if (into !== row.uid) ctx.db.itemAlias.insert({ uid: row.uid, target: into });
  },
);

/**
 * Empty a list's recently bought items, those checked at or before the phone's time. It also tidies up, since it runs
 * on every shopping trip: change IDs older than 30 days, and merge aliases whose item is gone.
 */
export const clearChecked = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string() },
  (ctx, { changeId, clientAt, listUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId) return;
    for (const x of [...ctx.db.item.listUid.filter(listUid)])
      if (x.checked && x.checkAt <= clientAt) {
        recordPurchase(ctx, x);
        ctx.db.item.uid.delete(x.uid);
      }
    // Tidying stays inside this household (it scanned every household's changes): its members' old change IDs by the
    // sender index, then a bounded look at a few hundred others (people who left, phones that never joined). Aliases
    // too: they do not say whose they are, so a bounded look at them each time (all were read).
    const cutoff = BigInt(nowMs(ctx) - KEEP_CHANGES_MS);
    for (const who of [...ctx.db.member.householdId.filter(m.householdId)])
      for (const c of [...ctx.db.appliedChange.sender.filter(who.identity)])
        if (c.at < cutoff) ctx.db.appliedChange.changeId.delete(c.changeId);
    let looked = 0;
    const stale: string[] = [];
    for (const c of ctx.db.appliedChange.iter()) {
      if (++looked > 500) break;
      if (c.at < cutoff) stale.push(c.changeId);
    }
    for (const id of stale) ctx.db.appliedChange.changeId.delete(id);
    let seenAliases = 0;
    const loose: string[] = [];
    for (const a of ctx.db.itemAlias.iter()) {
      if (++seenAliases > 500) break;
      if (!ctx.db.item.uid.find(a.target)) loose.push(a.uid);
    }
    for (const u of loose) ctx.db.itemAlias.uid.delete(u);
  },
);

/** Check an item off (or back on) at a store: '' when no store was picked. */
export const checkItemAt = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), checked: t.bool(), storeUid: t.string() },
  (ctx, { changeId, clientAt, itemUid, checked, storeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.checkAt) return;
    const st = ctx.db.store.uid.find(storeUid);
    const boughtAt = checked && st && st.householdId === m.householdId ? storeUid : "";
    // Bought at a store with a known price and none given yet: that price is what was paid, until someone changes it. A
    // price that is the last store's own does not go along to the list or to another store (milk checked off at
    // Walmart, put back and bought at Aldi was still Walmart's $3.00): that store's offer has it. One typed for the
    // item itself stays, as what it is expected to cost.
    const last =
      row.boughtAt && row.boughtAt !== boughtAt && row.price >= 0
        ? offersAt(ctx, m.householdId, row.boughtAt, row.key).filter((o: any) => o.price >= 0)
        : [];
    const price = last.length === 1 && last[0].price === row.price ? -1 : row.price,
      dropped = price !== row.price;
    // With several offers there, nobody knows which was bought: the price waits for someone to enter it.
    const offers =
      boughtAt && price < 0 ? offersAt(ctx, m.householdId, boughtAt, row.key).filter((o: any) => o.price >= 0) : [];
    // Nor what a package of no known weight costs this time, where a pound of it has a price: the line is reckoned by
    // that until then.
    const near = () => {
      const c = currencyAt(ctx, m.householdId, boughtAt);
      return [...ctx.db.storePrice.householdId.filter(m.householdId)].filter(
        (o: any) => o.key === row.key && currencyAt(ctx, m.householdId, o.storeUid) === c,
      );
    };
    const known =
      offers.length === 1 && !(offers[0].sizeQty === 0 && lastMeasured(offers[0], near(), row.unit)) ? offers[0] : null;
    ctx.db.item.uid.update({
      ...row,
      checked,
      checkAt: clientAt,
      boughtAt,
      ...(known ? { price: known.price, priceAt: clientAt } : dropped ? { price, priceAt: clientAt } : {}),
    });
    // The size that price is for, so three packages are three times it.
    const size = known ? sizeOf(known, row.unit) : null;
    const none = { total: -1, discount: 0, qty: 0, unit: "", ...(dropped ? { sizeQty: 0, sizeUnit: "" } : {}) };
    if (checked)
      putPaid(ctx, row, {
        by: m.name,
        at: clientAt,
        currency: currencyAt(ctx, m.householdId, boughtAt),
        ...(size ? { ...none, sizeQty: size.qty, sizeUnit: size.unit } : dropped ? none : {}),
      });
    // not bought after all: what one costs stays
    else if (ctx.db.itemPaid.itemUid.find(row.uid)) putPaid(ctx, row, none);
  },
);

/** Put an item in a section, and teach the household's memory of that name. */
export const setSection = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), sectionUid: t.string() },
  (ctx, { changeId, clientAt, itemUid, sectionUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const sec = ctx.db.section.uid.find(sectionUid);
    if (sectionUid && (!sec || sec.householdId !== m.householdId)) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.sectionAt) return;
    ctx.db.item.uid.update({ ...row, sectionUid, sectionAt: clientAt });
    const k = ctx.db.knownItem.hk.find(`${m.householdId}:${row.key}`);
    if (k) ctx.db.knownItem.hk.update({ ...k, sectionUid });
  },
);

/** An item's unit or form (lb, can, bag...), or '' for none. */
export const setUnit = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), unit: t.string() },
  (ctx, { changeId, clientAt, itemUid, unit }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const u = tidy(unit);
    if (u.length > 24) throw new SenderError("a unit is at most 24 characters");
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.unitAt) return;
    ctx.db.item.uid.update({ ...row, unit: u, unitAt: clientAt });
  },
);

/** What was paid for a checked item, in cents; -1 clears it. */
export const setPrice = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), cents: t.i32() },
  (ctx, { changeId, clientAt, itemUid, cents }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (!Number.isInteger(cents) || cents < -1 || cents > MAX_PRICE) throw new SenderError("that price is too high");
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.priceAt) return;
    ctx.db.item.uid.update({ ...row, price: cents, priceAt: clientAt });
    const at = row.checked && row.boughtAt && cents >= 0 ? offersAt(ctx, m.householdId, row.boughtAt, row.key) : [],
      whole = at.length === 1 && !priceFits(at[0], cents);
    // A price by hand: the line is worked out from it. One that can't be a pound's is all of it.
    if (ctx.db.itemPaid.itemUid.find(row.uid))
      putPaid(ctx, row, { total: -1, discount: 0, qty: 0, unit: "", ...(whole ? { sizeQty: 0, sizeUnit: "" } : {}) });
    // A price paid at a store is that store's price from now on, when the store has one offer (or none) for the item.
    if (row.checked && row.boughtAt && cents >= 0 && !whole) {
      const offers = at;
      if (offers.length === 1) {
        if (offers[0].at <= clientAt)
          ctx.db.storePrice.uid.update({ ...offers[0], price: cents, at: clientAt, source: "paid" });
      } else if (offers.length === 0) putStorePrice(ctx, m.householdId, row.boughtAt, row.key, cents, clientAt);
    }
  },
);

/**
 * What was paid for a line, all of it, as a receipt says: after discounts, and how much was bought. Sent after
 * setPrice.
 */
export const setPaid = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    itemUid: t.string(),
    total: t.i32(),
    discount: t.i32(),
    qty: t.f64(),
    unit: t.string(),
    currency: t.string(),
  },
  (ctx, { changeId, clientAt, itemUid, total, discount, qty, unit, currency }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const u = tidy(unit);
    if (
      ![total, discount].every(n => Number.isInteger(n) && n >= 0 && n <= MAX_PRICE * 10) ||
      !(qty >= 0 && qty <= MAX_QTY) ||
      u.length > 24
    )
      throw new SenderError("that total is too high");
    if (currency && !CURRENCIES.includes(currency)) throw new SenderError("an unknown currency");
    const row = findItem(ctx, m.householdId, itemUid),
      old = row && ctx.db.itemPaid.itemUid.find(row.uid);
    if (!row || (old && old.at > clientAt)) return;
    putPaid(ctx, row, { total, discount, qty, unit: u, at: clientAt, ...(currency ? { currency } : {}) });
  },
);
