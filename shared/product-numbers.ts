/**
 * Products by the number on a receipt, from public product libraries. The numbers are in packs of a few hundred, picked
 * by a sum over the number, and a device fetches the whole pack: so the server doesn't learn which product it was. Each
 * library has packs of its own, since they have licenses of their own (scripts/product-numbers.ts makes them).
 */
import { letters, oneOf, saidBy, tokensOf } from "./product-words.ts";
import { codeKeys } from "./receipt-names.ts";

/** The words of all products (product-match.ts), beside the packs. */
export const WORDS_FILE = "all/words.bin";
/** The libraries: the USDA's branded foods, in the public domain; Open Food Facts and its sisters, under the ODbL. */
export const LIBRARIES = ["usda", "open"] as const;
/** Numbers the server looked up itself, because the libraries don't have them (gateway/numbers.ts). In packs as well. */
export const LOOKED = "looked";
export const PACKS = 4096;
/** A product: its number without the check digit and the zeros in front, its name, its brand. */
export type Numbered = [key: string, name: string, brand: string];

/** What a product is kept under: a maker's number, never a short one or one a store prints itself. */
export const keyOf = (barcode: string): string => {
  const own = barcode.replace(/\D/g, "").replace(/^0+/, "").slice(0, -1);
  return own.length < 9 || own.length > 13 || (own.length === 11 && /^2/.test(own)) ? "" : own;
};
/** The keys a printed number may be, whether or not its check digit is there. */
export const keysOf = (code: string): string[] => codeKeys(code, "").filter(k => k.length > 8);
export const packOf = (key: string): string => {
  let sum = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) sum = Math.imul(sum ^ key.charCodeAt(i), 0x01000193);
  return ((sum >>> 0) % PACKS).toString(16).padStart(3, "0");
};

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** As a shopper would write it: the product, without its brand, its size and what is said twice. */
export function shortName(name: string, brand: string): string {
  const parts = name
      .normalize("NFC")
      .replace(/[®™©]/g, "")
      .replace(/\s+/g, " ")
      .split(/\s*(?:,(?!\d)|;| - | \| )\s*/)
      .map(p => {
        let s = p;
        for (const b of brand.split(",").map(b => b.trim()))
          if (b.length > 1 && flat(s).startsWith(flat(b))) {
            let i = 0;
            while (i < s.length && flat(s.slice(0, i)).length < flat(b).length) i++;
            if (!/^[\p{L}\p{N}]/u.test(s.slice(i))) s = s.slice(i);
          }
        return s
          .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%)]+$/gu, "")
          .replace(/\b\d+(?:[.,/]\d+)?\s?-?(?:fl\.? ?oz|oz|lbs?|ct|count|pack|pk|g|kg|ml|l)\b\.?/gi, "")
          .replace(/\s+(?:with|in|made|from|for|includes)\s.*$/i, "")
          .replace(/\s+/g, " ")
          .trim();
      })
      .filter(p => /\p{L}{2}/u.test(p)),
    said = parts[0] ?? "",
    loud = said === said.toUpperCase();
  let short = said;
  while (short.length > 40) short = short.slice(0, Math.max(0, short.lastIndexOf(" ")));
  if (loud) short = short.toLowerCase();
  // A name that says only how it is packed is no name.
  if (
    /^(?:(?:variety|assorted|family|value|multi|mixed|size|original|classic|flavou?rs?|snacks?|packs?|box) ?)+$/i.test(
      short,
    )
  )
    short = "";
  return short ? short[0]!.toUpperCase() + short.slice(1) : "";
}
/** A product as the lists have it, or null: a number that is no barcode, or no name. */
export const productRow = (code: string, name: string, brand: string): Numbered | null => {
  const key = keyOf(code),
    own = brand.split(",")[0]!.replace(/\s+/g, " ").trim().slice(0, 40),
    said = shortName(name, brand) || (/\p{L}{2}/u.test(own) ? own : "");
  return key && said ? [key, said, own] : null;
};

/** A digit misread is another product: something of the printed words has to be in its name or its brand. */
const fits = (text: string, [, name, brand]: Numbered) => {
  const words = tokensOf(`${brand} ${name}`);
  return (
    tokensOf(text).some(t => t.length > 2 && words.some(w => letters(t, w) !== null)) ||
    tokensOf(text).some(t => t.length === 2 && saidBy(t, brand))
  );
};
/** Beef Franks and BEEF FRANKS are beef franks, as the other names are written. A brand in the name keeps its capitals. */
export function inSentence(name: string, brand = ""): string {
  const own = new Set(tokensOf(brand)),
    words = name.split(" "),
    loud = !/\p{Ll}/u.test(name);
  if (!loud && words.some((w, i) => i > 0 && w.length > 3 && /^\p{Ll}/u.test(w))) return name;
  const said = words.map(w =>
    tokensOf(w).some(t => own.has(t)) ? (loud ? w[0] + w.slice(1).toLowerCase() : w) : w.toLowerCase(),
  );
  return said.join(" ").replace(/^\p{Ll}/u, c => c.toUpperCase());
}
/** People in Canada enter names in French too, which say nothing here. */
const FRENCH = /(?<!\p{L})(?:aux|avec|sans|pour|des|et|saveur|fromage|poulet)(?!\p{L})/iu;
/** The name for a line, from what each library has under its number, or "". */
export function numbered(text: string, found: Numbered[]): string {
  const ok = found.filter(f => fits(text, f) && !FRENCH.test(f[1])),
    names = ok.map(f => [...new Set(tokensOf(f[1]))]),
    stems = names.map(n => new Set(n.map(oneOf))),
    printed = [...new Set(tokensOf(text))].filter(t => t.length > 2),
    // How many of the printed words the name says: Strawberry flavored Greek style yogurt before Strawberry, for GREEK GODS YGT.
    says = names.map(n => printed.filter(t => n.some(w => letters(t, w) !== null)).length),
    // Then the name that has more of what both libraries say, and then the shorter one.
    alike = (i: number) => [...stems[i]!].filter(w => stems.some((s, j) => j !== i && s.has(w))).length,
    best = ok
      .map((f, i) => ({ f, name: inSentence(f[1], f[2]), says: says[i]!, alike: alike(i) }))
      .sort((a, b) => b.says - a.says || b.alike - a.alike || a.name.length - b.name.length)[0];
  if (!best) return "";
  if (best.name === "Half") return "Half and half";
  // Only the brand is on the paper: Cola is Pepsi cola.
  const brand = best.says ? "" : branded(best.f[2]);
  return brand && !flat(best.name).startsWith(flat(brand))
    ? `${brand} ${best.name[0]!.toLowerCase()}${best.name.slice(1)}`
    : best.name;
}
/** A brand as one would write it: PEPSI is Pepsi. */
const branded = (b: string) =>
  b === b.toUpperCase() ? b.toLowerCase().replace(/(?<![\p{L}'’])\p{L}/gu, c => c.toUpperCase()) : b;
