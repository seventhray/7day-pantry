// Package sizes: read from product names or typed, and turned into a common measure so prices can be compared by value.
// Weight and volume share ounces (a fluid ounce of milk weighs about an ounce); counts share "each".
import { plainDigits } from "./digits.ts";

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
const EACH = new Set(["ct", "pack", "each", "can", "bottle", "roll", "bar", "pod"]);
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
const UNIT_RE =
  "fl\\.?\\s?oz|fluid ounces?|ounces?|oz|lbs?|pounds?|grams?|g|kg|gallons?|gal|quarts?|qt|pints?|pt|liters?|litres?|l|ml|count|ct|packs?|pk|each|ea|cans?|bottles?|rolls?|bars?|pods?|k-cups?";
const NUM = "(\\d+(?:\\.\\d+)?|\\.\\d+)";
/**
 * Sizes written with a comma, and centilitres, as the rest is read: "1,5 L" is 1.5 L, "1,000 kg" (as scales print) 1
 * kg, "1,000 ct" a thousand.
 */
const plainNumbers = (s: string) =>
  s
    .replace(/(\d),(\d{3})(?=\s*(?:kg|l|lit(?:er|re)s?)(?!\p{L}))/gu, "$1.$2")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(
      /(\d+(?:\.\d+)?)\s*(cl|dl|hg)(?!\p{L})/gu,
      (_, n, u) => `${Math.round(Number(n) * (u === "cl" ? 10 : 100) * 1000) / 1000} ${u === "hg" ? "g" : "ml"}`,
    );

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

const COUNT_RE = "packs?|pk|count|ct|cans?|bottles?|rolls?|bars?|pods?|k-cups?|pouches|pouch|cups?|boxes|box|eggs?";

/**
 * A package of several, with a measure: "4 pk./6.5 oz", "12 ct, 18 oz". how: the measure printed is of each one, or of
 * all of them together. sure: the text says which ("4 x 6.5 oz", "12 fl oz cans", "net wt"), or a person has; else it
 * is a guess, shown as one.
 */
export type Pack = { count: number; how: "each" | "total"; sure: boolean };
const EACH_SAID =
  "each|ea|apiece|cans?|bottles?|bars?|pouch(?:es)?|rolls?|pods?|k-cups?|cups?|bags?|boxes|box|cartons?|packets?|sticks?|tubes?|jars?";
/**
 * What a count and a measure most likely mean. A total that leaves crumbs for each is no total; "ct" is usually printed
 * with the net weight, "pack" with each one's.
 */
function guess(count: number, m: Size, word: string): "each" | "total" {
  const oz = baseOf(m)?.amount ?? 0;
  if (oz * count > 1500) return "total"; // nobody carries home a hundred pounds of coffee pods
  if (oz / count < 0.5) return "each";
  if (oz * count > (/^p/.test(word) ? 1000 : 400)) return "total";
  return /^(?:ct|count|eggs?)/.test(word) ? "total" : "each";
}

/**
 * The package size in a product name or typed text, for the whole package, and the pack it is when it has a count and a
 * measure:
 *   "64 oz", "1 Gallon", "half gallon", "1/2 gal", "2 dozen" (24 ct), "12-pack", "Pack of 6",
 *   "12 x 12 fl oz" and "12 pack, 12 fl oz cans" (both 144 fl oz), "12 ct, 18 oz" (18 oz, likely).
 * Null when there is none.
 */
export function readSize(text: string): { size: Size; pack: Pack | null } | null {
  const s = plainNumbers(plainDigits(String(text ?? "")).toLowerCase())
    .replace(/\bhalf[-\s]gal(lon)?s?\b/g, "0.5 gal")
    .replace(/(\d+)\s*\/\s*(\d+)/g, (_, a, b) => String(Number(a) / Number(b)))
    .replace(/(\d+(?:\.\d+)?)\s*dozen\b/g, (_, n) => `${Number(n) * 12} ct`)
    .replace(/\bdozen\b/g, "12 ct");
  const packed = (count: number, m: Size, how: Pack["how"], sure: boolean) => ({
    size: { qty: round(how === "each" ? count * m.qty : m.qty), unit: m.unit },
    pack: count > 1 && !EACH.has(m.unit) ? { count, how, sure } : null,
  });
  const times = s.match(new RegExp(`(\\d+)\\s*(?:x|×)\\s*${NUM}\\s*-?\\s*(${UNIT_RE})(?!\\p{L})`, "u")),
    back = s.match(new RegExp(`${NUM}\\s*-?\\s*(${UNIT_RE})\\s*(?:x|×)\\s*(\\d+)(?![\\d.])`, "u"));
  if (times && sizeUnit(times[3]))
    return packed(Number(times[1]), { qty: Number(times[2]), unit: sizeUnit(times[3]) }, "each", true);
  if (back && sizeUnit(back[2]) && !EACH.has(sizeUnit(back[2])))
    return packed(Number(back[3]), { qty: Number(back[1]), unit: sizeUnit(back[2]) }, "each", true);
  let measure: Size | null = null,
    after = "";
  for (const x of s.matchAll(new RegExp(`(?<![\\p{L}\\d.])${NUM}\\s*-?\\s*(${UNIT_RE})(?!\\p{L})`, "gu"))) {
    const u = sizeUnit(x[2]);
    if (u && !EACH.has(u) && Number(x[1]) > 0) {
      measure = { qty: Number(x[1]), unit: u };
      after = s.slice(x.index! + x[0].length);
      break;
    }
  }
  const countM =
    s.match(new RegExp(`(?<![\\p{L}\\d.])(\\d+)\\s*-?\\s*(${COUNT_RE})(?!\\p{L})`, "u")) ??
    s.match(/\b(?:pack|case|box) of (\d+)\b/);
  const count = countM ? Number(countM[1]) : 0;
  if (measure && count > 1) {
    if (/\b(?:total|in all|altogether|net\.? ?w(?:eigh)?t)\b/.test(s)) return packed(count, measure, "total", true);
    if (
      new RegExp(`^\\.?[\\s)-]*(?:${EACH_SAID})(?!\\p{L})`, "u").test(after) ||
      /^\.?\s*(?:\/|per)\s*(?:ea|each|can|bottle|bar|pack|pk)\b/.test(after)
    )
      return packed(count, measure, "each", true);
    return packed(count, measure, guess(count, measure, countM![2] ?? "pack"), false);
  }
  if (measure) return { size: { qty: round(measure.qty), unit: measure.unit }, pack: null };
  if (count > 0) {
    const word = countM![0].replace(/^[\d\s-]+/, "");
    const u = sizeUnit(word);
    return { size: { qty: count, unit: u && EACH.has(u) ? u : "ct" }, pack: null };
  }
  return null;
}
/** The size of the whole package alone. */
export const parseSize = (text: string): Size | null => readSize(text)?.size ?? null;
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
/** The pack a saved size is, from its product's name, for sizes saved before packs were kept. */
export function packFrom(product: string, size: Size): Pack | null {
  const r = product ? readSize(product) : null;
  if (!r?.pack) return null;
  for (const how of ["each", "total"] as const) {
    const t = asPack(r.size, r.pack, how);
    if (t.unit === size.unit && Math.abs(t.qty - size.qty) < 0.01)
      return { count: r.pack.count, how, sure: r.pack.sure && how === r.pack.how };
  }
  return null;
}
const round = (n: number) => Math.round(n * 1000) / 1000;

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

/** "64 oz", "1.5 lb", "12 ct". say writes a number as the region does. */
export const formatSize = (s: Size | null, pack?: Pack | null, say: (n: number) => string = String): string =>
  !s || !(s.qty > 0)
    ? ""
    : !pack || !(pack.count > 1)
      ? `${say(+s.qty.toFixed(2))} ${s.unit}`
      : // "4 × 6.5 oz", or "12 ct, 18 oz"
        pack.how === "each"
        ? `${pack.count} × ${formatSize(printedOf(s, pack), null, say)}`
        : `${pack.count} ct, ${formatSize(s, null, say)}`;

/**
 * "6.2¢/oz", "$1.25/ea", "$3.49/lb" with pound; in metric "3,98 €/kg" and "1,09 €/L". money writes a sum in the price's
 * currency; cent: that currency has a ¢, used under one of its units.
 */
export function formatUnitPrice(
  u: { family: "oz" | "each"; cents: number; volume?: boolean } | null,
  measures: Measures,
  money: (minor: number) => string,
  cent: boolean,
  pound = false,
  say: (n: number, digits: number) => string = (n, digits) => n.toFixed(digits),
): string {
  if (!u) return "";
  const metric = measures === "metric" && u.family === "oz",
    lb = pound && !metric && u.family === "oz" && !u.volume,
    per = lb ? "lb" : u.family === "each" ? "ea" : !metric ? "oz" : u.volume ? "L" : "kg";
  const c = u.cents * (lb ? OZ.lb : metric ? (u.volume ? OZ.L : OZ.kg) : 1);
  return cent && c < 100 ? `${c < 10 ? say(c, 1) : Math.round(c)}¢/${per}` : `${money(Math.round(c))}/${per}`;
}
