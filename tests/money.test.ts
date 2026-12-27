// Money in any currency, and sizes in either system (shared/money.ts, shared/sizes.ts). npx tsx tests/money.test.ts
import {
  CURRENCIES,
  currencyOfRegion,
  currencyOfSite,
  digitsOf,
  formatMoney,
  minorOf,
  parseMoney,
  plainMoney,
  priceIn,
  storeCurrency,
} from "../shared/money.ts";
import { parseSize } from "../shared/read-size.ts";
import { baseOf, formatSize, formatUnitPrice, unitPrice } from "../shared/sizes.ts";
import { amount, parseEntry } from "../web/src/parse.ts";

let passed = 0,
  failed = 0;
const sp = (v: unknown) => JSON.stringify(v)?.replace(/[\u00a0\u202f]/g, " ");
const is = (name: string, got: unknown, want: unknown) => {
  const ok = sp(got) === sp(want);
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${sp(got)})`}`);
};

is(
  "dollars as typed",
  ["3.49", "$3.49", "3", "3.5", ".99", "1,234.56", "1,234"].map(t => parseMoney(t, "USD")),
  [349, 349, 300, 350, 99, 123456, 123400],
);
is(
  "euros as typed, with a comma or a point",
  ["3,49", "3,49 €", "€3.49", "1.234,56", "1.234", "12,5"].map(t => parseMoney(t, "EUR")),
  [349, 349, 349, 123456, 123400, 1250],
);
is(
  "yen have nothing smaller",
  ["300", "¥1,280", "1.280"].map(t => parseMoney(t, "JPY")),
  [300, 1280, 1280],
);
is("three digits for dinar", parseMoney("1.250", "KWD"), 1250);
is(
  "what is no price",
  ["", "abc", "-3", "€"].map(t => parseMoney(t, "EUR")),
  [null, null, null, null],
);
is(
  "written as each place does",
  [
    formatMoney(349, "USD", false, "en-US"),
    formatMoney(349, "EUR", false, "de-DE"),
    formatMoney(300, "JPY", false, "ja-JP"),
    formatMoney(349, "CAD", true, "en-US"),
  ],
  ["$3.49", "3,49 €", "￥300", "CA$3.49"],
);
is(
  "for a field",
  [plainMoney(123456, "USD", "en-US"), plainMoney(349, "EUR", "de-DE"), plainMoney(300, "JPY", "en-US")],
  ["1234.56", "3,49", "300"],
);
is(
  "typed as shown, it comes back the same",
  ["USD", "EUR", "JPY", "KWD"].map(c => parseMoney(plainMoney(123456, c, "de-DE"), c)),
  [123456, 123456, 123456, 123456],
);
is(
  "a store's currency by its website",
  ["rewe.de", "tesco.com", "ah.nl", "walmart.com", "metro.ca"].map(currencyOfSite),
  ["EUR", "GBP", "EUR", "", "CAD"],
);
is(
  "…what was picked first, then the website, then the household",
  [
    storeCurrency("CHF", "rewe.de", "USD"),
    storeCurrency("", "rewe.de", "USD"),
    storeCurrency("", "walmart.com", "CAD"),
    storeCurrency("", "", ""),
  ],
  ["CHF", "EUR", "CAD", "USD"],
);
is(
  "a price in a search result, by the currency's sign",
  [
    priceIn("Milk 1 gal $3.48 at", "USD"),
    priceIn("Vollmilch 1,5 % 1,09 €", "EUR"),
    priceIn("Milk £1.45", "GBP"),
    priceIn("牛乳 ¥238", "JPY"),
    priceIn("Mjölk 15,90 kr", "SEK"),
  ],
  [348, 109, 145, 238, 1590],
);
is(
  "…never another currency's, a sum off or a percentage",
  [priceIn("only 3,49 €", "USD"), priceIn("$5 off", "USD"), priceIn("save 20%", "EUR"), priceIn("$3.49", "EUR")],
  [-1, -1, -1, -1],
);
is(
  "a page's data",
  [minorOf(3.49, "EUR"), minorOf("3.49", "USD"), minorOf(300, "JPY"), minorOf("x", "USD"), minorOf(19.99, "USD")],
  [349, 349, 300, -1, 1999],
);
is("digits", ["USD", "JPY", "KWD", "TND", "XOF", "KES"].map(digitsOf), [2, 0, 3, 3, 0, 2]);
is(
  "every region has its currency",
  [CURRENCIES.length > 150, ...["US", "de", "TZ", "CO", "PS", "SN"].map(currencyOfRegion), currencyOfRegion("AQ")],
  [true, "USD", "EUR", "TZS", "COP", "ILS", "XOF", ""],
);
is(
  "a website's ending tells the currency, but for those used everywhere",
  ["rewe.de", "x.co.tz", "shop.co", "store.me", "x.io", "coles.com.au"].map(currencyOfSite),
  ["EUR", "TZS", "", "", "", "AUD"],
);
is(
  "digits of other scripts",
  [parseMoney("٣٫٤٩", "USD"), parseMoney("۳٬۵۰۰", "IRR"), parseMoney("३.४९", "INR"), parseMoney("３.４９", "USD")],
  [349, 3500, 349, 349],
);
is(
  "…in an entry, where a name keeps its own",
  [parseEntry("٢ حليب"), parseEntry("نوع ٣ أرز")].map(e => [e.qty, e.name]),
  [
    [2, "حليب"],
    [1, "نوع ٣ أرز"],
  ],
);
is(
  "a size as the region writes it, read back the same",
  [
    formatSize({ qty: 1.5, unit: "kg" }, null, n => String(n).replace(".", ",")),
    parseSize("1,5 kg")?.qty,
    parseSize("0,25 L")?.qty,
  ],
  ["1,5 kg", 1.5, 0.25],
);

is(
  "metric sizes",
  ["500 g", "1,5 L", "0.75l", "6 x 1,5 L", "33 cl", "1 kg", "Joghurt 3,5% 500g", "1,000 kg", "12 x 330 ml"].map(t => {
    const s = parseSize(t);
    return s && `${s.qty} ${s.unit}`;
  }),
  ["500 g", "1.5 L", "0.75 L", "9 L", "330 mL", "1 kg", "500 g", "1 kg", "3960 mL"],
);
is(
  "US sizes as before",
  ["64 oz", "1/2 gal", "12 pack, 12 fl oz cans", "1,000 ct"].map(t => {
    const s = parseSize(t);
    return s && `${s.qty} ${s.unit}`;
  }),
  ["64 oz", "0.5 gal", "144 fl oz", "1000 ct"],
);
const eur = (c: number) => formatMoney(c, "EUR", false, "de-DE"),
  usd = (c: number) => formatMoney(c, "USD", false, "en-US");
is(
  "a price for a kilo and a litre",
  [
    formatUnitPrice(unitPrice(199, { qty: 500, unit: "g" }), "metric", eur, false),
    formatUnitPrice(unitPrice(109, { qty: 1, unit: "L" }), "metric", eur, false),
    formatUnitPrice(unitPrice(300, { qty: 6, unit: "ct" }), "metric", eur, false),
  ],
  ["3,98 €/kg", "1,09 €/L", "0,50 €/ea"],
);
is(
  "…and for an ounce, in cents",
  [
    formatUnitPrice(unitPrice(598, { qty: 96, unit: "fl oz" }), "us", usd, true),
    formatUnitPrice(unitPrice(1379, { qty: 28, unit: "ct" }), "us", usd, true),
  ],
  ["6.2¢/oz", "49¢/ea"],
);
is("a kilo and a pound compare", Math.round(baseOf({ qty: 1, unit: "kg" })!.amount), 35);
is(
  "typed amounts with a part of a unit",
  ["1.5 kg potatoes", "1,5 L Milch", "0.5 lb ham", "500 g flour", "2 kg rice"].map(t => {
    const e = parseEntry(t);
    return `${amount(e.qty, e.unit)} ${e.name}`;
  }),
  ["1500 g Potatoes", "1500 mL Milch", "8 oz Ham", "500 g Flour", "2 kg Rice"],
);
is(
  "names in any script",
  ["2 牛乳", "Крупа (гречка)", "3 Äpfel"].map(t => {
    const e = parseEntry(t);
    return [e.name, e.qty, e.note];
  }),
  [
    ["牛乳", 2, ""],
    ["Крупа", 1, "гречка"],
    ["Äpfel", 3, ""],
  ],
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
