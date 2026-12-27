/**
 * The shared list of receipt names: what people corrected a line of a receipt to, for every household on this server.
 * One line printed can have several meanings, each with how many devices gave it.
 *
 * A device sends the printed words, the product number, the store if it is a known chain, and the name; and a mark that
 * is different for every line, so that one device counts once a line and no two lines can be told to be from one device.
 * It never sends who or which household. Devices fetch the whole list, so the server doesn't learn what they look up.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { abbreviates } from "./item-words.ts";
import { codeKeys } from "./receipt-names.ts";
import { textKey } from "./receipt-ocr.ts";
import { STREET, plainPrinted, plainWords, readableName } from "./receipt-words.ts";
import { chainOf } from "./known-stores.ts";

/** A line of a receipt, as sent: the chain or "", the printed words, the product number or "". */
export type Printed = { store: string; text: string; code: string };
export type Correction = Printed & { name: string; mark: string };
/** As the server hands it out: store ("" for any), printed words, product number, name, how many devices. */
export type SharedRow = [store: string, text: string, code: string, name: string, n: number];

/**
 * A name in words that are not on the list of grocery words is given to others once this many devices have sent it. So
 * are printed words that aren't the product's alone (plainPrinted): a customer's name can stand beside it.
 */
export const ENOUGH = 3;

// What could tell who someone is, or what is nobody's business: prescriptions, cards, people, long numbers, addresses.
const PRIVATE =
  /\b(?:RX|PRESCRIPTION|PHARM\w*|PATIENT|COPAY|DOCTOR|DR(?! PEPPER)|CLINIC|MEMBER\w*|ACCOUNT|ACCT|CARD|CUSTOMER|PHONE|TEL|ORDER|MR(?! CLEAN)|MRS(?! (?:DASH|BUTTER))|MS)\b/i;
// A street address, an address on the internet, and what is left of a phone number once its last digits are gone
const PLACE =
  /\b\d{1,6} (?:[NSEW] )?\p{L}{3,}(?: \p{L}{3,})? (?:ST(?! LOUIS)|STREET|AVE|AVENUE|RD|ROAD|BLVD|BOULEVARD|DRIVE|LANE|HWY|HIGHWAY|PKWY|PARKWAY|SUITE|STE|APT|COURT|CIRCLE|TERRACE|PLACE)\b|\bP ?O BOX \d|\b(?:GMAIL|YAHOO|HOTMAIL|ICLOUD|OUTLOOK|COM|WWW)\b|\b\d{3} \d{3}\b/iu;
// A state and its ZIP code
const ZIP =
  /\b(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]) \d{5}\b/;
/** Before textKey takes the numbers of four digits and more out: a house's, a ZIP code. */
const placed = (raw: string) => {
  const s = raw
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return PLACE.test(s) || ZIP.test(s) || /^\d{4}/.test(STREET.exec(s)?.[0] ?? "");
};
const plain = (s: string) =>
  !/[@\\<>{}[\]|~^`"=_]|https?:|www\.|\d[\d\s.-]{5,}\d/i.test(s) && !PRIVATE.test(s) && !PLACE.test(s);
/** Seen only in a line as it was printed: in good order, the signs that tell are gone. */
const RAW =
  /[\p{L}\d._-]@\p{L}|https?:|\p{L}\.(?:com|net|org|edu)\b|(?:\(\d{3}\)|\b\d{3}) ?[.-]? ?\d{3} ?[.-] ?\d{4}\b/iu;
const inOrder = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** A printed line in good order, or null for one that isn't sent or taken. */
export function asPrinted(v: unknown): Printed | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>,
    raw = inOrder(o["text"]),
    text = textKey(raw),
    code = inOrder(o["code"]);
  if (RAW.test(raw) || placed(raw)) return null;
  if (!/^(?:\d{4,14})?$/.test(code)) return null;
  if (text.length < 3 || text.length > 60 || !/\p{L}\p{M}*\p{L}|\p{sc=Han}/u.test(text) || !plain(text)) return null;
  return { store: chainOf(inOrder(o["store"])), text, code };
}
/** A product's name in good order, or "". */
export const asName = (v: unknown): string => {
  const name = inOrder(v);
  return name.length < 2 || name.length > 40 || !/\p{L}\p{M}*\p{L}|\p{sc=Han}/u.test(name) || !plain(name) ? "" : name;
};
/** A correction in good order, or null for one that isn't sent or taken. */
export function asCorrection(v: unknown): Correction | null {
  const line = asPrinted(v);
  if (!line) return null;
  const o = v as Record<string, unknown>,
    name = asName(o["name"]),
    mark = inOrder(o["mark"]);
  return name && /^[0-9a-f]{32}$/.test(mark) ? { ...line, name, mark } : null;
}
/** This device's mark for one line. secret: random, never sent. */
export const markFor = (secret: string, c: { store: string; text: string; code: string }) =>
  [...sha256(new TextEncoder().encode([secret, c.store, c.text, c.code].join("\n")))]
    .slice(0, 16)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");

/** The meanings of one printed line. */
export type Line = {
  store: string;
  text: string;
  code: string;
  names: {
    name: string;
    /** Of the devices that gave it. */ marks: string[];
    /** Of the last of them. */ month: string;
    /** What the server's language model made of it (gateway/names-model.ts): a product this line can be. */
    fits?: boolean;
  }[];
  /** What the model read the line as, asked by a device that couldn't: "" when it couldn't either. */
  guess?: { name: string; month: string };
};
const MAX_MARKS = 200,
  MAX_NAMES = 12;
export const lineKey = (c: { store: string; text: string; code: string }) => [c.store, c.text, c.code].join("\n");
/** Add one. A device that changes its mind takes its first answer back. */
export function add(lines: Map<string, Line>, c: Correction, month: string) {
  const k = lineKey(c),
    line: Line = lines.get(k) ?? { store: c.store, text: c.text, code: c.code, names: [] };
  for (const n of line.names) n.marks = n.marks.filter(m => m !== c.mark);
  const same = line.names.find(n => n.name.toLowerCase() === c.name.toLowerCase());
  if (same) {
    same.marks = [...same.marks, c.mark].slice(-MAX_MARKS);
    if (month > same.month) same.month = month;
  } else line.names.push({ name: c.name, marks: [c.mark], month });
  line.names = line.names
    .filter(n => n.marks.length)
    .sort((a, b) => b.marks.length - a.marks.length || (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
    .slice(0, MAX_NAMES);
  lines.set(k, line);
}
/** One name for "Peanut butter", "peanut-butter" and "PB", and for one tomato and several. */
const sameAs = (name: string) => {
  const plain = name
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return ((plain.length < 4 && readableName(plain)) || plain)
    .toLowerCase()
    .replace(/(?<=\p{L}{2}[osxh])es\b|(?<=\p{L}{2}[^s])s\b/gu, "");
};
/** The names of a line that others get to see, those that say the same together. Three devices outvote the model. */
function shown(l: Line): Line["names"][] {
  const by = new Map<string, Line["names"]>();
  for (const n of l.names) by.set(sameAs(n.name), [...(by.get(sameAs(n.name)) ?? []), n]);
  return [...by.values()].filter(ns => votes(ns) >= ENOUGH || ns.some(n => n.fits ?? plainWords(n.name)));
}
const votes = (ns: Line["names"]) => new Set(ns.flatMap(n => n.marks)).size;
/** The names of a line that others may see, the likeliest first, with how many gave each. */
export const namesOf = (l: Line): [name: string, n: number][] =>
  shown(l)
    .map((ns): [string, number] => {
      // As most write it, and in full rather than short.
      const [first] = [...ns].sort((a, b) => b.marks.length - a.marks.length || b.name.length - a.name.length);
      return [first!.name, votes(ns)];
    })
    .sort((a, b) => b[1] - a[1]);
/** Ten digits that can be a phone number: no lookup elsewhere has them either (gateway/numbers.ts). */
export const likePhone = (code: string) => /^[2-9]\d{2}[2-9]\d{6}$/.test(code);
/** What others see of the line itself: its words and number, each "" while it could tell who someone is. */
export function lineOut(l: Line, name: string): [text: string, code: string] {
  const enough = votes(l.names) >= ENOUGH;
  return [enough || plainPrinted(l.text, name) ? l.text : "", enough || !likePhone(l.code) ? l.code : ""];
}
/** What every device gets, in the order of the words: the order they came in could tell which were bought together. */
export const handedOut = (lines: Iterable<Line>): SharedRow[] =>
  [...lines]
    .flatMap(l =>
      namesOf(l).flatMap(([name, n]): SharedRow[] => {
        const [text, code] = lineOut(l, name);
        return text || code ? [[l.store, text, code, name, n]] : [];
      }),
    )
    .sort((a, b) => inWords(a.slice(0, 3), b.slice(0, 3)));
const inWords = (a: unknown[], b: unknown[]) => {
  const [x, y] = [a.join("\n"), b.join("\n")];
  return x < y ? -1 : x > y ? 1 : 0;
};
/** The same for what is kept. */
export const inOrderOfWords = <L extends Line>(lines: Iterable<L>): L[] =>
  [...lines].sort((a, b) => inWords([lineKey(a)], [lineKey(b)]));
/** The month a line was last given in. */
export const lastMonth = (l: Line) =>
  [...l.names.map(n => n.month), l.guess?.month ?? ""].reduce((a, b) => (a > b ? a : b), "");
/** Names others don't get, and what the model read, go within 12 months. */
export function forget(lines: Map<string, Line>, now: Date) {
  const before = `${now.getUTCFullYear() - 1}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  for (const [k, l] of lines) {
    // A line that others get without its words is kept like one they don't get: the words may be somebody's.
    const seen = new Set(l.text && !namesOf(l).some(([name]) => lineOut(l, name)[0]) ? [] : shown(l).flat());
    l.names = l.names.filter(n => seen.has(n) || n.month > before);
    if (l.guess && l.guess.month <= before) delete l.guess;
    if (!l.names.length && !l.guess) lines.delete(k);
  }
}

/** The list, for looking things up. */
export type Meanings = {
  /** What a line is called, the likeliest first. */
  names: (l: { text: string; code: string }, store: string) => string[];
  /** What a shortened word stands for ("KETTL"), learned from the lines that have it. "" when that isn't clear. */
  word: (short: string, store: string) => string;
};
export function meaningsOf(rows: SharedRow[]): Meanings {
  const by = new Map<string, [says: string, n: number, store: string][]>(),
    put = (k: string, says: string, r: SharedRow) => by.set(k, [...(by.get(k) ?? []), [says, r[4], r[0]]]);
  for (const r of rows) {
    if (r[2]) for (const k of codeKeys(r[2], r[0])) put(`#${k}`, r[3], r);
    if (!r[1]) continue;
    put(r[1], r[3], r);
    const long = r[3].toUpperCase().split(/[^\p{L}]+/u);
    for (const short of new Set(r[1].split(/[^\p{L}]+/u))) {
      const can = long.filter(w => w !== short && short.length > 2 && abbreviates(short, w));
      if (can.length === 1) put(`~${short}`, can[0]!.toLowerCase(), r);
    }
  }
  const tally = (keys: [key: string, times: (at: string) => number][]) => {
      const worth = new Map<string, [says: string, worth: number]>();
      for (const [k, times] of keys)
        for (const [says, n, at] of by.get(k) ?? []) {
          const low = says.toLowerCase(),
            so = worth.get(low);
          worth.set(low, [so?.[0] ?? says, (so?.[1] ?? 0) + n * times(at)]);
        }
      return [...worth.values()].sort((a, b) => b[1] - a[1]);
    },
    // The same words mean more at the same chain: BC is not Betty Crocker everywhere.
    here = (store: string) => (at: string) => (at && at === chainOf(store) ? 10 : 1);
  return {
    // A product number says more than words.
    names: (l, store) =>
      tally([
        ...(l.code ? codeKeys(l.code, chainOf(store)) : []).map((k): [string, () => number] => [`#${k}`, () => 100]),
        [textKey(l.text), here(store)],
      ]).map(([name]) => name),
    word: (short, store) => {
      const [first, second] = tally([[`~${short}`, here(store)]]);
      return first && first[1] >= 2 * (second?.[1] ?? 0) ? first[0] : "";
    },
  };
}
