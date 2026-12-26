// The shared list of receipt names (gateway/names.ts):
//   node scripts/names.ts [words]              every line, or those with these words, and how many devices gave each name
//   node scripts/names.ts --remove <name>      take a name out, here and of the prices, and don't take it in again
//   node scripts/names.ts --review             let the language model look at the new ones now, not within the hour
import { reviewNames } from "../gateway/names-model.ts";
import { readNames, writeNames } from "../gateway/names.ts";
import { readPrices, writePrices } from "../gateway/prices.ts";
import { LLM } from "../gateway/settings.ts";
import { handedOut, namesOf } from "../shared/shared-names.ts";

const [arg = "", ...more] = process.argv.slice(2),
  kept = readNames();
if (arg === "--remove") {
  const name = more.join(" ").trim().toLowerCase();
  if (!name) throw new Error("Which name?");
  let n = 0;
  for (const l of kept.lines) {
    const left = l.names.filter(x => x.name.toLowerCase() !== name);
    n += l.names.length - left.length;
    l.names = left;
    if (l.guess?.name.toLowerCase() === name) {
      l.guess.name = "";
      n++;
    }
  }
  writeNames({ lines: kept.lines.filter(l => l.names.length || l.guess), never: [...new Set([...kept.never, name])] });
  const prices = readPrices(),
    left = prices.map(l => ({ ...l, names: l.names.filter(x => x.name.toLowerCase() !== name) }));
  if (prices.length) writePrices(left.filter(l => l.names.length));
  console.log(`Taken out of ${n} ${n === 1 ? "line" : "lines"}.`);
} else if (arg === "--review") {
  if (!LLM) throw new Error("LIST_LLM isn't set");
  const n = await reviewNames();
  console.log(`${n} ${n === 1 ? "line" : "lines"} looked at.`);
} else {
  const words = [arg, ...more].join(" ").toLowerCase();
  for (const l of kept.lines) {
    const out = namesOf(l).map(([name]) => name),
      row = handedOut([l])[0],
      without = [!row?.[1] && "words", l.code && !row?.[2] && "number"].filter(Boolean).join(" and "),
      said = (n: (typeof l.names)[number]) => (n.fits === undefined ? "" : n.fits ? ", fits" : ", doesn't fit"),
      says = [
        l.store || "any store",
        l.text,
        l.code,
        l.names.map(n => `${n.name} (${n.marks.length}${said(n)})`).join(", "),
        ...(l.names.length
          ? [`handed out: ${(row && out.join(", ")) || "none"}${row && without ? `, without the ${without}` : ""}`]
          : []),
        ...(l.guess ? [`the model read: ${l.guess.name || "nothing"}`] : []),
      ].join("  ");
    if (says.toLowerCase().includes(words)) console.log(says);
  }
  console.log(`${kept.lines.length} lines, ${kept.lines.reduce((a, l) => a + l.names.length, 0)} names.`);
}
