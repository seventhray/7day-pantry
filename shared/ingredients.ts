// A recipe's ingredient line as a shopping list item: "2 cups all-purpose flour, sifted" is the item
// "All-purpose flour", with the line itself kept as the note, so the amount the recipe needs is on the list.
// Lines that are headings ("For the sauce:") or not things to buy ("water", "salt and pepper to taste") come back null
// or marked pantry, for the recipe sheet to leave unticked.

const NUM = String.raw`(?:\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\d+\s*[½⅓⅔¼¾⅛⅜⅝⅞])`;
const RANGE = String.raw`${NUM}(?:\s+${NUM})?(?:\s*(?:-|–|to|or)\s*${NUM})?`;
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
const UNIT = String.raw`(?:${UNITS.join("|")})(?![a-z])`;
const ONE_SIZE = String.raw`(?:small|medium|large|extra[- ]large|jumbo|heaping|level|scant|rounded|generous|big|whole)`;
const SIZE = String.raw`${ONE_SIZE}(?:(?:\s+to\s+|\s+or\s+|\s*[-–/]\s*)${ONE_SIZE})?`;
const PREP = String.raw`(?:chopped|finely|roughly|coarsely|thinly|freshly|diced|minced|sliced|grated|shredded|melted|softened|beaten|cooked|uncooked|peeled|crushed|halved|quartered|cubed|trimmed|rinsed|drained|divided|packed|lightly|firmly|sifted|toasted|room[- ]temperature)`;
/** What an ingredient is like, said before its name: with a comma after it, the name is still to come. */
const KIND = String.raw`(?:boneless|skinless|bone-in|skin-on|fresh|frozen|ripe|raw|dried|lean|organic|unsalted|salted|firm|cold|warm|hot)`;
export const HOW = new RegExp(String.raw`^(?:${SIZE}|${PREP}),?\s+`, "i");
export const LIKE = new RegExp(String.raw`^${KIND},?\s+`, "i");
export const A_KIND = new RegExp(String.raw`\b${KIND}(?![\w-])`, "i");
export const ALL_HOW = new RegExp(String.raw`^\s*(?:${PREP}\s*)*$`, "i");
/** An amount after the name: "chicken breast 2 lb". */
export const AT_END = new RegExp(String.raw`\s+(?:[-–:x×]\s*)?${RANGE}\s*${UNIT}\s*$`, "i");
const BEFORE_NAME = new RegExp(
  String.raw`^((?:(?:${SIZE}|${PREP}|${KIND}),?\s+)*(?:${SIZE}|${PREP}|${KIND})),\s+(?=\p{L})`,
  "iu",
);
/** What comes after the name: "; or to taste". */
export const AFTER =
  /\s*[,;].*$|\b(?:to taste|as needed|for serving|for garnish|optional|or more|plus more.*|if desired)\b.*$/i;
export const LEAD = new RegExp(
  String.raw`^(?:about\s+|approx(?:imately|\.)?\s+|~\s*)?(?:${RANGE})?\s*(?:\(\s*[^)]*\)\s*)?(?:${UNIT}\.?\s+)?(?:of\s+)?(?:\(\s*[^)]*\)\s*)?`,
  "i",
);
const PANTRY =
  /^(water|ice|ice water|salt|pepper|salt and pepper|kosher salt|black pepper|salt & pepper|cooking spray|nonstick spray|oil for frying)$/i;

/** The item an ingredient line asks to buy, or null for a heading or an empty line. */
export function ingredientItem(raw: string): { name: string; note: string; pantry: boolean } | null {
  const lineText = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!lineText || /:$/.test(lineText) || /^for the\b/i.test(lineText)) return null;
  let s = lineText.replace(LEAD, "");
  for (let i = 0; i < 3; i++) s = s.replace(new RegExp(String.raw`^(?:${SIZE}|${PREP})\s+`, "i"), "");
  s = s
    .replace(/\([^)]*\)/g, " ") // (15 oz), (optional)
    .replace(BEFORE_NAME, (_, like: string) => `${like.replace(/,/g, "")} `) // "boneless, skinless chicken" is chicken
    .replace(AFTER, "") // , diced  ; or to taste
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:]$/, "");
  if (!s || (/^\d/.test(s) && s.length < 3)) return null;
  const name = (s[0].toUpperCase() + s.slice(1)).slice(0, 80);
  return { name, note: lineText.slice(0, 200), pantry: PANTRY.test(s) };
}
