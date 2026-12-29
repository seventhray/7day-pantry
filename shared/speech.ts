// What the app knows of a language besides its texts: how people write amounts, where food is in the store, and what a
// recipe's lines and times say. English is built into the files that read these. Another language's comes with its
// texts (web/src/languages/) and is read beside the English. Patterns are regular expressions, in lower case.
//
// Only a device has a language. The household's rules (home.ts) never read any of this: they give the same answer on
// every device, whatever its language.
import { plainDigits } from "./digits.ts";
import { folded, headByScript, saysFirst, speakIn, tongueIs, UNSPACED, WORD_END } from "./letters.ts";
import { inPlainDigits } from "./signs.ts";

export type Speech = {
  /**
   * The app's own units: how one is written, how more are, then other ways people write it. With other than two forms
   * for a number (forms), those come first, in the order of the language's file: "бутылка", "бутылки", "бутылок".
   */
  units: Record<string, readonly string[]>;
  /**
   * Amounts in words, where people write them so: "അര കിലോ" is ½ kg. Patterns, with the figure, which may not be longer
   * than the word. A whole number counts at the start and the end of a line, a part only before a unit.
   */
  amounts?: Record<string, string>;
  /** Units the app doesn't have, as so many of one it has: 1 dag is 10 g. Patterns. */
  measures?: Record<string, readonly [number, string]>;
  /** How many forms a number has, where it isn't two: Plural-Forms in the language's file. */
  forms?: number;
  /** Which word of a name says what the thing is: "zumo de naranja" is a juice by its first, "Apfelsaft" by its last. */
  head: "first" | "last";
  /** Words are joined into one: "saft" is in "Apfelsaft". */
  joined?: true;
  /** A name has another ending after an amount: "2 kg ziemniaków" is of "ziemniaki". It is put back as it stands below. */
  cases?: true;
  /**
   * Marks make another word: "bò" is beef and "bơ" butter. A name counts for a section with its marks, or all without
   * ("thit bo"), as typed on a keyboard that has none.
   */
  tones?: true;
  /** What may stand before a word below without a space, and after it, for sections. As patterns: "ال", "лар|дар". */
  before?: string;
  after?: string;
  /** The section a word belongs in, for names the household hasn't moved yet. Words with commas between. */
  sections: Record<string, string>;
  /** The same for words that decide it wherever they stand: "congelado". As a pattern. */
  anywhere: Record<string, string>;
  /** Where a name begins to say more: "Schokolade mit Mandeln" is chocolate. As a pattern. */
  until?: string;
  /** Endings that go, so that one and many are the same word. */
  ends: readonly (readonly [from: string, to: string])[];
  recipe: {
    /** Units in recipes, by their English names (amountOf in purchase.ts). */ units: Record<string, string>;
    /** "about 2 cups". */ about: string;
    /** Between the unit and the name: "2 tazas de harina". */ of: string;
    /** "small", "large". */ size: string;
    /** What is done to it, before the name: "chopped". */ prep: string;
    /** The same, after the name: "ajo picado". */ prepAfter: string;
    /** What it is like: "fresh", "boneless". */ kind: string;
    /** What the cook needs to know and the shopper doesn't: "to taste". */ aside: string;
    /** An amount without a unit may come last: "玉ねぎ 2". One with a unit may in every language. */ amountLast?: true;
    /** The unit comes before the number: "大さじ2", "vikombe 2". */ unitFirst?: true;
    /** What every kitchen has: "water". */ pantry: string;
    /** "For the sauce". */ heading: string;
  };
  /** What the parts of a recipe are called where it is written out, to find them in a pasted text. As patterns. */
  page?: {
    ingredients: string;
    steps: string;
    notes: string;
    /** "Serves 4", "Makes". */ serves: string;
    /** "Prep time", "From", and what else stands at the top and is not the name. */ top?: string;
    source?: string;
    categories?: string;
  };
  /** The columns of a list saved as a table. As patterns. */
  columns?: { item: string; qty: string; unit: string; note: string; done: string };
  times: {
    hour: string;
    minute: string;
    second: string;
    /** "8 to 10". */ to: string;
    /** "1 hour and 15 minutes". */ and: string;
    /** The unit comes before the number: "dakika 20". */ unitFirst?: true;
    /** "1 hour and a half", "and a quarter". */ half: string;
    quarter: string;
    /** Numbers in words. */ numbers: Record<string, number>;
    /** Whole times in words, in minutes: "media hora" is 30. As patterns. */ words: Record<string, number>;
  };
};

const english = (n: number): number => (n === 1 ? 0 : 1);
let form = english;
/** The language in use, or null in English. */
export let speech: Speech | null = null;
/** language: what names are typed in: the app's, or in English the device's. */
export const speak = (s: Speech | null, language = "en", forms = english) => {
  speech = s;
  typedIn = language;
  form = forms;
  speakIn(language);
};
let typedIn = "en";
/** What the language puts between thousands: "," in English, "." in German, a space in French. */
const between = (() => {
  let of = "",
    sign = "";
  return () => {
    if (of !== typedIn) {
      of = typedIn;
      try {
        sign = new Intl.NumberFormat(of).formatToParts(1234567).find(p => p.type === "group")?.value ?? "";
      } catch {
        sign = ","; // a language the device doesn't know
      }
    }
    return sign;
  };
})();
/** One of the app's units as the language says it for a number, or undefined in English and for a unit it lacks. */
export const unitSaid = (unit: string, n: number): string | undefined =>
  speech?.units[unit]?.[Math.min(form(n), (speech.forms ?? 2) - 1)];
/** Which end of a name says what the thing is. "" is as in English, whose foods the app knows (foods.ts). */
export const headOf = (name: string): "first" | "last" | "either" | "" =>
  headByScript(name) || (speech ? speech.head : tongueIs("en") ? "" : saysFirst() ? "first" : "last");
/** Something made for the language in use, and made once: patterns are costly. */
export function forSpeech<T>(make: (s: Speech | null) => T): () => T {
  let of: Speech | null | undefined, made: T;
  return () => {
    if (of !== speech) {
      made = make(speech);
      of = speech;
    }
    return made!;
  };
}
/** "english" where there is no other language, else both. */
export const either = (english: string, own?: string) => (own ? `${own}|${english}` : english);

const amountWords = forSpeech(s => {
  const units = [
      ...Object.values(s?.recipe.units ?? {}),
      ...Object.keys(s?.measures ?? {}),
      ...Object.values(s?.units ?? {})
        .flat()
        .map(u => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    ].filter(Boolean),
    before = `(?=\\s*(?:${units.join("|")})${WORD_END})`;
  return Object.entries(s?.amounts ?? {}).flatMap(([p, figure]) => [
    { is: new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${p})${before}`, "giu"), figure },
    ...(/^\d+$/.test(figure)
      ? [
          {
            is: new RegExp(`(?<=^\\s*)(?:${p})(?=\\s+\\p{L})|(?<=\\p{L}\\p{M}*[\\s–-]+)(?:${p})(?=\\s*$)`, "giu"),
            figure,
          },
        ]
      : []),
  ]);
});
const PART: Record<string, number> = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const measureWords = forSpeech(s =>
  Object.entries(s?.measures ?? {}).map(([p, [by, unit]]) => ({
    is: new RegExp(
      String.raw`(?<![\p{L}\p{M}\d.,/–-])(?<!(?:[\d/–-]|(?<![\p{L}\p{M}])(?:${either("to|or", s?.times.to)}))\s+)(\d+(?=/)|\d+(?:[.,]\d+)?)?(?:/(\d))?\s?([¼½¾⅓⅔])?\s*(?:${p})${WORD_END}`,
      "giu",
    ),
    /** As many of the app's own unit, or w where the line has to stay as long as it was and that is longer. */
    said: (long: boolean, w: string, whole = "", under = "1", part = "") => {
      if (!whole && !part) return w;
      const n = Math.round((Number(whole.replace(",", ".")) / Number(under) + (PART[part] ?? 0)) * by);
      return ([`${n} ${unit}`, `${n}${unit}`].find(x => long || x.length <= w.length) ?? w).padStart(w.length);
    },
  })),
);
const thousands = forSpeech(s => {
  const said = (...units: string[]) =>
    units
      .flatMap(u => [
        s?.recipe.units[u] ?? "",
        ...(s?.units[u === "ml" ? "mL" : u === "l" ? "L" : u] ?? []).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      ])
      .filter(Boolean)
      .map(p => `|${p}`)
      .join("");
  return {
    is: /(?<![\p{L}\p{N}.,٫٬/])([1-9]\d{0,2})((?:[.,٬'’ \u00a0\u202f]\d{3})+)([.,٫]\d{1,2})?(?![.,٫٬/]?\d|\s*\/)/gu,
    small: new RegExp(`^\\s*(?:g|gr|gms?|grams?|grammes?|ml|millilit(?:er|re)s?${said("g", "ml")})${WORD_END}`, "iu"),
    large: new RegExp(
      `^\\s*(?:kgs?|kilos?|kilograms?|l|lit(?:er|re)s?|lbs?|pounds?|oz|ounces?${said("kg", "l", "lb", "oz")})${WORD_END}`,
      "iu",
    ),
  };
});
/**
 * A number without the signs between its thousands, as long as it was: "1.000 g" is " 1000 g". One sign with three
 * digits after it can also be a decimal one, and then the unit says which, whatever the language: nobody weighs to a
 * thousandth of a gram ("1.000 g", "1,000 g"), and kilograms are printed to three places ("1,500 kg"). Else, and at the
 * start of a line only, as a name may have such a number, the sign is what the language makes of it. The digits stay
 * those of their script: "١٬٥٠٠ غ" is " ١٥٠٠ غ".
 */
export const ungrouped = (s: string): string => {
  const plain = plainDigits(s);
  if (plain.length !== s.length || !/\d[.,٬'’ \u00a0\u202f]\d{3}/.test(plain)) return s;
  const { is, small, large } = thousands();
  let line = s;
  for (const { 0: w, 2: rest = "", 3: part, index: at } of plain.matchAll(is)) {
    const signs = new Set(rest.replace(/\d/g, "")),
      sign = rest[0]!,
      after = plain.slice(at + w.length),
      own = between();
    if (signs.size > 1 || (part && part[0] === sign)) continue;
    const spaced = sign === " ",
      sure = !spaced && (!/[.,]/.test(sign) || rest.length > 4 || !!part);
    // "2 400 g cans": a plain space is one between thousands only where the language has it so.
    const grouped = spaced
      ? /\s/.test(own) && small.test(after)
      : sure || small.test(after) || (!large.test(after) && sign === own && !plain.slice(0, at).trim());
    if (!grouped) continue;
    const whole = at + w.length - (part?.length ?? 0),
      one = s.slice(at, whole).replace(/\P{Nd}/gu, "") + s.slice(whole, at + w.length);
    line = line.slice(0, at) + one.padStart(w.length) + line.slice(at + w.length);
  }
  return line;
};
/** Whether amounts are written in the language in a way inFigures changes. */
export const saysAmounts = () => !!(speech?.amounts || speech?.measures);
const amounted = (s: string): string => {
  let line = ungrouped(inPlainDigits(s));
  if (speech?.amounts)
    for (const { is, figure } of amountWords()) line = line.replace(is, w => figure.padStart(w.length));
  return line;
};
/** A line with its amounts in figures, and as long as it was (inPlainDigits): "അര കിലോ" is " ½ കിലോ". */
export const inFigures = (s: string): string => {
  let line = amounted(s);
  if (speech?.measures)
    for (const { is, said } of measureWords())
      line = line.replace(is, (w: string, ...parts: string[]) => said(false, w, ...parts.slice(0, 3)));
  return line;
};

/** A line with the units the app doesn't have as those it has: "3 ons kaas" is "300 g kaas". */
export const inOurUnits = (s: string): string => {
  if (!speech?.measures) return s;
  const before = amounted(s);
  let line = before;
  for (const { is, said } of measureWords())
    line = line.replace(is, (w: string, ...parts: string[]) => said(true, w, ...parts.slice(0, 3)));
  return line === before ? s : line.replace(/\s+/g, " ").trim();
};

/** A word without its ending for many: "limões" is "limão". */
export function oneOf(s: Speech, w: string): string {
  for (const [from, to] of s.ends) {
    const one = w.replace(new RegExp(`${from}$`, "u"), to);
    if (one !== w && one.length > 1) return one;
  }
  return w;
}

const RUNS_ON = new RegExp(`[${UNSPACED}]`, "u");
/** A name as the words below are compared with it: lower case, without accents, with a space at both ends. */
const said = (s: string, marks = false) =>
  ` ${(marks ? s.normalize("NFC").toLowerCase() : folded(s)).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;
const NO_MARKS = /^[\0-\x7f]*$/;
/** Each word without its ending. */
const plainWords = (s: string) => s.replace(/[^ ]+/g, w => (speech ? oneOf(speech, w) : w));
const sectionWords = forSpeech(s => ({
  words: Object.entries(s?.sections ?? {}).flatMap(([section, words]) =>
    words.split(",").map(w => ({ section, word: said(w).trim() })),
  ),
  marked: Object.entries(s?.tones ? s.sections : {}).flatMap(([section, words]) =>
    words.split(",").map(w => ({ section, word: said(w, true).trim() })),
  ),
  anywhere: Object.entries(s?.anywhere ?? {}).map(([section, p]) => ({ section, is: new RegExp(p, "u") })),
  /** Each by its words without their endings: "ziemniaków" is by "ziemniaki". */ plain: Object.entries(
    s?.sections ?? {},
  ).flatMap(([section, words]) => words.split(",").map(w => ({ section, word: plainWords(said(w)).trim(), as: w }))),
  before: new RegExp(`(?:^| )(?:${s?.before ?? ""})?$`, "u"),
  after: new RegExp(`^(?:${s?.after ?? "n|en|e|er|r|s|es|x|ne|nes"})? `, "u"),
}));
/**
 * The section a name belongs in by the words of the language in use, or "". A word counts with an ending more ("tomate"
 * in "tomates"), in German also at the end of a longer one ("saft" in "Apfelsaft"), and in Japanese anywhere.
 */
export function sectionIn(name: string): string {
  if (!speech) return "";
  const marks = !!speech.tones && !NO_MARKS.test(name),
    n = said(name, marks),
    { anywhere, marked } = sectionWords();
  for (const { section, is } of anywhere) if (is.test(n)) return section;
  if (marks) return byWords(n, marked);
  return byWords(n) || byWords(plainWords(n)) || byWords(plainWords(n), sectionWords().plain);
}
/** A name after an amount as it is without one, where that changes it and the word is known: "ziemniaków", "ziemniaki". */
export function asNamed(name: string): string {
  if (!speech?.cases) return name;
  const is = plainWords(said(name)).trim();
  return sectionWords().plain.find(x => x.word === is)?.as ?? name;
}
function byWords(n: string, words = sectionWords().words as { section: string; word: string }[]): string {
  if (!speech) return "";
  const { before, after } = sectionWords(),
    main = speech.until ? `${n.split(new RegExp(speech.until, "u"))[0]!.trimEnd()} ` : n;
  let best = "",
    score = 0;
  for (const { section, word } of words)
    for (let at = main.indexOf(word); at > 0; at = main.indexOf(word, at + 1)) {
      const end = at + word.length,
        anywhere = RUNS_ON.test(word),
        starts = anywhere || speech.joined || before.test(main.slice(0, at)),
        ends = anywhere || after.test(main.slice(end));
      if (!starts || !ends) continue;
      const value = (speech.head === "first" ? 1000 - at : end) * 100 + word.length;
      if (value > score) {
        best = section;
        score = value;
      }
    }
  return best;
}
