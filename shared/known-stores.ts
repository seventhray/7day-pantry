// The chains the app knows: the ones in stores.ts, whose search pages it knows too, and those of store-list.ts.
import { STORE_LIST } from "./store-list.ts";
import {
  domainOf,
  inSite,
  kindOfSite,
  KNOWN_STORES,
  plainStore,
  siteOfLink,
  STORE_KINDS,
  type StoreSite,
} from "./stores.ts";

type Known = {
  name: string;
  key: string;
  /** Country, and the website there or "". */ where: Map<string, string>;
  /** One the app has by hand. */ ours: boolean;
  /** In one area of a country only. */ local: boolean;
};
const ALL: Known[] = STORE_LIST.map(([name, where, local]) => ({
  name,
  key: plainStore(name),
  where: new Map(where.split(" ").map(w => [w.slice(0, 2), w.slice(3)])),
  ours: false,
  local: !!local,
}));
for (const [name, site] of KNOWN_STORES) {
  const key = plainStore(name),
    k = ALL.find(x => x.key === key);
  if (k) k.ours = true;
  else ALL.push({ name, key, where: new Map([["us", site]]), ours: true, local: false });
}
ALL.sort((a, b) => b.key.length - a.key.length);

/** Where prices are in it, of the countries the list has */
const COUNTRY: Record<string, string> = { USD: "us", CAD: "ca", GBP: "gb", AUD: "au", NZD: "nz", ZAR: "za" };
/**
 * A few stores for what was typed: their names, or a word in them, start with it. Those where the household is come
 * first. A chain of several countries, none of them this one, comes without a website: Aldi's in Ireland is no help in
 * Germany.
 */
export function suggestStores(typed: string, currency = "USD", region = "", max = 6): [name: string, site: string][] {
  const q = plainStore(typed),
    country = COUNTRY[currency] ?? (currency === "EUR" && region === "IE" ? "ie" : "");
  const site = (k: Known) => k.where.get(country) || (k.where.size === 1 ? [...k.where.values()][0]! : "");
  if (!q) return [];
  const rank = (k: Known) =>
    (k.where.has(country) ? 0 : 8) + (k.key.startsWith(q) ? 0 : 4) + (k.ours ? 0 : 2) + (k.local ? 1 : 0);
  return ALL.filter(k => k.key.startsWith(q) || k.name.split(" ").some(w => plainStore(w).startsWith(q)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en"))
    .slice(0, max)
    .map(k => [k.name, site(k)]);
}

/** Its name begins a longer one of its own shops ("Tesco Express"), and is no ordinary word ("House", "Paul"). */
const begins = (k: Known, key: string, words: string[]) =>
  key.startsWith(k.key) &&
  (k.ours || k.key.length >= 8 || k.name.includes(" ")) &&
  words.some((_, i) => plainStore(words.slice(0, i + 1).join(" ")) === k.key);
const named = (said: string, among: Known[]): Known | undefined => {
  const s = said.replace(/^\s*M ?& ?S\b/i, "Marks & Spencer"),
    key = plainStore(s),
    words = s.trim().split(/\s+/);
  return key.length < 2 ? undefined : (among.find(k => k.key === key) ?? among.find(k => begins(k, key, words)));
};

const LABELS = Object.values(STORE_KINDS).flatMap(k => (k.domain ? [k.label] : [])),
  WIDE = ALL.filter(k => !k.local || k.ours);
/** The chain a store is of, "" for any other: the name of a small shop, or of a chain in one town, could tell where someone lives. */
export const chainOf = (store: string): string =>
  LABELS.find(l => plainStore(store).startsWith(plainStore(l))) ?? named(store, WIDE)?.name ?? "";

/** Letters to put in, take out or change to make one of the other; more than most, and it stops counting. */
function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > most) return most + 1;
    row = next;
  }
  return row[b.length]!;
}
/** The one of these names that a row is, but for a letter or two: "OSTCO". "" when two are as near. */
export function nearStore(rows: string[], names: string[], shortest: number): string {
  const keys = rows.map(plainStore).filter(k => k.length >= shortest - 1),
    near = names
      .map(name => {
        const key = plainStore(name),
          most = key.length < shortest ? -1 : key.length < 9 ? 1 : 2;
        return { name, off: Math.min(9, ...keys.map(k => apart(k, key, Math.max(0, most)))), most };
      })
      .filter(x => x.off <= x.most)
      .sort((a, b) => a.off - b.off);
  return near[0] && near[0].off !== near[1]?.off ? near[0].name : "";
}
/** The chain one of these rows names. */
export function chainIn(rows: string[]): string {
  for (const r of rows) {
    const k = named(r, ALL);
    if (k) return k.name;
  }
  return "";
}
/** The chain whose website one of these rows has: "www.tesco.com/myaccount". */
export function chainOfSite(rows: string[]): string {
  for (const r of rows)
    for (const [site] of r.toLowerCase().matchAll(/(?:[a-z0-9-]+\.)+[a-z]{2,}/g)) {
      const k = ALL.find(k => [...k.where.values()].some(s => s && inSite(site, s)));
      if (k) return k.name;
    }
  return "";
}
export const nearChain = (rows: string[]): string =>
  nearStore(
    rows,
    ALL.map(k => k.name),
    6,
  );

/** Chains whose name may be on products of their own: Publix, Tesco. */
const ON_PRODUCTS = new Set(ALL.map(k => k.key).filter(n => n.length > 3));
/** Whether a word is the name of a chain other than the one a receipt is from. */
export const elsewhere = (word: string, store: string): boolean =>
  ON_PRODUCTS.has(word) && !plainStore(store).includes(word);

/**
 * The store a product's link is of: the household's store with that website, or of that chain, or else one to add, by
 * the chain's name or the website's.
 */
export function storeOfLink<S extends StoreSite & { name: string }>(
  url: string,
  stores: S[],
): { store: S } | { store: null; name: string; site: string } | null {
  const site = siteOfLink(url);
  if (!site) return null;
  const own = stores.find(s => inSite(site, domainOf(s)));
  if (own) return { store: own };
  const kind = STORE_KINDS[kindOfSite(site)]!,
    chain = kind.domain ? kind.label : chainOfSite([site]),
    alike = chain && stores.find(s => plainStore(s.name) === plainStore(chain));
  return alike ? { store: alike } : { store: null, name: (chain || site).slice(0, 40), site };
}
