// The texts in the app's code that a language's file has to have (web/src/words.ts), and what the files lack.
//   node scripts/words.ts          what is missing or no longer used, by language
//   node scripts/words.ts --all    every text, with where it is used
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Words } from "../web/src/words.ts";

const SRC = fileURLToPath(new URL("../web/src/", import.meta.url));
export type Use = { more: boolean; at: string[] };

/** Every text the code says with t, many, rich or w. more: it needs a form for one and a form for more. */
export function wordsInCode() {
  const all = new Map<string, Use>(),
    /** t(x) and the like, where x is no text: it has to be one marked with w. */ loose: string[] = [];
  for (const f of readdirSync(SRC, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f) || /^(?:module_bindings|languages)\/|^words\.ts$/.test(f)) continue;
    const src = ts.createSourceFile(f, readFileSync(path.join(SRC, f), "utf8"), ts.ScriptTarget.Latest, true),
      add = (n: ts.Node, text: string, more: boolean) => {
        const u = all.get(text) ?? { more: false, at: [] };
        u.more ||= more;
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
          const found = texts(arg);
          for (const s of found) add(n, s.text, said === "many" || said === "pair");
          if (!found.length) loose.push(`${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        }
      }
      ts.forEachChild(n, look);
    };
    look(src);
  }
  return { all, loose };
}

export const languageFile = async (l: string): Promise<Words> =>
  (await import(new URL(`../web/src/languages/${l}.ts`, import.meta.url).href)).default;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { all } = wordsInCode();
  if (process.argv.includes("--all"))
    for (const [k, u] of all) console.log(`${JSON.stringify(k)}\t${u.more ? "more\t" : ""}${u.at.join(" ")}`);
  else
    for (const l of ["es", "fr", "de"]) {
      const has = await languageFile(l),
        lacks = [...all.keys()].filter(k => !Object.hasOwn(has, k)),
        unused = Object.keys(has).filter(k => !all.has(k));
      console.log(`${l}: ${Object.keys(has).length} texts, ${lacks.length} missing, ${unused.length} not used`);
      for (const k of lacks) console.log(`  missing: ${k}`);
      for (const k of unused) console.log(`  not used: ${k}`);
    }
}
