/**
 * Reading a receipt from OCR text (DESIGN.md, Receipts).
 *
 * The OCR service gives text boxes with positions. This file puts them back into printed rows (a photo is often a
 * little tilted), reads each row by its shape (a product with its price, a quantity line, a weight line, a coupon, the
 * subtotal), and returns the same shape the vision model answers with, so gateway/receipts.ts does the same arithmetic
 * on both. Names come later: from the household's own receipt dictionary, barcodes, its item names, then a text model.
 */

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

export type OcrLine = { text: string; box: [number, number, number, number]; conf: number };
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

type Box = OcrLine & { cx: number; cy: number; h: number; money: boolean };

/**
 * One way to put the boxes back into printed rows. Paper tilts, curls and is photographed at an angle, so how far a
 * price sits above or below its product varies across a photo and down it: slope is the tilt, twist how much the tilt
 * changes from top to bottom, and shift moves the prices' column alone (in heights of a line), as a curl does.
 */
type Lie = { slope: number; twist: number; shift: number };
function rowsAs(boxes: Box[], h: number, height: number, { slope, twist, shift }: Lie): string[] {
  const y = (b: Box) => b.cy - (slope + twist * (b.cy / height - 0.5)) * b.cx - (b.money ? shift * h : 0);
  const sorted = boxes.map(b => ({ b, y: y(b) })).sort((a, b) => a.y - b.y);
  const rows: { b: Box; y: number }[][] = [];
  for (const x of sorted) {
    const row = rows[rows.length - 1];
    // Same height, and beside what is there: two boxes one over the other are two rows, however close.
    const beside = row?.every(
      o =>
        Math.min(o.b.box[2], x.b.box[2]) - Math.max(o.b.box[0], x.b.box[0]) <
        0.3 * Math.min(o.b.box[2] - o.b.box[0], x.b.box[2] - x.b.box[0]),
    );
    if (row && beside && Math.abs(x.y - median(row.map(o => o.y))) < h * 0.5) row.push(x);
    else rows.push([x]);
  }
  return rows.map(row =>
    row
      .sort((a, b) => a.b.cx - b.b.cx)
      .map(o => o.b.text.trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .replace(/(\d)\s?1b\b/g, "$1 lb")
      .replace(/\/\s?1b\b/g, "/lb") // "lb" read as "1b"
      .replace(/\b(\d{5,14})(?=\p{Lu}\p{Ll})/gu, "$1 "),
  ); // "410037Oat"
}
const LIES: Lie[] = [
  0, 0.01, -0.01, 0.02, -0.02, 0.03, -0.03, 0.04, -0.04, 0.05, -0.05, 0.06, -0.06, 0.07, -0.07, 0.08, -0.08, 0.1, -0.1,
  0.12, -0.12,
].flatMap(slope =>
  [0, 0.02, -0.02, 0.04, -0.04, 0.08, -0.08, 0.12, -0.12, 0.16, -0.16, 0.2, -0.2, 0.24, -0.24].flatMap(twist =>
    [0, 0.25, -0.25, 0.5, -0.5].map(shift => ({ slope, twist, shift })),
  ),
);

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

/** Words in any script, whole: \b knows only a to z. */
const said = (words: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${words})(?![\\p{L}\\p{M}])`, "iu");
/** A price in a currency with this many digits after its point: 3.48, 3,48, 1.234,56, or 398 where there are none. */
const amountOf = (digits: number) =>
  digits ? `(?:\\d{1,3}(?:[.,' ]\\d{3})+|\\d{1,6})[.,]\\d{${digits}}` : "(?:\\d{1,3}(?:[.,]\\d{3})+|\\d{1,7})";
const SIGN = "(?:US|CA|AU|C|A|R)?[$€£¥￥₩₹₺₫₱฿₪]|EUR|CHF|kr|zł|Kč|Ft|lei|Rp|RM",
  FLAG = "[A-Z*#※軽%]{0,2}";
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
      end: new RegExp(`(?<![\\d.,])(-?)(?:${SIGN})?\\s?(-?${a})\\s?(-?)\\s?(?:${SIGN})?\\s?${FLAG}\\*?$`, "u"),
      all: new RegExp(`(?<![\\d.,])${a}(?![\\d.,]*\\d|\\s?%)`, "gu"),
      qty: new RegExp(
        `^(\\d{1,3})\\s*(?:@|x|X|×|✕|\\*|AT|St(?:k|ück)?\\.?\\s*[x×]?)\\s*(?:${SIGN})?\\s?(${a})(?![\\d])`,
        "u",
      ),
      weight: new RegExp(
        `(\\d+(?:[.,]\\d+)?)\\s*(lb|lbs|kg|g|oz)(?![a-z])\\s*(?:@|at|x|×|\\*)\\s*(?:${SIGN})?\\s?(${a})\\s*(?:${SIGN})?\\s*(?:\\/|per)\\s*(?:lb|kg|oz)`,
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
const NOT_PRODUCT =
  /\b(TEND|TENDER|CHANGE|CASH|VISA|MASTERCARD|MC|AMEX|DEBIT|CREDIT|EBT|BALANCE|ITEMS SOLD|SAVINGS|YOU SAVED|TOTAL SAVINGS|REWARDS?|POINTS|APPROVED|AUTH|REF|TERMINAL|CHIP|CARD|BAR|R[UÜ]CKGELD|KARTE|CARTE|TARJETA|EFECTIVO|CONTANT)\b/i;
// Above the subtotal only these: "Choc chip cookies" and "Birthday card" are products there.
const NOT_PRODUCT_ABOVE = /\b(ITEMS SOLD|YOU SAVED|TOTAL SAVINGS|APPROVED|BALANCE DUE)\b/i;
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
function parseRows(rows: string[], stores: string[], digits: number, usual: Taxed): RawReceipt & { proof: Proof } {
  const { end: MONEY_END, all: AMOUNTS, qty: QTY, weight: WEIGHT } = marksOf(digits),
    num = (s: string) => numOf(s, digits);
  let lines: RawLine[] = [];
  const proof: Proof = { agree: 0, differ: 0, lone: 0, unpriced: 0, rounding: 0 };
  let subtotal = 0,
    total = 0,
    tax = 0,
    date = "";
  let pendingText = ""; // a product's name printed on its own row, its price on the next
  let seenProduct = false,
    after: RawLine[] | null = null; // lines below the subtotal: taxes and payments, or a second part
  const hasSubtotal = rows.some(r => SUBTOTAL.test(r) && MONEY_END.test(r));
  const says = (l: RawLine, amount: number) => {
    if (l.price) {
      if (Math.abs(cents(amount) - cents(l.price)) <= 1) proof.agree++;
      else proof.differ++;
    }
  };
  for (const row of rows) {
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
    const rate = row.match(/(\d{1,2}(?:[.,]\d{1,3})?)\s?%/),
      named = TAX.test(row);
    if ((named || (rate && after)) && !(TOTAL.test(row) && INCLUDING.test(row)) && (after || !/\d{4,}/.test(row))) {
      const all = (row.replace(/\d{1,2}(?:[.,]\d{1,3})?\s?%/g, " ").match(AMOUNTS) ?? []).map(num),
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
    if (TOTAL.test(row) && !NOT_PRODUCT.test(row.replace(TOTAL, ""))) {
      if (amount && !total) total = amount;
      if (!hasSubtotal && amount) after = [];
      pendingText = "";
      continue;
    }
    const weight = row.match(WEIGHT);
    if (weight && last) {
      last.weight = `${num(weight[1])} ${weight[2].toLowerCase().replace(/^lbs$/, "lb")}`;
      last.perWeight = num(weight[3]);
      if (amount && !last.price && !/\/|per/i.test(row.slice(weight.index! + weight[0].length - 4)))
        last.price = amount;
      if (!after) says(last, num(weight[1]) * num(weight[3]));
      continue;
    }
    const qty = row.match(QTY);
    if (qty && !/\p{L}{3}/u.test(row.replace(QTY, ""))) {
      // A quantity line belongs to a product near it; tidy() moves it to the one whose price it explains.
      if (last) {
        last.qty = Number(qty[1]);
        last.each = num(qty[2]);
        const rest = row.slice(qty[0].length).match(MONEY_END);
        if (rest && !last.price) last.price = num(rest[2]);
        if (!after) says(last, last.qty * last.each);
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
    const add = (from: string, price: number) => {
      const code = from.match(CODE)?.[1] ?? "",
        words = from
          .replace(CODE, " ")
          .replace(/^\s*[A-Z\d]*\d{4}[A-Z\d]*\s+(?=\S)/, " ")
          .replace(/\s+/g, " ")
          .trim(); // a number read with a letter in it goes too
      list.push({
        text: words.slice(0, 80),
        name: "",
        match: "",
        price,
        qty: 1,
        each: 0,
        discount: 0,
        size: sizeOf(words),
        weight: "",
        perWeight: 0,
        code,
        fee: FEE.test(words),
      });
      seenProduct = true;
      pendingText = "";
    };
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
      (seenProduct || !/https?:|www\.|\bST(?:ORE)?\b|#/i.test(row)) &&
      !after
    ) {
      add(row, 0);
      continue;
    }
    // A row with words and no price: a name whose price is on the next row, or a header.
    pendingText = /\p{L}{2}/u.test(row) && seenProduct ? row : "";
  }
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
    .filter(l => l.text.trim())
    .map(l => ({
      ...l,
      cx: (l.box[0] + l.box[2]) / 2,
      cy: (l.box[1] + l.box[3]) / 2,
      h: Math.max(1, l.box[3] - l.box[1]),
      money: MONEY_END.test(l.text.trim()) && !/\p{L}{3}/u.test(l.text) && (l.box[0] + l.box[2]) / 2 > ocr.width * 0.5,
    }));
  if (!boxes.length)
    return { store: "", date: "", subtotal: 0, tax: 0, taxed: usual, rounding: 0, total: 0, lines: [], rows: [] };
  const h = median(boxes.map(b => b.h)),
    seen = new Set<string>();
  let best: (RawReceipt & { proof: Proof }) | null = null,
    bestScore = -Infinity;
  for (const lie of LIES) {
    const rows = rowsAs(boxes, h, Math.max(1, ocr.height), lie),
      key = rows.join("\n");
    if (seen.has(key)) continue;
    seen.add(key);
    const r = parseRows(rows, stores, digits, usual),
      p = r.proof,
      sum = sumOf(r.lines),
      paid = cents(r.total) - cents(p.rounding),
      added = r.taxed === "added" ? cents(r.tax) : 0;
    const score =
      (r.lines.length && r.subtotal && Math.abs(sum - cents(r.subtotal)) <= 2 ? 20 : 0) +
      (r.lines.length && !r.subtotal && r.total && near(sum + added, paid) ? 12 : 0) +
      (r.subtotal && r.total && near(cents(r.subtotal) + added, paid) ? 5 : 0) +
      (r.subtotal ? 2 : 0) +
      3 * p.agree -
      3 * p.differ -
      2 * p.lone -
      2 * p.unpriced -
      8 * Math.abs(lie.slope) -
      8 * Math.abs(lie.twist) -
      Math.abs(lie.shift);
    if (score > bestScore) {
      best = r;
      bestScore = score;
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

const words = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
/** A receipt token is a word or its abbreviation: the same first letter, its letters in order, and long enough. */
function abbreviates(token: string, word: string): boolean {
  if (token === word) return true;
  if (word.endsWith("S") && token === word.slice(0, -1)) return true;
  if (token.endsWith("S") && token.slice(0, -1) === word) return true;
  if (token.length < 3 || token[0] !== word[0] || token.length < word.length * 0.4 || token.length > word.length)
    return false;
  // Abbreviations drop vowels ("MLK", "CHKN"). One that keeps a vowel is the word's own beginning up to there: "CARS"
  // is no "crackers".
  const v = token.slice(1).search(/[AEIOU]/) + 1;
  if (v && token.slice(0, v + 1) !== word.slice(0, v + 1)) return false;
  let i = 0;
  for (const c of word) if (c === token[i]) i++;
  return i === token.length;
}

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

const NOISE = /^(?:\d+\p{L}{0,3}|\p{L}{1,2}|GAL|PCS?|PKG?|EACH|LBS?|OZ|DOZ|LRG|SML|MED|REG|ORG(?:ANIC)?)$/u;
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

/** Household items most like a line, for the text model to pick from: any word in common or abbreviated. */
export function candidates(text: string, known: string[], n = 6): string[] {
  const toks = words(text);
  const scored = known
    .map(name => {
      const ws = words(name);
      const hit = ws.filter(w => toks.some(t => abbreviates(t, w) || (t.length >= 3 && w.startsWith(t)))).length;
      return { name, s: ws.length ? hit / ws.length : 0 };
    })
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, n).map(x => x.name);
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
