// How much work the server has, for the usage page (scripts/usage.ts): the photos and names it read, how long they waited
// and took, and the data that went in and out. One set of totals a day, with nothing of who asked. Off without
// LIST_USAGE_FROM.
import fs from "node:fs";
import type { Server } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { ERRORS_FILE } from "./errors.ts";
import { USAGE_FROM } from "./settings.ts";

export const WORK_FILE = path.join(path.dirname(ERRORS_FILE), "work.json");
/** Receipt photos, pictures of lists and recipes, names asked of the language model, and corrected names it checked. */
export const KINDS = ["receipts", "pictures", "names", "reviews"] as const;
export type Kind = (typeof KINDS)[number];
/** Of one kind: how many, how many of them failed, and the milliseconds all of them waited and took together. */
export type Done = { n: number; failed: number; waited: number; took: number };
export type WorkDay = {
  day: string;
  done: Partial<Record<Kind, Done>>;
  /** The most that waited or were read at one time. */ most: number;
  /** Bytes. */ received: number;
  sent: number;
};
/** waiting: how many wait or are read now. */
export type Work = { days: WorkDay[]; waiting: number };

const KEPT = 40; // days: the usage page takes them over long before
export const readWork = (file = WORK_FILE): Work =>
  fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Work) : { days: [], waiting: 0 };

/** Counts for one file. on: whether it may count on this day. */
export class Meter {
  private work: Work;
  private changed = false;
  private open = new Map<Socket, { read: number; written: number }>();
  private lines = new Map<string, () => number>();
  private file: string;
  private on: (day: string) => boolean;
  constructor(file: string, on: (day: string) => boolean) {
    this.file = file;
    this.on = on;
    try {
      this.work = readWork(file);
    } catch {
      this.work = { days: [], waiting: 0 }; // a file that can't be read must not keep the server from starting
    }
  }
  private today(now = Date.now()): WorkDay | null {
    const day = new Date(now).toISOString().slice(0, 10);
    if (!this.on(day)) return null;
    let d = this.work.days.find(x => x.day === day);
    if (!d) {
      d = { day, done: {}, most: 0, received: 0, sent: 0 };
      this.work.days = [...this.work.days, d].slice(-KEPT);
    }
    this.changed = true;
    return d;
  }
  /** One was read, or wasn't. */
  did(kind: Kind, waited: number, took: number, ok: boolean) {
    const d = this.today();
    if (!d) return;
    const sum = (d.done[kind] ??= { n: 0, failed: 0, waited: 0, took: 0 });
    sum.n++;
    if (!ok) sum.failed++;
    sum.waited += Math.round(waited);
    sum.took += Math.round(took);
  }
  /** A line that things wait in: length says how many now. Call the answer whenever one is added. */
  line(name: string, length: () => number) {
    this.lines.set(name, length);
    return () => {
      const d = this.today();
      if (d) d.most = Math.max(d.most, this.waiting());
    };
  }
  private waiting = () => [...this.lines.values()].reduce((n, f) => n + f(), 0);
  /** The data of every connection from now on. */
  watch(server: Server) {
    server.on("connection", (s: Socket) => {
      this.open.set(s, { read: 0, written: 0 });
      s.once("close", () => {
        this.measure(s);
        this.open.delete(s);
      });
    });
  }
  private measure(s: Socket) {
    const was = this.open.get(s);
    if (!was) return;
    const read = s.bytesRead,
      written = s.bytesWritten;
    if (read === was.read && written === was.written) return;
    const d = this.today();
    if (d) {
      d.received += read - was.read;
      d.sent += written - was.written;
    }
    this.open.set(s, { read, written });
  }
  save() {
    for (const s of this.open.keys()) this.measure(s);
    const waiting = this.waiting();
    if (!this.changed && waiting === this.work.waiting) return;
    this.work.waiting = waiting;
    if (!this.work.days.length) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.work), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
    this.changed = false;
  }
}

export const meter = new Meter(WORK_FILE, day => !!USAGE_FROM && day >= USAGE_FROM);
/** Counting never gets in the way of the work. */
export const saveWork = () => {
  try {
    meter.save();
  } catch (e) {
    console.error("work:", e instanceof Error ? e.message : e);
  }
};
