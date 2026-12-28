// Better wordings for the app's translations, suggested by the people who read them: what one has to be like, on the device
// that sends it and on the server that takes it (gateway/wording.ts).

/** key: the text as the code says it, in English (web/src/words.ts). text: one for each plural form where it has them. */
export type Wording = { language: string; key: string; text: string | string[]; mark: string };

/** What is put into a text: "{n} {unit}" */
export const partsOf = (s: string) =>
  [...s.matchAll(/\{\w+\}/g)]
    .map(m => m[0])
    .sort()
    .join(" ");
const MOST_FORMS = 6,
  LONGEST_KEY = 1500;
const roomFor = (key: string) => 3 * key.length + 60;
/**
 * Whether these words can stand for the text: with the same parts, and about as long. A form for one number alone may say
 * the number in a word: "one item".
 */
export function fits(key: string, text: unknown): text is string | string[] {
  const all = Array.isArray(text) ? (text as unknown[]) : [text],
    need = partsOf(key),
    without = partsOf(key.replace("{n}", ""));
  return (
    all.length > 0 &&
    all.length <= MOST_FORMS &&
    all.every(
      (s, i) =>
        typeof s === "string" &&
        !!s.trim() &&
        s.length <= roomFor(key) &&
        // eslint-disable-next-line no-control-regex
        !/[\u0000-\u0009\u000b-\u001f]/.test(s) &&
        (partsOf(s) === need || (i < all.length - 1 && partsOf(s) === without)),
    )
  );
}
/** One in good order, or null for what isn't sent or taken. */
export function asWording(v: unknown): Wording | null {
  if (!v || typeof v !== "object") return null;
  const { language, key, text, mark } = v as Record<string, unknown>;
  if (typeof language !== "string" || !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language)) return null;
  if (typeof key !== "string" || !key || key.length > LONGEST_KEY || !fits(key, text)) return null;
  if (typeof mark !== "string" || !/^[0-9a-f]{32}$/.test(mark)) return null;
  const trimmed = Array.isArray(text) ? text.map(s => s.trim()) : text.trim();
  return { language, key, text: trimmed, mark };
}

/** One suggestion as it is kept: how many devices made it, and the month of the last. */
export type Suggested = { language: string; key: string; text: string | string[]; marks: string[]; month: string };
const same = (a: Suggested["text"], b: Suggested["text"]) => JSON.stringify(a) === JSON.stringify(b);
/** Takes one in. A device has one wording for a text: a later one takes the place of its first. */
export function addWording(all: Suggested[], w: Wording, month: string): Suggested[] {
  const out = all
      .map(s => (s.language === w.language && s.key === w.key ? { ...s, marks: s.marks.filter(m => m !== w.mark) } : s))
      .filter(s => s.marks.length),
    had = out.find(s => s.language === w.language && s.key === w.key && same(s.text, w.text));
  if (had) {
    had.marks.push(w.mark);
    had.month = month;
  } else out.push({ language: w.language, key: w.key, text: w.text, marks: [w.mark], month });
  return out;
}
