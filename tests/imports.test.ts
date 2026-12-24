// Reading imports (gateway/imports.ts): text, CSV, JSON, HTML, Paprika's export, links and the model's answer.
// Run: npx tsx tests/imports.test.ts
import zlib from "node:zlib";
import {
  splitIngredients,
  readText,
  readCsv,
  readJson,
  readFile,
  readPaprika,
  recipesInHtml,
  readLink,
  fromModel,
  isPrivate,
  plain,
} from "../gateway/imports.ts";

let passed = 0,
  failed = 0;
const check = (what: string, ok: boolean, info = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${info && !ok ? `  (${info})` : ""}`);
  ok ? passed++ : failed++;
};
const texts = (r: { items: { text: string }[] }) => r.items.map(i => i.text);

// Lists pasted from other apps
const anylist = readText("Groceries\n\nProduce\n• Bananas\n• 2 lb apples\nDairy\n• Milk (whole)\n☑ Eggs\n");
check(
  "a bulleted list keeps its items and drops its title and aisle headings",
  JSON.stringify(texts(anylist)) === JSON.stringify(["Bananas", "2 lb apples", "Milk (whole)", "Eggs"]),
  JSON.stringify(anylist.items),
);
check(
  "…a ticked item is marked done",
  anylist.items.find(i => i.text === "Eggs")?.done === true && anylist.items[0].done === false,
);
check(
  "checkbox lists ([ ] and [x]) from notes apps",
  JSON.stringify(readText("- [ ] milk\n- [x] bread\n- [ ] 3 cans beans").items) ===
    JSON.stringify([
      { text: "milk", done: false },
      { text: "bread", done: true },
      { text: "3 cans beans", done: false },
    ]),
);
check(
  "plain lines, one item each",
  JSON.stringify(texts(readText("milk\neggs\n\nbread"))) === JSON.stringify(["milk", "eggs", "bread"]),
);
check(
  "one line with commas is a list",
  JSON.stringify(texts(readText("milk, eggs, bread"))) === JSON.stringify(["milk", "eggs", "bread"]),
);
check(
  "numbered lists lose their numbers",
  JSON.stringify(texts(readText("1. milk\n2) eggs"))) === JSON.stringify(["milk", "eggs"]),
);

// A recipe pasted as text
const pasted = readText(
  "Weeknight Chili\nServes 6\n\nIngredients\n- 1 lb ground beef\n- 1 onion, diced\n\nDirections\n1. Brown the beef.\n2. Add the onion.\n\nNotes\nBetter the next day.",
);
const chili = pasted.recipes[0];
check(
  "pasted recipe text becomes a recipe",
  !!chili && chili.name === "Weeknight Chili" && chili.servings === "6" && pasted.items.length === 0,
  JSON.stringify(pasted),
);
check(
  "…with its ingredients, steps and notes, bullets and numbers off",
  chili?.ingredients === "1 lb ground beef\n1 onion, diced" &&
    chili?.steps === "Brown the beef.\nAdd the onion." &&
    chili?.notes === "Better the next day.",
  JSON.stringify(chili),
);

// CSV
check(
  "CSV with a header: name, quantity, unit, note",
  JSON.stringify(texts(readCsv('Item,Quantity,Unit,Notes\nChicken,2,lb,thighs\nMilk,1,,\n"Salt, kosher",,,'))) ===
    JSON.stringify(["2 lb Chicken (thighs)", "Milk", "Salt, kosher"]),
  JSON.stringify(readCsv('Item,Quantity,Unit,Notes\nChicken,2,lb,thighs\nMilk,1,,\n"Salt, kosher",,,').items),
);
check(
  "CSV without a header uses the first column",
  JSON.stringify(texts(readCsv("milk,dairy\neggs,dairy"))) === JSON.stringify(["milk", "eggs"]),
);
check(
  "…a checked column marks done",
  readCsv("name,checked\nmilk,true\neggs,false")
    .items.map(i => i.done)
    .join() === "true,false",
);

// JSON
const ld = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebPage" },
    {
      "@type": ["Recipe"],
      name: "Pancakes &amp; Syrup",
      recipeYield: ["4", "4 servings"],
      recipeIngredient: ["1 &frac12; cups flour", "2 eggs"],
      recipeInstructions: [
        { "@type": "HowToSection", name: "Batter", itemListElement: [{ "@type": "HowToStep", text: "Mix." }] },
        { "@type": "HowToStep", text: "<p>Cook.</p>" },
      ],
      recipeCategory: "Breakfast",
      url: "https://example.com/pancakes",
    },
  ],
};
const pj = readJson(ld).recipes[0];
check(
  "schema.org JSON: name, servings, ingredients, sections and steps",
  pj?.name === "Pancakes & Syrup" &&
    pj?.servings === "4 servings" &&
    pj?.ingredients === "1 ½ cups flour\n2 eggs" &&
    pj?.steps === "Batter:\nMix.\nCook." &&
    pj?.tags === "Breakfast" &&
    pj?.source === "https://example.com/pancakes",
  JSON.stringify(pj),
);
const mealie = readJson([
  {
    name: "Soup",
    recipeIngredient: [{ note: "", display: "2 cups stock", food: { name: "stock" } }],
    recipeInstructions: [{ text: "Simmer." }],
  },
]).recipes[0];
check(
  "Mealie's export (ingredient objects)",
  mealie?.ingredients === "2 cups stock" && mealie?.steps === "Simmer.",
  JSON.stringify(mealie),
);
const tandoor = readJson({
  name: "Salad",
  steps: [
    {
      instruction: "Toss.",
      ingredients: [{ amount: 2, unit: { name: "cups" }, food: { name: "lettuce" }, note: "torn" }],
    },
  ],
}).recipes[0];
check(
  "Tandoor's export (steps with ingredients)",
  tandoor?.ingredients === "2 cups lettuce (torn)" && tandoor?.steps === "Toss.",
  JSON.stringify(tandoor),
);
check(
  "a JSON list of names or objects",
  JSON.stringify(texts(readJson(["milk", { name: "eggs", quantity: 12 }, { title: "bread", checked: true }]))) ===
    JSON.stringify(["milk", "12 eggs", "bread"]),
);

// HTML
const page = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head></html>`;
check("a saved recipe page's recipe data", recipesInHtml(page)[0]?.name === "Pancakes & Syrup");
check("…also read as an .html file", readFile(Buffer.from(page), "pancakes.html").recipes.length === 1);

// Paprika
const paprika = (r: object) => zlib.gzipSync(Buffer.from(JSON.stringify(r)));
function zip(files: [string, Buffer][]) {
  const locals: Buffer[] = [],
    centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const comp = zlib.deflateRawSync(data),
      n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, comp);
    centrals.push(ch, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrals),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const exportFile = zip([
  [
    "Tacos.paprikarecipe",
    paprika({
      name: "Tacos",
      ingredients: "1 lb beef\n8 tortillas",
      directions: "Cook beef.\nFill tortillas.",
      servings: "4",
      source_url: "https://example.com/tacos",
      categories: ["Dinner", "Quick"],
      photo_data: "AAAA",
    }),
  ],
  ["Broken.paprikarecipe", Buffer.from("not gzip")],
]);
const pr = readFile(exportFile, "My Recipes.paprikarecipes");
check(
  "Paprika's .paprikarecipes export",
  pr.recipes.length === 1 &&
    pr.recipes[0].name === "Tacos" &&
    pr.recipes[0].ingredients === "1 lb beef\n8 tortillas" &&
    pr.recipes[0].tags === "Dinner, Quick" &&
    pr.recipes[0].source === "https://example.com/tacos",
  JSON.stringify(pr),
);
check("…a broken recipe inside is counted and skipped", pr.skipped === 1);
check(
  "a single .paprikarecipe file",
  readPaprika(paprika({ name: "Rice", ingredients: "1 cup rice", directions: "Boil." })).recipes[0]?.name === "Rice",
);
check("a PDF says it can't be read yet", /PDF/.test(readFile(Buffer.from("%PDF-1.7 ..."), "x.pdf").note ?? ""));
check(
  "a text file is read like pasted text",
  JSON.stringify(texts(readFile(Buffer.from("milk\neggs"), "list.txt"))) === JSON.stringify(["milk", "eggs"]),
);

// Links
const linked = await readLink("https://example.com/r", async () => page);
check(
  "a recipe link reads the page's recipe",
  linked.recipes[0]?.name === "Pancakes & Syrup" && linked.recipes[0]?.source === "https://example.com/pancakes",
);
check(
  "…a page without one says so",
  /no recipe/.test((await readLink("https://example.com/x", async () => "<html></html>")).note ?? ""),
);
check("…an http link is refused", /https/.test((await readLink("http://example.com/r", async () => page)).note ?? ""));
check(
  "home network and server addresses are private",
  [
    "127.0.0.1",
    "10.1.2.3",
    "192.168.4.40",
    "172.20.0.1",
    "169.254.1.1",
    "::1",
    "fd00::1",
    "::ffff:192.168.1.1",
    "100.100.1.1",
  ].every(isPrivate) && !["93.184.216.34", "2606:4700::1111"].some(isPrivate),
);

// The model's answer
check(
  "a screenshot of a list",
  JSON.stringify(texts(fromModel({ kind: "list", items: ["milk", " 2 lb apples "], recipe: {} }))) ===
    JSON.stringify(["milk", "2 lb apples"]),
);
const shot = fromModel({
  kind: "recipe",
  items: [],
  recipe: { name: "Bread", servings: "1 loaf", ingredients: ["3 cups flour"], steps: ["Knead."], notes: "" },
}).recipes[0];
check(
  "a screenshot of a recipe",
  shot?.name === "Bread" && shot?.source === "Screenshot" && shot?.ingredients === "3 cups flour",
);
check("a picture of neither says so", !!fromModel({ kind: "neither", items: [], recipe: {} }).note);
check("character codes and tags become text", plain("a &amp; b<br>c &#39;d&#39;") === "a & b\nc 'd'");

console.log(`${passed} passed, ${failed} failed`);
// Recipes without exact headings (a recipe import came in as a shopping list)
{
  const r = readText(
    "Weeknight Chili\nServes 6\n2 lb ground beef\n1 large onion, diced\n2 cans kidney beans\n2 tbsp chili powder\nBrown the beef and onion in a large pot.\nAdd the beans and chili powder, then simmer for 30 minutes.",
  );
  check("measured lines and sentences read as a recipe", r.recipes.length === 1 && r.items.length === 0);
  check(
    "…with its name, servings, ingredients and steps",
    r.recipes[0]?.name === "Weeknight Chili" &&
      r.recipes[0]?.servings === "6" &&
      r.recipes[0]?.ingredients.split("\n").length === 4 &&
      r.recipes[0]?.steps.split("\n").length === 2,
  );
  const h = readText("Pancakes\nIngredients (makes 8)\n1 cup flour\n1 egg\nMethod:\nWhisk and fry.");
  check(
    "a heading that says a little more still counts",
    h.recipes[0]?.name === "Pancakes" && h.recipes[0]?.ingredients === "1 cup flour\n1 egg",
  );
  const list = readText("milk\n2 lb chicken\neggs\n3 cans tomatoes\n1 lb butter\nbread");
  check("a shopping list with amounts stays a list", list.recipes.length === 0 && list.items.length === 6);
}
// The same file imported again makes whole what an earlier import cut
{
  const { mended } = await import("../web/src/repair.ts");
  const step = `Whisk it well. ${"Then stir for a while, and wait. ".repeat(20)}Serve.`,
    box = { ingredients: "1 leek\n2 cups water", steps: `Chop, my way.\n${step.slice(0, 400).trim()}`, notes: "Ours" };
  const m = mended(box, { ingredients: "1 leek\n2 cups water", steps: `Chop.\n${step}`, notes: "" });
  check(
    "a step cut short gets its end, and what was changed by hand stays",
    m?.steps === `Chop, my way.\n${step}` && m.notes === "Ours" && m.ingredients === box.ingredients,
    JSON.stringify(m)?.slice(0, 200),
  );
  check(
    "…a recipe that is whole is left alone",
    mended({ ...box, steps: step }, { ingredients: "1 leek", steps: step, notes: "" }) === null,
  );
  const block =
      "Ingredients: -2 onions, sliced -5 garlic cloves -1 cup of cream or oat milk, warm -8 oz (225g) noodles",
    b = mended(
      { ingredients: block, steps: "Cook.", notes: "" },
      {
        ingredients: "2 onions, sliced\n5 garlic cloves\n1 cup of cream or oat milk, warm\n8 oz (225g) noodles",
        steps: "Cook.",
        notes: "",
      },
    );
  check(
    "…and a block of ingredients becomes a list",
    b?.ingredients.split("\n").length === 4 && b.steps === "Cook.",
    JSON.stringify(b),
  );
}

// Ingredients that came as one block, and long steps
const split = (t: string) => splitIngredients(t).join("|");
check(
  "a block with dashes comes apart",
  split(
    "Ingredients: -2 onions, thinly sliced -5 garlic cloves, minced -1 cup of cream or oat milk, warm -1/2 cup fresh cheese, grated -8 oz (225g) noodles -Seasonings (1 tsp each): paprika, salt, pepper",
  ) ===
    "2 onions, thinly sliced|5 garlic cloves, minced|1 cup of cream or oat milk, warm|1/2 cup fresh cheese, grated|8 oz (225g) noodles|Seasonings (1 tsp each): paprika, salt, pepper",
  split(
    "Ingredients: -2 onions, thinly sliced -5 garlic cloves, minced -1 cup of cream or oat milk, warm -1/2 cup fresh cheese, grated -8 oz (225g) noodles -Seasonings (1 tsp each): paprika, salt, pepper",
  ),
);
const run =
  "Ingredients: 1 ½ lb ground turkey 1 packet (1 oz) chili seasoning ½ cup water 1 can (10.5 oz) low salt tomato soup 1 ¼ cups milk 1 can (10 oz) diced peppers, drained 8 oz cheddar, shredded or diced 2 to 3 cups rice, uncooked";
check(
  "…and one with nothing between them but the amounts",
  split(run) ===
    "1 ½ lb ground turkey|1 packet (1 oz) chili seasoning|½ cup water|1 can (10.5 oz) low salt tomato soup|1 ¼ cups milk|1 can (10 oz) diced peppers, drained|8 oz cheddar, shredded or diced|2 to 3 cups rice, uncooked",
  split(run),
);
check(
  "…or commas",
  split(
    "1 tablespoon ginger, 1 1/2 tablespoons brown sugar, 1 tablespoon mustard powder, 2 teaspoons sea salt, and 2 teaspoons dried thyme",
  ) ===
    "1 tablespoon ginger|1 1/2 tablespoons brown sugar|1 tablespoon mustard powder|2 teaspoons sea salt|2 teaspoons dried thyme",
  split(
    "1 tablespoon ginger, 1 1/2 tablespoons brown sugar, 1 tablespoon mustard powder, 2 teaspoons sea salt, and 2 teaspoons dried thyme",
  ),
);
for (const t of [
  "3 cups heavy cream (720g), chilled and divided into 1 cup and 2 cups, plus a little more for serving it at the table later",
  "2 -3 Tbsp milk - start with 2, add more if needed",
  "2½ to 3 teaspoons loose leaf black tea or 1¼ to 1½ teaspoon powder (dust), depending on the brand. You can use more or less depending on the kind.",
  "1 cup plus 2 tbsp 160g all-purpose flour",
])
  check(`one ingredient stays whole: ${t.slice(0, 40)}…`, split(t) === t, split(t));
const long = `Whisk it. ${"Then stir for a while, and wait. ".repeat(60)}Serve.`;
check(
  "a long step keeps its end",
  readFile(
    Buffer.from(JSON.stringify({ name: "Slow soup", ingredients: "1 leek", directions: long })),
    "x.json",
  ).recipes[0]?.steps.endsWith("Serve."),
);

process.exit(failed ? 1 : 0);
