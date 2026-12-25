// The shared list of prices (gateway/prices.ts):
//   node scripts/prices.ts [words]     every line, or those with these words, and what it cost in which month
// node scripts/names.ts --remove <name> takes a name out of this list too.
import { readPrices } from "../gateway/prices.ts";
import { pricesOut } from "../shared/shared-prices.ts";

const words = process.argv.slice(2).join(" ").toLowerCase(),
  lines = readPrices();
for (const l of lines) {
  const says = [
    l.store,
    l.text,
    l.code,
    l.names.map(n => `${n.name} (${n.marks.length})`).join(", "),
    l.prices
      .map(p => `${p.month} ${p.cents} ${p.currency}${p.per && `/${p.per}`}${p.times > 1 ? ` ×${p.times}` : ""}`)
      .join(", "),
    pricesOut([l]).length ? "handed out" : "not handed out",
  ].join("  ");
  if (says.toLowerCase().includes(words)) console.log(says);
}
console.log(`${lines.length} lines.`);
