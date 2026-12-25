// The public product libraries: the words of real products (shared/product-words.ts, with the file the app has) and
// products by number (shared/product-numbers.ts), and where they come in when a line is named.
import { elsewhere } from "../shared/known-stores.ts";
import fs from "node:fs";
import { inflateSync } from "fflate";
import { libraryOf } from "../scripts/product-library.ts";
import { realWords } from "../scripts/real-words.ts";
import { inSentence, keyOf, keysOf, numbered, packOf, shortName, type Numbered } from "../shared/product-numbers.ts";
import { letters, pack, readBefore, reader, saidBy, unpack } from "../shared/product-words.ts";
import { composeReceipt, numberedLines, unreadLines, type Taught } from "../shared/receipt-names.ts";
import { listOf, matcher, productReader, unpackProducts } from "../shared/product-match.ts";
import type { RawReceipt } from "../shared/receipt-ocr.ts";
import { readableName } from "../shared/receipt-words.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${JSON.stringify(detail).slice(0, 700)}`}`);
};

// ---- the words
check(
  "a token can be short for a word that has its letters in order, from the first on",
  letters("ckn", "chicken") !== null &&
    letters("tmtoes", "tomatoes") !== null &&
    letters("ckn", "kitchen") === null &&
    letters("chkns", "chicken") === null &&
    letters("ckn", "chicken")! > letters("cn", "chicken")!,
);
const small = libraryOf(
  Array.from({ length: 40 }, (_, i) => [
    {
      code: `1${i}`,
      owner: "A",
      brand: "Alder",
      name: `Cream cheese spread no ${"abcdefghij"[i % 10]}q`,
      short: "CRM CHS",
    },
    { code: `2${i}`, owner: "B", brand: "Birch", name: `Coffee creamer vanilla ${"abcdefghij"[i % 10]}r`, short: "" },
    { code: `3${i}`, owner: "C", brand: "Cedar", name: `Creamer powder ${"abcdefghij"[i % 10]}s`, short: "" },
  ]).flat(),
  [],
);
const again = unpack(pack(small));
check(
  "a library written to a file and read again is the same",
  again.words.join() === small.words.join() &&
    again.pairs.keys.join() === small.pairs.keys.join() &&
    again.pairs.levels.join() === small.pairs.levels.join() &&
    JSON.stringify([...again.short]) === JSON.stringify([...small.short]) &&
    again.counts.every((n, i) => Math.abs(n / small.counts[i]! - 1) < 0.05),
);
const file = fs.readFileSync(new URL("../web/src/library/en.bin", import.meta.url)),
  words = reader(unpack(inflateSync(file)));
const says = (line: string) =>
  words
    .read(line)
    .map(m => m.word || m.token.toUpperCase())
    .join(" ");
check("the app's file is small enough to come with it", file.length < 600 * 1024, file.length);
check(
  "the words beside a token decide what it is short for: CHP is chips, but chops of pork",
  /chops$/.test(says("PORK CHP")) && /chips$/.test(says("POT CHP")),
  [says("PORK CHP"), says("POT CHP")],
);
check("two letters many makers use for a word are that word", says("SR CRM") === "sour cream", says("SR CRM"));
check(
  "shortened lines are read as words of real products",
  says("ORG ARGLA") === "organic arugula" && /seedless grapes/.test(says("RED SDL GRAPES")),
  [says("ORG ARGLA"), says("RED SDL GRAPES")],
);
check("what can't be told stays as printed", says("XQZ VWP") === "XQZ VWP", says("XQZ VWP"));
check(
  "digits that were letters are put right where that makes a word, and sizes stay",
  words.spelled("FR BRD P1ZZA 12OZ") === "FR BRD PIZZA 12OZ" &&
    words.spelled("H0T DOGS 8CT") === "HOT DOGS 8CT" &&
    words.spelled("V8 B12 7UP X0Q9") === "V8 B12 7UP X0Q9",
  [words.spelled("FR BRD P1ZZA 12OZ"), words.spelled("H0T DOGS 8CT"), words.spelled("V8 B12 7UP X0Q9")],
);
check(
  "a name the printed letters can't mean is a guess",
  saidBy("BC SDNLY SL", "Suddenly salad") &&
    saidBy("BE SWT PEAS", "Birds Eye sweet peas") &&
    !saidBy("OSCAR MAYER", "Lunch meat") &&
    !saidBy("BC SDNLY SL", "Sandals") &&
    !saidBy("PEPPERIDGE", "Pepperidge farm bread"),
);

// ---- the numbers
check(
  "a product has one key, with or without its check digit and the zeros in front",
  keyOf("00078742226828") === "7874222682" &&
    keysOf("007874222682").includes("7874222682") &&
    keysOf("078742226828").includes("7874222682"),
  [keyOf("00078742226828"), keysOf("007874222682"), keysOf("078742226828")],
);
check(
  "a maker whose numbers start with 02 has keys like any other",
  keyOf("028400694353") === "2840069435" &&
    keysOf("028400694353").join() === "2840069435" &&
    keysOf("002840069435").includes("2840069435"),
  [keyOf("028400694353"), keysOf("028400694353"), keysOf("002840069435")],
);
check(
  "a produce code, a store's own number and one with the weight in it have none",
  !keysOf("4011").length && !keysOf("203140116").length && !keysOf("020296000000").length && !keyOf("0204011"),
);
check(
  "numbers are spread over the packs",
  new Set(Array.from({ length: 4000 }, (_, i) => packOf(`78742${10000 + i}`))).size > 2300 &&
    /^[0-9a-f]{3}$/.test(packOf("7874222682")),
);
const soda: Numbered = ["7874222682", "Lemon lime soda", "Twist Up"];
check(
  "a number names a line only if the words can be that product: a digit misread is another one",
  numbered("SC TWIST UP", [soda]) === "Twist Up lemon lime soda" && numbered("GV CHNK CHKN", [soda]) === "",
);
check(
  "of two names the one that says more of what is printed, and none that is French",
  numbered("GREEK GODS YGT", [
    ["1", "Strawberry", "The Greek Gods"],
    ["1", "Strawberry flavored greek style yogurt", "THE GREEK GODS"],
  ]) === "Strawberry flavored greek style yogurt" &&
    numbered("THI PNUT CHKN", [["1", "Poulet aux arachides à la Thaïlandaise", ""]]) === "",
);
check(
  "of two libraries' names the one that says what both do",
  numbered("GV PNT BUTTR", [
    ["1", "Spread", "Great Value"],
    ["1", "Creamy peanut butter", "Great Value"],
    ["1", "Peanut butter creamy style", "Great Value"],
  ]) === "Creamy peanut butter",
);
check(
  "a product's name goes without its brand, its size and what is said twice",
  shortName("GREAT VALUE, CREAMY PEANUT BUTTER, CREAMY", "GREAT VALUE") === "Creamy peanut butter" &&
    shortName("HEBREW NATIONAL Beef Franks, 36 OZ", "Hebrew National") === "Beef Franks" &&
    shortName("CHUNK CHICKEN BREAST WITH RIB MEAT IN WATER", "") === "Chunk chicken breast" &&
    shortName("Variety Pack", "CapriSun") === "",
  [shortName("GREAT VALUE, CREAMY PEANUT BUTTER, CREAMY", "GREAT VALUE"), shortName("Variety Pack", "CapriSun")],
);

check(
  "names are written alike: only a brand in them keeps its capital",
  inSentence("Beef Franks") === "Beef franks" &&
    inSentence("GOLDEN OREO COOKIES", "OREO") === "Golden Oreo cookies" &&
    inSentence("Uncured beef franks") === "Uncured beef franks",
);

// ---- where they come in
const raw = {
  store: "Walmart",
  lines: [
    { text: "GV PNT BUTTR", code: "007874237003" },
    { text: "SC TWIST UP", code: "007874222682" },
    { text: "WF ORG ARGLA", code: "" },
    { text: "BC SDNLY SL", code: "" },
  ].map(l => ({ ...l, price: 1, qty: 1, each: 0, discount: 0, size: "", weight: "", perWeight: 0 })),
} as unknown as RawReceipt;
const name = (t: Partial<Taught>) => composeReceipt(raw, { known: [], ...t }).lines.map(l => l.name);
const numbers = { "007874237003": "Creamy peanut butter", "007874222682": "Lemon lime soda" },
  said = { "BC SDNLY SL": "Suddenly salad" };
check(
  "plain grocery words come before the number, the number before a brand, and the model is last",
  name({ library: words, numbers, said }).join() === "Peanut butter,Lemon lime soda,Organic arugula,Suddenly salad",
  name({ library: words, numbers, said }),
);
check(
  "what the household said comes before all of them",
  name({ library: words, numbers, said, names: new Map([["SC TWIST UP", "Fizz"]]) })[1] === "Fizz",
);
check(
  "only the line that isn't in plain words is looked up, and only the one nothing could read is asked about",
  numberedLines(raw, { known: [], library: words })
    .map(l => l.text)
    .join() === "SC TWIST UP" &&
    unreadLines(raw, { known: [], library: words, numbers })
      .map(l => l.text)
      .join() === "BC SDNLY SL",
  [numberedLines(raw, { known: [], library: words }), unreadLines(raw, { known: [], library: words, numbers })],
);
check(
  "a zero read for an O at the front of a word is an O; a size stays",
  words.spelled("0RG GRN 6PK") === "ORG GRN 6PK",
);

// ---- by name and price
const offers = [
    { store: "Costco", item: "Olive oil", product: "Kirkland Signature Organic Extra Virgin Olive Oil", cents: 1599 },
    { store: "Costco", item: "Pecans", product: "", cents: 1599 },
    { store: "Costco", item: "Eggs", product: "Kirkland Signature large eggs", cents: 749 },
    { store: "Costco", item: "Vanilla almond milk", product: "", cents: 899 },
    { store: "Costco", item: "Grapes", product: "Organic green seedless grapes", cents: 849 },
    { store: "Costco", item: "Green beans", product: "", cents: 849 },
    { store: "Walmart", item: "Garlic bread", product: "", cents: 1099 },
  ],
  bought = (text: string, line: Partial<RawReceipt["lines"][number]>) =>
    composeReceipt(
      { ...raw, store: "Costco", lines: [{ ...raw.lines[0]!, code: "", ...line, text }] },
      { known: offers.map(o => o.item), offers, library: words },
    ).lines[0]!.match;
check(
  "a line that costs what a product of the household costs there, and fits its letters, is that product",
  bought("ORG EXT VRGN OL", { price: 15.99 }) === "Olive oil" && bought("ORG GRN GRPS", { price: 8.49 }) === "Grapes",
  [bought("ORG EXT VRGN OL", { price: 15.99 }), bought("ORG GRN GRPS", { price: 8.49 })],
);
check(
  "…not at another price, not at another store, and not by one word of several or a store's own brand",
  bought("ORG EXT VRGN OL", { price: 14.99 }) === "" &&
    bought("GRLC TST", { price: 10.99 }) === "" &&
    bought("ALMND", { price: 8.99 }) === "" &&
    bought("KIRKLAND SIG", { price: 7.49 }) === "",
  [bought("ORG EXT VRGN OL", { price: 14.99 }), bought("GRLC TST", { price: 10.99 }), bought("ALMND", { price: 8.99 })],
);
check(
  "…by the price of one, of a pound, and with a coupon off",
  bought("ORG EXT VRGN OL", { price: 31.98, qty: 2, each: 15.99 }) === "Olive oil" &&
    bought("ORG GRN GRPS", { price: 12.74, weight: "1.5 lb", perWeight: 8.49 }) === "Grapes" &&
    bought("ORG EXT VRGN OL", { price: 18.99, discount: 3 }) === "Olive oil",
);

const called = (text: string, store = "Trader Joe's") =>
  composeReceipt({ ...raw, store, lines: [{ ...raw.lines[0]!, text, code: "" }] }, { known: [], library: words })
    .lines[0]!.name;
check(
  "the words beside it overrule what a short form usually is, and DRY and ON are words already",
  called("ORG BLUE CORN TORT CHIPS") === "Organic blue corn tortilla chips" &&
    called("OG ANC GRN GRANOLA") === "Organic ancient grain granola" &&
    /dry/.test(called("BLUEBERRY 12 DRY")) &&
    /tomatoes on vine/i.test(called("TOMATOES ON VINE")),
  ["ORG BLUE CORN TORT CHIPS", "OG ANC GRN GRANOLA", "BLUEBERRY 12 DRY", "TOMATOES ON VINE"].map(t => called(t)),
);
check(
  "Trader Joe's marks in front of fruit and vegetables are left out",
  called("R-GRAPES SABEL SEEDLESS") === "Grapes sabel seedless" && called("A-AVOCADO BAG HASS 4CT") === "Avocado hass",
  [called("R-GRAPES SABEL SEEDLESS"), called("A-AVOCADO BAG HASS 4CT")],
);

// ---- a line held against whole products
const many = (names: string[]) =>
    names.flatMap(n => ["", " Large", " Classic", " Family", " Value", " Big", " Little", " Gift"].map(x => n + x)),
  sold = many([
    "Traditional Medicinals Roasted Dandelion Root Tea",
    "Buddha Dandelion Root Tea",
    "Tetley Decaffeinated Black Tea",
    "Barilla Whole Grain Spaghetti",
    "Barilla Spaghetti",
    "Kashi Oat Bar",
    "Warburtons Crumpets",
    "Warm Apple Pie",
    "Rita Rite Tea",
  ]),
  list = unpackProducts(listOf(sold)),
  whole = productReader(matcher(list, unpack(inflateSync(file))), words),
  meant = (line: string) => whole.read(line).map(m => m.word || `?${m.token}`);
check(
  "the file has every product's words back, and no word that few have",
  list.words.includes("dandelion") &&
    list.from.length - 1 === new Set(sold).size &&
    [...list.of.subarray(list.from[0]!, list.from[1]!)].every((w, i, all) => !i || w > all[i - 1]!) &&
    unpackProducts(listOf(["Rare thing", ...sold])).words.every(w => w !== "rare"),
  [list.words.length, list.from.length],
);
check(
  "short forms are what makes the whole line a product: a brand, and words by the start of them",
  meant("TEA DAND RT").join() === "tea,dandelion,root" &&
    meant("WARB CRUMPETS").join() === "warburtons,crumpets" &&
    meant("BAR SPAG").join() === "barilla,spaghetti",
  [meant("TEA DAND RT"), meant("WARB CRUMPETS"), meant("BAR SPAG")],
);
{
  // Words are put right by many products, so these are on many, each with three more words
  const many = (name: string, n: number) =>
      Array.from(
        { length: n },
        (_, i) =>
          `${name} ${[..."qxz"].map((c, k) => `${"abcdefghij"[Math.floor(i / 10 ** k) % 10]}${c}${c}`).join(" ")}`,
      ),
    common = productReader(
      matcher(
        unpackProducts(listOf([...sold, ...many("Mild Cheese", 1000), ...many("Lighter Spread", 30)])),
        unpack(inflateSync(file)),
      ),
      words,
    ),
    said = (line: string) => common.read(line).map(m => m.word || `?${m.token}`);
  check(
    "a word with one letter misread or broken in print is the common word that it nearly is, and no other",
    said("Lighter Cheeso").join() === "lighter,cheese" &&
      said("CHOESE").join() === "cheese" &&
      said("CHOOSO").join() === "?chooso" &&
      said("SPREED").join() === "?spreed",
    [said("Lighter Cheeso"), said("CHOESE"), said("CHOOSO"), said("SPREED")],
  );
}
{
  const p = (n: number, name: string, brand = "") => Array.from({ length: n }, () => ["", name, brand] as const),
    real = realWords([
      ...p(200, "Cheddar cheese"),
      ...p(4, "Chedder cheese"),
      ...p(25, "Panko crumbs"),
      ...p(3, "Xqualor crumbs"),
      ...p(20, "Crumbs", "Zorbex"),
      ...p(2, "Cheddars crumbs"),
    ]);
  check(
    "the list has English words, brands and what many products say; a mistyped word is put right, and others are left out",
    ["cheddar", "chedder", "panko", "zorbex", "xqualor", "crumbs"].map(real).join() ===
      "cheddar,cheddar,panko,zorbex,,crumbs",
    ["cheddar", "chedder", "panko", "zorbex", "xqualor", "crumbs"].map(real),
  );
}
check(
  "what fits no product stays, and what may be says only that another guess is in doubt",
  meant("ZWQK VRX").join() === "?zwqk,?vrx" && whole.read("ZWQK VRX").every(m => !m.word),
  whole.read("ZWQK VRX"),
);
check(
  "what was read on another day is used again, and other lines are read now",
  readBefore({ "TEA DAND": [{ token: "tea", word: "kept", sure: 1 }] }, words).read("TEA DAND")[0]!.word === "kept" &&
    readBefore({}, words).read("ORG ARGLA")[0]!.word === words.read("ORG ARGLA")[0]!.word,
);
{
  const line = (text: string) =>
    composeReceipt({ ...raw, store: "", lines: [{ ...raw.lines[0]!, text, code: "" }] }, { known: [], library: whole })
      .lines[0]!.name;
  check(
    "a receipt's line is named that way, joined words too",
    line("TEA DAND RT") === "Tea dandelion root" && /potato & cheese/i.test(line("POTATO&CHS")),
    [line("TEA DAND RT"), line("POTATO&CHS")],
  );
  const tikka = matcher(
      unpackProducts(listOf([...many(["Publix Chicken Tikka"]), ...many(["Oreo Classic Cookie", "Office Container"])])),
      unpack(inflateSync(file)),
    ),
    at = (store: string, text: string) =>
      composeReceipt(
        { ...raw, store, lines: [{ ...raw.lines[0]!, text, code: "" }] },
        { known: [], library: productReader(tikka, words) },
      ).lines[0]!.name;
  check(
    "one chain's own brand is on no other's receipt",
    at("Publix", "PUBLI CHICKEN TIKKA") !== at("Kroger", "PUBLI CHICKEN TIKKA") &&
      !/publix/i.test(at("Kroger", "PUBLI CHICKEN TIKKA")) &&
      elsewhere("tesco", "Aldi") &&
      !elsewhere("tesco", "Tesco Extra") &&
      !elsewhere("chicken", "Aldi"),
    [at("Publix", "PUBLI CHICKEN TIKKA"), at("Kroger", "PUBLI CHICKEN TIKKA")],
  );
  check(
    "words printed as one are taken apart, with a letter behind them left out",
    ["GREATGRAINS", "ASIANSTIRFR", "MINCEDGARLIF", "KSPLANTDISH"].map(words.parted).join() ===
      "GREAT GRAINS,ASIAN STIR FRY,MINCED GARLI,PLANT DISH",
    ["GREATGRAINS", "ASIANSTIRFR", "MINCEDGARLIF", "KSPLANTDISH"].map(words.parted),
  );
  check(
    "no word that is known, or is short for one, is taken apart",
    ["BLACKBRY", "STRAWBERR", "CHOCOLATE", "PINEAPPL", "KRONENBOURG"].every(w => words.parted(w) === w) &&
      at("Target", "COTTONELLE") === "Toilet paper" &&
      at("Aldi", "GRAPES F") === "Grapes",
    [at("Target", "COTTONELLE"), at("Aldi", "GRAPES F")],
  );
  const says = (texts: string[]) => texts.map(x => at("Aldi", x)).join(", ");
  check(
    "a kind printed behind its product goes in front of it, but MILK CHOCOLATE stays",
    says(["CHEESE ITALIAN", "BREAD BROWN", "PEPPERS BELL GREEN", "MILK CHOCOLATE", "CHEESE STICKS"]) ===
      "Italian cheese, Brown bread, Green bell peppers, Milk chocolate, Cheese sticks",
    says(["CHEESE ITALIAN", "BREAD BROWN", "PEPPERS BELL GREEN", "MILK CHOCOLATE", "CHEESE STICKS"]),
  );
  check(
    "sizes that touch a word, and marks of taxes, are no part of the name",
    says(["WHIP CREAM1L", "BANANASX5", "HUMMUS MRJ", "AVO X4"]) === "Whip cream, Bananas, Hummus, Avocados",
    says(["WHIP CREAM1L", "BANANASX5", "HUMMUS MRJ", "AVO X4"]),
  );
  check(
    "short forms by what is beside them: fairtrade bananas, extra sharp cheddar, batter that is no battery",
    says(["BANANAS FT", "XTRA SHRP CHED", "HADDOCK IN BATTER", "B/S BREAST", "NEW POTS"]) ===
      "Bananas fairtrade, Extra sharp cheddar, Haddock in batter, Boneless skinless breast, New potatoes",
    says(["BANANAS FT", "XTRA SHRP CHED", "HADDOCK IN BATTER", "B/S BREAST", "NEW POTS"]),
  );
  check(
    "a brand that kept its vowels is not a longer word: CONAIR is no container",
    !/container/i.test(at("Target", "CONAIR CLIPS")),
    at("Target", "CONAIR CLIPS"),
  );
}

{
  const known = (w: string) => ({ grd: "ground", trk: "turkey" })[w.toLowerCase()] ?? "";
  check(
    "a line that is mostly unread keeps its words as printed, with those that could be read written out",
    readableName("BBX ZQF GRD VXW", known) === "" &&
      readableName("BBX ZQF GRD VXW", known, undefined, true) === "Bbx zqf ground vxw" &&
      readableName("BBX ZQF VXW", known, undefined, true) === "",
    readableName("BBX ZQF GRD VXW", known, undefined, true),
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
