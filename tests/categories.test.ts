// A recipe's categories (shared/categories.ts), and what imports and exports make of them.
import { categoriesIn, categoriesOf, categoryLine, categoryName, recategorized } from "../shared/categories.ts";
import { readFile, recipesInHtml } from "../shared/import-read.ts";
import { changed, merge, newCategories } from "../web/src/merge.ts";
import { toPaprika, toSchema, toText } from "../web/src/exports.ts";
import { readText } from "../shared/import-read.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const same = (name: string, a: unknown, b: unknown) =>
  check(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a));

same("a line is taken apart, each name once", categoriesOf(" Dinner, quick,Quick ,, Soups & Stews"), [
  "Dinner",
  "quick",
  "Soups & Stews",
]);
same(
  "a line holds whole names only, as many as fit",
  categoryLine(["a".repeat(200), "b".repeat(150), "c".repeat(50)]),
  `${"a".repeat(200)}, ${"c".repeat(50)}`,
);
same(
  "a comma inside a name becomes &",
  [categoryName("Soups, Stews"), categoryName(" , Quick ,"), categoryName("   ")],
  ["Soups & Stews", "Quick", ""],
);
const box = [{ tags: "Dinner, Quick" }, { tags: "dinner" }, { tags: "Dinner, Éclairs, Appetizers" }, { tags: "" }];
same("all in use, from A, with how many have each, under the commoner spelling", categoriesIn(box), [
  { name: "Appetizers", count: 1 },
  { name: "Dinner", count: 3 },
  { name: "Éclairs", count: 1 },
  { name: "Quick", count: 1 },
]);
same(
  "renamed in its place, in any spelling",
  recategorized("Lunch, dinner, Quick", "Dinner", "Supper"),
  "Lunch, Supper, Quick",
);
same(
  "renamed to one the recipe has already, it is there once",
  recategorized("Desert, Dessert", "Desert", "Dessert"),
  "Dessert",
);
same("only the capitals changed", recategorized("dinner", "dinner", "Dinner"), "Dinner");
same("deleted", [recategorized("Lunch, Dinner", "Dinner", ""), recategorized("Dinner", "Dinner", "")], ["Lunch", ""]);
same("a recipe without it is left alone", recategorized("Lunch", "Dinner", "Supper"), null);
const crowded = categoryLine(Array.from({ length: 30 }, (_, i) => `Cat ${i}`).concat("x".repeat(60)));
same(
  "no room for the longer name: left as it was, and nothing is lost",
  recategorized(
    categoryLine([crowded, "z".repeat(300 - crowded.length - 2)]),
    "Cat 1",
    "A much longer name than before",
  ),
  null,
);

const paprika = (o: object) =>
  readFile(Buffer.from(JSON.stringify({ name: "Stew", ingredients: "1 leek", directions: "Cook.", ...o })), "x.json")
    .recipes[0]!;
same(
  "Paprika's categories come in, a comma in one does not split it",
  paprika({ categories: ["Dinner", "Soups, Stews", 5, "dinner"] }).tags,
  "Dinner, Soups & Stews",
);
same(
  "more than there is room for: no name is cut in half",
  categoriesOf(paprika({ categories: Array.from({ length: 40 }, (_, i) => `Category ${i}`) }).tags).every(c =>
    /^Category \d+$/.test(c),
  ),
  true,
);
const page = {
  "@type": "Recipe",
  name: "Pie",
  recipeIngredient: ["1 apple"],
  recipeInstructions: "Bake.",
  recipeCategory: ["Dessert"],
  recipeCuisine: "American",
  keywords: "easy pie, best pie ever, pie for beginners",
};
same(
  "a web page's keywords are left out, its category is not",
  recipesInHtml(`<script type="application/ld+json">${JSON.stringify(page)}</script>`)[0]?.tags,
  "Dessert",
);
same(
  "a recipe file's keywords stay: the app's own export has them there",
  readFile(Buffer.from(JSON.stringify(page)), "x.json").recipes[0]?.tags,
  "Dessert, American, easy pie, best pie ever, pie for beginners",
);
same(
  "Mealie's categories, which have a name each",
  readFile(
    Buffer.from(
      JSON.stringify({ ...page, recipeCuisine: undefined, keywords: undefined, recipeCategory: [{ name: "Pies" }] }),
    ),
    "x.json",
  ).recipes[0]?.tags,
  "Pies",
);

const r = {
  uid: "a",
  name: "Stew",
  source: "",
  servings: "4",
  ingredients: "1 leek",
  steps: "Cook.",
  notes: "",
  tags: "Dinner, Soups & Stews",
  at: 1,
  addedBy: "Ann",
  addedAt: 1,
};
same(
  "out to every format and back",
  [
    readFile(Buffer.from(JSON.stringify(toPaprika(r))), "x.json"),
    readFile(Buffer.from(JSON.stringify(toSchema(r))), "x.json"),
    readText(toText(r)),
    readText(toText(r).replace("Categories:", "Tags:")),
  ].map(x => x.recipes[0]?.tags),
  Array(4).fill(r.tags),
);
same("what only the file has", newCategories({ tags: "dinner" }, { tags: "Dinner, Quick" }), ["Quick"]);
check(
  "a merge takes them along, and with none new changes nothing",
  merge(r, { ...r, tags: "dinner, Quick" }).tags === "Dinner, Soups & Stews, Quick" &&
    !changed(r, merge(r, { ...r, tags: "dinner" })),
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
