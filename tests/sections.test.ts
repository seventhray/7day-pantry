// The section an item goes to by its name.
import { guessSection } from "../shared/sections.ts";
let failed = 0;
for (const [name, want] of [
  ["Milk", "Dairy & Eggs"],
  ["2% milk", "Dairy & Eggs"],
  ["Peanut butter", "Pantry"],
  ["Bananas", "Produce"],
  ["Eggs", "Dairy & Eggs"],
  ["Chicken thighs", "Meat & Seafood"],
  ["Toilet paper", "Household"],
  ["Paper towels", "Household"],
  ["Frozen peas", "Frozen"],
  ["Ice cream", "Frozen"],
  ["Coffee", "Pantry"],
  ["Dog food", "Pets"],
  ["Sparkling water", "Drinks"],
  ["Widget", ""],
  ["Sourdough bread", "Bakery"],
  ["Cream cheese", "Dairy & Eggs"],
  ["Barbecue sauce", "Pantry"],
] as const) {
  const got = guessSection(name),
    ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} -> ${got || "(none)"}${ok ? "" : `, wanted ${want || "(none)"}`}`);
}
const extra: [string, boolean][] = [
  [
    "accents don't hide a match (Jalapeño peppers, Crème fraîche)",
    guessSection("Jalapeño peppers") === "Produce" && guessSection("Crème fraîche") === guessSection("Creme fraiche"),
  ],
  [
    "a name in another script works (no section, no error)",
    guessSection("牛奶") === "" && guessSection("Молоко") === "",
  ],
];
for (const [what, ok] of extra) {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
}
process.exit(failed ? 1 : 0);
