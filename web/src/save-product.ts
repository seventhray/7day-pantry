// A product with a link, found, pasted or asked about, becomes what an item costs at a store.
import { readSize } from "../../shared/read-size.ts";
import { otherBarcode, sameProduct, sizesAgree, type Sized } from "../../shared/same-product.ts";
import { readsPrice } from "../../shared/stores.ts";
import * as S from "./store.ts";

/** Nothing says that these are two sizes. */
export const oneSize = (a: Sized, b: Sized) => ["yes", "unknown"].includes(sizesAgree(a, b));

/**
 * A product at a store becomes a price for that product (a SKU): the offer with the same link is updated, one from a
 * receipt whose printed words are this product or a plain price with no product yet takes it, or it is a new offer. One
 * of another size doesn't take it: its price is not this product's. The size is read from its name. Where the store's pages answer, the page's own price and barcode number follow
 * (shared/stores.ts, pagePrice). Returns the offer's uid.
 */
export function saveProduct(
  offers: S.StorePrice[],
  p: {
    name: string;
    store: Pick<S.Store, "uid" | "name">;
    product: string;
    url: string;
    cents: number;
    size?: { qty: number; unit: string } | null;
    typed?: boolean;
  },
  reading?: (busy: boolean) => void,
) {
  const same = p.url ? offers.find(o => o.url === p.url) : undefined;
  const got = p.size ? null : readSize(p.product),
    size = p.size ?? got?.size ?? null,
    fits = (o: S.StorePrice) =>
      !size || oneSize(o, { sizeQty: size.qty, sizeUnit: size.unit, pack: got?.pack ?? null });
  const plain = offers.find(o => !o.product && !o.url && fits(o));
  const printed = offers.filter(o => !o.url && o.product && fits(o) && sameProduct(o.product, p.product, size)),
    bought = !same && printed.length === 1 ? printed[0] : undefined;
  const base = same ?? bought ?? plain,
    paid = bought?.source === "receipt" && bought.price > 0; // what was paid stands, whatever the site says
  const offer = {
    name: p.name,
    storeUid: p.store.uid,
    product: p.product || base?.product || "",
    url: p.url,
    cents: p.cents > 0 && !paid ? p.cents : (base?.price ?? -1),
    sizeQty: size?.qty ?? base?.sizeQty ?? 0,
    sizeUnit: size?.unit ?? base?.sizeUnit ?? "",
    ...(size ? { pack: got?.pack ?? null } : {}),
  };
  const uid = S.putOffer({
    uid: base?.uid,
    ...offer,
    source: p.cents > 0 && !paid ? (p.typed ? "typed" : "search") : ((base?.source as S.PriceSource | undefined) ?? ""),
  });
  if (p.url && readsPrice(p.url)) {
    reading?.(true);
    void S.readPage(p.store.uid, p.url).then(r => {
      reading?.(false);
      const told = readSize(r.title),
        from = offer.sizeQty > 0 ? null : told,
        sz = from?.size,
        priced = r.price > 0 && (!r.currency || r.currency === S.currencyAt(p.store.uid));
      // The page tells another size or barcode than the receipt did: they are two products.
      const page = told && { sizeQty: told.size.qty, sizeUnit: told.size.unit, pack: told.pack };
      if (bought && ((page && !oneSize(bought, page)) || otherBarcode(bought.code ?? "", r.code, p.store.name))) {
        const typed = !!p.typed && p.cents > 0,
          online = priced && !typed ? r.price : p.cents;
        S.splitOffer(bought, offer.cents, p.name, {
          ...offer,
          cents: online > 0 ? online : -1,
          sizeQty: told?.size.qty ?? size?.qty ?? 0,
          sizeUnit: told?.size.unit ?? size?.unit ?? "",
          pack: (told ?? got)?.pack ?? null,
          source: typed ? "typed" : priced ? "page" : p.cents > 0 ? "search" : "",
          code: r.code,
        });
        return;
      }
      // A price the person typed stands; the page fills in one that is missing or came from a search snippet.
      // One in another currency than the store's is not its price (a site showing its prices for abroad).
      if (priced && !(p.typed && p.cents > 0))
        S.putOffer({
          uid,
          ...offer,
          cents: paid ? offer.cents : r.price,
          sizeQty: sz?.qty ?? offer.sizeQty,
          sizeUnit: sz?.unit ?? offer.sizeUnit,
          ...(from ? { pack: from.pack } : {}),
          source: paid ? "receipt" : "page",
        });
      if (r.code && !bought?.code) S.setOfferCode(uid, r.code);
    });
  }
  return uid;
}
