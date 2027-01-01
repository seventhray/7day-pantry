import { lengthUnit } from "../../shared/read-size.ts";
import { digitsAs, narrow, plainDigits } from "../../shared/digits.ts";
import { METRIC_SIGNS, metricOf } from "../../shared/signs.ts";
import { alike, capital, folded, seen, UNSPACED, WORD_END, WORD_GAP } from "../../shared/letters.ts";
import {
  asNamed,
  either,
  forSpeech,
  inFigures,
  inOurUnits,
  saysAmounts,
  speech,
  ungrouped,
  unitSaid,
} from "../../shared/speech.ts";
import { MAX_QTY } from "../../shared/totals.ts";
import { figures } from "./locale.ts";
import { apart, t, w } from "./words.ts";
// Units and forms the add box understands, by every way of writing them, to the one the list shows.
const UNIT_WORDS: Record<string, string> = {
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  kg: "kg",
  g: "g",
  gram: "g",
  grams: "g",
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
  dozen: "dozen",
  doz: "dozen",
  ct: "ct",
  count: "ct",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  bag: "bag",
  bags: "bag",
  box: "box",
  boxes: "box",
  can: "can",
  cans: "can",
  bottle: "bottle",
  bottles: "bottle",
  jar: "jar",
  jars: "jar",
  bunch: "bunch",
  bunches: "bunch",
  loaf: "loaf",
  loaves: "loaf",
  carton: "carton",
  cartons: "carton",
  head: "head",
  heads: "head",
  case: "case",
  cases: "case",
  roll: "roll",
  rolls: "roll",
};
/** The usual units, for the item sheet's choices. */
export const commonUnits = (measures: "us" | "metric") => [
  ...(measures === "metric" ? ["kg", "g", "L", "mL"] : ["lb", "oz", "gal"]),
  "dozen",
  "pack",
  "bag",
  "box",
  "can",
  "bottle",
  "jar",
  "bunch",
  "loaf",
  "carton",
  "case",
];
/** A part of a unit, as whole ones of a smaller: 1.5 kg is 1500 g. The list counts in whole numbers. */
const SMALLER: Record<string, [times: number, unit: string]> = {
  kg: [1000, "g"],
  L: [1000, "mL"],
  lb: [16, "oz"],
  gal: [4, "qt"],
  dozen: [12, "ct"],
};
export const MAX_AMOUNT = MAX_QTY;
const PLURAL: Record<string, string> = { box: "boxes", bunch: "bunches", loaf: "loaves", dozen: "dozen" };
/** A unit's word, as people write it, to the app's own: "lbs" to "lb", "latas" to "can" in Spanish. "" for no unit. */
const unitWord = (word: string): string => {
  const it = alike(word).replace(/\.$/, "");
  if (speech) {
    for (const [unit, said] of Object.entries(speech.units)) if (said.some(s => alike(s) === it)) return unit;
    if (!MEASURES.has(UNIT_WORDS[it] ?? "")) return metricOf(it); // an English word is a name's there
  }
  return UNIT_WORDS[it] ?? metricOf(it);
};
/** A unit as it is shown, by itself: "can" is "lata" in Spanish. One somebody made up stays as it is. */
export const unitName = (unit: string, qty = 1) => unitSaid(unit, qty) ?? unit;
const MEASURES = new Set([
  "lb",
  "oz",
  "kg",
  "g",
  "gal",
  "qt",
  "pt",
  "L",
  "mL",
  "ct",
  "ft",
  "in",
  "yd",
  "m",
  "cm",
  "sq ft",
]);
/** A unit as the list keeps it: "lbs" and "pounds" are "lb", "Cans" is "can". Unknown units stay as typed. */
export function normalUnit(unit: string): string {
  const u = String(unit ?? "")
    .trim()
    .replace(/\s+/g, " ");
  return (
    unitWord(u) ||
    lengthUnit(u) ||
    (Object.hasOwn(speech?.units ?? {}, u) ? u : (UNIT_WORDS[u.toLowerCase().replace(/\.$/, "")] ?? u))
  );
}
/** How a quantity and unit read on the list: "×2", "2 lb", "3 cans", "1 bag". */
export function amount(qty: number, raw: string): string {
  const unit = normalUnit(raw);
  if (!unit) return qty > 1 ? apart(`×${figures(qty)}`) : "";
  const of = (said: string) => apart(t("amount/{n} {unit}", { n: qty, unit: said }));
  if (speech?.units[unit]) return of(unitName(unit, qty));
  if (/s$/i.test(unit)) return of(unit); // already plural, or a word like "glass"
  if (qty === 1 || MEASURES.has(unit) || !/^[a-z]+$/.test(unit)) return of(unit);
  return of(PLURAL[unit] ?? unit + "s");
}

const N = String.raw`(\d{1,4}(?:[.,]\d{1,3})?)`,
  escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const entryPatterns = forSpeech(s => {
  /** Any word, or where no space need follow it, one of the units there are. */
  const known = [
      ...Object.values(s?.units ?? {})
        .flat()
        .filter(u => RUNS_ON.test(u))
        .map(escaped),
      METRIC_SIGNS,
    ]
      .sort((a, b) => b.length - a.length)
      .join("|"),
    WORD = String.raw`((?:${known})(?<=[${UNSPACED}])|\p{L}[\p{L}\p{M}״"”]*\.?)`,
    of = `(?:${either(String.raw`of\s+`, s?.recipe.of)})?`;
  return {
    /** "2 lb of chicken", "200克面粉". */ LEAD: new RegExp(`^${N}\\s*${WORD}${WORD_GAP}${of}(.+)$`, "iu"),
    /** "chicken 2 lb", "牛乳2本". */ TRAIL: new RegExp(`^(.+?)${WORD_GAP}${N}\\s*${WORD}$`, "iu"),
    /** "vikombe 2 unga": the unit before the number, at the start or the end. */
    UNIT_LEAD: s?.recipe.unitFirst ? new RegExp(`^${WORD}\\s*${N}${WORD_GAP}${of}(.+)$`, "iu") : null,
    UNIT_TRAIL: s?.recipe.unitFirst ? new RegExp(`^(.+?)${WORD_GAP}${WORD}\\s*${N}$`, "iu") : null,
  };
});
const RUNS_ON = new RegExp(`[${UNSPACED}]`, "u");

/**
 * What was typed into the add box, as a name, a quantity, a unit and a note.
 *   "2 milk" and "milk x2" are two milk. "2 lb chicken", "chicken 2 lb" and "3 cans beans" carry a unit.
 *   "eggs (large)" has the note "large". A bare number name ("7up") stays a name, and so does "7 Up" (numberName).
 */
export function parseEntry(text: string): { name: string; qty: number; unit: string; note: string } {
  const typed = ungrouped(narrow(seen(String(text ?? ""))))
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  let s = (saysAmounts() ? inFigures(inOurUnits(typed)).replace(/\s+/g, " ").trim() : typed)
    .replace(/^[\p{Nd}٫/]+|[\p{Nd}٫/]+(?=\s*(?:\p{L}[\p{L}\p{M}]*\.?)?(?:\s*\([^)]*\))?\s*$)/gu, n =>
      plainDigits(n).replace("٫", "."),
    )
    .replace(/\s+/g, " ")
    .trim();
  // "우유2개": Korean has spaces between words, and often none before a number.
  s = s.replace(/(?<=\p{sc=Hangul})\d+(?:[.,]\d+)?\s*(\p{L}+)$/u, (m, u: string) => (unitWord(u) ? ` ${m}` : m));
  const plain = s;
  let note = "",
    unit = "";
  const paren = s.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (paren) {
    s = paren[1].trim();
    note = paren[2].trim();
  }
  // "1 1/2 lb", "1½ lb" and "½ lb" are 1.5 lb and 0.5 lb. Without a unit a part of something is a note: half a
  // watermelon is one to buy.
  const VULGAR: Record<string, string> = { "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅛": "1/8" };
  s = s.replace(/(\d?)\s*([½⅓⅔¼¾⅛])/g, (_, d: string, c: string) => `${d ? `${d} ` : " "}${VULGAR[c]}`).trim();
  const part = s.match(/^(?:(\d{1,3})\s+)?([1-9])\/([2-8])(?!\d)\s*(.*)$/),
    back = part ? null : s.match(/^(.*\D)\s+(?:(\d{1,3})\s+)?([1-9])\/([2-8])\s*(\p{L}[\p{L}\p{M}]*\.?)$/u);
  if (part?.[4] && !/^(?:inch|in\b|")/i.test(part[4])) {
    const word = part[4].match(/^(\p{L}[\p{L}\p{M}]*\.?)\s+(\S.*)$/u),
      n = Number(part[1] ?? 0) + Number(part[2]) / Number(part[3]);
    if (word && unitWord(word[1]!)) s = `${Math.round(n * 1000) / 1000} ${part[4]}`;
    else {
      note = [`${part[1] ? `${part[1]} ` : ""}${part[2]}/${part[3]}`, note].filter(Boolean).join(", ");
      s = part[4];
    }
  } else if (back && unitWord(back[5]!))
    s = `${back[1]!.trim()} ${Math.round((Number(back[2] ?? 0) + Number(back[3]) / Number(back[4])) * 1000) / 1000} ${back[5]}`;
  let qty = 1;
  const { LEAD, TRAIL, UNIT_LEAD, UNIT_TRAIL } = entryPatterns(),
    turned = UNIT_LEAD?.exec(s),
    turnedBack = UNIT_TRAIL?.exec(s);
  const leadUnit = turned && unitWord(turned[1]!) ? [s, turned[2]!, turned[1]!, turned[3]!] : s.match(LEAD);
  const trailUnit =
    turnedBack && unitWord(turnedBack[2]!) ? [s, turnedBack[1]!, turnedBack[3]!, turnedBack[2]!] : s.match(TRAIL);
  const measured = (n: string, u: string) => {
    const x = Number(n.replace(",", ".")),
      [times, small] = SMALLER[u] ?? [1, u];
    if (Number.isInteger(x)) {
      qty = x;
      unit = u;
    } else {
      qty = Math.round(x * times);
      unit = small;
    }
  };
  // A number that begins a product's own name is no count: "7 Up", "3 Musketeers", "9 grain bread", "5 spice powder".
  // "2 7 Up" is still two. These words read wrong after a count, so they mark the number as part of the name.
  const numberName = (t: string) =>
    /^\d{1,3}\s+(up|musketeers|grain|spice|bean|hour|layer|minute|in\s+1|grand|alarm|way)\b/i.test(t);
  const lead = numberName(s) ? null : s.match(/^(\d{1,3})\s*[x×]?\s+(.+)$/i);
  const trail = s.match(new RegExp(`^(.+?)${WORD_GAP}[x×]\\s*(\\d{1,3})$`, "iu"));
  if (leadUnit && unitWord(leadUnit[2]) && !numberName(s)) {
    measured(leadUnit[1], unitWord(leadUnit[2]));
    s = leadUnit[3];
  } else if (trailUnit && unitWord(trailUnit[3])) {
    measured(trailUnit[2], unitWord(trailUnit[3]));
    s = trailUnit[1];
  } else if (lead) {
    qty = Number(lead[1]);
    s = lead[2];
  } else if (trail) {
    qty = Number(trail[2]);
    s = trail[1];
  }
  qty = Math.min(MAX_AMOUNT, Math.max(1, qty || 1));
  // A number that belongs to the name keeps its digits.
  const own = s === plain ? typed : asNamed(/\d/.test(typed) ? s : digitsAs(typed, s));
  return { name: capital(own), qty, unit, note };
}

/** The match key: lower case with single spaces, as the server makes it. */
export const keyOf = (s: string) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
/**
 * A text to search in or for: "creme brulee" finds Crème Brûlée, and とまと finds トマト. Taken apart, so that a word half
 * typed is found too: the "야" of 양파.
 */
export const loose = (s: string) => {
  const t = keyOf(s);
  return /^[\x20-\x7e]*$/.test(t) ? t : keyOf(folded(t)).normalize("NFD");
};
