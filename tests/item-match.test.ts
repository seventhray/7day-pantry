// Items entered under two names (shared/item-match.ts).
import { itemTwins } from "../shared/item-match.ts";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const twin = (...names: string[]) =>
  itemTwins(names.map(name => ({ name })))
    .map(t => `${t.how}: ${t.a.name} / ${t.b.name}`)
    .join(", ");
for (const [a, b, how] of [
  ["Egg", "Eggs", "same"],
  ["Tortilla chips", "Chips, tortilla", "same"],
  ["Half & half", "Half and half", "same"],
  ["Dish soap", "Dishsoap", "same"],
  ["Jalapeño", "Jalapenos", "same"],
  ["हरी मिर्च", "मिर्च हरी", "same"],
  ["Brocoli", "Broccoli", "typo"],
  ["Mozzarella", "Mozzerella", "typo"],
  ["Carrots", "Baby carrots", "more"],
  ["Oat bars", "Fruit & oat bars", "more"],
] as const)
  check(`${a} and ${b}: ${how}`, twin(a, b).startsWith(`${how}: `), twin(a, b) || "nothing");
for (const [a, b] of [
  ["Milk", "Milk chocolate"],
  ["Rice", "Rice vinegar"],
  ["Peas", "Pears"],
  ["Beef broth", "Chicken broth"],
  ["Corn", "Cork"],
  ["Batteries AA 8", "Batteries AA 4"],
  ["Lime", "Lemon"],
  ["दाल", "दूल"], // only the vowel differs
] as const)
  check(`${a} and ${b} are two items`, twin(a, b) === "", twin(a, b));
check("the surest come first", twin("Carrots", "Baby carrots", "Egg", "Eggs").startsWith("same: Egg / Eggs"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
