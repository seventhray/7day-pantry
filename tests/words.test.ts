// The app's texts in other languages (web/src/words.ts): each language's file has every text the code says, with the
// same parts to put in.
import { readFileSync, existsSync } from "node:fs";
import { formOf, formsOf, keyOf, readPo, scriptOf, wordsOf, writePo } from "../scripts/po.ts";
import { ALL_FILES, languageFile, newPo, pluralRule, wordsInCode } from "../scripts/words.ts";
import { FORMS, madeUp } from "../scripts/made-up.ts";
import { OTHERS } from "../web/src/languages.ts";
import { bestLanguage, fromTheRight } from "../web/src/which-language.ts";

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
for (const l of Object.keys(OTHERS)) {
  const { words: has, forms } = languageFile(l),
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
    `${l}: a text about a number has its ${forms} forms`,
    keys.filter(
      k =>
        Object.hasOwn(has, k) &&
        (all.get(k)!.more ? has[k]!.length !== forms || typeof has[k] === "string" : typeof has[k] !== "string"),
    ),
  );
  check(
    `${l}: the same parts are put in`,
    keys.filter(k => {
      const x = has[k];
      if (!x) return false;
      // a form for one number alone may say it in a word: "one item"
      return typeof x === "string"
        ? put(x) !== put(k)
        : x.some((f, i) => put(f) !== put(k) && !(i < x.length - 1 && put(f) === put(k.replace("{n}", ""))));
    }),
  );
  check(
    `${l}: no text is empty, or has a space at an end the English doesn't have`,
    keys.filter(k =>
      [has[k] ?? k].flat().some(x => !x.trim() || /^\s/.test(x) !== /^\s/.test(k) || /\s$/.test(x) !== /\s$/.test(k)),
    ),
  );
}
check(
  "the files say what the code says (node scripts/words.ts --write)",
  ALL_FILES()
    .filter(({ file, text }) => !existsSync(file) || readFileSync(file, "utf8") !== text)
    .map(x => x.file),
);

// the files themselves
const tricky = `# top

msgid ""
msgstr ""
"Language: pl\\n"
"Plural-Forms: ${pluralRule("pl")}\\n"

#. a note
#: a.ts b.ts
#, fuzzy, python-brace-format
msgctxt "list"
msgid "Any \\"store\\"\\n"
"two"
msgstr "Dowolny"

msgid "{n} item"
msgid_plural "{n} items"
msgstr[0] "{n} rzecz"
msgstr[1] "{n} rzeczy"
msgstr[2] "{n} rzeczy!"

msgid "Not yet"
msgstr ""

#~ msgid "gone"
#~ msgstr "nie ma"
`,
  po = readPo(tricky);
check(
  "a file is read as gettext has it: quotes, lines, a meaning, forms",
  [
    po.entries.length === 3,
    keyOf(po.entries[0]!) === 'list/Any "store"\ntwo',
    po.entries[0]!.at.join() === "a.ts,b.ts",
    po.entries[1]!.says.length === 3,
    JSON.stringify(readPo(writePo(po))) === JSON.stringify(po),
  ].flatMap((ok, i) => (ok ? [] : [`${i}`])),
);
check(
  "one marked fuzzy and one without a translation stay English",
  Object.keys(wordsOf(po)).join() === "{n} items" ? [] : Object.keys(wordsOf(po)),
);
check(
  "a rule that is more than numbers and signs is refused",
  (() => {
    try {
      scriptOf(tricky.replace(pluralRule("pl"), "nplurals=2; plural=alert(1);"));
      return ["taken"];
    } catch {
      return [];
    }
  })(),
);

// The plural rules, against the ones the browser has (Unicode's CLDR), for whole numbers up to a thousand, in every
// language it knows: each of its categories is one form, and no two are the same.
const LETTERS = [..."abcdefghijklmnopqrstuvwxyz"],
  pairs = LETTERS.flatMap(a => LETTERS.map(b => a + b)),
  tags = [...pairs, ...pairs.flatMap(p => LETTERS.map(c => p + c)), "pt-PT", "pt-BR", "zh-Hant", "sr-Latn"],
  every = [
    ...new Set(tags.filter(l => Intl.PluralRules.supportedLocalesOf(l).length).map(l => new Intl.Locale(l).toString())),
  ];
check(
  `numbers take the forms they should in all ${every.length} languages there are rules for`,
  every.flatMap(l => {
    const head = { "Plural-Forms": pluralRule(l) },
      form = formOf(head),
      theirs = new Intl.PluralRules(l),
      took = new Map<string, Set<number>>();
    for (let n = 0; n < 1000; n++) {
      const k = theirs.select(n);
      took.set(k, (took.get(k) ?? new Set()).add(form(n)));
    }
    const right =
      took.size === formsOf(head).count &&
      new Set([...took.values()].flatMap(x => [...x])).size === took.size &&
      [...took.values()].every(x => x.size === 1);
    return right ? [] : [`${l}: ${[...took].map(([k, x]) => `${k}: ${[...x]}`).join("; ")}`];
  }),
);
check("(there are more than 150)", every.length > 150 ? [] : [String(every.length)]);

// which language a device gets
for (const [wanted, have, best] of [
  [["es-MX", "en-US"], ["en", "es", "de"], "es"],
  [["en-GB", "es"], ["en", "es"], "en"],
  [["pt-PT"], ["en", "pt-BR"], "pt-BR"],
  [["pt-PT"], ["en", "pt-BR", "pt-PT"], "pt-PT"],
  [["pt"], ["en", "pt-PT", "pt-BR"], "pt-BR"],
  [["es-AR"], ["en", "es-ES", "es"], "es"],
  [["zh-TW"], ["en", "zh-Hans"], undefined],
  [["zh-TW", "fr"], ["en", "zh-Hans", "fr"], "fr"],
  [["zh-HK"], ["en", "zh-Hans", "zh-Hant"], "zh-Hant"],
  [["zh-CN"], ["en", "zh-Hans", "zh-Hant"], "zh-Hans"],
  [["sr-Latn-RS"], ["en", "sr"], undefined],
  [["ja", "ko"], ["en", "es"], undefined],
  [["", "x", "de-AT"], ["en", "de"], "de"],
] as [string[], string[], string | undefined][])
  check(
    `a device in ${wanted.join(", ") || "nothing"} gets ${best ?? "none"} of ${have.join(", ")}`,
    bestLanguage(wanted, have) === best ? [] : [String(bestLanguage(wanted, have))],
  );
check(
  "Arabic, Hebrew, Persian and Urdu run from the right",
  ["ar", "he", "fa", "ur", "ar-XB", "ks"]
    .filter(l => !fromTheRight(l))
    .concat(["en", "es", "ru", "ja", "tr", "ku"].filter(fromTheRight)),
);
check(
  "the made-up language has every text, in six forms",
  Object.values(wordsOf(readPo(madeUp())))
    .filter(x => typeof x !== "string" && (x.length !== FORMS.length || new Set(x).size !== 6))
    .map(String),
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
