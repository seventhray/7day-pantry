// The add box: what is typed, taken apart into a name, an amount and a note.
import { parseEntry } from "../web/src/parse.ts";
let failed = 0;
const eq = (text: string, want: object) => {
  const got = parseEntry(text),
    ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${JSON.stringify(text)}${ok ? "" : `  got ${JSON.stringify(got)}`}`);
};
// A thousand, by what is measured: the sign may be either.
eq("1,000 g sugar", { name: "Sugar", qty: 1000, unit: "g", note: "" });
eq("1.000 g sugar", { name: "Sugar", qty: 1000, unit: "g", note: "" });
eq("sugar 1,500 ml", { name: "Sugar", qty: 1500, unit: "mL", note: "" });
eq("1,500 kg beef", { name: "Beef", qty: 1500, unit: "g", note: "" });
eq("Vitamin D 1,000 IU", { name: "Vitamin D 1,000 IU", qty: 1, unit: "", note: "" });
eq("milk", { name: "Milk", qty: 1, unit: "", note: "" });
eq("2 milk", { name: "Milk", qty: 2, unit: "", note: "" });
eq("2x milk", { name: "Milk", qty: 2, unit: "", note: "" });
eq("milk x3", { name: "Milk", qty: 3, unit: "", note: "" });
eq("eggs (large)", { name: "Eggs", qty: 1, unit: "", note: "large" });
eq("  12   eggs  (large, brown) ", { name: "Eggs", qty: 12, unit: "", note: "large, brown" });
eq("7up", { name: "7up", qty: 1, unit: "", note: "" });
// Product names that start with a number keep it
eq("7 Up", { name: "7 Up", qty: 1, unit: "", note: "" });
eq("2 7 Up", { name: "7 Up", qty: 2, unit: "", note: "" });
eq("3 Musketeers", { name: "3 Musketeers", qty: 1, unit: "", note: "" });
eq("9 grain bread", { name: "9 grain bread", qty: 1, unit: "", note: "" });
eq("5 spice powder", { name: "5 spice powder", qty: 1, unit: "", note: "" });
eq("15 bean soup", { name: "15 bean soup", qty: 1, unit: "", note: "" });
eq("2% milk", { name: "2% milk", qty: 1, unit: "", note: "" });
eq("milk (2%)", { name: "Milk", qty: 1, unit: "", note: "2%" });
eq("2 lb ground beef", { name: "Ground beef", qty: 2, unit: "lb", note: "" });
eq("3 cans beans", { name: "Beans", qty: 3, unit: "can", note: "" });
eq("0 milk", { name: "Milk", qty: 1, unit: "", note: "" });
eq("2% milk", { name: "2% milk", qty: 1, unit: "", note: "" });
eq("2 lb chicken", { name: "Chicken", qty: 2, unit: "lb", note: "" });
eq("chicken 2 lbs", { name: "Chicken", qty: 2, unit: "lb", note: "" });
eq("3 cans black beans", { name: "Black beans", qty: 3, unit: "can", note: "" });
eq("1 gallon milk (whole)", { name: "Milk", qty: 1, unit: "gal", note: "whole" });
eq("2 bags of rice", { name: "Rice", qty: 2, unit: "bag", note: "" });
eq("2 apples", { name: "Apples", qty: 2, unit: "", note: "" });
// Fractions: "1 1/2 lb shrimp" was one "1/2 lb shrimp"
for (const [t, name, qty, unit, note] of [
  ["1 1/2 lb shrimp", "Shrimp", 24, "oz", ""],
  ["½ lb turkey", "Turkey", 8, "oz", ""],
  ["1½ lb beef", "Beef", 24, "oz", ""],
  ["beef 1 1/2 lb", "Beef", 24, "oz", ""],
  ["2 1/2 dozen eggs", "Eggs", 30, "ct", ""],
  ["1/2 watermelon", "Watermelon", 1, "", "1/2"],
  ["3/4 inch screws", "3/4 inch screws", 1, "", ""],
  ["24/7 gum", "24/7 gum", 1, "", ""],
] as const)
  eq(t, { name, qty, unit, note });
eq("12 oz. coffee", { name: "Coffee", qty: 12, unit: "oz", note: "" });
import("../web/src/parse.ts").then(({ amount }) => {
  for (const [q, u, want] of [
    [2, "", "×2"],
    [1, "", ""],
    [2, "lb", "2 lb"],
    [3, "can", "3 cans"],
    [2, "box", "2 boxes"],
    [1, "bag", "1 bag"],
    [2, "loaf", "2 loaves"],
    [2, "dozen", "2 dozen"],
    [2, "lbs", "2 lb"],
    [1, "Pounds", "1 lb"],
    [3, "Cans", "3 cans"],
    [2, "slices", "2 slices"],
    [2, "tub", "2 tubs"],
  ] as const) {
    const got = amount(q, u),
      ok = got === want;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  amount(${q}, ${u || "''"}) = ${got}`);
  }
  process.exit(failed ? 1 : 0);
});
