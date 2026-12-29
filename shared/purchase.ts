// From recipe amounts to shopping amounts. An ingredient line matches an item the household already has by name,
// whatever its size words ("3 large eggs" is Eggs, "2 diced onions" is Onions). Added to a list, the recipe's amount,
// scaled, becomes what to buy, together with what the list already has: eggs by the dozen, garlic by the head, a
// product's own package size when a store gave one, weights in lb or oz, cans and bunches as they are. A cup of flour
// or a pinch of spice is one package, or nothing more when the list already has it. List quantities are whole numbers.
import { folded, wordsIn, WORD_END, WORD_GAP } from "./letters.ts";
import { MAX_QTY, addLine } from "./totals.ts";
import { headsOf, sameKind, singular } from "./foods.ts";
import { digitsAs, narrow } from "./digits.ts";
import { inPlainDigits, METRIC_SIGNS, metricOf } from "./signs.ts";
import { amountFirst, ingredientItem, nameFirst } from "./ingredients.ts";
import { either, forSpeech, headOf, inFigures, inOurUnits, speech, ungrouped } from "./speech.ts";

// ---- amounts

const FRACTIONS: Record<string, number> = {
  "½": 0.5,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "¼": 0.25,
  "¾": 0.75,
  "⅕": 0.2,
  "⅖": 0.4,
  "⅗": 0.6,
  "⅘": 0.8,
  "⅙": 1 / 6,
  "⅚": 5 / 6,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};
const FR = Object.keys(FRACTIONS).join("");
const ONE = String.raw`(?:\d+\s*[${FR}]|\d+\s+\d+\s*/\s*\d+|\d+\s*/\s*\d+|\d+(?:[.,]\d+)?|[${FR}])`;
const ABOUT = forSpeech(
  s =>
    String.raw`^\s*(?:about\s+|approx(?:imately|\.)?\s+|~\s*${s?.recipe.about ? String.raw`|(?:${s.recipe.about})${WORD_GAP}` : ""})?`,
);
const AMOUNT = forSpeech(
  s => new RegExp(String.raw`${ABOUT()}(${ONE})(?:\s*(?:-|–|~|${either("to|or", s?.times.to)})\s*(${ONE}))?`, "iu"),
);
/** The units of a recipe in the language in use, by their English words: "2 cucharadas de" is "2 tbsp". */
const OWN_UNITS = forSpeech(s =>
  Object.entries(s?.recipe.units ?? {}).map(
    ([unit, p]) =>
      [unit, new RegExp(String.raw`^(?:${p})\.?${WORD_END}\s*(?:${s!.recipe.of || "(?!)"})?`, "iu")] as const,
  ),
);
/** "de" in "500 g de harina". */
const OF = forSpeech(s => new RegExp(s?.recipe.of ? `^(?:${s.recipe.of})` : "(?!)", "iu"));
const SIGN = new RegExp(String.raw`^(?:${METRIC_SIGNS})\.?${WORD_END}`, "iu");
function inEnglish(rest: string): string {
  let best = rest,
    len = 0;
  const sign = rest.match(SIGN);
  if (sign) {
    best = `${metricOf(sign[0])} ${rest.slice(sign[0].length).trim().replace(OF(), "")}`;
    len = sign[0].length;
  }
  for (const [unit, is] of OWN_UNITS()) {
    const m = rest.match(is)?.[0].length ?? 0;
    if (m > len) {
      best = `${unit} ${rest.slice(m)}`;
      len = m;
    }
  }
  return best;
}

function num(s: string): number {
  s = s.trim().replace(",", ".");
  let m = s.match(new RegExp(String.raw`^(\d+)\s*([${FR}])$`));
  if (m) return Number(m[1]) + FRACTIONS[m[2]];
  m = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : 0;
  return FRACTIONS[s] ?? Number(s);
}

type Family = "count" | "weight" | "volume" | "package" | "trace";
// Weight in ounces, volume in fluid ounces.
const WEIGHT: Record<string, number> = {
  oz: 1,
  ounce: 1,
  ounces: 1,
  lb: 16,
  lbs: 16,
  pound: 16,
  pounds: 16,
  g: 1 / 28.35,
  gram: 1 / 28.35,
  grams: 1 / 28.35,
  kg: 35.27,
  kgs: 35.27,
  kilogram: 35.27,
  kilograms: 35.27,
};
const VOLUME: Record<string, number> = {
  cup: 8,
  cups: 8,
  c: 8,
  tablespoon: 0.5,
  tablespoons: 0.5,
  tbsp: 0.5,
  tbsps: 0.5,
  tbs: 0.5,
  tbl: 0.5,
  T: 0.5,
  teaspoon: 1 / 6,
  teaspoons: 1 / 6,
  tsp: 1 / 6,
  tsps: 1 / 6,
  t: 1 / 6,
  "fl oz": 1,
  "fluid ounce": 1,
  "fluid ounces": 1,
  floz: 1,
  ml: 1 / 29.57,
  cl: 10 / 29.57,
  dl: 100 / 29.57,
  milliliter: 1 / 29.57,
  milliliters: 1 / 29.57,
  millilitre: 1 / 29.57,
  millilitres: 1 / 29.57,
  l: 33.81,
  liter: 33.81,
  liters: 33.81,
  litre: 33.81,
  litres: 33.81,
  pint: 16,
  pints: 16,
  pt: 16,
  pts: 16,
  quart: 32,
  quarts: 32,
  qt: 32,
  qts: 32,
  gallon: 128,
  gallons: 128,
  gal: 128,
  gals: 128,
};
// Bought as they are: the unit is how the list says it.
const PACKAGES: Record<string, string> = {
  can: "can",
  cans: "can",
  jar: "jar",
  jars: "jar",
  bottle: "bottle",
  bottles: "bottle",
  package: "pack",
  packages: "pack",
  pkg: "pack",
  pkgs: "pack",
  packet: "pack",
  packets: "pack",
  envelope: "pack",
  envelopes: "pack",
  box: "box",
  boxes: "box",
  bag: "bag",
  bags: "bag",
  bunch: "bunch",
  bunches: "bunch",
  head: "head",
  heads: "head",
  loaf: "loaf",
  loaves: "loaf",
  container: "container",
  containers: "container",
  carton: "carton",
  cartons: "carton",
  dozen: "dozen",
  pack: "pack",
  packs: "pack",
  tray: "pack",
  trays: "pack",
  punnet: "pack",
  punnets: "pack",
  sachet: "pack",
  sachets: "pack",
  pouch: "bag",
  pouches: "bag",
  tin: "can",
  tins: "can",
  tub: "container",
  tubs: "container",
};
// Too little to buy by: a package of it, if the list doesn't have one already.
const TRACE = new Set([
  "pinch",
  "pinches",
  "dash",
  "dashes",
  "drop",
  "drops",
  "sprig",
  "sprigs",
  "handful",
  "handfuls",
  "leaf",
  "leaves",
  "scoop",
  "scoops",
  "inch",
  "inches",
  "slice",
  "slices",
  "piece",
  "pieces",
  "stalk",
  "stalks",
]);
const UNIT_WORD = new RegExp(String.raw`^\s*(fl\.?\s*oz\.?|fluid ounces?|[a-zA-Z]+)\.?(?!\p{L})`, "u");

/**
 * A line's amount: how much, in what. "2 1/2 cups flour" is 20 fl oz of volume; "3 large eggs" is 3 of count. low: the
 * smaller of a range. inner: what stands in brackets after the number, as in "2 (15 oz) cans".
 */
export function amountOf(
  line: string,
  low = false,
): { n: number; family: Family; unit: string; rest: string; inner?: string } {
  const text = inOurUnits(
    amountFirst(
      ungrouped(String(line ?? ""))
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
  const m = inFigures(text).match(AMOUNT());
  if (!m) return { n: 1, family: "count", unit: "", rest: text };
  const n = num(low ? m[1] : (m[2] ?? m[1])); // a range ("2 to 3") buys for the larger
  const after = narrow(text.slice(m[0].length)).replace(/^-(?=[a-z])/i, " "), // "a 14-oz can"
    inner = after.match(/^\s*\(([^)]*)\)/)?.[1];
  const rest = inEnglish(after.replace(/^\s*\([^)]*\)\s*/, " ").trim());
  const u = rest.match(UNIT_WORD),
    left = () => rest.slice(u![0].length).trim().replace(OF(), "");
  const word = u ? u[1].replace(/\./g, "").replace(/\s+/g, " ") : "";
  const lower = word.toLowerCase(),
    key = word === "T" ? "T" : lower === "fl oz" || lower === "floz" ? "fl oz" : lower;
  if (word && key in WEIGHT) return { n: n * WEIGHT[key], family: "weight", unit: "oz", rest: left(), inner };
  if (word && key in VOLUME) return { n: n * VOLUME[key], family: "volume", unit: "fl oz", rest: left(), inner };
  if (word && lower in PACKAGES) return { n, family: "package", unit: PACKAGES[lower], rest: left(), inner };
  if (word && (lower === "clove" || lower === "cloves"))
    return { n, family: "count", unit: "clove", rest: left(), inner };
  if (word && (lower === "stick" || lower === "sticks"))
    return { n, family: "count", unit: "stick", rest: left(), inner };
  if (word && TRACE.has(lower)) return { n, family: "trace", unit: lower, rest: left(), inner };
  return { n, family: "count", unit: "", rest, inner };
}

// ---- scaling the text

const nice = (x: number) => {
  const whole = Math.floor(x + 1e-9),
    part = x - whole;
  const near = [
    [0, ""],
    [0.125, "⅛"],
    [0.25, "¼"],
    [1 / 3, "⅓"],
    [0.375, "⅜"],
    [0.5, "½"],
    [0.625, "⅝"],
    [2 / 3, "⅔"],
    [0.75, "¾"],
    [0.875, "⅞"],
    [1, ""],
  ] as const;
  const [v, f] = near.reduce((b, c) => (Math.abs(c[0] - part) < Math.abs(b[0] - part) ? c : b));
  const w = v === 1 ? whole + 1 : whole;
  if (Math.abs(v - part) > 0.07 && x >= 10) return String(Math.round(x));
  return w ? `${w}${f}` : f || "0";
};
/** The line with its amount scaled: "2 cups flour" at 1.5 is "3 cups flour"; "1 egg" at 0.5 is "½ egg". */
export function scaleLine(line: string, factor: number): string {
  if (factor === 1) return line;
  if (inFigures(line) !== inPlainDigits(line)) line = digitsAs(line, inFigures(line).replace(/\s+/g, " ").trim());
  const last = nameFirst(line);
  if (last) {
    const n = last.n.match(new RegExp(String.raw`^(${ONE})(?:\D*?(${ONE}))?$`, "u")),
      end = last.at + last.n.length;
    if (!n) return line;
    const scaled = nice(num(n[1]) * factor) + (n[2] ? `-${nice(num(n[2]) * factor)}` : "");
    return line.slice(0, last.at) + digitsAs(line.slice(last.at, end), scaled) + line.slice(end);
  }
  const m = inFigures(String(line)).match(AMOUNT());
  if (!m) return line;
  const lead = m[0].match(new RegExp(ABOUT(), "iu"))![0];
  const scaled = nice(num(m[1]) * factor) + (m[2] ? `-${nice(num(m[2]) * factor)}` : "");
  return lead + digitsAs(line.slice(0, m[0].length), scaled) + line.slice(m[0].length);
}
/** The number a recipe serves, from "4 servings", "Serves 6", "Makes 12 cookies"; 0 when it doesn't say. */
export function servingsOf(s: string): number {
  const m = inPlainDigits(String(s ?? "")).match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

// ---- matching to the household's items

const STOP = new Set([
  "of",
  "and",
  "the",
  "a",
  "an",
  "fresh",
  "large",
  "small",
  "medium",
  "whole",
  "ripe",
  "organic",
  "boneless",
  "skinless",
]);
const words = (s: string) =>
  wordsIn(folded(String(s ?? "")))
    .filter(w => !STOP.has(w))
    .map(singular);

const sameHead = (a: string[], b: string[], nameA: string, nameB: string) => {
  const theirs = headsOf(b, headOf(nameB));
  return headsOf(a, headOf(nameA)).some(w => theirs.includes(w));
};
/**
 * The household item an ingredient is, by name: the known name whose words all appear in the ingredient's ("Flour" for
 * "all-purpose flour"), the longest such name winning; else a more particular item holding all the line's words
 * ("Baby carrots" for "carrots"). Not another food whose name begins so ("Flour" for "flour tortillas"). Undefined when
 * none fits.
 */
export function matchName(ingredientName: string, names: string[]): string | undefined {
  const mine = words(ingredientName),
    have = new Set(mine);
  let best: string | undefined,
    bestLen = 0;
  for (const n of names) {
    const w = words(n);
    if (!w.length || !w.every(x => have.has(x)) || !sameKind(ingredientName, n)) continue;
    if (w.length > bestLen || (w.length === bestLen && best && n.length < best.length)) {
      best = n;
      bestLen = w.length;
    }
  }
  if (best || !mine.length) return best;
  // Else a household item more particular than the line: "carrots" is the household's "Baby carrots" (every word of the
  // line in the item's name, the item's last word the line's). "Chicken broth" is not "Beef broth". The shortest such
  // wins.
  for (const n of names) {
    const w = words(n);
    if (!mine.every(x => w.includes(x)) || !sameHead(mine, w, ingredientName, n) || !sameKind(ingredientName, n))
      continue;
    if (!best || n.length < best.length) best = n;
  }
  return best;
}

// ---- what to buy

/** A package a store sells the item in, as the offer states it ("18 ct", "2 lb", "1 gal"). */
export type Pack = { qty: number; unit: string };
const packBase = (p: Pack): { family: Family; n: number } | null => {
  const u = p.unit.toLowerCase();
  if (u in WEIGHT) return { family: "weight", n: p.qty * WEIGHT[u] };
  if (u === "fl oz" || u in VOLUME) return { family: "volume", n: p.qty * (u === "fl oz" ? 1 : VOLUME[u]) };
  if (["ct", "count", "each", "ea", "pc", "pcs"].includes(u)) return { family: "count", n: p.qty };
  return null;
};
/** Things bought in a set number. */
const BY_THE: Record<string, { per: number; unit: string; from?: string }> = {
  egg: { per: 12, unit: "dozen" },
  garlic: { per: 10, unit: "head", from: "clove" }, // a head has about ten cloves
  butter: { per: 4, unit: "lb", from: "stick" }, // four sticks to a pound
};

export type Need = { family: Family; n: number; unit: string };
/** What the list has, as an amount: "1 dozen" eggs is 12; "2 lb" is 32 oz; "3" is 3. */
export function listAmount(qty: number, unit: string, itemName: string, pack?: Pack): Need {
  const u = unit.toLowerCase();
  const by = BY_THE[words(itemName).join(" ")] ?? BY_THE[words(itemName).slice(-1)[0] ?? ""];
  if (by && u === by.unit) return { family: "count", n: qty * by.per, unit: by.from ?? "" };
  if (u === "dozen") return { family: "count", n: qty * 12, unit: "" };
  if (u in WEIGHT) return { family: "weight", n: qty * WEIGHT[u], unit: "oz" };
  if (u in VOLUME || u === "fl oz")
    return { family: "volume", n: qty * (u === "fl oz" ? 1 : VOLUME[u]), unit: "fl oz" };
  if (u === "pack" && pack) {
    const b = packBase(pack);
    if (b)
      return {
        family: b.family,
        n: qty * b.n,
        unit: b.family === "weight" ? "oz" : b.family === "volume" ? "fl oz" : "",
      };
  }
  if (u in PACKAGES) return { family: "package", n: qty, unit: PACKAGES[u] };
  if (!u) return { family: "count", n: qty, unit: "" };
  return { family: "package", n: qty, unit: u };
}

/**
 * The list quantity for what is needed of an item, the list's own amount included (have). Returns null when what the
 * list has already covers it in a way that can't be added up (a bag of onions, a box of flour).
 */
export function toBuy(
  itemName: string,
  needs: Need[],
  have: Need | null,
  pack?: Pack,
): { qty: number; unit: string } | null {
  const by = BY_THE[words(itemName).join(" ")] ?? BY_THE[words(itemName).slice(-1)[0] ?? ""];
  const all = have ? [have, ...needs] : needs;
  // Add up within a family; a family the list's amount isn't in can't add to it.
  const fam = (have ?? needs[0]).family,
    unit = (have ?? needs[0]).unit;
  const same = all.filter(
    x =>
      x.family === fam &&
      (fam !== "package" || x.unit === unit) &&
      (fam !== "count" || x.unit === unit || !x.unit || !unit),
  );
  if (have && same.length === 1) return null; // nothing new adds to what the list has
  const n = same.reduce((t, x) => t + x.n, 0);
  const pb = pack ? packBase(pack) : null;
  if (fam === "trace") return have ? null : { qty: 1, unit: "" };
  if (fam === "count") {
    if (by && (!by.from || unit === by.from || !unit))
      return { qty: Math.max(1, Math.ceil(n / by.per - 1e-9)), unit: by.unit };
    if (pb?.family === "count" && pb.n > 1) return { qty: Math.max(1, Math.ceil(n / pb.n - 1e-9)), unit: "pack" };
    return { qty: Math.max(1, Math.ceil(n - 1e-9)), unit: "" };
  }
  if (fam === "weight" || fam === "volume") {
    // A container on the list (a gallon of milk) covers a recipe's cups: liquids aren't bought by the cup.
    if (fam === "volume" && have) return null;
    if (pb && pb.family === fam && pb.n > 0) {
      const packs = Math.max(1, Math.ceil(n / pb.n - 1e-6)),
        total = packs * pack!.qty;
      return Number.isInteger(total) && pack!.unit.toLowerCase() !== "ct"
        ? { qty: total, unit: pack!.unit.toLowerCase() === "fl oz" ? "fl oz" : pack!.unit }
        : { qty: packs, unit: "pack" };
    }
    if (fam === "volume") return { qty: 1, unit: "" };
    const lb = n / 16;
    if (lb >= 1 && (Math.ceil(lb - 1e-9) - lb) * 16 <= 4) return { qty: Math.ceil(lb - 1e-9), unit: "lb" };
    return { qty: Math.max(1, Math.ceil(n - 1e-6)), unit: "oz" };
  }
  return { qty: Math.max(1, Math.ceil(n - 1e-9)), unit: fam === "package" ? unit : "" };
}

// ---- a whole plan

/** recipe and recipeUid: which it is from. */
export type Line = { line: string; factor: number; recipe: string; recipeUid: string };
export type ForRecipe = { uid: string; name: string; line: string };
export type ListItem = { key: string; name: string; qty: number; unit: string; uid: string };
export type Planned = {
  key: string;
  name: string;
  qty: number;
  unit: string;
  existing?: ListItem;
  /** The recipes it is for, with their ingredients. */ from: ForRecipe[];
  unchanged: boolean;
};
export const keyOf = (s: string) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** The item each line is: the household's own name when one fits, else the line's own item name. */
/** main: the item a name stands for, where it has other names. */
export function itemFor(line: string, known: string[], main = (n: string) => n) {
  const it = ingredientItem(line);
  if (!it) return null;
  const name = main(matchName(it.name, known) ?? it.name);
  const said = words(it.name),
    item = words(name);
  return {
    ...it,
    name,
    matched: name !== it.name || known.some(k => keyOf(k) === keyOf(it.name)),
    /** The line says the item's name as it is: "2 lb chicken thighs". */ same:
      said.length > 0 && said.join(" ") === item.join(" "),
  };
}

/** The lines ticked to buy, grouped by item and added up with what the list has, as list quantities. */
export function plan(
  lines: Line[],
  known: string[],
  onList: ListItem[],
  packOf: (key: string) => Pack | undefined,
  main = (n: string) => n,
): Planned[] {
  const groups = new Map<string, { name: string; needs: Need[]; from: ForRecipe[] }>();
  for (const l of lines) {
    const it = itemFor(l.line, known, main);
    if (!it) continue;
    const k = keyOf(it.name),
      a = amountOf(l.line);
    const g = groups.get(k) ?? { name: it.name, needs: [], from: [] };
    g.needs.push({ family: a.family, n: a.n * l.factor, unit: a.unit });
    const line = l.factor === 1 ? l.line : scaleLine(l.line, l.factor),
      had = g.from.find(r => r.uid === l.recipeUid);
    if (had) had.line = addLine(line, had.line);
    else g.from.push({ uid: l.recipeUid, name: l.recipe, line });
    groups.set(k, g);
  }
  return [...groups].map(([k, g]) => {
    const existing = onList.find(x => x.key === k);
    const pack = packOf(k);
    const have = existing ? listAmount(existing.qty, existing.unit, existing.name, pack) : null;
    const buy = toBuy(g.name, g.needs, have, pack);
    if (!buy)
      return {
        key: k,
        name: existing?.name ?? g.name,
        qty: existing!.qty,
        unit: existing!.unit,
        existing,
        from: g.from,
        unchanged: true,
      };
    return {
      key: k,
      name: existing?.name ?? g.name,
      qty: Math.min(MAX_QTY, buy.qty),
      unit: buy.unit,
      existing,
      from: g.from,
      unchanged: !!existing && existing.qty === buy.qty && existing.unit === buy.unit,
    };
  });
}
