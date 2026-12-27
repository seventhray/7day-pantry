// The app's texts in the language in use. The code has them in English, and a language's file (languages/) has each of
// them in its own words, found by the English one. A text without one stays English. tests/words.test.ts checks that no
// file lacks any.
import { DEMO } from "./demo-apart.ts";
import { speak, type Speech } from "../../shared/speech.ts";

/** In their own names, as people look for them. */
export const LANGUAGES = { en: "English", es: "Español", fr: "Français", de: "Deutsch" } as const;
export type Language = keyof typeof LANGUAGES;
/** A text, or its two forms: for one, and for more. */
export type Words = Record<string, string | readonly [string, string]>;

const FILES: Record<Exclude<Language, "en">, () => Promise<{ default: Words; speech: Speech }>> = {
  es: () => import("./languages/es.ts"),
  fr: () => import("./languages/fr.ts"),
  de: () => import("./languages/de.ts"),
};
const KEY = "list.language",
  WAIT_MS = 8000;
const isOurs = (l: unknown): l is Language => typeof l === "string" && Object.hasOwn(LANGUAGES, l);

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
export const deviceLanguage = (): Language =>
  (navigator.languages ?? [navigator.language]).map(l => l.split("-")[0]!.toLowerCase()).find(isOurs) ?? "en";

/** The language on the screen. Only wordsReady() sets it: with another one the app starts anew. */
export let language: Language = "en";
let words: Words = {},
  forms = new Intl.PluralRules("en");

/** Before the first screen is drawn. Without the language's file (no connection, never fetched) the app is English. */
export async function wordsReady(l: Language = pickedLanguage() || deviceLanguage()) {
  if (l !== "en")
    try {
      const file = await Promise.race([
        FILES[l](),
        new Promise<never>((_, no) => setTimeout(no, WAIT_MS, new Error("took too long"))),
      ]);
      words = file.default;
      speak(file.speech);
      language = l;
      forms = new Intl.PluralRules(l);
    } catch (e) {
      console.warn(`no words for ${l}`, e);
    }
  document.documentElement.lang = language;
}
/** The demo in the language picked here: it can't look for itself (demo-apart.ts). */
export const demoLink = () => (pickedLanguage() ? `/demo?lang=${pickedLanguage()}` : "/demo");
/** Another language, or "" for the device's. */
export function pickLanguage(l: Language | "") {
  if (DEMO) return location.replace(`/demo${l && `?lang=${l}`}`);
  try {
    if (l) localStorage.setItem(KEY, l);
    else localStorage.removeItem(KEY);
  } catch {
    return; // no storage to keep it in
  }
  location.reload();
}

export type Put = Record<string, string | number>;
const fill = (s: string, put?: Put) => (put ? s.replace(/\{(\w+)\}/g, (all, k) => String(put[k] ?? all)) : s);
/** A text whose English has two meanings says which before a slash: "section/Household". */
const plainly = (english: string) => english.replace(/^\w+\/(?=\S)/, "");
const found = (english: string, one = false) => {
  const w = Object.hasOwn(words, english) ? words[english]! : plainly(english);
  return typeof w === "string" ? w : w[one ? 0 : 1];
};

/** What was said last in another language, with its English (original()). */
const originals = new Map<string, string>();
function said(words: string, english: string) {
  if (language === "en") return words;
  if (originals.size > 2000) originals.clear();
  originals.set(words, english);
  return words;
}

/** A text of the app in the language in use. {name} in it is put in from `put`. */
export const t = (english: string, put?: Put) => said(fill(found(english), put), fill(plainly(english), put));
/** A text about a number: "1 item" or "5 items". {n} is the number. */
export function many(n: number, one: string, more: string, put?: Put) {
  const all = { n, ...put },
    english = fill(n === 1 ? one : more, all);
  return Object.hasOwn(words, more) ? said(fill(found(more, forms.select(n) === "one"), all), english) : english;
}
/** Marks a text that is kept in English and goes through t() where it is shown. */
export const w = <T extends string>(english: T): T => english;
/** Marks a text about a number, for one and for more: many(n, ...pair("{n} egg", "{n} eggs")). */
export const pair = (one: string, more: string) => [one, more] as const;
/** Sentences one after the other, without the ones that don't apply. */
export function together(...sentences: (string | false | null | undefined)[]) {
  const here = sentences.filter((s): s is string => !!s);
  return said(here.join(" "), here.map(s => originals.get(s) ?? s).join(" "));
}
/**
 * The English of a text just said, or "" in English. It is shown with the ones a wrong word would do harm in: what is
 * deleted, encrypted or shared (Careful in screens/fields.tsx).
 */
export const original = (said: string) => originals.get(said) ?? "";
/** A label in the middle of a sentence. German nouns keep their capital. */
export const inSentence = (s: string) => (language === "de" ? s : s.toLowerCase());
/** For texts with parts of the page in them (screens/rich.tsx). */
export const parts = (english: string) => found(english).split(/\{(\w+)\}/);
