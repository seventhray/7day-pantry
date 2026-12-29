// Stores, their sections, and what things cost there.
import type { Pack } from "../../../shared/sizes.ts";
import { NOT_SOLD, type StorePrice } from "../overlay.ts";
import { kindOfSite, siteOf } from "../../../shared/stores.ts";
import { DB, bump, newId } from "./base.ts";
import { shown } from "./shown.ts";
import { queue } from "./outbox.ts";
import { offerUndo } from "./undo.ts";
import { t } from "../words.ts";

export const setStorePrice = (name: string, storeUid: string, cents: number) =>
  queue("setStorePrice", { name, storeUid, cents });

/** Add or change an offer at a store. A new offer gets a new uid; the store's plain price is "<storeUid>|<key>". */
export type PriceSource = "receipt" | "paid" | "typed" | "page" | "search" | "";

export const putOffer = (o: {
  uid?: string;
  name: string;
  storeUid: string;
  product: string;
  url: string;
  cents: number;
  sizeQty: number;
  sizeUnit: string;
  source: PriceSource;
  /** null: not a pack. Left out: as it was, if the size is. */ pack?: Pack | null;
}) => {
  const offerUid = o.uid ?? newId();
  queue("putOfferFrom", {
    offerUid,
    name: o.name,
    storeUid: o.storeUid,
    product: o.product,
    url: o.url,
    cents: o.cents,
    sizeQty: o.sizeQty,
    sizeUnit: o.sizeUnit,
    source: o.source,
  });
  if (o.pack !== undefined)
    queue("setOfferPack", {
      offerUid,
      count: o.pack?.count ?? 0,
      how: o.pack?.how ?? "each",
      sure: o.pack?.sure ?? false,
    });
  return offerUid;
};

/** The words of applied receipt lines and the items they were: the next receipt names them with no model. */
export const learnReceipt = (pairs: { text: string; name: string }[]) => {
  if (pairs.length) queue("learnReceipt", { pairs });
};

/** Save a barcode number with an offer (from a receipt line or a product page). */
export const setOfferCode = (offerUid: string, code: string) => queue("setOfferCode", { offerUid, code });

/** An offer as it was, its number too. */
const putBack = (o: StorePrice, name: string) => {
  putOffer({
    uid: o.uid,
    name,
    storeUid: o.storeUid,
    product: o.product,
    url: o.url,
    cents: o.price,
    sizeQty: o.sizeQty,
    sizeUnit: o.sizeUnit,
    source: (o.source ?? "") as PriceSource,
    pack: o.pack ?? null,
  });
  setOfferCode(o.uid, o.code ?? "");
};
/** Remove a price or product at a store, with Undo. name is the item's name, which the offer is kept under. */
export const removeOffer = (o: StorePrice, name: string, storeName: string) => {
  queue("removeOffer", { offerUid: o.uid });
  offerUndo(
    o.product
      ? t("Removed {name} at {store}", { name: o.product, store: storeName })
      : t("Removed the price at {store}", { store: storeName }),
    () => putBack(o, name),
  );
};
/**
 * A link took over what a receipt had, and its page then told another size or barcode: the receipt's product is as it was,
 * and the link's is one of its own. cents: the price it got with the link. Not when someone has changed it since.
 */
export const splitOffer = (
  was: StorePrice,
  cents: number,
  name: string,
  own: Parameters<typeof putOffer>[0] & { code: string },
) => {
  const now = shown().storePrices.find(o => o.uid === was.uid);
  if (!now || now.price !== cents || now.url !== own.url) return;
  putBack(was, name);
  const uid = putOffer({ ...own, uid: undefined });
  if (own.code) setOfferCode(uid, own.code);
};
/**
 * Two offers that are one product become one, with Undo: the one with a link stays, with the newer price, and what it
 * lacks comes from the other. right: the one whose size is right, where they differ. Its price goes with its size.
 */
export const mergeOffers = (a: StorePrice, b: StorePrice, name: string, right?: StorePrice) => {
  const [keep, other] = a.url || (!b.url && a.product.length >= b.product.length) ? [a, b] : [b, a],
    newest = [keep, other].filter(o => o.price >= 0).sort((x, y) => y.at - x.at)[0] ?? keep,
    priced = right && right.price >= 0 ? right : newest,
    sized = right ?? (keep.sizeQty > 0 ? keep : other),
    code = right?.code || keep.code || other.code;
  putOffer({
    uid: keep.uid,
    name,
    storeUid: keep.storeUid,
    product: keep.product || other.product,
    url: keep.url,
    cents: priced.price,
    sizeQty: sized.sizeQty,
    sizeUnit: sized.sizeUnit,
    source: (priced.source ?? "") as PriceSource,
    pack: sized.pack ?? null,
  });
  if (code && code !== keep.code) setOfferCode(keep.uid, code);
  queue("removeOffer", { offerUid: other.uid });
  offerUndo(t("Products merged"), () => {
    putBack(keep, name);
    putBack(other, name);
  });
};

export const addSection = (name: string) => queue("addSection", { sectionUid: newId(), name });
export const setStoreOrder = (order: string[]) => queue("setStoreOrder", { order: JSON.stringify(order) });

export const setSectionIcon = (sectionUid: string, icon: string) => queue("setSectionIcon", { sectionUid, icon });
export const setSectionOrder = (storeUid: string, order: string[]) =>
  queue("setSectionOrder", { storeUid, order: JSON.stringify(order) });

/** Add a store: a name, and its website if it has one. */
export const addStore = (name: string, website = "") => {
  const storeUid = newId(),
    site = siteOf(website),
    kind = site ? kindOfSite(site) : "other";
  queue("addStore", { storeUid, name, kind });
  if (site && kind === "other") setStoreSite(storeUid, site, "", "");
  return storeUid;
};

export const setStoreSite = (storeUid: string, site: string, search: string, currency: string) =>
  queue("setStoreSite", { storeUid, site, search, currency });

export const renameStore = (storeUid: string, name: string) => queue("renameStore", { storeUid, name });
export const removeStore = (storeUid: string) => queue("removeStore", { storeUid });

export const linkOption = (name: string, storeUid: string, product: string, url: string) =>
  queue("linkOption", { optionUid: newId(), name, storeUid, product, url });

/** This store doesn't have the item. Its link there, if any, goes. */
export const markNotSold = (name: string, storeUid: string) => linkOption(name, storeUid, NOT_SOLD, "");

export const unlinkOption = (optionUid: string) => queue("unlinkOption", { optionUid });

// The store the list is being shopped at, per list on this phone. Unset means the list's own store.
const storeKey = (listUid: string) => `list.store:${DB}:${listUid}`;

export const pickedStore = (listUid: string, listDefault: string) => {
  try {
    return localStorage.getItem(storeKey(listUid)) ?? listDefault;
  } catch {
    return listDefault;
  }
};

export const pickStore = (listUid: string, storeUid: string) => {
  try {
    localStorage.setItem(storeKey(listUid), storeUid);
  } catch {
    /* this visit */
  }
  bump();
};
