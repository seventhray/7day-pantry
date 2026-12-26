// The queues for reading what people send. Each has one reader process (reader.ts) that does one job at a time; the
// rest wait in order. A job can be cancelled while it waits or while it is read: reading stops by ending the process,
// and the next job gets a new one. Limits are per household, so one household can't fill a queue others are waiting in.
import { fileURLToPath } from "node:url";
import { fork, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import type { Answer, Task } from "./reader.ts";
import { FOR_READER } from "./settings.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const READER = fileURLToPath(new URL("./reader.ts", import.meta.url));
const KEEP_MS = 600_000,
  GONE_MS = 180_000,
  DAY_MS = 86_400_000,
  KEPT = 12,
  IDLE_MS = 300_000,
  HOUR = 3600_000;
export const HOUSEHOLD_JOBS = 3; // one household's jobs waiting or being read in a queue

/** lasting: read whether or not the phone still asks, and kept a day for it (a receipt). */
export type Job = {
  lasting: boolean;
  phone: string;
  household: string;
  state: "waiting" | "reading" | "done" | "failed";
  at: number;
  asked: number;
  task: Task | null;
  kind: Task["kind"];
  /** When its reading began. */ began?: number;
  /** The answer, or what is read so far. */ json?: string;
  why?: "slow" | "broken" | "cancelled";
  settled: () => void;
  finished: Promise<void>;
};
export type Refusal = "busy" | "household" | "hourly";
type Limits = {
  name: string;
  timeoutMs: number;
  maxWaiting: number;
  perHour: number;
  /** One is in line. */ added?: () => void;
  /** One was read, or wasn't: how long it waited and took. One that was cancelled is no failure. */
  done?: (kind: Task["kind"], waited: number, took: number, ok: boolean) => void;
};

export class Queue {
  private jobs = new Map<string, Job>();
  private line: string[] = []; // waiting, in order
  private running = "";
  private child: ChildProcess | null = null;
  private timer: NodeJS.Timeout | undefined;
  private coming = new Map<string, number>(); // household -> uploads on their way in
  private times = new Map<string, number[]>(); // household -> jobs in the last hour
  private limits: Limits;

  constructor(limits: Limits) {
    this.limits = limits;
    setInterval(() => this.sweep(), 60_000).unref();
  }

  /**
   * Room for one more from this household? Asked before its upload is read, and holds the place until add() or leave().
   */
  enter(household: string): Refusal | null {
    const now = Date.now(),
      times = (this.times.get(household) ?? []).filter(t => now - t < HOUR);
    const mine =
      [...this.jobs.values()].filter(j => j.household === household && (j.state === "waiting" || j.state === "reading"))
        .length + (this.coming.get(household) ?? 0);
    if (mine >= HOUSEHOLD_JOBS) return "household";
    if (times.length >= this.limits.perHour) return "hourly";
    if (this.line.length + [...this.coming.values()].reduce((a, b) => a + b, 0) >= this.limits.maxWaiting)
      return "busy";
    this.coming.set(household, (this.coming.get(household) ?? 0) + 1);
    this.times.set(household, [...times, now]); // counted from here on: an upload that never ends holds a place too
    return null;
  }
  leave(household: string) {
    const n = (this.coming.get(household) ?? 0) - 1;
    if (n > 0) this.coming.set(household, n);
    else this.coming.delete(household);
  }
  /** Put a job in line, in the place enter() held. */
  add(phone: string, household: string, task: Task, lasting = false): string {
    this.leave(household);
    // Answers nobody came for: a household has at most this many, the oldest go first.
    const old = [...this.jobs].filter(
      ([, j]) => j.lasting && j.household === household && (j.state === "done" || j.state === "failed"),
    );
    for (const [id] of old.slice(0, Math.max(0, old.length - KEPT + 1))) this.jobs.delete(id);
    const id = crypto.randomBytes(12).toString("base64url"),
      now = Date.now();
    let settled = () => {};
    const finished = new Promise<void>(r => {
      settled = r;
    });
    this.jobs.set(id, {
      lasting,
      phone,
      household,
      state: "waiting",
      at: now,
      asked: now,
      task,
      kind: task.kind,
      settled,
      finished,
    });
    this.line.push(id);
    this.limits.added?.();
    this.next();
    return id;
  }
  /** This phone's job; asking for it says someone still waits for the answer. */
  get(id: string, phone: string): Job | null {
    const j = this.jobs.get(id);
    if (!j || j.phone !== phone) return null;
    j.asked = Date.now();
    return j;
  }
  /** How many wait or are being read. */
  get length() {
    return this.line.length + (this.running ? 1 : 0);
  }
  /** How many are read before this one. */
  ahead(id: string) {
    return Math.max(0, this.line.indexOf(id)) + (this.running ? 1 : 0);
  }

  cancel(id: string, phone: string): boolean {
    const j = this.get(id, phone);
    if (!j) return false;
    if (j.state === "waiting") this.line = this.line.filter(x => x !== id);
    if (this.running === id) this.stopReader();
    this.settle(id, { state: "failed", why: "cancelled" });
    this.jobs.delete(id);
    return true;
  }

  private settle(id: string, end: Pick<Job, "state" | "json" | "why">) {
    const j = this.jobs.get(id);
    if (this.running === id) {
      this.running = "";
      clearTimeout(this.timer);
    }
    if (j && (j.state === "waiting" || j.state === "reading")) {
      if (j.began)
        this.limits.done?.(
          j.kind,
          j.began - j.at,
          Date.now() - j.began,
          end.state === "done" || end.why === "cancelled",
        );
      Object.assign(j, end, { task: null, at: Date.now() });
      j.settled();
    }
    this.next();
  }

  private next() {
    if (this.running) return;
    clearTimeout(this.timer);
    let id = this.line.shift();
    // Nobody has asked for three minutes: the phone gave up.
    while (id && !this.jobs.get(id)!.lasting && Date.now() - this.jobs.get(id)!.asked > GONE_MS) {
      this.jobs.get(id)!.settled();
      this.jobs.delete(id);
      id = this.line.shift();
    }
    if (!id) {
      this.timer = setTimeout(() => this.stopReader(), IDLE_MS);
      this.timer.unref();
      return;
    }
    const j = this.jobs.get(id)!,
      reading = id;
    this.running = id;
    j.state = "reading";
    j.began = Date.now();
    const child = (this.child ??= this.startReader());
    this.timer = setTimeout(() => {
      console.error(`${this.limits.name}: stopped after ${this.limits.timeoutMs / 1000} s`);
      this.stopReader();
      this.settle(reading, { state: "failed", why: "slow" });
    }, this.limits.timeoutMs);
    child.send(j.task!, e => {
      if (e && this.running === reading) {
        this.stopReader();
        this.settle(reading, { state: "failed", why: "broken" });
      }
    });
    j.task = null; // the photo or file is the reader's now
  }

  private startReader(): ChildProcess {
    const env: NodeJS.ProcessEnv = {};
    for (const k of ["PATH", ...FOR_READER]) if (process.env[k] !== undefined) env[k] = process.env[k];
    const child = fork(READER, {
      env,
      serialization: "advanced",
      execArgv: ["--permission", `--allow-fs-read=${ROOT}`, "--max-old-space-size=512"],
    });
    child.on("message", (a: Answer) => {
      if (child !== this.child || !this.running) return;
      if (a.log) (a.ok ? console.log : console.error)(`${this.limits.name}: ${a.log}`);
      this.settle(
        this.running,
        a.ok ? { state: "done", json: a.json } : { state: "failed", why: a.slow ? "slow" : "broken" },
      );
    });
    child.on("error", e => console.error(`${this.limits.name} reader:`, e.message));
    // Out of memory, or a crash: that job fails, and the next one gets a new reader.
    child.on("exit", code => {
      if (child !== this.child) return;
      this.child = null;
      if (this.running) {
        console.error(`${this.limits.name}: the reader stopped (${code})`);
        this.settle(this.running, { state: "failed", why: "broken" });
      }
    });
    return child;
  }
  private stopReader() {
    const c = this.child;
    this.child = null;
    c?.kill("SIGKILL");
  }

  private sweep() {
    const now = Date.now(),
      reading = this.jobs.get(this.running);
    if (reading && !reading.lasting && now - reading.asked > GONE_MS) this.cancel(this.running, reading.phone);
    for (const [id, j] of this.jobs)
      if ((j.state === "done" || j.state === "failed") && now - j.at > (j.lasting ? DAY_MS : KEEP_MS))
        this.jobs.delete(id);
    for (const [h, times] of this.times) if (!times.some(t => now - t < HOUR)) this.times.delete(h);
  }
}
