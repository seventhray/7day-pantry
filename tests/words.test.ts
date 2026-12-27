// The app's texts in other languages (web/src/words.ts): each language's file has every text the code says, with the
// same parts to put in.
import { languageFile, wordsInCode } from "../scripts/words.ts";
import { LANGUAGES } from "../web/src/words.ts";

let passed = 0,
  failed = 0;
const check = (name: string, wrong: string[]) => {
  wrong.length ? failed++ : passed++;
  console.log(`${wrong.length ? "FAIL" : "PASS"}  ${name}`);
  for (const w of wrong.slice(0, 20)) console.log(`        ${w}`);
  if (wrong.length > 20) console.log(`        and ${wrong.length - 20} more`);
};
const { all, loose } = wordsInCode();
/** The {parts} of a text, in the alphabet's order. */
const put = (s: string) =>
  [...s.matchAll(/\{\w+\}/g)]
    .map(m => m[0])
    .sort()
    .join(" ");

// t(x) with a variable is right for a text that was marked with w() or pair() where it is written.
const KNOWN_LOOSE = 43;
check("texts are written where they are said, or marked with w()", loose.length > KNOWN_LOOSE ? loose : []);
for (const l of Object.keys(LANGUAGES).filter(l => l !== "en")) {
  const has = await languageFile(l),
    keys = [...all.keys()];
  check(
    `${l}: has every text (${keys.length})`,
    keys.filter(k => !Object.hasOwn(has, k)),
  );
  check(
    `${l}: has none that is no longer used`,
    Object.keys(has).filter(k => !all.has(k)),
  );
  check(
    `${l}: a text about a number has a form for one and one for more`,
    keys.filter(k => Object.hasOwn(has, k) && all.get(k)!.more !== (typeof has[k] !== "string")),
  );
  check(
    `${l}: the same parts are put in`,
    keys.filter(k => {
      const x = has[k];
      if (!x) return false;
      // the form for one may say it in a word: "one item"
      return typeof x === "string"
        ? put(x) !== put(k)
        : put(x[1]) !== put(k) || ![put(k), put(k.replace("{n}", ""))].includes(put(x[0]));
    }),
  );
  check(
    `${l}: no text is empty, or has a space at an end the English doesn't have`,
    keys.filter(k =>
      [has[k] ?? k].flat().some(x => !x.trim() || /^\s/.test(x) !== /^\s/.test(k) || /\s$/.test(x) !== /\s$/.test(k)),
    ),
  );
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
