// Scanning a receipt, and checking what was read before it is saved.
import { useState, useMemo, useEffect, useLayoutEffect } from "react";
import { Dots, Typed, Careful } from "./fields.tsx";
import { fixedNumber, plainNumber, dayAndDate } from "../locale.ts";
import { MAX_PRICE } from "../../../shared/money.ts";
import { countedIn, IGNORED, receiptPrint } from "../../../shared/receipt-names.ts";
import { textKey, plainName, likeness } from "../../../shared/receipt-ocr.ts";
import { plainWords } from "../../../shared/receipt-words.ts";
import { sameCode } from "../../../shared/same-product.ts";
import { parseSize, readSize } from "../../../shared/read-size.ts";
import { priceFits } from "../../../shared/totals.ts";
import { DEMO } from "../demo-apart.ts";
import { has } from "../extras.ts";
import { money, plain, readPrice, typedNumber, longDate, sizeText, unitWord } from "../format.ts";
import { useFoot } from "../hooks.ts";
import { type Op, asSpelled, called, isProduct, receiptOffer, sameSize } from "../overlay.ts";
import { upTo } from "../../../shared/letters.ts";
import { keyOf, MAX_AMOUNT } from "../parse.ts";
import { readerMb } from "../phone-ocr.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { CameraIcon, DownIcon, PlusIcon } from "./icons.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { sortedStores } from "./Stores.tsx";
import { apart, commas, t, many, w, together } from "../words.ts";
import { rich } from "./rich.tsx";
import { heard } from "../heard.ts";

/**
 * Scan a paper receipt: take or pick a photo, wait a few seconds while the server reads it, then check each line's
 * match. Applying marks the matched items bought at the store with the price paid, adds the rest as bought (or skips
 * them), and records each price and package size at the store, so the next trip knows them.
 */
type Draft = S.Draft;

type Scan = S.Scan;

const receiptName = (r: S.Receipt) =>
  r.store ? t("{store} receipt", { store: r.store.length > 24 ? `${upTo(r.store, 23)}…` : r.store }) : t("Receipt");

/** Receipts being read, or read and waiting, at the top of every tab. One line each, the same height
 *  throughout, so nothing moves when one is ready. */
/** What a refused change was about, in a few words. */
const refusedName = (op: Op, d: ReturnType<typeof S.useList>) =>
  String(
    op.args.name ||
      d.items.find(x => x.uid === op.args.itemUid)?.name ||
      (op.reducer === "learnReceipt" ? t("Names for next time") : t("A change")),
  );

export function ScanNotes({ onOpen }: { onOpen: (id: string) => void }) {
  const d = S.useList();
  return (
    <>
      {d.scans
        .filter(s => !s.applied || s.refused?.length)
        .map(s => {
          const paid =
            s.receipt && s.receipt.total > 0
              ? `, ${money(s.receipt.total, d.stores.find(x => x.name === s.receipt!.store)?.uid ?? "")}`
              : "";
          const [what, more, button] = s.refused?.length
            ? [t("Receipt partly saved"), many(s.refused.length, "{n} change", "{n} changes"), t("Show")]
            : s.error
              ? [t("Receipt not read"), "", t("Show")]
              : s.receipt
                ? [
                    t("{receipt} ready", { receipt: receiptName(s.receipt) }),
                    `${t("{n} lines", { n: s.receipt.lines.length })}${paid}`,
                    t("Review"),
                  ]
                : s.asks
                  ? [t("Couldn't read the receipt on this device"), "", t("Show")]
                  : [
                      s.waits === "signal"
                        ? t("Receipt waiting for a connection")
                        : s.waits === "reader"
                          ? t("Downloading the receipt reader…")
                          : s.waits === "turn" || s.ahead
                            ? t("Receipt in queue")
                            : t("Reading receipt…"),
                      "",
                      t("Show"),
                    ];
          return (
            <div
              key={s.id}
              className={`incoming scan-note${s.refused?.length || s.error || (!s.receipt && s.asks) ? " bad" : s.receipt ? "" : " busy"}`}
              role="status"
            >
              <span className="scan-what">
                <b>{what}</b>
                {more && <span className="muted">{more}</span>}
              </span>
              <button
                className="plain small"
                aria-label={button === t("Review") ? t("Review the receipt") : t("Show the receipt")}
                onClick={() => onOpen(s.id)}
              >
                {button}
              </button>
            </div>
          );
        })}
    </>
  );
}

/**
 * A paper receipt. The lines show as soon as they are read, a second or two after the photo arrives; matches to the
 * household's items and plain names fill in behind them, never over a line the person has changed. Every line's item,
 * name, quantity and price can be put right, and the sums follow. Nothing is saved before Confirm.
 *
 * The scan is not this sheet's (scans.ts): Hide, Back or closing the app leave it going, with what was changed, and
 * ScanNotes leads back here. Only Cancel ends it.
 */
/** Why the photo is still not read, when the person is asked what to do with it. */
const ASKS: Record<string, string> = {
  fetching: w("The receipt reader ({size} MB) is still downloading."),
  absent: w("Couldn't download the receipt reader ({size} MB)."),
  full: w("Not enough storage on this device for the receipt reader ({size} MB)."),
  nothing: w("No text found in the photo."),
  slow: w("Reading the photo on this device took too long."),
  paused: w("This device had trouble with your last receipts, so it didn't try this one."),
};

const UNREAD = w("The server read this receipt because this device couldn't.");
const BY_SERVER: Record<string, string> = {
  fetching: w("The server read this receipt because the receipt reader was still downloading."),
  absent: w("The server read this receipt because the receipt reader couldn't be downloaded."),
  full: w("The server read this receipt because this device doesn't have enough storage for the receipt reader."),
  paused: UNREAD,
  slow: UNREAD,
  failed: UNREAD,
  nothing: UNREAD,
};

/** What sharing sends, for the question here and the setting. */
export const whatIsShared = () =>
  t("Shares printed text, product names and prices with all users. Your name, account and household aren't sent.");

/** What a weighed line weighs. null for the others. */
const weightOf = (l: Draft["l"]) => (l.weight ? parseSize(l.weight) : null);

/** A review kept from before 1.7.0, when the price of a line was its total. */
function sinceTotals(x: Draft & { price?: string }): Draft {
  if (x.price === undefined) return x;
  const { price, ...rest } = x,
    weight = weightOf(x.l),
    qty = weight?.qty ?? Math.max(1, Math.round(typedNumber(x.qty)) || 1),
    total = readPrice(price);
  return {
    ...rest,
    qty: plainNumber(qty, 4),
    ...(total === x.l.total ? {} : { each: total ? plain(Math.round(total / qty)) : "" }),
  };
}

/** Who read a receipt, on a device that reads them itself. */
function HereNote({ scan }: { scan: Scan }) {
  const said = !S.phoneReads()
    ? ""
    : scan.ms
      ? t("Read on this device in {n} s. The photo wasn't sent.", { n: fixedNumber(scan.ms / 1000, 1) })
      : BY_SERVER[scan.byServer ?? ""];
  return said ? (
    <p className="muted small-note" role="status">
      {said}
    </p>
  ) : null;
}

export function ReceiptSheet({
  listUid: onList,
  scanId,
  onScan,
  onClose,
}: {
  listUid: string;
  scanId: string;
  onScan: (id: string) => void;
  onClose: () => void;
}) {
  const d = S.useList();
  const scan = d.scans.find(x => x.id === scanId),
    listUid = d.lists.some(l => l.uid === scan?.listUid) ? scan!.listUid : onList;
  const [storeUid, setStoreUid] = useState(scan?.review?.storeUid ?? "");
  // Its amounts in the coins of the store's currency, whichever store is picked: the printed numbers stay.
  const asRead = scan?.receipt,
    storeCurrency = S.currencyAt(storeUid),
    receipt = useMemo(
      () => (asRead ? countedIn(asRead, asRead.currency ?? S.region().currency, storeCurrency) : null),
      [asRead, storeCurrency],
    );
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState(""),
    [opening, setOpening] = useState(false);
  const [summary, setSummary] = useState(""),
    [ask, setAsk] = useState<Ask>(null);
  const step = summary
      ? "done"
      : scan?.refused?.length
        ? "refused"
        : opening
          ? "reading"
          : !scan || scan.error
            ? "pick"
            : receipt
              ? "review"
              : "reading",
    naming = !!scan && !scan.whole;
  const [, tick] = useState(0);
  useEffect(() => {
    if (step !== "reading") return;
    const t = setInterval(() => tick(n => n + 1), 500);
    return () => clearInterval(t);
  }, [step]); // the bar
  const seconds = scan?.began ? (Date.now() - scan.began) / 1000 : 0;
  const stores = sortedStores(d);
  const items = d.items.filter(x => d.lists.some(l => l.uid === x.listUid)),
    storeName = stores.find(s => s.uid === storeUid)?.name ?? "";

  /**
   * What each line is at first: the server's match, on this list and not yet bought first, else from History; no match
   * is a new product. Which line gets an item two could be is the server's to say (oneEach in receipt-ocr.ts).
   */
  const draft = (rc: S.Receipt, old: Draft[]): Draft[] => {
    const rank = (a: Item, b: Item) =>
      Number(b.listUid === listUid) - Number(a.listUid === listUid) || Number(a.checked) - Number(b.checked);
    old = old.map(o =>
      o.touched && !SPECIAL.has(o.choice) && !o.choice.startsWith("line:") && !items.some(x => x.uid === o.choice)
        ? { ...o, choice: "new" }
        : o,
    ); // taken off the list meanwhile
    const read = rc.lines.map((l, i): Draft => {
      if (old[i]?.touched) return { ...old[i], l: { ...old[i].l, total: l.total, each: l.each, discount: l.discount } };
      const fields = { l, name: l.match || l.name, qty: plainNumber(weightOf(l)?.qty ?? l.qty, 4), touched: false };
      if (l.fee) return { ...fields, choice: "skip" };
      const k = called(d.also, d.known, l.match || l.name).key,
        on = items.filter(x => x.key === k).sort(rank)[0],
        past = d.known.find(x => keyOf(x.name) === k);
      return on
        ? { ...fields, choice: on.uid }
        : past
          ? { ...fields, choice: "past", name: past.name }
          : { ...fields, choice: l.aside ? "skip" : "new" };
    });
    return [...read, ...old.slice(rc.lines.length)];
  };
  // What is read arrives in steps, and may have arrived while this was closed.
  useLayoutEffect(() => {
    if (!receipt) return;
    // The store: one whose name the receipt's store name contains (or the other way round), else the list's store.
    const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
    const guess =
      stores.find(
        s =>
          flat(receipt.store) &&
          (flat(receipt.store).includes(flat(s.name)) || flat(s.name).includes(flat(receipt.store))),
      )?.uid ??
      d.lists.find(l => l.uid === listUid)?.storeUid ??
      stores[0]?.uid ??
      "";
    setStoreUid(was => was || guess);
    setDrafts(old => draft(receipt, old.length ? old : (scan?.review?.drafts ?? []).map(sinceTotals)));
  }, [scan?.id, receipt]);
  useEffect(() => {
    if (scan && drafts.length) S.keepReview(scan.id, { storeUid, drafts });
  }, [drafts, storeUid]);
  const read = async (file: File) => {
    if (scan?.error) S.dropScan(scan.id);
    setError("");
    setOpening(true);
    setDrafts([]);
    setStoreUid("");
    const r = await S.scanReceipt(file, onList);
    setOpening(false);
    if (r.id) onScan(r.id);
    else setError(r.error ?? "");
  };

  const change = (i: number, c: Partial<Draft>) =>
    setDrafts(drafts.map((x, j) => (j === i ? { ...x, ...c, touched: true } : x)));
  const addLine = () =>
    setDrafts([
      ...drafts,
      {
        l: { text: "", name: "", match: "", qty: 1, total: 0, each: 0, size: "", weight: "", code: "" },
        choice: "new",
        name: "",
        qty: "1",
        touched: true,
      },
    ]);
  // The line's total is what the receipt prints and what its sums confirm. The price of one follows from it, also when
  // the quantity is put right, until the person writes a price of one: then the total follows from that.
  const qtyOf = (x: Draft) => {
      const n = typedNumber(x.qty),
        weight = weightOf(x.l);
      return Math.min(MAX_AMOUNT, weight ? (n > 0 ? n : weight.qty) : Math.max(1, Math.round(n) || 1));
    },
    sameQty = (x: Draft) => qtyOf(x) === (weightOf(x.l)?.qty ?? x.l.qty),
    readEach = (x: Draft) =>
      x.l.total <= 0
        ? -1
        : sameQty(x) && !x.l.discount && !!x.l.weight === !!weightOf(x.l) && x.l.each > 0
          ? x.l.each
          : Math.round(x.l.total / qtyOf(x)),
    eachOf = (x: Draft) =>
      x.each === undefined ? readEach(x) : x.each.trim() ? (readPrice(x.each, storeUid) ?? -1) : -1,
    priceOf = (x: Draft) => {
      const each = eachOf(x);
      return each < 0 ? -1 : each === readEach(x) ? x.l.total : Math.min(MAX_PRICE, Math.round(each * qtyOf(x)));
    },
    /** "/lb" for weighed food, else "". */
    perOf = (x: Draft) => {
      const unit = weightOf(x.l)?.unit;
      return unit ? `/${unitWord(unit)}` : "";
    };
  // Tax: on top of the lines, or in them already (Receipt.taxed). The lines are checked against the receipt's sum of
  // the same kind.
  const sum = drafts.reduce((a, x) => a + Math.max(0, priceOf(x)), 0),
    tax = receipt?.tax ?? 0,
    rounding = receipt?.rounding ?? 0,
    added = receipt?.taxed === "added";
  const goals = !receipt
    ? []
    : added
      ? [receipt.subtotal > 0 ? receipt.subtotal : receipt.total > 0 ? receipt.total - rounding - tax : -1]
      : [receipt.total > 0 ? receipt.total - rounding : -1, receipt.subtotal];
  const goal = goals.find(g => g > 0) ?? -1,
    // Coupons at the end and "$4 off" are off the whole receipt, unless its lines say so themselves.
    off = receipt?.off && !goals.some(g => g > 0 && Math.abs(sum - g) <= 2) ? receipt.off : 0,
    agree = goal < 0 || goals.some(g => g > 0 && Math.abs(sum - off - g) <= 2);
  const inStore = (n: number) => money(n, storeUid);

  const print = useMemo(() => (asRead ? receiptPrint(asRead) : ""), [asRead]),
    again = print ? d.receipts?.find(x => x.print === print) : undefined;
  const apply = () => {
    if (receipt && scan && storeUid) S.confirmScan(scan.id, print, record);
  };
  const record = () => {
    let matched = 0,
      fresh = 0;
    const paid: S.Paid[] = [], // for the shared list, where that is on
      learned: { text: string; name: string }[] = []; // the receipt dictionary: these words are this item
    const made = new Map<string, string>(); // new products of this receipt, for a second line of the same
    // Several lines may be one item: three cheeses under Shredded cheese. Each is a product of its own at the store,
    // with its price; the item's price paid is its first line's.
    const shared = (x: Draft) =>
      drafts.some(
        y => y !== x && y.choice !== "skip" && keyOfLine(y) === keyOfLine(x) && textKey(y.l.text) !== textKey(x.l.text),
      );
    const known = [...d.storePrices],
      sums = new Map<string, { total: number; discount: number; qty: number; unit: string }>(),
      priced = new Set<string>(),
      written = new Map<string, string>(); // written: an offer's uid to the words of the line it is from
    const printed = (t: string) => (/\p{Ll}/u.test(t) ? t : plainName(t));
    for (const x of drafts) {
      const { l } = x,
        y = settled(x),
        choice = y.choice,
        total = priceOf(x),
        one = eachOf(x),
        qty = qtyOf(x);
      if (choice === "skip") {
        // Ignored by the person, and not one of their items: ignored from now on, until they pick it.
        const words = textKey(l.text);
        if (words && x.touched && !l.fee && !l.match) learned.push({ text: words, name: IGNORED });
        continue;
      }
      let uid = choice,
        key: string,
        name: string;
      if (choice === "new" || choice === "past") {
        const typed = asSpelled(d, y.name.trim() || y.l.name);
        if (!typed) continue;
        ({ name, key } = called(d.also, d.known, typed));
        const before = made.get(key);
        uid = before ?? S.addItem(listUid, typed, qty, "", "");
        if (!before) {
          made.set(key, uid);
          if (choice === "new") fresh++;
          else matched++;
        }
      } else {
        const it = items.find(y => y.uid === choice);
        if (!it) continue;
        key = it.key;
        name = it.name;
        matched++;
      }
      S.checkItem(uid, true, storeUid);
      const words = textKey(l.text);
      if (words) learned.push({ text: words, name });
      if (total < 0) continue; // no price on it: bought, and nothing to record
      // The price paid: one package (or the line, for weighed food). The store's price: per package, or per pound when
      // weighed.
      const weight = weightOf(l),
        untouched = total === l.total && sameQty(x);
      const each = untouched ? l.each : one;
      // The printed words themselves say nothing to others, unless they are plain.
      const unread = choice === "new" && !x.touched && keyOf(name) === keyOf(plainName(l.text)) && !plainWords(name);
      if (l.text && !unread)
        paid.push({
          store: receipt?.store || storeName,
          text: l.text,
          code: l.code,
          name,
          cents: each,
          per: weight ? (weight.unit as S.Paid["per"]) : "",
          currency: S.currencyAt(storeUid),
          month: (receipt?.date || new Date().toISOString()).slice(0, 7),
        });
      if (!priced.has(uid)) {
        S.setPrice(uid, weight ? total : each);
        priced.add(uid);
      }
      // What the line came to, and lines of one item together: three cheeses are one sum.
      const amountOf = { qty, unit: weight?.unit ?? "" },
        so = sums.get(uid);
      sums.set(uid, {
        total: (so?.total ?? 0) + total,
        discount: (so?.discount ?? 0) + (untouched ? (l.discount ?? 0) : 0),
        ...(!so
          ? amountOf
          : so.unit === amountOf.unit
            ? { qty: so.qty + amountOf.qty, unit: so.unit }
            : { qty: 0, unit: "" }),
      });
      const line = weight ? null : readSize(l.text),
        size = weight ? { qty: 1, unit: weight.unit } : line?.pack ? line.size : parseSize(l.size);
      const offers = known.filter(p => p.key === key && p.storeUid === storeUid);
      // The offer this line is: the same barcode, else the product its words are, else the same size, else the store's only offer when nothing tells
      // them apart. A different size or barcode is a different product: a new offer, never written over the old one's
      // product and link. A product saved under the line's own printed words is that product; one another line of this
      // receipt just wrote is not.
      const free = offers.filter(o => (written.get(o.uid) ?? words) === words),
        sameNumber = (o: S.StorePrice) => !!l.code && !!o.code && sameCode(o.code, l.code, storeName),
        byName = free.find(o => o.product && textKey(o.product) === words && (!l.code || !o.code || sameNumber(o)));
      const found = byName ?? receiptOffer(free, size, l.code ?? "", l.text, storeName),
        several = shared(x);
      const proven =
        !!found &&
        found !== "unsure" &&
        (found === byName || sameNumber(found) || isProduct(found, l.text) || (!!size && sameSize(found, size)));
      const m = several && !proven ? null : found;
      // several there and nothing to tell which: the price paid is recorded, not guessed into one
      if (m === "unsure") continue;
      // a package of unknown weight says nothing about the price of a pound
      if (m && !size && !priceFits(m, each)) continue;
      const target = m ?? undefined;
      // One of several products is known by what the receipt prints for it.
      const product = target?.product || (several || (offers.length && !target) ? printed(l.text || name) : "");
      const offer = {
        name,
        storeUid,
        product,
        url: target?.url ?? "",
        cents: each,
        ...(target && (!size || sameSize(target, size))
          ? { sizeQty: target.sizeQty, sizeUnit: target.sizeUnit }
          : { sizeQty: size?.qty ?? 0, sizeUnit: size?.unit ?? "", ...(line?.pack ? { pack: line.pack } : {}) }),
        source: "receipt" as const,
      };
      const offerUid = S.putOffer({ uid: target?.uid ?? (offers.length ? undefined : `${storeUid}|${key}`), ...offer });
      if (target) known.splice(known.indexOf(target), 1);
      written.set(offerUid, words);
      known.push({
        ...(target ?? {}),
        uid: offerUid,
        key,
        storeUid,
        product,
        url: offer.url,
        price: each,
        sizeQty: offer.sizeQty,
        sizeUnit: offer.sizeUnit,
        code: l.code || target?.code || "",
      } as S.StorePrice);
      // The barcode number, by which the next receipt's line is known, at any store
      if (l.code && !(target && sameNumber(target))) S.setOfferCode(offerUid, l.code);
    }
    for (const [uid, p] of sums)
      S.setPaid(uid, {
        ...p,
        qty: Math.min(MAX_AMOUNT, Math.round(p.qty * 1000) / 1000),
        currency: S.currencyAt(storeUid),
      });
    S.learnReceipt(learned.slice(0, 120));
    S.shareNames(corrected);
    // One receipt counts once, however often it is scanned.
    if (!again) S.sharePrices(paid);
    const at = { store: storeName || t("the store") },
      sized = drafts.some(x => x.choice !== "skip" && (x.l.size || x.l.weight));
    setSummary(
      fresh
        ? sized
          ? many(
              matched,
              "{n} item marked bought at {store}, {added} added, with prices and sizes.",
              "{n} items marked bought at {store}, {added} added, with prices and sizes.",
              { ...at, added: fresh },
            )
          : many(
              matched,
              "{n} item marked bought at {store}, {added} added, with prices.",
              "{n} items marked bought at {store}, {added} added, with prices.",
              { ...at, added: fresh },
            )
        : sized
          ? many(
              matched,
              "{n} item marked bought at {store}, with prices and sizes.",
              "{n} items marked bought at {store}, with prices and sizes.",
              at,
            )
          : many(
              matched,
              "{n} item marked bought at {store}, with prices.",
              "{n} items marked bought at {store}, with prices.",
              at,
            ),
    );
  };
  // A new product someone meant, by picking it or by writing its name, can be the item of other lines too:
  // "line:3" is whatever line 3 is, also when that changes. A name that was only suggested is not offered.
  const settled = (x: Draft): Draft => {
    let y = x;
    for (let n = 0; n < 5 && y.choice.startsWith("line:"); n++)
      y = drafts[Number(y.choice.slice(5))] ?? { ...y, choice: "new" };
    return y.choice === "skip" && y !== x ? { ...x, choice: "new" } : y;
  };
  const isMeant = (x: Draft) => x.choice === "new" && !!x.meant && !!x.name.trim();
  const keyOfLine = (x: Draft) => {
    const y = settled(x);
    return SPECIAL.has(y.choice)
      ? called(d.also, d.known, y.name.trim() || y.l.name).key
      : (items.find(z => z.uid === y.choice)?.key ?? "");
  };
  /** Lines whose name the person changed from what was read, with the new name. */
  const corrected = drafts.flatMap((x): S.Corrected[] => {
    const y = settled(x);
    if (!x.touched || !x.l.text || y.choice === "skip") return [];
    const name = SPECIAL.has(y.choice)
      ? called(d.also, d.known, y.name.trim() || y.l.name).name
      : (items.find(z => z.uid === y.choice)?.name ?? "");
    return name && keyOf(name) !== keyOf(x.l.match || x.l.name)
      ? [{ store: receipt?.store || storeName, text: x.l.text, code: x.l.code, name }]
      : [];
  });
  useFoot(step);
  /** Asked once, before the first receipt (store/sharing.ts). */
  const asksSharing = step === "pick" && !DEMO && !S.sharing();
  /** Other lines that look like the same thing and have not been settled by hand. */
  const alike = (i: number) =>
    !isMeant(drafts[i])
      ? []
      : drafts.flatMap((y, j) =>
          j !== i &&
          !y.touched &&
          (y.choice === "new" || (y.choice === "skip" && y.l.aside)) &&
          (textKey(y.l.text) === textKey(drafts[i].l.text) ||
            likeness(y.l.text, drafts[i].l.text) > 0 ||
            likeness(y.l.text, drafts[i].name) > 0)
            ? [j]
            : [],
        );
  const [picking, setPicking] = useState(-1); // the line whose item is being picked
  const shownAs = (x: Draft): string =>
    x.choice.startsWith("line:")
      ? settled(x) === x
        ? t("New product")
        : settled(x).choice === "new"
          ? settled(x).name.trim()
          : shownAs(settled(x))
      : x.choice === "new"
        ? t("New product")
        : x.choice === "skip"
          ? t("Ignore")
          : x.choice === "past"
            ? x.name
            : (items.find(y => y.uid === x.choice)?.name ?? t("New product"));
  const from = (x: Draft) =>
    x.choice.startsWith("line:")
      ? ` · ${t("as another line")}`
      : x.choice === "past"
        ? ` · ${t("in History")}`
        : SPECIAL.has(x.choice)
          ? ""
          : items.find(y => y.uid === x.choice)?.checked
            ? ` · ${t("recently bought")}`
            : ` · ${t("on list")}`;
  const end = () => {
    if (scan) S.dropScan(scan.id);
    onClose();
  };
  /** Only changes made by hand are worth a question. */
  const cancel = () => {
    if (drafts.some(x => x.touched)) setAsk({ text: t("Discard this receipt?"), yes: t("Discard"), onYes: end });
    else end();
  };
  return (
    <Sheet
      title={t("Scan a receipt")}
      onClose={scan?.error ? end : onClose}
      close={step === "done" || step === "refused" ? t("Done") : step === "pick" ? t("Cancel") : t("Hide")}
    >
      {asksSharing && (
        <>
          <h3>{t("Share receipt names and prices?")}</h3>
          <p>
            <Careful>{whatIsShared()}</Careful>
          </p>
          <div className="inline wrap">
            <button className="primary outline" onClick={() => S.setSharing(true)}>
              {t("Share")}
            </button>
            <button className="primary outline" onClick={() => S.setSharing(false)}>
              {t("Don't share")}
            </button>
          </div>
          <p className="muted small-note">{t("You can change this in Settings.")}</p>
        </>
      )}
      {step === "pick" && !asksSharing && (
        <>
          <p className="muted">
            {d.sealed && has("reader")
              ? t("Take a photo of the whole receipt, flat and in good light. It is read on this device, then deleted.")
              : t("Take a photo of the whole receipt, flat and in good light. It is read on the server, then deleted.")}
          </p>
          <label className="primary file-button with-icon">
            <CameraIcon size={18} /> {error || scan?.error ? t("Retake") : t("Add photo")}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              aria-label={t("Receipt photo")}
              onChange={e => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void read(f);
              }}
            />
          </label>
          {(error || scan?.error) && (
            <p className="error" role="alert">
              {error || heard(scan?.error ?? "")}
            </p>
          )}
        </>
      )}
      {step === "reading" && scan?.asks && (
        <div className="reading" role="alert">
          <p>
            <Careful>
              {together(
                t(ASKS[scan.byServer ?? ""] ?? w("This device couldn't read the photo."), { size: readerMb() }),
                has("receipts") && t("Send it to the server? The photo will be sent unencrypted and not saved."),
              )}
            </Careful>
          </p>
          <div className="inline wrap">
            {has("receipts") && (
              <button className="primary" onClick={() => S.sendScan(scan.id)}>
                {t("Send")}
              </button>
            )}
            {has("reader") && (
              <button
                className="plain"
                onClick={() => S.readScanAgain(scan.id)}
                aria-label={t("Try again on this device")}
              >
                {t("Try again")}
              </button>
            )}
            <button className="plain" onClick={end} aria-label={t("Cancel the scan")}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}
      {step === "reading" && !scan?.asks && (
        <div className="reading" role="status">
          <p>
            {scan?.waits === "reader"
              ? t("Downloading the receipt reader ({size} MB). This only happens once.", { size: readerMb() })
              : scan?.waits === "signal"
                ? t("Waiting for a connection. The receipt will be read automatically.")
                : scan?.waits === "turn" || scan?.ahead
                  ? t("Waiting in queue…")
                  : t("Reading the receipt…")}
          </p>
          <div className="progress">
            <span style={{ width: `${scan?.waits ? 0 : Math.round(95 * (1 - Math.exp(-seconds / 6)))}%` }} />
          </div>
          <p className="muted">{t("You can hide this or close the app. It will continue.")}</p>
          <button className="plain" onClick={cancel} aria-label={t("Cancel the scan")}>
            {t("Cancel")}
          </button>
        </div>
      )}
      {step === "review" && receipt && (
        <>
          <label>
            {t("Store")}
            <select value={storeUid} onChange={e => setStoreUid(e.target.value)} aria-label={t("Receipt store")}>
              {stores.map(s => (
                <option key={s.uid} value={s.uid}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small-note" role="status">
            {together(
              receipt.date
                ? t("Read as {store}, {date}.", {
                    store: receipt.store || t("an unnamed store"),
                    date: longDate(receipt.date),
                  })
                : t("Read as {store}.", { store: receipt.store || t("an unnamed store") }),
              t("{n} lines.", { n: receipt.lines.length }),
              naming &&
                (scan!.waits === "signal" ? t("New names will load when you're online.") : t("Matching names…")),
            )}
          </p>
          <HereNote scan={scan!} />
          {again && (
            <p className="error" role="status">
              {again.by
                ? t("This receipt was confirmed on {date} by {person}. Confirming it again records it twice.", {
                    date: dayAndDate(again.at),
                    person: again.by,
                  })
                : t("This receipt was confirmed on {date}. Confirming it again records it twice.", {
                    date: dayAndDate(again.at),
                  })}
            </p>
          )}
          {!agree && (
            <p className="error" role="status">
              {t(
                added && receipt.subtotal > 0
                  ? w("Lines add up to {sum}. The receipt's subtotal is {total}. Check for missing or misread lines.")
                  : added && tax > 0
                    ? w(
                        "Lines add up to {sum}. The receipt's total is {total} before tax. Check for missing or misread lines.",
                      )
                    : w("Lines add up to {sum}. The receipt's total is {total}. Check for missing or misread lines."),
                { sum: inStore(sum), total: inStore(goal) },
              )}
            </p>
          )}
          <div className="receipt-row receipt-head" aria-hidden>
            <span>{t("Item")}</span>
            <span>{t("Qty")}</span>
            <span>{t("Unit price")}</span>
          </div>
          <ul className="plainlist receipt-lines">
            {drafts.map((x, i) => {
              const label = x.l.text ? plainName(x.l.text) : x.l.name || t("line {n}", { n: i + 1 }),
                byHand = i >= receipt.lines.length;
              return (
                <li key={i} className={x.choice === "skip" ? "receipt-line ignored" : "receipt-line"}>
                  <div className="receipt-as muted">
                    {byHand ? t("Added by hand") : <Typed>{x.l.text}</Typed>}
                    {x.l.code ? <span className="mono"> {x.l.code}</span> : null}
                    {qtyOf(x) !== 1 && priceOf(x) > 0 ? ` · ${t("{price} total", { price: inStore(priceOf(x)) })}` : ""}
                    {x.l.size ? ` · ${sizeText(parseSize(x.l.size)) || x.l.size}` : ""}
                    {from(x)}
                  </div>
                  <div className="receipt-row">
                    <button
                      className="receipt-pick"
                      aria-label={t("Item for {label}: {name}", { label, name: shownAs(x) })}
                      aria-haspopup="dialog"
                      onClick={() => setPicking(i)}
                    >
                      <span>
                        <Typed>{shownAs(x)}</Typed>
                      </span>
                      <DownIcon size={16} />
                    </button>
                    <input
                      aria-label={
                        weightOf(x.l)
                          ? t("Weight of {label}, {unit}", { label, unit: unitWord(weightOf(x.l)!.unit) })
                          : t("Quantity of {label}", { label })
                      }
                      inputMode={weightOf(x.l) ? "decimal" : "numeric"}
                      maxLength={weightOf(x.l) ? 6 : 4}
                      value={x.qty}
                      onFocus={e => e.target.select()}
                      onChange={e => change(i, { qty: e.target.value })}
                    />
                    <span className={perOf(x) ? "receipt-each weighed" : "receipt-each"}>
                      <input
                        className="store-price"
                        aria-label={
                          perOf(x)
                            ? t("Unit price of {label}, per {unit}", { label, unit: perOf(x).slice(1) })
                            : t("Unit price of {label}", { label })
                        }
                        inputMode="decimal"
                        maxLength={12}
                        value={x.each ?? (eachOf(x) > 0 ? plain(eachOf(x), storeUid) : "")}
                        onFocus={e => e.target.select()}
                        onChange={e => change(i, { each: e.target.value })}
                      />
                      {perOf(x) && <span aria-hidden>{perOf(x)}</span>}
                    </span>
                  </div>
                  {x.choice === "new" && (
                    <input
                      autoFocus={byHand}
                      aria-label={t("Name of {label}", { label })}
                      placeholder={t("Product name")}
                      maxLength={80}
                      value={x.name}
                      onChange={e => change(i, { name: e.target.value, meant: true })}
                    />
                  )}
                  {alike(i).length > 0 && (
                    <div className="receipt-same">
                      <button
                        className="chip small"
                        onClick={() => {
                          const js = alike(i);
                          setDrafts(
                            drafts.map((y, j) => (js.includes(j) ? { ...y, choice: `line:${i}`, touched: true } : y)),
                          );
                        }}
                      >
                        {t("Same for {n} more", { n: alike(i).length })}
                      </button>
                      <span className="muted">{commas(...alike(i).map(j => plainName(drafts[j].l.text)))}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <button className="plain small with-icon add-line" onClick={addLine} aria-label={t("Add a line")}>
            <PlusIcon size={14} /> {t("Line")}
          </button>
          <div className="foot">
            <div className="receipt-total" role="status">
              <b>{t("Total {price}", { price: inStore(sum - off + (added ? tax : 0) + rounding) })}</b>
              {(tax > 0 || off > 0) && (
                <span className="muted">
                  {[
                    (off > 0 || added) && t("Items {price}", { price: inStore(sum) }),
                    off > 0 && ` - ${t("discounts {price}", { price: inStore(off) })}`,
                    tax > 0 && added && ` + ${t("tax {price}", { price: inStore(tax) })}`,
                    tax > 0 &&
                      !added &&
                      (off > 0
                        ? `, ${t("includes {price} tax", { price: inStore(tax) })}`
                        : t("Includes {price} tax", { price: inStore(tax) })),
                  ]
                    .filter(Boolean)
                    .join("")}
                </span>
              )}
            </div>
            <button className="plain small" onClick={cancel} aria-label={t("Cancel the receipt")}>
              {t("Cancel")}
            </button>
            <button className="primary" onClick={apply} disabled={!storeUid} aria-label={t("Confirm receipt")}>
              {t("Confirm")}
            </button>
          </div>
        </>
      )}
      {step === "done" && <p role="status">{summary}</p>}
      {step === "refused" && scan && (
        <>
          <p className="error" role="alert">
            {many(
              scan.refused!.length,
              "One change from this receipt couldn't be saved.",
              "{n} changes from this receipt couldn't be saved.",
            )}
          </p>
          <ul className="plainlist">
            {scan.refused!.map(({ op, why }, i) => (
              <li key={i} className="muted">
                {refusedName(op, d)}: {heard(why)}
              </li>
            ))}
          </ul>
          <div className="inline">
            <button
              className="primary"
              onClick={() => {
                S.retryScan(scan.id);
                onClose();
              }}
            >
              {t("Retry")}
            </button>
            <button className="plain" onClick={end}>
              {t("Dismiss")}
            </button>
          </div>
        </>
      )}
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
      {drafts[picking] && (
        <ItemPicker
          printed={drafts[picking].l.text || drafts[picking].name}
          price={
            eachOf(drafts[picking]) > 0
              ? perOf(drafts[picking])
                ? apart(`${inStore(eachOf(drafts[picking]))}${perOf(drafts[picking])}`)
                : qtyOf(drafts[picking]) > 1
                  ? t("{price} each", { price: inStore(eachOf(drafts[picking])) })
                  : inStore(eachOf(drafts[picking]))
              : ""
          }
          called={S.othersCall.names(drafts[picking].l, receipt?.store || storeName).slice(0, 4)}
          items={items}
          known={d.known}
          also={d.also ?? []}
          fresh={[
            ...new Map(
              [...drafts]
                .map((x, j) => [x, j] as const)
                .reverse()
                .flatMap(([x, j]) =>
                  j !== picking && isMeant(x)
                    ? [[keyOf(x.name), { name: x.name.trim(), choice: `line:${j}` }] as const]
                    : [],
                ),
            ).values(),
          ].reverse()}
          onPick={c => {
            change(picking, { meant: false, ...c });
            setPicking(-1);
          }}
          onClose={() => setPicking(-1)}
        />
      )}
    </Sheet>
  );
}

const SPECIAL = new Set(["new", "skip", "past"]);

/**
 * What a receipt line is: something on the list, recently bought, or anything in History; a new product, or
 * nothing to keep. The likest come first, and typing searches all of them.
 */
function ItemPicker({
  printed,
  price,
  called,
  items,
  known,
  also,
  fresh,
  onPick,
  onClose,
}: {
  printed: string;
  price: string;
  /** What other households call this line. */ called: string[];
  items: Item[];
  known: S.Known[];
  also: S.Also[];
  /** New products of this receipt someone meant. */ fresh: { name: string; choice: string }[];
  onPick: (c: { choice: string; name?: string; meant?: boolean }) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState(""),
    typed = keyOf(q);
  type Hit = { key: string; name: string; choice: string; where: string };
  const on = (checked: boolean, where: string): Hit[] =>
    items.filter(x => x.checked === checked).map(x => ({ key: x.key, name: x.name, choice: x.uid, where }));
  const made: Hit[] = fresh.map(f => ({
      key: keyOf(f.name),
      name: f.name,
      choice: f.choice,
      where: t("New on this receipt"),
    })),
    here = new Set([...items.map(x => x.key), ...made.map(h => h.key)]);
  const past: Hit[] = known
    .map(k => ({ key: keyOf(k.name), name: k.name, choice: "past", where: t("History"), at: k.lastAt }))
    .filter(k => !here.has(k.key))
    .sort((a, b) => b.at - a.at);
  const all = [...made, ...on(false, t("On list")), ...on(true, t("Recently bought")), ...past],
    others = (h: Hit) => also.filter(a => a.target === h.key),
    fit = all.filter(h => !typed || h.key.includes(typed) || others(h).some(a => a.key.includes(typed)));
  const best = typed
    ? []
    : all
        .map(h => ({ h, n: Math.max(likeness(printed, h.name), ...others(h).map(a => likeness(printed, a.name))) }))
        .filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 4)
        .map(x => x.h);
  const theirs = called
    .filter(n => !typed && !all.some(h => h.key === keyOf(n)))
    .map((name): Hit => ({ key: keyOf(name), name, choice: "new", where: "" }));
  const groups: [string, Hit[]][] = [
    [t("Like it"), best],
    [t("Other households' names"), theirs],
    ...[t("New on this receipt"), t("On list"), t("Recently bought"), t("History")].map((w): [string, Hit[]] => [
      w,
      fit.filter(h => h.where === w && !best.includes(h)),
    ]),
  ];
  const PAGE = 60;
  return (
    <Sheet title={t("Pick an item")} onClose={onClose} close={t("Cancel")}>
      <p className="muted small-note">
        <Dots of={[<Typed key="printed">{printed}</Typed>, price]} />
      </p>
      <input
        value={q}
        onChange={e => setQ(e.target.value)}
        placeholder={t("Search")}
        aria-label={t("Search your items")}
        autoComplete="off"
      />
      <div className="pick-do">
        <button
          onClick={() =>
            onPick(q.trim() ? { choice: "new", name: q.trim(), meant: true } : { choice: "new", meant: true })
          }
        >
          {q.trim() ? t("New product: {name}", { name: q.trim() }) : t("New product")}
        </button>
        {!typed && <button onClick={() => onPick({ choice: "skip" })}>{t("Ignore")}</button>}
      </div>
      <div className="past-list pick-list">
        {groups.map(
          ([where, hits]) =>
            hits.length > 0 && (
              <section key={where} aria-label={where}>
                <h3>{where}</h3>
                <ul className="plainlist past">
                  {hits.slice(0, PAGE).map(h => (
                    <li key={h.choice + h.key}>
                      <button
                        className="past-name"
                        onClick={() => onPick({ choice: h.choice, name: h.name, meant: h.choice === "new" })}
                      >
                        <b>
                          <Typed>{h.name}</Typed>
                        </b>
                      </button>
                    </li>
                  ))}
                </ul>
                {hits.length > PAGE && (
                  <p className="muted small-note">{t("{n} more. Type to find them.", { n: hits.length - PAGE })}</p>
                )}
              </section>
            ),
        )}
      </div>
      {typed && fit.length === 0 && <p className="muted">{t("No matching items.")}</p>}
    </Sheet>
  );
}
