// The times in a recipe's directions: "simmer for 20 minutes". A tap on one starts a timer (web/src/timers.ts).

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
  WORD = Object.keys(WORDS)
    .sort((a, b) => b.length - a.length)
    .join("|"),
  // 1 1/2, 1½, 1/2, ½, 1.5, 20, twenty, one and a half
  NUMBER = `(?:\\d+\\s+\\d/\\d|\\d+\\s?${SIGN}|\\d/\\d|${SIGN}|\\d+(?:[.,]\\d)?|(?:${WORD})(?:\\s+and\\s+a\\s+half)?)`,
  DASH = "[-\u2010\u2011\u2013\u2014]",
  // "8 to 10 minutes", "a 10- to 15-minute rest"
  AMOUNT = `(${NUMBER})(?:${DASH}?\\s*(?:${DASH}|to|or)\\s*${NUMBER})?`,
  UNIT = "(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b\\.?",
  ONE = `${AMOUNT}(?:\\s+(?:more|additional|extra))?\\s*${DASH}?\\s*${UNIT}`,
  HALF = "(half\\s+an?\\s+hour|half[-\\s]hour|quarter\\s+of\\s+an\\s+hour)",
  SHORT = "(\\d+)\\s?h(?:\\s?(\\d{1,2})(?:\\s?m(?:in)?)?)?\\b"; // 1h, 1h30, 1h 30m
const TIME = new RegExp(`(?<![\\p{L}\\d/.,])(?:${ONE}|${HALF}|${SHORT})`, "giu"),
  // What goes on after it: "1 hour and 15 minutes", "an hour and a half"
  ON = new RegExp(`^(?:,?\\s*(?:and\\s+|&\\s*)?${ONE}|\\s+and\\s+a\\s+(half|quarter)\\b)`, "iu");

function valueOf(s: string): number {
  const t = s.toLowerCase().trim(),
    half = /\s+and\s+a\s+half$/.test(t) ? 0.5 : 0,
    word = WORDS[t.replace(/\s+and\s+a\s+half$/, "")];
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
const unitOf = (s: string) => s[0]!.toLowerCase() as keyof typeof UNIT_S;
/** "a second" is mostly the next one: "a second layer". */
const isNone = (amount: string, unit: string) => unitOf(unit) === "s" && /^(?:an?|one)$/i.test(amount);

export type Time = { /** Where it is in the text. */ at: number; end: number; ms: number };

/** The times in a text, in order. Of "8 to 10 minutes" it is the 8: then it is time to look. */
export function timesIn(text: string): Time[] {
  const found: Time[] = [];
  TIME.lastIndex = 0;
  for (let m; (m = TIME.exec(text));) {
    const [whole, amount, unit, half, h, min] = m;
    let s = 0,
      end = m.index + whole.length;
    if (half) s = /^q/i.test(half) ? 900 : 1800;
    else if (h) s = Number(h) * 3600 + Number(min ?? 0) * 60;
    else if (!isNone(amount!, unit!)) {
      let last = unitOf(unit!);
      s = valueOf(amount!) * UNIT_S[last];
      for (let on; (on = ON.exec(text.slice(end)));) {
        const part = on[3];
        if (part) {
          if (last !== "h") break;
          s += part.toLowerCase() === "half" ? 1800 : 900;
          end += on[0].length;
          break;
        }
        if (UNIT_S[unitOf(on[2]!)] >= UNIT_S[last]) break;
        last = unitOf(on[2]!);
        s += valueOf(on[1]!) * UNIT_S[last];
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

const SMALL =
  /^(?:for|about|around|another|approximately|roughly|an?|the|until|or|up|to|at|least|in|only|just|then|and|after|over|within|every|further|exactly|under|more)$/i;

/** What a timer is for, in the recipe's own words up to the time: "Simmer for 20 minutes". */
export function aboutTime(text: string, t: Time): string {
  const before = text.slice(0, t.at),
    starts = [0, ...[...before.matchAll(/[.!?;:,]\s+|\s(?:and|then)\s+/gi)].map(m => m.index + m[0].length)];
  // From the nearest break that has something to say before the time.
  const from = starts.reverse().find(
    i =>
      i === 0 ||
      before
        .slice(i)
        .split(/\s+/)
        .some(w => w && !SMALL.test(w.replace(/\P{L}/gu, ""))),
  )!;
  const said = text
    .slice(from, t.end)
    .trim()
    .replace(/^(?:(?:and|then)\s+)+/i, "");
  return said.charAt(0).toUpperCase() + said.slice(1);
}
