import type { IncomingMessage, ServerResponse } from "node:http";
import { textOf } from "../shared/charset.ts";
import { CURRENCIES, storeCurrency, priceIn } from "../shared/money.ts";
import {
  STORE_KINDS,
  domainOf,
  siteOf,
  readsPrice,
  kindOfSite,
  siteOfLink,
  numberInLink,
  inSite,
  productPage as looksLikeProduct,
} from "../shared/stores.ts";
import { sql, identityOf } from "./database.ts";
import { has, NOT_HERE } from "./extras.ts";
import { type Times, WINDOW_MS, dropOldest, urlOf, json } from "./http.ts";
import { fetchBytes } from "./imports.ts";
import { type ProductPage, readProductPage } from "./pages.ts";
import { PAGE_BASE, SEARXNG } from "./settings.ts";
import { thumbLink } from "./thumbs.ts";

/** A product found by a search, as the cache keeps it: price in cents, -1 unknown; img is the picture's own address. */
type Hit = { title: string; url: string; price: number; img: string };

/** A cache entry: a search's hits, or one product page. */
type Kept = { at: number; hits?: Hit[]; page?: ProductPage };

const LOOKUPS = 30; // product lookups per household per minute

const lookups: Times = new Map();

/** All together: a search engine that gets too many from this address turns everyone away. */
const LOOKUPS_ALL = { minute: 120, day: 5000 },
  allLookups: number[] = [];

function lookupLeft(who: string): boolean {
  const now = Date.now(),
    times = (lookups.get(who) ?? []).filter(t => now - t < WINDOW_MS);
  while (allLookups.length && now - allLookups[0]! > 86_400_000) allLookups.shift();
  if (
    times.length >= LOOKUPS ||
    allLookups.length >= LOOKUPS_ALL.day ||
    allLookups.filter(t => now - t < WINDOW_MS).length >= LOOKUPS_ALL.minute
  )
    return false;
  times.push(now);
  lookups.set(who, times);
  allLookups.push(now);
  return true;
}

// Product lookups, kept a day per store website and search, so a repeated search is instant and works while the search
// engine is down. In memory only: what people search for is written nowhere (docs/ENCRYPTION.md). It holds no household
// or who searched. Older answers are used only when a fresh search fails.
const FRESH_MS = 24 * 3600_000,
  CACHE_MAX = 2000;

const found = new Map<string, Kept>(); // `${site}|${query}` -> hits, `page|${url}` -> page

function keep(key: string, what: { hits: Hit[] } | { page: ProductPage }) {
  found.delete(key);
  found.set(key, { at: Date.now(), ...what });
  dropOldest(found, CACHE_MAX);
}

// Pictures are signed when served, because the signing key changes with each start of this process.
const served = (hits: Hit[], at: number) => ({
  hits: hits.map(h => ({ title: h.title, url: h.url, price: h.price, image: thumbLink(h.img) })),
  at,
});

// One product page's price, read once when someone picks or pastes a product at a store whose pages answer (pagePrice
// in shared/stores.ts), like a link preview. Kept a day with the lookups. LIST_PAGE_BASE sends the request elsewhere
// (tests).
/** The store a phone asks about, as the phone says it: its kind, website and currency. Held to what those can be. */
function saidStore(q: URLSearchParams): { kind: string; site: string; currency: string } | null {
  if (!q.has("kind")) return null;
  const kind = Object.hasOwn(STORE_KINDS, q.get("kind")!) ? q.get("kind")! : "other",
    site = domainOf({ kind, site: siteOf(q.get("site") ?? "") }),
    currency = q.get("currency") ?? "";
  return { kind, site, currency: CURRENCIES.includes(currency) ? currency : "USD" };
}

/**
 * The same for a phone on a version from before 2026-12-23, which names a store by its ID. null: not its household's.
 */
async function storeBefore(
  uid: string,
  household: string,
): Promise<{ kind: string; site: string; currency: string } | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(uid)) return null;
  const [st] = await sql(`SELECT household_id, kind FROM store WHERE uid = '${uid}'`);
  return st && String(st[0]) === household
    ? { kind: String(st[1]), ...(await webOf(uid, household, String(st[1]))) }
    : null;
}

/** A store's website, and the currency its prices are in. */
async function webOf(storeUid: string, household: string, kind: string): Promise<{ site: string; currency: string }> {
  const [w] = await sql(`SELECT site, currency FROM store_site WHERE store_uid = '${storeUid}'`);
  const [r] = await sql(`SELECT currency FROM household_region WHERE household_id = ${household.replace(/\D/g, "")}`);
  const site = domainOf({ kind, site: String(w?.[0] ?? "") });
  return { site, currency: storeCurrency(String(w?.[1] ?? ""), site, String(r?.[0] ?? "")) };
}

/** The products a search finds at a store's website, at most 8. null: the search engine didn't answer. */
async function search(q: string, kind: string, site: string, currency: string): Promise<Hit[] | null> {
  const k = STORE_KINDS[kind];
  const r = await fetch(`${SEARXNG}?format=json&q=${encodeURIComponent(`${q} site:${site}`)}`, {
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!r?.ok) return null;
  let hits: (Hit & { sure: number })[] = [];
  type Result = { url?: string; title?: string; content?: string; thumbnail?: string; img_src?: string };
  for (const x of ((await r.json()) as { results?: Result[] }).results ?? []) {
    const u = String(x.url ?? ""),
      title = String(x.title ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(
          /\s*[-|:]\s*(Walmart(?:\.com| Business)?|Target|Sam's Club|Samsclub\.com|BJ's.*|ALDI.*|Amazon\.com.*)$/i,
          "",
        );
    let host = "";
    try {
      host = new URL(u).hostname;
    } catch {
      continue;
    }
    // A built-in kind knows its product pages; at any other website the address tells, near enough.
    const sure = k?.product ? (k.product.test(u) ? 2 : 0) : inSite(host, site) ? looksLikeProduct(u) : 0;
    if (!u.startsWith("https://") || !sure || u.length > 600 || hits.some(h => h.url === u)) continue;
    // A price in the search snippet, when there is one in this store's currency ("$12.98"). It is the online price, and
    // only a starting point.
    const price = priceIn(`${x.content ?? ""} ${x.title ?? ""}`, currency);
    const img = String(x.thumbnail || x.img_src || "");
    hits.push({ title: title.slice(0, 160) || u, url: u, price, img, sure });
    if (hits.length >= 20) break;
  }
  // Surely products first, and the maybes only when there are none of those.
  if (hits.some(h => h.sure === 2)) hits = hits.filter(h => h.sure === 2);
  return hits.slice(0, 8).map(({ sure: _, ...h }) => h);
}

/** A link's product by its number there: the one a search finds at the same website under the same number. */
async function byNumber(link: string, currency: string): Promise<ProductPage | null> {
  const number = numberInLink(link),
    site = siteOfLink(link);
  if (!has.search || !number || !site) return null;
  const hits = await search(number, kindOfSite(site), site, currency).catch(() => null),
    hit = hits?.find(h => h.title !== h.url && numberInLink(h.url).toUpperCase() === number.toUpperCase());
  return hit ? { price: hit.price, title: hit.title, code: "", currency: hit.price > 0 ? currency : "" } : null;
}

export async function productPage(req: IncomingMessage, res: ServerResponse) {
  const url = urlOf(req),
    storeUid = url.searchParams.get("store") ?? "",
    u = url.searchParams.get("u") ?? "",
    named = url.searchParams.has("name"); // the link doesn't tell the product's name, and it is asked for too
  if (!u.startsWith("https://") || u.length > 600) return json(res, 400, { error: "bad request" });
  const id = await identityOf(req.headers.authorization);
  if (!id) return json(res, 401, { error: "not signed in" });
  const [m] = await sql(`SELECT household_id FROM member WHERE identity = 0x${id}`);
  const st = m && (saidStore(url.searchParams) ?? (await storeBefore(storeUid, String(m[0]))));
  if (!st) return json(res, 404, { error: "no such store" });
  // Any store's page may be tried, but for those that turn tools away: one page, asked for by a member.
  if (!readsPrice(u) && !named) return json(res, 200, { price: -1 });
  const kind = kindOfSite(siteOfLink(u)),
    { currency } = st;
  const key = `page|${currency === "USD" ? "" : currency + "|"}${u}`,
    kept = found.get(key);
  if (kept?.page && (kept.page.title || !named) && Date.now() - kept.at < FRESH_MS) return json(res, 200, kept.page);
  if (!lookupLeft(String(m[0]))) return json(res, 429, { error: "Too many searches. Try again in a minute." });
  let page: ProductPage | null = null;
  if (readsPrice(u))
    try {
      // The same guarded fetch, named honestly: a store that turns tools away keeps its price to itself.
      const { body, type } = await fetchBytes(PAGE_BASE ? `${PAGE_BASE}?u=${encodeURIComponent(u)}` : u, {
        timeoutMs: 12000,
        max: 3 * 1024 * 1024,
        accept: "text/html",
        plain: !!PAGE_BASE,
      });
      page = readProductPage(textOf(body, [], type), kind, currency);
      if (page.price > 0) keep(key, { page });
    } catch {
      page = kept?.page ?? null;
    }
  if (named && !page?.title) {
    const found = await byNumber(u, currency);
    if (found) {
      page = page && page.price > 0 ? { ...page, title: found.title } : found;
      keep(key, { page });
    }
  }
  json(res, 200, page ?? { price: -1 });
}

export async function products(req: IncomingMessage, res: ServerResponse) {
  const url = urlOf(req),
    storeUid = url.searchParams.get("store") ?? "",
    q = (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim();
  if (!has.search) return json(res, 404, NOT_HERE);
  if (!q || q.length > 120) return json(res, 400, { error: "bad request" });
  const id = await identityOf(req.headers.authorization);
  if (!id) return json(res, 401, { error: "not signed in" });
  const [m] = await sql(`SELECT household_id FROM member WHERE identity = 0x${id}`);
  const st = m && (saidStore(url.searchParams) ?? (await storeBefore(storeUid, String(m[0]))));
  if (!st) return json(res, 404, { error: "no such store" });
  const { kind, site, currency } = st;
  if (!site) return json(res, 200, { hits: [] });
  const key = `${site}|${currency === "USD" ? "" : currency + "|"}${q.toLowerCase()}`,
    kept = found.get(key);
  if (kept?.hits && Date.now() - kept.at < FRESH_MS) return json(res, 200, served(kept.hits, kept.at));
  // Only searches that reach the search engine count toward the limit.
  if (!lookupLeft(String(m[0]))) return json(res, 429, { error: "Too many searches. Try again in a minute." });
  const hits = await search(q, kind, site, currency);
  if (!hits)
    return kept?.hits ? json(res, 200, served(kept.hits, kept.at)) : json(res, 502, { error: "Search failed." });
  // An empty answer is not kept: the search engine sometimes returns nothing on a bad minute.
  if (hits.length) keep(key, { hits });
  json(res, 200, served(hits, Date.now()));
}

setInterval(() => {
  const now = Date.now();
  for (const [id, times] of lookups) if (!times.some(t => now - t < WINDOW_MS)) lookups.delete(id);
}, WINDOW_MS).unref();
