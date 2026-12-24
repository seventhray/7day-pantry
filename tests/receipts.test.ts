// Receipt arithmetic (no model): npx tsx tests/receipts.test.ts The model copies printed numbers; tidy() turns them
// into lines. These are the cases the model got wrong on a test receipt.
import { tidy } from "../gateway/receipts.ts";
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? `  (${extra})` : ""}`);
};
const line = (x: object) => ({
  text: "",
  name: "Thing",
  match: "",
  price: 0,
  qty: 1,
  each: 0,
  discount: 0,
  size: "",
  weight: "",
  perWeight: 0,
  ...x,
});

const r = tidy(
  {
    store: "WALMART",
    date: "2026-12-18",
    subtotal: 44.99,
    total: 45.83,
    lines: [
      line({ name: "Whole milk", match: "Milk", price: 3.48, size: "1 gal", code: "0078 7423 5186" }),
      line({
        name: "Bananas",
        match: "Bananas",
        price: 1.34,
        weight: "2.31 lb",
        perWeight: 0.58,
        code: "000000004011",
      }),
      line({ name: "Eggs", price: 4.27, size: "18 ct", code: "GV-123" }),
      // the "2 @ 1.24" put on the wrong line
      line({ name: "Coffee", match: "Coffee", price: 12.98, qty: 2, each: 1.24, size: "40 oz" }),
      line({ name: "Black beans", price: 2.48 }),
      line({ name: "Chicken", price: 9.47, discount: 1.0, size: "2.5 lb" }),
      line({ name: "Paper towels", price: 11.97, size: "6 ct" }),
      line({ name: "Mystery", match: "Not a household item", price: 0 }),
    ],
  },
  ["Milk", "Bananas", "Coffee"],
);
const by = (n: string) => r.lines.find(l => l.name === n)!;
check(
  "a misplaced quantity line moves to the line it explains",
  by("Coffee").qty === 1 && by("Coffee").each === 1298 && by("Black beans").qty === 2 && by("Black beans").each === 124,
);
check(
  "a coupon comes off its line's total, not its price of one",
  by("Chicken").total === 847 && by("Chicken").each === 947,
);
check(
  "weighed food keeps its price per pound and weight",
  by("Bananas").each === 58 && by("Bananas").weight === "2.31 lb" && by("Bananas").total === 134,
);
check("the lines add up to the subtotal", r.adds && r.sum === 4499, `${r.sum}`);
check("a line with no price is dropped", !r.lines.some(l => l.name === "Mystery"));
check("a match must be one of the household's items", by("Eggs").match === "" && by("Whole milk").match === "Milk");
const short = tidy({ store: "X", date: "", subtotal: 10, total: 0, lines: [line({ price: 4 })] }, []);
check("lines short of the subtotal are flagged", !short.adds && short.sum === 400 && short.subtotal === 1000);
check("a bad date is left out", short.date === "");
check("a barcode number keeps its digits, spaces dropped", by("Whole milk").code === "007874235186");
check("a code that isn't digits is dropped", by("Eggs").code === "");
check("a produce code padded with zeros becomes the plain code", by("Bananas").code === "4011");
process.exit(failed ? 1 : 0);
