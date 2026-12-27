// Reading a paper receipt photo with the server's own model (Qwen3.6 with its vision part, on 127.0.0.1:8791). The
// photo goes only to that model, in memory, and is never written anywhere. The model is told the household's item names
// and stores, so it can match a receipt's abbreviations ("GV WHL MLK GAL") to them. Its answer is held to a JSON
// schema.
//
// The model copies what is printed; this code does the arithmetic. Models read print well and attach side lines ("2 @
// 1.24", "COUPON 1.00-") to the wrong product now and then, so a quantity line is checked against the price it should
// explain and moved to the product it does explain.

// The OCR path (below) comes first; readReceipt is its fallback.
import { oneEach, type Ocr, type RawReceipt, type Receipt } from "../shared/receipt-ocr.ts";
import { monthFirst } from "../shared/money.ts";
import { composeReceipt, currencyOf, readRows, tidy, type Taught } from "../shared/receipt-names.ts";
import { inScript } from "../shared/ocr-steps.ts";
import { SCRIPTS, type Script } from "../shared/reader-files.ts";
import { LLM, LLM_MODEL, OCR } from "./settings.ts";
export { tidy };

const SCHEMA = {
  type: "object",
  properties: {
    transcript: { type: "string" },
    store: { type: "string" },
    date: { type: "string" },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          name: { type: "string" },
          match: { type: "string" },
          price: { type: "number" },
          qty: { type: "number" },
          each: { type: "number" },
          discount: { type: "number" },
          size: { type: "string" },
          weight: { type: "string" },
          perWeight: { type: "number" },
          code: { type: "string" },
        },
        required: ["text", "name", "match", "price", "qty", "each", "discount", "size", "weight", "perWeight", "code"],
      },
    },
    subtotal: { type: "number" },
    total: { type: "number" },
  },
  required: ["transcript", "store", "date", "lines", "subtotal", "total"],
};

const PROMPT = (
  items: string[],
  stores: string[],
  currency: string,
) => `This is a photo of a shopping receipt. It may be in any language. Amounts are in its own currency: 3,49 is 3.49.

First, in transcript, copy every line of the receipt from top to bottom exactly as printed, one per line, missing none.
Then list every purchased product in lines, in receipt order, including the first one. Copy numbers exactly as printed.

For each product give:
- text: the product's line as printed, short.
- name: a plain product name a person would write on a shopping list ("Whole milk", "Bananas", "Paper towels").
- match: the one name from KNOWN ITEMS that is the same product, copied exactly, or "" when none is.
- price: the dollar amount printed at the right end of the product's own line.
- qty and each: from a quantity line like "2 @ 1.24" (qty 2, each 1.24) next to the product, else qty 1 and each 0.
- discount: the amount of a coupon or discount line printed for this product ("COUPON ... 1.00-" is 1.00), else 0.
- size: the package size the line shows or the product is known by ("64 oz", "1 gal", "12 ct", "2.5 lb"), else "".
- code: the product number printed on the product's line (the barcode digits, like 007874235186, or a produce code
  like 4011), copied exactly, else "".
- weight and perWeight: for food sold by weight, from a line like "2.31 lb @ 0.58 /lb" (weight "2.31 lb", perWeight 0.58),
  else "" and 0.

Do not list subtotal, tax, total, payment, change, loyalty, or coupon lines as products.
store: the store's name as printed. date: the purchase date as YYYY-MM-DD, or "" if unreadable.${monthFirst(currency) ? "" : " Dates are printed day first: 03/04/26 is 2026-04-03."}
subtotal: the subtotal before tax in dollars, or 0. total: the receipt's total in dollars, or 0.
Use only what the photo shows. If a number is unreadable, use 0.

KNOWN ITEMS: ${items.length ? items.map(n => JSON.stringify(n)).join(", ") : "(none)"}
THE HOUSEHOLD'S STORES: ${stores.map(n => JSON.stringify(n)).join(", ")}`;

/**
 * Read a receipt. image is the JPEG's bytes; items and stores are names the model may match to. Returns { store, date,
 * subtotal, total, sum, adds, lines: [{ text, name, match, qty, total, each, size, weight, code }] }: money in cents
 * (-1 unknown), total what was paid for the line, each the price of one (or per pound when weighed), a match only when
 * it is one of the given items, and adds false when the lines do not add up to the subtotal.
 */
// A long receipt is over 3,000 tokens of answer at about 19 a second, after about 85 seconds reading the photo (two cut
// off at 240 s). The phone waits 6 minutes, so the reader gets 5.5.
export async function readReceipt(
  image: Uint8Array,
  items: string[],
  stores: string[],
  { timeoutMs = 330000, currency = "USD", money = new Map<string, string>() } = {},
): Promise<Receipt> {
  const r = await fetch(LLM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: LLM_MODEL,
      temperature: 0,
      max_tokens: 4096,
      response_format: { type: "json_schema", json_schema: { name: "receipt", schema: SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${Buffer.from(image).toString("base64")}` },
            },
            { type: "text", text: PROMPT(items, stores, currency) },
          ],
        },
      ],
    }),
  });
  if (!r.ok) throw new Error(`the reader answered ${r.status}`);
  const body = await r.json();
  let out;
  try {
    out = JSON.parse(body.choices?.[0]?.message?.content ?? "");
  } catch {
    throw new Error("the reader's answer was not readable");
  }
  return tidy(out, items, currencyOf(String(out?.store ?? ""), money) ?? currency);
}

// ---- reading from OCR text (DESIGN.md, Receipts)
// The OCR service (ocr/server.py) finds the text in a second or two. The rows are read by their shape in
// shared/receipt-ocr.ts, and each line is named from what the household already knows: its receipt dictionary, the
// barcode numbers its receipts saved on store offers, its item names. The vision model is the fallback (readReceipt above).

/**
 * The OCR service's text boxes for a photo, or null when it is not running or can't read it. script: one the sender
 * reads that has a reader of its own. It is used if the receipt turns out to be in it.
 */
export async function ocrPhoto(
  image: Uint8Array,
  { timeoutMs = 30000, script = null as Script | null } = {},
): Promise<Ocr | null> {
  const own = script && (await boxesFrom(`${OCR}?script=${SCRIPTS[script]}`, image, timeoutMs)),
    lines = own ? own.lines.map(l => l.text) : [];
  if (script && inScript(script, lines)) return own;
  return boxesFrom(OCR, image, timeoutMs);
}
async function boxesFrom(url: string, image: Uint8Array, timeoutMs: number): Promise<Ocr | null> {
  if (!OCR) return null;
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "image/jpeg" },
    body: image,
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);
  if (!r?.ok) return null;
  const out = await r.json().catch(() => null);
  return out && Array.isArray(out.lines) ? out : null;
}

/**
 * A receipt from OCR text (shared/receipt-names.ts puts it together, here and on the phone). known: the household's
 * item names; names: its receipt dictionary (textKey to item); codes: product number to item name (codesOf). null when
 * the photo gave no products. sure is false when the sums do not agree.
 */
export function readReceiptOcr(
  ocr: Ocr,
  known: string[],
  {
    stores = [],
    currency: home = "USD",
    money,
    ...taught
  }: Omit<Taught, "known"> & {
    /** Stores whose prices are in another. */ money?: Map<string, string>;
    stores?: string[];
  } = {},
): { receipt: Receipt; sure: boolean } | null {
  const { raw, currency } = readRows(ocr, { stores, currency: home, money });
  if (!raw.lines.length) return null;
  const receipt = composeReceipt(raw, { ...taught, known, currency });
  return {
    receipt,
    sure: receipt.lines.length > 0 && receipt.adds && (receipt.subtotal > 0 || receipt.total > 0),
  };
}
/** A photo's rows, for a phone that puts the receipt together itself. */
export async function readPhotoRows(
  image: Uint8Array,
  { stores, currency, money, script }: HouseholdNames,
): Promise<{ read: { raw: RawReceipt; currency: string } | null; how: string }> {
  const t0 = Date.now(),
    ocr = await ocrPhoto(image, { script }),
    read = ocr && readRows(ocr, { stores, currency, money });
  return {
    read: read?.raw.lines.length ? read : null,
    how: `receipt rows by ocr in ${Date.now() - t0} ms, ${read?.raw.lines.length ?? 0} lines`,
  };
}
/**
 * What a household calls things: its item names, its stores, product numbers to items (codesOf), and its receipts' printed words
 * to items.
 */
export type HouseholdNames = {
  names: string[];
  stores: string[];
  codes: Map<string, string>;
  printed: Map<string, string>;
  /** Other names, in lower case, to the item each is for. */ also?: Map<string, string>;
  /** What its receipts are in. */ currency?: string;
  /** Its stores with prices in another currency, by name. */ money?: Map<string, string>;
  /** What whoever sent it reads, by the languages their browser asks for. */ script?: Script | null;
};

/**
 * A receipt photo, read: by OCR in a second or two, or by the picture model when OCR is down or found no products. That
 * takes minutes, and on lines OCR had read it did no better. Sums that do not agree are said on the phone, where every
 * line can be put right. how is for the log: times and counts, nothing a receipt says.
 */
export async function readReceiptPhoto(
  image: Uint8Array,
  { names, printed, script, ...household }: HouseholdNames,
): Promise<{ receipt: Receipt; how: string }> {
  const t0 = Date.now(),
    ocr = await ocrPhoto(image, { script }),
    read = ocr && readReceiptOcr(ocr, names, { ...household, names: printed });
  if (read)
    return {
      receipt: read.receipt,
      how: `receipt by ocr in ${Date.now() - t0} ms, ${read.receipt.lines.length} lines, sums ${read.sure ? "agree" : "differ"}`,
    };
  const receipt = await readReceipt(image, names, household.stores, household);
  oneEach(receipt.lines);
  return {
    receipt,
    how: `receipt by vision in ${Date.now() - t0} ms${ocr ? " (ocr found no products)" : " (no ocr)"}`,
  };
}
