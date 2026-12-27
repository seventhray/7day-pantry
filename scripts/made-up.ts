// A language made up from the app's English, for the tests: each text in brackets, with accents, 40 percent longer, in a
// page that is mirrored, with the six plural forms of Arabic. What shows on the screen outside of brackets was never
// given to a translator, or was put together from pieces. Open it in development with /demo?lang=ar-XB, the name such a
// language has in Android.
import { keyOf, writePo } from "./po.ts";
import { newPo } from "./words.ts";

const ACCENTS: Record<string, string> = {
  a: "á", e: "é", i: "ï", o: "ö", u: "ü", y: "ý", c: "ç", n: "ñ", s: "š", z: "ž",
  A: "Â", E: "Ê", I: "Î", O: "Ø", U: "Û", Y: "Ý", C: "Č", N: "Ń", S: "Ş", Z: "Ż",
}; // prettier-ignore
/** The marks at both ends of every text. */
export const OPEN = "⟦",
  CLOSE = "⟧";
const LONGER = ["ör", "möré", "wörðš", "älšö", "ïñ", "hérê"];
export function madeUpOf(english: string): string {
  const said = english
      .replace(/\{\w+\}|[a-z]/gi, x => ACCENTS[x] ?? x)
      // A translator writes a number as the language does. 7day is a name.
      .replace(/(?<![\p{L}\d])\d+(?!\p{L})/gu, n => Number(n).toLocaleString("ar-EG")),
    room = Math.ceil(english.replace(/\{\w+\}/g, "").length * 0.4);
  let more = "";
  for (let i = 0; more.length < room; i++) more += ` ${LONGER[i % LONGER.length]}`;
  return `${OPEN}${said}${more.slice(0, Math.max(room, 0)).trimEnd()}${CLOSE}`;
}
/** Which form it is, at the end: none, one, two, a few, many, others. */
export const FORMS = ["⁰", "¹", "²", "³", "⁴", "⁵"];

export function madeUp(): string {
  const po = newPo("ar-XB");
  for (const e of po.entries) {
    const it = madeUpOf(e.many ?? e.id);
    // Recipes in the demo are read line by line, so their lines stay lines.
    if (/\n/.test(keyOf(e)) && e.at.every(f => /demo/.test(f))) e.says = [e.id];
    else e.says = e.many === undefined ? [it] : FORMS.map(f => it.replace(CLOSE, `${f}${CLOSE}`));
  }
  return writePo(po);
}
