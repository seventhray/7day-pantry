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
