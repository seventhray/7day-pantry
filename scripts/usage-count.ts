// The totals of the usage page (usage.ts): how many households, members and devices there are, and how many were here.
// Counted from rows the server needs anyway. What comes out has no name and no ID in it.
const DAY_MS = 86_400_000;
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const msOf = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Rows as the database gives them. Times are in milliseconds; a last day is in days since 1970, as in last_day. */
export type Rows = {
  households: { id: string; at: number }[];
  members: { account: string; household: string; at: number }[];
  devices: { account: string; at: number }[];
  lastDays: { account: string; day: number }[];
  /** Households with a date for their deletion. */ leaving: number;
  /** Changes sent since the day began. */ changes: number;
  bytes: number;
};
/** On the day itself, in the 7 days up to it, and in the 30. */
export type Active = [number, number, number];
export type Day = {
  day: string;
  households: number;
  members: number;
  devices: number;
  newHouseholds: number;
  newMembers: number;
  newDevices: number;
  leaving: number;
  changes: number;
  bytes: number;
  activeHouseholds: Active;
  activeMembers: Active;
  /** How many households have 1 member, 2, 3, 4, and 5 or more. */ sizes: number[];
};
/** A day from before the counting: what the dates of those still here tell. */
export type Early = Pick<
  Day,
  "day" | "households" | "members" | "devices" | "newHouseholds" | "newMembers" | "newDevices"
>;

const SPANS = [1, 7, 30];
export function countDay(rows: Rows, now: number): Day {
  const day = dayOf(now),
    today = Math.floor(now / DAY_MS),
    since = (list: { at: number }[]) => list.filter(x => x.at >= msOf(day)).length,
    homeOf = new Map(rows.members.map(m => [m.account, m.household])),
    here = SPANS.map(n => rows.lastDays.filter(x => x.day > today - n && homeOf.has(x.account)).map(x => x.account)),
    sizes = [0, 0, 0, 0, 0];
  for (const h of rows.households) {
    const n = rows.members.filter(m => m.household === h.id).length;
    if (n) sizes[Math.min(n, 5) - 1]!++;
  }
  return {
    day,
    households: rows.households.length,
    members: rows.members.length,
    devices: rows.devices.length,
    newHouseholds: since(rows.households),
    newMembers: since(rows.members),
    newDevices: since(rows.devices),
    leaving: rows.leaving,
    changes: rows.changes,
    bytes: rows.bytes,
    activeHouseholds: here.map(list => new Set(list.map(a => homeOf.get(a))).size) as Active,
    activeMembers: here.map(list => list.length) as Active,
    sizes,
  };
}

/** The days with one counted anew. What a day has had, it keeps: someone who came and left was there. */
export function withDay(days: Day[], d: Day): Day[] {
  const old = days.find(x => x.day === d.day),
    most = <K extends "newHouseholds" | "newMembers" | "newDevices" | "changes">(k: K) => Math.max(old?.[k] ?? 0, d[k]),
    both = (a: Active | undefined, b: Active) => b.map((n, i) => Math.max(a?.[i] ?? 0, n)) as Active;
  const now: Day = {
    ...d,
    newHouseholds: most("newHouseholds"),
    newMembers: most("newMembers"),
    newDevices: most("newDevices"),
    changes: most("changes"),
    activeHouseholds: both(old?.activeHouseholds, d.activeHouseholds),
    activeMembers: both(old?.activeMembers, d.activeMembers),
  };
  return [...days.filter(x => x.day !== d.day), now].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The days before the first one counted, from the first household on. */
export function earlier(rows: Rows, first: string): Early[] {
  const out: Early[] = [];
  if (!rows.households.length) return out;
  const start = msOf(dayOf(Math.min(...rows.households.map(h => h.at))));
  for (let t = start; t < msOf(first); t += DAY_MS) {
    const by = (list: { at: number }[]) => list.filter(x => x.at < t + DAY_MS).length,
      on = (list: { at: number }[]) => list.filter(x => x.at >= t && x.at < t + DAY_MS).length;
    out.push({
      day: dayOf(t),
      households: by(rows.households),
      members: by(rows.members),
      devices: by(rows.devices),
      newHouseholds: on(rows.households),
      newMembers: on(rows.members),
      newDevices: on(rows.devices),
    });
  }
  return out;
}
