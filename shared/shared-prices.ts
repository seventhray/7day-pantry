/**
 * The shared list of prices: what a line on a confirmed receipt was and cost, for every household on this server. From
 * people who turned it on, and nobody else.
 *
 * Every line goes by itself, with the printed words, the product number, the name, the price, the chain and the month,
 * never with the lines it was bought with. Its mark is another one than the line has among the names
 * (shared-names.ts), so the two can't be put together either. Devices fetch the whole list.
 */
import { CURRENCIES } from "./money.ts";
import type { Priced } from "./receipt-prices.ts";
import { add, asName, asPrinted, handedOut, lineKey, type Line, type Printed } from "./shared-names.ts";
import { chainOf } from "./known-stores.ts";

export type Price = {
  /** Of one, or of a pound or a kilo, in the currency's smallest coin. */ cents: number;
  currency: string;
  /** "" for one of it. */ per: Per;
  month: string;
};
export type Per = "" | "lb" | "kg";
export type PricedLine = Printed & Price & { name: string; mark: string };
/** A line on the list: its names, each with the marks of who gave it, and what it cost. */
export type PriceLine = Line & { prices: (Price & { times: number })[] };
/** As the server hands it out: chain, printed words, product number, name, currency, per, prices with the last first. */
export type PriceRow = [
  store: string,
  text: string,
  code: string,
  name: string,
  currency: string,
  per: Per,
  cents: number[],
];

const MOST = 1_000_000,
  EACH = 12; // prices of a line that are kept
const monthsBefore = (now: Date, n: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7);

/** A line in good order, or null for one that isn't sent or taken: of no known chain, private, or a year old. */
export function asPriced(v: unknown, now = new Date()): PricedLine | null {
  const line = asPrinted(v);
  if (!line?.store) return null;
  const o = v as Record<string, unknown>,
    name = asName(o["name"]),
    { cents, currency, per, month, mark } = o;
  if (!name || typeof mark !== "string" || !/^[0-9a-f]{32}$/.test(mark)) return null;
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 1 || cents > MOST) return null;
  if (typeof currency !== "string" || !CURRENCIES.includes(currency)) return null;
  if (per !== "" && per !== "lb" && per !== "kg") return null;
  if (typeof month !== "string" || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return null;
  // A month ahead, for whoever is a day ahead
  if (month <= monthsBefore(now, 12) || month > monthsBefore(now, -1)) return null;
  return { ...line, name, cents, currency, per, month, mark };
}

export function addPrice(lines: Map<string, PriceLine>, p: PricedLine) {
  add(lines as Map<string, Line>, p, p.month);
  const line = lines.get(lineKey(p))!,
    prices = (line.prices ??= []); // a new line has none yet
  const same = prices.find(
    x => x.cents === p.cents && x.currency === p.currency && x.per === p.per && x.month === p.month,
  );
  if (same) same.times++;
  else prices.push({ cents: p.cents, currency: p.currency, per: p.per, month: p.month, times: 1 });
  prices.sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : b.times - a.times || a.cents - b.cents));
  prices.length = Math.min(prices.length, EACH);
}
/** Prices go within 12 months, and lines with them. */
export function forgetPrices(lines: Map<string, PriceLine>, now: Date) {
  const last = monthsBefore(now, 12);
  for (const [k, l] of lines) {
    l.prices = l.prices.filter(p => p.month > last);
    l.names = l.names.filter(n => n.month > last);
    if (!l.prices.length || !l.names.length) lines.delete(k);
  }
}
/** In the order of their words: the order they came in could tell which were bought together. */
export const inOrder = (lines: Iterable<PriceLine>): PriceLine[] =>
  [...lines].sort((a, b) => (lineKey(a) < lineKey(b) ? -1 : 1));

/** What every device gets: a line whose name others may see (shared-names.ts), by its likeliest name. */
export const pricesOut = (lines: Iterable<PriceLine>): PriceRow[] =>
  [...lines].flatMap(l => {
    const name = handedOut([l])[0]?.[3];
    if (!name) return [];
    const by = new Map<string, PriceRow>();
    for (const p of l.prices) {
      const k = `${p.currency} ${p.per}`,
        row = by.get(k) ?? [l.store, l.text, l.code, name, p.currency, p.per, []];
      if (!row[6].includes(p.cents)) row[6].push(p.cents);
      by.set(k, row);
    }
    return [...by.values()];
  });

/** The list, for looking prices up: a chain's products in a currency, of one or by weight. */
export type SharedPrices = (store: string, currency: string, weighed: boolean) => Priced[];
export function sharedPricesOf(rows: PriceRow[]): SharedPrices {
  const by = new Map<string, Priced[]>();
  for (const [store, , , name, currency, per, cents] of rows) {
    const k = `${store}|${currency}|${!!per}`;
    if (!by.has(k)) by.set(k, []);
    for (const c of cents) by.get(k)!.push({ store, item: name, product: "", cents: c });
  }
  return (store, currency, weighed) => by.get(`${chainOf(store)}|${currency}|${weighed}`) ?? [];
}
