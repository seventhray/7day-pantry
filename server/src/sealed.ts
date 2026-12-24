// Encrypted households (docs/ENCRYPTION.md): what the server checks of a change it can't read, and the log it keeps.
import { SenderError, t } from "spacetimedb/server";
import { HOME_MAX, MUST_MAX, NO_ROOM, SMALL_BOX, SMALL_MAX, SNAPSHOT_MAX } from "../../shared/room.ts";
import { FIRST_CHAIN, chainOf, planHash } from "../../shared/chain.ts";
import { LINK_RE } from "../../shared/calendar.ts";
import { spacetimedb } from "./tables.ts";
import { hereOf, nowMs } from "./common.ts";
import { HOMES_A_DAY, addMember, beHere, setStatus } from "./people.ts";

const BOX_MAX = 4 * 1024 * 1024;
const KEY_MAX = 64 * 1024;
const DAY_MAX = 64 * 1024 * 1024;
export const PARTS_MAX = 2000;
export const LIST_MAX = 200;
export const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const HEX32 = /^[0-9a-f]{32}$/;
export const HEX64 = /^[0-9a-f]{64}$/;
export const OLD_APP = "this household needs the newest version of the app";
export const OLD_KEY = "the household has a new key";
export const BEHIND = "the household has moved on";

/** This phone's encrypted household, checked to be the one its keys are for. */
export function sealedOf(ctx: any, home: string) {
  const m = hereOf(ctx),
    s = ctx.db.sealedHome.householdId.find(m.householdId);
  if (!s || s.pub !== home) throw new SenderError("this device is not in that household");
  return s;
}

export const boxOf = (box: Uint8Array) => {
  if (box.length < 44 || box.length > BOX_MAX) throw new SenderError("that is too much for one change");
  return box;
};

/** A box with keys: for a phone, an invite, a recovery code. */
export const keyBoxOf = (box: Uint8Array) => {
  if (box.length < 44 || box.length > KEY_MAX) throw new SenderError("a bad key");
  return box;
};

/**
 * Count what a household hands in. Over a day's worth, its phones keep what they have and try again: nothing is lost
 * (web/src/store.ts).
 */
/** Beyond the day's limit, for what must not wait: taking someone out, leaving, signing out. */
const DAY_MORE = 8 * 1024 * 1024;

export function spend(ctx: any, householdId: bigint, bytes: number, must = false) {
  const day = Math.floor(nowMs(ctx) / 86_400_000),
    old = ctx.db.sealedUse.householdId.find(householdId),
    used = (old?.day === day ? old.bytes : 0n) + BigInt(bytes);
  if (used > BigInt(DAY_MAX + (must ? DAY_MORE : 0)))
    throw new SenderError("the household has reached today's limit. Its changes will sync tomorrow");
  if (old) ctx.db.sealedUse.householdId.update({ householdId, day, bytes: used });
  else ctx.db.sealedUse.insert({ householdId, day, bytes: used });
}

/**
 * Give a change the next number and stamp, and put it in the log. A change that is there already is taken as it was.
 */
export function append(
  ctx: any,
  s: any,
  c: { id: string; rules: number; epoch: number; box: Uint8Array },
  out = "",
  must = false,
) {
  if (!ID_RE.test(c.id)) throw new SenderError("a bad change ID");
  const cid = `${s.householdId}:${c.id}`;
  if (ctx.db.sealedChange.cid.find(cid)) return null;
  if (c.rules !== s.rules) throw new SenderError(c.rules < s.rules ? OLD_APP : BEHIND);
  if (c.epoch !== s.epoch) throw new SenderError(OLD_KEY);
  // Full, it still takes small changes: deleting is one, and in a household that refused it nothing could make room.
  if (
    s.bytes + BigInt(boxOf(c.box).length) >
    BigInt(must ? MUST_MAX : c.box.length <= SMALL_BOX ? SMALL_MAX : HOME_MAX)
  )
    throw new SenderError(NO_ROOM);
  spend(ctx, s.householdId, c.box.length + 300, must);
  // Two changes may be stamped before they get their turn, in the other order: a stamp is never before the last one.
  const seq = s.seq + 1n,
    now = BigInt(nowMs(ctx)),
    time = now > s.time ? now : s.time,
    who = ctx.sender.toHexString();
  const chain = chainOf(s.chain, {
    seq: Number(seq),
    time: Number(time),
    who,
    epoch: s.epoch,
    id: c.id,
    out,
    box: c.box,
  });
  ctx.db.sealedChange.insert({
    key: `${s.householdId}:${seq}`,
    cid,
    seq,
    id: c.id,
    who,
    epoch: s.epoch,
    time,
    chain,
    box: c.box,
    out,
  });
  const next = { ...s, seq, time, chain, bytes: s.bytes + BigInt(c.box.length) };
  ctx.db.sealedHome.householdId.update(next);
  beHere(ctx);
  return next;
}

/**
 * Start an encrypted household from this phone. Its name, list and sections are its first change, which the phone sends
 * next.
 */
export const startSealed = spacetimedb.reducer(
  { home: t.string(), log: t.string(), rules: t.u32() },
  (ctx, { home, log, rules }) => {
    if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
    if (!HEX32.test(home) || !HEX32.test(log) || ctx.db.sealedHome.pub.find(home))
      throw new SenderError("a bad household ID");
    const day = Math.floor(nowMs(ctx) / 86_400_000),
      today = ctx.db.homeDay.day.find(day),
      homes = (today?.homes ?? 0) + 1;
    if (homes > (ctx.db.serverRules.id.find(0)?.homesADay ?? HOMES_A_DAY))
      throw new SenderError("no new households can be created today. Try again tomorrow");
    if (today) ctx.db.homeDay.day.update({ day, homes });
    else ctx.db.homeDay.insert({ day, homes });
    const h = ctx.db.household.insert({ id: 0n, name: "", code: `sealed ${home}`, createdAt: ctx.timestamp });
    addMember(ctx, h.id, null, "owner");
    ctx.db.sealedHome.insert({
      householdId: h.id,
      pub: home,
      log,
      rules,
      epoch: 1,
      seq: 0n,
      time: BigInt(nowMs(ctx)),
      chain: FIRST_CHAIN,
      snap: 0n,
      manifest: "",
      first: 1n,
      bytes: 0n,
      snapEpoch: 0,
    });
    beHere(ctx);
    setStatus(ctx, "");
  },
);

/** A locked change, for the household's log. */
export const sealChange = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, c) => {
    append(ctx, sealedOf(ctx, c.home), c);
  },
);

/**
 * A piece of a snapshot, before the snapshot itself: kept for a day, so an upload that stopped goes on where it was.
 */
export const putPart = spacetimedb.reducer(
  { home: t.string(), id: t.string(), epoch: t.u32(), box: t.byteArray() },
  (ctx, { home, id, epoch, box }) => {
    const s = sealedOf(ctx, home),
      key = `${s.householdId}:${id}`;
    if (!ID_RE.test(id)) throw new SenderError("a bad part ID");
    if (ctx.db.sealedPart.key.find(key)) return;
    // Parts of uploads that never came to an end make room, before a household can fill up with them.
    let bytes = s.bytes;
    if (bytes + BigInt(boxOf(box).length) > BigInt(HOME_MAX) / 2n)
      for (const p of [...ctx.db.sealedPart.householdId.filter(s.householdId)])
        if (!p.now && !p.was && BigInt(nowMs(ctx)) - p.at > 86_400_000n) {
          ctx.db.sealedPart.key.delete(p.key);
          bytes -= BigInt(p.box.length);
        }
    // A snapshot is what makes room again, so it may go over what changes may.
    if (bytes + BigInt(box.length) > BigInt(SNAPSHOT_MAX)) throw new SenderError(NO_ROOM);
    spend(ctx, s.householdId, box.length);
    ctx.db.sealedPart.insert({
      key,
      householdId: s.householdId,
      id,
      epoch,
      at: BigInt(nowMs(ctx)),
      now: false,
      was: false,
      box,
    });
    ctx.db.sealedHome.householdId.update({ ...s, bytes: bytes + BigInt(box.length) });
  },
);

/**
 * The listed parts become the snapshot. What only the one before the last needed goes: its parts, and the changes up to
 * it.
 */
export function takeSnapshot(ctx: any, s: any, manifest: string, parts: string[], change: Record<string, unknown>) {
  const list = new Set(parts),
    now = BigInt(nowMs(ctx)),
    rows = [...ctx.db.sealedPart.householdId.filter(s.householdId)] as any[],
    here = new Set(rows.map(p => p.id));
  if (!list.has(manifest) || list.size > PARTS_MAX || parts.some(p => !here.has(p)))
    throw new SenderError("a part of the snapshot is missing");
  let bytes = s.bytes;
  for (const p of rows) {
    const was = p.now,
      is = list.has(p.id);
    if (!was && !is && (p.was || now - p.at > 86_400_000n)) {
      ctx.db.sealedPart.key.delete(p.key);
      bytes -= BigInt(p.box.length);
    } else if (p.now !== is || p.was !== was) ctx.db.sealedPart.key.update({ ...p, now: is, was });
  }
  let first = s.first;
  for (; first <= s.snap; first++) {
    const c = ctx.db.sealedChange.key.find(`${s.householdId}:${first}`);
    if (c) {
      bytes -= BigInt(c.box.length);
      ctx.db.sealedChange.key.delete(c.key);
    }
  }
  ctx.db.sealedHome.householdId.update({
    ...s,
    manifest,
    first,
    bytes,
    snapEpoch: rows.find(p => p.id === manifest)!.epoch,
    ...change,
  });
}

/** A snapshot as of a number. Of two phones that make one, the second is told the household has moved on. */
export const commitSnapshot = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    base: t.u64(),
    seq: t.u64(),
    rules: t.u32(),
    manifest: t.string(),
    parts: t.array(t.string()),
  },
  (ctx, { home, log, base, seq, rules, manifest, parts }) => {
    const s = sealedOf(ctx, home);
    if (rules < s.rules) throw new SenderError(OLD_APP);
    // New rules start from here: no change made under the old ones may come after.
    if (
      s.log !== log ||
      s.snap !== base ||
      seq < base ||
      (seq === base && rules <= s.rules) ||
      seq > s.seq ||
      (rules > s.rules && seq !== s.seq)
    )
      throw new SenderError(BEHIND);
    // Locked with the key before, just as that one changed: nothing vouches for it, so no phone could take it.
    const list = ctx.db.sealedPart.key.find(`${s.householdId}:${manifest}`);
    if (list && list.epoch !== s.epoch) throw new SenderError(BEHIND);
    takeSnapshot(ctx, s, manifest, parts, { snap: seq, rules });
  },
);

/** The plan for the calendar link, in words, and its secret address. Both '' when it is off. */
export const putPlan = spacetimedb.reducer(
  { home: t.string(), token: t.string(), meals: t.string() },
  (ctx, { home, token, meals }) => {
    const { householdId } = sealedOf(ctx, home),
      now = BigInt(nowMs(ctx)),
      old = ctx.db.calendarLink.householdId.find(householdId);
    if (token ? !LINK_RE.test(token) || meals.length > 400_000 : !!meals) throw new SenderError("a bad calendar link");
    if (old && old.token !== token) ctx.db.calendarLink.householdId.delete(householdId);
    ctx.db.sealedPlan.householdId.delete(householdId);
    if (!token) return;
    if (old?.token !== token) {
      if (ctx.db.calendarLink.token.find(token)) throw new SenderError("a bad calendar link");
      ctx.db.calendarLink.insert({ householdId, token, at: now });
    }
    spend(ctx, householdId, meals.length);
    ctx.db.sealedPlan.insert({ householdId, meals, hash: planHash(token, meals), at: now });
  },
);

export function dropSealed(ctx: any, householdId: bigint) {
  const s = ctx.db.sealedHome.householdId.find(householdId);
  if (s) for (let n = s.first; n <= s.seq; n++) ctx.db.sealedChange.key.delete(`${householdId}:${n}`);
  for (const p of [...ctx.db.sealedPart.householdId.filter(householdId)]) ctx.db.sealedPart.key.delete(p.key);
  for (const k of [...ctx.db.sealedKey.householdId.filter(householdId)]) ctx.db.sealedKey.who.delete(k.who);
  for (const i of [...ctx.db.sealedInvite.householdId.filter(householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  for (const x of [...ctx.db.sealedRecovery.householdId.filter(householdId)])
    ctx.db.sealedRecovery.accountId.delete(x.accountId);
  for (const l of [...ctx.db.sealedLink.householdId.filter(householdId)])
    ctx.db.sealedLink.accountId.delete(l.accountId);
  ctx.db.sealedUse.householdId.delete(householdId);
  ctx.db.sealedPlan.householdId.delete(householdId);
  ctx.db.oldApp.householdId.delete(householdId);
  ctx.db.sealedHome.householdId.delete(householdId);
}
