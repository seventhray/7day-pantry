// Moving a household in words over to encryption (docs/ENCRYPTION.md, "Moving a household over").
import { SenderError, t } from "spacetimedb/server";
import { HOME_MAX } from "../../shared/room.ts";
import { spacetimedb } from "./tables.ts";
import { countUses, hereOf, nowMs } from "./common.ts";
import { membersOf, ownerOf } from "./people.ts";
import { CHANGES_SENT, mine, newest } from "./views.ts";
import { HEX32, HEX64, ID_RE, boxOf, takeSnapshot } from "./sealed.ts";
import { expireBought } from "./upkeep.ts";
import { KeyBox, handOut } from "./sealed-people.ts";
import { ANSWER_BYTES } from "./sealed-views.ts";

const MOVE_MS = 10 * 60 * 1000;

/** This phone's public keys, for the day its household moves. */
export const registerKeys = spacetimedb.reducer({ box: t.string(), sign: t.string() }, (ctx, { box, sign }) => {
  hereOf(ctx);
  if (!HEX64.test(box) || !HEX64.test(sign)) throw new SenderError("a bad key");
  const old = ctx.db.phoneKey.identity.find(ctx.sender),
    row = { identity: ctx.sender, box, sign };
  if (!old) ctx.db.phoneKey.insert(row);
  else if (old.box !== box || old.sign !== sign) ctx.db.phoneKey.identity.update(row);
});

export const myPhoneKeys = spacetimedb.view(
  { name: "my_phone_keys", public: true },
  t.array(
    t.object("PhoneKeyRow", {
      who: t.string(),
      accountId: t.u64(),
      label: t.string(),
      box: t.string(),
      sign: t.string(),
    }),
  ),
  ctx => {
    const m = mine(ctx);
    if (!m || ctx.db.sealedHome.householdId.find(m.householdId)) return [];
    return [...ctx.db.member.householdId.filter(m.householdId)].map((x: any) => {
      const d = ctx.db.device.identity.find(x.identity),
        k = ctx.db.phoneKey.identity.find(x.identity);
      return {
        who: x.identity.toHexString(),
        accountId: d?.accountId ?? 0n,
        label: d?.label ?? "",
        box: k?.box ?? "",
        sign: k?.sign ?? "",
      };
    });
  },
);

/**
 * Hold the household still for ten minutes, for this admin's phone to move it. more: ten minutes more, if they are not
 * over yet. on false: let it go.
 */
export const beginMove = spacetimedb.reducer({ on: t.bool(), more: t.bool() }, (ctx, { on, more }) => {
  const me = ownerOf(ctx),
    old = ctx.db.moving.householdId.find(me.householdId),
    now = BigInt(nowMs(ctx));
  if (ctx.db.sealedHome.householdId.find(me.householdId)) throw new SenderError("this household is encrypted already");
  if (old && old.until > now && !old.by.isEqual(ctx.sender))
    throw new SenderError("another device is encrypting the household");
  // Once the time is over others have written again, and what this phone has read is old.
  if (more && (!old || old.until <= now)) throw new SenderError("the move took too long: start again");
  if (!more)
    for (const p of [...ctx.db.sealedPart.householdId.filter(me.householdId)]) ctx.db.sealedPart.key.delete(p.key);
  if (on && !more) {
    countUses(ctx, me.householdId);
    expireBought(ctx, me.householdId);
  }
  ctx.db.moving.householdId.delete(me.householdId);
  if (on)
    ctx.db.moving.insert({
      householdId: me.householdId,
      until: now + BigInt(MOVE_MS),
      by: ctx.sender,
      bytes: more ? old!.bytes : 0n,
    });
});

/** Every table with a household's words, by its name in the module: how its rows are found and named. */
const MOVES: Record<string, string> = {
  list: "uid",
  item: "uid",
  knownItem: "hk",
  store: "uid",
  storeSite: "storeUid",
  householdRegion: "householdId",
  section: "uid",
  sectionIcon: "sectionUid",
  itemOption: "uid",
  purchase: "id",
  itemPaid: "itemUid",
  itemRecipe: "hk",
  purchaseDetail: "purchaseId",
  receiptDone: "hk",
  storePrice: "uid",
  recipe: "uid",
  meal: "uid",
  receiptName: "hk",
  alsoCalled: "hk",
  offerPack: "offerUid",
  listShare: "hk",
  keptFor: "hk",
};

const movingBy = (ctx: any) => {
  const m = hereOf(ctx),
    x = ctx.db.moving.householdId.find(m.householdId);
  if (!x || x.until < BigInt(nowMs(ctx)) || !x.by.isEqual(ctx.sender))
    throw new SenderError("the move took too long: start again");
  return m.householdId as bigint;
};

// the phone knows which columns are numbers
const asText = (r: any) => JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? String(v) : v));

/** One table's rows as text, some at a time. from: how many the phone has. An empty answer is the end. */
export const moveRows = spacetimedb.procedure(
  { table: t.string(), from: t.u32() },
  t.array(t.string()),
  (ctx, { table, from }) =>
    ctx.withTx((tx: any) => {
      const id = movingBy(tx),
        out: string[] = [];
      if (table === "itemAlias" || table === "done") if (from) return out;
      if (table === "itemAlias") {
        for (const x of tx.db.item.householdId.filter(id))
          for (const a of tx.db.itemAlias.iter()) if (a.target === x.uid) out.push(asText(a));
        return out;
      }
      if (table === "done") {
        for (const m of tx.db.member.householdId.filter(id))
          for (const c of newest([...tx.db.appliedChange.sender.filter(m.identity)], (c: any) => c.at, CHANGES_SENT))
            out.push(asText({ id: (c as any).changeId, who: m.identity.toHexString() }));
        return out;
      }
      if (!Object.keys(MOVES).includes(table)) throw new SenderError("no such table");
      const pk = MOVES[table]!,
        rows =
          table === "householdRegion"
            ? [tx.db.householdRegion.householdId.find(id)].filter(Boolean)
            : [...tx.db[table].householdId.filter(id)];
      rows.sort((a: any, b: any) => (a[pk] < b[pk] ? -1 : a[pk] > b[pk] ? 1 : 0));
      let chars = 0;
      for (const r of rows.slice(from)) {
        const s = asText(r);
        out.push(s);
        if ((chars += s.length) >= ANSWER_BYTES) break;
      }
      return out;
    }),
);

/** A piece of the snapshot of a household that is moving. */
export const movePart = spacetimedb.reducer({ id: t.string(), box: t.byteArray() }, (ctx, { id, box }) => {
  const householdId = movingBy(ctx),
    key = `${householdId}:${id}`;
  if (!ID_RE.test(id)) throw new SenderError("a bad part ID");
  const mv = ctx.db.moving.householdId.find(householdId)!,
    bytes = mv.bytes + BigInt(boxOf(box).length);
  if (bytes > BigInt(HOME_MAX)) throw new SenderError("the household is too big");
  ctx.db.moving.householdId.update({ ...mv, bytes });
  if (!ctx.db.sealedPart.key.find(key))
    ctx.db.sealedPart.insert({
      key,
      householdId,
      id,
      epoch: 1,
      at: BigInt(nowMs(ctx)),
      now: false,
      was: false,
      box: boxOf(box),
    });
});

/** Everything is there: the household is encrypted from here on, and its rows in words are gone. */
export const finishMove = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    rules: t.u32(),
    chain: t.string(),
    manifest: t.string(),
    parts: t.array(t.string()),
    keys: t.array(KeyBox),
  },
  (ctx, { home, log, rules, chain, manifest, parts, keys }) => {
    const id = movingBy(ctx),
      db: any = ctx.db;
    ownerOf(ctx);
    if (!HEX32.test(home) || !HEX32.test(log) || !HEX64.test(chain) || ctx.db.sealedHome.pub.find(home))
      throw new SenderError("a bad household ID");
    // The household would have nobody who can write in it, and nobody who can let anyone in.
    if (!keys.some(k => k.who === ctx.sender.toHexString()))
      throw new SenderError("this device is not ready yet. Close and reopen the app, then try again");
    const listUid = [...ctx.db.list.householdId.filter(id)].sort((a, b) => a.position - b.position)[0]?.uid;
    if (listUid) {
      ctx.db.oldApp.householdId.delete(id);
      ctx.db.oldApp.insert({ householdId: id, listUid });
    }
    for (const f of [...ctx.db.feedback.householdId.filter(id)]) ctx.db.feedback.id.update({ ...f, name: "" });
    const bytes = [...ctx.db.sealedPart.householdId.filter(id)].reduce((a, p: any) => a + BigInt(p.box.length), 0n);
    const s = {
      householdId: id,
      pub: home,
      log,
      rules,
      epoch: 1,
      seq: 1n,
      time: BigInt(nowMs(ctx)),
      chain,
      snap: 0n,
      manifest: "",
      first: 2n,
      bytes,
      snapEpoch: 0,
    };
    ctx.db.sealedHome.insert(s);
    takeSnapshot(ctx, s, manifest, parts, { snap: 1n });
    handOut(ctx, s, 1, keys, []);
    const mineItems = new Set([...ctx.db.item.householdId.filter(id)].map((x: any) => x.uid));
    for (const a of [...ctx.db.itemAlias.iter()])
      if (mineItems.has((a as any).target)) ctx.db.itemAlias.uid.delete((a as any).uid);
    for (const [tb, pk] of Object.entries(MOVES)) {
      const rows =
        tb === "householdRegion"
          ? [db.householdRegion.householdId.find(id)].filter(Boolean)
          : [...db[tb].householdId.filter(id)];
      for (const r of rows) db[tb][pk].delete(r[pk]);
    }
    for (const m of [...ctx.db.member.householdId.filter(id)] as any[]) {
      for (const c of [...ctx.db.appliedChange.sender.filter(m.identity)] as any[])
        ctx.db.appliedChange.changeId.delete(c.changeId);
      ctx.db.member.identity.update({ ...m, name: "" });
      const d = ctx.db.device.identity.find(m.identity);
      if (d) ctx.db.device.identity.update({ ...d, label: "" });
    }
    for (const x of membersOf(ctx, id)) {
      const a = ctx.db.account.id.find(x.accountId);
      if (a) ctx.db.account.id.update({ ...a, name: "" });
      for (const c of [...ctx.db.recoveryCode.accountId.filter(x.accountId)] as any[])
        ctx.db.recoveryCode.hash.delete(c.hash);
    }
    ctx.db.household.id.update({ ...ctx.db.household.id.find(id)!, name: "", code: `sealed ${home}` });
    ctx.db.codeMade.householdId.delete(id);
    ctx.db.calendarLink.householdId.delete(id);
    ctx.db.moving.householdId.delete(id);
    const st = ctx.db.householdState.householdId.find(id);
    if (st?.deleteBy) ctx.db.householdState.householdId.update({ ...st, deleteBy: "" });
  },
);
