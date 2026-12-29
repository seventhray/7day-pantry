// What may use what (DESIGN.md, "The parts"): no two files import each other, by themselves or round a corner, and each
// part imports only from the parts below it. Types don't count: nothing of them is left when the code runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { KEPT } from "../web/src/store/kept.ts";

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

// The household's rules run on every device and on the server, and have to come out the same. So nothing they use knows a
// language, or asks the browser what a word is.
const inRules = new Set<string>(),
  follow = (file: string) => {
    if (inRules.has(file)) return;
    inRules.add(file);
    for (const t of uses.get(file) ?? []) follow(t);
  };
for (const file of uses.keys()) if (file.startsWith("server/src/")) follow(file);
const tongues = [...inRules].filter(
  f =>
    /shared\/(?:letters|signs|speech|read-size|foods|ingredients|purchase|times)\.ts$/.test(f) ||
    (f.startsWith("shared/") &&
      /\bIntl\.Segmenter|toLocale(?:Upper|Lower)Case/.test(fs.readFileSync(path.join(root, f), "utf8"))),
);
check(
  "the household's rules know no language",
  inRules.size > 20 && inRules.has("shared/sizes.ts") && !tongues.length,
  tongues.join(),
);

// What the app keeps on a device is on one list, with until when: what isn't there would stay after signing out.
const kept = Object.keys(KEPT),
  named = new Set<string>();
for (const file of [...[...uses.keys()].filter(f => f.startsWith("web/src/")), "web/index.html"])
  if (!file.endsWith("/kept.ts"))
    for (const [, name] of fs.readFileSync(path.join(root, file), "utf8").matchAll(/["'`](list\.[\w.]+:?)/g))
      if (!/^list\.(?:map|filter|length|find)/.test(name!)) named.add(name!);
const unlisted = [...named].filter(n => !kept.some(k => n === k || (/[:.]$/.test(k) && n.startsWith(k)))),
  // One with a rule of its own under a name like "list.hint." is put together where it is used.
  under = (k: string) => kept.some(o => o !== k && /[:.]$/.test(o) && k.startsWith(o)),
  unused = kept.filter(k => !under(k) && ![...named].some(n => n === k || n.startsWith(k)));
check("all that is kept on a device is in web/src/store/kept.ts", named.size > 30 && !unlisted.length, unlisted.join());
check("and all that is in there is used", unused.length === 0, unused.join());

// The privacy page of 7daypantry.com and the one for everybody's own server say the same things leave a device.
const hosted = path.join(root, "deploy/privacy.html");
if (fs.existsSync(hosted)) {
  const heads = (file: string) => {
      const page = fs.readFileSync(file, "utf8");
      const from = page.indexOf('id="features"'),
        to = page.indexOf("<h2", page.indexOf('id="receipts"'));
      return [...page.slice(from, to).matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1]!);
    },
    [ours, theirs] = [heads(hosted), heads(path.join(root, "web/public/privacy.html"))];
  check(
    "both privacy pages have the same features in them",
    ours.length > 10 && ours.join() === theirs.join(),
    `${ours.join()} | ${theirs.join()}`,
  );
  const from = /^LIST_USAGE_FROM=(\S+)/m.exec(fs.readFileSync(path.join(root, "deploy/live.env"), "utf8"))?.[1] ?? "",
    said = new Date(`${from}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "long" });
  check(
    "the privacy page has the day the usage page counts from",
    fs.readFileSync(hosted, "utf8").replace(/\s+/g, " ").includes(`Starting ${said}, we also use`),
    said,
  );
}

// Words that docs/WRITING.md has another one for, in what the screens show.
const NOT_OURS = /\b(?:tick(?:ed|s)?|unticked|grey|log (?:in|out)|unable to)\b|(?<!i)\bphones?\b|[\u2013\u2014\u2192]/i,
  odd: string[] = [];
for (const file of [...uses.keys()].filter(f => /^web\/src\/(?:screens|store)\//.test(f))) {
  const source = ts.createSourceFile(
      file,
      fs.readFileSync(path.join(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
    ),
    look = (n: ts.Node) => {
      const said =
        ts.isJsxText(n) || ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n);
      if (said && / /.test(n.text.trim()) && /^[\s]*[A-Z]|[.?]\s*$/.test(n.text) && NOT_OURS.test(n.text))
        odd.push(`${file}: ${n.text.trim().replace(/\s+/g, " ")}`);
      ts.forEachChild(n, look);
    };
  look(source);
}
check("the screens use the app's own words", odd.length === 0, odd.join(" | "));

// The shapes of the app: a corner is one of theme.css's four, or round. Pages have lines and no boxes, so what has an outline
// is a button, a field, or floats over the page.
const shapes: string[] = [];
for (const f of fs.readdirSync(path.join(root, "web/src/style"))) {
  const css = fs.readFileSync(path.join(root, "web/src/style", f), "utf8");
  for (const [, name, inside] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const [, r] of inside!.matchAll(/border-radius: ([^;]+);/g))
      if (
        !/^(?:var\(--(?:small-|card-|sheet-)?radius\)|50%|999px|inherit|0|\s)+$/.test(r!) &&
        !/wordmark|picker-hue|bottombar/.test(name!)
      )
        shapes.push(`${f}: ${name!.trim().split("\n").at(-1)} ${r}`);
}
check("every corner in the app is one of four, or round", shapes.length === 0, shapes.join("; "));

// Every region: a date or number is written by locale.ts and writing.ts, and a layout says start and end, so it also fits a language
// written from the right.
const fixed: string[] = [];
for (const file of [...uses.keys()].filter(
  f => f.startsWith("web/src/") && !/^web\/src\/(?:locale|writing)\.ts$/.test(f),
))
  for (const [found] of fs
    .readFileSync(path.join(root, file), "utf8")
    .matchAll(/toLocale(?:Date|Time)?String\(|new Intl\.(?:NumberFormat|DateTimeFormat|Collator)\(/g))
    fixed.push(`${file}: ${found}`);
check("dates and numbers are written in one place", fixed.length === 0, fixed.join("; "));
const sided: string[] = [];
for (const f of fs.readdirSync(path.join(root, "web/src/style")))
  for (const [found] of fs
    .readFileSync(path.join(root, "web/src/style", f), "utf8")
    .matchAll(
      /(?:margin|padding|border)-(?:left|right)[^;]*;|\n\s*(?:left|right): (?!50%)[^;]+;|text-align: (?:left|right)/g,
    ))
    sided.push(`${f}: ${found.trim()}`);
check("the layout says start and end, not left and right", sided.length === 0, sided.join("; "));

// Suites run side by side, and two that listen at the same port only pass by luck. 4280 and 4291 are npm run dev's.
const ports = new Map<string, Set<string>>();
for (const f of fs.readdirSync(path.join(root, "tests")).filter(f => f.endsWith(".test.ts")))
  for (const [, port] of fs
    .readFileSync(path.join(root, "tests", f), "utf8")
    .matchAll(/(?:127\.0\.0\.1:|localhost:|PORT: "|PORT = |listen\()(\d{4})\b/g))
    if (!["4280", "4291", "3011"].includes(port!)) ports.set(port!, (ports.get(port!) ?? new Set()).add(f));
const twice = [...ports].filter(([, by]) => by.size > 1).map(([port, by]) => `${port}: ${[...by].join(", ")}`);
check("no two suites listen at the same port", ports.size > 10 && twice.length === 0, twice.join("; "));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
