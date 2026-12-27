// The texts in the app's code, and the languages' files (web/src/languages/*.po) that have each of them.
//   node scripts/words.ts                what each language still needs
//   node scripts/words.ts --write        puts new texts into the files, to be translated, and takes out what is no longer used
//   node scripts/words.ts --new pt-BR    starts a file for a language
//   node scripts/words.ts --all          every text, with where it is used
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { OTHERS } from "../web/src/languages.ts";
import { formOf, formsOf, keyOf, readPo, wordsOf, writePo, type Entry, type Po } from "./po.ts";

const SRC = fileURLToPath(new URL("../web/src/", import.meta.url));
/** one: of a text about a number, its English for one. */
export type Use = { more: boolean; one?: string; at: string[] };

/** Every text the code says with t, many, rich or w. more: it needs a form for one and a form for more. */
export function wordsInCode() {
  const all = new Map<string, Use>(),
    /** t(x) and the like, where x is no text: it has to be one marked with w. */ loose: string[] = [];
  for (const f of (readdirSync(SRC, { recursive: true }) as string[]).sort()) {
    if (!/\.tsx?$/.test(f) || /^(?:module_bindings|languages)\//.test(f)) continue;
    const src = ts.createSourceFile(f, readFileSync(path.join(SRC, f), "utf8"), ts.ScriptTarget.Latest, true),
      add = (n: ts.Node, text: string, more: boolean, one?: string) => {
        const u = all.get(text) ?? { more: false, at: [] };
        u.more ||= more;
        if (one !== undefined) u.one ??= one;
        u.at.push(`${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        all.set(text, u);
      };
    const texts = (n: ts.Expression): ts.StringLiteralLike[] =>
      ts.isStringLiteralLike(n)
        ? [n]
        : ts.isConditionalExpression(n)
          ? [...texts(n.whenTrue), ...texts(n.whenFalse)]
          : ts.isParenthesizedExpression(n)
            ? texts(n.expression)
            : [];
    const look = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const said = n.expression.text,
          arg = n.arguments[said === "many" ? 2 : said === "pair" ? 1 : 0];
        if (["t", "w", "rich", "many", "pair"].includes(said) && arg) {
          const found = texts(arg),
            counted = said === "many" || said === "pair",
            ones = counted ? texts(n.arguments[said === "many" ? 1 : 0]!) : [];
          for (const [i, s] of found.entries()) add(n, s.text, counted, ones[i]?.text);
          if (!found.length) loose.push(`${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        }
      }
      ts.forEachChild(n, look);
    };
    look(src);
  }
  return { all, loose };
}

const fileOf = (l: string) => fileURLToPath(new URL(`../web/src/languages/${l}.po`, import.meta.url));
const poOf = (l: string) => readPo(readFileSync(fileOf(l), "utf8"));
/** A language's texts as the app has them, and which form a number takes. */
export function languageFile(l: string) {
  const po = poOf(l);
  return { words: wordsOf(po), form: formOf(po.head), forms: formsOf(po.head).count };
}

/** What a translator can't see in the text itself. */
const SECTION = "A section of the store, as the list is sorted by.",
  SIDES = "In a language written from right to left the page is mirrored: say left for right, and right for left.",
  notesOf = (key: string) => [
    ...(key.startsWith("section/") ? [SECTION] : []),
    ...(key.startsWith("sentences/") ? ["Two sentences, one after the other. Japanese has no space there."] : []),
    ...(key.startsWith("things/")
      ? ["Things one after the other: milk, eggs. Arabic has ، there and Japanese 、."]
      : []),
    ...(/[Ss]wipe (?:it |an item )?(?:left|right)|^(?:Top|Bottom) (?:left|right)$|^(?:Left|Right) side$/.test(key)
      ? [SIDES]
      : []),
  ];
/** Every text of the code as an entry, without a translation. */
export function entries(): Entry[] {
  return [...wordsInCode().all].map(([key, u]) => {
    const [, ctx, plain] = /^(?:(\w+)\/(?=\S))?([^]*)$/.exec(key)!;
    return {
      ...(ctx ? { ctx } : {}),
      id: u.more ? (u.one ?? plain!) : plain!,
      ...(u.more ? { many: plain! } : {}),
      says: [],
      notes: notesOf(key),
      at: [...new Set(u.at.map(a => a.replace(/:\d+$/, "")))],
      flags: /\{\w+\}/.test(plain!) ? ["python-brace-format"] : [],
    };
  });
}
/** A language's file with what the code says now: the translations it has, and room for the ones it lacks. */
export function upToDate(po: Po): Po {
  const { count } = formsOf(po.head),
    has = new Map(po.entries.map(e => [keyOf(e), e]));
  return {
    ...po,
    entries: entries().map(e => {
      const old = has.get(keyOf(e)),
        same = old && (old.many === undefined) === (e.many === undefined);
      return {
        ...e,
        says: same ? old.says : Array<string>(e.many === undefined ? 1 : count).fill(""),
        flags: [...(same && old.flags.includes("fuzzy") ? ["fuzzy"] : []), ...e.flags],
      };
    }),
  };
}
const TOP = [
    "7day Pantry, the texts of the app. Each has its English (msgid) and its translation (msgstr).",
    "Keep every {name} in braces as it is. docs/WRITING.md says how the texts should read.",
  ],
  headOf = (l: string, plural: string) => ({
    "Project-Id-Version": "7day Pantry",
    Language: l,
    "MIME-Version": "1.0",
    "Content-Type": "text/plain; charset=UTF-8",
    "Content-Transfer-Encoding": "8bit",
    "Plural-Forms": plural,
  });
/** For a translation tool, which starts a new language from it. */
export const template = () =>
  writePo({
    top: TOP,
    head: headOf("", "nplurals=INTEGER; plural=EXPRESSION;"),
    entries: entries().map(e => ({ ...e, says: e.many === undefined ? [""] : ["", ""] })),
  });
/** The plural rules of gettext, by how the language counts (its categories in Unicode's CLDR). */
const RULES: [like: string[], rule: string][] = [
  [["ja", "ko", "zh", "vi", "th", "id", "ms"], "nplurals=1; plural=0;"],
  [["fr", "pt"], "nplurals=2; plural=(n > 1);"],
  [
    ["ru", "uk", "be"],
    "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2);",
  ],
  [
    ["sr", "hr", "bs"],
    "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2);",
  ],
  [["pl"], "nplurals=3; plural=(n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2);"],
  [["cs", "sk"], "nplurals=3; plural=(n==1 ? 0 : n>=2 && n<=4 ? 1 : 2);"],
  [["ro"], "nplurals=3; plural=(n==1 ? 0 : n==0 || (n%100>0 && n%100<20) ? 1 : 2);"],
  [
    ["lt"],
    "nplurals=3; plural=(n%10==1 && (n%100<11 || n%100>19) ? 0 : n%10>=2 && n%10<=9 && (n%100<11 || n%100>19) ? 1 : 2);",
  ],
  [["lv"], "nplurals=3; plural=(n%10==0 || (n%100>=11 && n%100<=19) ? 0 : n%10==1 && n%100!=11 ? 1 : 2);"],
  [["sl"], "nplurals=4; plural=(n%100==1 ? 0 : n%100==2 ? 1 : n%100==3 || n%100==4 ? 2 : 3);"],
  [["he"], "nplurals=3; plural=(n==1 ? 0 : n==2 ? 1 : 2);"],
  [["ga"], "nplurals=5; plural=(n==1 ? 0 : n==2 ? 1 : n>=3 && n<=6 ? 2 : n>=7 && n<=10 ? 3 : 4);"],
  [["ar"], "nplurals=6; plural=(n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n%100>=3 && n%100<=10 ? 3 : n%100>=11 ? 4 : 5);"],
];
export const pluralRule = (l: string) =>
  RULES.find(([like]) => like.includes(l.split("-")[0]!))?.[1] ?? "nplurals=2; plural=(n != 1);";
export const newPo = (l: string): Po => upToDate({ top: TOP, head: headOf(l, pluralRule(l)), entries: [] });

export const ALL_FILES = () => [
  { file: fileURLToPath(new URL("../web/src/languages/app.pot", import.meta.url)), text: template() },
  ...Object.keys(OTHERS).map(l => ({ file: fileOf(l), text: writePo(upToDate(poOf(l))) })),
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, l] = process.argv.slice(2);
  if (what === "--all")
    for (const [k, u] of wordsInCode().all)
      console.log(`${JSON.stringify(k)}\t${u.more ? "more\t" : ""}${u.at.join(" ")}`);
  else if (what === "--new") {
    if (!l || !/^[a-z]{2,3}(?:-[A-Z][A-Za-z]+)*$/.test(l)) throw new Error("say which: --new pt-BR");
    if (existsSync(fileOf(l))) throw new Error(`${fileOf(l)} is there already`);
    writeFileSync(fileOf(l), writePo(newPo(l)));
    console.log(`${fileOf(l)} is there to translate. Then the language goes into web/src/languages.ts.`);
  } else {
    if (what === "--write") for (const { file, text } of ALL_FILES()) writeFileSync(file, text);
    for (const l of Object.keys(OTHERS)) {
      const { words } = languageFile(l),
        { all } = wordsInCode(),
        lacks = [...all.keys()].filter(k => !Object.hasOwn(words, k)),
        unused = Object.keys(words).filter(k => !all.has(k));
      console.log(`${l}: ${Object.keys(words).length} texts, ${lacks.length} to translate, ${unused.length} not used`);
      for (const k of lacks) console.log(`  to translate: ${k}`);
      for (const k of unused) console.log(`  not used: ${k}`);
    }
  }
}
