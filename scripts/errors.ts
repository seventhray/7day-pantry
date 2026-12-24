// Prints the error reports (gateway/errors.ts), the newest last, with places in the code given as in the source:
//   node scripts/errors.ts [how many, 20 by default]
//   node scripts/errors.ts --notify      an alert when there are new ones (shopping-feedback.timer): how many, not what
//   node scripts/errors.ts --clear       all fixed: start over
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { KEEP_MS, MAPS, readFaults, writeFaults, type Fault } from "../gateway/errors.ts";
import { NOTIFY } from "../gateway/settings.ts";

/**
 * Places in the built app's one long line, as places in the source: each version's maps are kept when it is deployed
 * (deploy.sh).
 */
async function inSource(f: Fault): Promise<string[]> {
  const dir = path.join(MAPS, f.version),
    lines = f.stack.split("\n").filter(Boolean);
  if (!/^[\w.-]+$/.test(f.version) || !fs.existsSync(dir)) return lines;
  const { SourceMap } = await import("node:module");
  return lines.map(l => {
    const m = l.match(/^(.*?)([\w.-]+\.js):(\d+):(\d+)$/),
      file = m && path.join(dir, `${m[2]}.map`);
    if (!m || !file || !fs.existsSync(file)) return l;
    const e = new SourceMap(JSON.parse(fs.readFileSync(file, "utf8"))).findEntry(
      Number(m[3]) - 1,
      Number(m[4]) - 1,
    ) as { originalSource?: string; originalLine?: number; name?: string };
    return e.originalSource
      ? `${e.name || m[1]!.trim()} ${e.originalSource.replace(/^(?:\.\.\/)+/, "")}:${e.originalLine! + 1}`.trim()
      : l;
  });
}

const arg = process.argv[2] ?? "",
  all = readFaults();
if (arg === "--clear") {
  writeFaults([]);
  console.log(`${all.length} cleared.`);
} else if (arg === "--notify") {
  // Also what has not come back in 90 days goes, whether or not anything new comes in (the privacy policy says so).
  const old = all.filter(f => Date.now() - f.last >= KEEP_MS);
  if (old.length) writeFaults(readFaults().filter(f => Date.now() - f.last < KEEP_MS));
  const fresh = all.filter(f => !f.told);
  if (fresh.length) {
    if (!NOTIFY) throw new Error("LIST_NOTIFY isn't set");
    execFileSync(NOTIFY, [
      `7day Pantry: ${fresh.length} new ${fresh.length === 1 ? "error" : "errors"}`,
      "Read with: node scripts/errors.ts",
    ]);
    const ids = new Set(fresh.map(f => f.id));
    writeFaults(readFaults().map(f => (ids.has(f.id) ? { ...f, told: true } : f)));
  }
} else {
  if (!all.length) console.log("No errors reported.");
  for (const f of all.slice(-(Number(arg) || 20)))
    console.log(
      `${new Date(f.last).toLocaleString()}  ${f.kind}, ${f.n} ${f.n === 1 ? "time" : "times"} since ${new Date(f.first).toLocaleDateString()}\n  ${f.message}\n${(await inSource(f)).map(l => `    ${l}`).join("\n")}\n  ${[f.phones.join(", "), `version ${f.versions.join(", ")}`, f.doing].filter(Boolean).join(" · ")}\n`,
    );
}
