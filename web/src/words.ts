// The app's texts in the language in use. The code has them in English, and a language's file (languages/) has each of
// them in its own words, found by the English one. A text without one stays English. tests/words.test.ts checks that no
// file lacks any.
import { DEMO } from "./demo-apart.ts";
import { capital } from "../../shared/letters.ts";
import { speak } from "../../shared/speech.ts";
import { fits } from "../../shared/wording.ts";
import { figuresIn, numeralsOf } from "./writing.ts";
import { LANGUAGES, ownOf, type Language } from "./languages.ts";
import { bestLanguage, fromTheRight, hanOf, MADE_UP, scriptOf } from "./which-language.ts";

/** Which form of a text a number takes, in a language's own way of counting. */
export type Forms = (n: number) => number;
/** A text, or its forms for a number: two in Spanish, six in Arabic. */
export type Words = Record<string, string | readonly string[]>;

const KEY = "list.language",
  WAIT_MS = 8000,
  CODES = LANGUAGES.map(l => l.code);
const isOurs = (l: unknown): l is Language =>
  CODES.includes(l as Language) || (l === MADE_UP && !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV);

/** The language picked in Settings, or "" for the device's. The demo keeps nothing: its address says it. */
export const pickedLanguage = (): Language | "" => {
  try {
    const l = DEMO ? new URLSearchParams(location.search).get("lang") : localStorage.getItem(KEY);
    return isOurs(l) ? l : "";
  } catch {
    return "";
  }
};
/** The first of the device's languages the app has. */
export const deviceLanguage = (): Language => bestLanguage(navigator.languages ?? [navigator.language], CODES) ?? "en";

/** The language on the screen. Only wordsReady() sets it: with another one the app starts anew. */
export let language: Language = "en";
/** 1 where the page runs from left to right, -1 where it is mirrored: for what a finger does, and for what slides. */
export let along: 1 | -1 = 1;
let words: Words = {},
  /** The app's own, without what this device says otherwise. */ official: Words = {},
  form: Forms = n => (n === 1 ? 0 : 1);
/** The wordings a person here found better, for each language (store/wording.ts). They hold until the app says it so too. */
const MINE = "list.wording";
const same = (a: string | readonly string[], b: string | readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
const mine = (): Record<string, Words> => {
  try {
    return (JSON.parse(localStorage.getItem(MINE) ?? "{}") as Record<string, Words> | null) ?? {};
  } catch {
    return {};
  }
};
/** One of them, or null for the app's own again. */
export function setWording(key: string, text: string | string[] | null) {
  const all = mine(),
    { [key]: _, ...rest } = all[language] ?? {},
    now = text === null || same(text, official[key]!) ? rest : { ...rest, [key]: text };
  words = { ...words, [key]: now[key] ?? official[key]! };
  try {
    localStorage.setItem(MINE, JSON.stringify({ ...all, [language]: now }));
  } catch {
    /* no room: until the app is closed */
  }
}
export type Text = { key: string; says: string | readonly string[]; changed: boolean };
/** Every text of the app in the language in use, those said last first. */
export function textsHere(last: readonly string[] = []): Text[] {
  const keys = [...new Set([...last.filter(k => Object.hasOwn(official, k)), ...Object.keys(official)])];
  return keys.map(key => ({ key, says: words[key]!, changed: words[key] !== official[key] }));
}
/** The texts said since the app was opened, the last one first. */
export const saidLately = () => [...lately].reverse();
const lately = new Set<string>();
/** A number for each plural form: 1 and 2, or in Polish 1, 2 and 5. 0 only where it has a form of its own. */
export const numbersOf = (forms: number): number[] =>
  Array.from({ length: forms }, (_, i) => {
    for (let n = 1; n < 200; n++) if (form(n) === i) return n;
    return 0;
  });

/** Before the first screen is drawn. Without the language's file (no connection, never fetched) the app is English. */
export async function wordsReady(l: Language = pickedLanguage() || deviceLanguage()) {
  // English may be there for want of the device's own language: names are then typed in that one.
  speak(null, pickedLanguage() === "en" ? "en" : navigator.language);
  if (l !== "en")
    try {
      const own = ownOf(l)!,
        [texts, reads] = await Promise.race([
          Promise.all([own.texts(), own.speech?.()]),
          new Promise<never>((_, no) => setTimeout(no, WAIT_MS, new Error("took too long"))),
        ]);
      official = texts.default;
      words = {
        ...official,
        ...Object.fromEntries(
          Object.entries(mine()[l] ?? {}).filter(
            ([k, s]) =>
              Object.hasOwn(official, k) &&
              Array.isArray(s) === Array.isArray(official[k]) &&
              fits(k, s) &&
              !same(s, official[k]!),
          ),
        ),
      };
      form = texts.form;
      speak(reads?.speech ?? null, l, form);
      language = l;
      if (fromTheRight(l)) {
        along = -1;
        document.documentElement.dir = "rtl";
      }
    } catch (e) {
      console.warn(`no words for ${l}`, e);
    }
  document.documentElement.lang = language;
  document.documentElement.dataset.script = scriptOf(language);
  document.documentElement.dataset.han = hanOf([language, ...(navigator.languages ?? [navigator.language])]);
  document.documentElement.style.setProperty("--numerals", numeralsOf(language));
}
/** The demo in the language picked here: it can't look for itself (demo-apart.ts). */
export const demoLink = () => (pickedLanguage() ? `/demo?lang=${pickedLanguage()}` : "/demo");
/** Another language, or "" for the device's. */
export function pickLanguage(l: Language | "") {
  // toured: the tour doesn't start over (Tour.tsx)
  if (DEMO) return location.replace(`/demo?${l && `lang=${l}&`}toured`);
  try {
    if (l) localStorage.setItem(KEY, l);
    else localStorage.removeItem(KEY);
  } catch {
    return; // no storage to keep it in
  }
  location.reload();
}

export type Put = Record<string, string | number>;
/** What is put into a text: a number in its digits, and in a mirrored line all of it in its own order. */
export const put = (x: string | number) => apart(typeof x === "number" ? figuresIn(language, x) : x);
const fill = (s: string, of?: Put, as: (s: string | number) => string = String) =>
  of ? s.replace(/\{(\w+)\}/g, (all, k) => (of[k] === undefined ? all : as(of[k]!))) : s;
/**
 * A name, a price or an amount keeps its own order in a line that runs from the right: "$3.49/lb" (Unicode's FSI, PDI).
 * One put together from such parts runs from the right itself (RLI): FSI would find no letter outside of its parts, and
 * then takes it for English.
 */
export const apart = (s: string | number) =>
  along > 0 || s === "" ? String(s) : `${/\u2069/.test(String(s)) ? "\u2067" : "\u2068"}${s}\u2069`;
/** A text whose English has two meanings says which before a slash: "section/Household". */
const plainly = (english: string) => english.replace(/^\w+\/(?=\S)/, "");
const found = (english: string, n?: number) => {
  if (language !== "en") {
    lately.delete(english);
    lately.add(english);
  }
  const w = Object.hasOwn(words, english) ? words[english]! : plainly(english);
  return typeof w === "string" ? w : ((n === undefined ? undefined : w[form(n)]) ?? w.at(-1)!);
};

/** What was said last in another language, with its English (original()). */
const originals = new Map<string, string>();
function said(words: string, english: string) {
  if (language === "en") return words;
  if (originals.size > 2000) originals.clear();
  originals.set(words, english);
  return words;
}

/** A text of the app in the language in use. {name} in it is put in from `of`. */
export const t = (english: string, of?: Put) => said(fill(found(english), of, put), fill(plainly(english), of));
/** A text about a number: "1 item" or "5 items". {n} is the number. */
export function many(n: number, one: string, more: string, of?: Put) {
  const all = { n, ...of },
    english = fill(n === 1 ? one : more, all);
  return Object.hasOwn(words, more) ? said(fill(found(more, n), all, put), english) : english;
}
/** Marks a text that is kept in English and goes through t() where it is shown. */
export const w = <T extends string>(english: T): T => english;
/** Marks a text about a number, for one and for more: many(n, ...pair("{n} egg", "{n} eggs")). */
export const pair = (one: string, more: string) => [one, more] as const;
type Maybe = string | false | null | undefined;
const joined = (by: string, parts: Maybe[]) =>
  parts.filter((s): s is string => !!s).reduce((a, b) => (a ? fill(found(by), { a, b }) : b), "");
/** Sentences one after the other, without the ones that don't apply. Japanese has no space between them. */
export function together(...sentences: Maybe[]) {
  const here = sentences.filter((s): s is string => !!s);
  return said(joined(w("sentences/{a} {b}"), here), here.map(s => originals.get(s) ?? s).join(" "));
}
/** Things one after the other: "milk, eggs, bread". Arabic has ، between them. (listOf in locale.ts says "and".) */
export const commas = (...things: Maybe[]) =>
  joined(w("things/{a}, {b}"), along > 0 ? things : things.map(s => s && apart(s)));
/**
 * The English of a text just said, or "" in English. It is shown with the ones a wrong word would do harm in: what is
 * deleted, encrypted or shared (Careful in screens/fields.tsx).
 */
export const original = (said: string) => originals.get(said) ?? "";
/** A label in the middle of a sentence. German nouns keep their capital. */
export const inSentence = (s: string) => (/^de\b/.test(language) ? s : s.toLocaleLowerCase(language));
/** A text at the start of a line: "about $5" as "About $5", "mercredi" as "Mercredi". */
export const titled = (s: string) => capital(s, language);
/** For texts with parts of the page in them (screens/rich.tsx). */
export const parts = (english: string) => found(english).split(/\{(\w+)\}/);
