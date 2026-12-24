// Encrypted households: what their devices get.
import { t } from "spacetimedb/server";
import { sealedChange, sealedHome, sealedKey, spacetimedb, takenOut } from "./tables.ts";
import { mine } from "./views.ts";
import { PARTS_MAX } from "./sealed.ts";

const homeOf = (ctx: any) => {
  const m = mine(ctx);
  return m ? ctx.db.sealedHome.householdId.find(m.householdId) : undefined;
};

export const mySealed = spacetimedb.view({ name: "my_sealed", public: true }, t.array(sealedHome.rowType), ctx => {
  const s = homeOf(ctx);
  return s ? [s] : [];
});

const TAIL = 12n;

/**
 * The newest changes, one by one by their numbers, so it costs the same however long the log is. The rest is asked for.
 */
export const mySealedTail = spacetimedb.view(
  { name: "my_sealed_tail", public: true },
  t.array(sealedChange.rowType),
  ctx => {
    const s = homeOf(ctx),
      out: any[] = [];
    for (let n = s ? (s.seq > TAIL ? s.seq - TAIL + 1n : 1n) : 1n; s && n <= s.seq; n++) {
      const c = ctx.db.sealedChange.key.find(`${s.householdId}:${n}`);
      if (c && c.box.length < 40_000) out.push(c);
    }
    return out;
  },
);

export const myTakenOut = spacetimedb.view({ name: "my_taken_out", public: true }, t.array(takenOut.rowType), ctx => {
  const o = ctx.db.takenOut.identity.find(ctx.sender);
  return o ? [o] : [];
});

export const mySealedKey = spacetimedb.view(
  { name: "my_sealed_key", public: true },
  t.array(sealedKey.rowType),
  ctx => {
    const k = ctx.db.sealedKey.who.find(ctx.sender.toHexString());
    return k ? [k] : [];
  },
);

/**
 * When the invite ends and when this person's recovery code was made (0 for none), and which plan the calendar link
 * has.
 */
export const mySealedCodes = spacetimedb.view(
  { name: "my_sealed_codes", public: true },
  t.array(t.object("SealedCodesRow", { inviteUntil: t.u64(), recoveryAt: t.u64(), plan: t.string() })),
  ctx => {
    const s = homeOf(ctx),
      d = s && ctx.db.device.identity.find(ctx.sender);
    return s
      ? [
          {
            inviteUntil: [...ctx.db.sealedInvite.householdId.filter(s.householdId)][0]?.until ?? 0n,
            recoveryAt: (d && ctx.db.sealedRecovery.accountId.find(d.accountId)?.at) ?? 0n,
            plan: ctx.db.sealedPlan.householdId.find(s.householdId)?.hash ?? "",
          },
        ]
      : [];
  },
);

/** Per person: the last day a phone of theirs was here, and when they claimed to be an admin (0: they did not). */
export const myLastDays = spacetimedb.view(
  { name: "my_last_days", public: true },
  t.array(t.object("LastDayRow", { accountId: t.u64(), day: t.u32(), claimedAt: t.u64() })),
  ctx => {
    const m = mine(ctx);
    return m
      ? [...ctx.db.membership.householdId.filter(m.householdId)].map((x: any) => ({
          accountId: x.accountId,
          day: ctx.db.lastDay.accountId.find(x.accountId)?.day ?? 0,
          claimedAt: ctx.db.adminClaim.accountId.find(x.accountId)?.at ?? 0n,
        }))
      : [];
  },
);

/** An answer stops after about this many bytes, always with at least one row; the phone asks again for the rest. */
export const ANSWER_BYTES = 400_000;

export const sealedChanges = spacetimedb.procedure(
  { after: t.u64() },
  t.array(sealedChange.rowType),
  (ctx, { after }) =>
    ctx.withTx(tx => {
      const s = homeOf(tx),
        out: any[] = [];
      let bytes = 0;
      for (let n = after + 1n; s && n <= s.seq && bytes < ANSWER_BYTES; n++) {
        const c = tx.db.sealedChange.key.find(`${s.householdId}:${n}`);
        if (!c) break;
        out.push(c);
        bytes += c.box.length;
      }
      return out;
    }),
);

export const sealedParts = spacetimedb.procedure(
  { ids: t.array(t.string()) },
  t.array(t.object("PartRow", { id: t.string(), epoch: t.u32(), box: t.byteArray() })),
  (ctx, { ids }) =>
    ctx.withTx(tx => {
      const s = homeOf(tx),
        out: any[] = [];
      let bytes = 0;
      for (const id of s ? ids.slice(0, PARTS_MAX) : []) {
        const p = tx.db.sealedPart.key.find(`${s.householdId}:${id}`);
        if (!p) continue;
        out.push({ id, epoch: p.epoch, box: p.box });
        if ((bytes += p.box.length) >= ANSWER_BYTES) break;
      }
      return out;
    }),
);
