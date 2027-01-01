// Product pages: searched for and read through the gateway, and the price asked for on coming back from one.
import { app, bump, signedIn } from "./base.ts";
import { currencyAt } from "./region.ts";
import { t } from "../words.ts";
import { heard } from "../heard.ts";

/**
 * A store page opened from the list: a product's page (its link and name) or a search (url ""). Coming back asks its
 * price.
 */
export type Opened = { name: string; storeUid: string; product: string; url: string; at: number };

let opened: Opened | null = null;
export let asking: Opened | null = null;

export function noteOpened(name: string, storeUid: string, product: string, url: string) {
  opened = { name, storeUid, product, url, at: Date.now() };
}

/** Back from a store's page that was opened from the list: ask what it costs there. */
export function askPrice() {
  if (opened && Date.now() - opened.at > 1500 && Date.now() - opened.at < 30 * 60_000) {
    asking = opened;
    bump();
  }
  opened = null;
}

export function stopAsking() {
  asking = null;
  bump();
}

/** Sheets open now: the price question shows in the first one, or on the list when none is open. */
export let sheets: symbol[] = [];

export const anySheet = () => sheets.length > 0;

export function sheetOpened() {
  const me = Symbol();
  sheets = [...sheets, me];
  bump();
  return {
    me,
    close: () => {
      sheets = sheets.filter(s => s !== me);
      bump();
    },
  };
}

/** What a lookup needs to know of the store. The server has no list of ours to find it in. */
function aboutStore(uid: string) {
  const s = app.cache.stores.find(x => x.uid === uid);
  return new URLSearchParams({ kind: s?.kind ?? "other", site: s?.site ?? "", currency: currencyAt(uid) }).toString();
}

/** A product page's price, read once on the server for stores whose pages answer (shared/stores.ts, pagePrice). */
export async function readPage(
  storeUid: string,
  url: string,
  /** The link doesn't tell the product's name: a search for its number may, where the page doesn't either. */ named = false,
): Promise<{ price: number; title: string; code: string; currency: string }> {
  try {
    const r = await fetch(`/api/page?${aboutStore(storeUid)}&u=${encodeURIComponent(url)}${named ? "&name=1" : ""}`, {
      headers: signedIn(),
      ...(named ? { signal: AbortSignal.timeout(20_000) } : {}),
    });
    const b = await r.json().catch(() => ({}));
    return {
      price: typeof b.price === "number" ? b.price : -1,
      title: String(b.title ?? ""),
      code: String(b.code ?? ""),
      currency: String(b.currency ?? ""),
    };
  } catch {
    return { price: -1, title: "", code: "", currency: "" };
  }
}

/**
 * Product pages for an item at a store, through the gateway (it checks this phone is in the household). Needs a
 * connection.
 */
export async function findProducts(
  storeUid: string,
  name: string,
): Promise<{ hits: { title: string; url: string; price: number; image: string }[]; error: string }> {
  try {
    const r = await fetch(`/api/products?${aboutStore(storeUid)}&q=${encodeURIComponent(name)}`, {
      headers: signedIn(),
    });
    const body = await r.json().catch(() => ({}));
    return r.ok
      ? { hits: body.hits ?? [], error: "" }
      : { hits: [], error: body.error ? heard(body.error) : t("Search failed.") };
  } catch {
    return { hits: [], error: t("No connection.") };
  }
}
