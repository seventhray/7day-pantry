// The text in a file or a page's bytes. Nearly all is UTF-8 by now. Older programs and pages use a character set of their
// language, which they may or may not name.

/** What programs of before UTF-8 save in, by language, in the names of the Encoding Standard. Any other: windows-1252. */
const OLD: [languages: string, sets: string[]][] = [
  ["ja", ["shift_jis", "euc-jp"]],
  ["zh-Hans", ["gb18030"]],
  ["zh-Hant", ["big5"]],
  ["ko", ["euc-kr"]],
  ["ru uk be bg mk sr kk ky mn tg", ["windows-1251"]],
  ["pl cs sk hu sl hr bs ro sq", ["windows-1250"]],
  ["el", ["windows-1253"]],
  ["tr az", ["windows-1254"]],
  ["he yi", ["windows-1255"]],
  ["ar fa ur ps ckb", ["windows-1256"]],
  ["lt lv et", ["windows-1257"]],
  ["vi", ["windows-1258"]],
  ["th", ["windows-874"]],
];
/** Sets with letters of two bytes, where wrong ones show: other bytes don't come out as text at all. */
const TWO_BYTES = /^(?:shift_jis|euc-|gb|big5)/;
const setsOf = (language: string): string[] => {
  try {
    const { language: l, script } = new Intl.Locale(language).maximize();
    return OLD.find(([of]) => of.split(" ").some(x => x === l || x === `${l}-${script}`))?.[1] ?? ["windows-1252"];
  } catch {
    return [];
  }
};
const read = (b: Uint8Array, set: string, fatal = true): string | null => {
  try {
    return new TextDecoder(set, { fatal }).decode(b);
  } catch {
    return null; // other bytes, or no such set
  }
};
/** The set a page or an XML file names in its first lines. */
const named = (b: Uint8Array) =>
  /<(?:meta[^>]+charset|\?xml[^>]+encoding)\s*=\s*["']?\s*([\w:.-]+)/i.exec(
    String.fromCharCode(...b.subarray(0, 2048)),
  )?.[1] ?? "";

/** languages: the device's, its first choice first. type: a page's Content-Type. */
export function textOf(b: Uint8Array, languages: readonly string[] = [], type = ""): string {
  const wide = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : "";
  if (wide) return new TextDecoder(wide).decode(b);
  const says = /charset\s*=\s*"?([\w:.-]+)/i.exec(type)?.[1] || named(b),
    sets = [...languages.flatMap(setsOf).filter(s => TWO_BYTES.test(s)), ...setsOf(languages[0] ?? "en").slice(0, 1)];
  // A set that says itself what is a letter is right when it fits. Escapes of iso-2022-jp fit UTF-8 too.
  if (/^iso-2022/i.test(says)) return read(b, says, false) ?? read(b, "utf-8", false)!;
  const text = read(b, "utf-8") ?? (says && !/^utf-?8$/i.test(says) ? read(b, says, false) : null);
  if (text !== null) return text;
  // One broken letter in a page that says it is UTF-8 doesn't make it something else.
  if (/^utf-?8$/i.test(says)) return read(b, "utf-8", false)!;
  for (const s of sets) {
    const t = read(b, s);
    if (t !== null) return t;
  }
  return read(b, "windows-1252", false)!;
}
