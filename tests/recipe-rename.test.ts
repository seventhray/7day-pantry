// An item renamed on the list, and what its recipe says then (shared/recipe-rename.ts). Run: npx tsx tests/recipe-rename.test.ts
import { plainWord, renameIn, renamedRecipe, sameName } from "../shared/recipe-rename.ts";
let failed = 0,
  passed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`,
  );
};
const usual = (w: string) => plainWord(w, ["1 cup edamame\n2 lb Impossible burger", "1 pinch asafoetida\n1 tbsp ghee"]);
const lines: [string, string, string, string][] = [
  // the line, the item until now, its new name, the line after
  ["2 lb chicken breast, cubed", "Chicken breast", "Chicken thighs", "2 lb chicken thighs, cubed"],
  ["2 large onions", "Onions", "Shallots", "2 large shallots"],
  ["1/2 cup finely chopped onion", "Onions", "Shallots", "1/2 cup finely chopped shallots"],
  ["2 cups all-purpose flour, sifted", "Flour", "Bread flour", "2 cups bread flour, sifted"],
  ["1 (15 oz) can black beans, drained", "Black beans", "Pinto beans", "1 (15 oz) can pinto beans, drained"],
  ["2-3 tablespoons olive oil", "Olive oil", "Avocado oil", "2-3 tablespoons avocado oil"],
  ["1 ½ cups milk", "Milk", "Oat milk", "1 ½ cups oat milk"],
  ["1 cup whole milk", "Milk", "Oat milk", "1 cup oat milk"],
  ["1 cup 2% milk", "2% milk", "Oat milk", "1 cup oat milk"],
  ["Salt to taste", "Salt", "Sea salt", "Sea salt to taste"],
  // What it is like is the recipe's own, unless a name says that too
  [
    "2 lb boneless, skinless chicken breasts, cut into cubes",
    "Chicken breast",
    "Chicken thighs",
    "2 lb boneless, skinless chicken thighs, cut into cubes",
  ],
  ["2 lb boneless skinless chicken breast", "Chicken breast", "Bone-in chicken thighs", "2 lb bone-in chicken thighs"],
  ["1 lb frozen peas", "Frozen peas", "Edamame", "1 lb edamame"],
  // Amounts in other places
  ["1 cup butter (2 sticks) softened", "Butter", "Margarine", "1 cup margarine (2 sticks) softened"],
  ["2 cups black (dry) beans, rinsed", "Black beans", "Pinto beans", "2 cups pinto beans (dry), rinsed"],
  ["Chicken breast 2 lb", "Chicken breast", "Chicken thighs", "Chicken thighs 2 lb"],
  ["Tomatoes (14 oz, diced)", "Tomatoes", "Tomatillos", "Tomatillos (14 oz, diced)"],
  // One of two
  ["2 tbsp butter or margarine", "Butter", "Ghee", "2 tbsp ghee or margarine"],
  ["2 tbsp butter or margarine", "Margarine", "Ghee", "2 tbsp butter or ghee"],
  // Capitals as in the line, and a brand keeps its own
  ["2 tbsp butter", "Butter", "Kerrygold butter", "2 tbsp Kerrygold butter"],
  ["2 cups Flour", "Flour", "Bread flour", "2 cups Bread flour"],
  ["1 1/2 lb small potatoes, halved", "Potatoes", "Sweet potatoes", "1 1/2 lb small sweet potatoes, halved"],
  ["1 lb frozen peas", "Peas", "Green Giant peas", "1 lb frozen Green Giant peas"],
  ["1 tsp cumin", "Cumin", "Asafoetida", "1 tsp asafoetida"],
  ["1 lb ground beef", "Ground beef", "Impossible burger", "1 lb Impossible burger"],
  ["1 cup ketchup", "Ketchup", "BBQ sauce", "1 cup BBQ sauce"],
  // An amount typed with the new name is the list's
  ["1 lb chicken breast", "Chicken breast", "2 lb chicken thighs", "1 lb chicken thighs"],
  ["1 cup milk", "Milk", "2% milk", "1 cup 2% milk"],
  ["1 can sprite", "Sprite", "7up", "1 can 7up"],
];
for (const [line, item, to, want] of lines) eq(`${line}: ${item} is ${to}`, renameIn(line, item, to, usual), want);

eq("one and many are the same name", sameName("Onion", "onions"), true);
eq("boneless makes another name", sameName("Chicken breast", "Boneless chicken breast"), false);

const stew = "For the stew:\n2 lb chicken breast, cubed\n2 onions\n1 cup chicken broth\n1 lb chicken breast, ground";
const known = ["Chicken breast", "Onions", "Chicken broth"];
const now = (link: string, item: string, to: string) =>
  renamedRecipe(stew, link, item, to, known, n => n, usual)?.lines.map(l => l.now) ?? null;
eq(
  "each line of the item changes",
  now("2 lb chicken breast, cubed; 1 lb chicken breast, ground", "Chicken breast", "Tofu"),
  ["2 lb tofu, cubed", "1 lb tofu, ground"],
);
eq("a line added for twice as many is the same line", now("4 onions", "Onions", "Leeks"), ["2 leeks"]);
eq("renamed a second time, the link still says which line", now("2 onions", "Leeks", "Shallots"), ["2 shallots"]);
eq("a link that fits no line: by the item's name", now("3 red onions", "Onions", "Leeks"), ["2 leeks"]);
eq("nothing to change", now("2 onions", "Onions", "Onion"), null);
eq("not in the recipe", now("1 leek", "Leeks", "Shallots"), null);
eq(
  "the other lines stay as they are",
  renamedRecipe(stew, "2 onions", "Onions", "Leeks", known, n => n, usual)?.ingredients,
  stew.replace("2 onions", "2 leeks"),
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
