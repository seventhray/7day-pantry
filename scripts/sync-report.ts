// Prints the sync counts read by sync-report.sh. A time is the step it falls in: "95% within 250 ms" is what is known.
import fs from "node:fs";
import { STEPS } from "../shared/sync-stats.ts";

const set = JSON.parse(fs.readFileSync(0, "utf8"))[0] as {
  schema: { elements: { name: { some: string } }[] };
  rows: unknown[][];
};
const cols = set.schema.elements.map(e => e.name.some),
  rows = set.rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
const since = new Date(Date.now() - (Number(process.argv[2]) - 1) * 86400_000).toISOString().slice(0, 10);
const days = [...new Set(rows.map(r => String(r.day)))].filter(d => d >= since).sort();
const total = (d: string[], metric: string) => {
  const n = Array(STEPS.length + 1).fill(0) as number[];
  for (const r of rows) if (d.includes(String(r.day)) && r.metric === metric) n[Number(r.step)] += Number(r.n);
  return n;
};
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const within = (n: number[], share: number) => {
  let c = 0;
  const all = sum(n);
  if (!all) return "-";
  for (let i = 0; i < n.length; i++) {
    c += n[i];
    if (c >= all * share) return i < STEPS.length ? `${STEPS[i]} ms` : `over ${STEPS[STEPS.length - 1]} ms`;
  }
  return "-";
};
const line = (label: string, d: string[]) => {
  const s = total(d, "saves"),
    c = total(d, "catchups"),
    one = (m: string) => String(sum(total(d, m)));
  console.log(
    [
      label,
      String(sum(s)),
      within(s, 0.5),
      within(s, 0.95),
      one("waited"),
      one("refused"),
      one("missing"),
      one("reconnects"),
      within(c, 0.5),
      within(c, 0.95),
    ]
      .map((x, i) => x.padEnd([12, 7, 9, 13, 8, 9, 9, 12, 13, 13][i]))
      .join(""),
  );
};
console.log("day         saved  half in  95% in       waited  refused  missing  reconnects  caught up:   95% in");
for (const d of days) line(d, [d]);
if (days.length !== 1) line("all", days);
