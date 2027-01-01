// What the app's server is told and looks after: counts of how well changes get through, feedback, a check that the
// connection answers, and the end of a household.
import { ScheduleAt, SenderError, t } from "spacetimedb/server";
import { COUNTS, STEPS } from "../../shared/sync-stats.ts";
import { DELETED, unopened } from "../../shared/out.ts";
import { RECENT_MS } from "../../shared/recent.ts";
import { DAY_MS, daysFor } from "../../shared/unopened.ts";
import { householdEnd, spacetimedb, unopenedCheck } from "./tables.ts";
import { countUses, hereOf, isMoving, nowMs, recordPurchase, tidy } from "./common.ts";
import { beHere, dropPerson, meOf, membersOf, nextLook, ownerOf, putState, stateOf } from "./people.ts";
import { dropSealed } from "./sealed.ts";

/** A phone's counts since its last report. At most one every nine minutes counts, and no number over 5000. */
export const reportSync = spacetimedb.reducer(
  {
    saves: t.array(t.u32()),
    catchups: t.array(t.u32()),
    waited: t.u32(),
    refused: t.u32(),
    missing: t.u32(),
    reconnects: t.u32(),
  },
  (ctx, r) => {
    hereOf(ctx);
    const now = BigInt(nowMs(ctx)),
      last = ctx.db.syncReported.identity.find(ctx.sender);
    if (last && now - last.at < 540_000n) return;
    if (r.saves.length !== STEPS.length + 1 || r.catchups.length !== STEPS.length + 1)
      throw new SenderError("a bad report");
    if (last) ctx.db.syncReported.identity.update({ ...last, at: now });
    else ctx.db.syncReported.insert({ identity: ctx.sender, at: now });
    const day = new Date(Number(now)).toISOString().slice(0, 10);
    const add = (metric: string, step: number, n: number) => {
      if (!n) return;
      const key = `${day}|${metric}|${step}`,
        old = ctx.db.syncStat.key.find(key),
        more = BigInt(Math.min(n, 5000));
      if (old) ctx.db.syncStat.key.update({ ...old, n: old.n + more });
      else ctx.db.syncStat.insert({ key, day, metric, step, n: more });
    };
    r.saves.forEach((n, i) => add("saves", i, n));
    r.catchups.forEach((n, i) => add("catchups", i, n));
    for (const c of COUNTS) add(c, 0, r[c]);
  },
);

const FEEDBACK_A_DAY = 10;

export const sendFeedback = spacetimedb.reducer(
  { text: t.string(), version: t.string(), phone: t.string() },
  (ctx, { text, version, phone }) => {
    const me = meOf(ctx),
      body = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim(),
      now = BigInt(nowMs(ctx));
    if (!body) throw new SenderError("write something first");
    if (body.length > 2000) throw new SenderError("feedback is at most 2000 characters");
    if (
      [...ctx.db.feedback.accountId.filter(me.accountId)].filter(f => now - f.at < 86_400_000n).length >= FEEDBACK_A_DAY
    )
      throw new SenderError("that is a lot for one day; try again tomorrow");
    ctx.db.feedback.insert({
      id: 0n,
      householdId: me.householdId,
      accountId: me.accountId,
      name: me.name,
      text: body,
      version: tidy(version).slice(0, 20),
      phone: tidy(phone).slice(0, 30),
      at: now,
      told: false,
    });
  },
);

const DELETE_AFTER_MS = 7 * 24 * 3600 * 1000;

/** Delete the household in seven days. Until then everything works, everyone is told, and any owner can stop it. */
export const deleteHousehold = spacetimedb.reducer({}, ctx => {
  const me = ownerOf(ctx),
    st = stateOf(ctx, me.householdId);
  if (st.deleteAt > 0n) return;
  const at = BigInt(nowMs(ctx) + DELETE_AFTER_MS);
  // encrypted: the phones know the name
  putState(ctx, { ...st, deleteAt: at, deleteBy: me.name || `account ${me.accountId}` });
  ctx.db.householdEnd.insert({ id: 0n, at: ScheduleAt.time(at * 1000n), householdId: me.householdId });
});

export const keepHousehold = spacetimedb.reducer({}, ctx => {
  const me = ownerOf(ctx);
  putState(ctx, { ...stateOf(ctx, me.householdId), deleteAt: 0n, deleteBy: "" });
});

export function endNow(ctx: any, id: bigint, why = DELETED) {
  const db: any = ctx.db;
  for (const x of membersOf(ctx, id)) dropPerson(ctx, id, x.accountId, why);
  for (const x of [...ctx.db.member.householdId.filter(id)]) ctx.db.member.identity.delete(x.identity);
  for (const tb of ["list", "item", "store", "section", "itemOption", "storePrice", "recipe", "meal"])
    for (const x of [...db[tb].householdId.filter(id)]) db[tb].uid.delete(x.uid);
  for (const tb of ["knownItem", "receiptName", "alsoCalled", "receiptDone", "itemRecipe", "listShare", "keptFor"])
    for (const x of [...db[tb].householdId.filter(id)]) db[tb].hk.delete(x.hk);
  for (const x of [...ctx.db.purchase.householdId.filter(id)]) ctx.db.purchase.id.delete(x.id);
  for (const x of [...ctx.db.purchaseDetail.householdId.filter(id)])
    ctx.db.purchaseDetail.purchaseId.delete(x.purchaseId);
  for (const x of [...ctx.db.itemPaid.householdId.filter(id)]) ctx.db.itemPaid.itemUid.delete(x.itemUid);
  for (const x of [...ctx.db.offerPack.householdId.filter(id)]) ctx.db.offerPack.offerUid.delete(x.offerUid);
  for (const x of [...ctx.db.storeSite.householdId.filter(id)]) ctx.db.storeSite.storeUid.delete(x.storeUid);
  for (const x of [...ctx.db.sectionIcon.householdId.filter(id)]) ctx.db.sectionIcon.sectionUid.delete(x.sectionUid);
  for (const x of [...ctx.db.feedback.householdId.filter(id)]) ctx.db.feedback.id.delete(x.id);
  ctx.db.householdState.householdId.delete(id);
  ctx.db.codeMade.householdId.delete(id);
  ctx.db.calendarLink.householdId.delete(id);
  ctx.db.householdRegion.householdId.delete(id);
  dropSealed(ctx, id);
  ctx.db.moving.householdId.delete(id);
  ctx.db.household.id.delete(id);
}

/** The seven days are over: everything the household has goes. Stopped, or started again since: nothing happens. */
export const endHousehold = spacetimedb.reducer(
  { onSchedule: householdEnd },
  { timer: householdEnd.rowType },
  (ctx, { timer }) => {
    const id = timer.householdId,
      st = ctx.db.householdState.householdId.find(id);
    if (!st || st.deleteAt === 0n || st.deleteAt > BigInt(nowMs(ctx))) return;
    if (st.deleteBy) return endNow(ctx, id);
    const days = unopenedFor(ctx, id);
    if (!days) return void putState(ctx, { ...st, deleteAt: 0n });
    // Over a day late: the server was away, or this is a backup put back, from before somebody opened the app again.
    // They get the seven days anew.
    if (BigInt(nowMs(ctx)) - st.deleteAt > BigInt(DAY_MS)) return goesUnopened(ctx, id);
    endNow(ctx, id, unopened(days));
  },
);

/** Nobody opens this household: it goes in seven days. */
function goesUnopened(ctx: any, id: bigint) {
  const at = BigInt(nowMs(ctx) + DELETE_AFTER_MS);
  putState(ctx, { ...stateOf(ctx, id), deleteAt: at, deleteBy: "" });
  ctx.db.householdEnd.insert({ id: 0n, at: ScheduleAt.time(at * 1000n), householdId: id });
}

/** For how many days nobody has opened this household, when that is long enough for it to go (shared/unopened.ts). */
function unopenedFor(ctx: any, id: bigint): number {
  const today = Math.floor(nowMs(ctx) / DAY_MS),
    people = membersOf(ctx, id),
    s = ctx.db.sealedHome.householdId.find(id);
  if (!s || !people.length) return 0;
  let last = ctx.db.unopenedSince.id.find(0)?.day ?? today;
  for (const x of people) {
    const seen = ctx.db.lastDay.accountId.find(x.accountId);
    // Not here since these days are kept: counted from today.
    if (!seen) ctx.db.lastDay.insert({ accountId: x.accountId, day: today });
    last = Math.max(last, seen?.day ?? today);
  }
  const days = daysFor(people.length, Number(s.seq), Number(s.bytes));
  return today - last >= days ? days : 0;
}

/**
 * Once a day: the seven days begin by themselves for a household nobody opens. Anyone of it who opens the app stops
 * them (beHere). They also give everyone time after the server itself was away for long.
 */
export const checkUnopened = spacetimedb.reducer(
  { onSchedule: unopenedCheck },
  { timer: unopenedCheck.rowType },
  ctx => {
    nextLook(ctx);
    for (const h of [...ctx.db.household.iter()])
      if (stateOf(ctx, h.id).deleteAt === 0n && unopenedFor(ctx, h.id)) goesUnopened(ctx, h.id);
  },
);

/**
 * Items bought over a day ago become purchase records and leave the list. Phones hide them at the same moment by
 * themselves.
 */
export function expireBought(ctx: any, householdId: bigint) {
  const cutoff = BigInt(nowMs(ctx) - RECENT_MS);
  for (const x of [...ctx.db.item.householdId.filter(householdId)])
    if (x.checked && x.checkAt < cutoff) {
      recordPurchase(ctx, x);
      ctx.db.item.uid.delete(x.uid);
    }
}

/** Does nothing. A phone calls it now and then to prove its connection still carries answers both ways. */
export const ping = spacetimedb.reducer({}, (ctx: any) => {
  const m = hereOf(ctx);
  if (!ctx.onPhone) {
    beHere(ctx);
    if (ctx.db.sealedHome.householdId.find(m.householdId) || isMoving(ctx, m.householdId)) return;
  }
  countUses(ctx, m.householdId);
  expireBought(ctx, m.householdId);
});
