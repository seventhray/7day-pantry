// Letters and words in any language, for comparing and searching what people typed. Nothing made here is shown or kept.
// The household's rules (home.ts) never use it: Unicode's tables and the ways to split a line into words differ
// between browsers, and a rule has to come out the same on all of them.

/** The language names are typed in, for what depends on it: the app's, or in English the device's (speak in speech.ts). */
let tongue = "en";
export const speakIn = (language: string) => {
  try {
    tongue = Intl.getCanonicalLocales(language)[0] ?? "en";
  } catch {
    tongue = "en";
  }
};
export const spokenHere = () => tongue;
export const tongueIs = (...languages: string[]) => languages.includes(tongue.split("-")[0]!);

/** Letters of the scripts that have no space between words, for the inside of a [class] in a pattern. */
export const UNSPACED = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}`;
/** Where a word may begin or end in a pattern: beside anything but a letter, and in those scripts anywhere. */
export const WORD_START = String.raw`(?:(?<=[${UNSPACED}])|(?<![\p{L}\p{M}]))`,
  WORD_END = String.raw`(?:(?<=[${UNSPACED}])|(?![\p{L}\p{M}]))`,
  /** Between two words: a space, which those scripts may leave out. */ WORD_GAP = String.raw`(?:\s+|(?<=[${UNSPACED}]))`;
const RUNS_ON = new RegExp(`[${UNSPACED}]`, "u"),
  PLAIN = /^[\t\n\r\x20-\x7e]*$/;

/** Marks for direction and joins that nobody sees, which come along when a text is copied. */
const UNSEEN = /[\u00ad\u061c\u200b\u200d-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,
  /** After these a join shapes the letters, in Sinhala, Malayalam and others of India. */ SHAPES =
    /(?<=[\u094d\u09cd\u0ccd\u0d4d\u0dca])\u200d/g;
/** A text without those. The ones that show stay: Persian's inside words, and India's. */
export const seen = (s: string) =>
  PLAIN.test(s)
    ? s
    : s
        .replace(SHAPES, "\ue000")
        .replace(UNSEEN, "")
        .replace(/\ue000/g, "\u200d");

/**
 * Malayalam's letters without a vowel, as older keyboards write them, a letter with two marks, and as one letter; and nta
 * and au, which have two spellings each.
 */
const CHILLU: Record<string, string> = { ണ: "ൺ", ന: "ൻ", ര: "ർ", റ: "ർ", ല: "ൽ", ള: "ൾ", ക: "ൿ" };
const oneLetter = (s: string) =>
  /\p{sc=Mlym}/u.test(s)
    ? s
        .replace(/([ണനരറലളക])\u0d4d\u200d/g, (_, c: string) => CHILLU[c]!)
        .replace(/ൻ\u0d4d(?=റ)/g, "ന\u0d4d")
        .replace(/\u0d4c/g, "\u0d57")
        .replace(/\u200c/g, "") // between two consonants: typed or not
    : s;
const SAME: Record<string, string> = { ı: "i", ς: "σ", ى: "ي", ی: "ي", ې: "ي", ک: "ك", ة: "ه", ہ: "ه", ۀ: "ه", ٱ: "ا" };
/**
 * A name however it is spelled: "İncir" and "incir", Arabic with its short vowels and without, wide letters and
 * narrow. Two names that are the same here are one item.
 */
export const alike = (s: string): string =>
  PLAIN.test(s)
    ? s.toLowerCase()
    : oneLetter(s)
        .replace(UNSEEN, "")
        .normalize("NFKC")
        .toLowerCase()
        .normalize("NFD")
        .replace(/([\p{sc=Arabic}\p{sc=Hebrew}\p{sc=Syriac}])\p{M}+/gu, "$1")
        .replace(/i\u0307/g, "i")
        .replace(/\u0640/g, "")
        .normalize("NFC")
        .replace(/[ıςىیېکةہۀٱ]/g, c => SAME[c]!);

const FOLDED: Record<string, string> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ħ: "h", ŋ: "n", ə: "e", "\u0901": "\u0902",
}; // prettier-ignore
/**
 * Letters without what a reader can do without, for comparing and searching: "Crème brûlée" is creme brulee, "ё" is е,
 * トマト is とまと. In Hindi or Thai the marks are vowels, and in Japanese or Russian they make another letter: there
 * they stay.
 */
export const folded = (s: string): string =>
  PLAIN.test(s)
    ? s.toLowerCase()
    : alike(s)
        .normalize("NFD")
        .replace(/([\p{sc=Latin}\p{sc=Greek}])\p{M}+/gu, "$1")
        .replace(/е\u0308/g, "е")
        .replace(/\u093c/g, "")
        .normalize("NFC")
        .replace(/[ßæœøłđðþħŋə\u0901]/g, c => FOLDED[c]!)
        .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

let cutter: Intl.Segmenter | null | undefined;
const cuts = new Map<string, string[]>();
/** The words of a run of letters in a script without spaces. A browser that can't tell gives single characters. */
function cut(run: string): string[] {
  const had = cuts.get(run);
  if (had) return had;
  cutter ??= typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
  const words = cutter
    ? [...cutter.segment(run)].filter(x => x.isWordLike !== false).map(x => x.segment)
    : (run.match(
        /\p{sc=Han}|(?:\p{sc=Hiragana}|\p{sc=Katakana}|ー)+|\p{N}+|(?:(?!\p{sc=Han}|\p{sc=Hiragana}|\p{sc=Katakana}|ー)[\p{L}\p{M}])+/gu,
      ) ?? [run]);
  if (cuts.size > 5000) cuts.clear();
  cuts.set(run, words);
  return words;
}
/** The words and numbers of a text, in any script: 低脂肪牛乳 is 低, 脂肪 and 牛乳. */
export const wordsIn = (s: string): string[] => {
  const runs =
    oneLetter(s)
      .replace(UNSEEN, "")
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return PLAIN.test(s) ? runs : runs.flatMap(r => (RUNS_ON.test(r) ? cut(r) : r));
};

const letters = (word: string) => word.normalize("NFD").match(/\P{M}\p{M}*/gu) ?? [];
/**
 * Whether names that are alike without their marks are two things by them: in Vietnamese bơ is butter and bò is beef.
 * A mark left out is no difference, but in Vietnamese, where it is another word: me is tamarind and mè is sesame.
 */
export function atOdds(a: string, b: string): boolean {
  if (PLAIN.test(a) && PLAIN.test(b)) return false;
  const all = (s: string) => wordsIn(s.normalize("NFC").toLowerCase()).filter(w => /\p{sc=Latin}/u.test(w)),
    mine = all(a),
    theirs = all(b),
    /** All of a longer name without a mark was typed so. */
    bare = (words: string[]) => words.length > 1 && words.every(w => PLAIN.test(w)),
    strict = tongueIs("vi") && !bare(mine) && !bare(theirs),
    by = new Map(mine.map(w => [folded(w), w]));
  return theirs.some(w => {
    const other = by.get(folded(w));
    if (!other || other === w) return false;
    const x = letters(w),
      y = letters(other);
    return x.length === y.length && x.some((c, i) => c !== y[i] && (strict || (c.length > 1 && y[i]!.length > 1)));
  });
}

/** Which end of a name says what the thing is, by its script, or "" where the script doesn't tell (Latin). */
export function headByScript(name: string): "first" | "last" | "either" | "" {
  const c = name.match(/\p{L}/u)?.[0] ?? "";
  if (!c || /\p{sc=Latin}/u.test(c)) return "";
  // Urdu, Pashto and Kurdish say it last, and have letters that Arabic and Persian don't.
  if (/\p{sc=Arabic}/u.test(c)) return /[ٹڈڑںےہھټډړښځڅېۆۇ]/.test(name) ? "last" : "first";
  if (/[\p{sc=Hebrew}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/u.test(c)) return "first";
  return /[\p{sc=Cyrillic}\p{sc=Greek}]/u.test(c) ? "either" : "last";
}
/** Languages in Latin letters that say it first: "nước mắm", "sok pomarańczowy", "suco de laranja". */
export const saysFirst = () =>
  tongueIs(
    ..."ast br ca co cy es eu fil fr ga gd gl gv haw id it jv la lb mg mi ms mt oc pl pt rm ro sc sm sq su sw tl to vi xh yo zu".split(
      " ",
    ),
  );

/** A name with a capital at its start, where the script has them. */
export const capital = (s: string, language = tongue): string =>
  /^ij/.test(s) && language.startsWith("nl")
    ? `IJ${s.slice(2)}`
    : s.replace(/^(?!\p{sc=Georgian}|ß)\p{Ll}/u, c =>
        /^(?:tr|az)\b/.test(language) ? c.toLocaleUpperCase(language) : c.toUpperCase(),
      );

/** In lower case: I is ı in Turkish. */
export const lower = (s: string): string =>
  /^(?:tr|az)\b/.test(tongue) ? s.toLocaleLowerCase(tongue) : s.toLowerCase();

/** The start of a text, at most so many characters long, without half a letter at its end. */
export function upTo(s: string, most: number): string {
  if (s.length <= most) return s;
  if (PLAIN.test(s)) return s.slice(0, most);
  let end = 0;
  for (const c of typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter().segment(s.slice(0, most + 20)), x => x.segment)
    : s) {
    if (end + c.length > most) break;
    end += c.length;
  }
  return s.slice(0, end || most);
}
