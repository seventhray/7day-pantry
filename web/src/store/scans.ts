// Receipts being read or reviewed (../scans.ts), and what the device or the server may do to read them. What is done
// with them on the screen is in receipts.ts.
import { keyOf } from "../parse.ts";
import { keepScans } from "../scans.ts";
import { composeReceipt, shortList } from "../../../shared/receipt-names.ts";
import { report as reportError } from "../crash.ts";
import { has } from "../extras.ts";
import { readOnPhone } from "../phone-ocr.ts";
import { DB, app, bump, idOf, load, myToken, save } from "./base.ts";
import { disk } from "./storage.ts";
import { knownReadable } from "./household.ts";
import { currencyAt } from "./region.ts";
import { shown } from "./shown.ts";

/** Receipts are read on this device: in an encrypted household, always. */
export const phoneReads = () => !knownReadable();

/** A receipt can be read: here, or on the server. */
export const readsReceipts = () => has("receipts") || (phoneReads() && has("reader"));

/**
 * Whether the server may be asked what a receipt's new lines are, in an encrypted household: it sees their words, and
 * item names they may be.
 */
export const mayName = () => has("names") && (knownReadable() || load<boolean>("list.mayName", false) === true);

export function setMayName(on: boolean) {
  save("list.mayName", on);
  bump();
}

/** All the household has taught that names a receipt's lines, as the server would use it (gateway/jobs.ts, namesOf). */
function taught() {
  const d = shown(),
    name = new Map(d.known.map(k => [keyOf(k.name), k.name])),
    codes = new Map<string, string>();
  for (const p of d.storePrices) {
    const n = name.get(p.key);
    if (p.code && n) {
      codes.set(p.code, n);
      codes.set(p.code.replace(/^0+/, ""), n);
    }
  }
  const also = new Map(
    (d.also ?? []).flatMap(a => {
      const n = name.get(a.target);
      return n ? [[a.name.toLowerCase(), n] as const] : [];
    }),
  );
  return {
    known: [
      ...new Set([
        ...d.items.map(x => x.name),
        ...d.known.map(k => k.name),
        ...(d.also ?? []).filter(a => name.has(a.target)).map(a => a.name),
      ]),
    ],
    names: new Map((d.printed ?? []).map(p => [p.text, p.name])),
    codes,
    also,
  };
}

/** Receipts being read or reviewed (scans.ts). Reading goes on while the app is used for something else, or closed. */
export const scans = keepScans({
  disk,
  name: DB,
  token: myToken,
  household: () => app.cache.household?.id ?? "",
  sealed: () => !knownReadable(),
  currency: () => currencyAt(),
  namesFor: lines => (mayName() ? shortList(lines, taught().known) : null),
  broke: e => {
    console.warn("[list] receipt:", e);
    reportError("error", e);
  },
  phone: async (photo, signal, now) =>
    phoneReads()
      ? !has("reader")
        ? "failed"
        : readOnPhone(
            new Blob([photo], { type: "image/jpeg" }),
            {
              stores: app.cache.stores.map(s => s.name),
              currency: currencyAt(),
              money: new Map(
                app.cache.stores.filter(s => currencyAt(s.uid) !== currencyAt()).map(s => [s.name, currencyAt(s.uid)]),
              ),
            },
            signal,
            now,
          )
      : "off",
  compose: (raw, currency, said) => composeReceipt(raw, { currency, ...taught() }, new Map(Object.entries(said))),
  waiting: id => !app.outboxRead || app.outbox.some(o => idOf(o) === id),
  changed: () => bump(),
});
