// Pasted product links: npx tsx tests/paste.test.ts
import { readPastedLink } from "../shared/stores.ts";
let failed = 0;
const eq = (input: string, want: { url: string; product: string } | null) => {
  const got = readPastedLink(input),
    ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${JSON.stringify(input).slice(0, 70)}${ok ? "" : ` → ${JSON.stringify(got)}`}`);
};
eq("https://www.walmart.com/ip/Great-Value-Whole-Milk-1-Gallon-128-fl-oz/10450114", {
  url: "https://www.walmart.com/ip/Great-Value-Whole-Milk-1-Gallon-128-fl-oz/10450114",
  product: "Great Value Whole Milk 1 Gallon 128 fl oz",
});
eq("https://www.amazon.com/Folgers-Classic-Medium-Ground-Coffee/dp/B00I8GR4Q4?th=1", {
  url: "https://www.amazon.com/Folgers-Classic-Medium-Ground-Coffee/dp/B00I8GR4Q4?th=1",
  product: "Folgers Classic Medium Ground Coffee",
});
eq("https://www.aldi.us/store/aldi/products/17432-friendly-farms-2-reduced-fat-milk", {
  url: "https://www.aldi.us/store/aldi/products/17432-friendly-farms-2-reduced-fat-milk",
  product: "Friendly farms 2 reduced fat milk",
});
eq("Member's Mark Coffee, 40 oz - https://www.samsclub.com/ip/x/1749", {
  url: "https://www.samsclub.com/ip/x/1749",
  product: "Member's Mark Coffee, 40 oz",
});
eq("  https://a.co/d/3xYz9  ", { url: "https://a.co/d/3xYz9", product: "" });
eq("milk", null);
eq("http://insecure.example/x", null);
process.exit(failed ? 1 : 0);
