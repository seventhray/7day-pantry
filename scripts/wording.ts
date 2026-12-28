// What people suggest for the app's translations (gateway/wording.ts), to read and to take over.
//   node scripts/wording.ts                     on the server: each suggestion with a number, the English and what the app says now
//   node scripts/wording.ts --json              the same as data, for the computer with the code:
//     ssh server 'cd shopping-list && node scripts/wording.ts --json' > suggested.json
//   node scripts/wording.ts suggested.json --take 1,4    puts these into the languages' files there
//   node scripts/wording.ts --read 1-9          on the server: takes these out, once they have been read
import { readFileSync, writeFileSync } from "node:fs";
import { readWordings, writeWordings } from "../gateway/wording.ts";
import { fits, type Suggested } from "../shared/wording.ts";
import { formsOf, keyOf, readPo, writePo } from "./po.ts";
import { fileOf, languageFile } from "./words.ts";

const args = process.argv.slice(2),
  file = args.find(a => a.endsWith(".json")),
  after = (what: string) => args[args.indexOf(what) + 1] ?? "";
const all = file ? (JSON.parse(readFileSync(file, "utf8")) as Suggested[]) : readWordings();
/** "1,4-6" */
const picked = (list: string) =>
  new Set(
    list.split(",").flatMap(p => {
      const [a, b = a] = p.split("-").map(Number);
      if (!a || !b || b > all.length) throw new Error(`which of the ${all.length}? 1,4-6`);
      return Array.from({ length: b - a + 1 }, (_, i) => a + i);
    }),
  );
const now = (s: Suggested) => {
  try {
    return languageFile(s.language).words[s.key];
  } catch {
    return undefined; // a language that isn't here
  }
};

if (args.includes("--json")) console.log(JSON.stringify(all));
else if (args.includes("--take")) {
  for (const n of picked(after("--take"))) {
    const s = all[n - 1]!,
      po = readPo(readFileSync(fileOf(s.language), "utf8")),
      e = po.entries.find(e => keyOf(e) === s.key),
      says = [s.text].flat();
    if (!e || !fits(s.key, s.text) || says.length !== (e.many === undefined ? 1 : formsOf(po.head).count)) {
      console.log(`${n}: the app has no such text any more`);
      continue;
    }
    e.says = says;
    writeFileSync(fileOf(s.language), writePo(po));
    console.log(`${n}: ${s.language}, ${says.join(" / ")}`);
  }
} else if (args.includes("--read")) {
  const gone = picked(after("--read"));
  writeWordings(all.filter((_, i) => !gone.has(i + 1)));
  console.log(`${gone.size} taken out, ${all.length - gone.size} left.`);
} else {
  for (const [i, s] of all.entries())
    console.log(
      [
        `${i + 1}. ${s.language}, ${s.marks.length} ${s.marks.length === 1 ? "device" : "devices"}, ${s.month}`,
        `   English    ${s.key}`,
        `   now        ${[now(s) ?? "not in the app"].flat().join(" / ")}`,
        `   suggested  ${[s.text].flat().join(" / ")}`,
      ].join("\n"),
    );
  console.log(`${all.length} ${all.length === 1 ? "suggestion" : "suggestions"}.`);
}
