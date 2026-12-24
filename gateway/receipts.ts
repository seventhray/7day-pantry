// Reading a paper receipt photo with the server's own model (Qwen3.6 with its vision part, on 127.0.0.1:8791). The
// photo goes only to that model, in memory, and is never written anywhere. The model is told the household's item names
// and stores, so it can match a receipt's abbreviations ("GV WHL MLK GAL") to them. Its answer is held to a JSON
// schema.
//
// The model copies what is printed; this code does the arithmetic. Models read print well and attach side lines ("2 @
// 1.24", "COUPON 1.00-") to the wrong product now and then, so a quantity line is checked against the price it should
// explain and moved to the product it does explain.

// The OCR path (below) comes first; readReceipt is its fallback.
import { textKey, oneEach, type Ocr, type RawReceipt, type Receipt } from "../shared/receipt-ocr.ts";
import {
  clean,
  shortList,
  composeReceipt,
  currencyOf,
  readRows,
  tidy,
  toldOf,
  type Said,
} from "../shared/receipt-names.ts";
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
store: the store's name as printed. date: the purchase date as YYYY-MM-DD, or "" if unreadable.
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
            { type: "text", text: PROMPT(items, stores) },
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
// barcode numbers its receipts saved on store offers, its item names. Only lines still unnamed go to the text model,
// with a few likely item names each, so its prompt stays short. The vision model is the fallback (readReceipt above).

/**
 * What a receipt line is: the product in plain words, and which of the household's items it is, "" for none. null when
 * the model can't answer.
 *
 * One line is asked at a time, and the product named before its item. Asked for many at once, in numbers or yes and no,
 * the model lost its place or fell into a rut: zucchini came back as carrots, and a run of right matches as all no.
 * This way it had no wrong match in 44 lines made of near misses. The list goes first and is the same each time, so the
 * model keeps it loaded, and a line takes it under a second.
 */
export type Identify = (text: string, known: string[]) => Promise<{ name: string; item: string } | null>;
export const identify: Identify = async (text, known) => {
  if (!LLM) return null;
  const r = await fetch(LLM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      model: LLM_MODEL,
      temperature: 0,
      max_tokens: 40,
      stop: ["\n"],
      cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        {
          role: "system",
          content: `A family's shopping list items:
${known.map(k => `- ${k}`).join("\n")}

You get one line from a store receipt, abbreviated as printed. Say in full what product it is, then which item on the list is that very product. Brand, size, variety and cut may differ. A different vegetable, fruit, meat, cheese, drink or household product is not it: zucchini is not cucumbers, turkey is not beef, almond milk is not milk. Most lines are none.
Answer with one line and nothing else: the product written out in full, in the receipt's language, then " = ", then the list item copied exactly, or none.
Example: CRM CHS 8OZ gives Cream cheese = none`,
        },
        { role: "user", content: text },
      ],
    }),
  }).catch(() => null);
  if (!r?.ok) return null;
  const said = String((await r.json().catch(() => null))?.choices?.[0]?.message?.content ?? ""),
    at = said.lastIndexOf(" = ");
  if (!said.trim()) return null;
  const item =
    at < 0
      ? ""
      : said
          .slice(at + 3)
          .trim()
          .toLowerCase();
  return { name: clean(at < 0 ? said : said.slice(0, at), 60), item: known.find(k => k.toLowerCase() === item) ?? "" };
};
/** The OCR service's text boxes for a photo, or null when it is not running or can't read it. */
export async function ocrPhoto(image: Uint8Array, { timeoutMs = 30000 } = {}): Promise<Ocr | null> {
  if (!OCR) return null;
  const r = await fetch(OCR, {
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
 * item names; names: its receipt dictionary (textKey to item); codes: barcode number to item name. onPart gets the
 * receipt as soon as its lines are read, named by what the household has taught and else by their own words, and again
 * after each line the text model has identified. null when the photo gave no products. sure is false when the sums do
 * not agree; named counts the lines the model identified.
 */
type OcrOptions = {
  currency?: string;
  /** Stores whose prices are in another. */ money?: Map<string, string>;
  stores?: string[];
  names?: Map<string, string>;
  codes?: Map<string, string>;
  also?: Map<string, string>;
  what?: Identify;
  onPart?: (r: Receipt) => void;
};
export async function readReceiptOcr(
  ocr: Ocr,
  known: string[],
  {
    names = new Map(),
    codes = new Map(),
    also = new Map(),
    stores = [],
    what = identify,
    currency: home = "USD",
    money,
    onPart,
  }: OcrOptions = {},
): Promise<{ receipt: Receipt; sure: boolean; named: number } | null> {
  const { raw, currency } = readRows(ocr, { stores, currency: home, money });
  if (!raw.lines.length) return null;
  const said = new Map<string, Said>(),
    now = () => composeReceipt(raw, { known, names, codes, also, currency }, said),
    first = now();
  onPart?.(first.receipt);
  const named = await nameLines(first.open, known, said, { what, onPart: () => onPart?.(now().receipt) });
  const { receipt } = now();
  return {
    receipt,
    sure: receipt.lines.length > 0 && receipt.adds && (receipt.subtotal > 0 || receipt.total > 0),
    named,
  };
}
/** A photo's rows, for a phone that puts the receipt together itself. */
export async function readPhotoRows(
  image: Uint8Array,
  { stores, currency, money }: HouseholdNames,
): Promise<{ read: { raw: RawReceipt; currency: string } | null; how: string }> {
  const t0 = Date.now(),
    ocr = await ocrPhoto(image),
    read = ocr && readRows(ocr, { stores, currency, money });
  return {
    read: read?.raw.lines.length ? read : null,
    how: `receipt rows by ocr in ${Date.now() - t0} ms, ${read?.raw.lines.length ?? 0} lines`,
  };
}
/** Ask the text model what lines are, one at a time, into said. How many it answered. */
async function nameLines(
  open: { text: string }[],
  known: string[],
  said: Map<string, Said>,
  { what, onPart }: { what: Identify; onPart: () => void },
): Promise<number> {
  let named = 0,
    silent = 0;
  const list = shortList(
    open.map(l => l.text),
    known,
  );
  for (const l of open) {
    const k = textKey(l.text);
    if (said.has(k)) {
      named++;
      continue;
    }
    const got = await what(l.text, list);
    if (!got) {
      if (++silent >= 2) break;
      continue;
    } // the model is down: the lines keep their own words
    said.set(k, got);
    named++;
    onPart();
  }
  return named;
}
/**
 * What lines a phone read by itself are: its words and barcode numbers come, never the photo or a price. What the
 * household has taught first.
 */
export async function readNames(
  lines: { text: string; code: string }[],
  { names: known, codes, printed }: HouseholdNames,
  onPart?: (names: Record<string, Said>) => void,
  what: Identify = identify,
): Promise<{ names: Record<string, Said>; how: string }> {
  const t0 = Date.now(),
    said = new Map<string, Said>(),
    open: { text: string }[] = [],
    now = () => Object.fromEntries(said);
  for (const l of lines) {
    const told = toldOf(l, { names: printed, codes });
    if (told) said.set(textKey(l.text), { name: told, item: told, taught: true });
    else open.push(l);
  }
  if (said.size) onPart?.(now());
  const named = await nameLines(open, known, said, { what, onPart: () => onPart?.(now()) });
  return {
    names: now(),
    how: `names for a receipt read on a phone in ${Date.now() - t0} ms, ${lines.length} lines asked, ${lines.length - open.length} known here, ${named} identified by the text model`,
  };
}

/**
 * What a household calls things: its item names, its stores, barcode numbers to items, and its receipts' printed words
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
};

/**
 * A receipt photo, read. OCR first: the lines are there in a second or two (onPart), and the text model says what each
 * is. The picture model only when OCR is down or found no products: it takes minutes, and on lines OCR had read it did
 * no better. Sums that do not agree are said on the phone, where every line can be put right. how is for the log: times
 * and counts, nothing a receipt says.
 */
export async function readReceiptPhoto(
  image: Uint8Array,
  { names, stores, codes, printed, also, currency, money }: HouseholdNames,
  onPart?: (r: Receipt) => void,
): Promise<{ receipt: Receipt; how: string }> {
  const t0 = Date.now();
  let first = 0;
  const ocr = await ocrPhoto(image);
  const read =
    ocr &&
    (await readReceiptOcr(ocr, names, {
      names: printed,
      codes,
      also,
      stores,
      currency,
      money,
      onPart: r => {
        first ||= Date.now() - t0;
        onPart?.(r);
      },
    }));
  if (read)
    return {
      receipt: read.receipt,
      how: `receipt by ocr in ${Date.now() - t0} ms${first ? ` (lines in ${first} ms)` : ""}, ${read.receipt.lines.length} lines, ${read.named} identified by the text model, sums ${read.sure ? "agree" : "differ"}`,
    };
  const receipt = await readReceipt(image, names, stores, { currency, money });
  oneEach(receipt.lines);
  return {
    receipt,
    how: `receipt by vision in ${Date.now() - t0} ms${ocr ? " (ocr found no products)" : " (no ocr)"}`,
  };
}
