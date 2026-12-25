// A new database in the place of an old one, whose files still hold what was written before households were encrypted
// (scripts/fresh-db.sh). Only for the database's owner, and only until it is done.
import { ScheduleAt, SenderError, t } from "spacetimedb/server";
import { spacetimedb } from "./tables.ts";
import { watchUnopened } from "./people.ts";

export const init = spacetimedb.init(ctx => {
  ctx.db.owner.insert({ id: 0, identity: ctx.sender, open: true });
});

function opened(ctx: any) {
  const o = ctx.db.owner.id.find(0);
  if (!o?.open || !o.identity.isEqual(ctx.sender)) throw new SenderError("this database takes no rows");
  return o;
}

/** What is carried over: who is who, and what only the phones can read. No table with a household's words. */
const CARRIED = [
  "household",
  "member",
  "account",
  "device",
  "membership",
  "householdState",
  "deviceStatus",
  "sealedHome",
  "sealedChange",
  "sealedPart",
  "sealedKey",
  "sealedInvite",
  "sealedRecovery",
  "sealedPlan",
  "lastDay",
  "unopenedSince",
  "adminClaim",
  "adminBefore",
  "oldApp",
  "takenOut",
  "calendarLink",
  "syncStat",
  "syncReported",
  "feedback",
  "sealedLink",
  "sealedUse",
  "serverRules",
  "homeDay",
];

/** The numbers given out so far are not given out again. Before any row comes. */
export const loadStart = spacetimedb.reducer(
  { household: t.u64(), account: t.u64(), membership: t.u64(), feedback: t.u64() },
  (ctx, past) => {
    opened(ctx);
    const db: any = ctx.db,
      blank: Record<string, object> = {
        household: { name: "", code: "none", createdAt: ctx.timestamp },
        account: { name: "", createdAt: 0n },
        membership: { accountId: 0n, householdId: 0n, role: "", joinedAt: 0n },
        feedback: { householdId: 0n, accountId: 0n, name: "", text: "", version: "", phone: "", at: 0n, told: true },
      };
    for (const [tb, row] of Object.entries(blank))
      for (let id = 0n; id < (past as any)[tb];) {
        id = db[tb].insert({ id: 0n, ...row }).id;
        db[tb].id.delete(id);
      }
  },
);

/**
 * Rows as text: what JSON has no way to say is said as { n: number }, { i: identity }, { t: time in microseconds }, {
 * b: bytes in hex }.
 */
export const loadRows = spacetimedb.reducer(
  { table: t.string(), rows: t.array(t.string()) },
  (ctx, { table, rows }) => {
    const like = opened(ctx);
    if (!CARRIED.includes(table)) throw new SenderError("not a table to carry over");
    const value = (v: any): any => {
      if (!v || typeof v !== "object") return v;
      if ("n" in v) return BigInt(v.n);
      if ("i" in v) return new like.identity.constructor(v.i);
      if ("t" in v) return new (ctx.timestamp as any).constructor(BigInt(v.t));
      return Uint8Array.from(v.b.match(/../g) ?? [], (x: string) => parseInt(x, 16));
    };
    for (const r of rows)
      (ctx.db as any)[table].insert(Object.fromEntries(Object.entries(JSON.parse(r)).map(([k, v]) => [k, value(v)])));
  },
);

/** More of a box that is too long for one call: added to what its row has. */
export const loadBox = spacetimedb.reducer(
  { table: t.string(), key: t.string(), more: t.string() },
  (ctx, { table, key, more }) => {
    opened(ctx);
    const tb = table === "sealedPart" ? (ctx.db.sealedPart as any) : (ctx.db.sealedChange as any),
      r = tb.key.find(key);
    if (!r) throw new SenderError("no such row");
    const add = Uint8Array.from(more.match(/../g) ?? [], (x: string) => parseInt(x, 16)),
      box = new Uint8Array(r.box.length + add.length);
    box.set(r.box);
    box.set(add, r.box.length);
    tb.key.update({ ...r, box });
  },
);

/**
 * All of it is here: the database is closed to this for good, households being deleted are again, and the daily look for
 * those nobody opens is set.
 */
export const loadDone = spacetimedb.reducer({}, ctx => {
  ctx.db.owner.id.update({ ...opened(ctx), open: false });
  for (const st of [...ctx.db.householdState.iter()])
    if (st.deleteAt > 0n)
      ctx.db.householdEnd.insert({ id: 0n, at: ScheduleAt.time(st.deleteAt * 1000n), householdId: st.householdId });
  watchUnopened(ctx);
});
