// Pasted product links: npx tsx tests/paste.test.ts
import { storeOfLink } from "../shared/known-stores.ts";
import { itemName, itemsIn } from "../shared/link-name.ts";
import { numberInLink, readPastedLink, readsPrice } from "../shared/stores.ts";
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
const long = "https://www.target.com/p/oat-milk/-/A-1" + "?from=" + "x".repeat(700);
eq(long, { url: "https://www.target.com/p/oat-milk/-/A-1", product: "Oat milk" });

const is = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` → ${JSON.stringify(got)}`}`);
};
// The item a product is called, when its link is pasted where items are added
for (const [product, name] of [
  ["Great Value Whole Milk 1 Gallon 128 fl oz", "Great Value Whole Milk"],
  ["Folgers Classic Roast Ground Coffee, Medium Roast, 40.3-Ounce", "Folgers Classic Roast Ground Coffee"],
  ["Friendly farms 2 reduced fat milk", "Friendly farms 2 reduced fat milk"],
  ["Bounty, Paper Towels, 12 Rolls", "Bounty Paper Towels"],
  ["Member's Mark Coffee (40 oz)", "Member's Mark Coffee"],
  ["Coca-Cola Zero Sugar 12 x 12 fl oz", "Coca-Cola Zero Sugar"],
  ["7 Grain bread", "7 Grain bread"],
  ["", ""],
] as const)
  is(`the item of "${product}"`, itemName(product), name);
is("items it may be", itemsIn("Great Value Whole Milk 1 Gallon", ["Milk", "Whole milk", "Almond milk", "Eggs"]), [
  "Whole milk",
  "Milk",
]);
is("…one or several", itemsIn("Fresh Banana Each", ["Bananas", "Ban"]), ["Bananas"]);
// The store a link is of
const shop = (name: string, kind = "other", site = "") => ({ name, kind, site });
const of = (url: string, ...stores: ReturnType<typeof shop>[]) => {
  const at = storeOfLink(url, stores);
  return at && (at.store ? at.store.name : [at.name, at.site]);
};
is("a store of the household, by its website", of("https://www.walmart.com/ip/x/1", shop("Wally", "walmart")), "Wally");
is("…by another website of its own", of("https://shop.wegmans.com/p/1", shop("W", "other", "wegmans.com")), "W");
is("…by its chain, without a website", of("https://www.target.com/p/x", shop("Target")), "Target");
is("…by a short link", of("https://a.co/d/3xYz9", shop("Amazon", "amazon")), "Amazon");
is("a chain it doesn't have", of("https://www.target.com/p/x", shop("Aldi", "aldi")), ["Target", "target.com"]);
is("any other website", of("https://www.corner-shop.example.com/p/1"), [
  "corner-shop.example.com",
  "corner-shop.example.com",
]);
is("the page of a short link may be read", readsPrice("https://a.co/d/3xYz9"), true);
is("…and no search page", readsPrice("https://www.amazon.com/s?k=milk"), false);
for (const [url, number] of [
  ["https://www.walmart.com/ip/730623278?from=12345678", "730623278"],
  ["https://www.target.com/p/-/A-13276134", "13276134"],
  ["https://www.amazon.com/dp/B00ABC1234/ref=sr_1_1", "B00ABC1234"],
  ["https://www.corner-shop.example/p/milk-2", ""],
  ["https://a.co/d/3xYz9", ""],
] as const)
  is(`the number in ${url}`, numberInLink(url), number);
process.exit(failed ? 1 : 0);
