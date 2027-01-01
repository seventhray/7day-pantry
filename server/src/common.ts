// What the rules share: limits, checks, who is asking, and the outbox contract (index.ts).
import { SenderError } from "spacetimedb/server";
import { MAX_QTY, lineTotal } from "../../shared/totals.ts";
import { guessSection } from "../../shared/sections.ts";
import { storeCurrency } from "../../shared/money.ts";
import { domainOf } from "../../shared/stores.ts";
import { keepFor } from "./shares.ts";

const MAX_NAME = 80;
export const MAX_NOTE = 200;
export const MAX_LISTS = 20;
export const MAX_ITEMS = 500;
export const KEEP_CHANGES_MS = 30 * 24 * 3600 * 1000;
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const nowMs = (ctx: any) => Number(ctx.timestamp.microsSinceUnixEpoch / 1000n);

export const tidy = (s: string) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();

export const keyOf = (s: string) => tidy(s).toLowerCase();

/** This phone's row, for what is the same in every household. */
export function hereOf(ctx: any) {
  const m = ctx.db.member.identity.find(ctx.sender);
  if (!m) throw new SenderError("this device is not in a household yet");
  return m;
}

/**
 * This phone's row, for a change in words. An encrypted household takes none, and neither does one that is moving over.
 * The words of the error matter: apps from before keep a change and try again when it has "connect" in it, and drop it
 * otherwise.
 */
export function memberOf(ctx: any) {
  const m = hereOf(ctx);
  if (ctx.db.sealedHome.householdId.find(m.householdId))
    throw new SenderError("connect again with the newest version: close the app and open it");
  if (isMoving(ctx, m.householdId))
    throw new SenderError("connect again in a moment: the household is being encrypted");
  return m;
}

export const isMoving = (ctx: any, householdId: bigint) =>
  (ctx.db.moving.householdId.find(householdId)?.until ?? 0n) > BigInt(nowMs(ctx));

export function checkUid(uid: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(uid)) throw new SenderError("a bad item or list ID");
}

export function checkName(name: string) {
  const n = tidy(name);
  if (!n) throw new SenderError("an item needs a name");
  if (n.length > MAX_NAME) throw new SenderError(`a name is at most ${MAX_NAME} characters`);
  return n;
}

export function checkQty(qty: number) {
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new SenderError(`a quantity is 1 to ${MAX_QTY}`);
  return qty;
}

export function checkNote(note: string) {
  const n = tidy(note);
  if (n.length > MAX_NOTE) throw new SenderError(`a note is at most ${MAX_NOTE} characters`);
  return n;
}

/** True when this change was applied before. Otherwise it is recorded as applied now. */
/**
 * A change's time, trusted only as far as the server's clock allows: a phone whose clock runs fast cannot win every
 * later conflict, so its time is held to at most a minute past the server's. A change older than the server keeps
 * change IDs for (it waited offline for weeks) is dropped: its ID may already have been forgotten, so applying it could
 * apply it twice. Returns 0n for a dropped change. On a phone of an encrypted household nothing is dropped: the log
 * itself knows what was applied (shared/home.ts), and a change that waited for months still counts by its own time.
 */
export function clampAt(ctx: any, clientAt: bigint): bigint {
  const now = BigInt(nowMs(ctx));
  if (!ctx.onPhone && clientAt < now - BigInt(KEEP_CHANGES_MS - 2 * 24 * 3600 * 1000)) return 0n;
  return clientAt > now + 60_000n ? now + 60_000n : clientAt;
}

export function seen(ctx: any, changeId: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(changeId)) throw new SenderError("a bad change ID");
  if (ctx.onPhone) return false; // the log's own list settled that
  if (ctx.db.appliedChange.changeId.find(changeId)) return true;
  ctx.db.appliedChange.insert({ changeId, sender: ctx.sender, at: BigInt(nowMs(ctx)) });
  return false;
}

/** The household's item for a uid, following a merge, or undefined when it is gone. */
export function findItem(ctx: any, householdId: bigint, uid: string) {
  const alias = ctx.db.itemAlias.uid.find(uid);
  const row = ctx.db.item.uid.find(alias ? alias.target : uid);
  return row && row.householdId === householdId ? row : undefined;
}

/** The item a name stands for, and the name said when it is another one for it. */
export function called(ctx: any, householdId: bigint, name: string): { name: string; key: string; said: string } {
  const key = keyOf(name),
    a = ctx.db.alsoCalled.hk.find(`${householdId}:${key}`);
  return a
    ? { name: ctx.db.knownItem.hk.find(`${householdId}:${a.target}`)?.name ?? a.target, key: a.target, said: name }
    : { name, key, said: "" };
}

/** The name said, in the note, so whoever shops knows which: "Oreos", then what the note said already. */
export const noting = (said: string, note: string) =>
  !said || note.toLowerCase().includes(said.toLowerCase())
    ? note
    : (note ? `${note}, ${said}` : said).slice(0, MAX_NOTE);

/** listUid: the list it was asked for on. */
export function learn(ctx: any, householdId: bigint, name: string, at: number, listUid = "") {
  const hk = `${householdId}:${keyOf(name)}`;
  const k = ctx.db.knownItem.hk.find(hk);
  if (k) ctx.db.knownItem.hk.update({ ...k, name, count: k.count + 1, lastAt: BigInt(at) });
  else ctx.db.knownItem.insert({ hk, householdId, name, count: 1, lastAt: BigInt(at), sectionUid: "" });
  keepFor(ctx, householdId, `k:${keyOf(name)}`, listUid, !k);
}

/** The section a new item goes in: the one the household last put it in, else a guess from its name. */
export function sectionFor(ctx: any, householdId: bigint, name: string) {
  const k = ctx.db.knownItem.hk.find(`${householdId}:${keyOf(name)}`);
  if (k?.sectionUid && ctx.db.section.uid.find(k.sectionUid)) return k.sectionUid;
  const guess = guessSection(name);
  if (!guess) return "";
  return [...ctx.db.section.householdId.filter(householdId)].find((x: any) => x.name === guess)?.uid ?? "";
}

/** What is kept beside a line goes with it: what it came to, and the recipes it was for. */
export const dropBeside = (ctx: any, itemUid: string) => {
  if (ctx.db.itemPaid.itemUid.find(itemUid)) ctx.db.itemPaid.itemUid.delete(itemUid);
  for (const r of [...ctx.db.itemRecipe.itemUid.filter(itemUid)]) ctx.db.itemRecipe.hk.delete(r.hk);
};

/** What prices at a store are in: its own currency, else its website's country's, else the household's. */
export function currencyAt(ctx: any, householdId: bigint, storeUid: string): string {
  const st = storeUid ? ctx.db.store.uid.find(storeUid) : null,
    web = st ? ctx.db.storeSite.storeUid.find(storeUid) : null;
  return storeCurrency(
    web?.currency ?? "",
    st ? domainOf({ kind: st.kind, site: web?.site ?? "" }) : "",
    ctx.db.householdRegion.householdId.find(householdId)?.currency ?? "",
  );
}

/** A checked item becomes a purchase record before it leaves recently bought. */
export function recordPurchase(ctx: any, row: any) {
  const p = ctx.db.purchase.insert({
    id: 0n,
    householdId: row.householdId,
    key: row.key,
    name: row.name,
    storeUid: row.boughtAt,
    price: row.price,
    at: row.checkAt,
    by: row.addedBy,
  });
  keepFor(ctx, row.householdId, `p:${p.id}`, row.listUid, true);
  const d = ctx.db.itemPaid.itemUid.find(row.uid),
    qty = d?.qty > 0 ? d.qty : row.qty,
    unit = d?.qty > 0 ? d.unit : row.unit;
  const total =
    d && d.total >= 0
      ? d.total
      : row.price >= 0
        ? (lineTotal(row.price, { qty: row.qty, unit: row.unit }, d ? { qty: d.sizeQty, unit: d.sizeUnit } : null) ??
          -1)
        : -1;
  ctx.db.purchaseDetail.insert({
    purchaseId: p.id,
    householdId: row.householdId,
    total: Math.min(total, 2 ** 31 - 1),
    discount: d?.discount ?? 0,
    qty,
    unit,
    sizeQty: d?.sizeQty ?? 0,
    sizeUnit: d?.sizeUnit ?? "",
    currency: d?.currency || currencyAt(ctx, row.householdId, row.boughtAt),
    by: d?.by || row.addedBy,
  });
  dropBeside(ctx, row.uid);
  const st = row.boughtAt ? ctx.db.store.uid.find(row.boughtAt) : null;
  if (st && st.usesCounted) ctx.db.store.uid.update({ ...st, uses: st.uses + 1 });
  else if (st) countUses(ctx, st.householdId);
}

/** Count each store's purchases from the records, once per store; after that recordPurchase keeps the count. */
export function countUses(ctx: any, householdId: bigint) {
  const stores = [...ctx.db.store.householdId.filter(householdId)];
  if (stores.every((x: any) => x.usesCounted)) return;
  const n = new Map<string, number>();
  for (const p of ctx.db.purchase.householdId.filter(householdId))
    if (p.storeUid) n.set(p.storeUid, (n.get(p.storeUid) ?? 0) + 1);
  for (const x of stores)
    if (!x.usesCounted) ctx.db.store.uid.update({ ...x, uses: n.get(x.uid) ?? 0, usesCounted: true });
}

/** Text kept as lines: control characters out, spaces inside each line tidied, blank runs cut, held to a length. */
export function lines(s: string, maxLines: number, maxChars: number, what: string) {
  const out = String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(l =>
      l
        .replace(/[\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (out.length > maxChars || out.split("\n").length > maxLines)
    throw new SenderError(`a recipe's ${what} is too long`);
  return out;
}
