// The usage page's totals (scripts/usage-count.ts) and the page itself, on made-up households.
import { within } from "../shared/sync-stats.ts";
import { countDay, earlier, withDay, type Rows } from "../scripts/usage-count.ts";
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
