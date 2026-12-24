// What receipts have taught, and which were applied.
import { SenderError, t } from "spacetimedb/server";
import { spacetimedb } from "./tables.ts";
import { clampAt, memberOf, seen } from "./common.ts";

const RECEIPTS_KEPT = 500;

/** A receipt was confirmed. Again: the first time stays. */
export const noteReceipt = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), print: t.string() },
  (ctx, { changeId, clientAt, print }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n || !/^[0-9a-f]{16}$/.test(print)) return;
    const hk = `${m.householdId}:${print}`;
    if (ctx.db.receiptDone.hk.find(hk)) return;
    ctx.db.receiptDone.insert({ hk, householdId: m.householdId, print, at: clientAt, by: m.name });
    const all = [...ctx.db.receiptDone.householdId.filter(m.householdId)];
    if (all.length > RECEIPTS_KEPT)
      for (const r of all.sort((a: any, b: any) => (a.at < b.at ? -1 : 1)).slice(0, all.length - RECEIPTS_KEPT))
        ctx.db.receiptDone.hk.delete(r.hk);
  },
);

const RECEIPT_NAMES_MAX = 3000; // per household: the oldest go first

/** A receipt applied on the phone: each line's words and the item it was. Up to 120 lines. */
export const learnReceipt = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    pairs: t.array(t.object("ReceiptPair", { text: t.string(), name: t.string() })),
  },
  (ctx, { changeId, clientAt, pairs }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (pairs.length > 120) throw new SenderError("a receipt is up to 120 lines");
    for (const p of pairs) {
      const text = String(p.text),
        name = String(p.name).trim();
      if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]{0,59}$/u.test(text) || !name || name.length > 80) continue;
      const hk = `${m.householdId}:${text}`,
        old = ctx.db.receiptName.hk.find(hk);
      if (old) {
        if (old.at <= clientAt) ctx.db.receiptName.hk.update({ ...old, name, at: clientAt });
      } else ctx.db.receiptName.insert({ hk, householdId: m.householdId, text, name, at: clientAt });
    }
    const rows = [...ctx.db.receiptName.householdId.filter(m.householdId)];
    if (rows.length > RECEIPT_NAMES_MAX) {
      rows.sort((a: any, b: any) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      for (const r of rows.slice(0, rows.length - RECEIPT_NAMES_MAX)) ctx.db.receiptName.hk.delete(r.hk);
    }
  },
);
