/**
 * Letters without the marks a reader can do without, for comparing: "crème" is creme, "ё" is е, and Arabic is the same
 * with its short vowels and without. In Hindi or Thai the marks are vowels, and in Japanese or Russian they make another
 * letter: there they stay.
 */
export const unmarked = (s: string): string =>
  /^[\0-\x7f]*$/.test(s)
    ? s
    : s
        .normalize("NFD")
        .replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}])\p{M}+/gu, "$1")
        .replace(/([Ее])\u0308/g, "$1")
        .normalize("NFC");
