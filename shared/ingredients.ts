// A recipe's ingredient line as a shopping list item: "2 cups all-purpose flour, sifted" is the item
// "All-purpose flour", with the line itself kept as the note, so the amount the recipe needs is on the list.
// Lines that are headings ("For the sauce:") or not things to buy ("water", "salt and pepper to taste") come back null
// or marked pantry, for the recipe sheet to leave unticked.

import { narrow } from "./digits.ts";
import { METRIC_SIGNS } from "./signs.ts";
import { capital, UNSPACED, upTo, WORD_END, WORD_GAP, WORD_START } from "./letters.ts";
import { asNamed, either, forSpeech, inFigures, speech } from "./speech.ts";

const NUM = String.raw`(?:\d+\s*[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])`;
const UNITS = [
  "cups?",
  "c\\.?",
  "tablespoons?",
  "tbsps?\\.?",
  "tbs\\.?",
  "tbl\\.?",
  "T\\.?",
  "teaspoons?",
  "tsps?\\.?",
  "t\\.?",
  "ounces?",
  "oz\\.?",
  "fluid ounces?",
  "fl\\.? ?oz\\.?",
  "pounds?",
  "lbs?\\.?",
  "grams?",
  "g\\.?",
  "kilograms?",
  "kgs?\\.?",
  "milliliters?",
  "millilitres?",
  "ml\\.?",
  "liters?",
  "litres?",
  "l\\.?",
  "pints?",
  "pts?\\.?",
  "quarts?",
  "qts?\\.?",
  "gallons?",
  "gals?\\.?",
  "pinch(?:es)?",
  "dash(?:es)?",
  "handfuls?",
  "sprigs?",
  "stalks?",
  "cloves?",
  "slices?",
  "pieces?",
  "cans?",
  "jars?",
  "bottles?",
  "packages?",
  "packs?",
  "trays?",
  "punnets?",
  "sachets?",
  "pouch(?:es)?",
  "tins?",
  "tubs?",
  "pkgs?\\.?",
  "packets?",
  "envelopes?",
  "boxes",
  "box",
  "bags?",
  "sticks?",
  "bunch(?:es)?",
  "heads?",
  "loaf",
  "loaves",
  "containers?",
  "cartons?",
  "dozen",
  "inch(?:es)?",
  "drops?",
  "scoops?",
  "leaves",
  "leaf",
];
const ONE_SIZE = String.raw`(?:small|medium|large|extra[- ]large|jumbo|heaping|level|scant|rounded|generous|big|whole)`;
const PREP =
  "chopped|finely|roughly|coarsely|thinly|freshly|diced|minced|sliced|grated|shredded|melted|softened|beaten|cooked|uncooked|peeled|crushed|halved|quartered|cubed|trimmed|rinsed|drained|divided|packed|lightly|firmly|sifted|toasted|room[- ]temperature";
/** What an ingredient is like, said before its name: with a comma after it, the name is still to come. */
const KIND =
  "boneless|skinless|bone-in|skin-on|fresh|frozen|ripe|raw|dried|lean|organic|unsalted|salted|firm|cold|warm|hot";
const PANTRY =
  "water|ice|ice water|salt|pepper|salt and pepper|kosher salt|black pepper|salt & pepper|cooking spray|nonstick spray|oil for frying";

/** The words of a line that aren't its ingredient's name, in English and in the language in use. */
export const linePatterns = forSpeech(s => {
  const r = s?.recipe,
    to = either("to|or", s?.times.to),
    RANGE = String.raw`${NUM}(?:\s+${NUM})?(?:\s*(?:-|–|~|${to})\s*${NUM})?`,
    UNIT = `(?:${either(`${UNITS.join("|")}|${METRIC_SIGNS}`, r && Object.values(r.units).join("|"))})${WORD_END}`,
    size = r ? `(?:${ONE_SIZE}|(?:${r.size})${WORD_END})` : ONE_SIZE,
    SIZE = String.raw`${size}(?:(?:\s+to\s+|\s+or\s+|\s*[-–/]\s*)${size})?`,
    prep = `(?:${either(PREP, r?.prep)})`,
    kind = `(?:${either(KIND, r?.kind)})`,
    about = String.raw`(?:about\s+|approx(?:imately|\.)?\s+|~\s*${r?.about ? String.raw`|(?:${r.about})${WORD_GAP}` : ""})?`,
    // An amount at the end: with its unit, or in these languages without: "玉ねぎ 2個", "Мука — 200 г", "玉ねぎ 2".
    BESIDE = r?.unitFirst ? String.raw`(?:${UNIT}\s*)?${RANGE}\s*(?:${UNIT})?` : String.raw`${RANGE}\s*${UNIT}`,
    LAST = r?.amountLast ? String.raw`(?:${BESIDE}|${RANGE})` : BESIDE,
    BEFORE_LAST = String.raw`(?:\s+(?:[-–—:x×…]\s*)?|\s*[-–—:…]\s*|(?<=[${UNSPACED}])(?:[:×x…]\s*)?)`;
  return {
    /** The amount before the name. A unit without a space after it needs its number: 玉 and 片 also begin 玉ねぎ and 片栗粉. */
    LEAD: new RegExp(
      String.raw`^\s*${about}(?:${RANGE})?\s*(?:\(\s*[^)]*\)\s*)?(?:${UNIT}\.?(?:\s+|(?<=[${UNSPACED}])(?<=[\d½⅓⅔¼¾]\D*)))?(?:${either(String.raw`of\s+`, r?.of)})?(?:\(\s*[^)]*\)\s*)?`,
      "iu",
    ),
    HOW: new RegExp(String.raw`^(?:${SIZE}|${prep}),?${WORD_GAP}`, "iu"),
    LIKE: new RegExp(String.raw`^${kind},?${WORD_GAP}`, "iu"),
    A_KIND: new RegExp(String.raw`${WORD_START}${kind}(?:(?<=[${UNSPACED}])|(?![\p{L}\p{M}\p{N}_-]))`, "iu"),
    ALL_HOW: new RegExp(String.raw`^\s*(?:${prep}\s*)*$`, "iu"),
    /** An amount after the name: "chicken breast 2 lb". */
    AT_END: new RegExp(String.raw`${BEFORE_LAST}${about}${LAST}\.?\s*$`, "iu"),
    /** The same, in its parts: the name, what stands before the number, the number, its unit, what is in brackets. */
    NAME_FIRST: new RegExp(
      String.raw`^(\p{L}.*?)(${BEFORE_LAST}${about}(?:(${r?.unitFirst ? UNIT : "(?!)"})\s*)?)(${RANGE})(\s*(${UNIT})?\.?)(\s*\([^)]*\))?\s*$`,
      "iu",
    ),
    BEFORE_NAME: new RegExp(
      String.raw`^((?:(?:${SIZE}|${prep}|${kind}),?\s+)*(?:${SIZE}|${prep}|${kind})),\s+(?=\p{L})`,
      "iu",
    ),
    /** What comes after the name: "; or to taste". */
    AFTER: new RegExp(
      String.raw`\s*[,;،؛、，；].*$|${WORD_START}(?:to taste|as needed|for serving|for garnish|optional|or more|plus more|if desired${r?.aside ? `|${r.aside}` : ""})${WORD_END}.*$`,
      "iu",
    ),
    /** What is done to it, where the language says it after the name: "ajo picado". */
    DONE: r?.prepAfter ? new RegExp(String.raw`(?:${WORD_GAP}(?:${r.prepAfter}))+$`, "iu") : null,
    /** The size after a number at the end: "प्याज - 2 मध्यम" */
    SIZE_LAST: r?.size ? new RegExp(String.raw`(?<=\d)\s+(?:${r.size})\s*$`, "iu") : null,
    PANTRY: new RegExp(`^(?:${either(PANTRY, r?.pantry)})$`, "iu"),
    HEADING: new RegExp(`^(?:for the${r?.heading ? `|${r.heading}` : ""})${WORD_END}`, "iu"),
  };
});

/** Chinese, Japanese and Korean write the amount last, with a counter this app may not know: "玉ねぎ 2個", "양파 1개". */
const COUNTED =
  /^((?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]).*?[\p{L}\p{M})])([\s:×x…]*)(\d[\d\s./~½⅓⅔¼¾-]*)()(\p{L}{0,4})(\s*\([^)]*\))?\s*$/u;
/**
 * A line whose amount comes last, in its parts, each as long as in the line itself, or null for one that begins with
 * its amount. unit: said before or after the number.
 */
function amountEnds(line: string) {
  const { NAME_FIRST, SIZE_LAST } = linePatterns(),
    amountLast = speech?.recipe.amountLast,
    plain = inFigures(amountLast && SIZE_LAST ? line.replace(SIZE_LAST, "") : line);
  const m = NAME_FIRST.exec(plain),
    fits = m && (m[3] || m[6] || amountLast) ? m : null;
  if (fits) {
    const [, name, , before = "", n, , after = "", inner = ""] = fits;
    return {
      name: name!,
      n: n!,
      unit: (before || after).trim(),
      inner: inner.trim(),
      at: name!.length + fits[2]!.length,
    };
  }
  const c = COUNTED.exec(plain);
  if (!c) return null;
  const n = c[3]!.trimEnd();
  return { name: c[1]!, n, unit: c[5]!, inner: (c[6] ?? "").trim(), at: c[1]!.length + c[2]!.length };
}
/** The same where the line goes on after a comma: "സവാള 2 എണ്ണം, അരിഞ്ഞത്", "chicken breast 2 lb, diced". */
export function nameFirst(line: string) {
  const comma = line.search(/[,，،]\s|、/);
  return amountEnds(line) ?? (comma > 0 ? amountEnds(line.slice(0, comma)) : null);
}
/** Such a line with its amount first, as the rest here reads it: "醤油 大さじ2" is "2 大さじ 醤油". */
export function amountFirst(line: string): string {
  const p = nameFirst(line);
  return p ? [p.n, p.unit, line.slice(0, p.name.length).trim(), p.inner].filter(Boolean).join(" ") : line;
}

/** The item an ingredient line asks to buy, or null for a heading or an empty line. */
export function ingredientItem(raw: string): { name: string; note: string; pantry: boolean } | null {
  const said = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const { LEAD, HOW, BEFORE_NAME, AFTER, DONE, PANTRY, HEADING } = linePatterns();
  if (!said || /[:：]$/.test(said) || HEADING.test(said)) return null;
  const last = nameFirst(said),
    lineText = last ? said.slice(0, last.name.length) : said;
  const lead = LEAD.exec(inFigures(lineText))?.[0].length ?? 0;
  let s = narrow(lineText.slice(lead));
  for (let i = 0; i < 3; i++) s = s.replace(HOW, m => (/,\s+$/.test(m) ? m : ""));
  s = s
    .replace(/\([^)]*\)/g, " ") // (15 oz), (optional)
    .replace(BEFORE_NAME, (_, like: string) => `${like.replace(/,/g, "")} `) // "boneless, skinless chicken" is chicken
    .replace(AFTER, "") // , diced  ; or to taste
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:]$/, "");
  if (DONE) s = s.replace(DONE, "") || s;
  if (lead || last) s = asNamed(s);
  if (!s || (/^\d/.test(s) && s.length < 3)) return null;
  return { name: upTo(capital(s), 80), note: upTo(said, 200), pantry: PANTRY.test(s) };
}
