// What the app knows of a language besides its texts: how people write amounts, where food is in the store, and what a
// recipe's lines and times say. English is built into the files that read these. Another language's comes with its
// texts (web/src/languages/) and is read beside the English. Patterns are regular expressions, in lower case.
//
// Only a device has a language. The household's rules (home.ts) never read any of this: they give the same answer on
// every device, whatever its language.
import { unmarked } from "./letters.ts";

export type Speech = {
  /** The app's own units: how one is written, how more are, then other ways people write it. */
  units: Record<string, readonly string[]>;
  /** Which word of a name says what the thing is: "zumo de naranja" is a juice by its first, "Apfelsaft" by its last. */
  head: "first" | "last";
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
    /** What every kitchen has: "water". */ pantry: string;
    /** "For the sauce". */ heading: string;
  };
  times: {
    hour: string;
    minute: string;
    second: string;
    /** "8 to 10". */ to: string;
    /** "1 hour and 15 minutes". */ and: string;
    /** "1 hour and a half", "and a quarter". */ half: string;
    quarter: string;
    /** Numbers in words. */ numbers: Record<string, number>;
    /** Whole times in words, in minutes: "media hora" is 30. As patterns. */ words: Record<string, number>;
  };
};

/** The language in use, or null in English. */
export let speech: Speech | null = null;
export const speak = (s: Speech | null) => {
  speech = s;
};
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

/** A name as the words below are compared with it: lower case, without accents, with a space at both ends. */
const said = (s: string) =>
  ` ${unmarked(s)
    .replace(/ß/g, "ss")
    .replace(/œ/gi, "oe")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()} `;
const sectionWords = forSpeech(s => ({
  words: Object.entries(s?.sections ?? {}).flatMap(([section, words]) =>
    words.split(",").map(w => ({ section, word: said(w).trim() })),
  ),
  anywhere: Object.entries(s?.anywhere ?? {}).map(([section, p]) => ({ section, is: new RegExp(p, "u") })),
}));
/**
 * The section a name belongs in by the words of the language in use, or "". A word counts with an ending more ("tomate"
 * in "tomates"), and in German also at the end of a longer one ("saft" in "Apfelsaft").
 */
export function sectionIn(name: string): string {
  if (!speech) return "";
  const n = said(name),
    { words, anywhere } = sectionWords();
  for (const { section, is } of anywhere) if (is.test(n)) return section;
  const main = speech.until ? `${n.split(new RegExp(speech.until, "u"))[0]!.trimEnd()} ` : n;
  let best = "",
    score = 0;
  for (const { section, word } of words)
    for (let at = main.indexOf(word); at > 0; at = main.indexOf(word, at + 1)) {
      const end = at + word.length,
        starts = main[at - 1] === " ",
        ends = /^(?:n|en|e|er|r|s|es|x|ne|nes)? /.test(main.slice(end));
      if (!ends || !(starts || speech.head === "last")) continue;
      const value = (speech.head === "first" ? 1000 - at : end) * 100 + word.length;
      if (value > score) {
        best = section;
        score = value;
      }
    }
  return best;
}
