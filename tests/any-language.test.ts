// Languages the app has no texts in yet: what it can do for them without any words of theirs, and that a language's file
// (shared/speech.ts) can say what is needed in very different ones. The words here are samples, and no translation.
import { categoriesIn, namesTyped } from "../shared/categories.ts";
import { textOf } from "../shared/charset.ts";
import { codeLetters } from "../shared/digits.ts";
import { readFile, readText } from "../shared/import-read.ts";
import { ingredientItem } from "../shared/ingredients.ts";
import { itemTwins } from "../shared/item-match.ts";
import { alike, atOdds, capital, folded, upTo, wordsIn } from "../shared/letters.ts";
import { amountOf, matchName, scaleLine } from "../shared/purchase.ts";
import { readSize } from "../shared/read-size.ts";
import { fromTheRight, inScript } from "../shared/ocr-steps.ts";
import { scriptAsked, scriptFor } from "../shared/reader-files.ts";
import { dateIn, matchKnown, parseOcr, plainName } from "../shared/receipt-ocr.ts";
import { renameIn } from "../shared/recipe-rename.ts";
import { sectionIn, speak, unitSaid, type Speech } from "../shared/speech.ts";
import { timesIn } from "../shared/times.ts";
import { asSpelled } from "../web/src/overlay.ts";
import { amount, loose, parseEntry } from "../web/src/parse.ts";
import { formOf } from "../scripts/po.ts";
import { pluralRule } from "../scripts/words.ts";

let passed = 0,
  failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n        ${JSON.stringify(got)}\n   not  ${JSON.stringify(want)}`}`,
  );
};
/** Each line's answer beside the right one. */
const all = (name: string, read: (s: string) => unknown, of: Record<string, unknown>) =>
  check(
    name,
    Object.keys(of).map(s => [s, read(s)]),
    Object.entries(of),
  );
/** "2 kg Papas" */
const typed = (s: string) => {
  const e = parseEntry(s);
  return [amount(e.qty, e.unit), e.name, e.note && `(${e.note})`].filter(Boolean).join(" ");
};
/** How much, in the measure prices are compared in, and of what. */
const line = (s: string) => {
  const i = ingredientItem(s),
    a = amountOf(s);
  return i ? `${Math.round(a.n * 100) / 100} ${a.unit}|${i.name}${i.pantry ? "|pantry" : ""}` : "";
};
const minutes = (s: string) =>
  timesIn(s)
    .map(t => `${s.slice(t.at, t.end)}=${t.ms / 60000}`)
    .join("|");
const NONE: Speech["recipe"] = {
  units: {}, about: "", of: "", size: "(?!)", prep: "", prepAfter: "", kind: "", aside: "(?!)", pantry: "", heading: "(?!)",
}; // prettier-ignore

// ---- letters

all("one name, however it is spelled", alike, {
  İncir: "incir",
  INCIR: "incir",
  أَرُزّ: "ارز",
  كباب: "كباب",
  کباب: "كباب",
  Ｍｉｌｋ: "milk",
  "\u200fחלב\u200e": "חלב",
  Crème: "crème",
  "പാല്\u200d": "പാൽ",
  തേങ്ങാപ്പാലിൻ്റെ: "തേങ്ങാപ്പാലിന്റെ",
  യൌവനം: "യൗവനം",
});
all("a search leaves out what a reader can do without", folded, {
  "Crème brûlée": "creme brulee",
  Weißbrot: "weissbrot",
  Smørrebrød: "smorrebrod",
  Żurek: "zurek",
  "Đường nâu": "duong nau",
  トマト: "とまと",
  ﾄﾏﾄ: "とまと",
  Йогурт: "йогурт",
  ไข่: "ไข่",
  ज़ीरा: "जीरा",
});
check(
  "a Korean word is found while it is typed",
  ["ㅇ", "야", "양", "양ㅍ", "양파"].map(s => loose("양파").startsWith(loose(s))),
  Array(5).fill(true),
);
all("words where none have a space between them", s => wordsIn(s).join(" "), {
  低脂肪牛乳: "低 脂肪 牛乳",
  "番茄酱 500g": "番茄 酱 500g",
  "นมสด 1 ขวด": "นมสด 1 ขวด",
  تخم‌مرغ: "تخم مرغ",
  "chicken broth": "chicken broth",
});
speak(null, "vi");
check(
  "a Vietnamese mark is another word",
  [atOdds("me", "mè"), atOdds("Bơ", "Bò"), atOdds("banh mi", "bánh mì")],
  [true, true, false],
);
check(
  "and beef isn't taken for butter",
  itemTwins(["Bơ", "Bò", "Bánh mì", "banh mi"].map(name => ({ name }))).map(t => [t.a.name, t.b.name]),
  [["Bánh mì", "banh mi"]],
);
check("nor tamarind for sesame", matchName("me", ["Mè", "Muối"]), undefined);
speak(null);
for (const [l, was, is] of [
  ["tr", "incir", "İncir"],
  ["en", "incir", "Incir"],
  ["nl", "ijs", "IJs"],
  ["el", "άρτος", "Άρτος"],
  ["ka", "პური", "პური"],
  ["ar", "خبز", "خبز"],
] as const)
  check(`a capital at the start, in ${l}`, capital(was, l), is);
check(
  "a text is never cut inside a letter",
  [upTo("👩‍👩‍👧 family", 9), upTo("aé́x", 2), upTo("नमस्ते", 4), upTo("abc", 2)],
  ["👩‍👩‍👧 ", "a", "नम", "ab"],
);
{
  const d = { known: [{ name: "İncir" }, { name: "أرز" }, { name: "Pâté" }], items: [{ name: "Süt" }] };
  check(
    "an item is found by any spelling, and one with other accents is another",
    ["incir", "أَرُزّ", "ارز", "Pate", "süt", "Elma"].map(n => asSpelled(d, n)),
    ["İncir", "أرز", "أرز", "Pate", "süt", "Elma"],
  );
}

// ---- without a language's own words

all("metric units in other scripts", typed, {
  "2 кг картофеля": "2 kg Картофеля",
  "молоко 500 мл": "500 mL Молоко",
  "٢ كغ أرز": "2 kg أرز",
  "200克面粉": "200 g 面粉",
  "דבש 500 גרם": "500 g דבש",
  "नमक 1 किलो": "1 kg नमक",
  "นม 2 ลิตร": "2 L นม",
  "牛乳（低脂肪）": "牛乳 (低脂肪)",
  "３ ミルク": "×3 ミルク",
  "牛乳×2": "×2 牛乳",
});
all("the size in a product's name", s => { const r = readSize(s)?.size; return r ? `${r.qty} ${r.unit}` : ""; }, {
  "Молоко 3,2% 930 мл": "930 mL",
  "Рис 1,5 кг": "1.5 kg",
  "حليب ٢ لتر": "2 L",
  "酱油 500毫升": "500 mL",
  "醤油 1リットル": "1 L",
}); // prettier-ignore
all("an amount that comes last", line, {
  "玉ねぎ 2個": "2 |玉ねぎ",
  "牛乳 200ml": "6.76 fl oz|牛乳",
  "양파 1/2개": "0.5 |양파",
  鸡蛋3个: "3 |鸡蛋",
  "Мука — 200 г": "7.05 oz|Мука",
  "Flour: 2 cups": "16 fl oz|Flour",
});
check("a name by the word that says what it is", [
  matchName("番茄酱", ["番茄", "酱油"]) ?? "",
  matchName("牛乳", ["低脂肪牛乳"]) ?? "",
  matchName("عصير برتقال", ["برتقال", "عصير"]) ?? "",
  matchName("молоко", ["Кокосовое молоко"]) ?? "",
], ["", "低脂肪牛乳", "عصير", "Кокосовое молоко"]); // prettier-ignore

// ---- with them

const ja: Speech = {
  units: { can: ["缶"], bottle: ["本"], pack: ["パック"], bag: ["袋"], ct: ["個"] },
  forms: 1,
  head: "last",
  sections: { "Dairy & Eggs": "牛乳,卵,チーズ", Produce: "玉ねぎ,トマト", Pantry: "醤油,ケチャップ" },
  anywhere: { Frozen: "冷凍" },
  ends: [],
  recipe: {
    ...NONE,
    units: { tbsp: "大さじ", tsp: "小さじ", cups: "カップ", pieces: "個", bottles: "本" },
    about: "約", of: "の", aside: "少々|適量|お好みで", prepAfter: "みじん切り", pantry: "塩|水|こしょう", heading: "(?!)",
    unitFirst: true, amountLast: true,
  },
  page: { ingredients: "材料", steps: "作り方|手順", notes: "メモ|コツ", serves: "分量" },
  times: { hour: "時間", minute: "分", second: "秒", to: "から", and: "と", half: "半", quarter: "", numbers: {}, words: {} },
}; // prettier-ignore
speak(ja, "ja", formOf({ "Plural-Forms": pluralRule("ja") }));
all("ja: ingredients", line, {
  "玉ねぎ 2個": "2 pieces|玉ねぎ",
  "醤油 大さじ2": "1 fl oz|醤油",
  "砂糖 小さじ1/2": "0.08 fl oz|砂糖",
  "牛乳 約200ml": "6.76 fl oz|牛乳",
  "塩 少々": "1 |塩|pantry",
  "にんじん、薄切り 1本": "1 bottle|にんじん",
});
all("ja: typed on the list", typed, { 牛乳2本: "2 本 牛乳", "ケチャップ 3 缶": "3 缶 ケチャップ" });
all("ja: sections", sectionIn, {
  低脂肪牛乳: "Dairy & Eggs",
  冷凍餃子: "Frozen",
  トマトケチャップ: "Pantry",
  石鹸: "",
});
all("ja: times", minutes, {
  "中火で20分煮る。": "20分=20",
  "１時間３０分焼く": "１時間３０分=90",
  "10〜15分蒸す": "10〜15分=10",
});
{
  const r = readText(
    "親子丼\n分量 2人分\n\n材料\n・鶏もも肉 200g\n・玉ねぎ 1個\n\n作り方\n1．玉ねぎを薄切りにする。\n2．鶏肉を煮て、卵でとじる。",
  ).recipes[0];
  check("ja: a pasted recipe", [r?.name, r?.servings, r?.ingredients, r?.steps], [
    "親子丼", "2人分", "鶏もも肉 200g\n玉ねぎ 1個", "玉ねぎを薄切りにする。\n鶏肉を煮て、卵でとじる。",
  ]); // prettier-ignore
}

const ru: Speech = {
  units: { bottle: ["бутылка", "бутылки", "бутылок"], can: ["банка", "банки", "банок"], pack: ["пачка", "пачки", "пачек"] },
  forms: 3,
  head: "first",
  after: "а|ы|и|у|о|е|ов|ей|ами|ом",
  sections: { "Dairy & Eggs": "молоко,сыр,яйц", Produce: "картофел,лук", Drinks: "сок" },
  anywhere: { Frozen: " заморожен" },
  ends: [["ы$", "а"]],
  recipe: {
    ...NONE,
    units: { tbsp: "ст\\.?\\s*л\\.?|столов\\S+ лож\\S+", tsp: "ч\\.?\\s*л\\.?", cups: "стакан(?:а|ов)?" },
    aside: "по вкусу", pantry: "соль|вода",
  },
  times: { hour: "час(?:а|ов)?", minute: "минут[аы]?|мин", second: "секунд[аы]?", to: "до", and: "и", half: "", quarter: "", numbers: {}, words: { "полчаса": 30 } },
}; // prettier-ignore
speak(ru, "ru", formOf({ "Plural-Forms": pluralRule("ru") }));
check("ru: three forms of a unit", [1, 2, 5, 21, 11].map(n => amount(n, "bottle")), [
  "1 бутылка", "2 бутылки", "5 бутылок", "21 бутылка", "11 бутылок",
]); // prettier-ignore
all("ru: ingredients", line, {
  "2 ст. л. сахара": "1 fl oz|Сахара",
  "Мука 2 стакана": "16 fl oz|Мука",
  "соль по вкусу": "1 |Соль|pantry",
});
all("ru: typed on the list", typed, { "5 бутылок сока": "5 бутылок Сока", "сок 2 бутылки": "2 бутылки Сок" });
all("ru: sections", sectionIn, {
  "Молоко 3,2%": "Dairy & Eggs",
  "Сок яблочный": "Drinks",
  "Замороженная вишня": "Frozen",
});
all("ru: times", minutes, {
  "Варить 20 минут.": "20 минут=20",
  "1 час 30 мин": "1 час 30 мин=90",
  "Через полчаса": "полчаса=30",
});

const ar: Speech = {
  units: { bottle: ["زجاجات", "زجاجة", "زجاجتان", "زجاجات", "زجاجة", "زجاجة"] },
  forms: 6,
  head: "first",
  before: "ال|و|وال",
  after: "ات|ة",
  sections: { "Dairy & Eggs": "حليب,جبن,بيض", Produce: "طماطم,بصل" },
  anywhere: { Frozen: "مجمد" },
  ends: [],
  recipe: { ...NONE, units: { cups: "أكواب|كوب", tbsp: "ملاعق كبيرة|ملعقة كبيرة" }, aside: "حسب الرغبة", pantry: "ملح|ماء" },
  times: { hour: "ساعات|ساعة", minute: "دقائق|دقيقة", second: "ثانية", to: "إلى", and: "و", half: "نصف", quarter: "ربع", numbers: {}, words: {} },
}; // prettier-ignore
speak(ar, "ar", formOf({ "Plural-Forms": pluralRule("ar") }));
all("ar: ingredients, in its own digits", line, {
  "٢ كوب دقيق": "16 fl oz|دقيق",
  "٣ ملاعق كبيرة سكر": "1.5 fl oz|سكر",
  "ملح حسب الرغبة": "1 |ملح|pantry",
});
all("ar: sections, with and without the article", sectionIn, {
  الحليب: "Dairy & Eggs",
  "بصل أحمر": "Produce",
  "خضار مجمدة": "Frozen",
});
all("ar: times", minutes, { "يطبخ لمدة ٢٠ دقيقة": "٢٠ دقيقة=20", "10 دقائق": "10 دقائق=10" });

const hi: Speech = {
  units: { pack: ["पैकेट", "पैकेट"] },
  head: "last",
  sections: { Produce: "प्याज,आलू", "Dairy & Eggs": "दूध,पनीर" },
  anywhere: {},
  ends: [],
  recipe: { ...NONE, units: { cups: "कप", tsp: "छोटा चम्मच", tbsp: "बड़ा चम्मच" }, aside: "स्वादानुसार", pantry: "नमक|पानी" },
  times: { hour: "घंटे|घंटा", minute: "मिनट", second: "सेकंड", to: "से", and: "और", half: "", quarter: "", numbers: {}, words: {} },
}; // prettier-ignore
speak(hi, "hi", formOf({ "Plural-Forms": pluralRule("hi") }));
all("hi: ingredients", line, {
  "२ कप आटा": "16 fl oz|आटा",
  "1 छोटा चम्मच हल्दी": "0.17 fl oz|हल्दी",
  "नमक स्वादानुसार": "1 |नमक|pantry",
});
all("hi: times and sections", s => minutes(s) || sectionIn(s), { "१० मिनट पकाएं": "१० मिनट=10", "लाल प्याज": "Produce" });

const sw: Speech = {
  units: { bottle: ["chupa", "chupa"] },
  head: "first",
  sections: { "Dairy & Eggs": "maziwa,mayai" },
  anywhere: {},
  ends: [],
  recipe: { ...NONE, units: { cups: "vikombe|kikombe", tsp: "vijiko vidogo|kijiko kidogo" }, of: "vya|cha|ya", pantry: "maji|chumvi", unitFirst: true },
  times: { hour: "saa", minute: "dakika", second: "sekunde", to: "hadi", and: "na", unitFirst: true, half: "", quarter: "", numbers: {}, words: {} },
}; // prettier-ignore
speak(sw, "sw", formOf({ "Plural-Forms": pluralRule("sw") }));
all("sw: the unit before the number", line, {
  "Unga vikombe 2": "16 fl oz|Unga",
  "Sukari kikombe 1": "8 fl oz|Sukari",
});
all("sw: times", minutes, { "Pika kwa dakika 20": "dakika 20=20" });

const tr: Speech = {
  units: { bottle: ["şişe", "şişe"] },
  head: "last",
  after: "ı|i|u|ü|lar|ler|lı|li",
  sections: { Produce: "incir,ıspanak,soğan", "Dairy & Eggs": "süt,peynir" },
  anywhere: {},
  ends: [["l[ae]r$", ""]],
  recipe: { ...NONE, units: { cups: "su bardağı|bardak", tbsp: "yemek kaşığı" }, pantry: "tuz|su" },
  times: { hour: "saat", minute: "dakika|dk", second: "saniye", to: "ila", and: "ve", half: "", quarter: "", numbers: {}, words: {} },
}; // prettier-ignore
speak(tr, "tr", formOf({ "Plural-Forms": pluralRule("tr") }));
all("tr: both letters i", s => sectionIn(s) || line(s) || typed(s), {
  İNCİR: "Produce",
  ISPANAK: "Produce",
  "2 su bardağı un": "16 fl oz|Un",
});
all("tr: typed on the list", typed, { "incir 2 kg": "2 kg İncir" });

const zh: Speech = {
  units: { bottle: ["瓶"], pack: ["包"] },
  forms: 1,
  head: "last",
  sections: { "Dairy & Eggs": "牛奶,鸡蛋", Pantry: "酱油,米" },
  anywhere: { Frozen: "冷冻|速冻" },
  ends: [],
  recipe: { ...NONE, units: { tbsp: "汤匙|大勺", tsp: "茶匙|小勺", cups: "杯", pieces: "个" }, aside: "适量", pantry: "盐|水", amountLast: true },
  times: { hour: "小时", minute: "分钟", second: "秒", to: "到|至", and: "", half: "半", quarter: "", numbers: {}, words: {} },
}; // prettier-ignore
speak(zh, "zh-Hans", formOf({ "Plural-Forms": pluralRule("zh") }));
all("zh: ingredients", line, {
  "酱油 2汤匙": "1 fl oz|酱油",
  "鸡蛋 3个": "3 pieces|鸡蛋",
  "2杯面粉": "16 fl oz|面粉",
  盐适量: "1 |盐|pantry",
});
all("zh: times and sections", s => minutes(s) || sectionIn(s), {
  煮15分钟: "15分钟=15",
  速冻水饺: "Frozen",
  纯牛奶: "Dairy & Eggs",
});

// ---- an amount goes up in its own digits and order

speak(null);
check("a line for twice as many", [
  scaleLine("玉ねぎ 2個", 2), scaleLine("2 кг картофеля", 2), scaleLine("٢ كغ أرز", 2), scaleLine("牛乳 200ml", 1.5),
], ["玉ねぎ 4個", "4 кг картофеля", "٤ كغ أرز", "牛乳 300ml"]); // prettier-ignore
check("a new name in a recipe's line", [
  renameIn("玉ねぎ 2個", "玉ねぎ", "長ねぎ", () => true), renameIn("2 кг картофель", "Картофель", "Батат", () => true),
], ["長ねぎ 2個", "2 кг батат"]); // prettier-ignore

// ---- pasted recipes and tables, in the languages the app has

for (const [l, text, name, serves, table] of [
  [
    "es",
    "Tortilla de patatas\nPara 4 personas\n\nIngredientes:\n- 6 huevos\n- sal\n\nPreparación\n1. Pelar las patatas.\n\nNotas\nMejor templada.",
    "Tortilla de patatas",
    "4 personas",
    "Artículo;Cantidad;Unidad;Comprado\nLeche;2;L;x",
  ],
  [
    "fr",
    "Quiche lorraine\nPour 6 personnes\nCuisson : 45 min\n\nIngrédients\n3 œufs\nsel\n\nPréparation\nBattre les œufs.\n\nAstuces\nServir tiède.",
    "Quiche lorraine",
    "6 personnes",
    "Article;Quantité;Unité;Fait\nLait;2;L;x",
  ],
  [
    "de",
    "Kartoffelsuppe\nFür 4 Portionen\n\nZutaten\n2 Möhren\nSalz\n\nZubereitung\nAlles kochen lassen.\n\nTipps\nMit Brot servieren.",
    "Kartoffelsuppe",
    "4 Portionen",
    "Artikel;Menge;Einheit;Erledigt\nMilch;2;L;x",
  ],
  [
    "ml",
    "നാടൻ കോഴിക്കറി\n4 പേർക്ക്\n\nആവശ്യമായ സാധനങ്ങൾ\nചിക്കൻ - 1 കിലോ\nഉപ്പ് - ആവശ്യത്തിന്\n\nതയ്യാറാക്കുന്ന വിധം\nഎല്ലാം വേവിക്കുക.\n\nകുറിപ്പ്\nചൂടോടെ വിളമ്പുക.",
    "നാടൻ കോഴിക്കറി",
    "4 പേർക്ക്",
    "ഇനം;അളവ്;യൂണിറ്റ്;വാങ്ങി\nപാൽ;2;L;x",
  ],
] as const) {
  // prettier-ignore
  speak((await import(`../web/src/languages/${l}.ts`)).speech, l);
  const r = readText(text).recipes[0];
  check(
    `${l}: a pasted recipe`,
    [r?.name, r?.servings, r?.ingredients.split("\n").length, r?.steps.split("\n").length, !!r?.notes],
    [name, serves, 2, 1, true],
  );
  const own = unitSaid("ct", 12)!;
  check(`${l}: a size is written and read in its own units`, [readSize(`12 ${own}`)?.size, readSize("1,5 L")?.size, readSize(`500 g, 6 ${unitSaid("can", 6)}`)?.pack?.count], [{ qty: 12, unit: "ct" }, { qty: 1.5, unit: "L" }, 6]); // prettier-ignore
  const { items } = readFile(new TextEncoder().encode(table), "list.csv");
  check(
    `${l}: a list saved as a table`,
    items.map(i => [i.text.slice(0, 4), i.done]),
    [["2 L ", true]],
  );
}
for (const [l, of] of Object.entries({
  fr: [
    ["500 g de pommes de terre", ["Pommes"], undefined],
    ["3 pommes", ["Pommes de terre"], undefined],
    ["1 pomme", ["Pommes de terre", "Pommes golden"], "Pommes golden"],
    ["20 cl de lait de coco", ["Lait entier"], undefined],
    ["120 ml de lait", ["Lait de coco", "Lait entier"], "Lait entier"],
  ],
  es: [
    ["100 g de pan rallado", ["Pan"], undefined],
    ["200 ml de crema", ["Queso crema"], undefined],
    ["240 ml de leche", ["Leche de coco", "Leche entera"], "Leche entera"],
    ["2 cebollas moradas", ["Cebollas"], "Cebollas"],
  ],
  de: [["200 ml Milch", ["Kokosmilch", "Fettarme Milch"], "Fettarme Milch"]],
} as const)) {
  speak((await import(`../web/src/languages/${l}.ts`)).speech, l);
  for (const [line, names, is] of of)
    check(`${l}: ${line}, with ${names.join(" and ")} known`, matchName(ingredientItem(line)!.name, [...names]), is);
}
speak((await import("../web/src/languages/fr.ts")).speech, "fr");
check(
  "apples and potatoes aren't offered as one item",
  itemTwins([{ name: "Pommes" }, { name: "Pommes de terre" }]).length,
  0,
);
speak(null);
check(
  "en: servings on a line of their own",
  readText("Pea soup\n4 servings\n\nIngredients\n2 cups peas\nsalt\n\nDirections\nBoil it all.").recipes[0]?.servings,
  "4 servings",
);

// ---- files of older programs

const bytes = (...x: number[]) => new Uint8Array(x);
check("text in the character sets of before", [
  textOf(bytes(0x8b, 0x8d, 0x93, 0xfb), ["ja"]), // Shift_JIS
  textOf(bytes(0xb5, 0xed, 0xc6, 0xfd), ["ja"]), // EUC-JP
  textOf(bytes(0xc5, 0xa3, 0xc4, 0xcc), ["zh-CN"]), // GB 18030
  textOf(bytes(0xa4, 0xfb, 0xa5, 0xa4), ["zh-TW"]), // Big5
  textOf(bytes(0xec, 0xee, 0xeb, 0xee, 0xea, 0xee), ["ru-RU"]),
  textOf(bytes(0x63, 0x72, 0xe8, 0x6d, 0x65), ["fr"]),
  textOf(bytes(0x63, 0x72, 0xe8, 0x6d, 0x65), []),
  textOf(new TextEncoder().encode("молоко"), ["ja"]),
  textOf(bytes(0xec, 0xee, 0xeb, 0xee, 0xea, 0xee), [], "text/html; charset=windows-1251"),
], ["牛乳", "牛乳", "牛奶", "牛奶", "молоко", "crème", "crème", "молоко", "молоко"]); // prettier-ignore
check(
  "a list from such a file",
  readFile(bytes(0x8b, 0x8d, 0x93, 0xfb, 0x0a, 0x97, 0x91), "list.txt", ["ja"]).items.map(i => i.text),
  ["牛乳", "卵"],
);
check(
  "a list on one line, with the commas of other scripts",
  ["牛乳、卵、パン", "حليب، بيض", "米，酱油", "Milk, 1,5 kg Mehl"].map(s => readText(s).items.length),
  [3, 2, 2, 2],
);

// ---- receipts: as the readers of each script give them (shared/ocr-steps.ts), laid out in two columns

const RECEIPTS: [string, string, [string, string][], string[], number, { digits?: number }?][] = [
  ["ru", "", [["ПЯТЁРОЧКА", ""], ["МОЛОКО 3,2% 930МЛ", "89,99"], ["СЫР РОССИЙСКИЙ", "179,90"], ["Картофель", "62,40 руб."], ["ИТОГО", "332,29"], ["НАЛИЧНЫМИ", "500,00"], ["СДАЧА", "167,71"]], ["Молоко 3,2% 930мл", "Сыр российский", "Картофель"], 332.29],
  ["uk", "", [["Хліб пшеничний", "28,50"], ["Сир кисломолочний", "65,00"], ["CYMA", "93,50"], ["ГОТІВКА", "100,00"]], ["Хліб пшеничний", "Сир кисломолочний"], 93.5],
  ["el", "", [["ΓΑΛΑ ΠΛΗΡΕΣ 1L", "1,89"], ["Φέτα ΠΟΠ", "5,45"], ["ΣΥΝΟΛΟ", "7,34"], ["METPHTA", "10,00"]], ["Γαλα πληρες 1l", "Φέτα ποπ"], 7.34],
  ["ko", "", [["서울우유 1L", "2,980"], ["신라면 5입", "4,100"], ["대파", "2,500"], ["합계", "9,580"], ["신용카드", "9,580"]], ["서울우유 1l", "신라면 5입", "대파"], 9580, { digits: 0 }],
  ["ja", "", [["牛乳", "¥198"], ["食パン", "¥158"], ["合計", "¥356"], ["お釣り", "¥144"]], ["牛乳", "食パン"], 356, { digits: 0 }],
  ["th", "", [["นมสด 2L", "92.00"], ["ข้าวหอมมะลิ", "215.00"], ["รวมทั้งสิ้น", "307.00"], ["เงินสด", "500.00"], ["เงินทอน", "193.00"]], ["นมสด 2l", "ข้าวหอมมะลิ"], 307],
  ["hi", "", [["दूध 1 लीटर", "68.00"], ["आटा", "245.00"], ["कुल", "313.00"]], ["दूध 1 लीटर", "आटा"], 313],
  ["ta", "", [["பால்", "52.00"], ["அரிசி", "310.00"], ["மொத்தம்", "362.00"]], ["பால்", "அரிசி"], 362],
  ["te", "", [["పాలు", "56.00"], ["బియ్యం", "290.00"], ["మొత్తం", "346.00"]], ["పాలు", "బియ్యం"], 346],
  ["ml", "", [["മാവേലി സ്റ്റോർ", ""], ["മട്ട അരി 5kg", "₹1,245.00"], ["വെളിച്ചെണ്ണ 1L", "210.00"], ["ഉപ്പ്", "22/-"], ["ഉപമൊത്തം", "1,477.00"], ["നികുതി", "73.85"], ["ആകെ തുക", "1,550.85"], ["പണം", "2,000.00"], ["ബാക്കി", "449.15"]], ["മട്ട അരി 5kg", "വെളിച്ചെണ്ണ 1l", "ഉപ്പ്"], 1550.85],
  ["ar", "rtl", [["حليب كامل الدسم", "6.50"], ["خبز أبيض", "3.25"], ["بيض 30 حبة", "18.00"], ["المجموع", "27.75"], ["نقدا", "50.00"]], ["حليب كامل الدسم", "خبز أبيض", "بيض 30 حبة"], 27.75],
  ["ar, in its own digits", "rtl", [["حليب", "٦٫٥٠"], ["خبز", "٣٫٢٥"], ["الإجمالي", "٩٫٧٥"]], ["حليب", "خبز"], 9.75],
  ["he", "rtl", [["חלב 3%", "6.90"], ["לחם אחיד", "7.11"], ["סה\"כ", "14.01"]], ["חלב 3%", "לחם אחיד"], 14.01],
  ["vi", "", [["Sữa tươi", "32.000"], ["Bánh mì", "15.000"], ["TỔNG CỘNG", "47.000"], ["TIỀN MẶT", "50.000"]], ["Sữa tươi", "Bánh mì"], 47000, { digits: 0 }],
  ["tr", "", [["SÜT 1L", "32,50"], ["EKMEK", "10,00"], ["TOPLAM", "42,50"], ["NAKİT", "50,00"]], ["Süt 1l", "Ekmek"], 42.5],
]; // prettier-ignore
for (const [l, dir, rows, names, total, o] of RECEIPTS) {
  const at = (x: number, w: number, y: number) => (dir ? [800 - x - w, y, 800 - x, y + 30] : [x, y, x + w, y + 30]),
    r = parseOcr(
      {
        width: 800,
        height: 1000,
        lines: rows.flatMap(([a, b], i) => [
          { text: a, conf: 0.98, box: at(40, a.length * 16, 60 + i * 44) as [number, number, number, number] },
          ...(b
            ? [
                {
                  text: b,
                  conf: 0.98,
                  box: at(760 - b.length * 16, b.length * 16, 60 + i * 44) as [number, number, number, number],
                },
              ]
            : []),
        ]),
      },
      [],
      o,
    );
  check(`${l}: a receipt`, [r.lines.map(x => plainName(x.text)), r.total], [names, total]);
}
check(
  "a date in the years of Thailand, and in Korean",
  [dateIn("26/12/2569", false), dateIn("2026년 12월 26일")],
  ["2026-12-26", "2026-12-26"],
);
check("an item by its word on a receipt without spaces", [
  matchKnown("低脂肪牛乳", ["牛乳", "卵"]), matchKnown("นมสดพาสเจอร์ไรส์", ["นมสด"]), matchKnown("МОЛОКО 3,2%", ["Молоко"]), matchKnown("대파 1단", ["대파"]), matchKnown("മട്ട അരി 5kg", ["അരി", "അരിപ്പൊടി"]),
], ["牛乳", "นมสด", "Молоко", "대파", "അരി"]); // prettier-ignore
check("Arabic, from the left as a reader sees it", ["بيلح 1 لتر", "٠٠٠٢٣", "BANANAS 2.31 lb"].map(fromTheRight), [
  "رتل 1 حليب",
  "٠٠٠٢٣",
  "BANANAS 2.31 lb",
]);
check("which reader a receipt is for", [
  inScript("Cyrl", ["МОЛОКО 3,2%", "89,99"]), inScript("Cyrl", ["BANANAS", "TOTAL 16.51"]), inScript("Arab", ["GV WHL MLK", "حليب كامل"]), inScript("Kore", ["12.99"]), inScript("Mlym", ["മട്ട അരി MATTA RICE"]),
], [true, false, true, false, true]); // prettier-ignore
check(
  "the script of a device's languages",
  [
    scriptFor(["en-US"]),
    scriptFor(["en", "uk-UA"]),
    scriptFor(["sr-Latn"]),
    scriptFor(["ja"]),
    scriptFor(["ur-PK"]),
    scriptFor(["x-y", "el"]),
  ],
  [null, "Cyrl", null, null, "Arab", "Grek"],
);
check(
  "…and the one the app says, on the server",
  [scriptAsked("Mlym", "ru"), scriptAsked("", "ru"), scriptAsked("../x"), scriptAsked(undefined, "en-US,uk;q=0.9")],
  ["Mlym", null, null, "Cyrl"],
);

// ---- codes, categories and units, typed on other keyboards

check("a code typed with wide letters, other digits or look-alikes", [
  "ＡＢＣＤ－２３４５", "abcd 2345", "АВСТ-٢٣٤٥", "ΑΒΧΤ २३४५", "\u200fABCD\u200e-2345",
].map(codeLetters), ["ABCD2345", "ABCD2345", "ABCT2345", "ABXT2345", "ABCD2345"]); // prettier-ignore
check("categories with the comma of another script", [namesTyped("和食、丼"), namesTyped("حلويات، رمضان"), namesTyped("Suppen, Winter")], [
  ["和食", "丼"], ["حلويات", "رمضان"], ["Suppen", "Winter"],
]); // prettier-ignore
check(
  "one category, however it is spelled",
  categoriesIn([{ tags: "İçecek" }, { tags: "içecek" }, { tags: "içecek" }]),
  [{ name: "içecek", count: 3 }],
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
