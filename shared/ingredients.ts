// A recipe's ingredient line as a shopping list item: "2 cups all-purpose flour, sifted" is the item
// "All-purpose flour", with the line itself kept as the note, so the amount the recipe needs is on the list.
// Lines that are headings ("For the sauce:") or not things to buy ("water", "salt and pepper to taste") come back null
// or marked pantry, for the recipe sheet to leave unticked.

import { inPlainDigits } from "./digits.ts";
import { either, forSpeech } from "./speech.ts";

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
    flags = r ? "iu" : "i",
    // Letters with accents are letters too: "2 cœurs" is no "2 c".
    END = r ? String.raw`(?![\p{L}\p{M}])` : "(?![a-z])",
    to = either("to|or", s?.times.to),
    RANGE = String.raw`${NUM}(?:\s+${NUM})?(?:\s*(?:-|–|${to})\s*${NUM})?`,
    UNIT = `(?:${either(UNITS.join("|"), r && Object.values(r.units).join("|"))})${END}`,
    size = r ? `(?:${ONE_SIZE}|(?:${r.size})${END})` : ONE_SIZE,
    SIZE = String.raw`${size}(?:(?:\s+to\s+|\s+or\s+|\s*[-–/]\s*)${size})?`,
    prep = `(?:${either(PREP, r?.prep)})`,
    kind = `(?:${either(KIND, r?.kind)})`,
    about = String.raw`(?:about\s+|approx(?:imately|\.)?\s+|~\s*${r ? String.raw`|(?:${r.about})\s+` : ""})?`;
  return {
    /** The amount before the name. */
    LEAD: new RegExp(
      String.raw`^${about}(?:${RANGE})?\s*(?:\(\s*[^)]*\)\s*)?(?:${UNIT}\.?\s+)?(?:${either(String.raw`of\s+`, r?.of)})?(?:\(\s*[^)]*\)\s*)?`,
      flags,
    ),
    HOW: new RegExp(String.raw`^(?:${SIZE}|${prep}),?\s+`, flags),
    LIKE: new RegExp(String.raw`^${kind},?\s+`, flags),
    A_KIND: r
      ? new RegExp(String.raw`(?<![\p{L}\p{M}])${kind}(?![\p{L}\p{M}\p{N}-])`, "iu")
      : new RegExp(String.raw`\b${kind}(?![\w-])`, "i"),
    ALL_HOW: new RegExp(String.raw`^\s*(?:${prep}\s*)*$`, flags),
    /** An amount after the name: "chicken breast 2 lb". */
    AT_END: new RegExp(String.raw`\s+(?:[-–:x×]\s*)?${RANGE}\s*${UNIT}\s*$`, flags),
    BEFORE_NAME: new RegExp(
      String.raw`^((?:(?:${SIZE}|${prep}|${kind}),?\s+)*(?:${SIZE}|${prep}|${kind})),\s+(?=\p{L})`,
      "iu",
    ),
    /** What comes after the name: "; or to taste". */
    AFTER: r
      ? new RegExp(
          String.raw`\s*[,;].*$|(?<![\p{L}\p{M}])(?:to taste|as needed|for serving|for garnish|optional|${r.aside})(?![\p{L}\p{M}]).*$`,
          "iu",
        )
      : /\s*[,;].*$|\b(?:to taste|as needed|for serving|for garnish|optional|or more|plus more.*|if desired)\b.*$/i,
    /** What is done to it, where the language says it after the name: "ajo picado". */
    DONE: r?.prepAfter ? new RegExp(String.raw`(?:\s+(?:${r.prepAfter}))+$`, "iu") : null,
    PANTRY: new RegExp(`^(?:${either(PANTRY, r?.pantry)})$`, flags),
    HEADING: r ? new RegExp(`^(?:for the|${r.heading})(?![\\p{L}\\p{M}])`, "iu") : /^for the\b/i,
  };
});

/** The item an ingredient line asks to buy, or null for a heading or an empty line. */
export function ingredientItem(raw: string): { name: string; note: string; pantry: boolean } | null {
  const lineText = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const { LEAD, HOW, BEFORE_NAME, AFTER, DONE, PANTRY, HEADING } = linePatterns();
  if (!lineText || /:$/.test(lineText) || HEADING.test(lineText)) return null;
  let s = lineText.slice(LEAD.exec(inPlainDigits(lineText))?.[0].length ?? 0);
  for (let i = 0; i < 3; i++) s = s.replace(HOW, m => (/,\s+$/.test(m) ? m : ""));
  s = s
    .replace(/\([^)]*\)/g, " ") // (15 oz), (optional)
    .replace(BEFORE_NAME, (_, like: string) => `${like.replace(/,/g, "")} `) // "boneless, skinless chicken" is chicken
    .replace(AFTER, "") // , diced  ; or to taste
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:]$/, "");
  if (DONE) s = s.replace(DONE, "") || s;
  if (!s || (/^\d/.test(s) && s.length < 3)) return null;
  const name = (s[0].toUpperCase() + s.slice(1)).slice(0, 80);
  return { name, note: lineText.slice(0, 200), pantry: PANTRY.test(s) };
}
