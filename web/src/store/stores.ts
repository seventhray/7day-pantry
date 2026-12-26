// Stores, their sections, and what things cost there.
import type { Pack } from "../../../shared/sizes.ts";
import { NOT_SOLD, type StorePrice } from "../overlay.ts";
import { kindOfSite, siteOf } from "../../../shared/stores.ts";
import { DB, bump, newId } from "./base.ts";
import { queue } from "./outbox.ts";
import { offerUndo } from "./undo.ts";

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

/** Remove a price or product at a store, with Undo. name is the item's name, which the offer is kept under. */
export const removeOffer = (o: StorePrice, name: string, storeName: string) => {
  queue("removeOffer", { offerUid: o.uid });
  offerUndo(`Removed ${o.product || "the price"} at ${storeName}`, () =>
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
      ...(o.pack ? { pack: o.pack } : {}),
    }),
  );
};

export const addSection = (name: string) => queue("addSection", { sectionUid: newId(), name });
export const setStoreOrder = (order: string[]) => queue("setStoreOrder", { order: JSON.stringify(order) });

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
