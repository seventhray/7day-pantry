// How hard this computer works, for the usage page (usage.ts): the processor, the part of it that this app's programs use,
// and the graphics card. Read once a minute. What a computer doesn't tell is left out.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Sums over a time, so that two times can be added. cpu, own and gpu are seconds at full load: 30 in a minute is half of
 * the computer's processor.
 */
export type Computer = {
  seconds: number;
  cpu: number;
  /** This app's programs. */ own?: number;
  /** Seconds the graphics card was measured in. */ gpuSeconds?: number;
  gpu?: number;
  /** What the card drew. */ gpuJoules?: number;
  /** Seconds the memory was measured in, and the bytes of this app's programs times those. */ memorySeconds?: number;
  memory?: number;
};
export const plus = (a: Computer | undefined, b: Computer): Computer => {
  if (!a) return b;
  const sum = { ...a };
  for (const [k, n] of Object.entries(b) as [keyof Computer, number][]) sum[k] = (sum[k] ?? 0) + n;
  return sum;
};

export type Reading = {
  /** ms */ at: number;
  /** Of all cores, in the system's ticks. */ busy: number;
  all: number;
  /** Microseconds of processor time, by program. */ own: Map<string, number> | null;
  gpu: { share: number; watts: number } | null;
  /** Bytes. */ memory?: number;
};
/** The first line of /proc/stat. */
export function ticksOf(stat: string): { busy: number; all: number } | null {
  const n = (/^cpu +([\d ]+)/.exec(stat)?.[1] ?? "").trim().split(" ").map(Number);
  if (n.length < 8) return null;
  const all = n.slice(0, 8).reduce((a, b) => a + b, 0); // guests are in user time already
  return { all, busy: all - n[3]! - n[4]! };
}
/** What happened between two readings. null: too far apart, as after sleep, or the computer started anew. */
export function between(a: Reading, b: Reading, cores: number): Computer | null {
  const seconds = (b.at - a.at) / 1000,
    all = b.all - a.all;
  if (seconds <= 0 || seconds > 600 || all <= 0) return null;
  const c: Computer = { seconds, cpu: (Math.max(0, b.busy - a.busy) / all) * seconds };
  if (b.own) {
    let used = 0;
    // A program that was started anew counts from nothing
    for (const [name, n] of b.own) used += n - (a.own?.has(name) && a.own.get(name)! <= n ? a.own.get(name)! : 0);
    if (a.own) c.own = Math.min(seconds, used / 1e6 / cores);
  }
  if (b.memory) Object.assign(c, { memorySeconds: seconds, memory: b.memory * seconds });
  if (b.gpu)
    Object.assign(c, { gpuSeconds: seconds, gpu: (b.gpu.share / 100) * seconds, gpuJoules: b.gpu.watts * seconds });
  return c;
}

const GROUPS = "/sys/fs/cgroup";
/** The app's services beside this one (deploy/shopping-*.service), or all of the container this runs in. */
function programs(): string[] {
  try {
    const mine = /^0::(.*)$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf8"))?.[1] ?? "";
    if (mine === "/") return [GROUPS];
    if (!mine.endsWith(".service")) return [];
    const beside = path.join(GROUPS, path.dirname(mine)),
      own = path.basename(mine);
    return fs
      .readdirSync(beside)
      .filter(f => f === own || /^shopping-.*\.service$/.test(f))
      .map(f => path.join(beside, f));
  } catch {
    return [];
  }
}
/** A number of a group's: cpu.stat has its microseconds, memory.stat its bytes. */
const numberOf = (group: string, file: "cpu.stat" | "memory.stat", what: RegExp) => {
  try {
    return Number(what.exec(fs.readFileSync(path.join(group, file), "utf8"))?.[1] ?? NaN);
  } catch {
    return NaN; // it has stopped since
  }
};
const run = promisify(execFile);
let card = true;
async function graphics(): Promise<Reading["gpu"]> {
  if (!card) return null;
  try {
    const { stdout } = await run(
      "nvidia-smi",
      ["--query-gpu=utilization.gpu,power.draw", "--format=csv,noheader,nounits"],
      { timeout: 10_000 },
    );
    const [share, watts] = stdout.split("\n")[0]!.split(",").map(Number);
    return Number.isFinite(share) ? { share: share!, watts: Number.isFinite(watts) ? watts! : 0 } : null;
  } catch (e) {
    if ((e as { code?: unknown }).code === "ENOENT") card = false;
    return null;
  }
}
/** null on a computer that isn't Linux. */
export async function reading(): Promise<Reading | null> {
  let stat = "";
  try {
    stat = fs.readFileSync("/proc/stat", "utf8");
  } catch {
    return null;
  }
  const t = ticksOf(stat);
  if (!t) return null;
  const groups = programs(),
    own = new Map(
      groups
        .map((g): [string, number] => [g, numberOf(g, "cpu.stat", /^usage_usec (\d+)/m)])
        .filter(([, n]) => Number.isFinite(n)),
    ),
    // What the programs hold themselves, without the files the system keeps at hand for them
    memory = groups.reduce((n, g) => n + (numberOf(g, "memory.stat", /^anon (\d+)/m) || 0), 0);
  return { at: Date.now(), ...t, own: own.size ? own : null, gpu: await graphics(), ...(memory ? { memory } : {}) };
}
