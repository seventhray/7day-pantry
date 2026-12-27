// Digits and wide letters as other scripts write them, for reading what people type and paste.

// Where each script's ten digits begin: ٣, ۳ and ३ are all 3.
const ZEROS = [
  0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20,
  0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0,
  0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x10d30, 0x11136, 0x1e950,
];
export const plainDigits = (s: string) =>
  s.replace(/(?![0-9])\p{Nd}/gu, c => {
    const at = c.codePointAt(0)!,
      zero = ZEROS.find(z => at >= z && at < z + 10);
    return zero ? String(at - zero) : c;
  });
/** Wide letters and signs, as Chinese and Japanese keyboards type them, in the usual width: "（大）" is "(大)". */
export const narrow = (s: string) =>
  s.replace(/[\uff01-\uff5e\u3000]/g, c => (c === "\u3000" ? " " : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
/** Digits as a text has them: "4" beside "٢ كوب" is "٤". */
export function digitsAs(text: string, digits: string): string {
  const its = /(?![0-9])\p{Nd}/u.exec(text)?.[0].codePointAt(0),
    zero = its && ZEROS.find(z => its >= z && its < z + 10);
  return zero ? digits.replace(/\d/g, d => String.fromCodePoint(zero + Number(d))) : digits;
}
/** Cyrillic and Greek capitals that look like one of ours, and the Turkish İ. */
const LOOKS: Record<string, string> = Object.fromEntries(
  ["АA ВB ЕE КK МM НH ОO РP СC ТT УY ХX ЅS ІI ЈJ", "ΑA ΒB ΕE ΖZ ΗH ΙI ΚK ΜM ΝN ΟO ΡP ΤT ΥY ΧX", "İI"]
    .flatMap(x => x.split(" "))
    .map(([like, ours]) => [like!, ours!]),
);
/** A code as typed or read aloud: dashes, spaces, lower case, and another language's keyboard are all fine. */
export const codeLetters = (s: string) =>
  plainDigits(narrow(s))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, c => LOOKS[c] ?? "");
