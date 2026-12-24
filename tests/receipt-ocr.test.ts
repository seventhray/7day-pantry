// Receipt reading from OCR text (shared/receipt-ocr.ts, gateway/receipts.ts readReceiptOcr). The fixture is what the
// OCR service (ocr/server.py) read from tests/fixtures/receipt.jpg.
//   npx tsx tests/receipt-ocr.test.ts
import fs from "node:fs";
import {
  parseOcr,
  matchKnown,
  candidates,
  textKey,
  plainName,
  likeness,
  saysOnly,
  type Ocr,
  type Receipt,
} from "../shared/receipt-ocr.ts";
import { readNames, readReceiptOcr, tidy } from "../gateway/receipts.ts";
import { digitsOf, usualTax } from "../shared/money.ts";
import { countedIn, receiptPrint, toldOf } from "../shared/receipt-names.ts";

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
  r.store === "WALMART" && r.date === "2026-12-18" && r.subtotal === 44.99 && r.total === 45.83,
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
check("likely items for the text model", candidates("MM COFFEE 400Z", known).includes("Coffee"));
check(
  "dictionary words drop barcodes and marks",
  textKey("GV WHL MLK GAL 007874235186") === "GV WHL MLK GAL" && textKey("Trader Joe's O.J.") === "TRADER JOE S O J",
);
check("a plain name from the words", plainName("BOUNTY 6 DBL RL") === "Bounty 6 dbl rl");

// The whole reading: dictionary, barcode, the household's words, then the text model for what is left, a line at a time
const askedOf: string[] = [],
  parts: { name: string; match: string }[][] = [];
const what = async (t: string) => {
  askedOf.push(t);
  return t.startsWith("BOUNTY")
    ? { name: "Paper towels", item: "Paper towels" }
    : t.startsWith("CHKN")
      ? { name: "Chicken breast", item: "Chicken breast" }
      : t.startsWith("GV LG")
        ? { name: "Large eggs", item: "Eggs" }
        : { name: "Something else", item: "" };
};
const read = await readReceiptOcr(ocr, known, {
  names: new Map([["MM COFFEE 400Z", "Coffee"]]),
  codes: new Map([["4011", "Bananas"]]),
  what,
  onPart: r => parts.push(r.lines.map(l => ({ name: l.name, match: l.match }))),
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
  "the model is asked only of lines the household's words don't settle",
  askedOf.includes("BOUNTY 6 DBL RL") && !askedOf.some(t => /COFFEE|BANANAS|MLK/.test(t)),
  askedOf.join("|"),
);
check("…and names them", line("BOUNTY 6 DBL RL")?.match === "Paper towels" && read?.named === askedOf.length);
check(
  "the lines were handed over before it was asked, every one named",
  parts[0].length === 7 &&
    parts[0].every(l => l.name) &&
    parts[0][6].match === "" &&
    parts[0][6].name === "Bounty 6 dbl rl",
  JSON.stringify(parts[0]),
);
check(
  "…and again after each line it said",
  parts.length === askedOf.length + 1,
  `${parts.length} for ${askedOf.length}`,
);
check(
  "the quantity line ends up on the product it explains",
  line("GV BLK BEANS")?.qty === 2 && line("GV BLK BEANS")?.each === 124 && line("MM COFFEE 400Z")?.qty === 1,
);
check("a coupon lowers its line's total", line("CHKN BRST 2.5LB")?.total === 847);
// Currency: a receipt is read in its store's, and its amounts say what they are in
const yen = rowsOnly(["TOKYO MART", "MILK 398", "RICE 1,280", "TOTAL 1,678", "2026-12-20"]),
  money = new Map([["Tokyo Mart", "JPY"]]),
  quiet = async () => null;
const inYen = await readReceiptOcr(yen, [], { stores: ["Tokyo Mart"], money, what: quiet });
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
const askedNew: string[] = [],
  named2 = await readNames(
    [
      { text: "BANANAS LRW", code: "" },
      { text: "NEW THING", code: "" },
      { text: "X", code: "4011" },
    ],
    { names: ["Bananas", "Plums"], stores: [], codes: new Map([["4011", "Bananas"]]), printed: learnt1 },
    undefined,
    async t => {
      askedNew.push(t);
      return { name: "Plums", item: "Plums" };
    },
  );
check(
  "names for a phone: what is learned needs no asking",
  askedNew.join() === "NEW THING" &&
    named2.names["BANANAS LRW"]?.taught === true &&
    named2.names["X"]?.item === "Bananas" &&
    named2.names["NEW THING"]?.item === "Plums",
  JSON.stringify(named2.names),
);
let tries = 0;
const down = await readReceiptOcr(ocr, known, {
  what: async () => {
    tries++;
    return null;
  },
});
check(
  "with the text model down, a line keeps a plain name to fix in review",
  down?.receipt.lines.find((l: any) => l.text === "BOUNTY 6 DBL RL")?.name === "Bounty 6 dbl rl" && !!down?.sure,
);
check(
  "a photo with no products gives nothing (the vision model reads it instead)",
  (await readReceiptOcr(rowsOnly(["THANK YOU", "COME AGAIN"]), known, { what })) === null,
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
const asked2: string[] = [],
  loose = async (t: string) => {
    asked2.push(t);
    return /shred/i.test(t)
      ? { name: "Shredded cheese", item: "Shredded sharp cheddar cheese" }
      : t === "ALMOND MLK"
        ? { name: "Almond milk", item: "" }
        : { name: "Zucchini", item: "Celery" };
  };
const cheeses = await readReceiptOcr(shop, have, { what: loose }),
  is = (t: string) => cheeses?.receipt.lines.find(l => l.text === t);
check(
  "of three lines like one item, the likest gets it",
  is("Sharp Shredded")?.match === "Shredded sharp cheddar cheese" &&
    !is("Cheese Shreds")?.match &&
    !is("2 lb Shreds")?.match,
  JSON.stringify(cheeses?.receipt.lines.map(l => [l.text, l.match, l.name])),
);
check(
  "…and the others get names of their own, no two alike",
  new Set(cheeses?.receipt.lines.map(l => l.name.toLowerCase())).size === cheeses?.receipt.lines.length,
  cheeses?.receipt.lines.map(l => l.name).join(),
);
check(
  "a line that says more than an item's name is the model's to tell, and an item nobody has is none",
  asked2.includes("ALMOND MLK") &&
    !asked2.includes("APPLES") &&
    is("ALMOND MLK")?.match === "" &&
    is("ALMOND MLK")?.name === "Almond milk" &&
    is("ZUCCHINI")?.match === "" &&
    is("APPLES")?.match === "Apples",
  asked2.join(),
);
const others = await readReceiptOcr(shop, [...have, "Courgette", "Grated cheese"], {
  also: new Map([
    ["courgette", "Carrots"],
    ["grated cheese", "Shredded sharp cheddar cheese"],
  ]),
  what: async t =>
    /shred/i.test(t)
      ? { name: "x", item: t.startsWith("2") ? "Grated cheese" : "Shredded sharp cheddar cheese" }
      : { name: "Zucchini", item: t === "ZUCCHINI" ? "Courgette" : "" },
});
check(
  "a line that is another name for an item is the item",
  others?.receipt.lines.find(l => l.text === "ZUCCHINI")?.match === "Carrots",
  JSON.stringify(others?.receipt.lines.map(l => [l.text, l.match])),
);
check(
  "…and an item with several names may be several lines",
  others?.receipt.lines.filter(l => l.match === "Shredded sharp cheddar cheese").length === 3,
);
const caps = await readReceiptOcr(shop, ["CARROTS", "shredded cheese", "Apples"], {
  names: new Map([["ZUCCHINI", "carrots"]]),
  what: async t => ({ name: "x", item: t === "Sharp Shredded" ? "SHREDDED Cheese" : "" }),
});
check(
  "capitals never matter, and the household's writing is kept",
  caps?.receipt.lines.find(l => l.text === "ZUCCHINI")?.match === "CARROTS" &&
    caps?.receipt.lines.find(l => l.text === "Sharp Shredded")?.match === "shredded cheese",
  JSON.stringify(caps?.receipt.lines.map(l => [l.text, l.match])),
);
tries = 0;
await readReceiptOcr(shop, have, {
  what: async () => {
    tries++;
    return null;
  },
});
check("a model that is down is not asked for every line", tries === 2, String(tries));
const learnt = await readReceiptOcr(shop, have, {
  what: loose,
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
check("a line that says only the item", saysOnly("GV WHL MLK GAL", "Whole milk") && !saysOnly("ALMOND MLK", "Milk"));

// ---- paper that is not flat (a curled receipt had every price one row down)
/**
 * A receipt as OCR boxes: product numbers and names on the left, prices in a column on the right, laid on bent paper.
 */
type Bend = (x: number, y: number) => number; // how far down a point of the page is moved
const PITCH = 42,
  W = 1100;
function paper(rows: [left: string, right?: string, middle?: string][], bend: Bend): Ocr {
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
