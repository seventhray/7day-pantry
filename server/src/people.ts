// Households in words, their people and devices: starting one, joining it, admins, codes and recovery.
import { DEFAULT_SECTIONS } from "../../shared/sections.ts";
import { ScheduleAt, SenderError, t } from "spacetimedb/server";
import { TAKEN_OUT, isUnopened } from "../../shared/out.ts";
import { LINK_RE } from "../../shared/calendar.ts";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { spacetimedb } from "./tables.ts";
import { leaveLists } from "./shares.ts";
import { CODE_ALPHABET, checkUid, hereOf, isMoving, memberOf, nowMs, tidy } from "./common.ts";

// The join code is made on the phone from its secure random source. The module's own random numbers are seeded from the
// transaction's time, so a code made here could be guessed.
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{12}$`);

export function setStatus(ctx: any, status: string, failed = false) {
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  const failures = failed ? (s?.failures ?? 0) + 1 : 0;
  const lockedUntil = failures >= 5 ? BigInt(nowMs(ctx) + 15 * 60 * 1000) : failed ? (s?.lockedUntil ?? 0n) : 0n;
  const row = { identity: ctx.sender, status, failures: failures >= 5 ? 0 : failures, lockedUntil };
  if (s) ctx.db.deviceStatus.identity.update(row);
  else ctx.db.deviceStatus.insert(row);
}

/** Default sections for a household that has none, their uids made from its id. It adds its own stores. */
export function seedHousehold(ctx: any, householdId: bigint) {
  if ([...ctx.db.section.householdId.filter(householdId)].length === 0)
    DEFAULT_SECTIONS.forEach((name, i) =>
      ctx.db.section.insert({ uid: `hh${householdId}_sec_${i}`, householdId, name, position: i }),
    );
}

/** This phone joins a household, as its account; a phone without one gets one. */
export function addMember(ctx: any, householdId: bigint, name: string | null, role = "member") {
  const n = tidy(name ?? ""),
    now = BigInt(nowMs(ctx)); // null: an encrypted household's names are not for the server
  if (name !== null && (!n || n.length > 40)) throw new SenderError("a first name is 1 to 40 characters");
  let dev = ctx.db.device.identity.find(ctx.sender);
  if (!dev) {
    const a = ctx.db.account.insert({ id: 0n, name: n, createdAt: now });
    dev = ctx.db.device.insert({ identity: ctx.sender, accountId: a.id, label: "", addedAt: now });
  }
  ctx.db.member.insert({ identity: ctx.sender, householdId, name: n, joinedAt: ctx.timestamp });
  ctx.db.membership.insert({ id: 0n, accountId: dev.accountId, householdId, role, joinedAt: now });
}

export const membersOf = (ctx: any, householdId: bigint): any[] => [
  ...ctx.db.membership.householdId.filter(householdId),
];

/** Accounts for a household from before 2026-12-22: each phone its own, and whoever joined first the owner. */
function ensureAccounts(ctx: any, householdId: bigint) {
  const phones = [...ctx.db.member.householdId.filter(householdId)].sort((a: any, b: any) =>
    a.joinedAt.microsSinceUnixEpoch < b.joinedAt.microsSinceUnixEpoch ? -1 : 1,
  );
  for (const p of phones as any[]) {
    if (ctx.db.device.identity.find(p.identity)) continue;
    const at = p.joinedAt.microsSinceUnixEpoch / 1000n,
      a = ctx.db.account.insert({ id: 0n, name: p.name, createdAt: at });
    ctx.db.device.insert({ identity: p.identity, accountId: a.id, label: "", addedAt: at });
    ctx.db.membership.insert({ id: 0n, accountId: a.id, householdId, role: "member", joinedAt: at });
  }
  const all = membersOf(ctx, householdId);
  if (all.length && !all.some(x => x.role === "owner")) {
    const first = all.reduce((a, b) => (b.joinedAt < a.joinedAt ? b : a));
    ctx.db.membership.id.update({ ...first, role: "owner" });
  }
}

/** This phone's member row and its account's membership. */
export function meOf(ctx: any) {
  const m = hereOf(ctx);
  ensureAccounts(ctx, m.householdId);
  const accountId = ctx.db.device.identity.find(ctx.sender).accountId as bigint;
  const ms = membersOf(ctx, m.householdId).find(x => x.accountId === accountId)!;
  return { householdId: m.householdId as bigint, accountId, name: m.name as string, ms };
}

export function ownerOf(ctx: any) {
  const me = meOf(ctx);
  if (me.ms.role !== "owner") throw new SenderError("only an admin of the household can do that");
  return me;
}

export const stateOf = (ctx: any, householdId: bigint) =>
  ctx.db.householdState.householdId.find(householdId) ?? { householdId, joinOff: false, deleteAt: 0n, deleteBy: "" };

export function putState(ctx: any, row: any) {
  if (ctx.db.householdState.householdId.find(row.householdId)) ctx.db.householdState.householdId.update(row);
  else ctx.db.householdState.insert(row);
}

/**
 * Say to a phone why it is out: without a word from here it takes it that the server lost something, and keeps what it
 * has. When nobody opened its household, it is to keep it: then this names no household.
 */
function tellOut(ctx: any, identity: any, status: string, householdId: bigint) {
  ctx.db.takenOut.identity.delete(identity);
  const pub = isUnopened(status) ? "" : (ctx.db.sealedHome.householdId.find(householdId)?.pub ?? "");
  ctx.db.takenOut.insert({ identity, pub });
  const s = ctx.db.deviceStatus.identity.find(identity),
    row = { identity, failures: 0, lockedUntil: 0n, ...s, status };
  if (s) ctx.db.deviceStatus.identity.update(row);
  else ctx.db.deviceStatus.insert(row);
}

/** Take a phone off its account and out of the household. */
export function dropDevice(ctx: any, identity: any) {
  const m = ctx.db.member.identity.find(identity);
  if (m) tellOut(ctx, identity, TAKEN_OUT, m.householdId);
  ctx.db.member.identity.delete(identity);
  ctx.db.device.identity.delete(identity);
  ctx.db.sealedKey.who.delete(identity.toHexString());
  ctx.db.phoneKey.identity.delete(identity);
}

/**
 * Take a person out of a household. An account in no household goes entirely, with its phones, recovery code and
 * feedback.
 */
export function dropPerson(ctx: any, householdId: bigint, accountId: bigint, why = TAKEN_OUT) {
  for (const x of [...ctx.db.membership.accountId.filter(accountId)])
    if (x.householdId === householdId) ctx.db.membership.id.delete(x.id);
  leaveLists(ctx, householdId, String(accountId));
  const phones = [...ctx.db.device.accountId.filter(accountId)];
  for (const d of phones)
    if (ctx.db.member.identity.find(d.identity)?.householdId === householdId) {
      ctx.db.member.identity.delete(d.identity);
      tellOut(ctx, d.identity, why, householdId);
    }
  if ([...ctx.db.membership.accountId.filter(accountId)].length) return;
  for (const d of phones) {
    ctx.db.device.identity.delete(d.identity);
    ctx.db.syncReported.identity.delete(d.identity);
  }
  for (const c of [...ctx.db.recoveryCode.accountId.filter(accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
  for (const f of [...ctx.db.feedback.accountId.filter(accountId)]) ctx.db.feedback.id.delete(f.id);
  for (const d of phones) {
    ctx.db.sealedKey.who.delete(d.identity.toHexString());
    ctx.db.phoneKey.identity.delete(d.identity);
  }
  ctx.db.sealedRecovery.accountId.delete(accountId);
  ctx.db.sealedLink.accountId.delete(accountId);
  ctx.db.lastDay.accountId.delete(accountId);
  ctx.db.adminClaim.accountId.delete(accountId);
  ctx.db.adminBefore.accountId.delete(accountId);
  ctx.db.account.id.delete(accountId);
}

export const HOMES_A_DAY = 50;

/** Households in words are over: phones on a version from before encryption can start or join none. */
function inWords(ctx: any) {
  if (!ctx.onPhone && !ctx.db.serverRules.id.find(0)?.readable)
    throw new SenderError("this version of the app is no longer supported. Close and reopen the app to update");
}

/**
 * Sees to it that a next look for households nobody opens is set (checkUnopened), and that the day they count from is
 * noted. The look has a time, and no interval: an interval starts over whenever the database does, so on a server that
 * stops for its backup every night it would never be over. One that is overdue comes as the database starts.
 */
export function watchUnopened(ctx: any) {
  const now = nowMs(ctx);
  if (!ctx.db.unopenedSince.id.find(0)) ctx.db.unopenedSince.insert({ id: 0, day: Math.floor(now / 86_400_000) });
  const looks = [...ctx.db.unopenedCheck.iter()];
  if (looks.some(x => x.at.tag === "Time" && x.at.value.microsSinceUnixEpoch > BigInt(now - 86_400_000) * 1000n))
    return;
  nextLook(ctx);
}
/** The next look is a day from now, whatever was set before. */
export function nextLook(ctx: any) {
  for (const x of [...ctx.db.unopenedCheck.iter()]) ctx.db.unopenedCheck.id.delete(x.id);
  ctx.db.unopenedCheck.insert({ id: 0n, at: ScheduleAt.time(BigInt(nowMs(ctx) + 86_400_000) * 1000n) });
}

/** Remember the day a person's phone was last here, and no more than the day. */
export function beHere(ctx: any) {
  const d = ctx.db.device.identity.find(ctx.sender),
    day = Math.floor(nowMs(ctx) / 86_400_000),
    old = d && ctx.db.lastDay.accountId.find(d.accountId);
  if (!d) return;
  watchUnopened(ctx);
  if (old?.day === day) return;
  if (old) ctx.db.lastDay.accountId.update({ ...old, day });
  else ctx.db.lastDay.insert({ accountId: d.accountId, day });
  // Someone who has not been here since this is kept counts from today: else their 30 days would never begin.
  const m = ctx.db.member.identity.find(ctx.sender);
  for (const x of m ? membersOf(ctx, m.householdId) : [])
    if (!ctx.db.lastDay.accountId.find(x.accountId)) ctx.db.lastDay.insert({ accountId: x.accountId, day });
  // Someone is back: a household that was to go because nobody opened it stays.
  const st = m && ctx.db.householdState.householdId.find(m.householdId);
  if (st && st.deleteAt > 0n && !st.deleteBy) putState(ctx, { ...st, deleteAt: 0n });
}
/** Opening the app counts, with nothing changed. */
export const onConnect = spacetimedb.clientConnected(ctx => beHere(ctx));

/** Start a household from this phone, with a Groceries list. */
export const createHousehold = spacetimedb.reducer(
  { householdName: t.string(), memberName: t.string(), listUid: t.string(), code: t.string() },
  (ctx, { householdName, memberName, listUid, code }) => {
    inWords(ctx);
    if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
    checkUid(listUid);
    const name = tidy(householdName) || "Home";
    if (name.length > 40) throw new SenderError("a household name is at most 40 characters");
    if (!CODE_RE.test(code)) throw new SenderError("a bad household code");
    if (ctx.db.household.code.find(code)) throw new SenderError("that household code is taken; try again");
    const h = ctx.db.household.insert({ id: 0n, name, code, createdAt: ctx.timestamp });
    addMember(ctx, h.id, memberName, "owner");
    ctx.db.codeMade.insert({ householdId: h.id, at: BigInt(nowMs(ctx)) });
    ctx.db.list.insert({
      uid: listUid,
      householdId: h.id,
      name: "Groceries",
      position: 0,
      nameAt: BigInt(nowMs(ctx)),
      storeUid: "",
      storeAt: 0n,
    });
    seedHousehold(ctx, h.id);
    setStatus(ctx, "");
  },
);

/** Join with a household's code. A wrong code is a soft message; five in a row lock joining for 15 minutes. */
export const join = spacetimedb.reducer({ code: t.string(), memberName: t.string() }, (ctx, { code, memberName }) => {
  joinWith(
    ctx,
    () =>
      ctx.db.household.code.find(
        String(code ?? "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, ""),
      ),
    memberName,
  );
});

/** The same by the code's SHA-256 (see recoverBy). Only households in words have such codes, and they get fewer. */
export const joinBy = spacetimedb.reducer({ hash: t.string(), memberName: t.string() }, (ctx, { hash, memberName }) => {
  joinWith(
    ctx,
    () => [...ctx.db.household.iter()].find((h: any) => CODE_RE.test(h.code) && hashOfCode(h.code) === hash),
    memberName,
  );
});

function joinWith(ctx: any, find: () => any, memberName: string) {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  if (s && s.lockedUntil > BigInt(nowMs(ctx))) {
    setStatus(ctx, "Too many wrong codes. Try again in 15 minutes.");
    return;
  }
  const h = find();
  if (!h) {
    setStatus(ctx, "This code is invalid or has already been used.", true);
    return;
  }
  const st = stateOf(ctx, h.id);
  if (isMoving(ctx, h.id)) {
    setStatus(ctx, "That household is being encrypted. Try again in a few minutes.");
    return;
  }
  if (st.joinOff || st.deleteAt > 0n) {
    setStatus(ctx, "That household isn't letting new people join. Ask one of its admins.");
    return;
  }
  if (nowMs(ctx) - Number(ctx.db.codeMade.householdId.find(h.id)?.at ?? 0n) > CODE_MS) {
    setStatus(ctx, "That code has expired. A code works for 24 hours: ask an admin of the household for a new one.");
    return;
  }
  ensureAccounts(ctx, h.id);
  addMember(ctx, h.id, memberName);
  setStatus(ctx, "");
}

export const renameMember = spacetimedb.reducer({ memberName: t.string() }, (ctx, { memberName }) => {
  const n = tidy(memberName);
  if (!n || n.length > 40) throw new SenderError("a first name is 1 to 40 characters");
  memberOf(ctx);
  const { accountId } = meOf(ctx);
  ctx.db.account.id.update({ ...ctx.db.account.id.find(accountId)!, name: n });
  for (const d of [...ctx.db.device.accountId.filter(accountId)]) {
    const x = ctx.db.member.identity.find(d.identity);
    if (x) ctx.db.member.identity.update({ ...x, name: n });
  }
});

/**
 * Take a phone out: one of your own, or, for an owner, anyone's. The last phone of a person takes the person out too.
 */
function removePhone(ctx: any, identityHex: string) {
  memberOf(ctx);
  const me = meOf(ctx);
  const x = [...ctx.db.member.householdId.filter(me.householdId)].find(
    (x: any) => x.identity.toHexString() === identityHex,
  ) as any;
  if (!x) return null;
  const theirs = ctx.db.device.identity.find(x.identity).accountId as bigint;
  if (theirs !== me.accountId) {
    ownerOf(ctx);
    mayDrop(
      ctx,
      me.accountId,
      membersOf(ctx, me.householdId).find(y => y.accountId === theirs),
    );
  }
  if ([...ctx.db.device.accountId.filter(theirs)].length > 1) dropDevice(ctx, x.identity);
  else {
    if (theirs === me.accountId)
      throw new SenderError("this is your only device in the household. Leave the household instead");
    dropPerson(ctx, me.householdId, theirs);
  }
  return me;
}

// Phones on a version from before 2026-12-22 call this one.
export const removeMember = spacetimedb.reducer({ identityHex: t.string() }, (ctx, { identityHex }) => {
  removePhone(ctx, identityHex);
});

/**
 * Remove a phone and change the household's code in one step, so the removed phone cannot join again with the code it
 * knew. The new code is made on the phone (the server's random numbers are predictable).
 */
export const removeMemberNewCode = spacetimedb.reducer(
  { identityHex: t.string(), newCode: t.string() },
  (ctx, { identityHex, newCode }) => {
    const me = removePhone(ctx, identityHex);
    if (me) changeCode(ctx, me.householdId, newCode, false);
  },
);

/** Take a person and all their phones out, with a new join code. Owners only. */
export const removePerson = spacetimedb.reducer(
  { accountId: t.u64(), newCode: t.string() },
  (ctx, { accountId, newCode }) => {
    memberOf(ctx);
    const me = ownerOf(ctx);
    if (accountId === me.accountId) throw new SenderError("leave the household instead");
    const x = membersOf(ctx, me.householdId).find(x => x.accountId === accountId);
    if (!x) return;
    mayDrop(ctx, me.accountId, x);
    dropPerson(ctx, me.householdId, accountId);
    changeCode(ctx, me.householdId, newCode, false);
  },
);

export const CLAIM_MS = 30 * 24 * 3600 * 1000;

/** For a month, someone who claimed to be an admin can't demote or remove those who were one before (30 days). */
export function mayDrop(ctx: any, by: bigint, x: any) {
  const until = (id: bigint) => ctx.db.adminBefore.accountId.find(id)?.until ?? 0n,
    now = BigInt(nowMs(ctx));
  if (x && x.accountId !== by && x.role === "owner" && until(x.accountId) > now && until(by) <= now)
    throw new SenderError("someone became an admin by themselves: for 30 days the admins before that stay");
}

/** Make someone an owner, or an owner a member. There is always an owner. */
export const setOwner = spacetimedb.reducer({ accountId: t.u64(), owner: t.bool() }, (ctx, { accountId, owner }) => {
  const me = ownerOf(ctx),
    all = membersOf(ctx, me.householdId),
    x = all.find(x => x.accountId === accountId);
  if (!x) return;
  if (!owner && accountId !== me.accountId) mayDrop(ctx, me.accountId, x);
  if (!owner && !all.some(y => y.role === "owner" && y.accountId !== accountId))
    throw new SenderError("a household needs an admin: promote someone else first");
  ctx.db.membership.id.update({ ...x, role: owner ? "owner" : "member" });
});

export function mayLeave(ctx: any) {
  const me = meOf(ctx),
    others = membersOf(ctx, me.householdId).filter(x => x.accountId !== me.accountId);
  if (!others.length) throw new SenderError("nobody else is in it: delete the household instead");
  if (me.ms.role === "owner" && !others.some(x => x.role === "owner"))
    throw new SenderError("promote someone else to admin first");
  return me;
}

/** Leave the household, with all your phones. */
export const leaveHousehold = spacetimedb.reducer({}, ctx => {
  memberOf(ctx);
  const me = mayLeave(ctx);
  dropPerson(ctx, me.householdId, me.accountId);
  setStatus(ctx, "");
});

export const CODE_MS = 24 * 3600 * 1000;

/** A new code. works: for the next 24 hours, else not at all (after a removal, until an owner makes one). */
function changeCode(ctx: any, householdId: bigint, code: string, works: boolean) {
  if (!CODE_RE.test(code)) throw new SenderError("a bad household code");
  if (ctx.db.household.code.find(code)) throw new SenderError("that household code is taken; try again");
  const h = ctx.db.household.id.find(householdId);
  if (h) ctx.db.household.id.update({ ...h, code });
  const row = { householdId, at: works ? BigInt(nowMs(ctx)) : 0n };
  if (ctx.db.codeMade.householdId.find(householdId)) ctx.db.codeMade.householdId.update(row);
  else ctx.db.codeMade.insert(row);
}

/** A join code that works for 24 hours: the ones before stop working, and joining is on. Owners only. */
export const newCode = spacetimedb.reducer({ newCode: t.string() }, (ctx, { newCode }) => {
  memberOf(ctx);
  const me = ownerOf(ctx),
    st = stateOf(ctx, me.householdId);
  changeCode(ctx, me.householdId, newCode, true);
  if (st.joinOff) putState(ctx, { ...st, joinOff: false });
});

/** Let new people join with the code, or not. Owners only. */
export const setJoining = spacetimedb.reducer({ on: t.bool() }, (ctx, { on }) => {
  const me = ownerOf(ctx);
  putState(ctx, { ...stateOf(ctx, me.householdId), joinOff: !on });
});

/**
 * Make the calendar link, or a new one (the old stops working), or with '' take it away. Owners only: it shows the plan
 * to anyone.
 */
export const setCalendarLink = spacetimedb.reducer({ token: t.string() }, (ctx, { token }) => {
  memberOf(ctx);
  const { householdId } = ownerOf(ctx),
    old = ctx.db.calendarLink.householdId.find(householdId);
  if (token && !LINK_RE.test(token)) throw new SenderError("a bad calendar link");
  if (old) ctx.db.calendarLink.householdId.delete(householdId);
  if (!token) return;
  if (ctx.db.calendarLink.token.find(token)) throw new SenderError("a bad calendar link");
  ctx.db.calendarLink.insert({ householdId, token, at: BigInt(nowMs(ctx)) });
});

/** What kind of phone this is, for its owner's list of phones. */
export const nameDevice = spacetimedb.reducer({ label: t.string() }, (ctx, { label }) => {
  memberOf(ctx);
  meOf(ctx);
  ctx.db.device.identity.update({ ...ctx.db.device.identity.find(ctx.sender)!, label: tidy(label).slice(0, 30) });
});

/** Accounts for a household made before they existed. Does nothing when it has them. */
export const seedAccounts = spacetimedb.reducer({}, ctx => {
  meOf(ctx);
});

/** Keep a new recovery code's hash for this person. The one before stops working. The code itself never comes here. */
export const setRecovery = spacetimedb.reducer({ hash: t.string() }, (ctx, { hash }) => {
  memberOf(ctx);
  const me = meOf(ctx);
  if (!/^[0-9a-f]{64}$/.test(hash) || ctx.db.recoveryCode.hash.find(hash)) throw new SenderError("a bad recovery code");
  for (const c of [...ctx.db.recoveryCode.accountId.filter(me.accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
  ctx.db.recoveryCode.insert({ hash, accountId: me.accountId, at: BigInt(nowMs(ctx)) });
});

/** No recovery code any more: the one written down stops working. */
export const deleteRecovery = spacetimedb.reducer({}, ctx => {
  const me = meOf(ctx);
  for (const c of [...ctx.db.recoveryCode.accountId.filter(me.accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
});

/** Sign this phone in to an account with its recovery code, which is used up. Wrong codes count and lock as in join. */
export const recover = spacetimedb.reducer({ code: t.string(), label: t.string() }, (ctx, { code, label }) => {
  recoverWith(ctx, hashOfCode(code), label);
});

const hashOfCode = (code: string) =>
  bytesToHex(
    sha256(
      utf8ToBytes(
        String(code ?? "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, ""),
      ),
    ),
  );

function recoverWith(ctx: any, hash: string, label: string) {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  if (s && s.lockedUntil > BigInt(nowMs(ctx))) {
    setStatus(ctx, "Too many wrong codes. Try again in 15 minutes.");
    return;
  }
  const c = ctx.db.recoveryCode.hash.find(String(hash));
  const a = c && ctx.db.account.id.find(c.accountId),
    ms = a && [...ctx.db.membership.accountId.filter(a.id)][0];
  if (!c || !a || !ms) {
    setStatus(ctx, "This recovery code is invalid or has already been used.", true);
    return;
  }
  if (isMoving(ctx, ms.householdId)) {
    setStatus(ctx, "That household is being encrypted. Try again in a few minutes.");
    return;
  }
  ctx.db.recoveryCode.hash.delete(c.hash);
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({
    identity: ctx.sender,
    accountId: a.id,
    label: tidy(label).slice(0, 30),
    addedAt: BigInt(nowMs(ctx)),
  });
  ctx.db.member.insert({ identity: ctx.sender, householdId: ms.householdId, name: a.name, joinedAt: ctx.timestamp });
  setStatus(ctx, "");
}

/**
 * The same by the code's SHA-256, which is all the server has of it: a phone never sends a code it was given, since one
 * typed short of a group, or into the wrong box, may be one that opens an encrypted household.
 */
export const recoverBy = spacetimedb.reducer({ hash: t.string(), label: t.string() }, (ctx, { hash, label }) => {
  recoverWith(ctx, hash, label);
});
