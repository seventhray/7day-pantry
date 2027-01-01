// Package sizes: npx tsx tests/sizes.test.ts
import { parseSize, readSize, typedSize, packFrom } from "../shared/read-size.ts";
import { asPack, printedOf, formatSize, baseOf, unitPrice, formatUnitPrice } from "../shared/sizes.ts";
import { formatMoney } from "../shared/money.ts";
const perOz = (u: ReturnType<typeof unitPrice>) =>
  formatUnitPrice(u, "us", n => formatMoney(n, "USD", false, "en-US"), true);
let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`,
  );
};
eq("64 oz", parseSize("Friendly Farms Lactose Free Milk, 64 oz"), { qty: 64, unit: "oz" });
eq("96 fl oz", parseSize("Fairlife Lactose-Free 2% Milk 96 Fl. Oz"), { qty: 96, unit: "fl oz" });
eq("1 Gallon", parseSize("Great Value Whole Milk, 1 Gallon"), { qty: 1, unit: "gal" });
eq("12 x 12 fl oz", parseSize("Coca-Cola 12 x 12 fl oz cans"), { qty: 144, unit: "fl oz" });
eq("12-pack", parseSize("Coca-Cola Soda 12-Pack"), { qty: 12, unit: "pack" });
eq("pack of 6", parseSize("Paper Towels, Pack of 6"), { qty: 6, unit: "ct" });
eq("40 count", parseSize("Folgers K-Cup Pods, 40 Count"), { qty: 40, unit: "ct" });
eq("2.5 lb", parseSize("Ground Beef 2.5 lb tray"), { qty: 2.5, unit: "lb" });
eq("no size", parseSize("Bananas"), null);
for (const [said, qty, unit] of [
  ["3 feet", 3, "ft"],
  ["3ft.", 3, "ft"],
  ["3'", 3, "ft"],
  ["1,5 m", 1.5, "m"],
  ["12 inches", 12, "in"],
  ["75 sq ft", 75, "sq ft"],
  ["2 sleeves", 2, "sleeves"],
  ["64 oz", 64, "oz"],
  ["2 dozen", 24, "ct"],
] as const)
  eq(`"${said}" typed as a size`, typedSize(said)?.size, { qty, unit });
eq("what is no size, typed as one", [typedSize("big"), typedSize("0 feet"), typedSize("3")], [null, null, null]);
eq("a length in a product's name is no size", parseSize("USB Cable 3 ft"), null);
eq("a number that is not a size", parseSize("7up"), null);
eq("a gallon is 128 oz", baseOf({ qty: 1, unit: "gal" }), { family: "oz", amount: 128, volume: true });
eq(
  "meat is by the pound, milk never",
  [
    formatUnitPrice(
      unitPrice(349, { qty: 1, unit: "lb" }),
      "us",
      n => formatMoney(n, "USD", false, "en-US"),
      true,
      true,
    ),
    formatUnitPrice(
      unitPrice(598, { qty: 24, unit: "oz" }),
      "us",
      n => formatMoney(n, "USD", false, "en-US"),
      true,
      true,
    ),
    formatUnitPrice(
      unitPrice(429, { qty: 1, unit: "gal" }),
      "us",
      n => formatMoney(n, "USD", false, "en-US"),
      true,
      true,
    ),
  ],
  ["$3.49/lb", "$3.99/lb", "3.4¢/oz"],
);
eq("64 oz at $4.29 is 6.7¢/oz", perOz(unitPrice(429, { qty: 64, unit: "oz" })), "6.7¢/oz");
eq("96 oz at $5.98 is 6.2¢/oz, the better value", perOz(unitPrice(598, { qty: 96, unit: "fl oz" })), "6.2¢/oz");
eq("a 12 pack at $6.99 is 58¢/ea", perOz(unitPrice(699, { qty: 12, unit: "pack" })), "58¢/ea");
eq("one can at $1.25 is $1.25/ea", perOz(unitPrice(125, { qty: 1, unit: "can" })), "$1.25/ea");
eq("half gallon", parseSize("Organic Valley Half Gallon Whole Milk"), { qty: 0.5, unit: "gal" });
eq("1/2 gal", parseSize("Lactaid 1/2 gal"), { qty: 0.5, unit: "gal" });
eq("a dozen eggs", parseSize("Large White Eggs, Dozen"), { qty: 12, unit: "ct" });
eq("2 dozen", parseSize("Eggs 2 dozen"), { qty: 24, unit: "ct" });
eq("12 pack of 12 fl oz cans is 144 fl oz", parseSize("Coca-Cola Classic Soda, 12 Pack, 12 fl oz Cans"), {
  qty: 144,
  unit: "fl oz",
});
eq("40 count 0.33 oz pods is 13.2 oz", parseSize("Folgers K-Cup Pods 40 count 0.33 oz"), { qty: 13.2, unit: "oz" });
eq("a 2 liter bottle", parseSize("Coca-Cola 2 Liter Bottle"), { qty: 2, unit: "L" });
eq(
  "2 L beats 12 × 12 fl oz by the ounce? 2L at $2.50 vs 144 oz at $7.99",
  [perOz(unitPrice(250, parseSize("2 Liter"))), perOz(unitPrice(799, parseSize("12 pack 12 fl oz")))],
  ["3.7¢/oz", "5.5¢/oz"],
);
eq(
  "96 oz at Sam's Club is better value than 64 oz at Aldi",
  unitPrice(598, parseSize("96 fl oz"))!.cents < unitPrice(429, parseSize("64 oz"))!.cents,
  true,
);
// Packs with a count and a measure: whether it is of each or of all is read where the text says, else guessed
const pack = (t: string) => {
  const r = readSize(t);
  return r && `${r.size.qty} ${r.size.unit}${r.pack ? `, ${r.pack.count} ${r.pack.how}${r.pack.sure ? "" : "?"}` : ""}`;
};
for (const [t, want] of [
  ["Sensodyne Whitening Toothpaste, 4 pk./6.5 oz.", "26 oz, 4 each?"],
  ["Fruit Snacks, 22 ct, 17.6 oz", "17.6 oz, 22 total?"],
  ["Fruit Snacks 90 ct./0.8 oz", "72 oz, 90 each?"],
  ["K-Cup Pods, 100 ct, 38 oz", "38 oz, 100 total?"],
  ["String Cheese 48 count 48 oz", "48 oz, 48 total?"],
  ["Spring Water, 40 pk, 16.9 fl oz", "676 fl oz, 40 each?"],
  ["Greek Yogurt 18 ct 5.3 oz", "95.4 oz, 18 each?"],
  ["Blueberry Muffins, 4 ct, 14 oz", "14 oz, 4 total?"],
  ["Granola Bars 12 x 1.5 oz", "18 oz, 12 each"],
  ["Granola Bars 1.5 oz x 12", "18 oz, 12 each"],
  ["Cola, 6 Pack, 12 fl oz Cans", "72 fl oz, 6 each"],
  ["Crackers 12 ct, Net Wt 18 oz", "18 oz, 12 total"],
  ["Crackers, 18 oz total, 12 packs", "18 oz, 12 total"],
  ["Tuna 5 oz each, 8 pack", "40 oz, 8 each"],
  ["Flour 5 lb", "5 lb"],
  ["Paper Towels 6 ct", "6 ct"],
  ["Joghurt 4 x 125 g", "500 g, 4 each"],
  ["Milch 6 x 1 L", "6 L, 6 each"],
] as const)
  eq(`${t}`, pack(t), want);
const four = readSize("4 pk./6.5 oz")!,
  bars = readSize("12 ct, 18 oz")!;
eq(
  "a pack as it is written, either way",
  [formatSize(four.size, four.pack), formatSize(bars.size, bars.pack), formatSize({ qty: 5, unit: "lb" }, null)],
  ["4 × 6.5 oz", "12 ct, 18 oz", "5 lb"],
);
eq(
  "…read back as the same package",
  [readSize("4 × 6.5 oz")!.size, readSize("12 ct, 18 oz")!.size],
  [four.size, bars.size],
);
eq(
  "taken the other way",
  [asPack(four.size, four.pack!, "total"), asPack(bars.size, bars.pack!, "each"), printedOf(four.size, four.pack!)],
  [
    { qty: 6.5, unit: "oz" },
    { qty: 216, unit: "oz" },
    { qty: 6.5, unit: "oz" },
  ],
);
eq(
  "a size saved before packs were kept is one by its product's name",
  [
    packFrom("Toothpaste, 4 pk./6.5 oz", { qty: 26, unit: "oz" }),
    packFrom("Fruit Snacks, 22 ct, 17.6 oz", { qty: 387.2, unit: "oz" }),
    packFrom("Flour 5 lb", { qty: 5, unit: "lb" }),
    packFrom("Toothpaste, 4 pk./6.5 oz", { qty: 7, unit: "oz" }),
  ],
  [{ count: 4, how: "each", sure: false }, { count: 22, how: "each", sure: false }, null, null],
);
process.exit(failed ? 1 : 0);
