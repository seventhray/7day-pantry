// Receipt reading from OCR text (shared/receipt-ocr.ts, gateway/receipts.ts readReceiptOcr). The fixture is what the
// OCR service (ocr/server.py) read from tests/fixtures/receipt.jpg.
//   npx tsx tests/receipt-ocr.test.ts
import fs from "node:fs";
import {
  parseOcr,
  matchKnown,
  textKey,
  plainName,
  likeness,
  saysOnly,
  type Ocr,
  type Receipt,
  dateIn,
} from "../shared/receipt-ocr.ts";
import { readReceiptOcr, tidy } from "../gateway/receipts.ts";
import { digitsOf, usualTax } from "../shared/money.ts";
import { readableName } from "../shared/receipt-words.ts";
import {
  codesOf,
  composeReceipt,
  countedIn,
  IGNORED,
  receiptPrint,
  toldOf,
  unreadLines,
  type Taught,
} from "../shared/receipt-names.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const ocr: Ocr = JSON.parse(fs.readFileSync(new URL("./fixtures/receipt-ocr.json", import.meta.url), "utf8"));

// Rows: a tilted photo's boxes back on their printed rows
const rows = parseOcr(ocr).rows;
check(
  "a product's name, barcode and price are one row, though the photo is tilted",
  rows.includes("GV WHL MLK GAL 007874235186 3.48 N"),
);
check("…and the totals keep their rows", rows.includes("SUBTOTAL 44.99") && rows.includes("TOTAL 45.83"));

// Reading the rows
const r = parseOcr(ocr);
const by = (t: string) => r.lines.find(l => l.text === t);
check(
  "every product is found, nothing else",
  r.lines.map(l => l.text).join("|") ===
    "GV WHL MLK GAL|BANANAS|GV LG EGGS 18CT|MM COFFEE 400Z|GV BLK BEANS|CHKN BRST 2.5LB|BOUNTY 6 DBL RL",
  r.lines.map(l => l.text).join("|"),
);
check(
  "the store, date, subtotal and total",
  r.store === "Walmart" && r.date === "2026-12-18" && r.subtotal === 44.99 && r.total === 45.83,
);
check("a barcode is kept apart from the words", by("GV WHL MLK GAL")?.code === "007874235186");
check(
  "weighed food takes its price and weight from the row below",
  by("BANANAS")?.price === 1.34 && by("BANANAS")?.weight === "2.31 lb" && by("BANANAS")?.perWeight === 0.58,
);
check("a coupon is a discount on the product with its barcode", by("CHKN BRST 2.5LB")?.discount === 1);
check(
  "sizes are read, 400Z as 40 oz",
  by("GV LG EGGS 18CT")?.size === "18 ct" &&
    by("MM COFFEE 400Z")?.size === "40 oz" &&
    by("CHKN BRST 2.5LB")?.size === "2.5 lb",
);
const rowsOnly = (texts: string[]): Ocr => ({
  width: 600,
  height: 40 * texts.length,
  lines: texts.map((t, i) => ({ text: t, box: [10, i * 40, 400, i * 40 + 30], conf: 1 })),
});
const other = parseOcr(
  rowsOnly([
    "TRADER JOE'S",
    "BANANA EACH 0.29",
    "ORGANIC SPINACH",
    "2.99",
    "2 @ 1.99",
    "PEANUT BUTTER 3.98",
    "SUBTOTAL $7.26",
    "TAX $0.00",
    "TOTAL $7.26",
    "VISA $7.26",
    "01/05/2027",
  ]),
);
check(
  "another store's layout: a name with its price on the next row",
  other.lines.some(l => l.text === "ORGANIC SPINACH" && l.price === 2.99),
  JSON.stringify(other.lines),
);
const otherTidy = tidy({ ...other, lines: other.lines.map(l => ({ ...l, name: l.text })) }, []);
check(
  "…a quantity line (on the product it explains, after tidy), the dollar signs, the date",
  otherTidy.lines.find((l: any) => l.text === "PEANUT BUTTER")?.qty === 2 &&
    other.subtotal === 7.26 &&
    other.total === 7.26 &&
    other.date === "2027-01-05" &&
    otherTidy.adds,
);
check("…and payment and tax rows are not products", other.lines.length === 3);

// Names from the household's items
const known = [
  "Milk",
  "Whole milk",
  "Bananas",
  "Eggs",
  "Chicken breast",
  "Black beans",
  "Coffee",
  "Paper towels",
  "Gravy",
  "Lettuce",
];
check(
  "abbreviations name the household's item, the fullest one first",
  matchKnown("GV WHL MLK GAL", known) === "Whole milk" && matchKnown("CHKN BRST 2.5LB", known) === "Chicken breast",
);
check(
  "…a brand's letters do not name an item (GV is not Gravy)",
  matchKnown("GV", known) === "" && matchKnown("GV BLK BEANS", known) === "Black beans",
);
check("…and a line with no item's words names nothing", matchKnown("BOUNTY 6 DBL RL", known) === "");
check(
  "…nor letters scattered in a longer word (cars are not crackers)",
  matchKnown("TOY CARS", ["Crackers"]) === "" &&
    matchKnown("CRKRS", ["Crackers"]) === "Crackers" &&
    matchKnown("TOMTO SAUCE", ["Tomato sauce"]) === "Tomato sauce",
);
check(
  "dictionary words drop barcodes and marks",
  textKey("GV WHL MLK GAL 007874235186") === "GV WHL MLK GAL" && textKey("Trader Joe's O.J.") === "TRADER JOE S O J",
);
check("a plain name from the words", plainName("BOUNTY 6 DBL RL") === "Bounty 6 dbl rl");

// The whole reading: dictionary, barcode, the household's words, then the line's own, written out
const read = readReceiptOcr(ocr, known, {
  names: new Map([["MM COFFEE 400Z", "Coffee"]]),
  codes: new Map([["4011", "Bananas"]]),
});
const line = (t: string) => read?.receipt.lines.find((l: any) => l.text === t);
check(
  "a receipt read from OCR adds up to its subtotal",
  !!read?.sure && read.receipt.sum === 4499 && read.receipt.subtotal === 4499,
  JSON.stringify(read?.receipt.sum),
);
check(
  "the dictionary and a saved barcode name their lines",
  line("MM COFFEE 400Z")?.match === "Coffee" && line("BANANAS")?.match === "Bananas",
);
check(
  "a line nobody taught is the household's item when its words, written out, say so",
  line("BOUNTY 6 DBL RL")?.match === "Paper towels" && line("GV BLK BEANS")?.match === "Black beans",
  JSON.stringify(read?.receipt.lines.map(l => [l.text, l.name, l.match])),
);
check("every line has a name", read?.receipt.lines.length === 7 && read.receipt.lines.every(l => l.name));
check(
  "the quantity line ends up on the product it explains",
  line("GV BLK BEANS")?.qty === 2 && line("GV BLK BEANS")?.each === 124 && line("MM COFFEE 400Z")?.qty === 1,
);
check("a coupon lowers its line's total", line("CHKN BRST 2.5LB")?.total === 847);
// Currency: a receipt is read in its store's, and its amounts say what they are in
{
  const wide = parseOcr(
    rowsOnly([
      "ALDI",
      "ICE CREAM 3.99 1",
      "RAISIN BRAN 4.00",
      "Sub t o t a 1 7.99",
      "To t a 1 7.99",
      "C as h 20.00",
      "C h an ge 12.01",
    ]),
  );
  check(
    "words printed wide are read as one, and a stray mark after a price doesn't cost the price",
    wide.lines.map(l => `${l.text} ${l.price}`).join() === "ICE CREAM 3.99,RAISIN BRAN 4" &&
      wide.subtotal === 7.99 &&
      wide.total === 7.99,
    JSON.stringify([wide.lines, wide.subtotal, wide.total]),
  );
  const named = (rows: string[], stores: string[]) =>
    parseOcr(rowsOnly([...rows, "MILK 3.48", "TOTAL 3.48"]), stores).store;
  check(
    "a logo read a letter or two wrong is still the household's store",
    [
      named(["OSTCO", "4365 Richmond Road"], ["Costco", "Aldi"]),
      named(["publ X"], ["Publix"]),
      named(["I\u00d6LE FOODS"], ["Whole Foods"]),
      named(["WH\u00d6LE FOODS"], ["Whole Foods"]),
    ].join() === "Costco,Publix,Whole Foods,Whole Foods",
  );
  check(
    "…and a shop with a name of its own, a short one or one between two of them isn't",
    [named(["MARIGOLD FOODS"], ["Target"]), named(["ALDO"], ["Aldi"]), named(["MARTS"], ["Marks", "Marty"])].join() ===
      "MARIGOLD FOODS,ALDO,MARTS",
  );
  check(
    "an address or a greeting is no store",
    named(["THANK YOU FOR SHOPPING", "4365 Richmond Road", "Warrensville Heights, OH"], []) === "" &&
      named(["WELCOME", "Corner Grocer"], []) === "Corner Grocer",
  );
  const near = parseOcr(
    rowsOnly(["WHOLE FOODS", "V8 FC $4.19 4", "OG STRAWBERRIES", "2 $6.99 ea 13.98", "Tota1 18.17", "Cas 20.00"]),
  );
  check(
    "a stray digit after a price, a quantity without its @, and Tota1",
    near.lines.map(l => `${l.text} ${l.qty} ${l.price}`).join() === "V8 FC 1 4.19,OG STRAWBERRIES 2 13.98" &&
      near.total === 18.17,
    JSON.stringify([near.lines, near.total]),
  );
  const pounds = parseOcr(rowsOnly(["WHOLE FOODS", "BF CHK STEW MEAT", "1.99 ]b @ $7.99 /]b 15.90", "TOTAL 15.90"]));
  check(
    "pounds are pounds when the l is read as a bracket",
    pounds.lines.length === 1 && pounds.lines[0]!.weight === "1.99 lb" && pounds.lines[0]!.price === 15.9,
    JSON.stringify(pounds.lines),
  );
}
const yen = rowsOnly(["TOKYO MART", "MILK 398", "RICE 1,280", "TOTAL 1,678", "2026-12-20"]),
  money = new Map([["Tokyo Mart", "JPY"]]);
const inYen = readReceiptOcr(yen, [], { stores: ["Tokyo Mart"], money });
check(
  "a store priced in yen is read in yen, in a dollar household",
  inYen?.receipt.currency === "JPY" &&
    inYen.receipt.lines.map(l => l.total).join() === "398,1280" &&
    inYen.receipt.total === 1678,
  JSON.stringify(inYen?.receipt),
);
check("…and a dollar receipt says dollars", read?.receipt.currency === "USD");
const three = {
  ...inYen!.receipt,
  currency: "USD",
  total: 39800,
  sum: 39800,
  subtotal: -1,
  lines: [{ ...inYen!.receipt.lines[0]!, total: 39800, each: 39800, discount: 100 }],
};
check(
  "under a store with another currency the printed numbers stay",
  countedIn(three, "USD", "JPY").lines[0]!.total === 398 &&
    countedIn(three, "USD", "JPY").subtotal === -1 &&
    countedIn(countedIn(three, "USD", "JPY"), "JPY", "KWD").total === 398000 &&
    countedIn(three, "USD", "EUR").total === 39800,
);
check(
  "one receipt has one print, whatever its words were read as",
  receiptPrint(read!.receipt) ===
    receiptPrint({ ...read!.receipt, lines: [...read!.receipt.lines].reverse().map(l => ({ ...l, text: "x" })) }) &&
    receiptPrint(read!.receipt).length === 16 &&
    receiptPrint(read!.receipt) !== receiptPrint({ ...read!.receipt, date: "2026-12-19" }) &&
    receiptPrint({ ...read!.receipt, total: -1 }) === "",
);
check(
  "a coupon is kept with its line",
  line("CHKN BRST 2.5LB")?.discount === 100,
  JSON.stringify(line("CHKN BRST 2.5LB")),
);
// Learned words a letter off are the same words: what is misread is one letter, the same way each time
const learnt1 = new Map([
    ["BANANAS LRW", "Bananas"],
    ["2 LB SHREDS", "Cheese"],
    ["SHARP SLICES", "Cheddar"],
    ["SHARP SLICED", "Ham"],
    ["OATS", "Oats"],
    ["CHEESE CRACKERS", "Crackers"],
  ]),
  told = (text: string) => toldOf({ text, code: "" }, { names: learnt1 }) ?? "";
check(
  "a letter misread is still the line learned",
  told("BANARAS LRW") === "Bananas" && told("CHEESE CRARKERS") === "Crackers" && told("BANANAS LRW") === "Bananas",
);
check(
  "…but not another number, a short word, two letters, or one of two as near",
  ["3 LB SHREDS", "OAT", "BONARAS LRW", "SHARP SLICEX"].every(t => told(t) === ""),
  ["3 LB SHREDS", "OAT", "BONARAS LRW", "SHARP SLICEX"].map(told).join("|"),
);
check(
  "a photo with no products gives nothing (the vision model reads it instead)",
  readReceiptOcr(rowsOnly(["THANK YOU", "COME AGAIN"]), known) === null,
);

// ---- one line an item, and no near misses (three cheeses came as one, and zucchini as carrots)
const shop = rowsOnly([
  "CORNER FOODS",
  "4101 Cheese Shreds 2.10",
  "4102 Sharp Shredded 2.20",
  "4103 2 lb Shreds 5.30",
  "4104 ZUCCHINI 1.40",
  "4105 ALMOND MLK 3.00",
  "4106 APPLES 4.00",
  "SUBTOTAL 18.00",
  "TOTAL 18.00",
]);
const have = ["Carrots", "Shredded sharp cheddar cheese", "Milk", "Apples"];
const cheeses = readReceiptOcr(shop, have),
  is = (t: string) => cheeses?.receipt.lines.find(l => l.text === t);
check(
  "no two lines get the same name",
  new Set(cheeses?.receipt.lines.map(l => l.name.toLowerCase())).size === cheeses?.receipt.lines.length,
  cheeses?.receipt.lines.map(l => l.name).join(),
);
check(
  "a line that says more than an item's name is another product",
  is("ALMOND MLK")?.match === "" &&
    is("ALMOND MLK")?.name === "Almond milk" &&
    is("ZUCCHINI")?.match === "" &&
    is("APPLES")?.match === "Apples",
  JSON.stringify(cheeses?.receipt.lines.map(l => [l.text, l.name, l.match])),
);
const alike = readReceiptOcr(rowsOnly(["CORNER FOODS", "SHRD CHZ 2.10", "SHREDDED CHEESE 2.20", "TOTAL 4.30"]), [
  "Shredded cheese",
]);
check(
  "of two lines like one item, the likest gets it",
  alike?.receipt.lines.map(l => l.match).join() === ",Shredded cheese",
  JSON.stringify(alike?.receipt.lines.map(l => [l.text, l.name, l.match])),
);
const others = readReceiptOcr(shop, [...have, "Zucchini", "Cheese shreds", "2 lb shreds"], {
  also: new Map([
    ["zucchini", "Carrots"],
    ["cheese shreds", "Shredded sharp cheddar cheese"],
    ["2 lb shreds", "Shredded sharp cheddar cheese"],
  ]),
});
check(
  "a line that is another name for an item is the item",
  others?.receipt.lines.find(l => l.text === "ZUCCHINI")?.match === "Carrots",
  JSON.stringify(others?.receipt.lines.map(l => [l.text, l.match])),
);
check(
  "…and an item with several names may be several lines",
  others?.receipt.lines.filter(l => l.match === "Shredded sharp cheddar cheese").length === 2,
  JSON.stringify(others?.receipt.lines.map(l => [l.text, l.match])),
);
const caps = readReceiptOcr(shop, ["CARROTS", "sharp SHREDDED", "Apples"], {
  names: new Map([["ZUCCHINI", "carrots"]]),
});
check(
  "capitals never matter, and the household's writing is kept",
  caps?.receipt.lines.find(l => l.text === "ZUCCHINI")?.match === "CARROTS" &&
    caps?.receipt.lines.find(l => l.text === "Sharp Shredded")?.match === "sharp SHREDDED",
  JSON.stringify(caps?.receipt.lines.map(l => [l.text, l.match])),
);
const learnt = readReceiptOcr(shop, have, {
  names: new Map([
    ["CHEESE SHREDS", "Shredded sharp cheddar cheese"],
    ["2 LB SHREDS", "Shredded sharp cheddar cheese"],
  ]),
});
check(
  "lines someone has taught keep their item, however many",
  learnt?.receipt.lines
    .filter(l => l.match === "Shredded sharp cheddar cheese")
    .map(l => l.text)
    .join() === "Cheese Shreds,2 lb Shreds",
  JSON.stringify(learnt?.receipt.lines.map(l => [l.text, l.match])),
);
check(
  "the likest items for a line come first",
  ["Black beans", "Cheddar", "Shredded cheese"].sort(
    (a, b) => likeness("Sharp Shredded", b) - likeness("Sharp Shredded", a),
  )[0] === "Shredded cheese" && likeness("ZUCCHINI", "Carrots") === 0,
);
// Two letters can make it another product
const named = (text: string, known: string[]) => {
  const line = {
    text,
    name: "",
    match: "",
    price: 1,
    qty: 1,
    each: 0,
    discount: 0,
    size: "",
    weight: "",
    perWeight: 0,
  };
  return composeReceipt({ ...parseOcr(rowsOnly([])), lines: [{ ...line, code: "" }] }, { known }).lines[0]!.match;
};
for (const [text, item] of [
  ["GF BREAD", "Bread"],
  ["SF SYRUP", "Syrup"],
  ["LF MILK", "Milk"],
  ["PB CRKRS", "Crackers"],
  ["PB CRKRS", "Peanut butter"],
  ["TK BACON", "Bacon"],
  ["BF JERKY", "Jerky"],
  ["DF YOGURT", "Yogurt"],
])
  check(`${text} is not taken for ${item}`, named(text!, [item!]) === "", named(text!, [item!]));
check("…a store's own brand still says nothing", named("GV MILK", ["Milk"]) === "Milk");
check(
  "…and written out or not, it is the same item",
  named("GF BREAD", ["Bread", "Gluten free bread"]) === "Gluten free bread" &&
    named("GF BREAD", ["Bread", "GF bread"]) === "GF bread" &&
    named("SF SYRUP", ["Syrup", "SF syrup"]) === "SF syrup" &&
    named("GRD BF", ["Ground beef"]) === "Ground beef" &&
    named("PB CRKRS", ["Peanut butter crackers"]) === "Peanut butter crackers",
);

// Product numbers: a barcode is the same everywhere, a store's own number is not
const numbers = codesOf([
    { code: "078742351865", store: "BJ's", item: "Whole milk" },
    { code: "410037", store: "Aldi", item: "Oats" },
    { code: "4011", store: "Aldi", item: "Bananas" },
    { code: "4129", store: "Costco", item: "Batteries" },
    { code: "4129", store: "Aldi", item: "Apples" },
    { code: "037000907015", store: "Walmart", item: "Paper towels" },
    { code: "20296000000", store: "BJ's", item: "Ground beef" },
    { code: "028400694353", store: "Kroger", item: "Chips" },
  ]),
  at = (code: string, store: string) => toldOf({ text: "", code }, { codes: numbers }, store) ?? "";
check(
  "a barcode is known at every store, also as Walmart prints it, without its check digit",
  at("078742351865", "Aldi") === "Whole milk" &&
    at("007874235186", "WALMART") === "Whole milk" &&
    at("0078742351865", "") === "Whole milk",
);
check("…and as BJ's prints it, without the zeros in front", at("3700090701", "BJ's") === "Paper towels");
check(
  "a barcode the store printed itself counts there, whatever the price in it, and nowhere else",
  at("202960012345", "BJ's") === "Ground beef" && at("20296000000", "Target") === "",
);
check(
  "a maker's barcode that starts with 02 is no store's: known everywhere, and not mixed up with the maker's others",
  at("028400694353", "Target") === "Chips" &&
    at("002840069435", "Walmart") === "Chips" &&
    at("28400694353", "BJ's") === "Chips" &&
    at("028400694360", "Kroger") === "",
  JSON.stringify([at("028400694353", "Target"), at("002840069435", "Walmart"), at("028400694360", "Kroger")]),
);
check("a store's own number counts there", at("410037", "ALDI") === "Oats");
check("…and nowhere else", at("410037", "Walmart") === "" && at("410037", "") === "");
check(
  "a produce code counts everywhere, after the store's own numbers",
  at("4011", "Walmart") === "Bananas" && at("4129", "Costco") === "Batteries" && at("4129", "Aldi") === "Apples",
);
check("a line that says only the item", saysOnly("GV WHL MLK GAL", "Whole milk") && !saysOnly("ALMOND MLK", "Milk"));

// ---- paper that is not flat (a curled receipt had every price one row down)
/**
 * A receipt as OCR boxes: product numbers and names on the left, prices in a column on the right, laid on bent paper.
 */
type Bend = (x: number, y: number) => number; // how far down a point of the page is moved
const PITCH = 42,
  W = 1100;
function paper(rows: [left: string, right?: string, middle?: string][], bend: Bend, slants = true): Ocr {
  const lines: Ocr["lines"] = [];
  const put = (t: string, x0: number, row: number) => {
    const x1 = x0 + t.length * 21,
      y = 100 + row * PITCH,
      a = bend(x0, y),
      b = bend(x1, y);
    lines.push({
      text: t,
      box: [x0, Math.round(y + Math.min(a, b)), x1, Math.round(y + 34 + Math.max(a, b))],
      conf: 0.99,
      ...(slants ? { tilt: (b - a) / (x1 - x0), high: 34 } : {}),
    });
  };
  rows.forEach(([left, right, middle], i) => {
    put(left, /^\d+ ×$/.test(left) ? 130 : 180, i);
    if (middle) put(middle, 340, i);
    if (right) put(right, 880, i);
  });
  return { width: W, height: 200 + rows.length * PITCH, lines };
}
// Made up: 24 products, some by twos and threes, a deposit, one weighed.
const cost = (n: number) => (n / 100).toFixed(2);
const goods = Array.from({ length: 24 }, (_, i) => ({
  code: String(410000 + i * 37),
  name:
    ["Oat Rings", "Red Lentils", "Pear Halves", "Rye Crisps", "Plum Jam", "Corn Tortillas"][i % 6] +
    ` ${"ABCD"[Math.floor(i / 6)]}`,
  qty: [1, 1, 2, 1, 3, 1, 1][i % 7],
  each: 129 + ((i * 83) % 640),
}));
const body: [string, string?, string?][] = goods.flatMap((g): [string, string?, string?][] => [
  [`${g.code} ${g.name}`, `${cost(g.qty * g.each)} FA`],
  ...(g.qty > 1 ? [[`${g.qty} ×`, undefined, cost(g.each)] as [string, undefined, string]] : []),
]);
body.splice(5, 0, ["90000511 Bottle Deposit Fee", "0.40 FA"], ["4 ×", undefined, "0.10"]);
body.push(["262000 Plantains", "1.05 FA"], ["(N) 1.50 1b x 0.70/1b"]);
const sub = goods.reduce((a, g) => a + g.qty * g.each, 0) + 40 + 105,
  tax = 162;
const whole: [string, string?, string?][] = [
  ["CORNER FOODS"],
  ["Store #12"],
  ["https://help.cornerfoods.example"],
  ...body,
  ["SUBTOTAL", cost(sub)],
  ["C-Taxable @5.000%", cost(tax)],
  ["A-Taxable @0.00%", "0.00"],
  ["AMOUNT DUE", cost(sub + tax)],
  ["TOTAL", cost(sub + tax)],
  ["31 ITEMS"],
  ["VISA", `$ ${cost(sub + tax)}`],
  ["*1234 L001 12/18/26 10:15AM"],
];
const H = 200 + whole.length * PITCH;
const bends: [string, Bend][] = [
  ["flat", () => 0],
  ["tilted 3 degrees", x => x * 0.052],
  ["tilted the other way, 5 degrees", x => -x * 0.087],
  ["the left side tilted, the prices not", x => Math.min(x, 700) * 0.05 - Math.max(0, x - 700) * 0.09],
  ["curled across", x => 38 * Math.sin((Math.PI * x) / W)],
  ["curled the other way", x => -38 * Math.sin((Math.PI * x) / W)],
  ["seen from one side", (x, y) => x * (0.1 - (0.19 * y) / H)],
  ["seen from the other", (x, y) => x * (-0.09 + (0.2 * y) / H)],
  ["prices half a row low", x => (x > 860 ? 19 : 0)],
];
for (const [how, bend] of bends) {
  const got = parseOcr(paper(whole, bend), ["Corner Foods"]),
    t = tidy({ ...got, lines: got.lines.map(l => ({ ...l, name: l.text })) }, []);
  const right = goods.filter(g =>
    t.lines.some(
      l => l.code === g.code && l.text === g.name && l.total === g.qty * g.each && l.qty === g.qty && l.each === g.each,
    ),
  ).length;
  check(
    `paper ${how}: every price and quantity with its product`,
    right === goods.length && t.lines.length === goods.length + 2 && t.adds && t.sum === sub,
    `${right} of ${goods.length}, ${t.lines.length} lines, ${t.sum} of ${sub}`,
  );
}
const flatOne = parseOcr(
  paper(whole, () => 0),
  ["Corner Foods"],
);
check(
  "a deposit is a fee, in the sum and not a product",
  flatOne.lines
    .filter(l => l.fee)
    .map(l => l.text)
    .join() === "Bottle Deposit Fee",
);
check(
  "weighed food with its price per pound, lb read as 1b",
  flatOne.lines.some(l => l.text === "Plantains" && l.weight === "1.5 lb" && l.perWeight === 0.7),
);
check("the store is the household's own, wherever the top names it", flatOne.store === "Corner Foods");
const glare = paper(whole, () => 0);
glare.lines = glare.lines.filter(l => l.text !== "3 ×");
check(
  "a quantity lost in the glare is worked out from the prices",
  parseOcr(glare).lines.filter(l => l.qty === 3).length === goods.filter(g => g.qty === 3).length,
);

const right24 = (o: Ocr) => {
  const got = parseOcr(o, ["Corner Foods"]);
  return goods.filter(g => got.lines.some(l => l.code === g.code && Math.round(l.price * 100) === g.qty * g.each))
    .length;
};
for (const [how, bend] of bends.filter(([how]) => /flat|3 degrees|5 degrees/.test(how)))
  check(
    `paper ${how}, from a reader that gives no slants: every price with its product`,
    right24(paper(whole, bend, false)) === goods.length,
    `${right24(paper(whole, bend, false))} of ${goods.length}`,
  );
// Lines that stand closer than the reader's boxes are high.
const tight = paper(whole, x => x * 0.03);
tight.lines = tight.lines.map(l => {
  const up = Math.round((l.box[1] - 100) * 0.5);
  return { ...l, tilt: 0.015, high: 32, box: [l.box[0], 100 + up, l.box[2], 100 + up + 40] };
});
check(
  "tight print: every price with its product",
  right24(tight) === goods.length,
  `${right24(tight)} of ${goods.length}`,
);

// ---- what stores print around their products
const rowsOf = (rows: string[]) => parseOcr(rowsOnly(rows));
const said2 = (rows: string[]) =>
  rowsOf(rows)
    .lines.map(l => `${l.text} ${l.price.toFixed(2)}${l.weight ? ` ${l.weight}` : ""}`)
    .join("|");
const shows2 = (label: string, rows: string[], want: string) => check(label, said2(rows) === want, said2(rows));
shows2(
  "the weight under the product, its price behind it, the @ misread",
  [
    "MARKET",
    "SALMON FILLET",
    "0.85 lb a $11.99 /lb $10.19 F",
    "ENGLISH CUCUMBER $2.29 F",
    "Net Sales: $12.48",
    "Total: $12.48",
  ],
  "SALMON FILLET 10.19 0.85 lb|ENGLISH CUCUMBER 2.29",
);
shows2(
  "the weight above the product",
  ["MARKET", "SODA 1.00", "2.18 lb @ $1.99 /lb", "PEACHES YELLOW LRG 4.34 S", "TOTAL 5.34"],
  "SODA 1.00|PEACHES YELLOW LRG 4.34 2.18 lb",
);
shows2(
  "what was saved is no product",
  [
    "MARKET",
    "BREYERS $3.49",
    "Saved $0.60 off $4.09",
    "Regular Price 4.09",
    "KETCHUP $4.19",
    "SUBTOTAL $7.68",
    "TOTAL $7.68",
  ],
  "BREYERS 3.49|KETCHUP 4.19",
);
shows2(
  "a store's mark for its tax is no part of the name",
  [
    "MARKET",
    "OREO COOKIE FC $5.98",
    "NAKED FC $2.50",
    "TOMATO FC $0.99",
    "SONICARE T $21.99",
    "SUBTOTAL $31.46",
    "TOTAL $31.46",
  ],
  "OREO COOKIE 5.98|NAKED 2.50|TOMATO 0.99|SONICARE 21.99",
);
{
  const r = rowsOf(["CLUB", "WATER 7.99 T", "T O T A L 7.99", "4:47pm"]);
  check(
    "a total printed with spaces, and the time is no price",
    r.total === 7.99 && r.lines.length === 1,
    JSON.stringify(r),
  );
}

// ---- names in words, for what the household has not named
const inPlain: [string, string][] = [
  ["GV PNT BUTTR 16OZ", "Peanut butter"],
  ["365WFM OG WHT SLCD MSHRM", "Organic white sliced mushrooms"],
  ["CRM CHS", "Cream cheese"],
  ["CHKN BRST BNLS SKNLS", "Chicken breast boneless skinless"],
  ["TOMATOES GRAPE", "Grape tomatoes"],
  ["REDPOTATO", "Red potatoes"],
  ["CHARMIN 12 MEGA", "Toilet paper"],
  ["GF BREAD", "Gluten free bread"],
  ["Romaine Hearts", "Romaine hearts"],
];
for (const [text, want] of inPlain) check(`${text} is ${want}`, readableName(text) === want, readableName(text));
check(
  "what can't be told stays as printed: MAID is no marinade, PER no pears, and a line mostly unknown has no name",
  /maid/i.test(readableName("MIN MAID PEACH")) &&
    !/pears/i.test(readableName("PER CKN CUT")) &&
    readableName("BC SDNLY SL") === "",
  [readableName("MIN MAID PEACH"), readableName("PER CKN CUT"), readableName("BC SDNLY SL")].join("|"),
);
const pb = composeReceipt(parseOcr(rowsOnly(["SHOP", "GV PNT BUTTR 3.48", "TOTAL 3.48"])), {
  known: ["PB"],
  names: new Map([["GV PNT BUTTR", "PB"]]),
}).lines[0];
check("what the household named it comes first", pb?.name === "PB" && pb.match === "PB", JSON.stringify(pb));

// ---- the order: the household, the shared list, the words, the model
const printedAs = (...texts: string[]) => parseOcr(rowsOnly(["TARGET", ...texts.map(t => `${t} 1.00`), "TOTAL 9.00"])),
  step = (text: string, t: Partial<Taught>) => {
    const l = composeReceipt(printedAs(text), { known: [], ...t }).lines[0]!;
    return l.match ? `${l.match}!` : l.name;
  },
  list1 = (...names: string[]) => ({ names: () => names, word: () => "" }),
  said = { "BC SDNLY SL": "Pasta salad", "PNT BUTTR": "Nuts" };
check(
  "a line goes by the household's word, then the shared list, then its words, then the model",
  step("PNT BUTTR", { names: new Map([["PNT BUTTR", "PB"]]), known: ["PB"], shared: list1("Spread"), said }) ===
    "PB!" &&
    step("PNT BUTTR", { shared: list1("Spread"), said }) === "Spread" &&
    step("PNT BUTTR", { said }) === "Peanut butter" &&
    step("BC SDNLY SL", { said }) === "Pasta salad" &&
    step("BC SDNLY SL", {}) === "Bc sdnly sl",
);
check(
  "of the list's names, one the household has goes first; and its own item before another name for it",
  step("WHL MLK", { known: ["Whole milk"], shared: list1("Milk", "Whole milk") }) === "Whole milk!" &&
    step("WHL MLK", { known: ["Whole milk"], shared: list1("Dairy") }) === "Whole milk!",
);
check(
  "the model may be asked only about lines none of that names",
  unreadLines(printedAs("PNT BUTTR", "BC SDNLY SL", "OSCAR MAYER"), { known: [], shared: list1() })
    .map(l => l.text)
    .join() === "BC SDNLY SL,OSCAR MAYER",
  JSON.stringify(unreadLines(printedAs("PNT BUTTR", "BC SDNLY SL", "OSCAR MAYER"), { known: [] })),
);
const long = ["CNTLOUPE1CT", "STRWBERRY", "BRCCOLI"].map(t => readableName(t)).join();
check(
  "a long word with some vowels gone is read, a count stuck to it or not",
  long === "Cantaloupe,Strawberries,Broccoli",
  long,
);

// ---- tax, by region
const tidied = (rows: string[], currency = "USD") => {
  const usual = usualTax(currency),
    x = parseOcr(rowsOnly(rows), [], { digits: digitsOf(currency), usual });
  return tidy({ ...x, lines: x.lines.map(l => ({ ...l, name: l.text })) }, [], currency);
};
const shows = (r: Receipt) =>
  `${r.lines.length} lines ${r.sum}, tax ${r.tax} ${r.taxed}, total ${r.total}, ${r.adds ? "agrees" : "differs"}`;
const says = (label: string, got: Receipt, want: string) =>
  check(
    label,
    shows(got) === want,
    `${shows(got)}, not ${want}; ${JSON.stringify(got.lines.map(l => [l.text, l.total, l.qty]))}`,
  );
const t0 = tidy({ ...flatOne, lines: flatOne.lines.map(l => ({ ...l, name: l.text })) }, []);
check(
  "United States: tax on top, the total is what was paid",
  t0.tax === 162 && t0.taxed === "added" && t0.total === sub + tax && t0.sum + t0.tax === t0.total,
  shows(t0),
);
says(
  "Canada: two taxes on top",
  tidied(
    [
      "MAPLE MARKET",
      "BREAD WHOLE 3.49",
      "SHAMPOO 6.99 GP",
      "SUBTOTAL 10.48",
      "GST 5% 0.35",
      "PST 7% 0.49",
      "TOTAL 11.32",
      "VISA 11.32",
    ],
    "CAD",
  ),
  "2 lines 1048, tax 84 added, total 1132, agrees",
);
says(
  "Germany: tax in the prices, its table below the total",
  tidied(
    [
      "BIOLADEN",
      "Vollmilch 1,19 A",
      "Käse Gouda 2,99 A",
      "Spülmittel 1,49 B",
      "SUMME EUR 5,67",
      "BAR 10,00",
      "Rückgeld 4,33",
      "MwSt % Netto Steuer Brutto",
      "A 7,00% 3,91 0,27 4,18",
      "B 19,00% 1,25 0,24 1,49",
    ],
    "EUR",
  ),
  "3 lines 567, tax 51 included, total 567, agrees",
);
says(
  "United Kingdom: VAT included",
  tidied(["GREENGROCER", "Oranges 1.80", "Kitchen roll 3.00", "Total £4.80", "VAT included 0.50", "Card £4.80"], "GBP"),
  "2 lines 480, tax 50 included, total 480, agrees",
);
says(
  "France: a thousand in the total, TVA in it",
  tidied(["ÉPICERIE", "Cave à vin 1.249,00", "Verres 12,50", "TOTAL TTC 1.261,50", "Dont TVA 20,00% 210,25"], "EUR"),
  "2 lines 126150, tax 21025 included, total 126150, agrees",
);
says(
  "Japan: yen have no cents, tax added",
  tidied(["スーパー", "牛乳 238", "食パン 158", "小計 396", "外税 8% 31", "合計 427"], "JPY"),
  "2 lines 396, tax 31 added, total 427, agrees",
);
says(
  "…and tax included, on another receipt",
  tidied(["スーパー", "牛乳 257", "食パン 170", "合計 427", "内税 8% 31"], "JPY"),
  "2 lines 427, tax 31 included, total 427, agrees",
);
says(
  "a receipt is believed over its region: tax on top in euros",
  tidied(["CASH & CARRY", "Rice 5kg 9,00", "Oil 5l 11,00", "SUBTOTAL 20,00", "VAT 10% 2,00", "TOTAL 22,00"], "EUR"),
  "2 lines 2000, tax 200 added, total 2200, agrees",
);
says(
  "Sweden: cash rounded up to the krona, moms included",
  tidied(["LIVS", "Mjölk 14,90", "Bröd 25,95", "Avrundning 0,15", "TOTALT 41,00", "Varav moms 12% 4,38"], "SEK"),
  "2 lines 4085, tax 438 included, total 4100, agrees",
);
says(
  "Switzerland: rounded down",
  tidied(["LADEN", "Brot 3.42", "Rundung -0.02", "TOTAL CHF 3.40", "MWST 2.6% 0.09"], "CHF"),
  "1 lines 342, tax 9 included, total 340, agrees",
);
check(
  "a missed line is said, whichever way the tax goes",
  !tidied(["BIOLADEN", "Vollmilch 1,19 A", "SUMME EUR 5,67"], "EUR").adds &&
    !tidied(["SHOP", "MILK 3.48", "SUBTOTAL 5.00", "TAX 0.30", "TOTAL 5.30"]).adds,
);

// ---- what stores print beside a product's name
const texts = (rows: string[], stores: string[] = []) => parseOcr(rowsOnly(rows), stores).lines.map(l => l.text);
check(
  "Target's letters for the tax are no part of a name, and its refund values are no products",
  texts([
    "TARGET",
    "003080594 TIDE 2X T $10.99",
    "Refund Value $8.68",
    "071180191 MP FRUIT CUP FN $5.02",
    "271700135 SPARKLNG ICE TF P $0.95",
    "284101094 CHOBANI FF $1.00",
    "SUBTOTAL $17.96",
    "TOTAL $17.96",
  ]).join() === "TIDE 2X,MP FRUIT CUP,SPARKLNG ICE,CHOBANI",
  texts(["TARGET", "003080594 TIDE 2X T $10.99", "071180191 MP FRUIT CUP FN $5.02", "TOTAL $16.01"]).join(),
);
check(
  "a warehouse's E before the number and F behind the name are neither",
  texts([
    "COSTCO",
    "E 19813 MUSHROOMS 3.99",
    "EEE 638854 MINI WONTONS 9.49",
    "8789 PINEAPPLE 2.99",
    "TOTAL 16.47",
  ]).join() === "MUSHROOMS,MINI WONTONS,PINEAPPLE" &&
    texts([
      "SAM'S CLUB",
      "980328212 HADDOCKFILLF 10.98",
      "980419058 TRIPLE BERRF 9.98",
      "980041643 CHOC CHIPS F 7.98",
      "980115942 GREATGRAINSF 6.98",
      "980031680 PORK LOIN 17.78",
      "980051758 SPINACH 4.98",
      "TOTAL 58.68",
    ]).join() === "HADDOCKFILL,TRIPLE BERR,CHOC CHIPS F,GREATGRAINS,PORK LOIN,SPINACH",
);
check(
  "how many there are, at the start of every line, is the quantity",
  (() => {
    const l = parseOcr(rowsOnly(["TESCO", "2 Angel Delight Banana 1.00", "1 Greek Yogurt 0.80", "TOTAL 1.80"])).lines;
    return (
      l[0]?.text === "Angel Delight Banana" && l[0].qty === 2 && l[0].each === 0.5 && l[1]?.text === "Greek Yogurt"
    );
  })() && texts(["SHOP", "7 UP LIME 1.00", "GREEK YOGURT 0.80", "TOTAL 1.80"])[0] === "7 UP LIME",
);
check(
  "a number with a letter at its end is still the product's; a cancelled item and an original price are no products",
  (() => {
    const l = parseOcr(
      rowsOnly([
        "WALMART",
        "FIXODENT 003700071650H 11.98 N",
        "ORIGINAL PRICE 4.97",
        "JS PORK SHOULDER 3.29",
        "ITEM CANCELLED 1.25",
        "TOTAL 15.27",
      ]),
    ).lines;
    return l.map(x => x.text).join() === "FIXODENT,JS PORK SHOULDER" && l[0]?.code === "003700071650";
  })(),
);
check(
  "Aldi's sum of its goods is no product",
  texts(["ALDI", "SQUASH 0.89 B", "PASTA PENNE 0.42 A", "Goods: 1.31", "Total: 1.31"]).join() === "SQUASH,PASTA PENNE",
);
check(
  "words of a house stay as they are",
  readableName("HAIR DRYER", () => "dreyers") === "Hair dryer" &&
    readableName("WET DOG FOOD", w => (w === "WET" ? "wheat" : "")) === "Wet dog food" &&
    readableName("HD FOIL") === "Heavy duty foil" &&
    readableName("*JS DIET LEMONADE 2L") === "Diet lemonade" &&
    readableName("GV CRM CHKN") === "Cream of chicken soup",
);

// ---- things bought once, gift cards, and lines ignored before
const asides = (rows: string[], t: Partial<Taught> = {}) =>
  composeReceipt(parseOcr(rowsOnly(rows)), { known: [], ...t })
    .lines.filter(l => l.aside)
    .map(l => l.text)
    .join();
check(
  "clothes, tools and toys start as ignored; soap, food and what is named after them don't",
  asides([
    "WALMART",
    "WRG JEAN 19.97",
    "HAIR DRYER 14.88",
    "SOLAR LIGHT 3.97",
    "TAPE MEASURE 5.00",
    "PAPER TOWELS 11.97",
    "DL HAND SOAP 3.12",
    "TOASTER PASTRY 2.50",
    "SKIRT STEAK 12.10",
    "LIGHT BULBS 6.00",
    "CAT TOYS 4.00",
    "ARM&HAMMER 8.99",
    "TOTAL 92.50",
  ]) === "WRG JEAN,HAIR DRYER,SOLAR LIGHT,TAPE MEASURE",
);
check(
  "Target's headings say it too, but for the paper goods under HOME",
  asides([
    "TARGET",
    "GROCERY",
    "055020208 SKITTLES FN 4.00",
    "HOME",
    "050070119 F O THRSH T 53.99",
    "253020295 GLAD T 9.49",
    "CLEANING SUPPLIES",
    "003080594 TIDE 2X T 10.99",
    "SUBTOTAL 78.47",
    "TOTAL 78.47",
  ]) === "F O THRSH",
);
check(
  "one that is on the household's list is matched all the same",
  asides(["WALMART", "HAIR DRYER 14.88", "TOTAL 14.88"], { known: ["Hair dryer"] }) === "",
);
check(
  "a gift card is part of the sum and no product",
  parseOcr(rowsOnly(["TARGET", "GIFT CARD 25.00", "BIRTHDAY CARD 4.99", "SUBTOTAL 29.99", "TOTAL 29.99"]))
    .lines.map(l => `${l.text} ${!!l.fee}`)
    .join() === "GIFT CARD true,BIRTHDAY CARD false",
);
{
  const names = new Map([["GV BLK BEANS", IGNORED]]),
    raw = parseOcr(rowsOnly(["WALMART", "GV BLK BEANS 2.48", "BC SDNLY SL 1.72", "TOTAL 4.20"])),
    l = composeReceipt(raw, { known: [], names }).lines[0]!;
  check(
    "a line ignored before is ignored again, with its name in case it is wanted",
    l.aside === true && l.name === "Black beans" && l.match === "",
    JSON.stringify(l),
  );
  const asked = (t: Partial<Taught>) =>
    unreadLines(raw, { known: [], ...t })
      .map(l => l.text)
      .join();
  check(
    "…and the server is not asked what it is",
    asked({ names: new Map([["BC SDNLY SL", IGNORED]]) }) === "" && asked({}) === "BC SDNLY SL",
  );
}
check(
  "a coupon whose amount wasn't read is no product, and neither is what comes after a subtotal without one",
  texts([
    "TARGET",
    "055020208 SKITTLES 4.00",
    "522000000762 MFR COUPON 00-",
    "049000476 DOVE 3.00",
    "SUBTOTAL",
    "VISA CHARGE 7.00",
    "SUBTOTAL 4.54-",
  ]).join() === "SKITTLES,DOVE",
);

// ---- from receipts of Open Prices
const bought = (rows: string[]) =>
  parseOcr(rowsOnly(rows)).lines.map(l =>
    [l.text, l.price, l.qty, l.each, l.discount, l.weight, l.perWeight].join("|"),
  );
const lidl = bought([
  "LIDL",
  "Toffee Yum Yum 3 x £0.79 2.37 A",
  "Coupon Plus bakery reward -0.79",
  "15% off Coupon -0.24",
  "Panini Roll 2 x £0.35 0.70 A",
  "Pepsi Max 2 x £0.35 1.99 A",
  "TOTAL 4.03",
]);
check(
  "a discount printed as -0.79 is taken off, also one that says how many percent",
  lidl[0] === "Toffee Yum Yum|2.37|3|0.79|1.03||0",
  lidl.join(),
);
check(
  "how many and at how much, behind the name, is no part of it, where that comes to the price",
  lidl[1] === "Panini Roll|0.7|2|0.35|0||0" && lidl[2] === "Pepsi Max 2 x £0.35|1.99|1|0|0||0",
  lidl.join(),
);
const ordered = bought([
  "SHOPRITE",
  "Order #2026-07-10_1300_740019_813 34 items 69.47",
  "PLUM TREE RIPE $2.79 Qty: 1.47 Ib $4.10",
  "Cotton Candy, $1.49 Qty: 2 oz $2.98",
  "SKU: 00014200003259",
]);
check(
  "a list of what was ordered: weight or number, and no row that is about the order",
  ordered.join() === "PLUM TREE RIPE|4.1|1|0|0|1.47 lb|2.79,Cotton Candy,|2.98|2|1.49|0||0",
  ordered.join(),
);
const shoprite = bought([
  "SHOPRITE",
  "LNF EGG NDL HOMESTPC 1.99",
  "SRBB BLCK BEAN PC 0.79",
  "LEMONS 115 PC 0.50",
  "SPONGE 6PC 2.00",
  "BANANAS 1.10",
  "TOTAL 6.38",
]).map(l => l.split("|")[0]);
check(
  "ShopRite's mark for a price with its card is no part of a name, and six pieces are",
  shoprite.join() === "LNF EGG NDL HOMEST,SRBB BLCK BEAN,LEMONS 115,SPONGE 6PC,BANANAS",
  shoprite.join(),
);
check(
  "a word cut off at the edge of the paper is left out, and ounces with a point are a size",
  readableName("MUSHROOMS WHITE BROWN OR") === "Mushrooms white brown" &&
    readableName("PITTED BLACK OLIVES XL").endsWith("xl") &&
    readableName("38 oz. Ketchup") === "Ketchup" &&
    readableName("SRBB NAVY BEANS") === "Navy beans" &&
    readableName("APPLE,GALA ORG") === "Apple gala organic" &&
    readableName("Crispy Chicken Str") === "Crispy chicken strips" &&
    readableName("ORG LG FR EGG") === "Organic free range eggs",
  [
    readableName("MUSHROOMS WHITE BROWN OR"),
    readableName("PITTED BLACK OLIVES XL"),
    readableName("38 oz. Ketchup"),
  ].join(),
);

/** The same rows, with each price in a box of its own at the right. */
const priced = (texts: string[]): Ocr => ({
  width: 600,
  height: 40 * texts.length,
  lines: texts.flatMap((t, i) => {
    const [, words = "", price = ""] = /^(.*?)(?: (\S*\d[.,]\d\d))?$/.exec(t)!,
      box = (from: number, to: number): Ocr["lines"][number]["box"] => [from, i * 40, to, i * 40 + 30];
    return [
      { text: words, box: box(10, 340), conf: 1 },
      ...(price ? [{ text: price, box: box(480, 590), conf: 1 }] : []),
    ];
  }),
});
const trader = (paid: string, price: string) =>
  parseOcr(
    priced([
      "TRADER JOE'S",
      "FRENCH GREEN BEANS $2.49",
      "CHICKEN GYOZA $3.99",
      `VINEGAR BALSAMIC ORGANIC ${price}`,
      "SPARKLING WATERMELON JUI $3.98",
      "2 @ $1.99",
      "Bottle Deposit $0.10",
      "2 @ $0.05",
      "Total Bottle Deposit $0.10",
      "Items in Transaction:6",
      `Balance to pay $${paid}`,
      `VISA $${paid}`,
    ]),
  );
const summed = (r: ReturnType<typeof parseOcr>) => `${r.total}|${r.lines.map(l => l.price).join()}`;
check(
  "Trader Joe's: the balance to pay is the total, and the sum of the deposits is no product and no total",
  summed(trader("16.55", "$5.99")) === "16.55|2.49,3.99,5.99,3.98,0.1",
  summed(trader("16.55", "$5.99")),
);
check(
  "a dollar sign read as a digit is put right where the receipt adds up for it, and a price that is right stays",
  summed(trader("16.55", "85.99")) === "16.55|2.49,3.99,5.99,3.98,0.1" &&
    summed(trader("96.55", "85.99")) === "96.55|2.49,3.99,85.99,3.98,0.1",
  `${summed(trader("16.55", "85.99"))} ${summed(trader("96.55", "85.99"))}`,
);
const wholeFoods = bought([
  "WHOLE FOODS",
  "FRTST JUMBO BLUEBERRY $11.98 F",
  "Qty 2 $5.99 ea",
  "7SUN OG FRMR MRKT MUSLI $7.00 F",
  "Reg $8.99",
  "Savings with Prime ($1.99)",
  "MRNKMB GNGR LMN KMBCH $9.42 F",
  "Qty 3 Reg $4.29 ea",
  "Savings with Prime ($3.45)",
  "Subtotal: $33.84",
  "Total Savings: -$5.44",
  "Net Sales: $28.40",
  "Total: $28.40",
]);
check(
  "Whole Foods: how many and the price before a sale are no products, and the sale is taken off once",
  wholeFoods.map(l => l.split("|").slice(0, 5).join("|")).join() ===
    "FRTST JUMBO BLUEBERRY|11.98|2|5.99|0,7SUN OG FRMR MRKT MUSLI|7|1|0|0,MRNKMB GNGR LMN KMBCH|9.42|3|3.14|0",
  wholeFoods.join(),
);

const drugs = parseOcr(
  rowsOnly([
    "LONDON DRUGS",
    "PACIFIC FOODS SOUP 5.99",
    "DEPOSIT .10",
    "ORGANIC RUBY 6.39",
    "NAIRNS COOKIES 4.49",
    "**** TAX .40 BAL 17.37",
  ]),
);
check(
  "London Drugs: the tax and the balance on one row, and a price without a zero",
  `${drugs.tax}|${summed(drugs)}` === "0.4|17.37|5.99,0.1,6.39,4.49",
  `${drugs.tax}|${summed(drugs)}`,
);

// ---- the ways of other chains, rows as they print them
const listed = (r: ReturnType<typeof parseOcr>) =>
    r.lines
      .map(
        l =>
          `${l.text} ${l.price}${l.qty > 1 ? ` x${l.qty}` : ""}${l.discount ? ` -${l.discount}` : ""}${l.weight ? ` ${l.weight}` : ""}`,
      )
      .join("; "),
  asRows = (rows: string[]) => parseOcr(rowsOnly(rows));
const publix = asRows([
  "Publix",
  "N/O LF WHEAT BREAD 3.99 F",
  "COCA-COLA CLASSIC 5.29 T F",
  "SPRITE 12 PK 12 OZ 5.29 t F",
  "Promotion -5.29 T F",
  "TOP SIRLOIN STEAK 11.74 F",
  "You Saved 3.92",
  "BRC FLRT EAT SMART",
  "1 @ 3 FOR 10.00 3.34 F",
  "AVOCADOS HASS",
  "4 @2 FOR 4.00 8.00 F",
  "POTATOES RUSSET",
  "0.65 lb @ 1.29/lb 0.84 F",
  "PERFECT BAR MINI 2.59 F",
  "Vendor Coupon -3.00 F",
  "Order Total 32.79",
  "Regular Tax 0.40",
  "Local Tax 0.13",
  "Grand Total 33.32",
  "Credit Payment 33.32",
  "Change 0.00",
]);
check(
  "Publix: two tax letters, so many for so much, savings that are off already, a coupon off the whole, its own totals",
  listed(publix) ===
    "N/O LF WHEAT BREAD 3.99; COCA-COLA CLASSIC 5.29; SPRITE 12 PK 12 OZ 5.29 -5.29; TOP SIRLOIN STEAK 11.74; BRC FLRT EAT SMART 3.34; AVOCADOS HASS 8 x4; POTATOES RUSSET 0.84 0.65 lb; PERFECT BAR MINI 2.59" &&
    [publix.subtotal, publix.tax, publix.total, publix.off].join() === "32.79,0.53,33.32,3",
  `${listed(publix)} | ${[publix.subtotal, publix.tax, publix.total, publix.off]}`,
);
const albertsons = [
  asRows([
    "Albertsons",
    "MEAT",
    "BF RIBEYE STK BI C 23.60 B",
    "Resular Price 44.95",
    "Sale Savings 21.35-",
    "PRODUCE",
    "0.59 lb @ $0.99 /lb",
    "WT BROCCOLI CROWNS 0.58 B",
    "2 QTY BLUEBERRIE 3.99 B",
    "Regular Price 7.98",
    "Sale Savings 3.99-",
    "ADDITIONAL DISCOUNTS",
    "BASKET $4 OFF 4.00-S",
    "TAX 0.79",
    "**** BALANCE 24.96",
  ]),
  asRows([
    "Albertsons",
    "GROCERY Price You Pay",
    "2113050633 SIG PASTA FARFALLE 1.39 0.64 S",
    "forU Store Coupon -0.75",
    "2113004872 2@ LUC CHESE SRP CHED 5.58 3.58 S",
    "forU Store Coupon -2.00",
    "4087 RED ROMA TOMATOES 2.25 2.25 S",
    "WT 1.51 lb @ $1.49 /lb",
    "ADDITIONAL DISCOUNTS",
    "Basket Savings -1.00",
    "TAX 0.00",
    "**** BALANCE 5.47",
  ]),
];
check(
  "Albertsons: what was saved is off the price already, in one column and in two; what is off the basket is off no line",
  albertsons.map(r => `${listed(r)} | off ${r.off}`).join(" || ") ===
    "BF RIBEYE STK BI C 23.6; BROCCOLI CROWNS 0.58 0.59 lb; BLUEBERRIE 3.99 x2 | off 4 || " +
      "SIG PASTA FARFALLE 0.64; LUC CHESE SRP CHED 3.58 x2; RED ROMA TOMATOES 2.25 1.51 lb | off 1",
  albertsons.map(r => `${listed(r)} | off ${r.off}`).join(" || "),
);
const meijer = asRows([
  "meijer",
  "MEIJER SAVINGS",
  "SPECIALS 4.76",
  "SAVINGS TOTAL 4.76",
  "GROCERY",
  "4011 BANANAS 1.12 F",
  "2.08 lb @ 1 lb / .54",
  "*81204900510 STRAWBERRIES",
  "2 @ 2/ 5.00",
  "was 7.98 now 5.00 F",
  "1254667304 GUM 1.99R FT",
  "2270010065 LIP COLOR 7.97 CT",
  "=> FREE item -7.97 CT",
  "COUPONS",
  "54610012050 Vendor Coupon -.50 F",
  "TOTAL",
  "MI 6% Sales Tax .06",
  "TOTAL TAX .06",
  "TOTAL 7.67",
]);
check(
  "Meijer: was and now, pounds, a free one, coupons at the end, and a tax that is said twice",
  listed(meijer) === "BANANAS 1.12 2.08 lb; STRAWBERRIES 5 x2; GUM 1.99; LIP COLOR 7.97 -7.97" &&
    [meijer.tax, meijer.total, meijer.off].join() === "0.06,7.67,0.5",
  `${listed(meijer)} | ${[meijer.tax, meijer.total, meijer.off]}`,
);
const kroger = asRows([
    "Kroger",
    "2 @ 10/10.00",
    "JR MINTS 2.00 B",
    "2 @ 0.25",
    "SC STOR CLOSE 25% OFF 0.50-B",
    "1 @ 10/3.80",
    "KRO YOGURT 0.38 B",
    "SC KROGER SAVINGS 0.40",
    "TAX 0.12",
    "**** BALANCE 2.00",
  ]),
  sprouts = asRows([
    "SPROUTS",
    "Total: USD$ 11.15",
    "PRODUCE",
    "LEMONS 1.00 T F",
    "3 @ 3 FOR 1.00",
    "BANANAS YELLOW",
    "3.33 lb 0 $0.69/lb $2.30 N F",
    "ORG WALNUT BUTTER $6.69 N F",
    "TOTAL SALES $9.99",
    "TAX $1.16",
    "BALANCE DUE $11.15",
  ]);
check(
  "Kroger: how many stands above the line, and a saving without a minus is off already",
  listed(kroger) === "JR MINTS 2 x2 -0.5; KRO YOGURT 0.38" && kroger.total === 2,
  listed(kroger),
);
check(
  "Sprouts: a total above the products doesn't end them",
  listed(sprouts) === "LEMONS 1 x3; BANANAS YELLOW 2.3 3.33 lb; ORG WALNUT BUTTER 6.69" && sprouts.subtotal === 9.99,
  `${listed(sprouts)} | ${sprouts.subtotal}`,
);
const beside = parseOcr({
  width: 600,
  height: 200,
  lines: [
    ...["Hy-Vee", "HYV CHILI BEANS", "CHEEZ-IT SNAPD", "TOTAL"].map((text, i) => ({
      text,
      box: [10, i * 40, 200, i * 40 + 30] as [number, number, number, number],
      conf: 1,
    })),
    ...["", "0.69 F", "3.28 F", "3.97"].flatMap((text, i) =>
      text ? [{ text, box: [320, i * 40, 380, i * 40 + 30] as [number, number, number, number], conf: 1 }] : [],
    ),
    { text: "Total number of items", box: [440, 40, 590, 70], conf: 1 },
  ],
});
check(
  "words beside the paper are no part of its rows",
  listed(beside) === "HYV CHILI BEANS 0.69; CHEEZ-IT SNAPD 3.28",
  listed(beside),
);
{
  const named = {
      name: "Bread",
      text: "BREAD",
      match: "",
      price: 5,
      qty: 1,
      each: 0,
      size: "",
      weight: "",
      perWeight: 0,
    },
    r = (off: number) => tidy({ total: 4, off, lines: [{ ...named, discount: 0, code: "" }] }, [], "USD").adds;
  check("what is off the whole receipt counts when its lines are added up", r(1) && !r(0));
}
{
  // Target's tax letters stand between the name and the price
  const piece = (text: string, x: number, y: number, conf = 0.98) => ({
      text,
      conf,
      box: [x, y, x + 14 * text.length, y + 30] as [number, number, number, number],
    }),
    r = parseOcr({
      width: 600,
      height: 300,
      lines: [
        piece("267060222 LETTUCE", 40, 40),
        piece("Fč", 320, 40),
        piece("$2.99", 420, 40),
        piece("271080063 AQUAF 2PK", 40, 80),
        piece("i", 340, 80, 0.64),
        piece("$4.00", 420, 80),
        piece("SUBTOTAL", 200, 120),
        piece("$6.99", 420, 120),
      ],
    });
  check(
    "a speck over a tax letter and a faint stroke are no part of a name",
    listed(r) === "LETTUCE 2.99; AQUAF 2PK 4",
    listed(r),
  );
}

// Dates: 3/4 depends on the country, 26/12 doesn't
for (const [row, us, elsewhere] of [
  ["12/26/2026 14:05", "2026-12-26", "2026-12-26"],
  ["26/12/2026 14:05", "2026-12-26", "2026-12-26"],
  ["03/04/26", "2026-03-04", "2026-04-03"],
  ["03.04.2026 18:22 Bon 1234", "2026-04-03", "2026-04-03"],
  ["DATE 3-4-26", "2026-03-04", "2026-04-03"],
  ["26 Dec 2026", "2026-12-26", "2026-12-26"],
  ["26DEC26 09:14", "2026-12-26", "2026-12-26"],
  ["December 26, 2026", "2026-12-26", "2026-12-26"],
  ["2026/12/26", "2026-12-26", "2026-12-26"],
  ["2026年12月26日(土)", "2026-12-26", "2026-12-26"],
  // No dates: a phone number, prices, products
  ["TEL 01.42.10.22.33", "", ""],
  ["1 MARINARA 24 OZ 2.99", "", ""],
  ["2 MAY 24.99", "", ""],
  ["1.25.10", "", ""],
  ["45/99/2026", "", ""],
] as const)
  check(
    `the date in "${row}"`,
    dateIn(row) === us && dateIn(row, false) === elsewhere,
    `${dateIn(row)} ${dateIn(row, false)}`,
  );

// Signs, prices and tables of other countries: a sign is no part of a name, and a name loses nothing to one
{
  const at = (cells: string[], y: number) =>
      cells.map((text, i) => {
        const x = cells.length === 1 ? 20 : i === cells.length - 1 ? 520 : 20 + (i ? 200 + i * 80 : 0);
        return { text, conf: 0.99, box: [x, y, x + (i ? 60 : 200), y + 24] as [number, number, number, number] };
      }),
    lines = (rows: string[][]) =>
      parseOcr({ width: 620, height: 900, lines: rows.flatMap((r, i) => at(r, 20 + i * 34)) }, [], {
        usual: "included",
      });
  for (const [name, price, wants, costs] of [
    ["EGGS FARM", "3.48", "EGGS FARM", 3.48],
    ["DURIAN ICECRM", "16.99", "DURIAN ICECRM", 16.99],
    ["BASMATI RICE", "Rs.245.00", "BASMATI RICE", 245],
    ["BASMATI RICE", "Rs. 1,245.00", "BASMATI RICE", 1245],
    ["BASMATI RICE", "₹1,24,500.00", "BASMATI RICE", 124500],
    ["BASMATI RICE", "245/-", "BASMATI RICE", 245],
    ["Хлеб", "62.40 ₽", "Хлеб", 62.4],
  ] as const) {
    const l = lines([["SHOP"], [name, price], ["BREAD", "20.00"]]).lines[0];
    check(`"${name}  ${price}"`, l?.text === wants && l.price === costs, `${l?.text} ${l?.price}`);
  }
  const r = lines([
    ["LULU HYPERMARKET"],
    ["Item", "Qty", "Rate", "Amount"],
    ["MATTA RICE 5KG", "1", "245.00", "245.00"],
    ["COCONUT OIL 1L", "2", "210.00", "420.00"],
    ["BANANA NENDRAN", "1.250", "60.00", "75.00"],
    ["SOAP 4", "3", "35.00", "99.00"],
    ["Net Amount", "839.00"],
    ["Cash", "1000.00"],
    ["Balance", "161.00"],
  ]);
  check(
    "a table's quantity and rate are read where they make the amount, and stay in the name where they don't",
    r.total === 839 &&
      r.lines.map(l => [l.text, l.price, l.qty, l.each, l.weight, l.perWeight].join("|")).join("; ") ===
        "MATTA RICE 5KG|245|1|0||0; COCONUT OIL 1L|420|2|210||0; BANANA NENDRAN|75|1|0|1.25 kg|60; SOAP 4 3 35.00|99|1|0||0",
    `${r.total} ${r.lines.map(l => [l.text, l.price, l.qty, l.each, l.weight, l.perWeight].join("|")).join("; ")}`,
  );
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
