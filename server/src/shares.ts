// Who a list is shared with, and what of the household's memory comes only from lists that are not everyone's. Members
// who can't see such a list are not shown its items anywhere: not in History, suggestions or prices. It keeps the
// screens apart; it locks nothing, as every device of an encrypted household holds all its words.

/** The account asking: on a device of an encrypted household, the one its own state is read for. */
export const accountOf = (ctx: any): string =>
  ctx.onPhone
    ? (ctx.viewer ?? ctx.db.phone.who.find(ctx.sender.toHexString())?.account ?? "")
    : String(ctx.db.device.identity.find(ctx.sender)?.accountId ?? "");

/** The accounts a list is shared with. None: everyone. */
export const sharedWith = (ctx: any, listUid: string): string[] =>
  [...ctx.db.listShare.listUid.filter(listUid)].map((s: any) => s.account as string);

const split = (accounts: string) => accounts.split(",").filter(Boolean);
/** The same on every device, whatever order they came in. */
const join = (accounts: string[]) => [...new Set(accounts)].sort().join(",");

/**
 * Something the household remembers came from this list: an item's name ("k:" and its key) or a purchase ("p:" and its
 * number). From everyone's list, it is everyone's from now on. From another, it is for the people of that list, unless
 * the household knew it before.
 */
export function keepFor(ctx: any, householdId: bigint, what: string, listUid: string, isNew: boolean) {
  const hk = `${householdId}:${what}`,
    old = ctx.db.keptFor.hk.find(hk),
    people = sharedWith(ctx, listUid);
  if (!people.length) {
    if (old) ctx.db.keptFor.hk.delete(hk);
  } else if (old) ctx.db.keptFor.hk.update({ ...old, accounts: join([...split(old.accounts), ...people]) });
  else if (isNew) ctx.db.keptFor.insert({ hk, householdId, accounts: join(people) });
}

/** An item goes by another name now. there: the household had that one already. */
export function moveKept(ctx: any, householdId: bigint, a: string, b: string, there: boolean) {
  const from = ctx.db.keptFor.hk.find(`${householdId}:k:${a}`),
    hk = `${householdId}:k:${b}`,
    to = ctx.db.keptFor.hk.find(hk);
  if (from) ctx.db.keptFor.hk.delete(from.hk);
  if (!there) {
    if (to) ctx.db.keptFor.hk.delete(hk);
    if (from) ctx.db.keptFor.insert({ ...from, hk });
  } else if (to && !from) ctx.db.keptFor.hk.delete(hk);
  else if (to && from)
    ctx.db.keptFor.hk.update({ ...to, accounts: join([...split(to.accounts), ...split(from.accounts)]) });
}

/** What this account is not shown: lists, items by their key, and purchases by their number. */
export function hiddenFrom(ctx: any, householdId: bigint) {
  const me = accountOf(ctx),
    lists = new Set<string>(),
    mine = new Set<string>(),
    keys = new Set<string>(),
    purchases = new Set<string>();
  for (const s of ctx.db.listShare.householdId.filter(householdId)) (s.account === me ? mine : lists).add(s.listUid);
  for (const l of mine) lists.delete(l);
  for (const k of ctx.db.keptFor.householdId.filter(householdId)) {
    if (split(k.accounts).includes(me)) continue;
    const what = k.hk.slice(k.hk.indexOf(":") + 1);
    (what.startsWith("k:") ? keys : purchases).add(what.slice(2));
  }
  return { lists, keys, purchases };
}

/** An item goes, with what is kept beside it. */
function dropItem(ctx: any, uid: string) {
  ctx.db.itemPaid.itemUid.delete(uid);
  for (const r of [...ctx.db.itemRecipe.itemUid.filter(uid)]) ctx.db.itemRecipe.hk.delete(r.hk);
  ctx.db.item.uid.delete(uid);
}

/**
 * Someone is out of the household. Lists shared with nobody else go with them, and so does what was remembered from
 * those alone.
 */
export function leaveLists(ctx: any, householdId: bigint, account: string) {
  for (const s of [...ctx.db.listShare.householdId.filter(householdId)]) {
    if (s.account !== account) continue;
    ctx.db.listShare.hk.delete(s.hk);
    if (sharedWith(ctx, s.listUid).length) continue;
    for (const x of [...ctx.db.item.listUid.filter(s.listUid)]) dropItem(ctx, x.uid);
    ctx.db.list.uid.delete(s.listUid);
  }
  for (const k of [...ctx.db.keptFor.householdId.filter(householdId)]) {
    const all = split(k.accounts),
      rest = all.filter(a => a !== account);
    if (rest.length === all.length) continue;
    if (rest.length) {
      ctx.db.keptFor.hk.update({ ...k, accounts: join(rest) });
      continue;
    }
    ctx.db.keptFor.hk.delete(k.hk);
    const what = k.hk.slice(k.hk.indexOf(":") + 1),
      key = what.slice(2);
    if (what.startsWith("p:")) {
      ctx.db.purchase.id.delete(BigInt(key));
      ctx.db.purchaseDetail.purchaseId.delete(BigInt(key));
      continue;
    }
    ctx.db.knownItem.hk.delete(`${householdId}:${key}`);
    for (const o of [...ctx.db.itemOption.householdId.filter(householdId)])
      if (o.key === key) ctx.db.itemOption.uid.delete(o.uid);
    for (const p of [...ctx.db.storePrice.householdId.filter(householdId)])
      if (p.key === key) {
        ctx.db.storePrice.uid.delete(p.uid);
        ctx.db.offerPack.offerUid.delete(p.uid);
      }
    for (const n of [...ctx.db.receiptName.householdId.filter(householdId)])
      if (n.name.toLowerCase() === key) ctx.db.receiptName.hk.delete(n.hk);
    for (const x of [...ctx.db.alsoCalled.householdId.filter(householdId)])
      if (x.target === key) ctx.db.alsoCalled.hk.delete(x.hk);
  }
}
