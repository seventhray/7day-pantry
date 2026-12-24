// The error reports phones send, and the gateway's own errors: one entry a fault, with how often, since when, in which
// versions and on what kinds of phone. Nothing says whose phone it was. Kept in a file, not in the database, so a
// report gets through when the database is what broke. scripts/errors.ts prints them.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asReport, sameFault, type ErrorReport } from "../shared/errors.ts";

const STATE = path.join(os.homedir(), ".local/state/shopping-list");
export const ERRORS_FILE = process.env.LIST_ERRORS ?? path.join(STATE, "reports/errors.json"),
  MAPS = process.env.LIST_MAPS ?? path.join(STATE, "maps");
export type Fault = ErrorReport & {
  id: string;
  n: number;
  first: number;
  last: number;
  versions: string[];
  phones: string[];
  told: boolean;
};
const MAX_FAULTS = 300;
/** What has not come back for this long goes (the privacy policy says so). */
export const KEEP_MS = 90 * 86_400_000;

export const readFaults = (file = ERRORS_FILE): Fault[] => {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
export function writeFaults(all: Fault[], file = ERRORS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
/** Add one report. A fault that comes back in a new version is news again. */
export function addReport(v: unknown, file = ERRORS_FILE, now = Date.now()): boolean {
  const r = asReport(v);
  if (!r) return false;
  const all = readFaults(file).filter(f => now - f.last < KEEP_MS),
    id = crypto.createHash("sha256").update(sameFault(r)).digest("hex").slice(0, 12),
    old = all.find(f => f.id === id);
  if (old)
    Object.assign(old, {
      ...r,
      n: old.n + 1,
      last: now,
      told: old.told && old.versions.includes(r.version),
      versions: [...new Set([...old.versions, r.version])].slice(-10),
      phones: [...new Set([...old.phones, r.phone])].slice(-10),
    });
  else all.push({ ...r, id, n: 1, first: now, last: now, versions: [r.version], phones: [r.phone], told: false });
  writeFaults(all.sort((a, b) => a.last - b.last).slice(-MAX_FAULTS), file);
  return true;
}
