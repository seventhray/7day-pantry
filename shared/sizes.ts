// Package sizes, turned into a common measure so prices can be compared by value. read-size.ts reads them from a text.
// The household's rules use this file (totals.ts), so what it says is the same on every device and in every language.
// Weight and volume share ounces (a fluid ounce of milk weighs about an ounce); counts share "each".

const OZ: Record<string, number> = {
  oz: 1,
  "fl oz": 1,
  lb: 16,
  g: 1 / 28.3495,
  kg: 35.274,
  gal: 128,
  qt: 32,
  pt: 16,
  L: 33.814,
  mL: 1 / 29.5735,
};
const VOLUME = new Set(["fl oz", "gal", "qt", "pt", "L", "mL"]);
export type Measures = "us" | "metric";
export const EACH = new Set(["ct", "pack", "each", "can", "bottle", "roll", "bar", "pod"]);
const WORDS: Record<string, string> = {
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  "fl oz": "fl oz",
  "fluid ounce": "fl oz",
  "fluid ounces": "fl oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  g: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  gal: "gal",
  gallon: "gal",
  gallons: "gal",
  qt: "qt",
  quart: "qt",
  quarts: "qt",
  pt: "pt",
  pint: "pt",
  pints: "pt",
  l: "L",
  liter: "L",
  liters: "L",
  litre: "L",
  litres: "L",
  ml: "mL",
  ct: "ct",
  count: "ct",
  pack: "pack",
  pk: "pack",
  packs: "pack",
  each: "each",
  ea: "each",
  can: "can",
  cans: "can",
  bottle: "bottle",
  bottles: "bottle",
  roll: "roll",
  rolls: "roll",
  bar: "bar",
  bars: "bar",
  pod: "pod",
  pods: "pod",
  "k-cup": "pod",
  "k-cups": "pod",
};
export type Size = { qty: number; unit: string };

/** A unit word as the list keeps it ("Fl. Oz" is "fl oz", "lbs" is "lb"), or "" when it is not a size unit. */
export function sizeUnit(word: string): string {
  let w = String(word ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (/^fl\.?\s?oz$/.test(w)) w = "fl oz";
  return WORDS[w] ?? "";
}

/**
 * A package of several, with a measure: "4 pk./6.5 oz", "12 ct, 18 oz". how: the measure printed is of each one, or of
 * all of them together. sure: the text says which ("4 x 6.5 oz", "12 fl oz cans", "net wt"), or a person has; else it
 * is a guess, shown as one.
 */
export type Pack = { count: number; how: "each" | "total"; sure: boolean };
/** The measure printed on a pack: of each one, or of all. */
export const printedOf = (size: Size, pack: Pack): Size => ({
  qty: round(pack.how === "each" ? size.qty / pack.count : size.qty),
  unit: size.unit,
});
/** The whole package's size if the printed measure is taken the other way. */
export const asPack = (size: Size, pack: Pack, how: Pack["how"]): Size => {
  const m = printedOf(size, pack);
  return { qty: round(how === "each" ? m.qty * pack.count : m.qty), unit: m.unit };
};
export const round = (n: number) => Math.round(n * 1000) / 1000;

/** A size in the common measure: ounces or each. Null when the unit is unknown. */
export function baseOf(size: Size | null): { family: "oz" | "each"; amount: number; volume?: boolean } | null {
  if (!size || !(size.qty > 0)) return null;
  if (size.unit in OZ) return { family: "oz", amount: round(size.qty * OZ[size.unit]), volume: VOLUME.has(size.unit) };
  if (EACH.has(size.unit)) return { family: "each", amount: size.qty };
  return null;
}

/**
 * One is a weight and the other a volume: how much a litre weighs depends on what it is, so nothing is worked out from
 * one to the other (1 L at $4 per 500 g came to $7.67). A bare "oz" goes with both: it is what packages of milk and
 * juice say.
 */
const WEIGHT = new Set(["lb", "g", "kg"]);
export const isWeight = (unit: string) => WEIGHT.has(unit);
export const unlike = (a: Size, b: Size) =>
  (VOLUME.has(a.unit) && WEIGHT.has(b.unit)) || (WEIGHT.has(a.unit) && VOLUME.has(b.unit));

/** Price per ounce or per item, in cents (fractional). Null without a known size. */
export function unitPrice(
  cents: number,
  size: Size | null,
): { family: "oz" | "each"; cents: number; volume?: boolean } | null {
  const b = baseOf(size);
  return b && cents >= 0 ? { family: b.family, cents: cents / b.amount, volume: b.volume } : null;
}

/**
 * "64 oz", "1.5 lb", "12 ct". say writes a number as the region does, and of an amount as the language does:
 * "12 Stück".
 */
export const formatSize = (
  s: Size | null,
  pack?: Pack | null,
  say: (n: number) => string = String,
  of: (n: number, unit: string) => string = (n, unit) => `${say(n)} ${unit}`,
): string =>
  !s || !(s.qty > 0)
    ? ""
    : !pack || !(pack.count > 1)
      ? of(+s.qty.toFixed(2), s.unit)
      : // "4 × 6.5 oz", or "12 ct, 18 oz"
        pack.how === "each"
        ? `${say(pack.count)} × ${formatSize(printedOf(s, pack), null, say, of)}`
        : `${of(pack.count, "ct")}, ${formatSize(s, null, say, of)}`;

/**
 * "6.2¢/oz", "$1.25/ea", "$3.49/lb" with pound; in metric "3,98 €/kg" and "1,09 €/L". money writes a sum in the price's
 * currency; cent: that currency has a ¢, used under one of its units; unit writes one as the language does.
 */
export function formatUnitPrice(
  u: { family: "oz" | "each"; cents: number; volume?: boolean } | null,
  measures: Measures,
  money: (minor: number) => string,
  cent: boolean,
  pound = false,
  say: (n: number, digits: number) => string = (n, digits) => n.toFixed(digits),
  unit: (u: string) => string = u => u,
): string {
  if (!u) return "";
  const metric = measures === "metric" && u.family === "oz",
    lb = pound && !metric && u.family === "oz" && !u.volume,
    per = unit(lb ? "lb" : u.family === "each" ? "ea" : !metric ? "oz" : u.volume ? "L" : "kg");
  const c = u.cents * (lb ? OZ.lb : metric ? (u.volume ? OZ.L : OZ.kg) : 1);
  return cent && c < 100 ? `${c < 10 ? say(c, 1) : say(Math.round(c), 0)}¢/${per}` : `${money(Math.round(c))}/${per}`;
}
