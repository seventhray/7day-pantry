// Recipe amounts to shopping amounts.
import {
  amountOf,
  scaleLine,
  servingsOf,
  matchName,
  itemFor,
  plan,
  type ListItem,
  type Pack,
} from "../shared/purchase.ts";
let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`,
  );
};
const known = [
  "Eggs",
  "Onions",
  "Flour",
  "Ground beef",
  "Garlic",
  "Milk",
  "Butter",
  "Tortillas",
  "Black beans",
  "Lemons",
  "Cilantro",
  "Brown sugar",
  "Sugar",
];
const buy = (lines: string[], onList: Partial<ListItem>[] = [], packs: Record<string, Pack> = {}, factor = 1) =>
  plan(
    lines.map(line => ({ line, factor, recipe: "R", recipeUid: "r" })),
    [...known, ...onList.map(x => x.name!)],
    onList.map(x => ({ key: x.name!.toLowerCase(), uid: "u", qty: 1, unit: "", ...x }) as ListItem),
    k => packs[k],
  ).map(
    p =>
      `${p.name} ${p.qty}${p.unit ? " " + p.unit : ""}${p.existing ? (p.unchanged ? " (as is)" : " (changed)") : ""}`,
  );

// Matching by name, size and prep words aside
eq("3 large eggs is Eggs", matchName("Large eggs", known), "Eggs");
eq("all-purpose flour is Flour", matchName("All-purpose flour", known), "Flour");
eq("lean ground beef is Ground beef", matchName("Lean ground beef", known), "Ground beef");
// Which lines need the item's name beside them
eq("2 lb chicken thighs says Chicken thighs itself", itemFor("2 lb chicken thighs", ["Chicken thighs"])?.same, true);
eq("1 avocado says Avocados itself", itemFor("1 avocado", ["Avocados"])?.same, true);
eq(
  "whole tomatoes taken as Cherry tomatoes don't",
  itemFor("2 cans whole tomatoes", ["Cherry tomatoes"])?.same ?? false,
  false,
);
eq("chicken broth isn't taken as Chicken", itemFor("2 cups chicken broth", ["Chicken"])?.name, "Chicken broth");
eq("light brown sugar is Brown sugar, not Sugar", matchName("Light brown sugar", known), "Brown sugar");
eq("an onion is Onions", matchName("Onion", known), "Onions");
eq("nothing close is no match", matchName("Saffron", known), undefined);
eq(
  "2 Carrots, Diced is the household's Baby carrots",
  matchName("Carrots", [...known, "Baby carrots"]),
  "Baby carrots",
);
eq("…and the plan uses that item", buy(["2 Carrots, Diced"], [{ name: "Baby carrots", qty: 1, unit: "bag" }]), [
  "Baby carrots 1 bag (as is)",
]);
eq("chicken broth is not Beef broth", matchName("Chicken broth", ["Beef broth"]), undefined);
eq("broth alone is the household's Beef broth", matchName("Broth", ["Beef broth"]), "Beef broth");
eq("an exact name still wins over a particular one", matchName("Carrots", ["Baby carrots", "Carrots"]), "Carrots");

// Amounts
eq("2 1/2 cups is 20 fl oz", amountOf("2 1/2 cups flour").n, 20);
eq("1½ lb is 24 oz", amountOf("1½ lb ground beef").n, 24);
eq("2 to 3 onions buys for 3", amountOf("2 to 3 onions").n, 3);
eq("scaling the text: 2 cups at 1.5", scaleLine("2 cups flour", 1.5), "3 cups flour");
eq("…and 1 egg at a half", scaleLine("1 egg", 0.5), "½ egg");
eq("…in the digits it is written in", scaleLine("٢ كوب أرز", 2), "٤ كوب أرز");
eq("…with a comma of that script", scaleLine("١٫٥ كوب أرز", 2), "٣ كوب أرز");
eq(
  "…with that script's sign between thousands",
  ["١٬٥٠٠ غ سكر", "۱٬۵۰۰ g شکر", "١٬٥٠٠٫٥ غ سكر", "١٬٢٣٤٬٥٠٠ غ سكر"].map(l => scaleLine(l, 2)),
  ["٣٠٠٠ غ سكر", "۳۰۰۰ g شکر", "٣٠٠١ غ سكر", "٢٤٦٩٠٠٠ غ سكر"],
);
eq("…and bought as so many", Math.round(amountOf("١٬٥٠٠ غ سكر").n * 28.35), 1500);
eq("an amount in other digits is read", amountOf("२ cups चावल").n, 16);
eq("…and what a recipe serves", servingsOf("يكفي ٦"), 6);
eq("…and 1/3 cup at 2", scaleLine("1/3 cup milk", 2), "⅔ cup milk");
eq("servings from words", [servingsOf("4 servings"), servingsOf("Serves 6"), servingsOf("")], [4, 6, 0]);

// Whole amounts to buy
eq("3 eggs is a dozen", buy(["3 large eggs"]), ["Eggs 1 dozen"]);
eq("2 diced onions is Onions 2", buy(["2 onions, diced"]), ["Onions 2"]);
eq("…added to the Onions on the list", buy(["2 diced onions"], [{ name: "Onions", qty: 1 }]), ["Onions 3 (changed)"]);
eq("eggs already a dozen on the list, 3 more: 2 dozen", buy(["3 eggs"], [{ name: "Eggs", qty: 1, unit: "dozen" }]), [
  "Eggs 2 dozen (changed)",
]);
eq("scaled to double: 8 eggs is a dozen", buy(["4 eggs"], [], {}, 2), ["Eggs 1 dozen"]);
eq("scaled to triple: 6 eggs is 18, two dozen", buy(["6 eggs"], [], {}, 3), ["Eggs 2 dozen"]);

// Other kinds
eq("garlic cloves buy a head", buy(["3 cloves garlic, minced"]), ["Garlic 1 head"]);
eq("a pound and a half of beef is 24 oz", buy(["1½ lb ground beef"]), ["Ground beef 24 oz"]);
eq(
  "…with a 1 lb pack known, two 1 lb packs",
  buy(["1½ lb ground beef"], [], { "ground beef": { qty: 1, unit: "lb" } }),
  ["Ground beef 2 lb"],
);
eq("…with a 2.25 lb pack, one pack", buy(["1½ lb ground beef"], [], { "ground beef": { qty: 2.25, unit: "lb" } }), [
  "Ground beef 1 pack",
]);
eq(
  "eggs stay in dozens, whatever pack a store has: 20 is 2 dozen",
  buy(["20 eggs"], [], { eggs: { qty: 18, unit: "ct" } }),
  ["Eggs 2 dozen"],
);
eq("10-count tortillas known: 12 is two packs", buy(["12 tortillas"], [], { tortillas: { qty: 10, unit: "ct" } }), [
  "Tortillas 2 pack",
]);
eq("cans add up as cans", buy(["2 cans black beans"], [{ name: "Black beans", qty: 1, unit: "can" }]), [
  "Black beans 3 can (changed)",
]);
eq("2 cups flour is a bag's worth: 1", buy(["2 cups flour"]), ["Flour 1"]);
eq("…and nothing more when the list has flour", buy(["2 cups flour"], [{ name: "Flour", qty: 1 }]), [
  "Flour 1 (as is)",
]);
eq("a handful of cilantro is a bunch's worth", buy(["a handful of cilantro"]).length, 1);
eq("two lines for one item add up, a yolk being an egg", buy(["2 eggs", "1 egg yolk", "3 eggs"]), ["Eggs 1 dozen"]);
eq(
  "…each item says which recipes it is for, with what each says",
  plan(
    [
      ["2 limes, juiced", "a", "Curry"],
      ["1 lime", "b", "Salsa"],
      ["2 limes, juiced", "a", "Curry"],
      ["1 tsp lime zest", "a", "Curry"],
    ].map(([line, recipeUid, recipe]) => ({ line: line!, factor: 1, recipe: recipe!, recipeUid: recipeUid! })),
    ["Limes"],
    [],
    () => undefined,
  ).map(p => p.from),
  [
    [
      { uid: "a", name: "Curry", line: "2 limes, juiced; 1 tsp lime zest" },
      { uid: "b", name: "Salsa", line: "1 lime" },
    ],
  ],
);
eq("13 eggs over three lines is 2 dozen", buy(["6 eggs", "4 eggs", "3 eggs"]), ["Eggs 2 dozen"]);
eq("a bag of onions on the list stays as it is", buy(["2 onions"], [{ name: "Onions", qty: 1, unit: "bag" }]), [
  "Onions 1 bag (as is)",
]);
eq("milk by the cup, a gallon on the list: as is", buy(["1 cup milk"], [{ name: "Milk", qty: 1, unit: "gal" }]), [
  "Milk 1 gal (as is)",
]);
eq(
  "…and with a gallon pack known, still as is",
  buy(["1 cup milk"], [{ name: "Milk", qty: 1, unit: "gal" }], { milk: { qty: 1, unit: "gal" } }),
  ["Milk 1 gal (as is)"],
);
eq(
  "…with a gallon pack known and none on the list: a gallon",
  buy(["2 cups milk"], [], { milk: { qty: 1, unit: "gal" } }),
  ["Milk 1 gal"],
);
process.exit(failed ? 1 : 0);
