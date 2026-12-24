// Encrypted households: keys for their people and devices. New keys, invites, going over, recovery and links.
import { SenderError, t } from "spacetimedb/server";
import { kept, outOf } from "../../shared/chain.ts";
import { spacetimedb } from "./tables.ts";
import { nowMs } from "./common.ts";
import {
  CLAIM_MS,
  CODE_MS,
  addMember,
  beHere,
  dropDevice,
  dropPerson,
  mayDrop,
  mayLeave,
  meOf,
  membersOf,
  ownerOf,
  putState,
  setStatus,
  stateOf,
} from "./people.ts";
import {
  BEHIND,
  HEX32,
  HEX64,
  LIST_MAX,
  OLD_APP,
  OLD_KEY,
  append,
  keyBoxOf,
  sealedOf,
  spend,
  takeSnapshot,
} from "./sealed.ts";
import { endNow } from "./upkeep.ts";

export const KeyBox = t.object("KeyBox", { who: t.string(), box: t.byteArray() });
const RecoveryBox = t.object("RecoveryBox", { accountId: t.u64(), half: t.string(), box: t.byteArray() });

/**
 * The new key, locked for each phone and recovery code that stays. Whoever is not listed keeps what they had, which
 * opens nothing new.
 */
export function handOut(
  ctx: any,
  s: any,
  epoch: number,
  keys: { who: string; box: Uint8Array }[],
  recoveries: { accountId: bigint; half: string; box: Uint8Array }[],
) {
  if (keys.length > LIST_MAX || recoveries.length > LIST_MAX) throw new SenderError("too many devices");
  spend(
    ctx,
    s.householdId,
    [...keys, ...recoveries].reduce((n, k) => n + k.box.length, 0),
    true,
  );
  for (const k of [...ctx.db.sealedKey.householdId.filter(s.householdId)]) ctx.db.sealedKey.who.delete(k.who);
  const members = new Set(
    [...ctx.db.member.householdId.filter(s.householdId)].map((m: any) => m.identity.toHexString()),
  );
  for (const k of keys)
    if (members.has(k.who))
      ctx.db.sealedKey.insert({ who: k.who, householdId: s.householdId, epoch, box: keyBoxOf(k.box) });
  for (const x of recoveries) {
    const old = ctx.db.sealedRecovery.accountId.find(x.accountId);
    if (old && old.householdId === s.householdId && old.half === x.half)
      ctx.db.sealedRecovery.accountId.update({ ...old, epoch, box: keyBoxOf(x.box) });
  }
  // A code whose person got no new box opens nothing any more; nor one that is not the household's own any more, in a
  // server put back from an older copy. Without the row the person is asked for a new one.
  for (const x of [...ctx.db.sealedRecovery.householdId.filter(s.householdId)])
    if (x.epoch !== epoch) ctx.db.sealedRecovery.accountId.delete(x.accountId);
  for (const i of [...ctx.db.sealedInvite.householdId.filter(s.householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  for (const l of [...ctx.db.sealedLink.householdId.filter(s.householdId)])
    ctx.db.sealedLink.accountId.delete(l.accountId);
}

/**
 * A new key for the household, and who is out, in one step: the change that says so, the key's boxes and the removal.
 * Only as the next change after what the phone has seen, so nobody who joined meanwhile is left without it.
 */
export const rekey = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    seq: t.u64(),
    box: t.byteArray(),
    keys: t.array(KeyBox),
    recoveries: t.array(RecoveryBox),
    accounts: t.array(t.u64()),
    phones: t.array(t.string()),
  },
  (ctx, { home, id, rules, epoch, seq, box, keys, recoveries, accounts, phones }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx),
      all = membersOf(ctx, s.householdId);
    if (s.seq !== seq) throw new SenderError(BEHIND);
    for (const a of accounts) {
      if (a === me.accountId) throw new SenderError("leave the household instead");
      const x = all.find(x => x.accountId === a);
      if (x) {
        ownerOf(ctx);
        mayDrop(ctx, me.accountId, x);
      }
    }
    for (const who of phones) {
      const d = [...ctx.db.member.householdId.filter(s.householdId)].find(
          (m: any) => m.identity.toHexString() === who,
        ) as any,
        dev = d && ctx.db.device.identity.find(d.identity);
      if (dev && dev.accountId !== me.accountId) {
        ownerOf(ctx);
        mayDrop(
          ctx,
          me.accountId,
          all.find(x => x.accountId === dev.accountId),
        );
      }
      if (who === ctx.sender.toHexString()) throw new SenderError("leave the household instead");
    }
    const next = append(ctx, s, { id, rules, epoch, box }, outOf(accounts, phones), true);
    if (!next) return;
    for (const a of accounts) if (all.some(x => x.accountId === a)) dropPerson(ctx, s.householdId, a);
    for (const who of phones)
      for (const m of [...ctx.db.member.householdId.filter(s.householdId)] as any[])
        if (m.identity.toHexString() === who) dropDevice(ctx, m.identity);
    ctx.db.sealedHome.householdId.update({ ...next, epoch: epoch + 1 });
    handOut(ctx, next, epoch + 1, keys, recoveries);
  },
);

/**
 * Leave, with all your phones: the change that says so goes into the log, and the next phone makes a new key. An empty
 * box is from a phone that has no key, and takes out that phone alone: its person's others are good, and so is their
 * recovery code. Only where it is the last of the person, the person goes; and only where it is the last of all, the
 * household, which nobody can read any more.
 */
export const leaveSealed = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, c) => {
    const s = sealedOf(ctx, c.home),
      me = c.box.length ? mayLeave(ctx) : meOf(ctx);
    if (c.box.length) append(ctx, s, c, "", true);
    else if ([...ctx.db.device.accountId.filter(me.accountId)].length > 1) {
      dropDevice(ctx, ctx.sender);
      setStatus(ctx, "");
      return;
    } else if (membersOf(ctx, s.householdId).length === 1) {
      endNow(ctx, s.householdId);
      setStatus(ctx, "");
      return;
    }
    dropPerson(ctx, s.householdId, me.accountId);
    setStatus(ctx, "");
  },
);

function putInvite(ctx: any, home: string, lookup: string, box: Uint8Array, until: number) {
  const s = sealedOf(ctx, home),
    st = stateOf(ctx, s.householdId);
  ownerOf(ctx);
  if (!HEX64.test(lookup) || until <= nowMs(ctx)) throw new SenderError("a bad invite");
  for (const i of [...ctx.db.sealedInvite.householdId.filter(s.householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  ctx.db.sealedInvite.insert({
    hash: kept(lookup),
    householdId: s.householdId,
    until: BigInt(Math.min(until, nowMs(ctx) + CODE_MS)),
    box: keyBoxOf(box),
  });
  spend(ctx, s.householdId, box.length);
  if (st.joinOff) putState(ctx, { ...st, joinOff: false });
}

/**
 * An invite's box, for as long as the household's own invite goes on, and a day at most. Owners only. The one before
 * stops working.
 */
export const offerInvite = spacetimedb.reducer(
  { home: t.string(), lookup: t.string(), box: t.byteArray(), until: t.u64() },
  (ctx, { home, lookup, box, until }) => putInvite(ctx, home, lookup, box, Number(until)),
);

/** The same for a day, as apps from before 2026-12-23 ask for it. */
export const setInvite = spacetimedb.reducer(
  { home: t.string(), lookup: t.string(), box: t.byteArray() },
  (ctx, { home, lookup, box }) => putInvite(ctx, home, lookup, box, nowMs(ctx) + CODE_MS),
);

/** What an invite's or a recovery code's lookup finds. Nothing, if there is none: the phone asks before it joins. */
export const findCode = spacetimedb.procedure(
  { lookup: t.string(), recovery: t.bool() },
  t.array(
    t.object("CodeRow", {
      home: t.string(),
      accountId: t.u64(),
      epoch: t.u32(),
      box: t.byteArray(),
      anchor: t.byteArray(),
    }),
  ),
  (ctx, { lookup, recovery }) =>
    ctx.withTx(tx => {
      const x: any = recovery
          ? tx.db.sealedRecovery.hash.find(kept(lookup))
          : tx.db.sealedInvite.hash.find(kept(lookup)),
        s = x && tx.db.sealedHome.householdId.find(x.householdId);
      if (!s || (!recovery && x.until < BigInt(nowMs(tx)))) return [];
      return [
        {
          home: s.pub,
          accountId: recovery ? x.accountId : 0n,
          epoch: recovery ? x.epoch : s.epoch,
          box: x.box,
          anchor: recovery ? x.anchor : new Uint8Array(0),
        },
      ];
    }),
);

/** The household an invite is for, if it still lets someone in. */
function invited(ctx: any, lookup: string): bigint {
  const i = ctx.db.sealedInvite.hash.find(kept(lookup)),
    st = i && stateOf(ctx, i.householdId);
  if (!i || i.until < BigInt(nowMs(ctx))) throw new SenderError("this invite has expired. Ask an admin for a new one");
  if (st.deleteAt > 0n || membersOf(ctx, i.householdId).length >= LIST_MAX)
    throw new SenderError("that household is not letting new people join");
  return i.householdId;
}

function comeIn(ctx: any, householdId: bigint) {
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  addMember(ctx, householdId, null);
  beHere(ctx);
  setStatus(ctx, "");
}

/** Join with an invite. The phone has opened its box by then, and says who it is in its first change. */
export const joinSealed = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  comeIn(ctx, invited(ctx, lookup));
});

/**
 * From one household into another, all or nothing (left first and joined after, a person whose invite had ended in
 * between had neither). box: the change that says they left, for those who stay; empty for the only person of a
 * household, which ends with them.
 */
export const switchSealed = spacetimedb.reducer(
  { lookup: t.string(), home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, { lookup, ...c }) => {
    const s = sealedOf(ctx, c.home),
      to = invited(ctx, lookup),
      me = c.box.length ? mayLeave(ctx) : meOf(ctx);
    if (to === s.householdId) throw new SenderError("you are already in this household");
    if (c.box.length) {
      append(ctx, s, c, "", true);
      dropPerson(ctx, s.householdId, me.accountId);
    } else if (membersOf(ctx, s.householdId).length > 1)
      throw new SenderError("someone else has joined your household. Open the invite again");
    else endNow(ctx, s.householdId);
    comeIn(ctx, to);
  },
);

/**
 * Sign this phone in as the person whose recovery code it has. The code stays: a phone cut off before its first change
 * got through comes back with it, and one that is in makes it work again (Keeper.renew).
 */
export const recoverSealed = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  const x = ctx.db.sealedRecovery.hash.find(kept(lookup)),
    a = x && ctx.db.account.id.find(x.accountId);
  if (!x || !a) throw new SenderError("this recovery code is invalid");
  // A phone of that person that lost its keys, and not its sign-in, starts over.
  if (ctx.db.member.identity.find(ctx.sender)) {
    if (ctx.db.device.identity.find(ctx.sender)?.accountId !== a.id)
      throw new SenderError("this device is already in a household");
    dropDevice(ctx, ctx.sender);
  }
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({ identity: ctx.sender, accountId: a.id, label: "", addedAt: BigInt(nowMs(ctx)) });
  ctx.db.member.insert({ identity: ctx.sender, householdId: x.householdId, name: "", joinedAt: ctx.timestamp });
  beHere(ctx);
  setStatus(ctx, "");
});

/**
 * This person's recovery code: what finds it, and the keys locked to it (ring); '' for none. With the change that puts
 * its public half in the household's state (box), in one step. No change: apps from before 2026-12-24 end a code that
 * way once it was used. The same code again keeps the day it was made.
 */
export const setSealedRecovery = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    box: t.byteArray(),
    lookup: t.string(),
    half: t.string(),
    ring: t.byteArray(),
    anchor: t.byteArray(),
  },
  (ctx, { home, id, rules, epoch, box, lookup, half, ring, anchor }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx);
    if (box.length) append(ctx, s, { id, rules, epoch, box });
    else if (lookup) throw new SenderError("a bad recovery code");
    const old = ctx.db.sealedRecovery.accountId.find(me.accountId),
      hash = lookup && kept(lookup);
    if (old) ctx.db.sealedRecovery.accountId.delete(me.accountId);
    if (!lookup) return;
    if (!HEX64.test(lookup) || !HEX64.test(half)) throw new SenderError("a bad recovery code");
    if (epoch !== s.epoch) throw new SenderError(OLD_KEY);
    ctx.db.sealedRecovery.insert({
      accountId: me.accountId,
      householdId: s.householdId,
      hash,
      epoch,
      at: old?.hash === hash ? old!.at : BigInt(nowMs(ctx)),
      box: keyBoxOf(ring),
      anchor: keyBoxOf(anchor),
      half,
    });
    spend(ctx, s.householdId, ring.length + anchor.length);
  },
);

const LINK_MS = 10 * 60 * 1000;
const DEVICES_MAX = 20;

/**
 * A code for another device of this person's: the change that puts its public half in the household's state (box), and
 * the keys locked with it. '' takes it back.
 */
export const setLink = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    box: t.byteArray(),
    lookup: t.string(),
    key: t.byteArray(),
  },
  (ctx, { home, id, rules, epoch, box, lookup, key }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx);
    if (lookup && !HEX64.test(lookup)) throw new SenderError("a bad code");
    append(ctx, s, { id, rules, epoch, box });
    ctx.db.sealedLink.accountId.delete(me.accountId);
    if (lookup) {
      spend(ctx, s.householdId, key.length);
      ctx.db.sealedLink.insert({
        accountId: me.accountId,
        householdId: s.householdId,
        hash: kept(lookup),
        until: BigInt(nowMs(ctx) + LINK_MS),
        box: keyBoxOf(key),
      });
    }
  },
);

const linkOf = (ctx: any, lookup: string) => {
  const l = ctx.db.sealedLink.hash.find(kept(lookup));
  return l && l.until >= BigInt(nowMs(ctx)) && ctx.db.account.id.find(l.accountId) ? l : null;
};

export const findLink = spacetimedb.procedure(
  { lookup: t.string() },
  t.array(t.object("LinkRow", { home: t.string(), box: t.byteArray() })),
  (ctx, { lookup }) =>
    ctx.withTx(tx => {
      const l = linkOf(tx, lookup),
        s = l && tx.db.sealedHome.householdId.find(l.householdId);
      return s ? [{ home: s.pub, box: l.box }] : [];
    }),
);

/** Sign this device in as the person whose other device made the code. The code is for one device: it goes here. */
export const joinLink = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  const l = linkOf(ctx, lookup);
  if (!l) throw new SenderError("this code has expired. Create a new one on your other device");
  if ([...ctx.db.device.accountId.filter(l.accountId)].length >= DEVICES_MAX)
    throw new SenderError(`you have ${DEVICES_MAX} devices already: remove one first`);
  // One that lost its keys, and not its sign-in, starts over.
  if (ctx.db.member.identity.find(ctx.sender)) {
    if (ctx.db.device.identity.find(ctx.sender)?.accountId !== l.accountId)
      throw new SenderError("this device is already in a household");
    dropDevice(ctx, ctx.sender);
  }
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({ identity: ctx.sender, accountId: l.accountId, label: "", addedAt: BigInt(nowMs(ctx)) });
  ctx.db.member.insert({ identity: ctx.sender, householdId: l.householdId, name: "", joinedAt: ctx.timestamp });
  ctx.db.sealedLink.accountId.delete(l.accountId);
  beHere(ctx);
  setStatus(ctx, "");
});

/**
 * This device alone goes, with the change that says so. Its person has others: by the household's own list, which only
 * the phones can read, and which knows nothing of a device that never got in. So it counts only as the next change
 * after what this one has seen (shared/keeper.ts, signOut).
 */
export const signOutSealed = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), seq: t.u64(), box: t.byteArray() },
  (ctx, c) => {
    const s = sealedOf(ctx, c.home),
      me = meOf(ctx);
    if (s.seq !== c.seq) throw new SenderError(BEHIND);
    if ([...ctx.db.device.accountId.filter(me.accountId)].length < 2)
      throw new SenderError("this is your only device here");
    append(ctx, s, c, "", true);
    dropDevice(ctx, ctx.sender);
    setStatus(ctx, "");
  },
);

/**
 * The server went back to an older copy of its data, and this phone has more: its whole state, as a snapshot at a
 * number past both, starts a new log (docs, "When something does not match"). Only on top of what the phone has just
 * looked at.
 */
export const replaceLog = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    at: t.u64(),
    newLog: t.string(),
    seq: t.u64(),
    chain: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    manifest: t.string(),
    parts: t.array(t.string()),
    keys: t.array(KeyBox),
    recoveries: t.array(RecoveryBox),
  },
  (ctx, { home, log, at, newLog, seq, chain, rules, epoch, manifest, parts, keys, recoveries }) => {
    const s = sealedOf(ctx, home);
    if (s.log !== log || s.seq !== at) throw new SenderError(BEHIND);
    if (rules < s.rules) throw new SenderError(OLD_APP);
    if (!HEX32.test(newLog) || newLog === log || seq <= s.seq || epoch < s.epoch || !HEX64.test(chain))
      throw new SenderError("a bad snapshot");
    let bytes = s.bytes;
    for (let n = s.first; n <= s.seq; n++) {
      const c = ctx.db.sealedChange.key.find(`${s.householdId}:${n}`);
      if (c) {
        bytes -= BigInt(c.box.length);
        ctx.db.sealedChange.key.delete(c.key);
      }
    }
    takeSnapshot(ctx, { ...s, bytes, first: seq + 1n, snap: 0n }, manifest, parts, {
      log: newLog,
      seq,
      chain,
      snap: seq,
      rules,
      epoch,
    });
    handOut(ctx, s, epoch, keys, recoveries);
  },
);

const GONE_DAYS = 30;

/** When no admin has been here for 30 days, anyone in the household can become one. */
export const claimAdmin = spacetimedb.reducer({}, ctx => {
  const me = meOf(ctx),
    today = Math.floor(nowMs(ctx) / 86_400_000);
  if (me.ms.role === "owner") return;
  for (const x of membersOf(ctx, me.householdId))
    if (x.role === "owner" && today - (ctx.db.lastDay.accountId.find(x.accountId)?.day ?? today) <= GONE_DAYS)
      throw new SenderError("an admin of the household was here in the last 30 days");
  ctx.db.membership.id.update({ ...me.ms, role: "owner" });
  for (const x of membersOf(ctx, me.householdId))
    if (x.role === "owner" && x.accountId !== me.accountId) {
      ctx.db.adminBefore.accountId.delete(x.accountId);
      ctx.db.adminBefore.insert({
        accountId: x.accountId,
        householdId: me.householdId,
        until: BigInt(nowMs(ctx) + CLAIM_MS),
      });
    }
  ctx.db.adminClaim.accountId.delete(me.accountId);
  ctx.db.adminClaim.insert({ accountId: me.accountId, householdId: me.householdId, at: BigInt(nowMs(ctx)) });
});
