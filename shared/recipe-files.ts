// The files other recipe apps save (compatibility with most of them, without naming them in the app). Each reader turns
// one shape into Found: a recipe's fields as the file has them, which shared/import-read.ts cleans and holds to size.
// Character codes (&amp;) are left as they are here, since that cleaning turns them back, once.
//
// By shape, with the apps that save it:
//   JSON     Mela, Crouton, Pestle, RecetteTek; Mealie's old exports and its backup's tables
//   XML      Cookmate (My CookBook), MasterCook (.mx2), Living Cookbook (.fdx), Gourmet (.grmt)
//   HTML     Recipe Keeper, Copy Me That, Paprika's web pages, and any page marked up with schema.org microdata
//   text     Meal-Master, MasterCook (.mxp), Cooklang, and front matter or YAML (Chowdown, CookBook Manager)
//   tables   CSV with an ingredients column (Plan to Eat, My Recipe Box), Cook'n (.dsv files in a zip)
// The names, columns and fields come from each app's samples in open-source importers (Mealie, Tandoor, RecipeSage,
// Gourmet), read on 2026-12-23.

type Json = any;
export type Found = {
  name?: unknown;
  source?: unknown;
  servings?: unknown;
  ingredients?: unknown;
  steps?: unknown;
  notes?: unknown;
  tags?: string[];
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const list = (v: Json): Json[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const serves = (n: unknown) => (Number(n) > 0 ? `${amount(n)} serving${Number(n) === 1 ? "" : "s"}` : str(n));
const joined = (...parts: unknown[]) => parts.map(str).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
const paragraphs = (...parts: unknown[]) => parts.map(str).filter(Boolean).join("\n");
/** Category names, given as text ("Dinner; Quick"), a list of names, or a list of objects with one. */
export const names = (v: Json, split = /[;,]/): string[] =>
  typeof v === "string"
    ? v
        .split(split)
        .map(s => s.trim())
        .filter(Boolean)
    : Array.isArray(v)
      ? v.map(x => str(x?.name ?? x?.title ?? x)).filter(Boolean)
      : [];

// ---- JSON

const inOrder = (v: Json): Json[] =>
  list(v)
    .filter(x => x && typeof x === "object")
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
const CROUTON_UNITS: Record<string, string> = {
  item: "",
  teaspoon: "tsp",
  tablespoon: "tbsp",
  cup: "cup",
  mills: "ml",
  grams: "g",
  kgs: "kg",
  pound: "lb",
  ounce: "oz",
  litres: "l",
  deciliter: "dl",
  pinches: "pinch",
};
export const isCrouton = (v: Json) => Array.isArray(v?.steps) && v.steps.some((s: Json) => typeof s?.step === "string");
export function fromCrouton(v: Json): Found {
  return {
    name: v.name,
    source: v.webLink || v.sourceName,
    servings: serves(v.serves),
    tags: names(v.tags),
    ingredients: inOrder(v.ingredients)
      .map(i => {
        const kind = str(i.quantity?.quantityType).toLowerCase(),
          name = str(i.ingredient?.name);
        if (kind === "section") return name && `${name.replace(/:$/, "")}:`;
        return joined(
          Number(i.quantity?.amount) > 0 ? amount(i.quantity.amount) : "",
          CROUTON_UNITS[kind] ?? kind,
          name,
        );
      })
      .join("\n"),
    steps: inOrder(v.steps)
      .map(s => (s.isSection ? `${str(s.step).replace(/:$/, "")}:` : str(s.step)))
      .join("\n"),
    notes: paragraphs(v.notes, nutrition(v.neutritionalInfo ?? v.nutritionalInfo)),
  };
}
const nutrition = (v: unknown) =>
  str(v) &&
  `Nutrition: ${str(v)
    .replace(/\*\*/g, "")
    .replace(/\s*\n\s*/g, ", ")}`;
const FRACTIONS: [number, string][] = [
  [1 / 8, "1/8"],
  [1 / 4, "1/4"],
  [1 / 3, "1/3"],
  [3 / 8, "3/8"],
  [1 / 2, "1/2"],
  [5 / 8, "5/8"],
  [2 / 3, "2/3"],
  [3 / 4, "3/4"],
  [7 / 8, "7/8"],
];
/** 0.5 as a cook writes it. */
export function amount(v: unknown): string {
  const n = Number(v),
    whole = Math.floor(n),
    rest = n - whole;
  if (!Number.isFinite(n)) return str(v);
  if (rest < 0.005) return String(whole);
  const f = FRACTIONS.find(([x]) => Math.abs(x - rest) < 0.006)?.[1];
  return f ? (whole ? `${whole} ${f}` : f) : String(Math.round(n * 100) / 100);
}

/**
 * Title, ingredients and instructions, each in one text: Mela (Markdown headings and links in it), RecetteTek, and
 * others alike.
 */
export const isPlain = (v: Json) =>
  typeof (v?.title ?? v?.name) === "string" && typeof v.ingredients === "string" && typeof v.instructions === "string";
export function fromPlain(v: Json): Found {
  const md = (s: unknown) =>
    str(s)
      .replace(/^[ \t]*#+[ \t]*(.+?):?[ \t]*$/gm, "$1:")
      .replace(/\[([^\]\n]{1,300})\]\((?:[^()\n]{1,2000})\)/g, "$1")
      .replace(/\*\*([^*\n]+)\*\*/g, "$1");
  return {
    name: v.title ?? v.name,
    source: v.link || v.url || v.source,
    servings: v.yield ?? v.quantity ?? v.servings,
    ingredients: md(v.ingredients),
    steps: md(v.instructions),
    notes: paragraphs(md(v.text ?? v.description), md(v.notes), nutrition(v.nutrition)),
    tags: [...names(v.categories), ...names(v.tags), ...names(v.keywords)],
  };
}

/** Mealie before version 1 wrote its names_like_this. */
export const camel = (v: Json): Json =>
  "recipe_ingredient" in v || "recipe_instructions" in v
    ? {
        ...v,
        recipeIngredient: v.recipe_ingredient,
        recipeInstructions: v.recipe_instructions,
        recipeYield: v.recipe_yield,
        recipeCategory: v.recipe_category,
        orgURL: v.org_url,
      }
    : v;
/** Mealie's backup: the tables of its database, in one file. */
export const isTables = (v: Json) =>
  Array.isArray(v?.recipes) && Array.isArray(v.recipes_ingredients) && Array.isArray(v.recipe_instructions);
export function fromTables(v: Json): Json[] {
  const by = (rows: Json, key: string) => {
    const m = new Map<string, Json[]>();
    for (const r of list(rows)) {
      const k = String(r?.[key]),
        at = m.get(k);
      if (at) at.push(r);
      else m.set(k, [r]);
    }
    return m;
  };
  const one = (rows: Json) => new Map<string, Json>(list(rows).map(r => [String(r?.id), r]));
  const position = (rows: Json[] = []) =>
    [...rows].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const ingredients = by(v.recipes_ingredients, "recipe_id"),
    steps = by(v.recipe_instructions, "recipe_id"),
    notes = by(v.notes, "recipe_id"),
    inCategory = by(v.recipes_to_categories, "recipe_id"),
    inTag = by(v.recipes_to_tags, "recipe_id"),
    categories = one(v.categories),
    tags = one(v.tags),
    units = one(v.ingredient_units),
    foods = one(v.ingredient_foods);
  return v.recipes
    .filter((r: Json) => r && typeof r === "object")
    .map((r: Json) => {
      const id = String(r.id);
      return {
        name: r.name,
        orgURL: r.org_url,
        recipeYield: r.recipe_yield || serves(r.recipe_servings),
        recipeIngredient: position(ingredients.get(id)).map(i => ({
          ...i,
          originalText: i.original_text,
          unit: units.get(String(i.unit_id)),
          food: foods.get(String(i.food_id)),
        })),
        recipeInstructions: position(steps.get(id)),
        notes: notes.get(id) ?? [],
        recipeCategory: (inCategory.get(id) ?? []).map(x => categories.get(String(x.category_id))),
        tags: (inTag.get(id) ?? []).map(x => tags.get(String(x.tag_id))),
      };
    });
}

// ---- XML and HTML

/** One element. Its words keep their character codes. */
export type Mark = { tag: string; at: Record<string, string>; kids: (Mark | string)[] };
const VOID = new Set([
  "br",
  "img",
  "meta",
  "hr",
  "input",
  "link",
  "source",
  "wbr",
  "col",
  "area",
  "base",
  "embed",
  "param",
  "track",
]);
const BREAKS = new Set([
  "br",
  "p",
  "li",
  "div",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "table",
  "section",
]);
const CLOSES: Record<string, Set<string>> = {
  li: new Set(["li"]),
  p: new Set(["p"]),
  tr: new Set(["tr", "td", "th"]),
  td: new Set(["td", "th"]),
  th: new Set(["td", "th"]),
  option: new Set(["option"]),
};
const DEEPEST = 120;
/**
 * XML or HTML as a tree, forgiving: MasterCook's .mx2 isn't valid XML, and web pages leave tags open. One pass from
 * start to end, whatever the file holds, and nothing in it is fetched or run. In a page (html), <br> and the like stand
 * alone, and a new <li> ends the one before.
 */
export function marks(text: string, html = false): Mark {
  const root: Mark = { tag: "", at: {}, kids: [] },
    stack = [root],
    len = text.length;
  const put = (s: string) => {
    if (s) stack[stack.length - 1]!.kids.push(s);
  };
  // Where a mark next is, or the end. Once one isn't there any more, it isn't looked for again.
  const gone = new Set<string>(),
    next = (s: string, from: number) => {
      if (gone.has(s)) return -1;
      const i = text.indexOf(s, from);
      if (i < 0) gone.add(s);
      return i;
    };
  let i = 0;
  while (i < len) {
    const lt = next("<", i);
    if (lt < 0) {
      put(text.slice(i));
      break;
    }
    const c = text.charCodeAt(lt + 1) | 32,
      letter = c >= 97 && c <= 122,
      mark = text[lt + 1];
    if (!letter && mark !== "/" && mark !== "!" && mark !== "?") {
      put(text.slice(i, lt + 1));
      i = lt + 1;
      continue;
    } // "bake < 10 min"
    put(text.slice(i, lt));
    if (text.startsWith("<!--", lt)) {
      const e = next("-->", lt + 4);
      i = e < 0 ? len : e + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const e = next("]]>", lt + 9),
        s = text.slice(lt + 9, e < 0 ? len : e);
      put(s);
      i = e < 0 ? len : e + 3;
      continue;
    }
    if (mark === "!" || mark === "?") {
      const e = next(">", lt);
      i = e < 0 ? len : e + 1;
      continue;
    }
    if (mark === "/") {
      const e = next(">", lt),
        tag = text
          .slice(lt + 2, e < 0 ? len : e)
          .trim()
          .toLowerCase();
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k]!.tag === tag) {
          stack.length = k;
          break;
        }
      i = e < 0 ? len : e + 1;
      continue;
    }
    // A tag: its name, then its attributes up to the > that isn't inside quotes.
    let p = lt + 1;
    while (p < len && !/[\s/>]/.test(text[p]!)) p++;
    const tag = text.slice(lt + 1, p).toLowerCase(),
      at: Record<string, string> = {};
    let alone = false;
    while (p < len && text[p] !== ">") {
      if (/[\s/]/.test(text[p]!)) {
        alone = text[p] === "/";
        p++;
        continue;
      }
      alone = false;
      const from = p;
      while (p < len && !/[\s=>/]/.test(text[p]!)) p++;
      const key = text.slice(from, p).toLowerCase();
      let q = p;
      while (q < len && /\s/.test(text[q]!)) q++;
      let value = "";
      if (text[q] === "=") {
        q++;
        while (q < len && /\s/.test(text[q]!)) q++;
        const quote = text[q] === '"' || text[q] === "'" ? text[q]! : "",
          e = quote ? next(quote, q + 1) : -1;
        if (quote && e >= 0) {
          value = text.slice(q + 1, e);
          p = e + 1;
        } else {
          const s = q;
          while (q < len && !/[\s>]/.test(text[q]!)) q++;
          value = text.slice(s, q);
          p = Math.max(q, p + 1);
        }
      } else if (p === from) p++;
      if (key && Object.keys(at).length < 60) at[key] = value;
    }
    i = p + 1;
    if (html && CLOSES[tag]) while (stack.length > 1 && CLOSES[tag]!.has(stack[stack.length - 1]!.tag)) stack.pop();
    const el: Mark = { tag, at, kids: [] };
    stack[stack.length - 1]!.kids.push(el);
    if (html && (tag === "script" || tag === "style")) {
      const end = text.slice(i, i + 5_000_000).search(new RegExp(`</${tag}`, "i"));
      i = end < 0 ? len : i + end;
      continue;
    }
    if (!alone && !(html && VOID.has(tag)) && stack.length < DEEPEST) stack.push(el);
  }
  return root;
}
/** Every element that fits, in the order of the page; what is inside one that fits isn't looked at again. */
function all(m: Mark, fits: (m: Mark) => boolean, out: Mark[] = []): Mark[] {
  for (const k of m.kids)
    if (typeof k !== "string") {
      if (fits(k)) out.push(k);
      else all(k, fits, out);
    }
  return out;
}
const tagged = (m: Mark, ...tags: string[]) => all(m, k => tags.includes(k.tag));
/** An element's words. A list item, a paragraph or a <br> is a line of its own. */
function words(m: Mark | undefined): string {
  if (!m) return "";
  let out = "";
  for (const k of m.kids)
    out +=
      typeof k === "string"
        ? k.replace(/\s+/g, " ")
        : k.tag === "script" || k.tag === "style"
          ? ""
          : BREAKS.has(k.tag)
            ? `\n${words(k)}\n`
            : words(k);
  return out;
}
/** An element's words with the line breaks they have in the file. */
const written = (m: Mark | undefined): string =>
  m
    ? m.kids
        .map(k => (typeof k === "string" ? k : BREAKS.has(k.tag) ? `\n${written(k)}\n` : written(k)))
        .join("")
        .trim()
    : "";
const tidy = (s: string) => s.replace(/[ \t]*\n\s*/g, "\n").trim();
const text1 = (m: Mark, ...tags: string[]) => {
  for (const t of tags) {
    const w = tidy(words(tagged(m, t)[0]));
    if (w) return w;
  }
  return "";
};

/** The recipes in an XML file, by the names its elements have. */
export function inXml(text: string): Found[] {
  const root = marks(text),
    masterCook = tagged(root, "rcpe");
  if (masterCook.length)
    return masterCook.map(r => ({
      name: r.at.name,
      servings: serves(tagged(r, "serv")[0]?.at.qty) || text1(r, "yield"),
      source: text1(r, "srce") || r.at.author,
      tags: tagged(r, "catt").map(c => tidy(words(c))),
      ingredients: tagged(r, "ingr")
        .map(i => {
          if (i.at.code === "S") return `${str(i.at.name).replace(/^[-=* ]+|[-=*: ]+$/g, "")}:`;
          const prep = tidy(words(tagged(i, "iprp")[0]));
          return joined(i.at.qty, i.at.unit, i.at.name) + (prep ? `, ${prep}` : "");
        })
        .join("\n"),
      steps: tagged(r, "dirt")
        .map(d => tidy(words(d)))
        .join("\n"),
      notes: paragraphs(text1(r, "desc"), text1(r, "note")),
    }));
  return tagged(root, "recipe").map(r => {
    const a = r.at;
    // Living Cookbook: everything short is an attribute.
    if (a.name && tagged(r, "recipeingredient").length)
      return {
        name: a.name,
        source: a.webpage || a.source,
        servings: serves(a.servings) || a.yield,
        tags: names(a.recipetypes),
        ingredients: tagged(r, "recipeingredient")
          .map(i =>
            /^(y|true|1)/i.test(i.at.heading ?? "")
              ? `${str(i.at.ingredient).replace(/:$/, "")}:`
              : joined(i.at.quantity, i.at.unit, i.at.ingredient),
          )
          .join("\n"),
        steps: tagged(r, "proceduretext").map(written).join("\n"),
        notes: paragraphs(a.comments, ...tagged(r, "recipeauthornote", "recipetip").map(written)),
      };
    // Gourmet: an amount, a unit and an item in each ingredient.
    if (tagged(r, "ingredient-list").length)
      return {
        name: text1(r, "title"),
        source: text1(r, "link", "source"),
        servings: text1(r, "yields", "servings"),
        tags: names(text1(r, "category")),
        ingredients: all(tagged(r, "ingredient-list")[0]!, k => k.tag === "groupname" || k.tag === "ingredient")
          .map(i =>
            i.tag === "groupname"
              ? `${tidy(words(i))}:`
              : joined(text1(i, "amount"), text1(i, "unit"), text1(i, "item")),
          )
          .join("\n"),
        steps: written(tagged(r, "instructions")[0]),
        notes: written(tagged(r, "modifications")[0]),
      };
    // Cookmate: a line in each <li>, or plain lines.
    const lines = (...tags: string[]) =>
      tags
        .map(t => tagged(r, t)[0])
        .filter(m => m)
        .map(m =>
          tagged(m!, "li").length
            ? tagged(m!, "li")
                .map(l => tidy(words(l)))
                .join("\n")
            : written(m),
        )
        .join("\n");
    const single = tagged(r, "ingredient");
    return {
      name: text1(r, "title", "name"),
      source: text1(r, "url", "source"),
      servings: text1(r, "quantity", "yield", "servings"),
      tags: tagged(r, "category", "tag")
        .map(c => tidy(words(c)))
        .filter(Boolean),
      ingredients:
        single.length > 1
          ? single.map(i => tidy(words(i))).join("\n")
          : single.length
            ? lines("ingredient")
            : lines("ingredients"),
      steps: lines("recipetext", "directions", "instructions"),
      notes: lines("description", "comments", "notes"),
    };
  });
}

/** The recipes in a web page that has them in its markup: itemprop names (schema.org), or Copy Me That's own ids. */
export function inHtml(text: string): Found[] {
  if (!/itemprop|id\s*=\s*["']?recipeIngredients/i.test(text)) return [];
  const root = marks(text, true);
  const typed = all(root, m => /schema\.org\/Recipe\b/i.test(m.at.itemtype ?? ""));
  return (
    typed.length
      ? typed
      : all(root, m => m.tag === "div" && /(?:^|\s)(?:recipe-details|recipe)(?:\s|$)/i.test(m.at.class ?? ""))
  ).map(box => {
    const id = (...ids: string[]) =>
      all(box, m => ids.includes(m.at.id ?? "") || (m.at.class ?? "").split(/\s+/).some(c => ids.includes(c)));
    if (id("recipeIngredients").length)
      return {
        name: tidy(words(id("name")[0])),
        source: id("original_link")[0]?.at.href,
        servings: tidy(words(id("recipeYield")[0])),
        tags: id("recipeCategory").map(m => tidy(words(m))),
        ingredients: tagged(id("recipeIngredients")[0]!, "li")
          .map(m => {
            const w = tidy(words(m));
            return w && /subheader/.test(m.at.class ?? "") ? `${w.replace(/:$/, "")}:` : w;
          })
          .join("\n"),
        steps: id("recipeInstructions")
          .map(m =>
            tagged(m, "li")
              .map(l => tidy(words(l)))
              .join("\n"),
          )
          .join("\n"),
        notes: paragraphs(tidy(words(id("description")[0])), ...id("recipeNote").map(m => tidy(words(m)))),
      };
    const prop = (...props: string[]) => all(box, m => (m.at.itemprop ?? "").split(/\s+/).some(p => props.includes(p)));
    const said = (m: Mark | undefined) => (m ? (m.tag === "meta" ? str(m.at.content) : tidy(words(m))) : ""),
      first = (...props: string[]) => {
        for (const p of props) for (const m of prop(p)) if (said(m)) return said(m);
        return "";
      };
    const links = [...prop("recipeSource"), ...prop("url"), ...prop("source")]
      .flatMap(m => (m.at.href ? [m] : tagged(m, "a")))
      .map(m => str(m.at.href))
      .filter(h => /^https?:/i.test(h));
    return {
      name: first("name"),
      source: links[0] || first("recipeSource", "author"),
      servings: first("recipeYield"),
      tags: [...prop("recipeCourse"), ...prop("recipeCategory")].flatMap(m => names(said(m))),
      ingredients: prop("recipeIngredient", "recipeIngredients", "ingredients").map(said).join("\n"),
      steps: prop("recipeInstructions", "recipeDirections").map(said).join("\n"),
      notes: prop("recipeNotes", "comment").map(said).join("\n"),
    };
  });
}

// ---- text

const UNITS_MM: Record<string, string> = {
  x: "",
  sm: "small",
  md: "medium",
  lg: "large",
  cn: "can",
  pk: "package",
  pn: "pinch",
  dr: "drop",
  ds: "dash",
  ct: "carton",
  bn: "bunch",
  sl: "slice",
  ea: "",
  t: "tsp",
  ts: "tsp",
  tb: "tbsp",
  T: "tbsp",
  fl: "fl oz",
  c: "cup",
  pt: "pint",
  qt: "quart",
  ga: "gallon",
  oz: "oz",
  lb: "lb",
  ml: "ml",
  cb: "cc",
  cl: "cl",
  dl: "dl",
  l: "l",
  mg: "mg",
  cg: "cg",
  dg: "dg",
  g: "g",
  kg: "kg",
};
export const isMealMaster = (text: string) => /^(?:MMMMM|-----).*Meal-Master/im.test(text);
/**
 * Meal-Master: amounts, two-letter units and names in fixed columns, one or two columns to the page, and a - in the
 * name's place where one goes on.
 */
export function mealMaster(text: string): Found[] {
  const out: Found[] = [];
  for (const part of text
    .replace(/\r\n?/g, "\n")
    .split(/^(?:MMMMM|-----).*Meal-Master.*$/im)
    .slice(1)) {
    const rows = part.split("\n"),
      end = rows.findIndex(l => /^(?:MMMMM|-----)-*\s*$/.test(l)),
      body = end < 0 ? rows : rows.slice(0, end);
    const head = (re: RegExp) => {
      for (const l of body.slice(0, 15)) {
        const m = l.match(re);
        if (m) return m[1]!.trim();
      }
      return "";
    };
    const after = Math.max(
        ...body.slice(0, 15).map((l, i) => (/^\s*(?:Title|Categories|Yield|Servings):/i.test(l) ? i : -1)),
      ),
      rest = body.slice(after + 1).map(l => l.slice(0, 400));
    const ingredients: string[] = [],
      steps: string[] = [];
    let block: { left: string[]; right: string[] } | null = null,
      para = "",
      cooking = false;
    const cell = (s: string) => {
      const qty = s.slice(0, 7).trim(),
        unit = s.slice(8, 10).trim(),
        name = s.slice(11).trim();
      return name &&
        /^(?:\d[\d ./-]*)?$/.test(qty) &&
        s[7] === " " &&
        s[10] === " " &&
        (!unit || UNITS_MM[unit] !== undefined)
        ? { qty, unit: UNITS_MM[unit] ?? "", name }
        : null;
    };
    const flush = () => {
      if (!block) return;
      for (const s of [...block.left, ...block.right]) {
        const c = cell(s)!;
        if (/^-/.test(c.name) && !c.qty && ingredients.length)
          ingredients[ingredients.length - 1] += ` ${c.name.replace(/^-+\s*/, "")}`;
        else ingredients.push(joined(c.qty, c.unit, c.name));
      }
      block = null;
    };
    const paragraph = () => {
      if (para) steps.push(para);
      para = "";
    };
    for (const l of rest) {
      const title = l.match(/^(?:MMMMM|-----)-*([^-].*?)-*\s*$/)?.[1];
      if (title) {
        flush();
        if (cooking) {
          paragraph();
          steps.push(`${title.trim()}:`);
        } else ingredients.push(`${title.trim()}:`);
        continue;
      }
      const left = l.slice(0, 41).trimEnd(),
        right = l.slice(41),
        a = !cooking && cell(left),
        b = !cooking && right.trim() ? cell(right) : null;
      if (a && (b || !right.trim())) {
        (block ??= { left: [], right: [] }).left.push(left);
        if (b) block.right.push(right);
        continue;
      }
      if (!cooking && !left.trim() && b) {
        (block ??= { left: [], right: [] }).right.push(right);
        continue;
      }
      const one = !cooking && cell(l);
      if (one) {
        (block ??= { left: [], right: [] }).left.push(l);
        continue;
      }
      if (!l.trim()) {
        paragraph();
        continue;
      }
      flush();
      cooking = true;
      if (/^\s*:/.test(l)) paragraph();
      para = joined(para, l.replace(/^\s*:/, ""));
    }
    flush();
    paragraph();
    // A heading that came last among the ingredients belongs to the first of the steps.
    if (/:$/.test(ingredients[ingredients.length - 1] ?? "") && steps.length) steps.unshift(ingredients.pop()!);
    out.push({
      name: head(/^\s*Title:\s*(.+)$/i),
      tags: names(head(/^\s*Categories:\s*(.+)$/i)).filter(t => !/^none$/i.test(t)),
      servings: head(/^\s*(?:Yield|Servings):\s*(.+)$/i).replace(/^\d+$/, serves),
      ingredients: ingredients.join("\n"),
      steps: steps.join("\n"),
    });
  }
  return out;
}

export const isMasterCook = (text: string) => /^\s*\*\s*Exported\s+from\s+MasterCook/im.test(text);
/**
 * MasterCook's text export: a table of Amount, Measure and Ingredient under a line of dashes, then the directions, then
 * NOTES.
 */
export function masterCook(text: string): Found[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/^\s*\*\s*Exported\s+from\s+MasterCook.*$/im)
    .slice(1)
    .map(part => {
      const rows = part.split("\n"),
        under = rows.findIndex(l => /^\s*-{3,}\s+-{3,}\s+-{3,}/.test(l)),
        top = rows.slice(0, Math.max(0, under)),
        name = top.find(l => l.trim()) ?? "";
      const said = (re: RegExp) => top.join("\n").match(re)?.[1]?.trim() ?? "";
      const cols = [...(rows[under] ?? "").matchAll(/-+/g)].map(m => m.index!),
        c2 = cols[1] ?? 10,
        c3 = cols[2] ?? 24;
      let blank = rows.findIndex((l, i) => i > under && !l.trim());
      if (blank < 0) blank = rows.length;
      const ingredients: string[] = [];
      if (under >= 0)
        for (const l of rows.slice(under + 1, blank)) {
          const qty = l.slice(0, c2).trim(),
            unit = l.slice(c2, c3).trim(),
            what = l
              .slice(c3)
              .trim()
              .replace(/\s+--\s+/, ", ");
          if (!qty && !unit && /^\s{8,}/.test(l) && /^[a-z(]/.test(what) && ingredients.length)
            ingredients[ingredients.length - 1] += ` ${what}`;
          else ingredients.push(joined(qty, unit, what));
        }
      const rest = rows.slice(blank).filter(l => !/^\s*(?:- ){5,}-?\s*$/.test(l)),
        noteAt = rest.findIndex(l => /^\s*NOTES?\s*:/i.test(l)),
        para = (ls: string[]) =>
          ls
            .join("\n")
            .split(/\n\s*\n/)
            .map(p => p.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join("\n");
      const categories = said(/^\s*Categories\s*:([^\n]*(?:\n\s{12,}[^\n:]+)*)/im);
      return {
        name,
        source: said(/^\s*Recipe By\s*:[ \t]*([^\n]*)/im),
        servings: serves(said(/Serving Size\s*:\s*(\d+)/i)),
        tags: categories
          .split(/\s{2,}|\n/)
          .map(s => s.trim())
          .filter(Boolean),
        ingredients: ingredients.join("\n"),
        steps: para(noteAt < 0 ? rest : rest.slice(0, noteAt)),
        notes: noteAt < 0 ? "" : para(rest.slice(noteAt)).replace(/^NOTES?\s*:\s*/i, ""),
      };
    });
}

/** Simple YAML: names with a value, a list, or lines of text under them. Enough for the head of a recipe file. */
export function yaml(text: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {},
    clean = (s: string) => {
      const t = s.trim();
      return /^(["']).*\1$/.test(t) && t.length > 1 ? t.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'") : t;
    };
  let key = "",
    block = false;
  for (const l of text.split("\n")) {
    const m = l.match(/^([A-Za-z][\w .-]{0,40}?)\s*:(?:\s+(.*)|)$/);
    if (m) {
      key = m[1]!.toLowerCase().replace(/[ -]/g, "_");
      const v = (m[2] ?? "").trim();
      block = /^[|>][+-]?\d*$/.test(v);
      out[key] = block ? "" : /^\[.*\]$/.test(v) ? v.slice(1, -1).split(",").map(clean).filter(Boolean) : clean(v);
      continue;
    }
    if (!key || !l.trim() || /^\s*#/.test(l)) continue;
    const item = !block && l.match(/^\s*-\s+(.*)$/),
      had = out[key]!;
    if (item) out[key] = [...(Array.isArray(had) ? had : had ? [had] : []), clean(item[1]!)];
    else if (Array.isArray(had)) {
      if (had.length) had[had.length - 1] = joined(had[had.length - 1], l);
    } else out[key] = had ? `${had}\n${l.trim()}` : l.trim();
  }
  return out;
}
/** A recipe with its parts in YAML, by itself or as the head of a Markdown file. */
export function inYaml(text: string): Found | null {
  const t = text.replace(/\r\n?/g, "\n"),
    head = t.match(/^\s*---\n([\s\S]*?)\n(?:---|\.\.\.)\s*(?:\n([\s\S]*))?$/),
    y = yaml(head ? head[1]! : t);
  const get = (...keys: string[]) => keys.map(k => y[k]).find(v => v && v.length),
    flat = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join("\n") : (v ?? ""));
  const ingredients = get("ingredients"),
    steps = get("directions", "instructions", "method", "steps");
  if (!ingredients || !steps) return null;
  return {
    name: get("title", "name"),
    source: flat(get("source_url", "url", "link", "source")),
    servings: flat(get("servings", "serves", "yield", "yields")),
    tags: [...names(get("category", "categories") ?? ""), ...names(get("tags") ?? "")],
    ingredients: flat(ingredients),
    steps: flat(steps),
    notes: paragraphs(flat(get("notes")), head?.[2]),
  };
}

export const isCooklang = (text: string) => /@[^@#~{}\n]{1,80}\{[^{}\n]*%[^{}\n]*\}/.test(text);
/**
 * Cooklang: ingredients marked inside the steps, @flour{2%cups}. The same one twice is two lines, as the amounts are.
 */
export function cooklang(text: string, file = ""): Found {
  const t = text.replace(/\r\n?/g, "\n"),
    head = t.match(/^\s*---\n([\s\S]*?)\n---\s*\n/),
    y = head ? yaml(head[1]!) : {},
    ingredients: string[] = [],
    notes: string[] = [],
    seen = new Set<string>();
  let body = (head ? t.slice(head[0].length) : t)
    .split("[-")
    .map((s, i, parts) => {
      if (!i) return s;
      const e = s.indexOf("-]");
      return e >= 0 ? s.slice(e + 2) : parts.length < 50 ? `[-${s}` : "";
    })
    .join("")
    .replace(/(^|\s)--.*$/gm, "$1")
    .replace(/^>>\s*([^:\n]+):\s*(.*)$/gm, (_, k: string, v: string) => {
      y[k.trim().toLowerCase()] = v.trim();
      return "";
    });
  body = body.replace(/^>\s?(.*)$/gm, (_, n: string) => {
    notes.push(n);
    return "";
  });
  const steps = body.split(/\n\s*\n/).flatMap(p => {
    const section = p.trim().match(/^=+\s*([^=\n]*?)\s*=*\s*(?:\n|$)/),
      rest = section ? p.trim().slice(section[0].length) : p,
      title = section?.[1] ? [`${section[1]}:`] : [];
    if (title.length) ingredients.push(title[0]!);
    const said = rest
      .replace(
        /([@#~])([?&]?)(?:([^@#~{}\n]{0,80})\{([^{}\n]*)\}|([\p{L}\d][\p{L}\p{M}\d'’-]*))(?:\(([^()\n]*)\))?/gu,
        (
          whole,
          sign: string,
          optional: string,
          long: string | undefined,
          inside: string | undefined,
          short: string | undefined,
          prep: string | undefined,
        ) => {
          const name = (long ?? short ?? "").trim().replace(/^.*\//, ""),
            [qty = "", unit = ""] = (inside ?? "")
              .replace(/^=/, "")
              .split("%")
              .map(s => s.trim());
          if (sign === "~") return joined(qty, unit) || name;
          if (!name) return whole;
          if (sign === "#") return name;
          const line = `${joined(qty, unit, name)}${prep ? `, ${prep}` : ""}${optional === "?" ? " (optional)" : ""}`;
          if (qty || !seen.has(name.toLowerCase())) ingredients.push(line);
          seen.add(name.toLowerCase());
          return name;
        },
      )
      .replace(/\\\n/g, "\n")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean)
      .join(" ");
    return [...title, ...(said ? [said] : [])];
  });
  const get = (...keys: string[]) => keys.map(k => y[k]).find(v => v && v.length);
  return {
    name: get("title", "name") || file.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, ""),
    source: get("source", "url", "link", "source.url"),
    servings: get("servings", "serves", "yield"),
    tags: [...names(get("course", "category") ?? ""), ...names(get("tags") ?? "")],
    ingredients: ingredients.join("\n"),
    steps: steps.join("\n"),
    notes: paragraphs(get("description", "introduction"), notes.join("\n")),
  };
}

// ---- tables

/** Rows under a header that names the parts of a recipe; null when the header doesn't. */
export function inRows(rows: string[][]): Found[] | null {
  const head = (rows[0] ?? []).map(h =>
      h
        .toLowerCase()
        .trim()
        .replace(/[\s_-]+/g, " "),
    ),
    col = (...n: string[]) => {
      for (const x of n) {
        const i = head.indexOf(x);
        if (i >= 0) return i;
      }
      return -1;
    };
  const name = col("title", "name", "recipe name", "recipe", "recipe title"),
    ing = col("ingredients", "ingredient list", "recipe ingredients"),
    step = col("directions", "instructions", "steps", "method", "preparation");
  if (name < 0 || ing < 0) return null;
  const at = (r: string[], ...n: string[]) => {
    for (const x of n) {
      const v = r[col(x)];
      if (v) return v;
    }
    return "";
  };
  // Plan to Eat writes a heading as ", Dough", and one item as "2 itm Eggs, beaten".
  const lines = (s: string) =>
    s
      .split(/\r?\n/)
      .map(l =>
        /^\s*,\s*\S/.test(l)
          ? `${l.replace(/^\s*,\s*/, "").replace(/:$/, "")}:`
          : l.replace(/^(\s*[\d/ .]+)itm\s/, "$1"),
      )
      .join("\n");
  return rows.slice(1).map(r => ({
    name: r[name],
    ingredients: lines(r[ing] ?? ""),
    steps: r[step] ?? "",
    servings: at(r, "servings", "yield", "recipe yield", "serves", "quantity"),
    source: at(r, "url", "source url", "link", "source"),
    notes: paragraphs(at(r, "description"), at(r, "notes", "note", "comments")),
    tags: ["categories", "category", "course", "courses", "tags", "labels", "keywords"].flatMap(k => names(at(r, k))),
  }));
}

/** Cook'n: a table to a file, its cells and rows kept apart by marks of its own. */
export function cookn(files: Map<string, string>): Found[] {
  const table = (n: string) => {
    const rows = (files.get(n) ?? "").split("!@#%^&*()").map(r => r.split("||||")),
      head = (rows[0] ?? []).map(h => h.trim());
    return rows
      .slice(1)
      .map(r => Object.fromEntries(head.map((h, i) => [h, r[i] === "[null]" ? "" : (r[i] ?? "").trim()])));
  };
  const by = (n: string) => new Map(table(n).map(r => [r.ID ?? "", r])),
    about = by("temp_recipe_desc"),
    chapters = by("temp_chapter_desc"),
    units = by("temp_unit"),
    foods = by("temp_food"),
    lines = new Map<string, Record<string, string>[]>();
  for (const i of table("temp_ingredient")) {
    const k = i.PARENT_ID ?? "",
      had = lines.get(k);
    if (had) had.push(i);
    else lines.set(k, [i]);
  }
  return table("temp_recipe")
    .filter(r => r.ID)
    .map(r => {
      const d = about.get(r.ID!);
      return {
        name: d?.TITLE,
        servings: Number(r.SERVES) > 0 ? serves(r.SERVES) : r.YIELD,
        notes: d?.DESCRIPTION,
        tags: [chapters.get(d?.PARENT ?? "")?.TITLE ?? ""].filter(Boolean),
        ingredients: (lines.get(r.ID!) ?? [])
          .sort((a, b) => Number(a.DISPLAY_ORDER) - Number(b.DISPLAY_ORDER))
          .map(i => {
            const u = units.get(i.AMOUNT_UNIT ?? ""),
              many = Number(i.AMOUNT_QTY) > 1;
            return joined(
              i.AMOUNT_QTY_STRING === "0" ? "" : i.AMOUNT_QTY_STRING,
              many ? u?.PLURAL_NAME || u?.NAME : u?.NAME,
              i.PRE_QUALIFIER,
              foods.get(i.INGREDIENT_FOOD_ID ?? "")?.NAME,
              i.POST_QUALIFIER,
            ).replace(/ ,/g, ",");
          })
          .join("\n"),
        steps: str(r.INSTRUCTIONS)
          .replace(/^Instructions\s+/i, "")
          .replace(/\s+(?=\d{1,2}\.\s+[A-Z])/g, "\n"),
      };
    });
}
