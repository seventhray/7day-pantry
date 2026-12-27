// Which of the app's languages a device gets. The service worker (sw.ts) asks too, so this file needs nothing of a page.

const read = (l: string) => {
  try {
    const { language, script, region } = new Intl.Locale(l).maximize();
    return { written: `${language}-${script}`, region };
  } catch {
    return null;
  }
};
/**
 * The best of the languages there are (have) for what a device asks for, its first choice first: the same region's
 * where there is one, else the language as other regions have it. Portuguese from Brazil will do in Portugal. Chinese in
 * the other script won't do.
 */
export function bestLanguage<L extends string>(wanted: readonly string[], have: readonly L[]): L | undefined {
  for (const w of wanted) {
    const it = read(w),
      same = it ? have.filter(h => read(h)?.written === it.written) : [];
    if (same.length)
      return same.find(h => read(h)!.region === it!.region) ?? same.find(h => !h.includes("-")) ?? same[0];
  }
  return undefined;
}
/** The script a language is written in: "Latn", "Arab", "Deva". */
export const scriptOf = (l: string) => read(l)?.written.split("-")[1] ?? "Latn";
/** Whose way of drawing Chinese characters a device reads: the first of its languages that has them. */
export function hanOf(languages: readonly string[]): string {
  for (const l of languages) {
    const script = scriptOf(l);
    if (/^(?:Jpan|Kore|Hans|Hant)$/.test(script))
      return { Jpan: "ja", Kore: "ko", Hans: "hans", Hant: "hant" }[script]!;
  }
  return "hans";
}
const RIGHT_TO_LEFT = /-(?:Arab|Hebr|Thaa|Syrc|Nkoo|Adlm|Rohg)$/;
/** Is it written from right to left? The whole page is mirrored then. */
export const fromTheRight = (l: string) => RIGHT_TO_LEFT.test(read(l)?.written ?? "");
/** Made up from the English for the tests (scripts/made-up.ts): long, mirrored, with six plural forms. `npm run dev` alone has it. */
export const MADE_UP = "ar-XB";
