// What may use what (DESIGN.md, "The parts"): no two files import each other, by themselves or round a corner, and each
// part imports only from the parts below it. Types don't count: nothing of them is left when the code runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${extra})`}`);
};
/** Each part, and the parts it may import from beside itself. */
const PARTS: Record<string, string[]> = {
  shared: [],
  "server/src": ["shared"],
  gateway: ["shared"],
  "web/src": ["shared"],
};
const partOf = (file: string) => Object.keys(PARTS).find(p => file.startsWith(`${p}/`)) ?? file;

const uses = new Map<string, string[]>();
for (const part of Object.keys(PARTS))
  for (const f of fs.readdirSync(path.join(root, part), { recursive: true }) as string[]) {
    const file = path.posix.join(part, f.replaceAll(path.sep, "/"));
    if (!/\.tsx?$/.test(file) || file.endsWith(".d.ts") || file.includes("module_bindings")) continue;
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest);
    const to: string[] = [];
    for (const s of source.statements) {
      if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
      if (!s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier) || !s.moduleSpecifier.text.startsWith("."))
        continue;
      const names = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : s.exportClause,
        types =
          (ts.isImportDeclaration(s) ? s.importClause?.isTypeOnly : s.isTypeOnly) ||
          (!!names &&
            (ts.isNamedImports(names) || ts.isNamedExports(names)) &&
            !(ts.isImportDeclaration(s) && s.importClause?.name) &&
            names.elements.length > 0 &&
            names.elements.every(e => e.isTypeOnly));
      if (!types) to.push(path.posix.join(path.posix.dirname(file), s.moduleSpecifier.text));
    }
    uses.set(file, to);
  }
check("(the parts were read)", uses.size > 100, String(uses.size));

const up: string[] = [];
for (const [file, to] of uses)
  for (const t of to) {
    const from = partOf(file),
      into = partOf(t);
    // The one way from shared to the rules, for devices: shared/rules.mjs, which is no .ts file.
    if (into !== from && !PARTS[from]!.includes(into) && !t.includes("module_bindings")) up.push(`${file} uses ${t}`);
  }
check("each part imports only from those below it", up.length === 0, up.join("; "));

// A file is done when all it uses is done; one met again before that is in a circle.
const done = new Set<string>(),
  circles: string[] = [];
const visit = (file: string, way: string[]) => {
  if (way.includes(file)) return void circles.push([...way.slice(way.indexOf(file)), file].join(" > "));
  if (done.has(file)) return;
  for (const t of uses.get(file) ?? []) visit(t, [...way, file]);
  done.add(file);
};
for (const file of uses.keys()) visit(file, []);
check("no files import each other in a circle", circles.length === 0, circles.join("; "));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
