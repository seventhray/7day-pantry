// The size of a package, read from its product's name or what somebody typed.
import { narrow, plainDigits } from "./digits.ts";
import { WORD_END } from "./letters.ts";
import { metricIn } from "./signs.ts";
import { asPack, baseOf, EACH, round, sizeUnit, type Pack, type Size } from "./sizes.ts";
import { forSpeech } from "./speech.ts";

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

const COUNT_RE = "packs?|pk|count|ct|cans?|bottles?|rolls?|bars?|pods?|k-cups?|pouches|pouch|cups?|boxes|box|eggs?";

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

/** In lower case, the Turkish İ too. */
const low = (s: string) => s.toLowerCase().replace(/i\u0307/g, "i");
/** The units of the language in use, after a number: "10 Stück" is "10 ct". */
const ownUnits = forSpeech(s => {
  const words = Object.entries(s?.units ?? {}).flatMap(([unit, said]) =>
      sizeUnit(unit) ? said.map(w => [low(w).replace(/\.$/, ""), unit] as const) : [],
    ),
    of = new Map(words),
    any = [...of.keys()].sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!any.length) return (text: string) => text;
  const re = new RegExp(`(\\d)\\s*-?\\s*(${any.join("|")})${WORD_END}(?![-.\\s]*oz)\\.?`, "gu");
  return (text: string) => low(text).replace(re, (_, n, w) => `${n} ${of.get(w)}`);
});

/**
 * The package size in a product name or typed text, for the whole package, and the pack it is when it has a count and a
 * measure:
 *   "64 oz", "1 Gallon", "half gallon", "1/2 gal", "2 dozen" (24 ct), "12-pack", "Pack of 6",
 *   "12 x 12 fl oz" and "12 pack, 12 fl oz cans" (both 144 fl oz), "12 ct, 18 oz" (18 oz, likely).
 * Null when there is none.
 */
export function readSize(text: string): { size: Size; pack: Pack | null } | null {
  const s = plainNumbers(ownUnits()(metricIn(plainDigits(narrow(String(text ?? ""))))).toLowerCase())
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
const LENGTHS: Record<string, string> = {
  ...{
    ft: "ft",
    foot: "ft",
    feet: "ft",
    "'": "ft",
    "\u2032": "ft",
    in: "in",
    inch: "in",
    inches: "in",
    '"': "in",
    "\u2033": "in",
  },
  ...{ yd: "yd", yds: "yd", yard: "yd", yards: "yd", m: "m", meter: "m", meters: "m", metre: "m", metres: "m" },
  ...{ cm: "cm", "sq ft": "sq ft", "square feet": "sq ft", "square foot": "sq ft" },
};
/** A length as the list keeps it: "feet" is "ft". "" for any other unit. */
export const lengthUnit = (word: string): string => {
  const w = word.toLowerCase().replace(/\.$/, "").replace(/\s+/g, " ").trim();
  return Object.hasOwn(LENGTHS, w) ? LENGTHS[w]! : "";
};
/**
 * A size as a person types it. Any unit goes: "3 feet" is 3 ft, and "2 sleeves" stays as it is. Product names are read
 * more strictly (readSize), for a number in one is often no size of the package.
 */
export function typedSize(text: string): { size: Size; pack: Pack | null } | null {
  const own = plainNumbers(plainDigits(narrow(text)).trim()).match(
      /^(\d+(?:\.\d+)?|\.\d+)\s*-?\s*(['"\u2032\u2033]|\p{L}[\p{L}\p{M}. ]*)$/u,
    ),
    length = own ? lengthUnit(own[2]!) : "";
  if (own && length && Number(own[1]) > 0) return { size: { qty: Number(own[1]), unit: length }, pack: null };
  const known = readSize(text);
  if (known || !own || !(Number(own[1]) > 0) || own[2]!.trim().length > 12) return known;
  return { size: { qty: Number(own[1]), unit: own[2]!.trim() }, pack: null };
}
/** The size of the whole package alone. */
export const parseSize = (text: string): Size | null => readSize(text)?.size ?? null;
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
