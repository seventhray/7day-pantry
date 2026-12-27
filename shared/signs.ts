// The signs and metric units of a line in any script, for the readers of amounts, times and sizes.
import { narrow, plainDigits } from "./digits.ts";
import { WORD_END } from "./letters.ts";

/**
 * A line with its numbers and signs as the patterns here know them, and as long as it was, so that a place in the one is
 * that place in the other: "٢٫٥ كغ" is "2.5 كغ", and "10〜15分" is "10~15分".
 */
export const inPlainDigits = (s: string) =>
  /^[\0-\x7f]*$/.test(s)
    ? s
    : narrow(s)
        .replace(/(?![0-9])[^\P{Nd}\u{10000}-\u{10ffff}]/gu, plainDigits)
        .replace(/(?<=\d)٫(?=\d)/g, ".")
        .replace(/[،、]/g, ",")
        .replace(/؛/g, ";")
        .replace(/〜/g, "~");
/** The metric units in other scripts. They are signs more than words, and the same for everyone who uses the script. */
const METRIC: Record<string, string> = {
  g: "г гр грамм грамма граммов 克 公克 グラム 그램 غ غم غرام جم جرام گرم ג גר גרם ग्रा ग्राम গ্রাম กรัม กร γρ γραμμάρια գ გ ግራም ក្រាម ກຣາມ ဂရမ်",
  kg: "кг 千克 公斤 キロ キログラム 킬로 킬로그램 كغ كغم كجم كيلو کیلو کیلوگرم קג ק״ג קילו किग्रा किलो কেজি กก กิโล กิโลกรัม κιλό κιλά κγ կգ კგ ኪሎ គីឡូ ກິໂລ ကီလို",
  mL: "мл 毫升 ミリリットル 밀리리터 مل מל מ״ל मिली মিলি มล มิลลิลิตร μλ մլ მლ",
  L: "л 升 公升 リットル 리터 لتر لیتر ל ליטר लीटर লিটার ล ลิตร λτ λίτρο λίτρα լ ლ",
};
const SIGNS = new Map(
  Object.entries(METRIC).flatMap(([unit, signs]) => signs.split(" ").map(s => [s.normalize("NFC"), unit] as const)),
);
/** A metric unit's sign in another script: "кг" is "kg". "" for anything else. */
export const metricOf = (word: string) =>
  SIGNS.get(word.normalize("NFC").replace(/["”]/g, "״").replace(/[.\s]/g, "").toLowerCase()) ?? "";
/** The signs as a pattern, the longest first. */
export const METRIC_SIGNS = [...SIGNS.keys()]
  .sort((a, b) => b.length - a.length)
  .map(s => s.replace("״", '["”״]'))
  .join("|");
const MEASURED = new RegExp(String.raw`(?<=\d\s{0,2})(?:${METRIC_SIGNS})\.?${WORD_END}`, "giu");
/** Those signs after a number, as English writes them: "500 г" is "500 g". */
export const metricIn = (s: string) => (/^[\0-\x7f]*$/.test(s) ? s : s.replace(MEASURED, m => ` ${metricOf(m)} `));
