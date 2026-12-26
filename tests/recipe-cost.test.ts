// What a recipe's ingredients cost, from the stores' prices (shared/recipe-cost.ts). Run: npx tsx tests/recipe-cost.test.ts
import { foodOf, FOODS } from "../shared/foods.ts";
import { costOf, type Priced } from "../shared/recipe-cost.ts";
import { itemFor } from "../shared/purchase.ts";
let passed = 0,
  failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`,
  );
};
/** A price in cents, with the size it is for: at(299, 1, "lb"). */
const at = (price: number, sizeQty = 0, sizeUnit = "", count = 0): Priced => ({
  price,
  sizeQty,
  sizeUnit,
  ...(count ? { pack: { count, how: "each" as const, sure: true } } : {}),
});
const cents = (line: string, item: string, prices: Priced[], more = {}) => {
  const c = costOf(line, item, prices, more);
  return c === null ? null : Math.round(c);
};

// A recipe as people have it
eq(
  "eight chicken breasts by the pound",
  cents("2 trays chicken breasts- about 8 chicken breasts", "Chicken breast", [at(299, 1, "lb")]),
  1434,
);
eq(
  "two trays, at the price of a tray",
  cents("2 trays chicken breasts- about 8 chicken breasts", "Chicken breast", [at(1137)]),
  2274,
);
eq(
  "two trays by the pound cost what the last ones did",
  cents("2 trays chicken breasts", "Chicken breast", [at(299, 1, "lb")], { last: 1137 }),
  2274,
);
eq("five roma tomatoes by the pound", cents("5 medium roma tomatoes", "Roma tomatoes", [at(128, 1, "lb")]), 87);
eq("…with a price and no weight, that price once", cents("5 medium roma tomatoes", "Roma tomatoes", [at(243)]), 243);
eq("half a cup of garlic is 2.3 heads", cents("1/2 cup minced garlic", "Garlic", [at(79)]), 179);
eq("one and a half packets", cents("1.5 packets cilantro", "Cilantro", [at(100)]), 150);
eq("a lemon", cents("1 large lemon", "Lemons", [at(69)]), 69);
eq("…of a bag of two pounds", cents("1 large lemon", "Lemons", [at(499, 2, "lb")]), 46);

// One measure to another
eq("two onions by the pound", cents("2 onions, diced", "Onions", [at(100, 1, "lb")]), 49);
eq("two onions at a price for one", cents("2 onions, diced", "Onions", [at(89)]), 178);
eq("a cup of chopped onion is one and a half", cents("1 cup chopped onion", "Onions", [at(100)]), 145);
eq("a cup of flour from five pounds", cents("1 cup all-purpose flour", "Flour", [at(299, 5, "lb")]), 16);
eq("milk by the gallon", cents("2 cups milk", "Milk", [at(389, 1, "gal")]), 49);
eq("grams from a kilo", cents("250 g flour", "Flour", [at(120, 1, "kg")]), 30);
eq("millilitres from a litre", cents("250 ml milk", "Milk", [at(110, 1, "L")]), 28);
eq("oil sold by volume", cents("3 tbsp olive oil", "Olive oil", [at(1099, 16.9, "fl oz")]), 98);
eq("…whose bottle says oz", cents("3 tbsp olive oil", "Olive oil", [at(1099, 16, "oz")]), 103);
eq("three eggs of a dozen", cents("3 large eggs", "Eggs", [at(300, 12, "ct")]), 75);
eq("…with no size, still of a dozen", cents("3 large eggs", "Eggs", [at(300)]), 75);
eq("four cloves of garlic", cents("4 cloves garlic, minced", "Garlic", [at(79)]), 32);
eq("two sticks of butter", cents("2 sticks butter", "Butter", [at(498, 1, "lb")]), 248);
eq("butter with no size is a pound", cents("8 tbsp butter", "Butter", [at(498)]), 125);
eq("…and 250 g where that is usual", cents("125 g butter", "Butter", [at(250)], { metric: true }), 125);
eq("a cup of cooked rice is a third dry", cents("3 cups cooked rice", "Rice", [at(200, 2, "lb")]), 41);
eq("six slices of bacon", cents("6 slices bacon", "Bacon", [at(600, 12, "oz")]), 296);
eq("two stalks of celery", cents("2 stalks celery", "Celery", [at(200, 1, "lb")]), 35);

// Packages
eq("two cans", cents("2 cans black beans", "Black beans", [at(89, 15, "oz")]), 178);
eq("…with their size said", cents("2 (15 oz) cans black beans", "Black beans", [at(178, 30, "oz")]), 178);
eq("…after the word", cents("2 cans (15 oz) black beans", "Black beans", [at(178, 30, "oz")]), 178);
eq("one of a pack of eight cans", cents("1 can black beans", "Black beans", [at(800, 120, "oz", 8)]), 100);
eq("a 14-oz can", cents("1 14-oz can diced tomatoes", "Diced tomatoes", [at(100, 28, "oz")]), 50);
eq("half a box", cents("1/2 box spaghetti", "Spaghetti", [at(150, 16, "oz")]), 75);
eq("a pound of beef at the price of a package", cents("1 lb ground beef", "Ground beef", [at(799)]), 799);
eq("a rotisserie chicken", cents("1 rotisserie chicken", "Rotisserie chicken", [at(499, 48, "oz")]), 499);
eq("eight tortillas of ten", cents("8 corn tortillas", "Corn tortillas", [at(250, 10, "ct")]), 200);
eq("…with no size, the package once", cents("8 corn tortillas", "Corn tortillas", [at(250)]), 250);

eq("one packet of yeast of three", cents("1 packet yeast", "Yeast", [at(189, 3, "ct")]), 63);
eq("three heads of garlic in a net", cents("4 garlic cloves", "Garlic", [at(199, 3, "ct")]), 27);
eq(
  "a carton of broth says oz and means fluid ones",
  cents("4 cups chicken broth", "Chicken broth", [at(199, 32, "oz")]),
  199,
);
eq("the juice of whole lemons", cents("2 tbsp lemon juice", "Lemons", [at(100)]), 64);
eq("…and of a bottle", cents("2 tbsp lemon juice", "Lemon juice", [at(300, 15, "fl oz")]), 20);
eq("the juice of one lemon", cents("Juice of 1 lemon", "Lemons", [at(59)]), 59);

// Which price
eq("the lowest for the amount", cents("1 cup milk", "Milk", [at(199, 1, "qt"), at(389, 1, "gal")]), 24);
eq("a known size comes before a guess", cents("5 roma tomatoes", "Roma tomatoes", [at(50), at(128, 1, "lb")]), 87);
eq("the smaller of a range", cents("5-6 medium to large onions", "Onions", [at(100)]), 500);

// Nothing to say
eq("oil with no size", cents("3 tbsp olive oil", "Olive oil", [at(1099)]), null);
eq("flour with no size", cents("2 cups flour", "Flour", [at(299)]), null);
eq("a pinch", cents("1 pinch saffron", "Saffron", [at(1500, 1, "g")]), null);
eq("no amount", cents("Olive oil", "Olive oil", [at(899, 25.4, "fl oz")]), null);
eq("a handful", cents("A handful of cilantro", "Cilantro", [at(79)]), null);
eq("two leaves of a jar", cents("2 bay leaves", "Bay leaves", [at(299, 0.12, "oz")]), null);
eq("no price", cents("2 onions", "Onions", []), null);
eq("a price nobody knows", cents("2 onions", "Onions", [at(-1, 1, "lb")]), null);
eq("a heading", cents("For the sauce:", "", [at(100)]), null);
eq("fat is not a count", cents("1 lb ground beef (80/20)", "Ground beef", [at(499, 1, "lb")]), 499);
eq(
  "a size of the pieces is no amount",
  cents("2 lb potatoes, cut (1-inch pieces)", "Potatoes", [at(400, 5, "lb")]),
  160,
);

// Which food a name says
const food = (n: string) => foodOf(n)?.names[0] ?? "";
eq(
  "the last word says what it is",
  [
    "Chicken broth",
    "Rice vinegar",
    "Peanut butter",
    "Garlic powder",
    "Tortilla chips",
    "Lemon juice",
    "Butternut squash",
  ].map(food),
  ["chicken broth", "vinegar", "peanut butter", "garlic powder", "", "lemon juice", "butternut squash"],
);
eq(
  "how it is cut doesn't change it",
  ["Garlic cloves", "Broccoli florets", "Extra virgin olive oil", "Chicken breasts cut into strips", "Red peppers"].map(
    food,
  ),
  ["garlic", "broccoli", "olive oil", "chicken breast", "red pepper"],
);
const all = FOODS.flatMap(f => f.names);
eq("no food is there twice", all.length, new Set(all).size);
eq(
  "each name finds its own food",
  FOODS.flatMap(f => f.names.filter(n => foodOf(n) !== f)),
  [],
);

// The names these lines give
eq("medium to large", itemFor("5-6 medium to large onions", ["Yellow onions"])?.name, "Yellow onions");
const item = (line: string, ...known: string[]) => itemFor(line, known)?.name;
eq("flour tortillas aren't Flour", item("8 flour tortillas", "Flour"), "Flour tortillas");
eq("chicken broth isn't Chicken", item("2 cups chicken broth", "Chicken"), "Chicken broth");
eq("tomato soup isn't Tomatoes", item("1 can tomato soup", "Tomatoes"), "Tomato soup");
eq("butter isn't Peanut butter", item("2 tbsp butter", "Peanut butter"), "Butter");
eq("roma tomatoes can be Tomatoes", item("5 roma tomatoes", "Tomatoes"), "Tomatoes");
eq("butter or margarine can be Butter", item("1/2 cup butter or margarine", "Butter"), "Butter");
eq("lemon juice can be Lemons", item("2 tbsp lemon juice", "Lemons"), "Lemons");
eq("words after a name don't matter", item("1 cup butter at room temperature", "Butter"), "Butter");
eq("a tray", itemFor("2 trays chicken thighs", [])?.name, "Chicken thighs");
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
