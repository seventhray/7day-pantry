// Every table of the module has its place when the database is made anew (scripts/fresh-tables.ts)
import fs from "node:fs";
import { LEFT, TABLES, WORDS } from "../scripts/fresh-tables.ts";
const at = new URL("../server/src/", import.meta.url),
  src = fs
    .readdirSync(at)
    .map(f => fs.readFileSync(new URL(f, at), "utf8"))
    .join("\n"),
  there = [...src.matchAll(/= table\(\s*\{\s*name: "([a-z_]+)"/g)].map(m => m[1]!),
  lists = [TABLES, WORDS, Object.keys(LEFT)],
  all = lists.flat();
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${extra})`}`);
  },
  camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
check(
  "each table of the module is carried over, left behind for a reason, or has to be empty",
  there.length > 50 && there.every(t => all.includes(t)),
  there.filter(t => !all.includes(t)).join(),
);
check("…each in one of the three", new Set(all).size === all.length);
check(
  "…and none that is not there any more",
  all.every(t => there.includes(t)),
  all.filter(t => !there.includes(t)).join(),
);
const carried = [.../const CARRIED = \[([^\]]+)\]/.exec(src)![1]!.matchAll(/"(\w+)"/g)].map(m => m[1]!);
check(
  "the module takes all that is carried",
  TABLES.every(t => carried.includes(camel(t))),
  TABLES.filter(t => !carried.includes(camel(t))).join(),
);
// An encrypted household's screens read these from the phone's own state (web/src/sealed.ts): one left out stops the
// app
{
  const read = (f: string) => fs.readFileSync(new URL(`../web/src/${f}`, import.meta.url), "utf8"),
    sealed = read("sealed.ts"),
    rows = read("store/rows.ts"),
    body = rows.slice(rows.indexOf("function fromServer("), rows.indexOf("/** With no connection yet"));
  const has = new Set(
      [.../export const WORDS = \[([^\]]*)\]/.exec(sealed)![1]!.matchAll(/"(\w+)"/g)]
        .map(m => `my${m[1]}`)
        .concat([...sealed.matchAll(/^    (my\w+): \(\) =>/gm)].map(m => m[1]!)),
    ),
    used = [...new Set([...body.matchAll(/db\.(my\w+)/g)].map(m => m[1]!))];
  const none = used.filter(u => !has.has(u));
  check(
    "every view the screens read is there for an encrypted household too",
    used.length > 15 && !none.length,
    `${used.length} read, not there: ${none.join()}`,
  );
}
process.exit(failed ? 1 : 0);
