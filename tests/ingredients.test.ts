// Ingredient lines as list items (shared/ingredients.ts). Run: npx tsx tests/ingredients.test.ts
import { ingredientItem } from "../shared/ingredients.ts";
let failed = 0,
  passed = 0;
const cases: [string, string | null, boolean?][] = [
  ["2 cups all-purpose flour, sifted", "All-purpose flour"],
  ["1 ½ cups milk", "Milk"],
  ["1 1/2 tsp. baking powder", "Baking powder"],
  ["2 large eggs", "Eggs"],
  ["3 cloves garlic, minced", "Garlic"],
  ["1 (15 oz) can black beans, drained and rinsed", "Black beans"],
  ["1 lb ground beef", "Ground beef"],
  ["1 cup cold butter, cubed", "Cold butter"],
  ["½ cup finely chopped onion", "Onion"],
  ["2-3 tablespoons olive oil", "Olive oil"],
  ["Salt and pepper to taste", "Salt and pepper", true],
  ["1 cup water", "Water", true],
  ["For the sauce:", null],
  ["Fresh basil leaves, for garnish", "Fresh basil leaves"],
  ["8 tortillas", "Tortillas"],
  ["1 onion, diced", "Onion"],
  ["2 cups stock", "Stock"],
];
for (const [line, want, pantry] of cases) {
  const got = ingredientItem(line);
  const ok =
    want === null
      ? got === null
      : got?.name === want && got.note === line && (pantry === undefined || got.pantry === pantry);
  console.log(
    `${ok ? "PASS" : "FAIL"}  "${line}" is ${want === null ? "skipped" : `"${want}"`}${ok ? "" : `  (got ${JSON.stringify(got)})`}`,
  );
  ok ? passed++ : failed++;
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
