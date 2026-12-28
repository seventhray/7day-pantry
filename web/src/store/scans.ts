// Receipts being read or reviewed (../scans.ts), and what the device or the server may do to read them. What is done
// with them on the screen is in receipts.ts.
import { keyOf } from "../parse.ts";
import { keepScans, type Asked } from "../scans.ts";
import { asRead, codesOf, composeReceipt, numberedLines, unreadLines } from "../../../shared/receipt-names.ts";
import { readBefore } from "../../../shared/product-words.ts";
import type { RawReceipt } from "../../../shared/receipt-ocr.ts";
import { report as reportError } from "../crash.ts";
import { DEMO } from "../demo-apart.ts";
import { has } from "../extras.ts";
import { readOnPhone } from "../phone-ocr.ts";
import { receiptScript } from "../receipt-script.ts";
import { DB, app, bump, idOf, load, myToken, save } from "./base.ts";
import { disk } from "./storage.ts";
import { knownReadable } from "./household.ts";
import { library, loadLibrary, productsOf, productsSay } from "./library.ts";
import { currencyAt } from "./region.ts";
import { askable, askNames, asksNames, othersCall } from "./shared-names.ts";
import { othersPaid } from "./shared-prices.ts";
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
    offers: d.storePrices.flatMap(p => {
      const item = name.get(p.key),
        at = store.get(p.storeUid);
      return item && at ? [{ store: at, item, product: p.product, cents: p.price }] : [];
    }),
    codes,
    also,
  };
}

/** All this device knows by itself. meant: what the products say of these lines. */
const known = (currency: string, { meant }: Pick<Asked, "meant"> = {}) => ({
  currency,
  ...taught(),
  shared: othersCall,
  paid: othersPaid,
  library: meant && library() ? readBefore(meant, library()!) : library(),
});
/** The lines of a receipt nothing here can name, for the server's language model. */
const unread = (raw: RawReceipt, currency: string, { numbers, meant }: Asked) =>
  has("names") ? askable(unreadLines(raw, { ...known(currency, { meant }), numbers }), raw.store) : [];
/** Receipts being read or reviewed (scans.ts). Reading goes on while the app is used for something else, or closed. */
export const scans = keepScans({
  disk,
  name: DB,
  token: myToken,
  household: () => app.cache.household?.id ?? "",
  sealed: () => !knownReadable(),
  currency: () => currencyAt(),
  script: receiptScript,
  broke: e => {
    console.warn("[list] receipt:", e);
    reportError("error", e);
  },
  phone: async (photo, signal, now) => {
    await loadLibrary();
    return phoneReads()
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
      : "off";
  },
  compose: (raw, currency, asked) => composeReceipt(raw, { ...known(currency, asked), ...asked }),
  readLines: async (raw, currency, signal) => {
    if (DEMO) return null;
    await loadLibrary();
    const words = library(),
      meant = has("numbers") && words ? await productsSay(asRead(raw, words), signal) : undefined;
    if (!asksNames()) return { meant };
    const coded = has("numbers") ? numberedLines(raw, known(currency, { meant })) : [],
      found = coded.length ? await productsOf(coded, signal) : {},
      numbers = found === "signal" ? {} : found,
      lines = unread(raw, currency, { numbers, meant });
    // With no signal, only a line nothing here can name is worth waiting for.
    if (!lines.length) return { numbers, meant };
    if (found === "signal") return found;
    const said = await askNames(lines, signal);
    return said === "signal" || said === "turn" ? said : { numbers, meant, said: said ?? {} };
  },
  waiting: id => !app.outboxRead || app.outbox.some(o => idOf(o) === id),
  changed: () => bump(),
});
