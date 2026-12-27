// Any store and its website (shared/stores.ts): what is typed, search links, product pages. npx tsx
// tests/anystore.test.ts
import {
  KNOWN_STORES,
  STORE_KINDS,
  domainOf,
  goodSearch,
  kindOfSite,
  learnSearch,
  plainStore,
  productPage,
  readsPrice,
  searchLink,
  siteOf,
} from "../shared/stores.ts";
import { STORE_LIST } from "../shared/store-list.ts";
import { chainOf, chainOfSite, nearChain, suggestStores } from "../shared/known-stores.ts";

let passed = 0,
  failed = 0;
const is = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${JSON.stringify(got)})`}`);
};

is(
  "a website from what people type",
  ["wegmans.com", "https://www.Wegmans.com/shop?x=1", " www.shop.example.co.uk/ "].map(siteOf),
  ["wegmans.com", "wegmans.com", "shop.example.co.uk"],
);
is(
  "…and not from what is none",
  ["", "corner store", "localhost", "192.168.4.40", "http://[::1]/", "javascript:alert(1)", "a..com"].map(siteOf),
  ["", "", "", "", "", "", ""],
);
is("a built-in store by its website", ["walmart.com", "grocery.walmart.com", "notwalmart.com"].map(kindOfSite), [
  "walmart",
  "walmart",
  "other",
]);
const site = "example-market.com";
is(
  "a search page learned from a search for milk",
  learnSearch("https://www.example-market.com/search?q=milk&page=1"),
  "https://www.example-market.com/search?q=%s&page=1",
);
is(
  "…from the words, not the store's own name",
  learnSearch("https://milkbarn.com/find/milk"),
  "https://milkbarn.com/find/%s",
);
is(
  "…and nothing without the word, or only in the name",
  [learnSearch("https://example-market.com/search?q=eggs"), learnSearch("https://milkbarn.com/find")],
  ["", ""],
);
is(
  "a search page must be on the website",
  [
    goodSearch("https://www.example-market.com/s?q=%s", site),
    goodSearch("https://evil.example/s?q=%s", site),
    goodSearch("http://example-market.com/s?q=%s", site),
    goodSearch("https://example-market.com.evil.example/%s", site),
    goodSearch("https://example-market.com@evil.example/%s", site),
  ],
  [true, false, false, false, false],
);
is(
  "search: the store's own page",
  searchLink({ kind: "other", site, search: "https://www.example-market.com/s?q=%s" }, "2% milk & eggs"),
  "https://www.example-market.com/s?q=2%25%20milk%20%26%20eggs",
);
is(
  "…a known store's",
  searchLink({ kind: "other", site: "target.com" }, "milk"),
  "https://www.target.com/s?searchTerm=milk",
);
is(
  "…else a web search of that site",
  searchLink({ kind: "other", site }, "milk"),
  "https://duckduckgo.com/?q=site%3Aexample-market.com%20milk",
);
is("…and none without a website", searchLink({ kind: "other" }, "milk"), "");
is(
  "product pages by their address",
  [
    "https://www.wegmans.com/shop/product/12345-Milk",
    "https://x.com/p/whole-milk/A-123",
    "https://x.com/organic-whole-milk",
    "https://x.com/search/milk",
    "https://x.com/c/dairy",
    "https://x.com/",
    "https://x.com/recipes/milk-bread",
    "https://x.com/store-locator",
  ].map(productPage),
  [2, 2, 1, 0, 0, 0, 0, 0],
);
is(
  "a price is tried anywhere but where tools are turned away",
  [
    "https://www.wegmans.com/shop/product/1",
    "https://www.walmart.com/ip/1",
    "https://www.bjs.com/product/1",
    "https://www.samsclub.com/ip/1",
    "http://x.com/p/1",
  ].map(readsPrice),
  [true, false, false, true, false],
);
is(
  "suggestions as a name is typed",
  [
    suggestStores("whole")[0]?.[0],
    suggestStores("heb")[0]?.[0],
    suggestStores("trader joes")[0]?.[0],
    suggestStores("").length,
    suggestStores("zzz").length,
  ],
  ["Whole Foods", "H-E-B", "Trader Joe's", 0, 0],
);
is(
  "…and in Germany no website of another country's Aldi, but the only one Asda has",
  [suggestStores("aldi", "EUR", "DE")[0], suggestStores("aldi", "EUR", "IE")[0], suggestStores("asda", "EUR", "DE")[0]],
  [
    ["Aldi", ""],
    ["Aldi", "aldi.ie"],
    ["Asda", "asda.com"],
  ],
);
is(
  "…those where the household is first, each with its website there",
  [suggestStores("aldi", "GBP")[0], suggestStores("target", "AUD")[0], suggestStores("wool", "NZD")[0]],
  [
    ["Aldi", "aldi.co.uk"],
    ["Target", "target.com.au"],
    ["Woolworths", "woolworths.co.nz"],
  ],
);
is(
  "every chain has a name, a country and good websites, and is there once",
  STORE_LIST.filter(
    ([name, where]) => !name.trim() || !/^(?:(?:us|ca|gb|ie|au|nz|za)(?::[a-z0-9.-]+\.[a-z]+)?(?: |$))+$/.test(where),
  )
    .map(x => x[0])
    .concat(STORE_LIST.length === new Set(STORE_LIST.map(x => plainStore(x[0]))).size ? [] : ["twice"]),
  [],
);
is(
  "a chain by its name, however it is printed",
  [
    "WALMART SUPERCENTER",
    "M&S",
    "TESCO EXPRESS",
    "THE HOME DEPOT",
    "Paul's Corner Shop",
    "Main Street Deli",
    "Target",
  ].map(chainOf),
  ["Walmart", "Marks & Spencer", "Tesco", "Home Depot", "", "", "Target"],
);
is(
  "…or by its website, or a letter or two off, when only one is that near",
  [chainOfSite(["visit www.tesco.com/feedback"]), nearChain(["OSTCO"]), nearChain(["MILK"]), nearChain(["GROCERY"])],
  ["Tesco", "Costco", "", ""],
);
is(
  "every known store has a proper website and search page",
  KNOWN_STORES.filter(([, s, q]) => siteOf(s) !== s || (q && !goodSearch(q, s))).map(x => x[0]),
  [],
);
is("…and none twice", new Set(KNOWN_STORES.map(x => x[1])).size, KNOWN_STORES.length);
is(
  "a store's domain",
  [domainOf({ kind: "aldi" }), domainOf({ kind: "other", site }), domainOf({ kind: "other" })],
  [STORE_KINDS.aldi.domain, site, ""],
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
