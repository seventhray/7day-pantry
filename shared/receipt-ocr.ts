/**
 * Reading a receipt from OCR text (DESIGN.md, Receipts).
 *
 * The OCR service gives text boxes with positions. This file puts them back into printed rows (a photo is often a
 * little tilted), reads each row by its shape (a product with its price, a quantity line, a weight line, a coupon, the
 * subtotal), and returns the same shape the vision model answers with, so gateway/receipts.ts does the same arithmetic
 * on both. Names come later (receipt-names.ts).
 */

import { abbreviates } from "./item-words.ts";
import { inPlainDigits } from "./signs.ts";
import { capital, lower, UNSPACED, wordsIn } from "./letters.ts";
import { chainIn, chainOfSite, nearChain, nearStore } from "./known-stores.ts";
import { plainStore } from "./stores.ts";
import { headingOf } from "./receipt-goods.ts";

/**
 * A receipt as the gateway answers the phone: money in cents (-1 unknown), lines as tidy() leaves them
 * (gateway/receipts.ts).
 */
export type ReceiptLine = {
  text: string;
  name: string;
  match: string;
  qty: number;
  total: number;
  each: number;
  size: string;
  weight: string;
  code: string;
  /** Taken off already. */ discount?: number;
  fee?: boolean;
  /** Starts as ignored: something bought once (receipt-goods.ts), or a line ignored before. */ aside?: boolean;
};
/**
 * total is what was paid. taxed says how the tax is in it: "added" at the till, so the lines and the tax make the total
 * (the US and Canada), or "included" in the printed prices, so the lines alone do (most other places). A price is kept
 * as the shelf shows it, which is how the receipt prints it, either way.
 */
export type Taxed = "added" | "included";
export type Receipt = {
  store: string;
  date: string;
  /**
   * What its amounts are in, counted in that currency's smallest coin. Absent on one read before 2026-12-22: the
   * household's.
   */
  currency?: string;
  subtotal: number;
  tax: number;
  taxed: Taxed;
  /** Cash rounding, up or down. */ rounding: number;
  /** Taken off the whole receipt, and off no line. */ off?: number;
  total: number;
  sum: number;
  adds: boolean;
  lines: ReceiptLine[];
};

export type OcrLine = {
  text: string;
  box: [number, number, number, number];
  conf: number;
  /** How far its line falls for each pixel to the right, and how high its letters stand: from the slanted box. */
  tilt?: number;
  high?: number;
};
export type Ocr = { width: number; height: number; lines: OcrLine[] };
/** One product as read: numbers in dollars as printed, the model's shape (gateway/receipts.ts, SCHEMA). */
export type RawLine = {
  text: string;
  name: string;
  match: string;
  price: number;
  qty: number;
  each: number;
  discount: number;
  size: string;
  weight: string;
  perWeight: number;
  code: string;
  /** A deposit, a bag fee, a gift card: part of the sum, not a product. */ fee?: boolean;
  /** What the department's heading above it says it is. */ heading?: "daily" | "lasting";
  /** ReceiptLine.aside */ aside?: boolean;
};
export type RawReceipt = {
  store: string;
  date: string;
  subtotal: number;
  tax: number;
  taxed: Taxed;
  /** Cash rounding, up or down. */ rounding: number;
  /** Taken off the whole receipt, and off no line. */ off?: number;
  total: number;
  lines: RawLine[];
  rows: string[];
};
/** What tidy() takes: the model's answer or parseOcr's, numbers in dollars as printed. */
export type ReadReceipt = {
  store?: string;
  date?: string;
  subtotal?: number;
  tax?: number;
  taxed?: Taxed;
  rounding?: number;
  off?: number;
  total?: number;
  lines?: Partial<RawLine>[];
};

type Box = OcrLine & { cx: number; cy: number; /** Laid flat. */ y: number; h: number; money: boolean };

/**
 * The height of each box where its printed line crosses the middle of the text: along the slants of the words around it.
 * Every word shows which way the paper runs there, so a price is followed back to its own product across a tilt, a
 * perspective and a curl alike.
 */
export function laidFlat(boxes: Box[], h: number): number[] {
  const known = boxes
    .filter(b => b.tilt !== undefined && Math.abs(b.tilt) < 0.5 && b.text.length >= 3)
    .map(b => ({ from: b.box[0], to: b.box[2], y: b.cy, tilt: b.tilt!, w: Math.min(b.box[2] - b.box[0], 6 * h) }));
  if (!known.length) return boxes.map(b => b.cy);
  const left = Math.min(...boxes.map(b => b.box[0])),
    right = Math.max(...boxes.map(b => b.box[2])),
    wide = Math.max(1, right - left),
    middle = left + wide / 2,
    most = weighed(known.map(k => [k.tilt, k.w])),
    near = known.filter(k => Math.abs(k.tilt - most) < 0.12);
  const slope = (x: number, y: number) => {
    let sum = most * h,
      all = h; // a little of the whole, for a place with no words near it
    for (const k of near) {
      const beside = Math.max(0, k.from - x, x - k.to) / (0.1 * wide),
        w = k.w * Math.exp(-(((y - k.y) / (2.5 * h)) ** 2) / 2 - beside ** 2 / 2);
      sum += w * k.tilt;
      all += w;
    }
    return sum / all;
  };
  return boxes.map(b => {
    let y = b.cy;
    const steps = 8,
      dx = (middle - b.cx) / steps;
    for (let i = 0; i < steps; i++) y += slope(b.cx + dx * (i + 0.5), y) * dx;
    return y;
  });
}
/** How far apart the lines are: mostly, from a word to the next one below it. 0 with too little to tell. */
function apartBy(boxes: Box[], y: number[]): number {
  const gaps = boxes.flatMap((a, i) => {
    const below = boxes.flatMap((b, j) => {
      const over = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]);
      return y[j]! - y[i]! > a.h * 0.3 && over > 0.5 * Math.min(a.box[2] - a.box[0], b.box[2] - b.box[0])
        ? [y[j]! - y[i]!]
        : [];
    });
    return below.length ? [Math.min(...below)] : [];
  });
  return gaps.length >= 5 ? median(gaps) : 0;
}
/** The middle one of numbers that count for more or less. */
const weighed = (a: [n: number, w: number][]) => {
  const s = [...a].sort((x, y) => x[0] - y[0]),
    half = s.reduce((n, x) => n + x[1], 0) / 2;
  let n = 0;
  return s.find(x => (n += x[1]) >= half)?.[0] ?? 0;
};
/** Boxes side by side at one height, from the top down. */
type Row = { y: number; boxes: Box[] };
function rowsOf(boxes: Box[], h: number): Row[] {
  // Two boxes one over the other are two rows, however close. At the same height they may overlap: the reader's boxes
  // are wider than the words.
  const beside = (a: Box, b: Box) =>
    Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]) <
    (Math.abs(a.y - b.y) < h * 0.2 ? 0.7 : 0.3) * Math.min(a.box[2] - a.box[0], b.box[2] - b.box[0]);
  // The two that are nearest in height are joined first, so a row is never made of halves of two.
  const sorted = [...boxes].sort((a, b) => a.y - b.y),
    row = new Map(sorted.map(b => [b, [b]])),
    pairs: [far: number, a: Box, b: Box][] = [];
  sorted.forEach((a, i) => {
    for (let j = i + 1; j < sorted.length && sorted[j]!.y - a.y < h * 0.5; j++)
      if (beside(a, sorted[j]!)) pairs.push([sorted[j]!.y - a.y, a, sorted[j]!]);
  });
  for (const [, a, b] of pairs.sort((x, y) => x[0] - y[0])) {
    const one = row.get(a)!,
      two = row.get(b)!;
    if (one === two || !one.every(x => two.every(y => beside(x, y) && Math.abs(x.y - y.y) < h * 0.8))) continue;
    one.push(...two);
    for (const x of two) row.set(x, one);
  }
  return [...new Set(row.values())].map(boxes => ({ y: median(boxes.map(b => b.y)), boxes })).sort((a, b) => a.y - b.y);
}
/**
 * Which row of words each row of amounts is for (-1: none), all at once. Both run down the paper in the same order, and
 * how far the amounts stand above or below their words changes little from one to the next, whatever the paper does. One
 * placed by itself goes to the next row as soon as the paper curls half a line. off: how far above or below they are
 * expected. Distances are in heights of a line.
 */
function paired(words: number[], amounts: number[], off: number): { row: number[]; cost: number } {
  const ALONE = 3,
    none = { cost: Infinity, from: -1, at: -1 };
  // best[j][i]: the cheapest way in which amount j is on row i, and where the amount before it was.
  const best = amounts.map(() => new Map<number, { cost: number; from: number; at: number }>());
  let end = { cost: ALONE * amounts.length, from: -1, at: -1 };
  amounts.forEach((y, j) => {
    words.forEach((w, i) => {
      const d = y - w;
      if (Math.abs(d - off) > 1.3) return;
      let b = { ...none, cost: ALONE * j };
      for (let from = j - 1; from >= Math.max(0, j - 4); from--)
        for (const [at, had] of best[from]!) {
          if (at >= i) continue;
          const turn = d - (amounts[from]! - words[at]!),
            cost = had.cost + ALONE * (j - from - 1) + (4 * turn * turn) / Math.max(1, (y - amounts[from]!) / 1.5);
          if (cost < b.cost) b = { cost, from, at };
        }
      const cost = b.cost + 0.6 * (d - off) ** 2;
      best[j]!.set(i, { ...b, cost });
      if (cost + ALONE * (amounts.length - 1 - j) < end.cost)
        end = { cost: cost + ALONE * (amounts.length - 1 - j), from: j, at: i };
    });
  });
  const row = amounts.map(() => -1);
  for (let { from, at } = end; from >= 0;) {
    row[from] = at;
    ({ from, at } = best[from]!.get(at)!);
  }
  return { row, cost: end.cost };
}
/** The boxes of a row from the left, without what lies beside the paper: words well to the right of the price. */
function onPaper(row: Box[], h: number): Box[] {
  const boxes = row.sort((a, b) => a.cx - b.cx),
    price = boxes.map(b => b.money).lastIndexOf(true),
    next = boxes[price + 1];
  return price > 0 &&
    next &&
    next.box[0] - boxes[price]!.box[2] > h &&
    !/^\W*(?:\/|(?:LB|KG|EA|EACH|PER|OFF|NOW|X)\b)/i.test(next.text)
    ? boxes.slice(0, price + 1)
    : boxes;
}
/** Aldi and others print these words wide: "T O T A L", which is read as "To t a 1". */
const WIDE = ["SUBTOTAL", "TOTAL", "BALANCE", "CHANGE", "CASH", "CREDIT", "DEBIT"].map(
  w =>
    [
      w,
      new RegExp(`(?<![\\p{L}\\d])${[...w].map(c => (c === "L" ? "[L1I|]" : c)).join("\\s?")}(?![\\p{L}\\d])`, "giu"),
    ] as const,
);
const together = (row: string) =>
  ownLetters(WIDE.reduce((s, [w, wide]) => s.replace(wide, as => (/[\s1|]/.test(as) ? w : as)), row));
/** Capitals that are drawn alike: a reader of Cyrillic or Greek takes "СУМА" for "CYMA" with nothing else beside it. */
const ALIKE = [
  ["ABEKMHOPCTYXI", "АВЕКМНОРСТУХІ"],
  ["ABEZHIKMNOPTYX", "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ"],
].map(([latin, own]) => new Map([...latin!].map((c, i) => [c, [...own!][i]!])));
/** The words of a receipt's own rows, in their own letters. */
const ownLetters = (row: string) =>
  row.replace(/\p{Lu}{3,}/gu, w => {
    if (!/[A-Z]/.test(w)) return w;
    for (const as of ALIKE) {
      const own = w.replace(/[A-Z]/g, c => as.get(c) ?? c);
      if (!/[A-Z]/.test(own) && [TOTAL, SUBTOTAL, TAX, PAID].some(r => r.test(own))) return own;
    }
    return w;
  });
/** The rows as printed, with the amounts expected so far above or below their words. */
function printed(words: Row[], amounts: Row[], h: number, off: number): { rows: string[]; cost: number } {
  const { row, cost } = paired(
      words.map(r => r.y / h),
      amounts.map(r => r.y / h),
      off,
    ),
    all = words.map(r => ({ y: r.y, boxes: [...r.boxes] }));
  amounts.forEach((a, j) => {
    if (row[j]! >= 0) all[row[j]!]!.boxes.push(...a.boxes);
    else all.push({ y: a.y - off * h, boxes: a.boxes });
  });
  return {
    cost,
    rows: all
      .sort((a, b) => a.y - b.y)
      .map(r =>
        together(
          onPaper(r.boxes, h)
            .map(b => b.text)
            .join(" ")
            .replace(/\s+/g, " ")
            .replace(/(\d)\s?[1I|\]!]b\b/g, "$1 lb")
            .replace(/\/\s?[1I|\]!]b\b/g, "/lb") // "lb" read as "1b"
            .replace(/(?<=\s)(?=\.\d\d ?\/ ?lb\b)/i, "0")
            .replace(/\b(\d{5,14})(?=\p{Lu}\p{Ll})/gu, "$1 "), // "410037Oat"
        ),
      ),
  };
}
/** How far above or below its words an amount may be expected. */
const OFFS = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8];
/** How the whole paper may lean where the reader gave no slants (ocr/server.py before 1.1.1). */
const LEANS = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.1, 0.12].flatMap(n => (n ? [n, -n] : [n]));

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

/** Words in any script, whole: \b knows only a to z. */
const said = (words: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${words})(?![\\p{L}\\p{M}])`, "iu");
/**
 * A price in a currency with this many digits after its point: 3.48, 3,48, 1.234,56, or 398 where there are none.
 * India's thousands are followed by pairs: 1,24,500.00.
 */
const amountOf = (digits: number) =>
  digits
    ? `(?:\\d{1,3}(?:[.,' ]\\d{3})+|\\d{1,2}(?:,\\d\\d)+,\\d{3}|\\d{1,6})[.,]\\d{${digits}}`
    : "(?:\\d{1,3}(?:[.,]\\d{3})+|\\d{1,7})";
const SIGN =
    "(?:US|CA|AU|C|A|R)?(?!¢)\\p{Sc}|(?<!\\p{L})(?:EUR|GBP|USD|CAD|AUD|NZD|CHF|INR|kr|zł|Kč|Ft|lei|Rp|RM|R[Ss]\\.?|രൂപ|രൂ\\.?|रु\\.?|ரூ\\.?|రూ\\.?)",
  // What some stores print after a price, for its tax: "N", "FT", "F1", "T F", "t F", or a letter read as a number.
  FLAGS = "[A-Z*#※軽%]{1,2}|[A-Z]\\d|(?:[ABFNRST]|[LT]?t)\\s?[FNT]{1,3}",
  FLAG = `(?:\\s?(?:${FLAGS})|\\s\\d)?`;
const MARK = new RegExp(`^(?:${FLAGS}|[01589])$`);
type Marks = { end: RegExp; all: RegExp; qty: RegExp; lost: RegExp; deal: RegExp; weight: RegExp };
const marks = new Map<number, Marks>();
/**
 * How prices, quantity lines and weight lines look, for a currency's digits. end: an amount at the row's end, a minus
 * before or after it, and the letters some stores print for its tax ("3.48 N", "1.00-N", "2,99 A").
 */
function marksOf(digits: number): Marks {
  let m = marks.get(digits);
  if (!m) {
    const a = amountOf(digits);
    m = {
      end: new RegExp(`(?<![\\d.,])(-?)(?:${SIGN})?\\s?(-?${a})\\s?(-?)\\s?(?:${SIGN})?${FLAG}\\*?$`, "u"),
      all: new RegExp(`(?<![\\d.,])${a}(?![\\d.,]*\\d|\\s?%)`, "gu"),
      qty: new RegExp(
        `^(\\d{1,3})\\s*(?:@|x|X|×|✕|\\*|AT|[©®回]|(?<=\\s)[aeQ80](?=\\s)|(?<=\\s)0(?=[1-9])|0(?=\\s?\\$\\d)|St(?:k|ück)?\\.?\\s*[x×]?)\\s*(?:${SIGN})?\\s?(${a})(?![\\d])`,
        "u",
      ),
      // "2 @ 3.99 7.98" with something else read for the @, or nothing: a quantity where the sum is right
      lost: new RegExp(
        `^(\\d{1,2}?)\\s?[\\p{L}\\d%]?\\s?(?:${SIGN})?(${a})(?:\\s?ea)?\\s+(?:${SIGN})?(${a})${FLAG}$`,
        "u",
      ),
      // "1 @ 2 FOR 6.00", "2 @ 10/10.00": the @ is lost or read as a number now and then
      deal: new RegExp(
        `^(\\d{1,2}?)\\s?(?:(?:qty\\s)?[@aeQB089©®回]\\s?)?(\\d{1,2})\\s?(?:[Ff][Oo0][Rr]|/)\\s?(?:${SIGN})?\\s?(${a})(?![\\d])`,
        "u",
      ),
      weight: new RegExp(
        `(\\d+(?:[.,]\\d+)?)\\)?\\s*(lb|lbs|kg|g|oz)(?![a-z])\\s*(?:@|at?|e|x|×|\\*|[©®回]|[08B](?=\\s))?\\s*(?:${SIGN}|S)?\\s?(${a})\\s*(?:${SIGN})?\\s*(?:\\/|per)\\s*(?:lb|kg|oz)`,
        "iu",
      ),
    };
    marks.set(digits, m);
  }
  return m;
}
const CODE = /\b(\d{4,14})\b/;
const DATE =
  /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|[0-4]\d)\b|(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(20\d{2}|[2-4]\d)(?![\d,]|\.\d)/;
const ISO = /\b(20\d{2})([-/.])(\d{1,2})\2(\d{1,2})\b|(20\d{2})[年년]\s?(\d{1,2})[月월]\s?(\d{1,2})[日일]/;
/** "26 Dec 2026", "26DEC26" and "Dec 26, 2026" */
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December".split("|"),
  A_MONTH = `(${MONTHS.map(m => `${m}|${m.slice(0, 3)}`).join("|")}|Sept)`,
  DAY_MONTH = new RegExp(`\\b(\\d{1,2})[ -]?${A_MONTH}\\.?[ ,-]*(20\\d{2}|[2-4]\\d)(?![\\d\\p{L}]|[.,]\\d)`, "iu"),
  MONTH_DAY = new RegExp(`(?<!\\p{L})${A_MONTH}\\.? ?(\\d{1,2}),? ?(20\\d{2})(?![\\d\\p{L}]|[.,]\\d)`, "iu");
/** The date in a row, as 2026-12-26, or "". 3/4 is March 4 or the third of April; 26/12 can be only one of the two. */
export function dateIn(printed: string, monthFirst = true): string {
  // Thailand counts the years from 543 before ours: 2569 is 2026.
  const row = printed.replace(/(?<!\d)25[5-9]\d(?!\d)/g, y => String(Number(y) - 543));
  const say = (y: string | undefined, m: number, d: number) =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31
      ? `${y!.length === 2 ? `20${y}` : y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
      : "";
  const month = (s: string) => MONTHS.findIndex(m => m.slice(0, 3).toLowerCase() === s.slice(0, 3).toLowerCase()) + 1;
  const iso = row.match(ISO);
  if (iso) return say(iso[1] ?? iso[5], Number(iso[3] ?? iso[6]), Number(iso[4] ?? iso[7]));
  const n = row.match(DATE);
  if (n) {
    const [a, b, y] = n[1] ? [Number(n[1]), Number(n[2]), n[3]] : [Number(n[4]), Number(n[5]), n[6]],
      first = a > 12 ? false : b > 12 ? true : monthFirst && !!n[1];
    return first ? say(y, a, b) : say(y, b, a);
  }
  const dm = row.match(DAY_MONTH),
    md = row.match(MONTH_DAY);
  return dm ? say(dm[3], month(dm[2]!), Number(dm[1])) : md ? say(md[3], month(md[1]!), Number(md[2])) : "";
}
// Rows that are not products. Matched on whole words, so "TAXI" or "TOTALLY" are not caught.
/** Some of Aldi's: "Goods: 10.84". */
const GOODS = /^\W*GOODS\W*\d/i;
const SUBTOTAL = said(
  "[SŠ]UB[\\s-]?TOTALE?|SUBTL|SUBT[O0]T\\p{L}?|SOUS[\\s-]?TOTAL|ZWISCHENSUMME|TUSSENTOTAAL|DELSUMMA?|DELTOTAL|MELLANSUMMA|SUMA PARCIAL|MEZISOU[CČ]ET|SUMA CZ[EĘ][SŚ]CIOWA|MEDZIS[UÚ][CČ]ET|ARA TOPLAM|ПОДЫТОГ|ПРОМІЖНА СУМА|МЕЖДИННА СУМА|ΜΕΡΙΚΟ ΣΥΝΟΛΟ|المجموع الفرعي|المجموع قبل الضريبة|جمع جزء|소계|小計|小计|ยอดรวมย่อย|รวมย่อย|उप-?योग|ഉപ-? ?(?:മൊത്തം|ആകെ)|TẠM TÍNH",
);
const TOTAL = said(
  "TOTAL|BALANCE DUE|BALANCE TO PAY|AMOUNT DUE|(?:NET|BILL) (?:AMOUNT|AMT|PAYABLE)|(?:AMOUNT|AMT) PAYABLE|TOTALE|TOTAAL|TOTALT|SUMME|GESAMT(?:SUMME|BETRAG)?|ZU ZAHLEN|TE BETALEN|[AÀ] PAYER|A PAGAR|ATT BETALA|SUMA|RAZEM|DO ZAP[LŁ]ATY|CELKEM|YHTEENS[AÄ]|TOPLAM|SPOLU|[OÖ]SSZESEN|FIZETEND[OŐ]|UKUPNO|ZA PLA[CČ]ILO|SKUPAJ|KOP[AĀ]|KOKKU|I ALT|[AÅ] BETALE|SAMTALS|JUMLAH|T[OỔ]NG (?:C[OỘ]NG|TI[EỀ]N)|THANH TO[AÁ]N|ИТОГО?|ВСЕГО|К ОПЛАТЕ|СУМА|УСЬОГО|РАЗОМ|ДО СПЛАТИ|ОБЩА СУМА|УКУПНО|УКУПАН ИЗНОС|ЗА УПЛАТУ|ΣΥΝΟΛΟ|ΠΛΗΡΩΤΕΟ|סה[\"״']?כ(?: לתשלום)?|לתשלום|المجموع|المجموع الكلي|[اإ]جمالي|ال[اإ]جمالي|المبلغ المستحق|جمع|جمع ک[لُ]+|(?:مبلغ )?قابل پرداخت|합계|총액|총합계|결제금액|받을금액|รวม|รวมทั้งสิ้น|รวมเงิน|ยอดรวม|ยอดสุทธิ|สุทธิ|कुल|कुल (?:राशि|योग)|योग|மொத்தம்|మొత్తం|(?:ആകെ|മൊത്തം)(?: തുക| വില)?|അടയ്ക്കേണ്ട തുക|合計|合计|总计|總計|应付|應付",
);
const INCLUDING = said(
  "INCL|INKL|INC|INCLUDING|INCLUS|INCLUSO|INCLUIDO|INCLU[IÍ]DOS?|TTC|COMPRIS|ENTHALTEN|HERAV|VARAV|WAARVAN|DI CUI|内税|税込",
);
const TAX = said(
  "TAX(?:ES|ABLE)?|SALES TAX|HST|GST|PST|QST|VAT|TVA|TPS|TVQ|MWST|MW ST|UST|IVA|I\\.V\\.A|BTW|MOMS|MVA|ALV|DPH|PTU|[AÁ]FA|KDV|PDV|DDV|PVM|IGV|ISV|IPI|ICMS|PPN|SST|CGST|SGST|IGST|IMPUESTOS?|THU[EẾ]|ПДВ|ДДС|ΦΠΑ|Φ\\.Π\\.Α|מע[\"״']?מ|ضريبة(?: القيمة المضافة)?|الضريبة|مالیات|부가세|부가가치세|ภาษี(?:มูลค่าเพิ่ม)?|कर|जीएसटी|നികുതി|ജി\\.?എസ്\\.?ടി\\.?|വാറ്റ്|IMPOSTOS?|IMPOSTA|NDS|НДС|消費税|外税|内税|税",
);
const ROUNDING = said(
  "ROUND(?:ING|ED)?|RUNDUNG|ARRONDI|AFRONDING|[OÖ]RESAVRUNDNING|AVRUNDNING|REDONDEO|ARROTONDAMENTO|ZAOKR\\p{L}*",
);
// The price before a sale, or how much a sale takes off, beside a price that has it off already.
const INFO =
    /\bREG\.? PRICE\b|\bREFUND VALUE\b|\b(?:EA OR \d+ ?\/|\S{0,2}[NMO]T \d+, ?\p{Sc}?S?\d)|^\W*REG\b\W*\d|^\W*ORIGINAL PRICE\b|\d ?% ?OFF\b/iu,
  WAS = /\bSAVED? .*\bOFF\b/i,
  SAVED = /\b(?:YOU SAVED?|(?:KROGER|GREAT VALUE|SALE) S[AE]V\p{L}{3,5})\b/iu;
/** Trader Joe's sum of its deposits, and other sums of what is among the lines. */
const PART = /\bTOTAL (?:(?:BOTTLE|CAN|CONTAINER)? ?DEPO[S5]\p{L}*|(?:\p{L}+ )?(?:PROMOTIONS|COUPONS))\b/iu;
/** The sum of the lines at Publix and Sprouts, where the receipt has another total for what is paid. */
const ORDER = /^\W*(?:ORDER TOTAL|TOTAL SALES)\b/i;
/** The price of a line without what the rows below it say was saved. */
const FULL = /\bRE[GSPQ]\p{L}{3,4} PRICE\b/iu;
/** Albertsons' and Safeway's two columns: "Price  You Pay". */
const PAY = /\bPRICE\b.*\bYOU PAY\b/i;
/** Meijer's: "was 4.09 now 1.89 F", under the product */
const NOW = /^\W*WAS\b\W*\d+[.,]\d\d(?:\s*NOW\b)?\W*$/i;
/** Meijer's: "0.90 lb @ 1 lb / 1.29" */
const PER_POUND = /^(\d*[.,]\d+) lb\b.{0,4}?1 ?lb ?\/? ?(\d*[.,]\d\d)\b/i;
/** No word: the letters some stores print for its tax ("GPMRJ"). */
const LETTERS = /^[B-DF-HJ-NP-TV-XZ]{3,5}$/;
/** Departments that groceries are printed under. */
const PLACE = /^\W*(?:BAKERY|BAKED GOODS|BULK|DAIRY|DELI|FROZEN|GROCERY|MEAT|PRODUCE|REFRIG\/FROZEN|SEAFOOD)\W*$/i;
/** Taken off the whole receipt, not off the line above. */
const OFF_ALL = /\b(?:BASKET|GROCERY REWARDS|VENDOR C\p{L}+|COMPETITOR|BAG CREDIT)\b/iu,
  OFF_BELOW = /^\W*(?:ADDITIONAL DISCOUNTS?|COUPONS?)\W*$/i;
/** Whole Foods': "Qty 2 $5.99 ea", and with "Reg" the price before a sale. */
const EACH = /^\W*QTY:? ?(\d{1,2}) (REG )?\p{Sc}?(\d+[.,]\d+) ?EA\b/iu;
/** London Drugs': "**** TAX .40 BAL 66.17" */
const TAX_AND_BALANCE = /^\W*TAX (\d*[.,]\d\d) BAL (\d+[.,]\d\d)\b/i;
/** Below it is what was paid without the tax, after all that is taken off. */
const NET = /^\W*NET SALES\b/i;
const NOT_PRODUCT =
  /\b(TEND|TENDER|CHANGE|CASH|VISA|MASTERCARD|MC|AMEX|DEBIT|CREDIT|EBT|BALANCE|ITEMS SOLD|SAVINGS|YOU SAVED|TOTAL SAVINGS|REWARDS?|POINTS|APPROVED|AUTH|REF|TERMINAL|(?<!\p{L} )(?:CHIP|BAR)|CHIP (?:READ|CARD|USED)|CARD|R[UÜ]CKGELD|KARTE|CARTE|TARJETA|EFECTIVO|CONTANT)\b/iu;
/** What was paid and how, and the change, in other languages. No product is called so. */
const PAID = said(
  "CONTANTI|RESTO|WISSELGELD|PINNEN|DINHEIRO|TROCO|GOT[OÓ]WKA|RESZTA|HOTOVOS[TŤ]|K[AÄ]TEINEN|KORTTI|KONTANTT?|KASSZA|K[EÉ]SZP[EÉ]NZ|VISSZAJ[AÁ]R[OÓ]|NAK[IİI]T|PARA [UÜ]ST[UÜ]|KRED[IİI] KARTI|TI[EỀ]N (?:M[AẶ]T|TH[UỪ]A)|TUNAI|KEMBALI(?:AN)?|ESP[EÈ]CES|RENDU|GEGEBEN|НАЛИЧНЫ(?:МИ|Е)|БЕЗНАЛИЧНЫ(?:МИ|Е)|СДАЧА|КАРТОЙ|ГОТІВКА|РЕШТА|КАРТКА|В БРОЙ|РЕСТО|ГОТОВИНА|ПОВРАЋАЈ|ΜΕΤΡΗΤΑ|ΡΕΣΤΑ|מזומן|עודף|אשראי|ΚΑΡΤΑ|نقد[اًيی]*|بطاقة|الباقي|المدفوع|نقدی|کارت|현금|신용카드|카드|거스름돈|받은금액|เงินสด|เงินทอน|บัตรเครดิต|नकद|கொடுத்தது|నగదు|പണം|ബാക്കി|കാർഡ്|നൽകിയ തുക|നൽകിയത്|現金|现金|お釣り|お預り|找零|找零錢",
);
/**
 * Letters enough for a name: two. And enough for a word beside an amount: three, or two of a script with short words.
 * In Chinese and Japanese one character is both, but on other receipts it is a speck.
 */
const OTHER = "[^\\P{L}\\p{sc=Latin}\\p{sc=Cyrl}\\p{sc=Grek}]",
  ONE = "(?![円元年月日個个])\\p{sc=Han}",
  /** In India's scripts and Thai most vowels are marks: "പാ" is two letters to a reader. */
  NAME = `\\p{L}\\p{M}*\\p{L}|${OTHER}\\p{M}|\\p{M}${OTHER}`,
  WORD = `\\p{L}\\p{M}*\\p{L}\\p{M}*\\p{L}|${OTHER}\\p{M}*${OTHER}`,
  ANY = { name: new RegExp(NAME, "u"), word: new RegExp(WORD, "u") },
  CHINESE = { name: new RegExp(`${NAME}|${ONE}`, "u"), word: new RegExp(`${WORD}|${ONE}`, "u") };
const wordsOn = (rows: string[]) => {
  const all = rows.join("").match(/\p{L}/gu) ?? [],
    { name, word } =
      all.filter(c => /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}]/u.test(c)).length * 3 > all.length ? CHINESE : ANY;
  return { hasName: (s: string) => name.test(s), aWord: (s: string) => word.test(s) };
};
/** A currency's word after an amount: "89,99 руб." */
const COIN =
  /(?<=\d)\s?(?:руб\.?|р\.|грн\.?|лв\.?|ден\.?|дин\.?|тг\.?|บาท|원|円|元|ريال|ر\.س\.?|د\.إ\.?|ج\.م\.?|درهم|جنيه|ریال|تومان|ש"ח)$/u;
/** A Persian seven is read as a V. */
const PERSIAN = /(?<=[\u06f0-\u06f9\u0660-\u0669])V|V(?=[\u06f0-\u06f9\u0660-\u0669])/g;
const isPaid = (row: string) => NOT_PRODUCT.test(row) || PAID.test(row);
/** What a cashier took back, what is left on a gift card, and what a list of an order says about it. */
const UNDONE = /\b(?:(?:ITEM|ENTRY) (?:CANCELLED|VOIDED)|VOIDED (?:ITEM|ENTRY)|NEW BAL)\b|^\W*(?:SKU\b|ORDER ?#)/i;
// Above the subtotal only these: "Choc chip cookies" and "Birthday card" are products there.
const NOT_PRODUCT_ABOVE =
  /\b(ITEMS SOLD|YOU SAVED|TOTAL SAVINGS|APPROVED|BALANCE DUE)\b|^\W*PURCHASE\W*(?:\d|$)|^\W*(?:AID|TVR|TSI|IAD|ARC|MID|TID|RRN|REF|ACCT|AUTH)\s?[#:]|\bCASH BACK\b|^\W*\d+ ITEMS?\b/i;
/** A row at the top with a number that is no product's. */
const AT_TOP = /\b(CASHIER|MEMBERSHIP|MEMBER|CLUB|TRANS|REGISTER|TERMINAL|OPERATOR|PHONE|TEL)\b/i;
// On the receipt and in its sum, and nothing anyone puts on a shopping list.
const FEE =
  /\b(DEPOSIT|GIFT ?CARDS?|SHOP CARD|PHONE CARD|PREPAID CARD|LOTTERY|LOTTO|DONATION|MONEY ORDER|(?:DELIVERY|SERVICE) (?:FEE|CHARGE)|MEMBERSHIP (?:FEE|RENEWAL)|BTL DEP|BOTTLE DEP|BEV DEP|CRV|CA REDEMP|BAG FOR LIFE|BAG (?:FEE|CHARGE|TAX)|(?:CARRY ?OUT|CHECKOUT) BAGS?|PFAND|CONSIGNE)\b/i;
const DISCOUNT =
  /\b(COUPON|CPN|DISCOUNT|DISC|SAVINGS|PROMO(?:TION)?|MARKDOWN|INSTANT SAVINGS|MFR|MEMBER PRICE|SALE)\b/i;
const SIZE = /\b(\d+(?:\.\d+)?)\s?(OZ|FL ?OZ|LB|LBS|GAL|QT|PT|CT|PK|L|ML|G|KG)\b/i;

/** 3.48, 3,48, 1.234,56 and 1,234.56: the last mark before the final digits is the point. */
const numOf = (s: string, digits = 2) => {
  const t = s.replace(/[' ]/g, ""),
    at = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (at < 0) return Number(t);
  if (!digits) return Number(t.replace(/[.,]/g, ""));
  return Number(`${t.slice(0, at).replace(/[.,]/g, "")}.${t.slice(at + 1)}`);
};
const sizeOf = (t: string) => {
  const num = (s: string) => Number(s.replace(",", "."));
  // "400Z" is how 40OZ reads when the O is taken for a zero.
  const m = t.replace(/\b(\d{1,3})0Z\b/g, "$1 OZ").match(SIZE);
  if (!m) return "";
  const u = m[2]
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(/^lbs$/, "lb")
    .replace(/^floz$/, "fl oz");
  return `${num(m[1])} ${u}`;
};

/** What a reading says about itself: how much of the receipt's own arithmetic agrees. */
type Proof = {
  agree: number;
  differ: number;
  lone: number;
  unpriced: number;
  rounding: number;
  off: number;
  /** Prices beside "Bakery" or "Produce", which most likely belong to the row below. */ heads: number;
};
const cents = (n: number) => Math.round(n * 100);

/**
 * Rows read into products, quantity and weight lines attached, coupons as discounts, and the totals. stores: the
 * household's.
 */
function parseRows(
  rows: string[],
  stores: string[],
  digits: number,
  usual: Taxed,
  monthFirst: boolean,
  /** "You save 0.49-" is taken off, or is off already; so are savings under a "Regular price". */ takesOff: boolean,
): RawReceipt & { proof: Proof } {
  const { end: MONEY_END, all: AMOUNTS, qty: QTY, lost: LOST, deal: DEAL, weight: WEIGHT } = marksOf(digits),
    { hasName, aWord } = wordsOn(rows),
    num = (s: string) => numOf(s, digits);
  let lines: RawLine[] = [];
  const proof: Proof = { agree: 0, differ: 0, lone: 0, unpriced: 0, rounding: 0, off: 0, heads: 0 };
  let subtotal = 0,
    total = 0,
    tax = 0,
    date = "";
  let pendingText = ""; // a product's name printed on its own row, its price on the next
  let wordsBefore = ""; // the row above, when it has words and no amount
  type Weighed = { weight: string; per: number; price: number };
  let ahead: Weighed | null = null; // a weight printed above its product
  let several: { qty: number; each: number } | null = null; // and how many of it
  let full = 0, // the price without the savings in the rows that follow (-1: not read)
    apart = false; // below "Coupons": nothing there belongs to the line above
  let heading: "daily" | "lasting" | "" = "",
    summed = false; // past a subtotal whose amount wasn't read
  let seenProduct = false,
    after: RawLine[] | null = null; // lines below the subtotal: taxes and payments, or a second part
  const paysLast = rows.some(r => PAY.test(r)),
    isTotal = (r: string) => TOTAL.test(r) && !isPaid(r.replace(TOTAL, "")) && !PART.test(r),
    hasTotal = rows.some(r => isTotal(r) && MONEY_END.test(r)),
    ordered = rows.some(r => isTotal(r) && !ORDER.test(r) && MONEY_END.test(r)),
    isSubtotal = (r: string) => SUBTOTAL.test(r) || GOODS.test(r) || (ordered && ORDER.test(r)),
    hasSubtotal = rows.some(r => isSubtotal(r) && MONEY_END.test(r));
  let back = false; // what follows was brought back
  const says = (l: RawLine, amount: number) => {
    if (l.price) {
      if (Math.abs(cents(amount) - cents(l.price)) <= 1) proof.agree++;
      else proof.differ++;
    }
  };
  const weigh = (l: RawLine, w: Weighed) => {
    l.weight = w.weight;
    l.perWeight = w.per;
    if (!after) says(l, w.price);
  };
  const add = (printed: string, price: number) => {
    const from = printed.replace(/(\d{12})[A-Z](?= |$)/, "$1"), // "FIXODENT 003700071650H"
      code = from.match(CODE)?.[1] ?? "",
      many =
        from.match(/^(\d{1,2})\s?(?:[QO]TY|@)\s+(?=\p{L})/iu) ??
        (paysLast ? /^(?:\*?\d{6,14}\s)?(\d)[@09Q]\s+(?=\p{L}{2})/u.exec(from) : null),
      words = from
        .slice(many?.[0].length ?? 0)
        .replace(/(\d{8,14})\s+[A-Z]{1,2}$/, "$1") // "BREAD 007225003712 F"
        .replace(CODE, " ")
        .replace(/^\s*\(\d{1,2}\)\s*(?=\p{L})/u, "") // how many, which the next row says too
        .replace(/^\s*[A-Z\d]*\d{4}[A-Z\d]*\s+(?=\S)/, " ") // a number read with a letter in it goes too
        .replace(/^\s*WT\s+(?=\p{L}{2})/u, " ")
        .replace(/^\s*[*×=]\s*(?=\p{L}{2})/u, "")
        .replace(/(?<=\p{Lu}{2})0+(?=\p{Lu}|\b)|(?<=\p{Lu})0+(?=\p{Lu}{2})/gu, o => "O".repeat(o.length)) // ST0CKS
        .replace(/\s+/g, " ")
        .trim(),
      l: RawLine = {
        text: words.slice(0, 80),
        name: "",
        match: "",
        price,
        qty: Number(many?.[1] ?? 1),
        each: many ? price / Number(many[1]) : 0,
        discount: 0,
        size: sizeOf(words),
        weight: "",
        perWeight: 0,
        code,
        fee: FEE.test(words),
        ...(heading ? { heading } : {}),
      },
      list = after ?? lines,
      last = list[list.length - 1];
    list.push(l);
    if (ahead) {
      if (Math.abs(price - ahead.price) < 0.03 * Math.max(1, ahead.price)) weigh(l, ahead);
      else if (last && !last.weight) weigh(last, ahead);
      ahead = null;
    }
    if (several && l.qty === 1 && Math.abs(several.qty * several.each - price) < 0.011) Object.assign(l, several);
    several = null;
    full = paysLast ? -1 : 0;
    apart = false;
    seenProduct = true;
    pendingText = "";
  };
  for (const line of rows) {
    const row = whole(line),
      above = wordsBefore;
    wordsBefore = "";
    date ||= dateIn(row, monthFirst);
    const money = row.match(MONEY_END);
    const amount = money ? num(money[2]) : 0;
    const negative = !!money && (money[1] === "-" || money[3] === "-" || amount < 0);
    let before = money ? row.slice(0, money.index).trim() : row;
    const list = after ?? lines,
      last = list[list.length - 1];
    if (paysLast && money && !negative) before = before.replace(/(?<=\p{L}.*)\s\d{1,3}[.,]\d\d$/u, "");
    if (!money && LETTERS.test(row) && last && !last.price) {
      wordsBefore = above;
      continue;
    }
    if (FULL.test(row)) {
      full = money && !negative ? amount : -1;
      continue;
    }
    if (OFF_BELOW.test(row) && seenProduct) {
      apart = true;
      continue;
    }
    // Sums of savings, above the products
    if (money && !seenProduct && /\b(?:SPECIALS|SAVINGS|PROMOTIONS|MPERKS)\b/i.test(row)) continue;
    if (NOW.test(before) && last && !after) {
      if (money) last.price = amount;
      continue;
    }
    if (!negative && (WAS.test(row) || (INFO.test(row) && !CODE.test(row)))) {
      wordsBefore = above;
      continue;
    }
    if (PART.test(row) || (SAVED.test(row) && money && !after && !takesOff)) continue;
    const each = EACH.exec(row);
    if (each && last) {
      last.qty = Number(each[1]);
      last.each = each[2] ? last.price / last.qty : num(each[3]!);
      continue;
    }
    if (NET.test(row) && amount) {
      subtotal = amount;
      after ??= [];
      continue;
    }
    if (isSubtotal(row)) {
      // A second, larger subtotal: what came between was more products.
      if (amount && after && amount > subtotal) {
        lines = [...lines, ...after];
      }
      if (amount) {
        subtotal = Math.max(subtotal, amount);
        after = [];
      } else summed = true;
      pendingText = "";
      continue;
    }
    if (ROUNDING.test(row) && money && amount < (digits ? 1 : 100)) {
      proof.rounding += negative ? -Math.abs(amount) : amount;
      continue;
    }
    // A tax row, below the products: its tax is its one amount, or, in a table of net, tax and gross, the one its rate
    // explains.
    const both = TAX_AND_BALANCE.exec(row);
    if (both) {
      tax += num(both[1]!);
      total ||= num(both[2]!);
      after ??= [];
      pendingText = "";
      continue;
    }
    const rate = row.match(/(\d{1,2}(?:[.,]\d{1,4})?)\s?%/),
      named = TAX.test(row);
    if ((named || (rate && after)) && !(TOTAL.test(row) && INCLUDING.test(row)) && (after || !/\d{4,}/.test(row))) {
      const all = (row.replace(/\d{1,2}(?:[.,]\d{1,4})?\s?%/g, " ").match(AMOUNTS) ?? []).map(num),
        pct = rate ? numOf(rate[1], 2) / 100 : 0;
      const its =
        all.length === 1
          ? named
            ? all[0]
            : 0
          : (all.find(
              a =>
                pct > 0 &&
                a > 0 &&
                all.some(
                  b => b > a && (Math.abs(b * pct - a) <= 0.011 || Math.abs((b * pct) / (1 + pct) - a) <= 0.011),
                ),
            ) ?? (named && all.length ? Math.min(...all) : 0));
      if (named || its) {
        // The sum of those above it
        tax = /\bTOTAL (?:SALES )?TAX(?:ES)?\b/i.test(row) && its ? its : tax + its;
        pendingText = "";
        continue;
      }
    }
    if (/^\W*BALANCE\W*$/i.test(before) || isTotal(row)) {
      if (amount && !total) total = amount;
      // Some stores print it at the top too.
      if (!hasSubtotal && amount && seenProduct) after = [];
      pendingText = "";
      continue;
    }
    const pound = PER_POUND.exec(row);
    if (pound) {
      const [n, per] = [num(`0${pound[1]}`), num(`0${pound[2]}`)],
        w = { weight: `${n} lb`, per, price: n * per },
        behind = row.slice(pound[0].length).match(MONEY_END),
        paid = behind ? num(behind[2]) : 0;
      if (paid && above && !after) add(above, paid);
      else if (paid && last && !last.price) last.price = paid;
      const its = list[list.length - 1];
      if (its && Math.abs(its.price - w.price) < 0.03 * Math.max(1, w.price)) weigh(its, w);
      else ahead = w;
      continue;
    }
    const weight = row.match(WEIGHT);
    if (weight) {
      const w = {
          weight: `${num(weight[1])} ${weight[2].toLowerCase().replace(/^lbs$/, "lb")}`,
          per: num(weight[3]),
          price: num(weight[1]) * num(weight[3]),
        },
        behind = row.slice(weight.index! + weight[0].length).match(MONEY_END),
        paid = behind ? num(behind[2]) : 0;
      if (paid && above && !after) add(above, paid);
      const its = list[list.length - 1];
      if (its && !its.price && paid) its.price = paid;
      // One whose price it doesn't explain: some stores print the weight above the product.
      if (its && (!its.price || Math.abs(its.price - w.price) < 0.03 * Math.max(1, w.price))) weigh(its, w);
      else ahead = w;
      continue;
    }
    const deal = DEAL.exec(row);
    if (deal && !aWord(row.replace(DEAL, ""))) {
      const rest = row.slice(deal[0].length).match(MONEY_END),
        paid = rest ? num(rest[2]) : 0,
        each = num(deal[3]!) / Number(deal[2]),
        n = paid ? Math.max(1, Math.round(paid / each)) : Number(deal[1]);
      if (paid && !after) {
        if (above) add(above, paid);
        else if (last && !last.price) last.price = paid;
      }
      const its = list[list.length - 1];
      // Under its product, or above it at Kroger and Albertsons
      if (its && its.qty === 1 && (!its.price || paid || Math.abs(its.price - n * each) < 0.011)) {
        if (n > 1) Object.assign(its, { qty: n, each });
      } else several = { qty: n, each };
      continue;
    }
    const lost = LOST.exec(row);
    if (lost && !after && (above || (last && !last.price))) {
      const [n, each, paid] = [Number(lost[1]), num(lost[2]!), num(lost[3]!)];
      if (n > 1 && cents(n * each) === cents(paid)) {
        if (above) add(above, paid);
        Object.assign(lines[lines.length - 1]!, { price: paid, qty: n, each });
        proof.agree++;
        continue;
      }
    }
    const qty = row.match(QTY);
    if (qty && !aWord(row.replace(QTY, ""))) {
      // A quantity line belongs to a product near it; tidy() moves it to the one whose price it explains.
      const rest = row.slice(qty[0].length).match(MONEY_END);
      if (rest && above && !after) add(above, num(rest[2]));
      const its = list[list.length - 1];
      if (its && (its.qty === 1 || cents(its.qty * its.each) !== cents(its.price))) {
        its.qty = Number(qty[1]);
        its.each = num(qty[2]);
        if (rest && !its.price) its.price = num(rest[2]);
        if (!after) says(its, its.qty * its.each);
      }
      continue;
    }
    if (/\bREFUNDED\b/i.test(row) && !money) {
      back = true;
      continue;
    }
    if (back && negative) continue;
    back = false;
    if (negative && full && !takesOff && !apart && !OFF_ALL.test(row) && last && cents(full) !== cents(last.price))
      continue;
    if (money && (negative || DISCOUNT.test(row)) && last) {
      // A coupon: for the product with its barcode, else the one above it.
      const code = before.match(CODE)?.[1] ?? "";
      const its =
          code &&
          [...list].reverse().find(l => l.code && (l.code === code || l.code.endsWith(code) || code.endsWith(l.code))),
        home = its || last,
        left = home.price - home.discount - Math.abs(amount);
      // A product costs no less than nothing: more than that is off the rest too.
      if (!its && (apart || OFF_ALL.test(row) || (home.price > 0 && left < -0.005))) {
        if (!after) proof.off += Math.abs(amount);
        continue;
      }
      home.discount = Math.round((home.discount + Math.abs(amount)) * 100) / 100;
      continue;
    }
    if (
      UNDONE.test(row) ||
      NOT_PRODUCT_ABOVE.test(row) ||
      (!((hasSubtotal || hasTotal) && !after && !summed) && isPaid(row))
    ) {
      pendingText = "";
      continue;
    }
    if (money && last && !last.price && (!hasName(before) || LETTERS.test(before))) {
      last.price = amount;
      continue;
    }
    // "2 x" lost in the glare: 1.25 alone under 2.50 is the price of one of two.
    if (money && last && !after && last.qty === 1 && !last.each && !hasName(before) && amount > 0) {
      const n = Math.round(last.price / amount);
      if (n >= 2 && n <= 24 && cents(amount) * n === cents(last.price)) {
        last.qty = n;
        last.each = amount;
        proof.agree++;
        continue;
      }
    }
    if (money) {
      let text = before;
      if (!hasName(text) && pendingText) text = `${pendingText} ${text}`.trim();
      if (!hasName(text)) {
        if (!after) proof.lone++;
        pendingText = "";
        continue;
      } // a lone number: nothing to name
      const table = inColumns(text, amount, digits),
        cells = table && hasName(table.name) ? table : null;
      add(cells?.name ?? text, amount);
      const its = lines[lines.length - 1];
      if (cells && !after && its) {
        if (cells.weight) weigh(its, cells);
        else if (cells.qty > 1) Object.assign(its, { qty: cells.qty, each: cells.per });
        proof.agree++;
      }
      continue;
    }
    const under = headingOf(row);
    if (under) {
      heading = under;
      pendingText = "";
      continue;
    }
    // A row with words, a product number and no price: a product whose price is on the next row (weighed food).
    if (
      hasName(row) &&
      (row.match(CODE)?.[1] ?? "").length >= 6 &&
      (seenProduct || (!/https?:|www\.|\bST(?:ORE)?\b|#/i.test(row) && !AT_TOP.test(row) && !DATE.test(row))) &&
      !after
    ) {
      // A maker's coupon has a number too, which starts with a 5; its amount wasn't read.
      if (/^5\d{11}$/.test(row.match(CODE)![1]!) && DISCOUNT.test(row)) continue;
      add(row, 0);
      continue;
    }
    // A row with words and no price: a name whose price is on the next row, or a header.
    wordsBefore = hasName(row) ? row : "";
    pendingText = seenProduct ? wordsBefore : "";
  }
  unmarked(lines);
  counted(lines);
  behind(lines, digits);
  proof.unpriced = lines.filter(l => !l.price).length;
  proof.heads = lines.filter(l => PLACE.test(l.text)).length;
  return {
    store: storeOf(rows, stores),
    date,
    subtotal,
    tax: Math.round(tax * 1000) / 1000,
    taxed: taxedBy(sumOf(lines) - cents(proof.off), subtotal, tax, total, proof.rounding, usual),
    rounding: proof.rounding,
    ...(proof.off ? { off: Math.round(proof.off * 100) / 100 } : {}),
    total,
    lines,
    rows,
    proof,
  };
}

/** A row as it was meant: "T O T A L", an arrow after the price, "1 .98" and "3:56N" for prices. */
const TAIL = "(?:\\s?[A-Za-z]{1,2}){0,2}$",
  NO_ZERO = new RegExp(`(^|\\s|/)(-?)(?=\\.\\d\\d-?${TAIL})`),
  NO_POINT = /(?<=\s\d{1,3}) (?=\d\d (?:[FNT]|[NT] ?F)$)/;
const whole = (row: string) =>
  row
    .replace(/[\s↓↑]+$/u, "")
    .replace(/^(\W*)((?:S ?U ?B ?)?T ?O ?T ?A ?L)(?=\s|$)/i, (_, at: string, w: string) => at + w.replace(/ /g, ""))
    .replace(/(\d) ?\. (?=\d\d(?:\s?[A-Z]{1,2})?$)|(\d) \.(?=\d\d(?:\s?[A-Z]{1,2})?$)/, "$1$2.")
    .replace(/(\d):(?=\d\d\s?(?![AP]M)[A-Z]{1,2}$)/, "$1.")
    .replace(/(\d)(\.\d\d)?\s?\/\s?[-–—=]{1,2}$/u, (_, n: string, rest = ".00") => n + rest) // India's "245/-"
    .replace(NO_POINT, ".")
    .replace(NO_ZERO, (_, at: string, minus: string) => `${at}${minus}0`);
/**
 * "MATTA RICE 5KG  2  245.00  490.00": a table with the quantity, the price for one and the amount. The first two are no
 * part of the name where they make the third. A quantity with three digits after the point is a weight.
 */
function inColumns(text: string, amount: number, digits: number) {
  const tail = text.match(new RegExp(`(?:\\s+(?:${SIGN})?\\s?\\d{1,6}(?:[.,]\\d{1,3})?){2,4}$`, "u")),
    cells = tail?.[0].trim().split(/\s+/) ?? [],
    number = (c: string) => Number(c.replace(/^\D+/, "").replace(",", ".")),
    price = new RegExp(`[.,]\\d{${digits}}$`);
  if (!tail || !digits) return null;
  for (let j = cells.length - 1; j >= 0; j--)
    for (let i = cells.length - 1; i >= 0; i--) {
      const [qty, per] = [number(cells[i]!), number(cells[j]!)];
      if (i === j || !price.test(cells[j]!) || !(qty > 0) || Math.abs(qty * per - amount) > 0.011) continue;
      // Any price before them is the usual one, or the one printed on the pack.
      let first = Math.min(i, j);
      while (first && price.test(cells[first - 1]!)) first--;
      const name = [text.slice(0, tail.index).trim(), ...cells.slice(0, first)].join(" ");
      return /[.,]\d{3}$/.test(cells[i]!)
        ? { name, qty: 1, per, weight: `${qty} kg`, price: amount }
        : { name, qty: Number.isInteger(qty) ? qty : 1, per, weight: "", price: amount };
    }
  return null;
}
/** Where every price has its dollar sign, one without it has it read as a digit: 86.99 for $6.99; and "$5 49". */
function signed(lines: Ocr["lines"], width: number): Ocr["lines"] {
  const right = lines.filter(l => (l.box[0] + l.box[2]) / 2 > width / 2),
    has = right.filter(l => /^-?\$\d+[.,]\d\d\b/.test(l.text.trim())).length,
    lacks = right.filter(l => /^\d+[.,]\d\d\b/.test(l.text.trim())).length;
  if (has < 3 || lacks > has) return lines;
  const mended = lines.map(l => {
    if (!right.includes(l)) return l;
    const text = l.text
      .trim()
      .replace(/^[35689S](?=\d{1,3}[.,]\d\d\b)/, "$$")
      .replace(/^(\$\d{1,3}) (?=\d\d$)/, "$1.");
    return text === l.text.trim() ? l : { ...l, text };
  });
  return mended.some((l, i) => l !== lines[i]) ? mended : lines;
}
/** A mark most lines end in ("OREO COOKIE FC") is the store's, for its tax, and no part of a name; T, F and N beside it. */
function unmarked(lines: RawLine[]) {
  // Target's, on lines with a number of nine digits: T, N, FN, NF, TF P
  if (lines.filter(l => l.code.length === 9).length > lines.length / 2)
    for (const l of lines) l.text = l.text.replace(/(?<=\S)\s(?:T|N|F[A-Z]|[NT]F(?: ?P)?)$/, "");
  // Its paper goods and trash bags stand under HOME, beside the bedding: their numbers tell.
  for (const l of lines) if (l.heading === "lasting" && /^253\d{6}$/.test(l.code)) l.heading = "daily";
  // Costco's and Sam's, an E before the number, read several times over; and Sam's F, printed close behind the name
  if (lines.filter(l => /^E+\s/.test(l.text)).length > 1)
    for (const l of lines) l.text = l.text.replace(/^E+\s+(?=\S)/, "");
  if (lines.length > 5 && lines.filter(l => /[A-Z\d]F$/.test(l.text)).length > lines.length / 3)
    for (const l of lines) l.text = l.text.replace(/(?<=[A-Z\d.])F$/, "");
  // ShopRite's, for a price with its card, in the last two places of a name as well: BEANPC, HOMESTPC
  if (
    lines.filter(l => /(?<=[A-Z\d.*] ?)PC$/.test(l.text) && !/\d ?PC$/.test(l.text)).length >
    Math.max(1, lines.length / 5)
  )
    for (const l of lines) l.text = l.text.replace(/(?<=[A-Z.*]|[A-Z\d.*] )PC$/, "").trim();
  // Superstore's: MRJ, read as HRJ now and then
  const taxed = lines.map(l => /\s([B-DF-HJ-NP-TV-XZ]{3,5})$/.exec(l.text)?.[1] ?? ""),
    mark = taxed.find(e => e && taxed.filter(x => x === e).length > Math.max(3, lines.length / 4)),
    alike = (e: string) => e.length === mark!.length && [...e].filter((c, i) => c !== mark![i]).length < 2;
  if (mark) lines.forEach((l, i) => taxed[i] && alike(taxed[i]!) && (l.text = l.text.slice(0, -mark.length - 1)));
  const ends = lines.map(l => /\s([A-Z]{1,2})$/.exec(l.text)?.[1] ?? ""),
    most = [...new Set(ends)].find(e => e && ends.filter(x => x === e).length > lines.length / 2);
  if (!most || lines.length < 4) return;
  lines.forEach((l, i) => {
    if (ends[i] === most || /^[A-Z]$|^F[A-Z]$/.test(ends[i]!)) l.text = l.text.slice(0, -ends[i]!.length - 1);
  });
}

/**
 * How many and at how much, behind the name: Lidl's "Panini Roll 2 x £0.35", and "PLUM TREE $2.79 Qty: 1.47 lb" in a list
 * of what was ordered. Only where that comes to the price.
 */
function behind(lines: RawLine[], digits: number) {
  for (const l of lines) {
    l.text = l.text.replace(/(?<=\p{L}) -\d+[.,]\d\d$/u, ""); // what came off, in front of the price
    const m =
      /\s+(?:(\d{1,2}) ?[xX×] ?\p{Sc}?(\d+[.,]\d+)|\p{Sc}(\d+[.,]\d+) Qty: ?(\d+(?:[.,]\d+)?) ?([IL]B|KG)?(?: ?\p{L}+)?)$/iu.exec(
        l.text,
      );
    if (!m) continue;
    const n = numOf(m[1] ?? m[4]!, 3),
      each = numOf(m[2] ?? m[3]!, digits);
    if (Math.abs(n * each - l.price) > Math.max(0.011, 0.005 * each)) continue;
    l.text = l.text.slice(0, m.index).trim();
    if (m[5]) {
      l.weight = `${n} ${/kg/i.test(m[5]) ? "kg" : "lb"}`;
      l.perWeight = each;
    } else if (Number.isInteger(n) && n > 1) {
      l.qty = n;
      l.each = each;
    }
  }
}

/** Where every line starts with how many there are ("2 Cornetto Max"), that is no part of the name. */
function counted(lines: RawLine[]) {
  const many = lines.map(l => /^(\d{1,2}) (?=\p{L}{2})/u.exec(l.text));
  if (lines.length < 2 || many.some(m => !m)) return;
  lines.forEach((l, i) => {
    const n = Number(many[i]![1]);
    l.text = l.text.slice(many[i]![0].length);
    if (l.qty === 1 && n > 1) {
      l.qty = n;
      l.each = l.price / n;
    }
  });
}

const sumOf = (lines: { price: number; discount: number }[]) =>
  lines.reduce((a, l) => a + cents(l.price) - cents(l.discount), 0);
const near = (a: number, b: number) => Math.abs(a - b) <= 2;
/**
 * Whether the tax was added to the lines or is in them: the receipt's own sums say, and usual (the region's way) where
 * they can't.
 */
function taxedBy(sum: number, subtotal: number, tax: number, total: number, rounding: number, usual: Taxed): Taxed {
  if (!tax || !total) return usual;
  const paid = cents(total) - cents(rounding);
  if ((subtotal && near(cents(subtotal) + cents(tax), paid)) || near(sum + cents(tax), paid)) return "added";
  if ((subtotal && near(cents(subtotal), paid)) || near(sum, paid)) return "included";
  return usual;
}

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Says something else than whose receipt it is: an address, a number, a greeting. */
const NO_STORE =
  /^[#\d]|\d{3}|,\s?[A-Z]{2}\b|items|\b(?:thank|welcome|refund|return|receipt|continued|invoice|order|cashier|manager|mgr|phone|tel|survey|purchase|customer|member|contact|date|store|sale|open|copy)/i;
/**
 * The store: one of the household's, named in the first rows or in a web address, or a chain the app knows. A logo is
 * often misread, so a row that is a letter or two away from one of them is it as well ("OSTCO", "Publbx"). Else the
 * first row that may be a name.
 */
function storeOf(rows: string[], stores: string[]): string {
  const { aWord } = wordsOn(rows),
    first = rows.slice(0, 10),
    top = [...first, ...rows.filter(r => /www\.|https?:|\.(?:com|[a-z]{2})\b/i.test(r))].map(plainStore),
    here = stores
      .filter(s => plainStore(s).length >= 3)
      .sort((a, b) => plainStore(b).length - plainStore(a).length)
      .find(s => top.some(t => t.includes(plainStore(s))));
  if (here) return here;
  const { end } = marksOf(2),
    names = rows.slice(0, 6).filter(r => /\p{L}.*\p{L}/u.test(r) && !end.test(r));
  return (
    chainIn(names) ||
    nearStore(first, stores, 5) ||
    nearChain(names) ||
    chainOfSite(rows) ||
    (names.find(r => aWord(r) && !NO_STORE.test(r)) ?? "")
  );
}

/**
 * A receipt from its OCR boxes. The rows are tried many ways (LIES), and the one kept is where the receipt's own
 * arithmetic agrees best: the lines add up to the subtotal, the taxes to the total, a "2 x 1.25" to the price above it.
 * Pairing by position alone put every price of a curled receipt one row down. With nothing to tell them apart, the
 * flattest wins.
 */
export function parseOcr(
  ocr: Ocr,
  stores: string[] = [],
  { digits = 2, usual = "added" as Taxed, monthFirst = true } = {},
): RawReceipt {
  const as = readAs(ocr, stores, digits, usual, monthFirst),
    lines = digits === 2 ? signed(ocr.lines, ocr.width) : ocr.lines;
  if (lines === ocr.lines) return as.read;
  // Prices with their signs put back count only where the receipt agrees with itself better for it.
  const other = readAs({ ...ocr, lines }, stores, digits, usual, monthFirst);
  return other.score > as.score ? other.read : as.read;
}
const FAINT = 0.75,
  plainOf = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
const RIGHT = /[\p{sc=Arab}\p{sc=Hebr}]/u;
/** A receipt that runs from the right has its prices on the left. Mirrored, its words come first as on any other. */
function fromTheLeft(ocr: Ocr): Ocr {
  const middle = (ls: OcrLine[]) => median(ls.map(l => (l.box[0] + l.box[2]) / 2)),
    words = ocr.lines.filter(l => RIGHT.test(l.text)),
    { aWord } = wordsOn(ocr.lines.map(l => l.text)),
    amounts = ocr.lines.filter(l => /\p{Nd}/u.test(l.text) && !aWord(l.text));
  if (words.length * 3 < ocr.lines.length || !amounts.length || middle(words) < middle(amounts)) return ocr;
  return {
    ...ocr,
    lines: ocr.lines.map(l => ({
      ...l,
      box: [ocr.width - l.box[2], l.box[1], ocr.width - l.box[0], l.box[3]],
      ...(l.tilt === undefined ? {} : { tilt: -l.tilt }),
    })),
  };
}
/** The best way to read these lines as a receipt, and how well it agrees with its own sums. */
function readAs(
  ocr: Ocr,
  stores: string[],
  digits: number,
  usual: Taxed,
  monthFirst: boolean,
): { read: RawReceipt; score: number } {
  const MONEY_END = marksOf(digits).end,
    { aWord } = wordsOn(ocr.lines.map(l => l.text));
  const boxes: Box[] = fromTheLeft(ocr)
    .lines.map(l => ({ ...l, text: inPlainDigits(l.text.trim().replace(PERSIAN, "\u06f7")).replace(COIN, "") }))
    .map(l => ({ ...l, text: digits === 2 ? whole(l.text) : l.text }))
    // A speck over a tax letter is no accent ("Fč" is FC), and a faint stroke by itself is dirt.
    .map(l => (/^[A-Z][À-ž]$/.test(l.text) ? { ...l, text: plainOf(l.text).toUpperCase() } : l))
    .filter(l => l.text && !(l.conf < FAINT && /^[iIl]$/.test(l.text)))
    .map(l => ({
      ...l,
      cx: (l.box[0] + l.box[2]) / 2,
      cy: (l.box[1] + l.box[3]) / 2,
      y: 0,
      h: Math.max(1, l.high ?? l.box[3] - l.box[1]),
      money: MONEY_END.test(l.text) && !aWord(l.text) && (l.box[0] + l.box[2]) / 2 > ocr.width * 0.5,
    }));
  if (!boxes.length)
    return {
      read: { store: "", date: "", subtotal: 0, tax: 0, taxed: usual, rounding: 0, total: 0, lines: [], rows: [] },
      score: 0,
    };
  // The height of a line: of its letters, or less where the lines stand closer than the reader's boxes are high.
  const high = median(boxes.map(b => b.h)),
    first = laidFlat(boxes, high),
    h = Math.min(high, 0.8 * (apartBy(boxes, first) || high)),
    flat = laidFlat(boxes, h),
    seen = new Set<string>();
  boxes.forEach((b, i) => (b.y = flat[i]!));
  // A mark beside an amount ("F1", "N") goes with it.
  const isMark = (b: Box) => MARK.test(b.text),
    marks = new Set<Box>();
  for (const m of boxes.filter(isMark)) {
    const far = (b: Box) => Math.abs(b.y - m.y),
      its = boxes
        .filter(b => b.money && far(b) < h * 0.6 && m.box[0] > b.cx && m.box[0] - b.box[2] < h * 3)
        .sort((a, b) => far(a) - far(b))[0];
    if (!its) continue;
    marks.add(m);
    if (MONEY_END.test(`${its.text} ${m.text}`)) its.text += ` ${m.text}`;
  }
  let best: (RawReceipt & { proof: Proof }) | null = null,
    bestScore = -Infinity;
  for (const lean of boxes.some(b => b.tilt !== undefined) ? [0] : LEANS) {
    boxes.forEach((b, i) => (b.y = flat[i]! - lean * b.cx));
    const words = rowsOf(
        boxes.filter(b => !b.money && !marks.has(b)),
        h,
      ),
      amounts = rowsOf(
        boxes.filter(b => b.money),
        h,
      );
    for (const off of OFFS) {
      const { rows, cost } = printed(words, amounts, h, off),
        key = rows.join("\n");
      if (seen.has(key)) continue;
      seen.add(key);
      for (const takesOff of rows.some(r => SAVED.test(r) || FULL.test(r) || PAY.test(r)) ? [false, true] : [false]) {
        const r = parseRows(rows, stores, digits, usual, monthFirst, takesOff),
          p = r.proof,
          sum = sumOf(r.lines) - cents(p.off),
          paid = cents(r.total) - cents(p.rounding),
          added = r.taxed === "added" ? cents(r.tax) : 0;
        // One or two lines agree with a sum by chance, a whole receipt doesn't.
        const many = Math.min(1, r.lines.length / 3),
          score =
            (r.subtotal && Math.abs(sum - cents(r.subtotal)) <= 2 ? 20 * many : 0) +
            (!r.subtotal && r.total && near(sum + added, paid) ? 12 * many : 0) +
            (r.subtotal && r.total && near(cents(r.subtotal) + added, paid) ? 5 : 0) +
            (r.subtotal ? 2 : 0) +
            3 * p.agree -
            3 * p.differ -
            2 * p.lone -
            2 * p.unpriced -
            3 * p.heads -
            cost -
            4 * off * off -
            8 * Math.abs(lean);
        if (score > bestScore) {
          best = r;
          bestScore = score;
        }
      }
    }
  }
  const { proof: _, ...read } = best!;
  return { read, score: bestScore };
}

// ---- names

/** A receipt line's words for the dictionary: upper case, no barcode or size noise, single spaces. */
export function textKey(text: string): string {
  return text
    .toUpperCase()
    .replace(/\b\d{4,14}\b/g, " ")
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

/** Two letters that stand for whole words, on a receipt and in an item's name. */
const SHORT: Record<string, string> = { GF: "GLUTEN FREE", DF: "DAIRY FREE", PB: "PEANUT BUTTER", BF: "BEEF" };
const RUNS_ON = new RegExp(`[${UNSPACED}]`, "u");
const words = (s: string) =>
  (RUNS_ON.test(s) ? wordsIn(s).join(" ") : s)
    .toUpperCase()
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .flatMap(w => (Object.hasOwn(SHORT, w) ? SHORT[w]!.split(" ") : w));
/**
 * The household item a receipt line names, when every word of the item is on the line (spelled out or abbreviated):
 * "GV WHL MLK GAL" names "Whole milk" (and "Milk"); the item with the most words wins. "" when none does.
 */
export function matchKnown(text: string, known: string[]): string {
  const toks = words(text),
    all = toks.join("");
  let best = "",
    bestScore = 0;
  for (const name of known) {
    const ws = words(name);
    if (!ws.length || ws.length > 5) continue;
    const used = new Set<number>();
    let ok = true;
    for (const w of ws) {
      const i = toks.findIndex((t, j) => !used.has(j) && abbreviates(t, w));
      if (i < 0) {
        ok = false;
        break;
      }
      used.add(i);
    }
    // "นมสด" in "นมสดพาสเจอร์ไรส์", which may be split in another place.
    if (!ok && !(RUNS_ON.test(name) && ws.join("").length >= 2 && all.includes(ws.join("")))) continue;
    const score = ws.length * 10 + ws.join("").length / 100;
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  }
  return best;
}

// What says nothing about which product it is: numbers, sizes, and one or two letters, mostly a store's own brand ("GV").
// Not the pairs that make it another product: sugar free, low or reduced fat, low sodium, whole wheat, dark, turkey. Some
// have two meanings (FF is fat free, or French fries), so they are kept as they are and a person says.
const NOISE =
  /^(?!(?:SF|FF|LF|NF|RF|LS|NS|CF|WW|WG|DT|DK|VG|TK|CK)$)(?:\d+\p{L}{0,3}|[\p{sc=Latin}\p{sc=Cyrl}\p{sc=Grek}]{1,2}|GAL|PCS?|PKG?|EACH|LBS?|OZ|DOZ|LRG|SML|MED|REG|ORG(?:ANIC)?)$/u;
/**
 * How much a line and an item's name say the same: words in common, spelled out, abbreviated or from the same stem
 * ("SHREDS", "Shredded"), less those of the line the name does not have.
 */
export function likeness(text: string, name: string): number {
  const toks = words(text).filter(t => !NOISE.test(t)),
    ws = words(name),
    used = new Set<number>();
  let hits = 0,
    worth = 0;
  for (const w of ws) {
    const how: [number, (t: string) => boolean][] = [
      [2, t => t === w || `${t}S` === w || t === `${w}S`],
      [1.7, t => abbreviates(t, w)],
      [1.4, t => t.length >= 4 && w.length >= 4 && t.slice(0, 4) === w.slice(0, 4)],
    ];
    for (const [n, fits] of how) {
      const i = toks.findIndex((t, j) => !used.has(j) && fits(t));
      if (i >= 0) {
        used.add(i);
        hits++;
        worth += n;
        break;
      }
    }
  }
  return hits ? worth - (toks.length - used.size) * 0.5 - (ws.length - hits) * 0.25 : 0;
}
/**
 * Whether a line says nothing the name does not: "GV WHL MLK GAL" is all of Whole milk, "ALMOND MLK" is more than Milk.
 */
export function saysOnly(text: string, name: string): boolean {
  const ws = words(name);
  return words(text).every(t => NOISE.test(t) || ws.some(w => abbreviates(t, w)));
}
/**
 * One line an item (three cheeses all came as one). Of the lines guessed to be the same item the likest keeps it; the
 * others go by their own names. Lines that print the same words may share one, and so may those someone has taught.
 */
export function oneEach<T extends { text: string; match: string }>(
  lines: T[],
  taught: (l: T) => boolean = () => false,
): T[] {
  const dropped: T[] = [];
  for (const name of new Set(lines.map(l => l.match).filter(Boolean))) {
    const same = lines.filter(l => l.match === name),
      sure = same.filter(taught);
    const keep = sure.length
      ? sure
      : [same.reduce((a, b) => (likeness(b.text, name) > likeness(a.text, name) ? b : a))];
    for (const l of same)
      if (!keep.some(k => k === l || textKey(k.text) === textKey(l.text))) {
        l.match = "";
        dropped.push(l);
      }
  }
  return dropped;
}

/**
 * A readable name from a line's own words when nothing better is known: "BOUNTY 6 DBL RL" becomes "Bounty 6 dbl rl".
 */
export function plainName(text: string): string {
  // "OatRingsBigPack": words run together to fit the line
  return capital(
    lower(
      text
        .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
        .replace(/(\p{Ll}{3,})and(?=\s?\p{Lu})/gu, "$1 and")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
}
