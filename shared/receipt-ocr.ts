/**
 * Reading a receipt from OCR text (DESIGN.md, Receipts).
 *
 * The OCR service gives text boxes with positions. This file puts them back into printed rows (a photo is often a
 * little tilted), reads each row by its shape (a product with its price, a quantity line, a weight line, a coupon, the
 * subtotal), and returns the same shape the vision model answers with, so gateway/receipts.ts does the same arithmetic
 * on both. Names come later (receipt-names.ts).
 */

import { abbreviates } from "./item-words.ts";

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
  /** A deposit or bag fee: part of the sum, not a product. */ fee?: boolean;
};
export type RawReceipt = {
  store: string;
  date: string;
  subtotal: number;
  tax: number;
  taxed: Taxed;
  /** Cash rounding, up or down. */ rounding: number;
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
      .map(
        r =>
          r.boxes
            .sort((a, b) => a.cx - b.cx)
            .map(b => b.text)
            .join(" ")
            .replace(/\s+/g, " ")
            .replace(/(\d)\s?1b\b/g, "$1 lb")
            .replace(/\/\s?1b\b/g, "/lb") // "lb" read as "1b"
            .replace(/\b(\d{5,14})(?=\p{Lu}\p{Ll})/gu, "$1 "), // "410037Oat"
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
/** A price in a currency with this many digits after its point: 3.48, 3,48, 1.234,56, or 398 where there are none. */
const amountOf = (digits: number) =>
  digits ? `(?:\\d{1,3}(?:[.,' ]\\d{3})+|\\d{1,6})[.,]\\d{${digits}}` : "(?:\\d{1,3}(?:[.,]\\d{3})+|\\d{1,7})";
const SIGN = "(?:US|CA|AU|C|A|R)?[$€£¥￥₩₹₺₫₱฿₪]|EUR|GBP|USD|CAD|AUD|NZD|CHF|kr|zł|Kč|Ft|lei|Rp|RM",
  // What some stores print after a price, for its tax: "N", "FT", "F1", or an O that was read as a zero.
  FLAG = "(?:\\s?(?:[A-Z*#※軽%]{1,2}|[A-Z]\\d)|\\s0)?";
type Marks = { end: RegExp; all: RegExp; qty: RegExp; weight: RegExp };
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
        `^(\\d{1,3})\\s*(?:@|x|X|×|✕|\\*|AT|[©®回]|(?<=\\s)[aeQ8](?=\\s)|St(?:k|ück)?\\.?\\s*[x×]?)\\s*(?:${SIGN})?\\s?(${a})(?![\\d])`,
        "u",
      ),
      weight: new RegExp(
        `(\\d+(?:[.,]\\d+)?)\\s*(lb|lbs|kg|g|oz)(?![a-z])\\s*(?:@|at?|e|x|×|\\*|[©®回])?\\s*(?:${SIGN})?\\s?(${a})\\s*(?:${SIGN})?\\s*(?:\\/|per)\\s*(?:lb|kg|oz)`,
        "iu",
      ),
    };
    marks.set(digits, m);
  }
  return m;
}
const CODE = /\b(\d{4,14})\b/;
const DATE = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/;
const ISO = /\b(20\d{2})-(\d{2})-(\d{2})\b/;
// Rows that are not products. Matched on whole words, so "TAXI" or "TOTALLY" are not caught.
const SUBTOTAL = said(
  "SUB[\\s-]?TOTALE?|SUBTL|SOUS[\\s-]?TOTAL|ZWISCHENSUMME|TUSSENTOTAAL|DELSUMMA?|DELTOTAL|MELLANSUMMA|SUMA PARCIAL|MEZISOU[CČ]ET|SUMA CZ[EĘ][SŚ]CIOWA|小計|小计",
);
const TOTAL = said(
  "TOTAL|BALANCE DUE|AMOUNT DUE|TOTALE|TOTAAL|TOTALT|SUMME|GESAMT(?:SUMME|BETRAG)?|ZU ZAHLEN|TE BETALEN|[AÀ] PAYER|A PAGAR|ATT BETALA|SUMA|RAZEM|DO ZAP[LŁ]ATY|CELKEM|YHTEENS[AÄ]|TOPLAM|合計|合计",
);
const INCLUDING = said(
  "INCL|INKL|INC|INCLUDING|INCLUS|INCLUSO|INCLUIDO|INCLU[IÍ]DOS?|TTC|COMPRIS|ENTHALTEN|HERAV|VARAV|WAARVAN|DI CUI|内税|税込",
);
const TAX = said(
  "TAX(?:ES|ABLE)?|SALES TAX|HST|GST|PST|QST|VAT|TVA|TPS|TVQ|MWST|MW ST|UST|IVA|I\\.V\\.A|BTW|MOMS|MVA|ALV|DPH|PTU|[AÁ]FA|KDV|PDV|DDV|PVM|IGV|ISV|IPI|ICMS|PPN|SST|CGST|SGST|IGST|IMPUESTOS?|IMPOSTOS?|IMPOSTA|NDS|НДС|消費税|外税|内税|税",
);
const ROUNDING = said(
  "ROUND(?:ING|ED)?|RUNDUNG|ARRONDI|AFRONDING|[OÖ]RESAVRUNDNING|AVRUNDNING|REDONDEO|ARROTONDAMENTO|ZAOKR\\p{L}*",
);
// The price before a sale, or how much a sale takes off, beside a price that has it off already.
const INFO = /\bRE.ULAR PRICE\b|\bREG\.? PRICE\b|\d ?% ?OFF\b/i,
  WAS = /\bSAVED? .*\bOFF\b/i,
  SAVED = /\bYOU SAVED?\b/i;
/** Below it is what was paid without the tax, after all that is taken off. */
const NET = /^\W*NET SALES\b/i;
const NOT_PRODUCT =
  /\b(TEND|TENDER|CHANGE|CASH|VISA|MASTERCARD|MC|AMEX|DEBIT|CREDIT|EBT|BALANCE|ITEMS SOLD|SAVINGS|YOU SAVED|TOTAL SAVINGS|REWARDS?|POINTS|APPROVED|AUTH|REF|TERMINAL|CHIP|CARD|BAR|R[UÜ]CKGELD|KARTE|CARTE|TARJETA|EFECTIVO|CONTANT)\b/i;
// Above the subtotal only these: "Choc chip cookies" and "Birthday card" are products there.
const NOT_PRODUCT_ABOVE =
  /\b(ITEMS SOLD|YOU SAVED|TOTAL SAVINGS|APPROVED|BALANCE DUE)\b|^\W*PURCHASE\W*(?:\d|$)|^\W*\d+ ITEMS?\b/i;
/** A row at the top with a number that is no product's. */
const AT_TOP = /\b(CASHIER|MEMBERSHIP|MEMBER|CLUB|TRANS|REGISTER|TERMINAL|OPERATOR|PHONE|TEL)\b/i;
// On the receipt and in its sum, and nothing anyone puts on a shopping list.
const FEE = /\b(DEPOSIT|BTL DEP|BOTTLE DEP|CRV|BAG (?:FEE|CHARGE|TAX)|(?:CARRY ?OUT|CHECKOUT) BAGS?|PFAND|CONSIGNE)\b/i;
const DISCOUNT = /\b(COUPON|CPN|DISCOUNT|DISC|SAVINGS|PROMO|MARKDOWN|INSTANT SAVINGS|MFR|MEMBER PRICE|SALE)\b/i;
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
type Proof = { agree: number; differ: number; lone: number; unpriced: number; rounding: number };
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
  /** "You save 0.49-" is taken off, or is off already. */ takesOff: boolean,
): RawReceipt & { proof: Proof } {
  const { end: MONEY_END, all: AMOUNTS, qty: QTY, weight: WEIGHT } = marksOf(digits),
    num = (s: string) => numOf(s, digits);
  let lines: RawLine[] = [];
  const proof: Proof = { agree: 0, differ: 0, lone: 0, unpriced: 0, rounding: 0 };
  let subtotal = 0,
    total = 0,
    tax = 0,
    date = "";
  let pendingText = ""; // a product's name printed on its own row, its price on the next
  let wordsBefore = ""; // the row above, when it has words and no amount
  type Weighed = { weight: string; per: number; price: number };
  let ahead: Weighed | null = null; // a weight printed above its product
  let seenProduct = false,
    after: RawLine[] | null = null; // lines below the subtotal: taxes and payments, or a second part
  const hasSubtotal = rows.some(r => SUBTOTAL.test(r) && MONEY_END.test(r));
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
  const add = (from: string, price: number) => {
    const code = from.match(CODE)?.[1] ?? "",
      many = from.match(/^(\d{1,2})\s?QTY\s+(?=\p{L})/iu),
      words = from
        .slice(many?.[0].length ?? 0)
        .replace(/(\d{8,14})\s+[A-Z]{1,2}$/, "$1") // "BREAD 007225003712 F"
        .replace(CODE, " ")
        .replace(/^\s*[A-Z\d]*\d{4}[A-Z\d]*\s+(?=\S)/, " ") // a number read with a letter in it goes too
        .replace(/^\s*WT\s+(?=\p{L}{2})/u, " ")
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
      },
      list = after ?? lines,
      last = list[list.length - 1];
    list.push(l);
    if (ahead) {
      if (Math.abs(price - ahead.price) < 0.03 * Math.max(1, ahead.price)) weigh(l, ahead);
      else if (last && !last.weight) weigh(last, ahead);
      ahead = null;
    }
    seenProduct = true;
    pendingText = "";
  };
  for (const line of rows) {
    const row = whole(line),
      above = wordsBefore;
    wordsBefore = "";
    if (!date) {
      const iso = row.match(ISO),
        d = row.match(DATE);
      if (iso) date = `${iso[1]}-${iso[2]}-${iso[3]}`;
      else if (d) {
        const [mo, da] = [Number(d[1]), Number(d[2])];
        const yr = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31)
          date = `${yr}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
      }
    }
    const money = row.match(MONEY_END);
    const amount = money ? num(money[2]) : 0;
    const negative = !!money && (money[1] === "-" || money[3] === "-");
    const before = money ? row.slice(0, money.index).trim() : row;
    const list = after ?? lines,
      last = list[list.length - 1];
    if (!negative && (WAS.test(row) || (INFO.test(row) && !CODE.test(row)))) continue;
    if (SAVED.test(row) && money && !after && !takesOff) continue;
    if (NET.test(row) && amount) {
      subtotal = amount;
      after ??= [];
      continue;
    }
    if (SUBTOTAL.test(row)) {
      // A second, larger subtotal: what came between was more products.
      if (amount && after && amount > subtotal) {
        lines = [...lines, ...after];
      }
      if (amount) {
        subtotal = Math.max(subtotal, amount);
        after = [];
      }
      pendingText = "";
      continue;
    }
    if (ROUNDING.test(row) && money && amount < (digits ? 1 : 100)) {
      proof.rounding += negative ? -amount : amount;
      continue;
    }
    // A tax row, below the products: its tax is its one amount, or, in a table of net, tax and gross, the one its rate
    // explains.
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
        tax += its;
        pendingText = "";
        continue;
      }
    }
    if (/^\W*BALANCE\W*$/i.test(before) || (TOTAL.test(row) && !NOT_PRODUCT.test(row.replace(TOTAL, "")))) {
      if (amount && !total) total = amount;
      if (!hasSubtotal && amount) after = [];
      pendingText = "";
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
    const qty = row.match(QTY);
    if (qty && !/\p{L}{3}/u.test(row.replace(QTY, ""))) {
      // A quantity line belongs to a product near it; tidy() moves it to the one whose price it explains.
      const rest = row.slice(qty[0].length).match(MONEY_END);
      if (rest && above && !after) add(above, num(rest[2]));
      const its = list[list.length - 1];
      if (its) {
        its.qty = Number(qty[1]);
        its.each = num(qty[2]);
        if (rest && !its.price) its.price = num(rest[2]);
        if (!after) says(its, its.qty * its.each);
      }
      continue;
    }
    if (money && (negative || DISCOUNT.test(row)) && last) {
      // A coupon: for the product with its barcode, else the one above it.
      const code = before.match(CODE)?.[1] ?? "";
      const home =
        (code &&
          [...list]
            .reverse()
            .find(l => l.code && (l.code === code || l.code.endsWith(code) || code.endsWith(l.code)))) ||
        last;
      home.discount = Math.round((home.discount + amount) * 100) / 100;
      continue;
    }
    if ((hasSubtotal && !after ? NOT_PRODUCT_ABOVE : NOT_PRODUCT).test(row)) {
      pendingText = "";
      continue;
    }
    if (money && last && !last.price && !/\p{L}{2}/u.test(before)) {
      last.price = amount;
      continue;
    }
    // "2 x" lost in the glare: 1.25 alone under 2.50 is the price of one of two.
    if (money && last && !after && last.qty === 1 && !last.each && !/\p{L}{2}/u.test(before) && amount > 0) {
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
      if (!/\p{L}{2}/u.test(text) && pendingText) text = `${pendingText} ${text}`.trim();
      if (!/\p{L}{2}/u.test(text)) {
        if (!after) proof.lone++;
        pendingText = "";
        continue;
      } // a lone number: nothing to name
      add(text, amount);
      continue;
    }
    // A row with words, a product number and no price: a product whose price is on the next row (weighed food).
    if (
      /\p{L}{2}/u.test(row) &&
      (row.match(CODE)?.[1] ?? "").length >= 6 &&
      (seenProduct || (!/https?:|www\.|\bST(?:ORE)?\b|#/i.test(row) && !AT_TOP.test(row) && !DATE.test(row))) &&
      !after
    ) {
      add(row, 0);
      continue;
    }
    // A row with words and no price: a name whose price is on the next row, or a header.
    wordsBefore = /\p{L}{2}/u.test(row) ? row : "";
    pendingText = seenProduct ? wordsBefore : "";
  }
  unmarked(lines);
  proof.unpriced = lines.filter(l => !l.price).length;
  return {
    store: storeOf(rows, stores),
    date,
    subtotal,
    tax: Math.round(tax * 1000) / 1000,
    taxed: taxedBy(lines, subtotal, tax, total, proof.rounding, usual),
    rounding: proof.rounding,
    total,
    lines,
    rows,
    proof,
  };
}

/** A row as it was meant: "T O T A L", an arrow after the price, "1 .98" and "3:56N" for prices. */
const whole = (row: string) =>
  row
    .replace(/[\s↓↑]+$/u, "")
    .replace(/^(\W*)((?:S ?U ?B ?)?T ?O ?T ?A ?L)(?=\s|$)/i, (_, at: string, w: string) => at + w.replace(/ /g, ""))
    .replace(/(\d) ?\. (?=\d\d(?:\s?[A-Z]{1,2})?$)|(\d) \.(?=\d\d(?:\s?[A-Z]{1,2})?$)/, "$1$2.")
    .replace(/(\d):(?=\d\d\s?(?![AP]M)[A-Z]{1,2}$)/, "$1.");
/** A mark most lines end in ("OREO COOKIE FC") is the store's, for its tax, and no part of a name; T, F and N beside it. */
function unmarked(lines: RawLine[]) {
  const ends = lines.map(l => /\s([A-Z]{1,2})$/.exec(l.text)?.[1] ?? ""),
    most = [...new Set(ends)].find(e => e && ends.filter(x => x === e).length > lines.length / 2);
  if (!most || lines.length < 4) return;
  lines.forEach((l, i) => {
    if (ends[i] === most || /^[A-Z]$|^F[A-Z]$/.test(ends[i]!)) l.text = l.text.slice(0, -ends[i]!.length - 1);
  });
}

const sumOf = (lines: { price: number; discount: number }[]) =>
  lines.reduce((a, l) => a + cents(l.price) - cents(l.discount), 0);
const near = (a: number, b: number) => Math.abs(a - b) <= 2;
/**
 * Whether the tax was added to the lines or is in them: the receipt's own sums say, and usual (the region's way) where
 * they can't.
 */
function taxedBy(
  lines: { price: number; discount: number }[],
  subtotal: number,
  tax: number,
  total: number,
  rounding: number,
  usual: Taxed,
): Taxed {
  if (!tax || !total) return usual;
  const paid = cents(total) - cents(rounding),
    sum = sumOf(lines);
  if ((subtotal && near(cents(subtotal) + cents(tax), paid)) || near(sum + cents(tax), paid)) return "added";
  if ((subtotal && near(cents(subtotal), paid)) || near(sum, paid)) return "included";
  return usual;
}

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The store: one of the household's named in the first rows or in a web address, else the first row with words. */
function storeOf(rows: string[], stores: string[]): string {
  const top = [...rows.slice(0, 10), ...rows.filter(r => /www\.|https?:|\.(?:com|[a-z]{2})\b/i.test(r))].map(flat);
  const known = stores
    .filter(s => flat(s).length >= 3)
    .sort((a, b) => flat(b).length - flat(a).length)
    .find(s => top.some(t => t.includes(flat(s))));
  return known ?? rows.slice(0, 6).find(r => /\p{L}{3}/u.test(r) && !marksOf(2).end.test(r)) ?? "";
}

/**
 * A receipt from its OCR boxes. The rows are tried many ways (LIES), and the one kept is where the receipt's own
 * arithmetic agrees best: the lines add up to the subtotal, the taxes to the total, a "2 x 1.25" to the price above it.
 * Pairing by position alone put every price of a curled receipt one row down. With nothing to tell them apart, the
 * flattest wins.
 */
export function parseOcr(ocr: Ocr, stores: string[] = [], { digits = 2, usual = "added" as Taxed } = {}): RawReceipt {
  const MONEY_END = marksOf(digits).end;
  const boxes: Box[] = ocr.lines
    .map(l => ({ ...l, text: digits === 2 ? whole(l.text.trim()) : l.text.trim() }))
    .filter(l => l.text)
    .map(l => ({
      ...l,
      cx: (l.box[0] + l.box[2]) / 2,
      cy: (l.box[1] + l.box[3]) / 2,
      y: 0,
      h: Math.max(1, l.high ?? l.box[3] - l.box[1]),
      money: MONEY_END.test(l.text) && !/\p{L}{3}/u.test(l.text) && (l.box[0] + l.box[2]) / 2 > ocr.width * 0.5,
    }));
  if (!boxes.length)
    return { store: "", date: "", subtotal: 0, tax: 0, taxed: usual, rounding: 0, total: 0, lines: [], rows: [] };
  // The height of a line: of its letters, or less where the lines stand closer than the reader's boxes are high.
  const high = median(boxes.map(b => b.h)),
    first = laidFlat(boxes, high),
    h = Math.min(high, 0.8 * (apartBy(boxes, first) || high)),
    flat = laidFlat(boxes, h),
    seen = new Set<string>();
  boxes.forEach((b, i) => (b.y = flat[i]!));
  // A mark beside an amount ("F1", "N") goes with it.
  const isMark = (b: Box) => /^(?:[A-Z]{1,2}|[A-Z]\d|0)$/.test(b.text),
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
      for (const takesOff of rows.some(r => SAVED.test(r)) ? [false, true] : [false]) {
        const r = parseRows(rows, stores, digits, usual, takesOff),
          p = r.proof,
          sum = sumOf(r.lines),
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
  return read;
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
const words = (s: string) =>
  s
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
  const toks = words(text);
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
    if (!ok) continue;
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
  /^(?!(?:SF|FF|LF|NF|RF|LS|NS|CF|WW|WG|DT|DK|VG|TK|CK)$)(?:\d+\p{L}{0,3}|\p{L}{1,2}|GAL|PCS?|PKG?|EACH|LBS?|OZ|DOZ|LRG|SML|MED|REG|ORG(?:ANIC)?)$/u;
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
  const t = text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Ll}{3,})and(?=\s?\p{Lu})/gu, "$1 and")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}
