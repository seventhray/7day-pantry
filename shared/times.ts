// The times in a recipe's directions: "simmer for 20 minutes". A tap on one starts a timer (web/src/timers.ts).

import { inPlainDigits } from "./signs.ts";
import { capital, UNSPACED, WORD_END } from "./letters.ts";
import { either, forSpeech, speech } from "./speech.ts";

const WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  "twenty-five": 25,
  thirty: 30,
  forty: 40,
  "forty-five": 45,
  fifty: 50,
  sixty: 60,
  ninety: 90,
};
const SIGNS: Record<string, number> = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8 };
const UNIT_S = { h: 3600, m: 60, s: 1 };
const MOST_S = 24 * 3600;

const SIGN = `[${Object.keys(SIGNS).join("")}]`,
  DASH = "[-~\u2010\u2011\u2013\u2014]",
  /** Not in the middle of a word or a number, but in a script without spaces beside any letter. */
  START = `(?:(?<=[${UNSPACED}])|(?<![\\p{L}\\d/.,]))`;
/** The patterns, in English and in the language in use. */
const patterns = forSpeech(s => {
  const own = s?.times,
    numbers = { ...WORDS, ...own?.numbers },
    WORD = Object.keys(numbers)
      .sort((a, b) => b.length - a.length)
      .join("|"),
    // 1 1/2, 1½, 1/2, ½, 1.5, 20, twenty, one and a half
    NUMBER = `(?:\\d+\\s+\\d/\\d|\\d+\\s?${SIGN}|\\d/\\d|${SIGN}|\\d+(?:[.,]\\d)?|(?:${WORD})(?:\\s+and\\s+a\\s+half)?)`,
    // "8 to 10 minutes", "a 10- to 15-minute rest"
    AMOUNT = `(${NUMBER})(?:${DASH}?\\s*(?:${DASH}|${either("to|or", own?.to)})\\s*${NUMBER})?`,
    UNIT = `(${own ? `${own.hour}|${own.minute}|${own.second}|` : ""}hours?|hrs?|minutes?|mins?|seconds?|secs?)${WORD_END}\\.?`,
    ONE = own?.unitFirst
      ? `${UNIT}\\s*${AMOUNT}`
      : `${AMOUNT}(?:\\s+(?:more|additional|extra))?\\s*${DASH}?\\s*${UNIT}`,
    HALF = `(half\\s+an?\\s+hour|half[-\\s]hour|quarter\\s+of\\s+an\\s+hour${Object.keys(own?.words ?? {})
      .map(w => `|${w}`)
      .join("")})${WORD_END}`,
    SHORT = "(\\d+)\\s?h(?:\\s?(\\d{1,2})(?:\\s?m(?:in)?)?)?\\b"; // 1h, 1h30, 1h 30m
  return {
    numbers,
    TIME: new RegExp(`${START}(?:${HALF}|${ONE}|${SHORT})`, "giu"),
    unitFirst: !!own?.unitFirst,
    // What goes on after it: "1 hour and 15 minutes", "an hour and a half"
    ON: new RegExp(
      `^(?:,?\\s*(?:(?:${either("and", own?.and)})\\s+|&\\s*)?${ONE}|\\s+and\\s+a\\s+(half|quarter)\\b${own?.half ? `|\\s*(${own.half}|${own.quarter || "(?!)"})${WORD_END}` : ""})`,
      "iu",
    ),
    unitOf: (u: string): keyof typeof UNIT_S =>
      own && new RegExp(`^(?:${own.hour})$`, "iu").test(u)
        ? "h"
        : own && new RegExp(`^(?:${own.minute})$`, "iu").test(u)
          ? "m"
          : own && new RegExp(`^(?:${own.second})$`, "iu").test(u)
            ? "s"
            : (u[0]!.toLowerCase() as keyof typeof UNIT_S),
    /** "media hora", in seconds. */
    whole: (said: string) => {
      for (const [p, minutes] of Object.entries(own?.words ?? {}))
        if (new RegExp(`^(?:${p})$`, "iu").test(said)) return minutes * 60;
      return /^q/i.test(said) ? 900 : 1800;
    },
    isHalf: (said: string) =>
      said.toLowerCase() === "half" || (!!own?.half && new RegExp(`^(?:${own.half})$`, "iu").test(said)),
  };
});

function valueOf(s: string): number {
  const t = s.toLowerCase().trim(),
    half = /\s+and\s+a\s+half$/.test(t) ? 0.5 : 0,
    word = patterns().numbers[t.replace(/\s+and\s+a\s+half$/, "")];
  if (word) return word + half;
  let n = 0;
  for (const part of t
    .replace(new RegExp(`(${SIGN})`, "u"), " $1")
    .trim()
    .split(/\s+/)) {
    const [a, b] = part.split("/");
    n += SIGNS[part] ?? (b ? Number(a) / Number(b) : Number(part.replace(",", ".")));
  }
  return Number.isFinite(n) ? n : 0;
}
/** "a second" is mostly the next one: "a second layer". */
const isNone = (amount: string, unit: "h" | "m" | "s") =>
  unit === "s" && (/^(?:an?|one)$/i.test(amount) || speech?.times.numbers[amount.toLowerCase()] === 1);

export type Time = { /** Where it is in the text. */ at: number; end: number; ms: number };

/** The times in a text, in order. Of "8 to 10 minutes" it is the 8: then it is time to look. */
export function timesIn(line: string): Time[] {
  const text = inPlainDigits(line),
    found: Time[] = [];
  const { TIME, ON, unitFirst, unitOf, whole: wholeTime, isHalf } = patterns(),
    inOrder = (a?: string, b?: string) => (unitFirst ? [b, a] : [a, b]) as [string, string];
  TIME.lastIndex = 0;
  for (let m; (m = TIME.exec(text));) {
    const [whole, half, one, two, h, min] = m,
      [amount, unit] = inOrder(one, two);
    let s = 0,
      end = m.index + whole.length;
    if (half) s = wholeTime(half);
    else if (h) s = Number(h) * 3600 + Number(min ?? 0) * 60;
    else if (!isNone(amount, unitOf(unit))) {
      let last = unitOf(unit);
      s = valueOf(amount) * UNIT_S[last];
      for (let on; (on = ON.exec(text.slice(end)));) {
        const part = on[3] ?? on[4];
        if (part) {
          if (last !== "h") break;
          s += isHalf(part) ? 1800 : 900;
          end += on[0].length;
          break;
        }
        const [n, u] = inOrder(on[1], on[2]);
        if (UNIT_S[unitOf(u)] >= UNIT_S[last]) break;
        last = unitOf(u);
        s += valueOf(n) * UNIT_S[last];
        end += on[0].length;
      }
    }
    // The point of "min." is the sentence's own when it ends there.
    if (text[end - 1] === "." && !/^\s+[\p{Ll}\d(]/u.test(text.slice(end))) end--;
    if (s >= 1 && s <= MOST_S) found.push({ at: m.index, end, ms: Math.round(s) * 1000 });
    TIME.lastIndex = Math.max(end, m.index + 1);
  }
  return found;
}

/** Where a thought ends: a mark, or "and". */
const BREAK = forSpeech(
  s =>
    new RegExp(
      String.raw`[.!?;:,،؛؟।۔።]\s+|[。！？；：，、]\s*|\s(?:and|then${s?.times.and ? `|${s.times.and}` : ""})\s+`,
      "giu",
    ),
);
const SMALL =
  /^(?:for|about|around|another|approximately|roughly|an?|the|until|or|up|to|at|least|in|only|just|then|and|after|over|within|every|further|exactly|under|more)$/i;

/** What a timer is for, in the recipe's own words up to the time: "Simmer for 20 minutes". */
export function aboutTime(text: string, t: Time): string {
  const before = text.slice(0, t.at),
    starts = [0, ...[...before.matchAll(BREAK())].map(m => m.index + m[0].length)];
  // From the nearest break that has something to say before the time.
  const from = starts.reverse().find(
    i =>
      i === 0 ||
      before
        .slice(i)
        .split(/\s+/)
        .some(w => w && !SMALL.test(w.replace(/\P{L}/gu, ""))),
  )!;
  // German says what is done after the time: "20 Minuten köcheln lassen".
  const verb =
    speech?.head === "last" && !/\p{L}/u.test(text.slice(from, t.at).replace(/\p{L}+/gu, w => (w.length < 6 ? "" : w)))
      ? (text.slice(t.end).match(/^[^.!?;:,،؛؟।。！？；：，、\n]{0,40}(?=[.!?;:,،؛؟।。！？；：，、\n]|$)/)?.[0] ?? "")
      : "";
  const said = text
    .slice(from, t.end + verb.length)
    .trim()
    .replace(/^(?:(?:and|then)\s+)+/i, "");
  return capital(said);
}
