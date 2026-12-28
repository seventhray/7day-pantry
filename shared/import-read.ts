// Reading what someone imports: pasted text, or a file, into list items and recipes. On the phone
// (web/src/import.worker.ts), so none of it goes anywhere (docs/ENCRYPTION.md). Nothing is saved until the person
// chooses what to keep. Returns { items: [{ text, done }], recipes: [Recipe], note } where an item's text is a line as
// a person would type it in the add box ("2 lb chicken (thighs)"), and a Recipe is { name, source, servings,
// ingredients, steps, notes, tags } with ingredients and steps one per line.
//
// Formats: any pasted text (a list from any app, or a recipe), CSV, JSON (schema.org recipes, Mealie, Tandoor,
// Paprika's own, or a plain list), HTML (a saved recipe page), Paprika's .paprikarecipes export and single
// .paprikarecipe files, and what other recipe apps save (recipe-files.ts), by themselves or in a zip. Links and
// pictures: gateway/imports.ts.
import { Gunzip, Inflate } from "fflate";
import { textOf as decoded } from "./charset.ts";
import { categoriesOf, categoryLine, categoryName, namesTyped } from "./categories.ts";
import { MAX_ITEMS, MAX_RECIPES } from "./import-limits.ts";
import { nameFirst } from "./ingredients.ts";
import { UNSPACED, WORD_END } from "./letters.ts";
import * as Files from "./recipe-files.ts";
import { METRIC_SIGNS } from "./signs.ts";
import { either, forSpeech, inFigures, speech } from "./speech.ts";

const MB = 1024 * 1024,
  MAX_ROWS = 20_000;
/**
 * What one import may still unpack: at once, and over all its recipes one after another (Paprika packs each by itself,
 * with its picture).
 */
type Room = { left: number; all: number };
const roomy = (): Room => ({ left: 100 * MB, all: 500 * MB });
/**
 * What did not fit is counted and told, never dropped in silence. over: recipes or items past the most there may be.
 */
let over = 0;
const cut = new WeakSet<ImportRecipe>();
/** One import from its start: with what it left out, and the names of recipes that were cut short. */
function whole(read: () => Imported): Imported {
  over = 0;
  const r = read(),
    short = r.recipes.filter(x => cut.has(x)).map(x => x.name);
  return { ...r, ...(over ? { left: over } : {}), ...(short.length ? { cut: short } : {}) };
}

/** Parsed JSON from outside: any shape, so every reader below checks what it takes from it. */
type Json = any;
export type ImportItem = { text: string; done: boolean };
export type ImportRecipe = {
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
};
export type Imported = {
  items: ImportItem[];
  recipes: ImportRecipe[];
  note?: string;
  skipped?: number;
  /** Past the most there may be. */ left?: number;
  /** Names of recipes that were too long and lost their end. */ cut?: string[];
};

// ---- bytes

const decoder = new TextDecoder("utf-8", { ignoreBOM: true }),
  utf8 = (b: Uint8Array) => decoder.decode(b),
  latin = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
/** The device's languages, for a file from a program that doesn't say how it writes letters. */
let languages: readonly string[] = [];
const textOf = (b: Uint8Array) => decoded(b, languages);
/** Unpack, a piece at a time, and give up past max bytes: a small file made to swell must not fill the memory. */
function swell(z: Inflate | Gunzip, data: Uint8Array, max: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0,
    over = false;
  z.ondata = c => {
    if ((size += c.length) > max) throw new Error("too big");
    parts.push(c);
  };
  for (let i = 0; i < data.length || !i; i += 16384) {
    over = i + 16384 >= data.length;
    z.push(data.subarray(i, i + 16384), over);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- text helpers

const ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  deg: "°",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
};
/** HTML to plain text: tags out (a break or paragraph is a new line), character codes back to characters. */
export function plain(s: unknown): string {
  return String(s ?? "")
    .replace(/<\s*(br|\/p|\/li|\/div|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+\d*);/gi, (m: string, c: string) =>
      c[0] === "#"
        ? safeChar(c[1] === "x" || c[1] === "X" ? parseInt(c.slice(2), 16) : Number(c.slice(1)))
        : (ENTITIES[c.toLowerCase()] ?? m),
    );
}
const safeChar = (n: number) =>
  n === 10 ? "\n" : Number.isInteger(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " ";
const line = (s: unknown, max = 400) =>
  plain(s)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
// A step can be a whole page of text: at 400 characters, 30 of a household's recipes lost the end of one.
const LONG_LINE = 8000;
const linesOf = (v: unknown, max: number): string[] =>
  (Array.isArray(v)
    ? v.flatMap(x => linesOf(x, max))
    : plain(typeof v === "string" ? v : v == null ? "" : String(v)).split(/\r?\n/)
  )
    .map(l => line(l, LONG_LINE))
    .filter(Boolean)
    .slice(0, max);

const FRAC = "½¼¾⅓⅔⅛⅜⅝⅞",
  AMOUNT = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?\\s?[${FRAC}]?|[${FRAC}])`;
const MEASURE =
  "cups?|c|tbsps?|tbs|tablespoons?|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|cans?|packets?|packages?|pkgs?|cloves?|sticks?|slices?|bunch(?:es)?|heads?|jars?|bags?|pinch(?:es)?|dash(?:es)?|large|medium|small";
/**
 * Ingredients that came as one block (recipes saved from posts), one a line: "Ingredients: -2 shallots -5 cloves
 * garlic", or "1 lb beef 1 packet seasoning ½ cup water". Only a long line with several is taken apart; what is in
 * brackets, and an amount that goes on from the one before it ("1 cup plus 2 tbsp", "2 to 3"), stays with it.
 */
export function splitIngredients(l: string): string[] {
  if (l.length < 90) return [l];
  const t = l.replace(/^\s*ingredients?\s*[:–-]\s*/i, "");
  const marks = [...t.matchAll(new RegExp(`(?:^|\\s)[-–•*·▪◦✔]\\s?(?=[\\p{L}\\d${FRAC}])`, "gu"))];
  if (marks.length >= 3)
    return t
      .split(new RegExp(`(?:^|\\s+)[-–•*·▪◦✔]\\s?(?=[\\p{L}\\d${FRAC}])`, "u"))
      .map(x => x.trim())
      .filter(Boolean);
  const inside = (i: number) => (t.slice(0, i).match(/\(/g)?.length ?? 0) > (t.slice(0, i).match(/\)/g)?.length ?? 0);
  const at = [
    ...t.matchAll(
      new RegExp(`(?<![\\d${FRAC}/.,-])${AMOUNT}(?:\\s?(?:-|–|to)\\s?${AMOUNT})?(?=\\s*(?:\\(|\\p{L}))`, "gu"),
    ),
  ]
    .map(m => m.index!)
    .filter(i => !inside(i));
  if (
    at.filter(i => new RegExp(`^${AMOUNT}(?:\\s?(?:-|–|to)\\s?${AMOUNT})?\\s*(?:${MEASURE})\\b`, "iu").test(t.slice(i)))
      .length < 4
  )
    return [l];
  const out: string[] = [];
  let from = 0;
  for (const i of at) {
    const piece = t.slice(from, i),
      noun = piece
        .replace(/\([^)]*\)/g, " ")
        .replace(new RegExp(AMOUNT, "gu"), " ")
        .replace(new RegExp(`\\b(?:${MEASURE})\\b`, "giu"), " ");
    if (!/\p{L}{3}/u.test(noun) || /(?:^|\s)(?:or|to|x|plus|about|approx\.?|into|of|by|\+|\/|-|–)\s*$/i.test(piece))
      continue;
    out.push(piece);
    from = i;
  }
  out.push(t.slice(from));
  return out
    .map(x =>
      x
        .trim()
        .replace(/[,;]?\s*(?:and|&)?$/i, "")
        .replace(/[,;]$/, "")
        .trim(),
    )
    .filter(Boolean);
}

/** A recipe held to the sizes the recipe box keeps. */
function recipeOf(r: Partial<Record<keyof ImportRecipe, unknown>>): ImportRecipe | null {
  let short = false;
  const one = (v: unknown, max: number) => {
    const s = line(v, Infinity);
    short ||= s.length > max;
    return s.slice(0, max);
  };
  const many = (all: string[], lines: number, max: number) => {
    const s = all.slice(0, lines).join("\n");
    short ||= all.length > lines || s.length > max || all.some(l => l.length >= LONG_LINE);
    return s.slice(0, max);
  };
  const tags = line(r.tags, Infinity),
    out: ImportRecipe = {
      name: one(r.name, 160),
      source: one(r.source, 600),
      servings: one(r.servings, 60),
      tags: categoryLine([tags]),
      ingredients: many(linesOf(r.ingredients, Infinity).flatMap(splitIngredients), 300, 20000),
      steps: many(linesOf(r.steps, Infinity), 600, 60000),
      notes: many(linesOf(r.notes, Infinity), 300, 20000),
    };
  if (!out.name || !(out.ingredients || out.steps)) return null;
  if (short || categoriesOf(tags).length > categoriesOf(out.tags).length) cut.add(out);
  return out;
}
/** What a reader in recipe-files.ts found, as recipes. */
const kept = (found: Files.Found[]) => {
  const out: ImportRecipe[] = [];
  for (const f of found) add(out, recipeOf({ ...f, tags: (f.tags ?? []).map(t => categoryName(plain(t))).join(", ") }));
  return out;
};
const add = (to: ImportRecipe[], ...more: (ImportRecipe | null)[]) => {
  for (const r of more)
    if (r) {
      if (to.length < MAX_RECIPES) to.push(r);
      else over++;
    }
};

// ---- schema.org recipes (recipe pages, JSON files, Mealie's export)

const isRecipeType = (t: unknown) => t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
/** Directions in any of schema.org's shapes: text, a list of text, HowToStep, HowToSection with its own steps. */
function stepsOf(v: Json): string[] {
  if (!v) return [];
  if (typeof v === "string") return linesOf(v, Infinity);
  if (Array.isArray(v)) return v.flatMap(stepsOf);
  if (typeof v === "object") {
    if (v.itemListElement) return [...(v.name ? [`${line(v.name)}:`] : []), ...stepsOf(v.itemListElement)];
    // Mealie: the first step of a part has the part's title.
    return [
      ...(typeof v.title === "string" && v.title.trim() && v.text ? [`${line(v.title)}:`] : []),
      ...stepsOf(v.text ?? v.instruction ?? v.name ?? v.description ?? ""),
    ];
  }
  return [];
}
/** An ingredient in Mealie's, Tandoor's or Pestle's object shape, or a plain string. */
function ingredientLine(v: Json): string {
  if (typeof v === "string") return v;
  if (!v || typeof v !== "object") return "";
  if (v.is_header) return v.note ? `${String(v.note).replace(/:$/, "")}:` : "";
  const whole = v.originalText || v.display || v.text,
    unit = typeof v.unit === "object" ? v.unit?.name : v.unit,
    food = typeof v.food === "object" ? v.food?.name : v.food;
  const many = v.amount || v.quantity,
    amount = many && many !== "0" ? Files.amount(many) : "";
  // Words and no food: Mealie keeps the whole line in the note, and a 1 that means nothing.
  const said =
    whole ||
    (!food && !unit && v.note
      ? amount === "1" || v.disable_amount || v.disableAmount || /^\s*[\d½⅓⅔¼¾⅛]/.test(v.note)
        ? v.note
        : `${amount} ${v.note}`
      : [amount, unit, food, v.note ? `(${v.note})` : ""].filter(Boolean).join(" "));
  return said
    ? typeof v.title === "string" && v.title.trim()
      ? `${v.title.trim().replace(/:$/, "")}:\n${said}`
      : said
    : v.title || v.name || "";
}
const yieldOf = (v: unknown) =>
  Array.isArray(v) ? v.map(String).sort((a, b) => b.length - a.length)[0] : v == null ? "" : String(v);
function fromSchema(r: Json, source = "", page = false) {
  const ingredients = r.recipeIngredient ?? r.ingredients ?? [];
  // A web page's keywords are for search engines ("easy weeknight dinner ideas"), often dozens: as categories they
  // would bury the household's own.
  const tags = (page ? [r.recipeCategory] : [r.recipeCategory, r.recipeCuisine, r.tags, r.categories, r.keywords])
    .flat()
    .map(x => (typeof x?.name === "string" ? categoryName(x.name) : x))
    .filter(x => typeof x === "string")
    .join(", ");
  return recipeOf({
    name: r.name ?? r.title ?? r.headline,
    source: r.url || r.orgURL || source || (typeof r.source === "string" ? r.source : ""),
    servings:
      yieldOf(r.recipeYield ?? r.yield ?? r.servings) ||
      (Number(r.recipeServings) > 0 ? `${r.recipeServings} servings` : ""),
    ingredients: (Array.isArray(ingredients) ? ingredients : [ingredients]).map(ingredientLine).join("\n"),
    steps: stepsOf(r.recipeInstructions ?? r.instructions ?? r.directions ?? r.steps).join("\n"),
    notes: Array.isArray(r.notes) ? r.notes.map((n: Json) => n?.text ?? n).join("\n") : (r.notes ?? ""),
    tags,
  });
}
/** Tandoor's export shape: steps, each with its own ingredients. */
function fromTandoor(r: Json) {
  const steps: Json[] = Array.isArray(r.steps) ? r.steps : [];
  return recipeOf({
    name: r.name,
    source: r.source_url ?? "",
    servings: r.servings ? `${r.servings}${r.servings_text ? " " + r.servings_text : ""}` : "",
    ingredients: steps.flatMap(s => (s.ingredients ?? []).map(ingredientLine)).join("\n"),
    steps: steps.map(s => `${s.name ? `${s.name}:\n` : ""}${s.instruction ?? ""}`).join("\n"),
    notes: r.description ?? "",
    tags: (r.keywords ?? []).map((k: Json) => (typeof k?.name === "string" ? categoryName(k.name) : k)).join(", "),
  });
}
/** Paprika's recipe JSON (inside .paprikarecipe files). Its picture is left out. */
function fromPaprika(r: Json) {
  return recipeOf({
    name: r.name,
    source: r.source_url || r.source || "Paprika",
    servings: r.servings ?? "",
    ingredients: r.ingredients ?? "",
    steps: r.directions ?? "",
    notes: [r.notes, r.nutritional_info ? `Nutrition: ${r.nutritional_info}` : ""].filter(Boolean).join("\n"),
    tags: Array.isArray(r.categories)
      ? r.categories
          .filter((c: Json) => typeof c === "string")
          .map(categoryName)
          .join(", ")
      : "",
  });
}

/** Recipes anywhere in parsed JSON: schema.org (also inside @graph), Mealie, Tandoor or Paprika objects. */
export function recipesInJson(data: Json, source = "", page = false): ImportRecipe[] {
  const out: ImportRecipe[] = [];
  const walk = (from: Json, depth: number) => {
    if (depth > 8 || !from || typeof from !== "object") return;
    if (Array.isArray(from)) {
      for (const x of from) walk(x, depth + 1);
      return;
    }
    if (Files.isTables(from)) {
      for (const x of Files.fromTables(from)) {
        add(out, fromSchema(x));
      }
      return;
    }
    const v = Files.camel(from);
    let r = null;
    if (!page && Files.isCrouton(v)) r = kept([Files.fromCrouton(v)])[0] ?? null;
    else if (isRecipeType(v["@type"]) || v.recipeIngredient) r = fromSchema(v, source, page);
    else if (Array.isArray(v.steps) && v.steps.some((s: Json) => s && typeof s === "object" && "instruction" in s))
      r = fromTandoor(v);
    else if (typeof v.ingredients === "string" && typeof v.directions === "string") r = fromPaprika(v);
    else if (!page && Files.isPlain(v)) r = kept([Files.fromPlain(v)])[0] ?? null;
    else if (
      (v.name || v.title) &&
      (Array.isArray(v.ingredients) || typeof v.ingredients === "string") &&
      (v.instructions || v.directions || v.steps)
    )
      r = fromSchema(v, source, page);
    if (r) {
      add(out, r);
      return;
    }
    for (const k of Object.keys(v)) walk(v[k], depth + 1);
  };
  walk(data, 0);
  return out;
}

/** Recipes in an HTML page: its schema.org data (JSON-LD), or what its markup says. */
export function recipesInHtml(html: string, source = ""): ImportRecipe[] {
  const out: ImportRecipe[] = [];
  for (const m of String(html).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: Json;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    add(out, ...recipesInJson(data, source, true));
  }
  if (!out.length) add(out, ...kept(Files.inHtml(String(html)).map(f => (source ? { ...f, source } : f))));
  return out;
}

// ---- lists and recipes in plain text

const BULLET =
  /^\s*(?:[-*+•·・･▪◦‣⁃●○◆◇■★☆–—>＊]|\[\s?\]|\(\s?\)|☐|□|○|◯|\p{Nd}{1,3}(?:[.)](?=\s)|[．、）])|[①-⑳])\s*/u;
const DONE = /^\s*(?:[-*+]\s*)?(?:\[[xX✓✔]\]|☑|☒|✓|✔|✅)\s*/;
/** A line without its bullets and boxes ("- [ ] milk" is "milk"). */
const unmark = (l: string) => {
  let t = l.replace(DONE, "");
  for (let i = 0; i < 3 && BULLET.test(t); i++) t = t.replace(BULLET, "");
  return t;
};
const RUNS_ON = new RegExp(`[${UNSPACED}]`, "u");
/** The words of a written-out recipe, in English and in the language in use. */
const pageWords = forSpeech(s => {
  const own = s?.page,
    // A heading may say a little more: "Ingredients (serves 4)", "Method:", "INSTRUCTIONS".
    heading = (words: string, more = "") =>
      new RegExp(
        String.raw`^(?:[#*\s【\[■●◆]*)(?:${either(words, own ? more : undefined)})${WORD_END}[^.。]{0,30}$`,
        "iu",
      ),
    says = (words: string, more?: string) =>
      new RegExp(String.raw`^(?:${either(words, more)})${WORD_END}\s*[:：]?\s*(.+)$`, "iu"),
    names = (words: string, more?: string) => new RegExp(String.raw`^(?:${either(words, more)})\s*[:：]\s*(.+)$`, "iu"),
    SERVES = "serves|servings|yield|makes",
    measures = `cups?|c\\.|tbsps?|tablespoons?|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|cloves?|cans?|pinch|sticks?|large|medium|small|${METRIC_SIGNS}`;
  return {
    ingredients: heading("ingredients?|you(?:'|’)ll need|what you need", own?.ingredients),
    steps: heading("directions?|instructions?|method|steps|preparation|how to make(?: it)?|to make", own?.steps),
    notes: new RegExp(String.raw`^(?:[#*\s]*)(?:${either("notes?|tips?", own?.notes)})\s*[:：]?$`, "iu"),
    // "Serves 4", and "4 servings" by itself on a line
    serves: new RegExp(
      String.raw`^(?:(?:${either(SERVES, own?.serves)})${WORD_END}\s*[:：]?\s*(?=.)|(?=\p{Nd}[\p{Nd}\s–-]*(?:${either(SERVES, own?.serves)})${WORD_END}\s*$))(.+)$`,
      "iu",
    ),
    name: names("title|name|recipe(?: name)?"),
    source: names("from|source|original url|url", own?.source),
    top: new RegExp(
      `^(?:${either(`${SERVES}|prep|cook|total|from|source`, [own?.serves, own?.top, own?.source].filter(Boolean).join("|"))})${WORD_END}`,
      "iu",
    ),
    categories: new RegExp(String.raw`^(?:${either("tags|categories", own?.categories)})\s*[:：]\s*`, "iu"),
    // An ingredient line by its measure ("2 cups", "1 tbsp", "3 cloves"), and a step by being a sentence.
    measured: new RegExp(
      String.raw`^\s*(?:[-*•·・]\s*)?(?:\d|[½⅓⅔¼¾⅛])[\d\s/.,½⅓⅔¼¾⅛~–-]*\s*(?:${either(measures, s ? Object.values(s.recipe.units).join("|") : undefined)})${WORD_END}`,
      "iu",
    ),
  };
});
const isMeasured = (l: string) => {
  const plain = inFigures(l);
  return (
    pageWords().measured.test(plain) || ((!!speech || /[^\0-\u024f]/.test(plain)) && !!nameFirst(unmark(l).trim()))
  );
};
const isSentence = (l: string) =>
  (/[.!。！।۔။።]$/.test(l) && (l.split(/\s+/).length >= 5 || (RUNS_ON.test(l) && l.length >= 10)) && !isMeasured(l)) ||
  /^(?:step\s*)?\p{Nd}{1,2}(?:[.)]\s+|[．、）]\s*)\S.{25,}/iu.test(l) ||
  /^(?:\p{Nd}{1,2}[.)．、）]\s*|[①-⑳]\s*)[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}].{9,}/u.test(l);

/**
 * Pasted text as a recipe (it has an Ingredients heading and a Directions heading) or as a list: one item a line,
 * bullets and checkboxes taken off, ticked lines kept apart as done, headings dropped. One line with commas is a list
 * too.
 */
export const readText = (text: unknown): Imported => whole(() => textIn(text));
function textIn(text: unknown): Imported {
  const known = inKnownText(String(text ?? ""));
  if (known.length) return { items: [], recipes: known };
  // Several recipes, with a line of dashes between them (the app's own text export): each part on its own.
  const parts = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*(?:-{3,}|={3,}|\*{3,})\s*\n/);
  if (parts.length > 1) {
    const each = parts.map(p => readOneText(p));
    if (each.every(e => e.recipes.length === 1)) return severalOf(each);
  }
  // Several, each from its own "Title:" on.
  const titled = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/^(?=Title:)/m)
    .filter(p => p.trim());
  if (titled.length > 1) {
    const each = titled.map(p => readOneText(p));
    if (each.every(e => e.recipes.length === 1)) return severalOf(each);
  }
  return limited(readOneText(text));
}
const severalOf = (each: Imported[]): Imported => {
  const recipes: ImportRecipe[] = [];
  add(recipes, ...each.flatMap(e => e.recipes));
  return { items: [], recipes };
};
const limited = (r: Imported): Imported => {
  over += Math.max(0, r.items.length - MAX_ITEMS);
  return { ...r, items: r.items.slice(0, MAX_ITEMS) };
};
/** Recipes in a text format some app has of its own. */
function inKnownText(text: string, ext = "", file = ""): ImportRecipe[] {
  if (Files.isMealMaster(text)) return kept(Files.mealMaster(text));
  if (Files.isMasterCook(text)) return kept(Files.masterCook(text));
  if (/^\s*---\s*\n/.test(text) || /^(?:ya?ml|md|markdown)$/.test(ext)) {
    const y = Files.inYaml(text);
    if (y) return kept([y]);
  }
  if (ext === "cook" || Files.isCooklang(text)) return kept([Files.cooklang(text, file)]);
  return [];
}

function readOneText(text: unknown): Imported {
  const rows = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(l => l.replace(/ /g, " ").trimEnd());
  const says = pageWords(),
    iIng = rows.findIndex(l => says.ingredients.test(l.trim())),
    iSteps = rows.findIndex((l, i) => i > iIng && says.steps.test(l.trim()));
  if (iIng >= 0 && iSteps > iIng) {
    const before = rows
      .slice(0, iIng)
      .map(l => l.trim())
      .filter(Boolean);
    const servings = before.map(l => l.match(says.serves)?.[1]).find(Boolean) ?? "";
    const name =
      before.map(l => l.match(says.name)?.[1]).find(Boolean) ?? before.find(l => !says.top.test(l)) ?? "Recipe";
    const source = before.map(l => l.match(says.source)?.[1]).find(Boolean) ?? "";
    // A last "Categories: a, b" line (the app's text export; "Tags:" before 2026-12-23) has the categories.
    let tail = rows.slice(iSteps + 1);
    let tagAt = tail.length - 1;
    while (tagAt >= 0 && !says.categories.test(tail[tagAt]!.trim())) tagAt--;
    const tags = tagAt >= 0 ? namesTyped(tail[tagAt].trim().replace(says.categories, "")).join(", ") : "";
    if (tagAt >= 0) tail = tail.filter((_, i) => i !== tagAt);
    const notesAt = tail.findIndex(l => says.notes.test(l.trim()));
    const r = recipeOf({
      name,
      servings,
      source,
      tags,
      ingredients: rows
        .slice(iIng + 1, iSteps)
        .map(l => l.replace(BULLET, ""))
        .join("\n"),
      steps: tail
        .slice(0, notesAt >= 0 ? notesAt : undefined)
        .map(l => l.replace(BULLET, ""))
        .join("\n"),
      notes: notesAt >= 0 ? tail.slice(notesAt + 1).join("\n") : "",
    });
    return { items: [], recipes: r ? [r] : [] };
  }
  let lines = rows.map(l => l.trim()).filter(Boolean);
  // A recipe without headings: three or more measured lines, then sentences. The first plain line is its name.
  const firstStep = lines.findIndex(l => isSentence(l));
  if (lines.filter(isMeasured).length >= 3 && firstStep > 0) {
    const head = lines.slice(0, firstStep);
    const nameAt = head.findIndex(l => !isMeasured(l) && l.length <= 80);
    const name = nameAt >= 0 && nameAt < head.findIndex(isMeasured) ? head[nameAt] : "Recipe";
    const r = recipeOf({
      name,
      ingredients: head
        .filter((_, i) => i !== nameAt || name === "Recipe")
        .filter(l => !says.serves.test(l))
        .map(l => l.replace(BULLET, ""))
        .join("\n"),
      servings: head.map(l => l.match(says.serves)?.[1]).find(Boolean) ?? "",
      steps: lines
        .slice(firstStep)
        .map(l => l.replace(/^(?:step\s*)?\p{Nd}{1,2}(?:[.)]\s+|[．、）]\s*)|^[①-⑳]\s*/iu, ""))
        .join("\n"),
    });
    if (r) return { items: [], recipes: [r] };
  }
  // The comma of "1,5 kg" is no end of a thing.
  if (lines.length === 1 && /[,،、，]/.test(lines[0]))
    lines = lines[0]
      .split(/(?<!\d),|,(?!\d)|[،、，]/)
      .map(s => s.trim())
      .filter(Boolean);
  const marked = lines.filter(l => BULLET.test(l) || DONE.test(l)).length;
  const items: ImportItem[] = [];
  for (const l of lines) {
    const done = DONE.test(l),
      bulleted = done || BULLET.test(l);
    // When most lines carry a bullet or a box, a line without one is a title or an aisle heading.
    if (marked >= Math.max(2, lines.length / 2) && !bulleted) continue;
    if (/[:：]$/.test(l) && !bulleted) continue;
    const t = line(unmark(l), 160);
    if (t) items.push({ text: t, done });
  }
  return { items, recipes: [] };
}

// ---- CSV

/**
 * CSV rows, with quoted cells ("a, b" and "say ""hi"""). Tabs separate when the first line has more tabs than commas.
 */
export function csvRows(text: unknown): string[][] {
  const s = String(text ?? "").replace(/^﻿/, "");
  const first = s.split("\n")[0] ?? "";
  const sep =
    (first.match(/\t/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0)
      ? "\t"
      : first.includes(";") && !first.includes(",")
        ? ";"
        : ",";
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    q = false,
    some = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    // Past the most rows there may be they are only counted: all of a large file at once would fill a phone's memory.
    if (rows.length >= MAX_ROWS) {
      if (c === '"') q = !q;
      else if (!q && c === "\n") {
        if (some) over++;
        some = false;
      } else if (c! > " ") some = true;
      continue;
    }
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (some) over++;
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(Boolean));
}
/**
 * A CSV list: a header names the columns (item or name, quantity, unit, note, checked); without one, the first column.
 * Recipes, if it has a column of ingredients.
 */
export function readCsv(text: unknown): Imported {
  const rows = csvRows(text);
  if (!rows.length) return { items: [], recipes: [] };
  const found = Files.inRows(rows);
  if (found) return { items: [], recipes: kept(found) };
  const head = rows[0].map(h => h.toLowerCase());
  const col = (re: RegExp) => head.findIndex(h => re.test(h));
  const own = speech?.columns,
    named = (words: string, more?: string) => col(new RegExp(`^(?:${either(words, more)})$`, "iu"));
  const iName = named("item|items|name|title|product|ingredient|food|what", own?.item);
  const hasHead = iName >= 0;
  const iQty = named("qty|quantity|amount|count|number", own?.qty),
    iUnit = named("unit|units|measure", own?.unit),
    iNote = named("note|notes|details|comment|comments|description", own?.note),
    iDone = named("checked|done|completed|bought|purchased|crossed off", own?.done);
  const items: ImportItem[] = [];
  for (const r of hasHead ? rows.slice(1) : rows) {
    const name = line(r[hasHead ? iName : 0], 120);
    if (!name) continue;
    const qty = iQty >= 0 ? line(r[iQty], 12) : "",
      unit = iUnit >= 0 ? line(r[iUnit], 20) : "",
      note = iNote >= 0 ? line(r[iNote], 120) : "";
    const done = iDone >= 0 && /^(1|true|yes|y|x|✓|checked|done)$/i.test(r[iDone] ?? "");
    items.push({
      text: [(qty && qty !== "1") || unit ? `${qty || 1}${unit ? " " + unit : ""}` : "", name, note ? `(${note})` : ""]
        .filter(Boolean)
        .join(" "),
      done,
    });
  }
  return limited({ items, recipes: [] });
}

// ---- Paprika's export

/** What a Mac adds to a zip, and pictures: not worth unpacking. */
const WANTED = (name: string) =>
  !/(?:^|\/)(?:__MACOSX\/|\._|\.DS_Store)|\.(?:jpe?g|png|webp|gif|heic|heif|bmp|svg|ico|mp4|mov|ttf|woff2?)$/i.test(
    name,
  );
/** The files in a zip, as [name, bytes]: stored or deflated, each held to maxEach bytes unpacked. */
// Each file at most 30 MB unpacked, the whole archive at most 100 MB and 5000 files.
export function unzip(
  buf: Uint8Array,
  maxEach = 30 * 1024 * 1024,
  maxTotal = 100 * 1024 * 1024,
  maxFiles = 6000,
  /** Hears the name of each that was not unpacked: broken, too large, or no room left. */ missed: (
    name: string,
  ) => void = () => {},
): [string, Uint8Array][] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength),
    u16 = (at: number) => v.getUint16(at, true),
    u32 = (at: number) => v.getUint32(at, true);
  let total = 0;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("not a zip file");
  const count = u16(eocd + 10);
  let p = u32(eocd + 16);
  const out: [string, Uint8Array][] = [];
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (u32(p) !== 0x02014b50) break;
    const method = u16(p + 10),
      size = u32(p + 20),
      nameLen = u16(p + 28),
      extraLen = u16(p + 30),
      commentLen = u16(p + 32),
      local = u32(p + 42);
    const name = utf8(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!WANTED(name) || name.endsWith("/")) continue;
    if (out.length >= maxFiles || total >= maxTotal || local + 30 > buf.length || u32(local) !== 0x04034b50) {
      missed(name);
      continue;
    }
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = buf.subarray(start, start + size);
    const room = Math.min(maxEach, maxTotal - total);
    try {
      const b = method === 0 ? data.subarray(0, room) : method === 8 ? swell(new Inflate(), data, room) : null;
      if (!b || (method === 0 && data.length > room)) missed(name);
      else {
        out.push([name, b]);
        total += b.length;
      }
    } catch {
      missed(name);
    }
  }
  return out;
}
const gunzip = (b: Uint8Array, room: Room) => {
  const out = swell(new Gunzip(), b, Math.min(30 * MB, room.all));
  room.all -= out.length;
  return out;
};
const PAPRIKA = /\.paprikarecipe$/i;
/** Paprika's export: a zip of .paprikarecipe files, each a gzipped recipe; or one .paprikarecipe file. */
export function readPaprika(buf: Uint8Array, files?: [string, Uint8Array][], room = roomy()): Imported {
  const recipes: ImportRecipe[] = [];
  let skipped = 0;
  const one = (b: Uint8Array) => {
    try {
      const r = fromPaprika(JSON.parse(utf8(gunzip(b, room))));
      if (r) add(recipes, r);
      else skipped++;
    } catch {
      skipped++;
    }
  };
  if (buf[0] === 0x1f && buf[1] === 0x8b) one(buf);
  else
    for (const [name, b] of files ??
      unzip(buf, undefined, room.left, undefined, n => {
        if (PAPRIKA.test(n)) skipped++;
      }))
      if (PAPRIKA.test(name)) one(b);
  return { items: [], recipes, skipped };
}

// ---- files

/** A JPEG, PNG or WebP picture, by its first bytes. */
export const fileIsImage = (b: Uint8Array) =>
  (b[0] === 0xff && b[1] === 0xd8) ||
  latin(b, 0, 8) === "\x89PNG\r\n\x1a\n" ||
  (latin(b, 0, 4) === "RIFF" && latin(b, 8, 12) === "WEBP");

const PACKED = /\.(?:zip|melarecipes|paprikarecipes|mcb|fdxz|rtk|mz2)$/i,
  ONE_RECIPE = /\.(?:melarecipe|crumb)$/i;
// The kinds of file an app puts in a zip, best first. The first kind with recipes in it is taken: some zips hold the
// same recipes twice.
const IN_ZIP = [
  /\.(?:json|pestle|melarecipe|crumb)$/i,
  PACKED,
  /\.(?:xml|fdx|mx2|grmt)$/i,
  /\.html?$/i,
  /\.(?:csv|tsv)$/i,
  /\.(?:md|markdown|ya?ml|cook|txt|mmf|mm|mxp)$/i,
];
/**
 * A zip: Paprika's, another app's, or one with a zip for each recipe (Tandoor's). room: how much may still be unpacked,
 * all of them together.
 */
function readZip(buf: Uint8Array, room: Room, depth: number): Imported {
  const lost: string[] = [],
    files = unzip(buf, undefined, room.left, undefined, n => lost.push(n));
  for (const [, b] of files) room.left -= b.length;
  const paprika = files.filter(([n]) => PAPRIKA.test(n)),
    tables = files.filter(([n]) => /\.dsv$/i.test(n));
  if (paprika.length) {
    const r = readPaprika(buf, paprika, room);
    return { ...r, skipped: (r.skipped ?? 0) + lost.filter(n => PAPRIKA.test(n)).length };
  }
  if (tables.length)
    return {
      items: [],
      recipes: kept(Files.cookn(new Map(tables.map(([n, b]) => [n.replace(/^.*\/|\.dsv$/gi, ""), textOf(b)])))),
    };
  for (const kind of IN_ZIP) {
    const recipes: ImportRecipe[] = [];
    let skipped = lost.filter(n => kind.test(n)).length;
    for (const [n, b] of files) {
      if (!kind.test(n) || (kind === PACKED && (depth > 1 || room.left <= 0))) continue;
      try {
        const r = fileIn(b, n.replace(/^.*\//, ""), room, depth + 1);
        add(recipes, ...r.recipes);
        skipped += (r.skipped ?? 0) + (!r.recipes.length && ONE_RECIPE.test(n) ? 1 : 0);
      } catch {
        skipped++;
      }
    }
    if (recipes.length || skipped) return { items: [], recipes, skipped };
  }
  return { items: [], recipes: [] };
}

/** A file, by its name and contents. Pictures are not read here: they go to the model (readScreenshot). */
export function readFile(buf: Uint8Array, name = "", device: readonly string[] = []): Imported {
  languages = device;
  return whole(() => fileIn(buf, name, roomy(), 0));
}
function fileIn(buf: Uint8Array, name: string, room: Room, depth: number): Imported {
  const ext =
      String(name)
        .toLowerCase()
        .match(/\.([a-z0-9]+)$/)?.[1] ?? "",
    none = (note?: string): Imported => ({ items: [], recipes: [], note });
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3) return readZip(buf, room, depth);
  if ((buf[0] === 0x1f && buf[1] === 0x8b) || ext.startsWith("paprika")) return readPaprika(buf, undefined, room);
  if (latin(buf, 0, 5) === "%PDF-") return none("Can't read PDFs. Use a screenshot instead.");
  const wide = (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);
  if (!wide && buf.subarray(0, 4096).includes(0))
    return none("Can't read this type of file. Try another export format.");
  const text = textOf(buf).replace(/^\uFEFF/, "");
  if (ext === "json" || /^\s*[[{]/.test(text)) {
    try {
      return readJson(JSON.parse(text));
    } catch {
      if (ext === "json") return none("Couldn't read that file.");
    }
  }
  if (ext === "html" || ext === "htm" || /^\s*<!doctype html/i.test(text) || /<html[\s>]/i.test(text.slice(0, 2000)))
    return { items: [], recipes: recipesInHtml(text) };
  if (/^\s*<[?!a-z]/i.test(text)) return { items: [], recipes: kept(Files.inXml(text)) };
  if (ext === "csv" || ext === "tsv") return readCsv(text);
  const known = inKnownText(text, ext, name);
  return known.length ? { items: [], recipes: known } : textIn(text);
}
/** JSON: recipes if any are in it, else a list (an array of names, or objects with a name or title). */
export function readJson(data: Json): Imported {
  const recipes = recipesInJson(data);
  if (recipes.length) return { items: [], recipes };
  const arr: Json[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.list)
        ? data.list
        : [];
  const items = arr
    .map((x): ImportItem | null =>
      typeof x === "string"
        ? { text: line(x, 160), done: false }
        : x && typeof x === "object"
          ? {
              text: line(
                [x.quantity ?? x.qty ?? "", x.name ?? x.title ?? x.item ?? "", x.note ? `(${x.note})` : ""]
                  .filter(v => v !== "")
                  .join(" "),
                160,
              ),
              done: !!(x.checked ?? x.done ?? x.completed),
            }
          : null,
    )
    .filter((x): x is ImportItem => !!x?.text);
  return limited({ items, recipes: [] });
}

// ---- the server's model (gateway/imports.ts, readScreenshot)

/** The model's answer as an import. Exported for tests. */
export function fromModel(out: Json): Imported {
  if (out?.kind === "recipe") {
    const r = recipeOf({
      name: out.recipe?.name || "Recipe",
      servings: out.recipe?.servings,
      ingredients: (out.recipe?.ingredients ?? []).join("\n"),
      steps: (out.recipe?.steps ?? []).join("\n"),
      notes: out.recipe?.notes,
      source: "Screenshot",
    });
    return { items: [], recipes: r ? [r] : [] };
  }
  if (out?.kind === "list")
    return {
      items: (out.items ?? [])
        .map((t: unknown): ImportItem => ({ text: line(t, 160), done: false }))
        .filter((x: ImportItem) => x.text)
        .slice(0, MAX_ITEMS),
      recipes: [],
    };
  return { items: [], recipes: [], note: "No list or recipe found." };
}
