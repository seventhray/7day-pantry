/**
 * Amounts and what they come to: one set of rules for the phone, the server and the receipt reader (the
 * phone held a sum at 999 the server let go to 9,999, and a checked-off "3 at $2.50" counted $2.50).
 */
import { baseOf, isWeight, sizeUnit, unlike, type Size } from "./sizes.ts";

/** The most of one item a list holds. */
export const MAX_QTY = 9999;
/** An ingredient beside those an item is on the list for already: the same one is said once. */
export const addLine = (line: string, had = "") =>
  (!had ? line : had.split("; ").includes(line) ? had : `${had}; ${line}`).slice(0, 200);
export const addQty = (a: number, b: number) => Math.min(MAX_QTY, a + b);

/** Units that are exact multiples of each other. Between these groups, or to any other unit, nothing is worked out. */
const TOGETHER: Record<string, number>[] = [
  { g: 1, kg: 1000 },
  { mL: 1, L: 1000 },
  { oz: 1, lb: 16 },
  { "fl oz": 1, pt: 16, qt: 32, gal: 128 },
];
/**
 * Two amounts as one: 1 L and 500 mL are 1500 mL, 500 g and 1500 g are 2000 g. In the larger of the two units where
 * that comes out whole. null: they can't be one amount (2 packs and 1 L), or not one a list holds.
 */
export function together(a: Size, b: Size): Size | null {
  if (a.unit === b.unit) return { qty: addQty(a.qty, b.qty), unit: a.unit };
  const u = sizeUnit(a.unit) || a.unit,
    v = sizeUnit(b.unit) || b.unit,
    of = TOGETHER.find(x => typeof x[u] === "number" && typeof x[v] === "number");
  if (!of) return null;
  const sum = a.qty * of[u]! + b.qty * of[v]!,
    [small, large] = of[u]! < of[v]! ? [u, v] : [v, u],
    unit = sum % of[large]! === 0 ? large : small,
    qty = sum / of[unit]!;
  return Number.isInteger(qty) && qty <= MAX_QTY ? { qty, unit } : null;
}
type Row = { uid: string; listUid: string; key: string; checked: boolean; qty: number; unit: string; price: number };
const byUid = (a: Row, b: Row) => (a.uid < b.uid ? -1 : 1);
/**
 * The item on a list that more of it is added to: one still to buy before one bought, and of several the one whose
 * amount this can be added to.
 */
export function sameOnList<T extends Row>(rows: T[], key: string, unit: string): T | undefined {
  const rank = (x: T) => (x.checked ? 2 : !unit || together({ qty: 1, unit }, { qty: 1, unit: x.unit }) ? 0 : 1);
  return rows.filter(x => x.key === key).sort((a, b) => rank(a) - rank(b) || byUid(a, b))[0];
}
/**
 * The item on its list that one just put there becomes part of, and what that comes to. Only where nothing is lost:
 * both are still to buy, the amounts add up, and no price of its own goes away. A bare "Milk" is any amount of it.
 */
export function joins<T extends Row>(rows: T[], x: Row): { into: T; qty: number; unit: string } | null {
  if (x.checked) return null;
  const bare = (r: Row) => r.qty === 1 && !r.unit;
  for (const into of rows
    .filter(r => r.uid !== x.uid && r.listUid === x.listUid && r.key === x.key && !r.checked)
    .sort(byUid)) {
    if (x.price >= 0 && x.price !== into.price) continue;
    const sum = !!x.unit !== !!into.unit && (bare(x) || bare(into)) ? (bare(x) ? into : x) : together(into, x);
    if (sum) return { into, qty: sum.qty, unit: sum.unit };
  }
  return null;
}

/**
 * What an amount of something comes to. price is for one package, whose size may be known: 2 lb of a 1 lb package is
 * two. With no size known, a counted item is that many times the price, and a weighed or poured amount was priced as a
 * whole. null: nobody can say, as for a litre of something sold by the kilogram.
 */
export function lineTotal(price: number, want: Size, size?: Size | null): number | null {
  const w = want.unit ? baseOf(want) : null,
    p = size && size.qty > 0 ? baseOf(size) : null;
  if (w && p && unlike(want, size!)) return null;
  if (w && p && w.family === p.family && p.amount > 0) return Math.round((price * w.amount) / p.amount);
  return w?.family === "oz" ? price : Math.round(price * Math.max(1, want.qty));
}
/** Nobody's price is for one of these: "24 oz" is one package of that much. */
const SMALL = new Set(["oz", "fl oz", "g", "mL"]);
/** Sold by weight or volume, in odd amounts. */
export const weighed = (unit: string) => baseOf({ qty: 1, unit: sizeUnit(unit) || unit })?.family === "oz";
/**
 * The size a store's price is for: its package's. With none known, a counted thing's is for one. What is weighed is
 * priced by the pound and sold in no even pounds, and receipts often leave the weight out: then the price is that of a
 * package, whatever is wanted now. 24 oz of chicken at $15.14 came to $363.36. Only one typed from the shelf is for a
 * pound, or whatever large unit the item is in ("$4 a pound").
 */
export const sizeOf = (offer: { sizeQty: number; sizeUnit: string; source?: string }, unit: string): Size =>
  offer.sizeQty > 0
    ? { qty: offer.sizeQty, unit: offer.sizeUnit }
    : !unit || (weighed(unit) && (offer.source !== "typed" || SMALL.has(sizeUnit(unit))))
      ? { qty: 0, unit: "" }
      : { qty: 1, unit };
/**
 * Whether what was paid can be the price of what a store's price is for. Not when that is one pound (or kilogram) and
 * this is far more: it bought a package whose weight nobody gave, and $15.14 of chicken is not $15.14 a pound. A
 * package of just a pound goes up by less than half at a time.
 */
export const priceFits = (offer: { price: number; sizeQty: number; sizeUnit: string }, paid: number) =>
  !(offer.sizeQty === 1 && isWeight(offer.sizeUnit) && offer.price > 0 && paid > offer.price * 1.5);
type Offer = {
  uid: string;
  storeUid: string;
  price: number;
  sizeQty: number;
  sizeUnit: string;
  source?: string;
  at: number | bigint;
};
/**
 * What to reckon by for something weighed whose price at a store has no size: what it cost by the pound (or any known
 * size) the last time it was bought, times the amount wanted. At the same store if that is known, else wherever it was.
 * null: the price itself, as it is.
 */
export function lastMeasured<T extends Offer>(offer: Offer, all: T[], unit: string): T | null {
  const u = sizeUnit(unit) || unit;
  if (offer.sizeQty > 0 || !weighed(u) || sizeOf(offer, unit).qty > 0) return null;
  const by = all.filter(
    o =>
      o.price >= 0 &&
      o.sizeQty > 0 &&
      (o.source === "receipt" || o.source === "paid") &&
      weighed(o.sizeUnit) &&
      !unlike({ qty: 1, unit: u }, { qty: 1, unit: o.sizeUnit }),
  );
  const here = by.filter(o => o.storeUid === offer.storeUid);
  return (here.length ? here : by).reduce<T | null>(
    (a, o) => (!a || o.at > a.at || (o.at === a.at && o.uid < a.uid) ? o : a),
    null,
  );
}
