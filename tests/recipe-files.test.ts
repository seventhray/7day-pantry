// The files other recipe apps save (shared/recipe-files.ts), through the importer. Each sample is made here in the
// shape of the app's real one. Run: npx tsx tests/recipe-files.test.ts
import zlib from "node:zlib";
import { readFile, readText, readJson, recipesInHtml, type ImportRecipe } from "../shared/import-read.ts";
import { MAX_ITEMS, MAX_RECIPES } from "../shared/import-limits.ts";
import { linkOf } from "../shared/links.ts";
import { marks, amount, yaml } from "../shared/recipe-files.ts";

let passed = 0,
  failed = 0;
const check = (what: string, ok: boolean, info: unknown = "") => {
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${what}${info && !ok ? `  (${typeof info === "string" ? info : JSON.stringify(info)})` : ""}`,
  );
  ok ? passed++ : failed++;
};
const file = (body: string | Uint8Array, name = "") =>
  readFile(typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body), name);
/** The first recipe has these parts, and there are this many. */
const reads = (
  what: string,
  r: { recipes: ImportRecipe[]; items: unknown[] },
  want: Partial<ImportRecipe>,
  count = 1,
) => {
  const got = r.recipes[0],
    off = Object.entries(want).filter(([k, v]) => got?.[k as keyof ImportRecipe] !== v);
  check(what, r.recipes.length === count && r.items.length === 0 && off.length === 0, {
    count: r.recipes.length,
    items: r.items.length,
    got: Object.fromEntries(off.map(([k]) => [k, got?.[k as keyof ImportRecipe]])),
  });
};
function zip(files: [string, string | Buffer][]) {
  const locals: Buffer[] = [],
    centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, body] of files) {
    const data = Buffer.from(body as string),
      comp = zlib.deflateRawSync(data),
      n = Buffer.from(name),
      lh = Buffer.alloc(30),
      ch = Buffer.alloc(46);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26);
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

// ---- JSON
const mela = {
  id: "x",
  title: "Cucumber Salad",
  categories: ["Salads", "Quick, easy"],
  link: "https://example.com/salad",
  yield: "2 people",
  ingredients: "# Dressing\n1 tbsp sugar\n[2 tsp vinegar](https://example.com/v)",
  instructions: "Slice **thin**.\nToss.",
  text: "Cool and fresh.",
  notes: "",
  nutrition: "**Calories** 95",
  images: ["aGk="],
  favorite: false,
};
const salad = {
  name: "Cucumber Salad",
  source: "https://example.com/salad",
  servings: "2 people",
  tags: "Salads, Quick & easy",
  ingredients: "Dressing:\n1 tbsp sugar\n2 tsp vinegar",
  steps: "Slice thin.\nToss.",
  notes: "Cool and fresh.\nNutrition: Calories 95",
};
reads("Mela: one recipe", file(JSON.stringify(mela), "salad.melarecipe"), salad);
reads(
  "…a collection, which is a zip",
  file(
    zip([
      ["a.melarecipe", JSON.stringify(mela)],
      ["b.melarecipe", JSON.stringify({ ...mela, title: "Two" })],
    ]),
    "all.melarecipes",
  ),
  salad,
  2,
);
reads(
  "…and a zip inside a zip",
  file(zip([["all.melarecipes", zip([["a.melarecipe", JSON.stringify(mela)]])]]), "Mela.zip"),
  salad,
);
check(
  "…one that can't be read is counted",
  file(
    zip([
      ["a.melarecipe", JSON.stringify(mela)],
      ["b.melarecipe", "{"],
    ]),
    "all.melarecipes",
  ).skipped === 1,
);
const crouton = {
  name: "Noodles",
  serves: 2,
  webLink: "https://example.com/n",
  tags: [{ name: "Dinner" }],
  duration: 5,
  notes: "Good cold.",
  neutritionalInfo: "",
  ingredients: [
    { order: 2, quantity: { amount: 0.5, quantityType: "TEASPOON" }, ingredient: { name: "Chili oil" } },
    { order: 0, quantity: { quantityType: "SECTION" }, ingredient: { name: "Sauce" } },
    { order: 1, quantity: { amount: 225, quantityType: "GRAMS" }, ingredient: { name: "Cucumber" } },
    { order: 3, quantity: { amount: 2, quantityType: "ITEM" }, ingredient: { name: "Eggs" } },
    { order: 4, ingredient: { name: "Salt" } },
  ],
  steps: [
    { order: 1, step: "Serve." },
    { order: 0, step: "Mix." },
  ],
};
reads("Crouton: amounts, units, sections, in order", file(JSON.stringify(crouton), "Noodles.crumb"), {
  name: "Noodles",
  servings: "2 servings",
  source: "https://example.com/n",
  tags: "Dinner",
  ingredients: "Sauce:\n225 g Cucumber\n1/2 tsp Chili oil\n2 Eggs\nSalt",
  steps: "Mix.\nServe.",
  notes: "Good cold.",
});
reads("…its export of all", file(zip([["Noodles.crumb", JSON.stringify(crouton)]]), "Crouton Export.zip"), {
  name: "Noodles",
});
reads(
  "Pestle",
  file(
    JSON.stringify([
      {
        name: "Rice",
        source: "https://example.com/r",
        recipeYield: "4",
        recipeCategory: ["Side"],
        recipeIngredient: [{ text: "1 cup rice", quantity: 1, unit: "cup", name: "rice" }],
        recipeInstructions: [{ "@type": "HowToStep", text: "Boil." }],
      },
    ]),
    "12-23-2026.pestle",
  ),
  {
    name: "Rice",
    source: "https://example.com/r",
    servings: "4",
    tags: "Side",
    ingredients: "1 cup rice",
    steps: "Boil.",
  },
);
reads(
  "RecetteTek",
  file(
    zip([
      [
        "recipes.json",
        JSON.stringify([
          {
            title: "Tarte",
            description: "",
            instructions: "Cuire.",
            ingredients: "3 pommes\n1 pâte",
            url: "https://example.com/t",
            quantity: "6",
            keywords: "Dessert;Four",
            categories: [],
          },
        ]),
      ],
      ["a.jpg", "x"],
    ]),
    "export.rtk",
  ),
  {
    name: "Tarte",
    source: "https://example.com/t",
    servings: "6",
    tags: "Dessert, Four",
    ingredients: "3 pommes\n1 pâte",
    steps: "Cuire.",
  },
);
const oldMealie = {
  name: "Stew",
  recipe_yield: "4 serving(s)",
  org_url: "https://example.com/s",
  recipe_category: ["Dinner"],
  tags: ["Beef"],
  recipe_ingredient: [
    { title: null, note: "1/4 cup flour", unit: null, food: null, disable_amount: true, quantity: 1 },
  ],
  recipe_instructions: [{ title: "", text: "Simmer." }],
  notes: [{ title: "", text: "Freezes." }],
};
reads(
  "Mealie before version 1, as it zips its recipes",
  file(
    zip([
      ["__MACOSX/m/._stew.json", "junk"],
      ["m/recipes/stew/stew.json", JSON.stringify(oldMealie)],
    ]),
    "mealie.zip",
  ),
  {
    name: "Stew",
    source: "https://example.com/s",
    servings: "4 serving(s)",
    tags: "Dinner, Beef",
    ingredients: "1/4 cup flour",
    steps: "Simmer.",
    notes: "Freezes.",
  },
);
const tables = {
  recipes: [{ id: "r1", name: "Soup", org_url: "", recipe_yield: "", recipe_servings: 4 }],
  recipes_ingredients: [
    { recipe_id: "r1", position: 1, quantity: 0.25, unit_id: "u", food_id: "f", note: "hot", title: "" },
    { recipe_id: "r1", position: 0, quantity: 1, note: "salt to taste", title: "Base" },
  ],
  recipe_instructions: [{ recipe_id: "r1", position: 0, title: "", text: "Boil." }],
  notes: [],
  recipes_to_categories: [{ recipe_id: "r1", category_id: "c" }],
  categories: [{ id: "c", name: "Soups, stews" }],
  recipes_to_tags: [],
  tags: [],
  ingredient_units: [{ id: "u", name: "cup" }],
  ingredient_foods: [{ id: "f", name: "stock" }],
};
reads(
  "…and its backup since",
  file(
    zip([
      ["database.json", JSON.stringify(tables)],
      ["templates/x.md", "# x"],
    ]),
    "mealie_backup.zip",
  ),
  {
    name: "Soup",
    servings: "4 servings",
    tags: "Soups & stews",
    ingredients: "Base:\nsalt to taste\n1/4 cup stock (hot)",
    steps: "Boil.",
  },
);
const tandoor = {
  name: "Chili",
  servings: 6,
  servings_text: "bowls",
  source_url: null,
  keywords: [{ name: "American" }],
  description: "",
  steps: [
    {
      name: "",
      instruction: "Cook.",
      ingredients: [
        { is_header: true, note: "Meat" },
        { amount: 1.5, unit: { name: "cup" }, food: { name: "beer" }, note: "", is_header: false },
      ],
    },
  ],
};
reads(
  "Tandoor: a zip for each recipe, in a zip",
  file(
    zip([
      [
        "1.zip",
        zip([
          ["recipe.json", JSON.stringify(tandoor)],
          ["image.jpeg", "x"],
        ]),
      ],
      ["2.zip", zip([["recipe.json", JSON.stringify(tandoor)]])],
    ]),
    "export.zip",
  ),
  { name: "Chili", servings: "6 bowls", tags: "American", ingredients: "Meat:\n1 1/2 cup beer", steps: "Cook." },
  2,
);
check(
  "a web page's own JSON is read as before",
  recipesInHtml(
    `<script type="application/ld+json">{"@type":"Recipe","name":"A","keywords":"x,y","recipeIngredient":["1 egg"],"recipeInstructions":"Boil."}</script>`,
  )[0]?.tags === "",
);
check("a list in JSON is still a list", readJson({ items: [{ title: "Milk" }, { title: "Eggs" }] }).items.length === 2);

// ---- XML
const cookmate = `<?xml version="1.0" encoding="UTF-8"?>\n<cookbook version="46"><recipe><title>Meatballs &amp; Sauce</title><preptime>45 min</preptime><description><li>From IKEA.</li></description><ingredient><li>500 g meat</li><li>1/2 onion</li></ingredient><recipetext><li>Mix.</li><li>Fry &lt; 10 min.</li></recipetext><url>https://example.com/m</url><quantity>8 servings</quantity><category>Dinner</category><category>Beef</category><comments></comments></recipe></cookbook>`;
const balls = {
  name: "Meatballs & Sauce",
  source: "https://example.com/m",
  servings: "8 servings",
  tags: "Dinner, Beef",
  ingredients: "500 g meat\n1/2 onion",
  steps: "Mix.\nFry < 10 min.",
  notes: "From IKEA.",
};
reads("Cookmate (My CookBook)", file(cookmate, "recipes.xml"), balls);
reads(
  "…its .mcb file, a zip",
  file(
    zip([
      ["images/a.jpg", "x"],
      ["Export/recipes.xml", cookmate],
    ]),
    "backup.mcb",
  ),
  balls,
);
const mx2 = `<?xml version="1.0" standalone="yes" encoding="ISO-8859-1"?>\n<!DOCTYPE mx2 SYSTEM "mx2.dtd">\n<mx2 source="MasterCook" date="">\n<Summ>\n<Nam>\nIrish Cheesecake\n</Nam>\n</Summ>\n<RcpE name="Bailey&apos;s Cheesecake" author="Ann">\n<Serv qty="12"/>\n<PrpT elapsed="0:00"/>\n<CatS>\n<CatT>\nDesserts\n</CatT>\n</CatS>\n<IngR name="--crust--" code="S"></IngR>\n<IngR name="graham crackers" unit="package" qty="1 1/2">\n<IPrp>\ncrushed\n</IPrp>\n</IngR>\n<IngR name="cr\u00e8me" unit="cup" qty="1/3"></IngR>\n<DirS>\n<DirT>\nMix crust.\n</DirT>\n<DirT>\nBake at 350 F < 1 hour.\n</DirT>\n</DirS>\n<Note>\nServes many.\n</Note>\n</RcpE>\n</mx2>`;
reads("MasterCook's .mx2, in Windows' characters", file(Buffer.from(mx2, "latin1"), "c.mx2"), {
  name: "Bailey's Cheesecake",
  source: "Ann",
  servings: "12 servings",
  tags: "Desserts",
  ingredients: "crust:\n1 1/2 package graham crackers, crushed\n1/3 cup crème",
  steps: "Mix crust.\nBake at 350 F < 1 hour.",
  notes: "Serves many.",
});
const fdx = `<?xml version="1.0" encoding="utf-8"?><fdx Source="Living Cookbook 4.0" FileVersion="1.1"><Cookbooks><Cookbook ID="1" Name="Mine" /></Cookbooks><Recipes><Recipe Name="Beans" ID="9" CookbookID="1" Servings="1" RecipeTypes="Side, Vegan" Source="Grandma" Comments="Good."><RecipeIngredients><RecipeIngredient Heading="Y" Ingredient="Beans" /><RecipeIngredient Quantity="2" Unit="cups" Ingredient="beans, soaked" Heading="N" /></RecipeIngredients><RecipeProcedures><RecipeProcedure Heading="N"><ProcedureText>Simmer.&#xD;&#xA;Salt.</ProcedureText></RecipeProcedure></RecipeProcedures><RecipeTips><RecipeTip>Soak overnight.</RecipeTip></RecipeTips></Recipe></Recipes></fdx>`;
const beans = {
  name: "Beans",
  source: "Grandma",
  servings: "1 serving",
  tags: "Side, Vegan",
  ingredients: "Beans:\n2 cups beans, soaked",
  steps: "Simmer.\nSalt.",
  notes: "Good.\nSoak overnight.",
};
reads("Living Cookbook's .fdx", file(fdx, "b.fdx"), beans);
reads("…in UTF-16", file(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(fdx, "utf16le")]), "b.fdx"), beans);
reads(
  "…and .fdxz, a zip",
  file(
    zip([
      ["Data.xml", fdx],
      ["Images/a.jpg", "x"],
    ]),
    "b.fdxz",
  ),
  beans,
);
reads(
  "Gourmet's .grmt",
  file(
    `<?xml version="1.0" ?><!DOCTYPE gourmetDoc><gourmetDoc><recipe id="1"><title>Pie</title><category>Dessert</category><source>Mum</source><yields>8 slices</yields><ingredient-list><inggroup><groupname>Crust</groupname><ingredient><amount>2</amount><unit>cups</unit><item>flour</item><key>flour</key></ingredient></inggroup><ingredient><amount>5</amount><item>apples</item></ingredient></ingredient-list><instructions>Roll.\n\nBake.</instructions><modifications>Less sugar.</modifications></recipe></gourmetDoc>`,
    "pie.grmt",
  ),
  {
    name: "Pie",
    source: "Mum",
    servings: "8 slices",
    tags: "Dessert",
    ingredients: "Crust:\n2 cups flour\n5 apples",
    steps: "Roll.\nBake.",
    notes: "Less sugar.",
  },
);
check(
  "an XML file with no recipes in it isn't a list of its tags",
  file("<?xml version='1.0'?><rss><item>Hello</item></rss>", "a.xml").items.length === 0,
);

// ---- HTML
const keeper = `<!DOCTYPE html><html><head><style>.recipe-details h2 {color: red}</style></head><body><div class="recipe-details"><meta content="1" itemprop="recipeId"><table><tr><td><img src="images/1.jpg" class="recipe-photo"/></td><td><h2 itemprop="name">Salmon</h2><div>Courses: <span itemprop="recipeCourse">Main Dish</span></div><div>Categories: <span>Fish</span><meta content="Fish" itemprop="recipeCategory"></div><div>Source: <span itemprop="recipeSource"><a href="https://example.com/salmon">example.com</a></span></div><div>Serving size: <span itemprop="recipeYield">4 servings</span></div></td></tr></table><div class="recipe-ingredients" itemprop="recipeIngredients"><p>4 fillets</p><p>&#188; cup butter</p></div><div itemprop="recipeDirections"><p>1. Heat.</p><p></p><p>2. Bake.</p></div><div class="recipe-notes" itemprop="recipeNotes"><p>Good.</p></div></div><div class="recipe-details"><h2 itemprop="name">Toast</h2><div itemprop="recipeIngredients"><p>1 slice bread</p></div><div itemprop="recipeDirections"><p>Toast it.</p></div></div></body></html>`;
const salmon = {
  name: "Salmon",
  source: "https://example.com/salmon",
  servings: "4 servings",
  tags: "Main Dish, Fish",
  ingredients: "4 fillets\n¼ cup butter",
  steps: "1. Heat.\n2. Bake.",
  notes: "Good.",
};
reads(
  "Recipe Keeper",
  file(
    zip([
      ["recipes.html", keeper],
      ["images/1.jpg", "x"],
    ]),
    "RecipeKeeper.zip",
  ),
  salmon,
  2,
);
reads(
  "Copy Me That",
  file(
    zip([
      [
        "recipes.html",
        `<!DOCTYPE html><head></head><html><body><div class = "recipe"><div id = "name">\n Shells\n</div><div id = "link">Adapted from <a id = "original_link" href = "https://example.com/shells">x</a></div><div id = "categories"><span>Tags: </span><span class = "recipeCategory">pasta</span></div><div id = "servings">Servings: <a id="recipeYield">6</a></div><ul id = "recipeIngredients"><li class= "recipeIngredient_subheader">Filling</li><li class= "recipeIngredient">\n 24 shells\n</li><li class="recipeIngredient_spacer"></li></ul><ol id = "recipeInstructions"><li class = "instruction" value = "1">Boil.</li><li class = "instruction" value = "2">Fill.</li></ol><ul id = "recipeNotes"><li class = "recipeNote">Freezes.</li></ul></div></body></html>`,
      ],
    ]),
    "CopyMeThat.zip",
  ),
  {
    name: "Shells",
    source: "https://example.com/shells",
    servings: "6",
    tags: "pasta",
    ingredients: "Filling:\n24 shells",
    steps: "Boil.\nFill.",
    notes: "Freezes.",
  },
);
const micro = `<html><body><article itemscope itemtype="https://schema.org/Recipe"><h1 itemprop="name">Pie &amp; Mash</h1><ul><li itemprop="recipeIngredient">1 pie<li itemprop="recipeIngredient">2 potatoes</ul><div itemprop="recipeInstructions"><p>Heat.<p>Serve.</div><span itemprop="recipeYield">2</span></article></body></html>`;
check(
  "a page with its recipe in the markup, its lists left open",
  JSON.stringify(
    [recipesInHtml(micro, "https://example.com/pie")[0]].map(r => [
      r?.name,
      r?.ingredients,
      r?.steps,
      r?.servings,
      r?.source,
    ]),
  ) === JSON.stringify([["Pie & Mash", "1 pie\n2 potatoes", "Heat.\nServe.", "2", "https://example.com/pie"]]),
  recipesInHtml(micro, "https://example.com/pie")[0],
);
check(
  "a page without a recipe has none",
  recipesInHtml("<html><body><div class='recipe'><p>Hello</p></div></body></html>").length === 0,
);

// ---- text
const mm1 = `MMMMM----------------Meal-Master recipe exported by AnyMeal-----------------\n\n     Title: Fruit Pie\nCategories: pastries,cakes\n  Servings: 1 pie\n\nMMMMM----------------------------sponge mixture-----------------------------\n    150 g  soft butter\n      3    eggs\n      1 ts baking powder\nMMMMM-------------------------------filling---------------------------------\n    370 g  sour cherries;dripped off (\n           -1 glass)\n  1 1/2 tb cornflour\n\nButter spring form.  Preheat oven to\n200 degrees.\n\nMMMMM-------------------------------filling---------------------------------\nMix the cornflour.\n\nMMMMM\n`;
reads("Meal-Master, one column", file(mm1, "pie.mmf"), {
  name: "Fruit Pie",
  servings: "1 pie",
  tags: "pastries, cakes",
  ingredients:
    "sponge mixture:\n150 g soft butter\n3 eggs\n1 tsp baking powder\nfilling:\n370 g sour cherries;dripped off ( 1 glass)\n1 1/2 tbsp cornflour",
  steps: "Butter spring form. Preheat oven to 200 degrees.\nfilling:\nMix the cornflour.",
});
const mm2 = `---------- Recipe via Meal-Master (tm) v8.01\n \n      Title: Cannoli\n Categories: Italian, Desserts\n      Yield: 16 servings\n \n----------------------------------FILLING----------------------------------\n  1 1/2 c  Whole-milk ricotta cheese;      1 1/2 c  Milk chocolate;\n           - well drained                           - coarsely chopped\n      3 tb Sugar                             1/4 c  Pistachio nuts\n \n-----------------------------------DOUGH-----------------------------------\n      1 c  All-purpose flour                        - or dry white wine\n      4 tb To 5 Tbl sweet Marsala wine         2 c  Vegetable oil\n \n  In a bowl, combine all the filling ingredients and mix well.\n  Refrigerate.\n \n  Fry 3 or 4 at a time.\n \n-----\n`;
reads(
  "…two columns, two recipes",
  file(mm2 + "\n" + mm2.replace("Cannoli", "Again"), "x.txt"),
  {
    name: "Cannoli",
    servings: "16 servings",
    tags: "Italian, Desserts",
    ingredients:
      "FILLING:\n1 1/2 cup Whole-milk ricotta cheese; well drained\n3 tbsp Sugar\n1 1/2 cup Milk chocolate; coarsely chopped\n1/4 cup Pistachio nuts\nDOUGH:\n1 cup All-purpose flour\n4 tbsp To 5 Tbl sweet Marsala wine or dry white wine\n2 cup Vegetable oil",
    steps: "In a bowl, combine all the filling ingredients and mix well. Refrigerate.\nFry 3 or 4 at a time.",
  },
  2,
);
const mxp = `\n                     *  Exported from  MasterCook  *\n\n                              Lemon Bars\n\nRecipe By     : Ann Smith\nServing Size  : 24    Preparation Time :0:30\nCategories    : Bars                             Desserts\n\n  Amount  Measure       Ingredient -- Preparation Method\n--------  ------------  --------------------------------\n   2      cups          flour -- sifted\n     1/2  cup           sugar\n   4                    eggs\n\nMix flour and sugar.\nPress into pan.\n\nBake 20 minutes.\n\n                   - - - - - - - - - - - - - - - - - - - \n\nNOTES : Keeps a week.\n`;
reads(
  "MasterCook's text export",
  readText(mxp + mxp),
  {
    name: "Lemon Bars",
    source: "Ann Smith",
    servings: "24 servings",
    tags: "Bars, Desserts",
    ingredients: "2 cups flour, sifted\n1/2 cup sugar\n4 eggs",
    steps: "Mix flour and sugar. Press into pan.\nBake 20 minutes.",
    notes: "Keeps a week.",
  },
  2,
);
const cook = `---\ntitle: Pancakes\ntags:\n    - Breakfast\nserves: 4\n---\n\n= Batter\n\nPour @buttermilk{0.5%l} into a #bowl. Add @egg{1}, @salt{1/3%tsp} -- not much\nand @ground black pepper{}.\n\n> Best warm.\n\nFry in @oil in a #frying pan{} for ~{2%minutes}. [- hot! -] Add @?chives{}(chopped).\n`;
reads("Cooklang", file(cook, "Pancakes.cook"), {
  name: "Pancakes",
  servings: "4",
  tags: "Breakfast",
  ingredients: "Batter:\n0.5 l buttermilk\n1 egg\n1/3 tsp salt\nground black pepper\noil\nchives, chopped (optional)",
  steps:
    "Batter:\nPour buttermilk into a bowl. Add egg, salt and ground black pepper.\nFry in oil in a frying pan for 2 minutes. Add chives.",
  notes: "Best warm.",
});
check(
  "…named by its file when it has no title",
  file("Boil @egg{2}.", "Boiled Eggs.cook").recipes[0]?.name === "Boiled Eggs",
);
reads(
  "a Markdown file with its recipe on top (Chowdown)",
  file(
    `---\n\nlayout: recipe\ntitle: "Roasted Okra"\nimage: okra.jpg\ntags: sides, vegetables\n\ningredients:\n- 1 bunch of okra\n- salt, pepper, etc to taste\n\ndirections:\n- Wash the okra\n- Roast\n\n---\n\nI love okra.`,
    "okra.md",
  ),
  {
    name: "Roasted Okra",
    tags: "sides, vegetables",
    ingredients: "1 bunch of okra\nsalt, pepper, etc to taste",
    steps: "Wash the okra\nRoast",
    notes: "I love okra.",
  },
);
reads(
  "YAML (CookBook Manager)",
  file(
    zip([
      [
        "Soup.yml",
        `name: Soup\nservings: 4 bowls\nsource_url: https://example.com/soup\ntags: [Dinner, "Winter"]\ningredients: |\n  1 l stock\n  2 leeks\ndirections: |\n  Chop.\n  Simmer.\nnotes: ''\n`,
      ],
    ]),
    "backup.zip",
  ),
  {
    name: "Soup",
    servings: "4 bowls",
    source: "https://example.com/soup",
    tags: "Dinner, Winter",
    ingredients: "1 l stock\n2 leeks",
    steps: "Chop.\nSimmer.",
  },
);
reads(
  "text with its parts labeled (Saffron), several in a file",
  readText(
    "Title: Toast\nDescription: Simple.\nSource: \nOriginal URL: https://example.com/t\nYield: 1\n\nIngredients:\n1 slice bread\n\nInstructions:\nToast it.\n\nTitle: Tea\n\nIngredients:\n1 bag tea\n\nInstructions:\nSteep.",
  ),
  { name: "Toast", source: "https://example.com/t", servings: "1", ingredients: "1 slice bread", steps: "Toast it." },
  2,
);
check(
  "a list with an email address or an @ is still a list",
  readText("milk\neggs\nask ann@example.com\n2 @ $3 beans").items.length === 4,
);
check("notes under a line of dashes are still a list", readText("---\nmilk\neggs\n---\nbread").recipes.length === 0);

// ---- tables
reads(
  "Plan to Eat's CSV",
  file(
    `Title,Course,Cuisine,Description,Source,Url,Servings,Ingredients,Directions,Tags\nBowl,Main Course,American,"Nice.",Book,https://example.com/b,7,", Sauce\n2 itm eggs, beaten\n1 cup soy\n","Mix.\nServe.","Cheap, Vegan"\n`,
    "plantoeat.csv",
  ),
  {
    name: "Bowl",
    source: "https://example.com/b",
    servings: "7",
    tags: "Main Course, Cheap, Vegan",
    ingredients: "Sauce:\n2 eggs, beaten\n1 cup soy",
    steps: "Mix.\nServe.",
    notes: "Nice.",
  },
);
reads(
  "My Recipe Box's CSV",
  file(
    `title,description,quantity,ingredients,instructions,notes,categories,tags,source\nPotatoes,,4,"2 potatoes\n1 tsp salt","Soak.\n\nFry.",Hot.,Sides;Snacks,,https://example.com/p\n`,
    "recipes.csv",
  ),
  {
    name: "Potatoes",
    servings: "4",
    source: "https://example.com/p",
    tags: "Sides, Snacks",
    ingredients: "2 potatoes\n1 tsp salt",
    steps: "Soak.\nFry.",
    notes: "Hot.",
  },
);
check(
  "a CSV shopping list is still a list",
  file("Name,Quantity,Category\nMilk,2,Dairy\nEggs,12,Dairy\n", "list.csv").items.length === 2,
);
const dsv = (...rows: string[][]) => rows.map(r => r.join("||||")).join("!@#%^&*()");
reads(
  "Cook'n",
  file(
    zip([
      [
        "temp_recipe.dsv",
        dsv(["ID", "INSTRUCTIONS", "SERVES", "YIELD"], ["1", "Instructions  1. Beat eggs.  2. Bake.", "12", ""]),
      ],
      ["temp_recipe_desc.dsv", dsv(["ID", "TITLE", "DESCRIPTION", "PARENT"], ["1", "Pudding", "", "5"])],
      ["temp_chapter_desc.dsv", dsv(["ID", "TITLE"], ["5", "Desserts"])],
      [
        "temp_ingredient.dsv",
        dsv(
          [
            "ID",
            "AMOUNT_QTY",
            "AMOUNT_QTY_STRING",
            "AMOUNT_UNIT",
            "PRE_QUALIFIER",
            "POST_QUALIFIER",
            "INGREDIENT_FOOD_ID",
            "DISPLAY_ORDER",
            "PARENT_ID",
          ],
          ["8", "1.0", "1", "2", "", ", melted", "4", "1", "1"],
          ["7", "1.5", "1 1/2", "2", "aged", "[null]", "3", "0", "1"],
        ),
      ],
      ["temp_unit.dsv", dsv(["ID", "NAME", "PLURAL_NAME"], ["2", "cup", "cups"])],
      ["temp_food.dsv", dsv(["ID", "NAME"], ["3", "bread"], ["4", "butter"])],
    ]),
    "cookn.zip",
  ),
  {
    name: "Pudding",
    servings: "12 servings",
    tags: "Desserts",
    ingredients: "1 1/2 cups aged bread\n1 cup butter, melted",
    steps: "1. Beat eggs.\n2. Bake.",
  },
);

// ---- what can't be read, and what is made to do harm
check(
  "a file that isn't text says so, and is no list",
  (r => r.items.length === 0 && r.recipes.length === 0 && /another export format/.test(r.note ?? ""))(
    file(Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(200)]), "recipes.db"),
  ),
);
check(
  "amounts as a cook writes them",
  [0.5, 1.3333, 2, 0.1, 240, 2.75, "x"].map(amount).join("|") === "1/2|1 1/3|2|0.1|240|2 3/4|x",
);
check(
  "YAML's quotes, lists and lines",
  JSON.stringify(yaml(`a: "x: y"\nb: [1, 'two']\nc:\n  - one\n    more\n  - two\nd: >\n  line\n  next`)) ===
    JSON.stringify({ a: "x: y", b: ["1", "two"], c: ["one more", "two"], d: "line\nnext" }),
  yaml(`a: "x: y"\nb: [1, 'two']\nc:\n  - one\n    more\n  - two\nd: >\n  line\n  next`),
);
const N = 300_000,
  slow: string[] = [];
const timed = (what: string, body: () => unknown) => {
  const t = performance.now();
  try {
    body();
  } catch (e) {
    slow.push(`${what} threw ${e}`);
  }
  const ms = performance.now() - t;
  if (ms > 2500) slow.push(`${what} ${Math.round(ms)} ms`);
};
timed("open tags", () => marks("<a>".repeat(N)));
timed("open tags in a page", () => marks("<li>".repeat(N), true));
timed("closing tags", () => marks("<a>".repeat(200) + "</b>".repeat(N)));
timed("signs", () => marks("<".repeat(N)));
timed("quotes", () => marks(`<a b="`.repeat(N)));
timed("mixed quotes", () => marks(`<a b='" c="'`.repeat(N)));
timed("attributes", () => marks(`<a ${"b ".repeat(N)}>`));
timed("equals", () => marks(`<a ${"= ".repeat(N)}`));
timed("spaces", () => marks(`<a b${" ".repeat(N)}`));
timed("comments", () => marks("<!--".repeat(N)));
timed("scripts", () => marks("<script>".repeat(20_000), true));
timed("half scripts", () => marks("<script></scrip".repeat(20_000), true));
timed("dashes", () => readText("---------- Meal-Master\n Title: x\n Yield: 1\n" + "-".repeat(N) + "x -"));
timed("a long MasterCook", () => readText("* Exported from MasterCook *\n" + "- ".repeat(N) + "x"));
timed("spaces in one", () =>
  readText("* Exported from MasterCook *\nx\nCategories :" + " ".repeat(N) + "\n".repeat(2000)),
);
timed("Cooklang signs", () => file("@".repeat(N), "a.cook"));
timed("…and braces", () => file("@a{".repeat(N), "a.cook"));
timed("…and words", () => file("@" + "a ".repeat(N), "a.cook"));
timed("…and notes", () => file("[-".repeat(N), "a.cook"));
timed("a page of open fields", () => recipesInHtml(`<div class="recipe">` + `<p itemprop="name">`.repeat(50_000)));
timed("microdata inside microdata", () => recipesInHtml(`<div itemtype="http://schema.org/Recipe">`.repeat(50_000)));
timed("YAML", () => file("---\n" + "a: b\n".repeat(50_000) + "---\n", "a.yml"));
timed("titles", () => readText("Title: x\n".repeat(20_000)));
check("files made to take forever don't", slow.length === 0, slow.join("; "));
const nest = (n: number): Buffer => (n ? zip([["a.zip", nest(n - 1)]]) : zip([["a.json", JSON.stringify(mela)]]));
check(
  "a zip in a zip in a zip is opened so far and no further",
  file(nest(2), "a.zip").recipes.length === 1 && file(nest(6), "a.zip").recipes.length === 0,
);
check(
  "names an object already has are only names",
  file(JSON.stringify({ title: "__proto__", ingredients: "constructor", instructions: "toString" }), "a.json")
    .recipes[0]?.name === "__proto__" &&
    file("---\nconstructor: x\n__proto__: y\ntitle: T\ningredients: a\nsteps: b\n---\n", "a.md").recipes[0]?.name ===
      "T",
);

// ---- what an import can't hold: counted and told, never dropped in silence
{
  const soup = (i: number) => ({ name: `Soup ${i}`, ingredients: `${i} leeks`, directions: "Simmer." }),
    gz = (r: object) => zlib.gzipSync(JSON.stringify(r));
  const many = file(JSON.stringify(Array.from({ length: MAX_RECIPES + 3 }, (_, i) => soup(i))), "x.json");
  check("recipes past the most an import holds are counted", many.recipes.length === MAX_RECIPES && many.left === 3, [
    many.recipes.length,
    many.left,
  ]);
  const packed = file(
    zip(Array.from({ length: MAX_RECIPES + 2 }, (_, i): [string, Buffer] => [`${i}.paprikarecipe`, gz(soup(i))])),
    "x.paprikarecipes",
  );
  check("…in Paprika's file too", packed.recipes.length === MAX_RECIPES && packed.left === 2 && !packed.skipped, [
    packed.recipes.length,
    packed.left,
    packed.skipped,
  ]);
  const exact = file(JSON.stringify([soup(1), soup(2)]), "x.json");
  check(
    "an import that fits says nothing",
    exact.left === undefined && exact.cut === undefined && !exact.skipped,
    exact,
  );
  const rows = file(
    `name,ingredients,directions\n${Array.from({ length: 21_000 }, (_, i) => `Soup ${i},"2 leeks, sliced\n1 onion","Simmer ""well""."`).join("\n")}\n`,
    "x.csv",
  );
  check(
    "…in a long CSV, whose last rows are only counted",
    rows.recipes.length === MAX_RECIPES && rows.left === 16_000 && rows.recipes[4999]!.name === "Soup 4999",
    [rows.recipes.length, rows.left],
  );
  const list = readText(Array.from({ length: MAX_ITEMS + 5 }, (_, i) => `- thing ${i}`).join("\n"));
  check("…and items of a long list", list.items.length === MAX_ITEMS && list.left === 5, [
    list.items.length,
    list.left,
  ]);
  const long = file(
    JSON.stringify([
      soup(1),
      { ...soup(2), name: "Long soup", ingredients: Array.from({ length: 301 }, (_, i) => `${i} peas`).join("\n") },
      { ...soup(3), name: "Wordy soup", notes: "word ".repeat(5000) },
    ]),
    "x.json",
  );
  check(
    "a recipe that is cut short is named",
    long.recipes.length === 3 && long.cut?.join() === "Long soup,Wordy soup",
    long.cut,
  );
  const tagged = readFile(
    gz({ ...soup(1), categories: Array.from({ length: 60 }, (_, i) => `Category ${i}`) }),
    "x.paprikarecipe",
  );
  check("…and one with more categories than fit", tagged.cut?.length === 1, tagged.cut);
  // Small files made to swell: Paprika's recipes are packed one by one, and count together
  const bomb = gz({ ...soup(1), photo_data: "A".repeat(29 * 1024 * 1024) }),
    t = performance.now(),
    swollen = file(
      zip([
        ...Array.from({ length: 40 }, (_, i): [string, Buffer] => [`${i}.paprikarecipe`, bomb]),
        ["last.paprikarecipe", gz(soup(9))],
      ]),
      "x.paprikarecipes",
    );
  check(
    "a file made to swell is given up on, and what was not read is counted",
    swollen.recipes.length < 20 && swollen.recipes.length + swollen.skipped! === 41,
    [swollen.recipes.length, swollen.skipped, performance.now() - t],
  );
  const broken = zip([
    ["a.paprikarecipe", gz(soup(1))],
    ["b.paprikarecipe", gz(soup(2))],
  ]);
  broken[31 + "a.paprikarecipe".length] ^= 0xff;
  broken[33 + "a.paprikarecipe".length] ^= 0xff;
  const b = file(broken, "x.paprikarecipes");
  check("an entry of a zip that can't be unpacked is counted", b.recipes.length + b.skipped! === 2 && b.skipped! >= 1, [
    b.recipes.length,
    b.skipped,
  ]);
}
// ---- links
check(
  "only what can be opened is a link",
  linkOf("https://a.example/x?y=1")?.hostname === "a.example" &&
    [
      linkOf("https://a.example:99999/"),
      linkOf("https://"),
      linkOf("https://a b"),
      linkOf("https://[bad/"),
      linkOf("javascript:alert(1)"),
      linkOf("http://a.example"),
      linkOf(""),
    ].every(x => x === null) &&
    !!linkOf("http://a.example", true),
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
