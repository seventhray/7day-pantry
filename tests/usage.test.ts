// The usage page's totals (scripts/usage-count.ts) and the page itself, on made-up households.
import { within } from "../shared/sync-stats.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Meter, readWork } from "../gateway/work.ts";
import { between, plus, ticksOf, type Reading } from "../scripts/usage-computer.ts";
import { months, power, pricesFrom } from "../scripts/usage-cost.ts";
import { countDay, daysChanges, earlier, withDay, type Look, type Rows } from "../scripts/usage-count.ts";
import { page, ticks } from "../scripts/usage-page.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${JSON.stringify(extra)})`}`);
};
const is = (name: string, got: unknown, want: unknown) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

const DAY = 86_400_000,
  now = Date.parse("2027-01-31T15:00:00Z"),
  today = Math.floor(now / DAY),
  ago = (days: number) => now - days * DAY;
const rows: Rows = {
  households: [
    { id: "71", at: ago(10) },
    { id: "72", at: ago(3) },
    { id: "73", at: ago(0) },
  ],
  members: [
    { account: "801", household: "71", at: ago(10) },
    { account: "802", household: "71", at: ago(9) },
    { account: "803", household: "72", at: ago(3) },
    { account: "804", household: "73", at: ago(0) },
  ],
  devices: [
    { account: "801", at: ago(10) },
    { account: "801", at: ago(2) },
    { account: "802", at: ago(9) },
    { account: "803", at: ago(3) },
    { account: "804", at: ago(0) },
  ],
  lastDays: [
    { account: "801", day: today },
    { account: "802", day: today - 6 },
    { account: "803", day: today - 7 },
    { account: "804", day: today },
    { account: "999", day: today }, // left since
  ],
  leaving: 1,
  changes: 40,
  bytes: 1_500_000,
};
const d = countDay(rows, now);
is("households, members and devices", [d.day, d.households, d.members, d.devices], ["2027-01-31", 3, 4, 5]);
is("new today", [d.newHouseholds, d.newMembers, d.newDevices], [1, 1, 1]);
is("members who were here today, in 7 days, in 30", d.activeMembers, [2, 3, 4]);
is("…and their households", d.activeHouseholds, [2, 2, 3]);
is("households by size", d.sizes, [2, 1, 0, 0, 0]);
check("no ID is kept", !/7[123]"|80[1-4]|999/.test(JSON.stringify(d)), d);

// Later that day the new household is gone again, and someone else has come
const later = countDay(
  {
    ...rows,
    households: rows.households.slice(0, 2),
    members: rows.members.slice(0, 3),
    devices: rows.devices.slice(0, 4),
    lastDays: [rows.lastDays[0]!, { account: "802", day: today }, rows.lastDays[2]!],
    changes: 25,
  },
  now + 3600_000,
);
const [kept, ...none] = withDay([d], later);
is("a day is counted once", none.length, 0);
is("what there is now", [kept!.households, kept!.members, kept!.devices], [2, 3, 4]);
is("what came that day stays counted", [kept!.newHouseholds, kept!.newMembers, kept!.newDevices, kept!.changes], [1, 1, 1, 40]); // prettier-ignore
is("…and who was here", [kept!.activeMembers, kept!.activeHouseholds], [[2, 3, 4], [2, 2, 3]]); // prettier-ignore
is("days stay in order", withDay([{ ...d, day: "2027-02-01" }], d).map(x => x.day), ["2027-01-31", "2027-02-01"]); // prettier-ignore

// The server clears old changes once a snapshot has them: the day's count goes on
{
  const day = "2027-01-31",
    look = (before: Look | null, there: number, last: Record<string, number>, saved = 0, on = day) =>
      daysChanges(before, { day: on, there, last: new Map(Object.entries(last)) }, saved);
  const a = look(null, 40, { x: 500, y: 90 }),
    b = look(a, 12, { x: 650, y: 90 }),
    c = look(b, 5, { x: 660, y: 95, z: 7 });
  is("changes that were cleared stay counted", [a, b, c].map(l => l.changes), [40, 190, 212]); // prettier-ignore
  const late = look(c, 5, { x: 655, y: 95, z: 7 });
  is("…once, though two looks end in the other order", look(late, 5, { x: 660, y: 95, z: 7 }).changes, 212);
  is("…when a household is gone", look(c, 1, { y: 96 }).changes, 213);
  is("…and after a restart", look(null, 5, { x: 660, y: 95 }, 212).changes, 212);
  is("the next day starts at what was sent on it", look(c, 3, { x: 663, y: 95 }, 0, "2027-02-01").changes, 3);
}

const early = earlier(rows, "2027-01-31");
is(
  "the days before the first count",
  [early.length, early[0]!.day, early.at(-1)!.day],
  [10, "2027-01-21", "2027-01-30"],
);
is("…by the dates of those still here", [early[0]!.households, early[1]!.members, early.at(-1)!.devices], [1, 2, 4]);
is(
  "…and what was new",
  early.filter(e => e.newHouseholds).map(e => e.day),
  ["2027-01-21", "2027-01-28"],
);
is("nothing before the first household", earlier({ ...rows, households: [] }, "2027-01-31"), []);

is("a scale has whole numbers", [ticks(0), ticks(3), ticks(8), ticks(47)], [[0, 1], [0, 1, 2, 3], [0, 2, 4, 6, 8], [0, 20, 40, 60]]); // prettier-ignore
is("the time for half of them, and for nearly all", [within([6, 3, 1], 0.5), within([6, 3, 1], 0.95), within([], 0.5)], ["100 ms", "500 ms", "-"]); // prettier-ignore

const html = page(
  { days: [d], early, sync: [{ day: "2027-01-31", metric: "<img src=x>", step: 0, n: 3 }] },
  "2027-01-31",
  "7",
);
check("the page has the totals", /<h2 class="soft">Households<\/h2><p class="big">3</.test(html));
check("…for the 7 days asked for", (html.match(/<tr><td>/g) ?? []).length === 7, html.match(/<tr><td>/g)?.length);
check("…and says what wasn't counted yet", html.includes("Jan 30: Not counted"));
check("nothing in it comes from elsewhere", !/(?:src|href)="(?!\?)/.test(html) && !html.includes("<img"));
check(
  "a period it doesn't have is 30 days",
  page({ days: [d], early, sync: [] }, "", "x").includes('?days=30" aria-current'),
);
check(
  "before the first day it only says when",
  page(null, "2027-02-07", "").includes("Counting starts on Feb 7, 2027."),
);

// The month: whoever was here since it began, and not in the one before
{
  const first = Date.parse("2027-02-01T12:00:00Z");
  is("households active this month", [d.monthHouseholds, countDay(rows, first).monthHouseholds], [3, 0]);
  const [m] = withDay([{ ...d, work: { done: {}, most: 1, received: 1, sent: 1 } }], { ...later, monthHouseholds: 1 });
  is("…is the most it was, and what the gateway counted stays", [m!.monthHouseholds, m!.work?.most], [3, 1]);
}

// What the gateway counts
{
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "list-work-")), "work.json"),
    m = new Meter(file, () => true);
  let waits = 3;
  const added = m.line("pictures", () => waits);
  added();
  waits = 1;
  added();
  m.did("receipts", 100, 1900, true);
  m.did("receipts", 300, 2100, false);
  m.asked(12, 9);
  m.asked(3, 2);
  m.asked(0, 0);
  const server = http.createServer((_, res) => res.end("x".repeat(5000)));
  m.watch(server);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  await (await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/`)).text();
  m.save();
  const w = readWork(file),
    day = w.days[0]!;
  is("photos, failures, and the time they waited and took", day.done, { receipts: { n: 2, failed: 1, waited: 400, took: 4000 } }); // prettier-ignore
  is("the longest line, and how many wait now", [day.most, w.waiting], [3, 1]);
  is("how long they waited, in steps", day.waits, [2, 0, 0, 0, 0, 0, 0, 0]);
  is("receipt lines, and those known before", day.lines, { asked: 15, known: 11 });
  check("the data that went out and came in", day.sent > 5000 && day.sent < 6000 && day.received > 50, day);
  m.save();
  is("nothing is counted twice", readWork(file).days[0]!.sent, day.sent);
  server.closeAllConnections();
  server.close();
  const again = new Meter(file, () => true);
  again.did("names", 0, 50, true);
  again.save();
  is("a new start goes on where the last one was", Object.keys(readWork(file).days[0]!.done), ["receipts", "names"]);
  const off = new Meter(`${file}.off`, () => false);
  off.did("names", 0, 50, true);
  off.save();
  check("before the first day nothing is kept", !fs.existsSync(`${file}.off`));
  fs.writeFileSync(file, "{");
  new Meter(file, () => true).did("names", 0, 1, true);
  check("a broken file doesn't stop the server", true);
}

// How hard the computer works, and what that costs
{
  is("the processor's ticks", ticksOf("cpu  100 0 50 800 50 0 0 0 9 0\ncpu0 1"), { all: 1000, busy: 150 });
  const at = (s: number, busy: number, own: number, gpu: Reading["gpu"] = null): Reading => ({
    at: s * 1000,
    busy,
    all: s * 1000,
    own: new Map([["gateway", own]]),
    gpu,
    memory: 4e8,
  });
  const c = between(at(0, 0, 0), at(60, 15_000, 12e6, { share: 50, watts: 100 }), 10)!;
  is("a quarter of it in use, a fiftieth by the app", [c.cpu, c.own, c.gpu, c.gpuJoules], [15, 1.2, 30, 6000]);
  is("the memory, over the time it was measured", [c.memorySeconds, c.memory], [60, 24e9]);
  is("a program that started anew counts from nothing", between(at(0, 0, 9e6), at(60, 0, 3e6), 10)!.own, 0.3);
  is("a night asleep is left out", between(at(0, 0, 0), at(7200, 5, 5), 10), null);
  is("two times together", plus(c, { seconds: 60, cpu: 5 }), { ...c, seconds: 120, cpu: 20 });
  const rates = { idle: 40, busy: 140, ai: 90, price: 0.2, monthly: 3, currency: "USD" },
    full = {
      seconds: 86_400,
      cpu: 8640,
      own: 864,
      gpuSeconds: 86_400,
      gpu: 0,
      gpuJoules: 864_000,
      memorySeconds: 100,
      memory: 41.2e9,
    },
    waits = [90, 4, 3, 2, 1, 0, 0, 0],
    done = { names: { n: 40, failed: 0, waited: 0, took: 400_000 } },
    one = {
      ...d,
      computer: full,
      work: { done, most: 2, received: 5, sent: 7, waits, lines: { asked: 40, known: 30 } },
      stored: { database: 10, backups: 50 },
    };
  const p = power(one, rates)!;
  is("kilowatt-hours a day", [p.whole.toFixed(2), p.own.toFixed(3)], ["1.44", "0.034"]);
  is("no watts, no costs", power(one, { ...rates, idle: 0 }), null);
  const [feb, jan] = months([one, { ...one, day: "2027-02-01", monthHouseholds: 2, stored: { database: 16, backups: 40 } }], rates); // prettier-ignore
  is("a month's numbers, the newest first", [feb!.month, jan!.active, feb!.active, feb!.done.names.n], ["2027-02", 3, 2, 40]); // prettier-ignore
  is("what grew since the month before", [jan!.stored?.databaseMore, feb!.stored?.databaseMore, feb!.stored?.backupsMore], [0, 6, -10]); // prettier-ignore
  is("one day counted stands for the whole month's costs", [jan!.cost!.whole.toFixed(2), feb!.cost!.whole.toFixed(2)], ["11.93", "11.06"]); // prettier-ignore
  const seen = { days: [one], early, sync: [], waiting: 4 },
    server = page(seen, "2027-01-31", "7", "server", rates);
  check("the page has them by month", /Active households<\/th><td>3</.test(server) && /AI receipt name requests<\/th><td>40</.test(server)); // prettier-ignore
  check("…with the queue, and the cost of a household", /Queue<\/h2><p class="big">4</.test(server) && /big">\$1\.07</.test(server), /Per active[^]{0,90}/.exec(server)?.[0]); // prettier-ignore
  check("…a period keeps to that page", server.includes('href="?view=server&amp;days=30"'));
  const row = (name: string) => new RegExp(`${name}</th><td>([^<]*)`).exec(server)?.[1];
  is("…how long 95 of 100 waited, lines that needed no AI, all of its time, and the memory", ["95% of requests started within", "Receipt lines named without AI", "Total AI time", "Memory use, 7day Pantry"].map(row), ["15 s", "75% of 40", "6.7 min", "412 MB"]); // prettier-ignore
  const none = page({ ...seen, days: [d] }, "2027-01-31", "7", "server", { ...rates, price: 0 });
  const typed = (s: string) => pricesFrom(new URLSearchParams(s));
  is("prices typed on the page", [typed("price=0.30&monthly=0"), typed("price=.2&monthly=12.5")], [{ price: 0.3, monthly: 0 }, { price: 0.2, monthly: 12.5 }]); // prettier-ignore
  is("…and what is no price", ["price=1", "price=-1&monthly=0", "price=a&monthly=0", "price=1e9&monthly=0", "price=&monthly=0"].map(typed), [null, null, null, null, null]); // prettier-ignore
  check("a cost under a cent is no zero", page(seen, "2027-01-31", "7", "server", { ...rates, price: 0.001, monthly: 0 }).includes('big">under $0.01<')); // prettier-ignore
  check("what wasn't counted is no zero", /Receipt photos<\/th><td>–</.test(none) && none.includes("To see costs"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
