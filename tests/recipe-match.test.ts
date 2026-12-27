// Which recipes are the same one, and merging two (shared/recipe-match.ts, web/src/merge.ts). Made-up recipes only.
import { dishName, recipeMatcher } from "../shared/recipe-match.ts";
import { changed, differing, merge } from "../web/src/merge.ts";
import { saying } from "../shared/same-words.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const dish = (name: string, ingredients: string, source = "") => ({ name, source, ingredients });
const stew =
  "2 lb parsnips, peeled\n1 onion, diced\n3 cups barley\n1 tbsp smoked paprika\n4 cups beef broth\nSalt to taste";
const how = (a: ReturnType<typeof dish>, b: ReturnType<typeof dish>): string =>
  recipeMatcher([b]).like(a)[0]?.how ?? "none";

check(
  "praise and brackets are not a dish's name",
  dishName("The Best Easy Homemade Parsnip Stew Recipe (Serves 8)") === "parsnip stew",
  dishName("The Best Easy Homemade Parsnip Stew Recipe (Serves 8)"),
);
for (const [name, is] of [
  ["दाल मखनी", "दाल मखनी"],
  ["ผัดไทย", "ผัดไทย"],
  ["Crème Brûlée", "creme brulee"],
  ["Борщ с курицей и йогуртом", "борщ с курицей и йогуртом"],
  ["Ёлка", "елка"],
  ["كُبَّة", "كبة"],
  ["김치찌개", "김치찌개"],
  ["がんもどき", "がんもどき"],
])
  check(`accents go and vowels stay: ${name}`, dishName(name!) === is!.normalize("NFC"), dishName(name!));
check(
  "two dishes in Hindi that only differ in a vowel are two",
  !recipeMatcher([dish("दाल", "1 कप दाल")]).like(dish("दिल", "1 कप दिल"))[0],
);
check("the same recipe again is the same", how(dish("Parsnip Stew", stew), dish("Parsnip Stew", stew)) === "same");
check("…even a very short one", how(dish("Toast", "Bread\nButter"), dish("Toast", "Bread\nButter")) === "same");
check(
  "…under another name, by its ingredients and amounts",
  how(dish("Grandpa's Sunday Pot", stew), dish("Parsnip Stew", stew)) === "same",
);
check(
  "…with butter written another way",
  how(
    dish("Oat Bars", "1 cup unsalted butter, softened\n2 cups rolled oats\n1 cup dark brown sugar\n2 large eggs"),
    dish("The Best Oat Bars", "2 sticks butter\n2 cups oats\n1 cup brown sugar\n2 eggs"),
  ) === "same",
);
check(
  "the same page with a like name is the same, whatever the link carries",
  how(
    dish("Leek Pie", "2 leeks", "https://www.example.com/leek-pie/?utm_source=x"),
    dish("Easy Leek Pie", "3 leeks", "http://example.com/leek-pie"),
  ) === "same",
);
check(
  "a site's front page says nothing",
  how(dish("Leek Pie", "2 leeks", "https://example.com/"), dish("Fish Tacos", "1 lb cod", "https://example.com")) ===
    "none",
);
check(
  "a like name with other ingredients is only maybe",
  how(dish("Spicy Parsnip Stew", "1 parsnip\n2 chilies\n1 can coconut milk\n1 lime"), dish("Parsnip Stew", stew)) ===
    "maybe",
);
check(
  "the same name with other ingredients is only maybe",
  how(dish("Parsnip Stew", "1 lamb shank\n2 turnips\n1 can beer\n1 bay leaf"), dish("Parsnip Stew", stew)) === "maybe",
);
check(
  "the same few ingredients in other amounts are only maybe",
  how(
    dish("Cocoa Frosting", "1 cup butter\n3 cups powdered sugar\n1/2 cup cocoa\n2 tbsp milk"),
    dish("Fudgy Icing", "2 tbsp butter\n1 cup powdered sugar\n1 tbsp cocoa\n1 tbsp milk"),
  ) === "maybe",
);
check(
  "two dishes that share a word are two dishes",
  how(
    dish("Lemon Cake", "2 cups flour\n3 lemons\n4 eggs"),
    dish("Lemon Chicken", "1 lb chicken thighs\n2 lemons\n1 head garlic"),
  ) === "none",
);
check(
  "salt, pepper and water make nothing alike",
  how(dish("Boiled Rice", "Salt\nPepper\nWater\n1 cup rice"), dish("Poached Fish", "Salt\nPepper\nWater\n1 cod")) ===
    "none",
);
const many = recipeMatcher([
  dish("Lamb Curry", "1 lb lamb"),
  dish("Parsnip Soup", "2 parsnips"),
  dish("Parsnip Stew", stew),
]);
check("the likest comes first", many.like(dish("Parsnip Stew", stew))[0]?.it.name === "Parsnip Stew");
check(
  "a person can pick from ones less alike",
  many.like(dish("Curry of Lamb and Peas", "2 cups peas"), { near: true })[0]?.it.name === "Lamb Curry",
);

const r = (x: object) => ({
  name: "Leek Pie",
  source: "",
  servings: "",
  ingredients: "2 leeks\n1 cup cream",
  steps: "Chop.\nBake.",
  notes: "",
  tags: "",
  ...x,
});
const mine = r({ servings: "4", notes: "Kids like it", tags: "Dinner" }),
  theirs = r({
    source: "https://example.com/leek-pie",
    servings: "4 servings",
    ingredients: "2 leeks\n1 cup milk",
    notes: "Freezes well",
    tags: "dinner, Pies",
  });
const d = differing(mine, theirs),
  m = merge(mine, theirs);
check(
  "only what really differs is asked",
  d.map(x => x.part).join() === "ingredients,notes",
  d.map(x => x.part).join(),
);
check(
  "…showing the lines that differ",
  d[0]?.onlyBox.join() === "1 cup cream" && d[0]?.onlyFile.join() === "1 cup milk",
);
check(
  "a merge keeps the box's words and adds what it lacks",
  m.ingredients === mine.ingredients && m.source === theirs.source && m.servings === "4" && m.tags === "Dinner, Pies",
  JSON.stringify(m),
);
check("…with the notes of both", m.notes === "Kids like it\nFreezes well", m.notes);
check(
  "the other can be picked",
  merge(mine, theirs, { ingredients: "file", notes: "box" }).ingredients === theirs.ingredients &&
    merge(mine, theirs, { notes: "box" }).notes === "Kids like it",
);
check(
  "one that has everything the box has, and more, is the pick at first",
  merge(r({}), r({ ingredients: "2 leeks\n1 cup cream\n1 egg" })).ingredients.endsWith("1 egg"),
);
check(
  "one with nothing more changes nothing",
  !changed(mine, merge(mine, r({ ingredients: "1 cup cream" }))) &&
    !differing(mine, r({ ingredients: "1 cup cream" })).length,
);
// Amounts are what they say: 1.5 g was the same as 15 g
for (const [a, b] of [
  ["1.5 g salt", "15 g salt"],
  ["1/2 cup sugar", "12 cup sugar"],
  ["½ cup sugar", "12 cup sugar"],
  ["1½ cups flour", "11/2 cups flour"],
  ["2-3 cloves garlic", "23 cloves garlic"],
  ["1:2 rice to water", "12 rice to water"],
  ["2.25 oz", "2.5 oz"],
  [".5 g salt", "5 g salt"],
  ["chill to -18 C", "chill to 18 C"],
  ["(-5 C) ice", "(5 C) ice"],
]) {
  const x = r({ ingredients: `2 leeks\n${a}` }),
    y = r({ ingredients: `2 leeks\n${b}` });
  check(
    `${a} is not ${b}`,
    differing(x, y)
      .map(v => v.part)
      .join() === "ingredients" &&
      differing(x, y)[0]!.onlyFile.join() === b &&
      merge(x, y).ingredients === x.ingredients,
    JSON.stringify(differing(x, y)),
  );
}
for (const [a, b] of [
  ["1½ cups flour", "1 1/2 cups Flour"],
  ["1.50 g salt", "1.5g salt"],
  ["1,5 l water", "1.5 l water"],
  ["1,000 g rice", "1000 g rice"],
  ["2 – 3 cloves garlic", "2-3 cloves garlic"],
  ["1 all-purpose thing.", "1 all purpose thing"],
  [".5 g salt", "0.5 g salt"],
  [",5 l water", "0.5 l water"],
  ["2 -3 cloves", "2-3 cloves"],
  ["- 2 eggs", "2 eggs"],
  ["-2 onions", "2 onions"],
  ["-1 c milk", "1 c milk"],
  ["350 F.5 minutes", "350 F. 5 minutes"],
  ["Bake at 350.", "bake at 350"],
])
  check(
    `${a} is ${b}`,
    !differing(r({ ingredients: `2 leeks\n${a}` }), r({ ingredients: `2 leeks\n${b}` })).length,
    `${saying(a)} | ${saying(b)}`,
  );
check(
  "…nor are steps with other times",
  differing(r({ steps: "Bake 1.5 hours." }), r({ steps: "Bake 15 hours." })).length === 1,
);
check(
  "a recipe with one amount changed is not skipped as the same without saying so",
  differing(r({ ingredients: "2 leeks\n1.5 g salt" }), r({ ingredients: "2 leeks\n15 g salt" })).length > 0,
);
check(
  "a merge never empties anything",
  JSON.stringify(merge(mine, r({ name: "", ingredients: "", steps: "" }))) === JSON.stringify(mine),
);
const long = "Stir it slowly. ".repeat(40).trim();
check(
  "a step an earlier import cut is made whole",
  merge(r({ steps: long.slice(0, 400).trim() }), r({ steps: long })).steps === long,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
