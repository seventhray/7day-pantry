// An item at a store: products, prices and sizes.
import { useState, useRef, useEffect } from "react";
import { upTo } from "../../../shared/letters.ts";
import { isEnter, Typed } from "./fields.tsx";
import { otherBarcode, sameProduct, sizesAgree, type Sized } from "../../../shared/same-product.ts";
import { readSize, parseSize } from "../../../shared/read-size.ts";
import { unitPrice, asPack, printedOf } from "../../../shared/sizes.ts";
import { searchLink, readPastedLink, domainOf, readsPrice } from "../../../shared/stores.ts";
import { has } from "../extras.ts";
import { money, plain, readPrice, about, perUnit, sizeText } from "../format.ts";
import { keyOf } from "../parse.ts";
import * as S from "../store.ts";
import type { Store } from "../store.ts";
import { CheckIcon, OpenIcon, PlusIcon, CloseIcon } from "./icons.tsx";
import { apart, commas, t } from "../words.ts";
import { rich } from "./rich.tsx";

/** Nothing says that these are two sizes. */
const oneSize = (a: Sized, b: Sized) => ["yes", "unknown"].includes(sizesAgree(a, b));

/**
 * One store in an item's sheet: its linked product, or a search link and a product lookup. Both search for the name and
 * note.
 */
export function StoreOption({
  store,
  name,
  query,
  itemKey,
}: {
  store: Store;
  name: string;
  query: string;
  itemKey: string;
}) {
  const d = S.useList();
  const option = d.options.find(o => o.key === itemKey && o.storeUid === store.uid);
  const plainUid = `${store.uid}|${itemKey}`;
  // A bare number typed as a size takes the unit this item's other offers use ("96" next to "64 oz" is 96 oz).
  const usualUnit = d.storePrices.find(p => p.key === itemKey && p.sizeQty > 0)?.sizeUnit ?? "ct";
  // The store's offers for this item: its plain price first, then products and sizes in the order they were added.
  const offers = d.storePrices
    .filter(p => p.key === itemKey && p.storeUid === store.uid)
    .sort((a, b) => Number(b.uid === plainUid) - Number(a.uid === plainUid) || a.at - b.at);
  const [blank, setBlank] = useState<string[]>([]); // new offers being typed, not saved yet
  const [picked, setPicked] = useState<string[] | null>(null); // to merge, while there are more than two to pick from
  const [sizes, setSizes] = useState<S.StorePrice[] | null>(null); // two to merge that say different sizes
  const merge = (uids: string[]) => {
    const [a, b] = offers.filter(o => uids.includes(o.uid));
    setPicked(null);
    if (a && b && !oneSize(a, b)) setSizes([a, b]);
    else if (a && b) S.mergeOffers(a, b, name);
  };
  const pick = (uid: string) => {
    const now = picked!.includes(uid) ? picked!.filter(u => u !== uid) : [...picked!, uid];
    if (now.length === 2) merge(now);
    else setPicked(now);
  };
  const here_ = useRef<HTMLLIElement>(null);
  // Back from this store's page with the item's sheet open: go to the field the page was for. A product's page puts the
  // cursor in that product's price; a search opens Paste link. No separate question.
  useEffect(() => {
    const a = d.asking;
    if (!a || a.storeUid !== store.uid || keyOf(a.name) !== itemKey) return;
    S.stopAsking();
    if (!a.url) {
      setPasting(true);
      return;
    }
    const o = offers.find(x => x.url === a.url) ?? offers[0];
    const el =
      (o && here_.current?.querySelector<HTMLInputElement>(`input.store-price[data-offer="${o.uid}"]`)) ??
      here_.current?.querySelector<HTMLInputElement>("input.store-price");
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus();
    el.select();
    el.classList.add("asked");
    setTimeout(() => el.classList.remove("asked"), 2400);
  }, [d.asking]);
  const paid = d.prices.filter(p => p.key === itemKey && p.storeUid === store.uid).sort((a, b) => b.at - a.at)[0];
  const [hits, setHits] = useState<{ title: string; url: string; price: number; image: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = searchLink(store, d.sealed ? name : query); // encrypted: never the note
  const find = async () => {
    setBusy(true);
    setError("");
    // encrypted: the item's name alone, never its note
    const r = await S.findProducts(store.uid, d.sealed ? name : query);
    setHits(r.hits);
    setError(r.error);
    setBusy(false);
  };
  const here = !!option;
  const assign = () => {
    if (!here) S.linkOption(name, store.uid, "", "");
  };
  /** A found or pasted product becomes an offer at this store, with the size read from its name. */
  const addProduct = (product: string, url: string, cents: number) => {
    saveProduct(offers, { name, store, product, url, cents }, setReading);
    assign();
  };
  const [pasting, setPasting] = useState(false);
  const [reading, setReading] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pastedName, setPastedName] = useState("");
  const [nameEdited, setNameEdited] = useState(false); // until someone edits the name, it follows the link
  const link = readPastedLink(pasted);
  const onPaste = (v: string) => {
    setPasted(v);
    if (!nameEdited) setPastedName(readPastedLink(v)?.product ?? "");
  };
  const savePasted = () => {
    if (!link) return;
    addProduct(upTo(pastedName.trim() || link.product || name, 160), link.url, -1);
    setPasting(false);
    setPasted("");
    setPastedName("");
    setNameEdited(false);
    setHits(null);
  };
  const rows = [
    ...offers.map(o => ({ uid: o.uid, offer: o as S.StorePrice | undefined })),
    ...(offers.length ? [] : [{ uid: plainUid, offer: undefined }]),
    ...blank.filter(u => !offers.some(o => o.uid === u)).map(u => ({ uid: u, offer: undefined })),
  ];
  return (
    <li className="storeopt" ref={here_}>
      <div className="store-actions">
        <button
          className={here ? "chip small on" : "chip small"}
          aria-pressed={here}
          aria-label={t("Buy at {store}", { store: store.name })}
          onClick={() => (here ? S.unlinkOption(option!.uid) : S.linkOption(name, store.uid, "", ""))}
        >
          {here && <CheckIcon size={14} />} <Typed>{store.name}</Typed>
        </button>
        <span>
          {search && (
            <a
              className="plain small with-icon"
              href={search}
              target="_blank"
              rel="noreferrer"
              onClick={() => S.noteOpened(name, store.uid, "", "")}
            >
              {t("Search")} <OpenIcon size={14} />
            </a>
          )}
          {has("search") && domainOf(store) && (
            <button className="plain small" disabled={busy} onClick={find}>
              {busy ? t("Finding…") : t("Find")}
            </button>
          )}
          <button className="plain small" onClick={() => setPasting(!pasting)}>
            {t("Paste link")}
          </button>
        </span>
      </div>
      {option?.product && (
        <div className="spread">
          {option.url ? (
            <a
              className="product-link"
              href={option.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => S.noteOpened(name, store.uid, option.product, option.url)}
            >
              <Typed>{option.product}</Typed> <OpenIcon size={13} />
            </a>
          ) : (
            <span className="muted">
              <Typed>{option.product}</Typed>
            </span>
          )}
          <button
            className="plain small"
            onClick={() => S.linkOption(name, store.uid, "", "")}
            aria-label={t("Remove product")}
          >
            {t("Remove")}
          </button>
        </div>
      )}
      <div className="offer offer-head" aria-hidden>
        <span />
        <span>{t("Size")}</span>
        <span>{t("Price")}</span>
        <span />
      </div>
      {rows.map((r, i) => (
        <OfferRow
          key={r.uid}
          uid={r.uid}
          offer={r.offer}
          store={store}
          name={name}
          first={i === 0}
          usualUnit={usualUnit}
          pound={d.storePrices.some(p => p.key === itemKey && p.sizeUnit === "lb")}
          hint={i === 0 && paid ? t("{price} paid", { price: money(paid.price, store.uid) }) : money(0, store.uid)}
          picked={picked && r.offer ? picked.includes(r.uid) : null}
          onPick={() => pick(r.uid)}
        />
      ))}
      <div className="offer-acts">
        <button
          aria-label={t("Add another size or product")}
          className="plain small with-icon"
          onClick={() => setBlank([...blank, crypto.randomUUID().replace(/-/g, "").slice(0, 16)])}
        >
          <PlusIcon size={14} /> {t("Add")}
        </button>
        {offers.length > 1 && (
          <button
            aria-label={picked || sizes ? t("Cancel merging") : t("Merge products at {store}", { store: store.name })}
            className="plain small"
            onClick={() => {
              if (picked || sizes) {
                setPicked(null);
                setSizes(null);
              } else if (offers.length === 2) merge(offers.map(o => o.uid));
              else setPicked([]);
            }}
          >
            {picked || sizes ? t("Cancel") : t("Merge")}
          </button>
        )}
      </div>
      {picked && (
        <p className="muted small-note" role="status">
          {t("Pick two that are the same product.")}
        </p>
      )}
      {sizes && (
        <div role="group" aria-label={t("Size of the merged product")}>
          <p className="muted small-note" role="status">
            {t("These products have different sizes. Which size is right?")}
          </p>
          <div className="chipwrap">
            {sizes.map(o => (
              <button
                key={o.uid}
                className="chip small"
                onClick={() => {
                  S.mergeOffers(sizes[0]!, sizes[1]!, name, o);
                  setSizes(null);
                }}
              >
                {commas(
                  sizeText({ qty: o.sizeQty, unit: o.sizeUnit }, o.pack),
                  o.price >= 0 && money(o.price, store.uid),
                )}
              </button>
            ))}
          </div>
        </div>
      )}
      {pasting && d.sealed && <p className="muted small-note">{t("The server opens the page to read its price.")}</p>}
      {pasting && (
        <form
          className="paste"
          onSubmit={e => {
            e.preventDefault();
            savePasted();
          }}
        >
          <input
            value={pasted}
            onChange={e => onPaste(e.target.value)}
            placeholder={t("Paste a {store} product link", { store: store.name })}
            aria-label={t("Product link at {store}", { store: store.name })}
            inputMode="url"
            autoFocus
          />
          {pasted.trim() && !link && (
            <p className="error" role="alert">
              {t("That isn't an https link.")}
            </p>
          )}
          {link && (
            <input
              value={pastedName}
              onChange={e => {
                setPastedName(e.target.value);
                setNameEdited(true);
              }}
              placeholder={name}
              maxLength={160}
              aria-label={t("Product name")}
            />
          )}
          <button className="primary small" disabled={!link} aria-label={t("Save link")}>
            {t("Save")}
          </button>
        </form>
      )}
      {reading && (
        <p className="muted small-note" role="status">
          {rich("Reading the price from {store}'s page…", { store: <Typed>{store.name}</Typed> })}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {hits && hits.length === 0 && !error && (
        <p className="muted">{t("No products found. Try Search, then paste the product's link.")}</p>
      )}
      {hits && hits.length > 0 && (
        <ul className="hits">
          {hits.map(h => (
            <li key={h.url}>
              <button
                onClick={() => {
                  addProduct(h.title, h.url, h.price);
                  setHits(null);
                }}
              >
                {h.image ? (
                  <img
                    className="hit-img"
                    src={h.image}
                    alt=""
                    loading="lazy"
                    width={48}
                    height={48}
                    onError={e => {
                      (e.target as HTMLImageElement).style.visibility = "hidden";
                    }}
                  />
                ) : (
                  <span className="hit-img" aria-hidden />
                )}
                <span>
                  {h.title}
                  {h.price > 0 && (
                    <span className="hit-price"> {t("{price} online", { price: money(h.price, store.uid) })}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * One offer at a store: its product (if any), price and package size, saved when a field is left or the sheet closes.
 */
function OfferRow({
  uid,
  offer,
  store,
  name,
  first,
  hint,
  usualUnit,
  pound,
  picked,
  onPick,
}: {
  uid: string;
  offer?: S.StorePrice;
  store: Store;
  name: string;
  first: boolean;
  hint: string;
  usualUnit: string;
  pound: boolean;
  /** Whether it is picked for merging; null: nothing is being merged. */ picked: boolean | null;
  onPick: () => void;
}) {
  const [price, setPrice] = useState(offer && offer.price >= 0 ? plain(offer.price, store.uid) : "");
  const [size, setSize] = useState(
    offer ? sizeText(offer.sizeQty > 0 ? { qty: offer.sizeQty, unit: offer.sizeUnit } : null, offer.pack) : "",
  );
  // A size or price set elsewhere (a found product, another phone) shows here unless this field is being typed in.
  const whole = offer && offer.sizeQty > 0 ? { qty: offer.sizeQty, unit: offer.sizeUnit } : null,
    pack = offer?.pack ?? null,
    shownSize = sizeText(whole, pack);
  const shownPrice = offer && offer.price >= 0 ? plain(offer.price, store.uid) : "";
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) {
      setSize(shownSize);
      setPrice(shownPrice);
    }
  }, [shownSize, shownPrice]);
  const save = (priceText: string, sizeText: string) => {
    editing.current = false;
    const cents = priceText.trim() === "" ? -1 : readPrice(priceText, store.uid);
    if (cents === null) return;
    const as = sizeText.trim() === shownSize,
      read = as ? null : readSize(sizeText.trim().replace(/^(\d+(?:[.,]\d+)?)$/, `$1 ${usualUnit}`));
    const sz = as ? (whole ?? { qty: 0, unit: "" }) : (read?.size ?? (sizeText.trim() ? null : { qty: 0, unit: "" }));
    if (!sz) return;
    if (as && offer ? offer.price === (cents < 0 ? -1 : cents) : !offer && cents < 0 && !sz.qty) return;
    S.putOffer({
      uid,
      name,
      storeUid: store.uid,
      product: offer?.product ?? "",
      url: offer?.url ?? "",
      cents: cents < 0 ? -1 : cents,
      sizeQty: sz.qty,
      sizeUnit: sz.unit,
      source: cents < 0 ? "" : "typed",
      ...(as ? {} : { pack: read?.pack ?? null }),
    });
  };
  const latest = useRef({ price, size, save });
  latest.current = { price, size, save };
  useEffect(
    () => () => {
      const l = latest.current;
      if (editing.current) l.save(l.price, l.size);
    },
    [],
  );
  const per = offer ? unitPrice(offer.price, whole) : null;
  /** Which one the printed measure is: said by a person, it is no guess any more. */
  const settle = (how: "each" | "total") => {
    if (!offer || !whole || !pack) return;
    const sz = asPack(whole, pack, how);
    S.putOffer({
      uid,
      name,
      storeUid: store.uid,
      product: offer.product,
      url: offer.url,
      cents: offer.price,
      sizeQty: sz.qty,
      sizeUnit: sz.unit,
      source: (offer.source ?? "") as S.PriceSource,
      pack: { count: pack.count, how, sure: true },
    });
  };
  const what = first ? "" : offer?.product || t("another size");
  const blur = (e: React.KeyboardEvent) => {
    if (isEnter(e)) (e.target as HTMLInputElement).blur();
  };
  return (
    <div className="offer">
      <span className="offer-name">
        {offer?.product ? (
          offer.url ? (
            <a
              className="product-link"
              href={offer.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => S.noteOpened(name, store.uid, offer.product, offer.url)}
            >
              <Typed>{offer.product}</Typed> <OpenIcon size={13} />
            </a>
          ) : (
            offer.product
          )
        ) : (
          <span className="muted">{first ? t("Usual size") : t("Other size")}</span>
        )}
        {per && (
          <span className="muted">
            {" "}
            · {about(offer!, perUnit(per, store.uid, pound))}
            {pack && ` · ${t("{price}/ea", { price: money(Math.round(offer!.price / pack.count), store.uid) })}`}
          </span>
        )}
        {offer?.code && (
          <span className="muted barcode" title={t("Barcode number, from a receipt")}>
            {" "}
            · <span className="mono">{offer.code}</span>
          </span>
        )}
      </span>
      <input
        className="offer-size"
        value={size}
        placeholder={sizeText(parseSize(S.region().measures === "metric" ? "500 g" : "64 oz"))}
        aria-label={
          what
            ? t("Size for {product} at {store}", { product: what, store: store.name })
            : t("Size at {store}", { store: store.name })
        }
        onChange={e => {
          editing.current = true;
          setSize(e.target.value);
        }}
        onBlur={e => save(price, e.target.value)}
        onKeyDown={blur}
      />
      <input
        className="store-price"
        data-offer={uid}
        value={price}
        inputMode="decimal"
        placeholder={hint}
        aria-label={
          what
            ? t("Price for {product} at {store}", { product: what, store: store.name })
            : t("Price at {store}", { store: store.name })
        }
        onChange={e => {
          editing.current = true;
          setPrice(e.target.value);
        }}
        onBlur={e => save(e.target.value, size)}
        onKeyDown={blur}
      />
      {picked !== null ? (
        <button
          className={picked ? "chip small on pick-offer" : "chip small pick-offer"}
          aria-pressed={picked}
          aria-label={t("Merge {product}", { product: offer?.product || t("this price") })}
          onClick={onPick}
        >
          <CheckIcon size={14} />
        </button>
      ) : offer ? (
        <button
          className="icon small-icon remove-offer"
          aria-label={t("Remove {product} at {store}", {
            product: offer.product || t("this price"),
            store: store.name,
          })}
          title={t("Remove (Undo appears)")}
          onClick={() => S.removeOffer(offer, name, store.name)}
        >
          <CloseIcon size={16} />
        </button>
      ) : (
        <span />
      )}
      {pack && whole && (
        <div
          className="offer-pack"
          role="group"
          aria-label={t("What {size} is", { size: sizeText(printedOf(whole, pack)) })}
        >
          <span className="muted">
            {t("{count} in it. {size} is", { count: pack.count, size: sizeText(printedOf(whole, pack)) })}
          </span>
          <button
            className={pack.how === "each" ? "chip small on" : "chip small"}
            aria-pressed={pack.how === "each"}
            onClick={() => settle("each")}
          >
            {t("each")}
          </button>
          <button
            className={pack.how === "total" ? "chip small on" : "chip small"}
            aria-pressed={pack.how === "total"}
            onClick={() => settle("total")}
          >
            {t("in all")}
          </button>
          {!pack.sure && <span className="muted">{t("a guess")}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * A product at a store becomes a price for that product (a SKU): the offer with the same link is updated, one from a
 * receipt whose printed words are this product or a plain price with no product yet takes it, or it is a new offer. One
 * of another size doesn't take it: its price is not this product's. The size is read from its name. Where the store's pages answer, the page's own price and barcode number follow
 * (shared/stores.ts, pagePrice). Returns the offer's uid.
 */
function saveProduct(
  offers: S.StorePrice[],
  p: {
    name: string;
    store: S.Store;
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

/**
 * Back from a product's page with no sheet open (it was opened from the list), the list asks that product's price:
 * "Price at Sam's Club for Member's Mark Coffee, 40 oz?". With the item's sheet open, the sheet's own price field takes
 * the cursor instead (StoreOption).
 */
export function AskPrice({ ask }: { ask: S.Opened }) {
  const d = S.useList();
  const [price, setPrice] = useState("");
  const st = d.stores.find(s => s.uid === ask.storeUid);
  if (!st || !ask.url) return null;
  const key = keyOf(ask.name);
  const offers = d.storePrices.filter(p => p.key === key && p.storeUid === st.uid);
  const o = offers.find(x => x.url === ask.url);
  const sz = o?.sizeQty ? { qty: o.sizeQty, unit: o.sizeUnit } : parseSize(ask.product);
  const what = commas(ask.product || ask.name, sz && sizeText(sz));
  const cents = readPrice(price, st.uid) || -1;
  const save = () => {
    if (cents < 0) return;
    if (o)
      S.putOffer({
        uid: o.uid,
        name: ask.name,
        storeUid: st.uid,
        product: o.product,
        url: o.url,
        cents,
        sizeQty: o.sizeQty,
        sizeUnit: o.sizeUnit,
        source: "typed",
      });
    else
      saveProduct(offers, {
        name: ask.name,
        store: st,
        product: ask.product,
        url: ask.url,
        cents,
        size: sz,
        typed: true,
      });
    if (!d.options.some(x => x.key === key && x.storeUid === st.uid)) S.linkOption(ask.name, st.uid, "", "");
    S.stopAsking();
  };
  return (
    <form
      className="ask-price"
      onSubmit={e => {
        e.preventDefault();
        save();
      }}
    >
      <label>
        <span>{rich("Price at {store} for {what}?", { store: <Typed>{st.name}</Typed>, what })}</span>
        <span className="inline">
          <input
            value={price}
            onChange={e => setPrice(e.target.value)}
            inputMode="decimal"
            placeholder={o && o.price >= 0 ? plain(o.price, st.uid) : money(0, st.uid)}
            aria-label={t("Price at {store} for {ask}", { store: st.name, ask: ask.name })}
            autoFocus
          />
          <button className="primary small" disabled={cents < 0}>
            {t("Save")}
          </button>
          <button type="button" className="plain small" onClick={S.stopAsking}>
            {t("Not now")}
          </button>
        </span>
      </label>
    </form>
  );
}
