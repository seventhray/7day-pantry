// Receipts being read or reviewed (../scans.ts), and what the device or the server may do to read them. What is done
// with them on the screen is in receipts.ts.
import { keyOf } from "../parse.ts";
import { keepScans } from "../scans.ts";
import { codesOf, composeReceipt, unreadLines } from "../../../shared/receipt-names.ts";
import type { RawReceipt } from "../../../shared/receipt-ocr.ts";
import { report as reportError } from "../crash.ts";
import { DEMO } from "../demo-apart.ts";
import { has } from "../extras.ts";
import { readOnPhone } from "../phone-ocr.ts";
import { DB, app, bump, idOf, load, myToken, save } from "./base.ts";
import { disk } from "./storage.ts";
import { knownReadable } from "./household.ts";
import { currencyAt } from "./region.ts";
import { askable, askNames, asksNames, othersCall } from "./shared-names.ts";
import { shown } from "./shown.ts";

/** Receipts are read on this device: in an encrypted household, always. */
export const phoneReads = () => !knownReadable();

/** A receipt can be read: here, or on the server. */
export const readsReceipts = () => has("receipts") || (phoneReads() && has("reader"));

/** All the household has taught that names a receipt's lines, as the server would use it (gateway/jobs.ts, namesOf). */
function taught() {
  const d = shown(),
    name = new Map(d.known.map(k => [keyOf(k.name), k.name])),
    store = new Map(d.stores.map(s => [s.uid, s.name])),
    codes = codesOf(
      d.storePrices.flatMap(p => {
        const item = name.get(p.key);
        return item && p.code ? [{ code: p.code, store: store.get(p.storeUid) ?? "", item }] : [];
      }),
    );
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

/** The lines of a receipt nothing here can name, for the server's language model. */
const unread = (raw: RawReceipt, currency: string) =>
  has("names") && !DEMO ? askable(unreadLines(raw, { currency, ...taught(), shared: othersCall }), raw.store) : [];
/** Receipts being read or reviewed (scans.ts). Reading goes on while the app is used for something else, or closed. */
export const scans = keepScans({
  disk,
  name: DB,
  token: myToken,
  household: () => app.cache.household?.id ?? "",
  sealed: () => !knownReadable(),
  currency: () => currencyAt(),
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
  compose: (raw, currency, said) => composeReceipt(raw, { currency, ...taught(), shared: othersCall, said }),
  readLines: async (raw, currency, signal) => {
    const lines = asksNames() ? unread(raw, currency) : [];
    return lines.length ? askNames(lines, signal) : null;
  },
  waiting: id => !app.outboxRead || app.outbox.some(o => idOf(o) === id),
  changed: () => bump(),
});
