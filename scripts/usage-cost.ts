// What the server costs, for the usage page: the electricity, worked out from how hard the computer works, and what is
// paid every month. All of it is an estimate: nothing here measures at the wall.
import { WAITS } from "../gateway/work.ts";
import type { Day } from "./usage-count.ts";

/** What whoever runs the server says (.env.example). */
export type Rates = {
  /** Watts with nothing to do, without the graphics card. */ idle: number;
  /** Watts with the processor at full load. */ busy: number;
  /** Watts more while the language model works for the app. */ ai: number;
  /** For a kWh. */ price: number;
  /** Paid a month, such as for the address. */ monthly: number;
  currency: string;
};
/** Kilowatt-hours: of the whole computer, and what 7day Pantry's own work took of them. */
export type Power = { whole: number; own: number };

/** The two that can be changed on the page. */
export type Prices = Pick<Rates, "price" | "monthly">;
/** What was typed on the page: null where one isn't a price. */
export function pricesFrom(sent: URLSearchParams): Prices | null {
  const [price, monthly] = ["price", "monthly"].map(k => {
    const s = (sent.get(k) ?? "").trim();
    return /^\d{1,6}(?:\.\d{0,4})?$|^\.\d{1,4}$/.test(s) ? Number(s) : null;
  });
  return price == null || monthly == null ? null : { price, monthly };
}

const KWH = 3_600_000; // joules
export function power(d: Pick<Day, "computer" | "work">, r: Rates): Power | null {
  const c = d.computer;
  if (!c || !(r.idle > 0)) return null;
  const more = Math.max(0, r.busy - r.idle),
    done = d.work?.done ?? {},
    ai = ((done.pictures?.took ?? 0) + (done.names?.took ?? 0) + (done.reviews?.took ?? 0)) / 1000;
  return {
    whole: (c.seconds * r.idle + c.cpu * more + (c.gpuJoules ?? 0)) / KWH,
    own: ((c.own ?? 0) * more + ai * r.ai) / KWH,
  };
}

const daysIn = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export type Month = {
  month: string;
  /** Households with a member who opened the app in it. */ active: number;
  /** The gateway counted in it. */ worked: boolean;
  done: Record<
    "receipts" | "pictures" | "names" | "reviews",
    { n: number; failed: number; waited: number; took: number }
  >;
  most: number;
  /** By the gateway's WAITS. */ waits: number[];
  lines: { asked: number; known: number };
  received: number;
  sent: number;
  /** Shares of the whole computer, 0 to 1. */ cpu: number | null;
  own: number | null;
  gpu: number | null;
  /** Bytes, on average. */ memory: number | null;
  /** Encrypted data of a household at the last count, on average. */ each: number | null;
  /** Bytes at its last count, and how much more than at the last one of the month before, or its own first. */
  stored: { database: number; backups: number; databaseMore: number; backupsMore: number } | null;
  power: Power | null;
  /** For a whole month at this rate. */ cost: Power | null;
};
/** The months that have been counted, the newest first. */
export function months(days: Day[], rates: Rates): Month[] {
  const out: Month[] = [];
  let before: Day["stored"];
  for (const month of [...new Set(days.map(d => d.day.slice(0, 7)))].sort()) {
    const mine = days.filter(d => d.day.startsWith(month)),
      none = () => ({ n: 0, failed: 0, waited: 0, took: 0 }),
      done = { receipts: none(), pictures: none(), names: none(), reviews: none() },
      sum = (f: (d: Day) => number | undefined) => mine.reduce((n, d) => n + (f(d) ?? 0), 0);
    for (const d of mine)
      for (const [kind, w] of Object.entries(d.work?.done ?? {}) as [keyof typeof done, (typeof done)["names"]][])
        for (const k of ["n", "failed", "waited", "took"] as const) done[kind][k] += w[k];
    const seconds = sum(d => d.computer?.seconds),
      gpuSeconds = sum(d => d.computer?.gpuSeconds),
      memorySeconds = sum(d => d.computer?.memorySeconds),
      end = mine.at(-1)!,
      own = mine.some(d => d.computer?.own !== undefined),
      sized = mine.filter(d => d.stored),
      last = sized.at(-1)?.stored,
      from = before ?? sized[0]?.stored,
      powers = mine.map(d => power(d, rates)).filter(p => p !== null),
      used = powers.length
        ? { whole: powers.reduce((n, p) => n + p.whole, 0), own: powers.reduce((n, p) => n + p.own, 0) }
        : null,
      // A month that isn't over, or was only counted in part, counts as a whole one that goes on like it
      full = seconds ? (daysIn(month) * 86_400) / seconds : 0,
      costs = (kwh: number) => rates.monthly + kwh * full * rates.price;
    out.unshift({
      month,
      active: Math.max(0, ...mine.map(d => d.monthHouseholds ?? 0)),
      worked: mine.some(d => d.work),
      done,
      most: Math.max(0, ...mine.map(d => d.work?.most ?? 0)),
      waits: [...WAITS, 0].map((_, i) => sum(d => d.work?.waits?.[i])),
      lines: { asked: sum(d => d.work?.lines?.asked), known: sum(d => d.work?.lines?.known) },
      received: sum(d => d.work?.received),
      sent: sum(d => d.work?.sent),
      cpu: seconds ? sum(d => d.computer?.cpu) / seconds : null,
      own: seconds && own ? sum(d => d.computer?.own) / seconds : null,
      gpu: gpuSeconds ? sum(d => d.computer?.gpu) / gpuSeconds : null,
      memory: memorySeconds ? sum(d => d.computer?.memory) / memorySeconds : null,
      each: end.households ? end.bytes / end.households : null,
      stored:
        last && from
          ? {
              database: last.database,
              backups: last.backups,
              databaseMore: last.database - from.database,
              backupsMore: last.backups - from.backups,
            }
          : null,
      power: used,
      cost: used && rates.price > 0 ? { whole: costs(used.whole), own: costs(used.own) } : null,
    });
    before = last ?? before;
  }
  return out;
}
