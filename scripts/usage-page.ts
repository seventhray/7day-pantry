// The usage page as HTML (usage.ts). The charts are drawn here, with nothing from elsewhere: columns are boxes, lines an
// SVG that stretches. Every number is also in a table.
import { COUNTS, within } from "../shared/sync-stats.ts";
import { WAITS } from "../gateway/work.ts";
import { months, type Month, type Rates } from "./usage-cost.ts";
import type { Day, Early } from "./usage-count.ts";

export type Sync = { day: string; metric: string; step: number; n: number };
export type Seen = {
  days: Day[];
  early: Early[];
  sync: Sync[];
  /** Photos and names waiting or being read now. */ waiting?: number;
};

const RANGES = [7, 30, 90, 365];
const LINES = [
  ["households", "Households", "a"],
  ["members", "Members", "b"],
  ["devices", "Devices", "c"],
] as const;

export const STYLE = `
:root { color-scheme: light dark; --bg: #f9f8f4; --card: #fefdfb; --ink: #29272b; --soft: #656268; --line: #e1ded9;
  --here: #ece7f5; --a: #5c4299; --b: #b86a00; --c: #0f8a7a; }
@media (prefers-color-scheme: dark) { :root { --bg: #19191c; --card: #202024; --ink: #f1efea; --soft: #b4b1b6; --line: #39383d;
  --here: #332c44; --a: #9b83d6; --b: #c98a2b; --c: #2f9c8a; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 1rem/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
h1 { font-size: 1.5rem; line-height: 1.2; margin: 0; }
h2 { font-size: 1rem; margin: 0; }
p { margin: 0; }
.soft, .note { color: var(--soft); font-size: .875rem; }
header { display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; align-items: center; justify-content: space-between; margin-bottom: 1rem; }
nav { display: flex; gap: .25rem; }
nav a { color: var(--ink); text-decoration: none; padding: .5rem .75rem; border-radius: 6px; font-size: .875rem; }
nav a:hover { background: var(--line); }
nav a[aria-current] { background: var(--here); font-weight: 600; }
.views { order: -1; flex-basis: 100%; }
.months th[scope=row] { font-weight: 400; text-align: left; white-space: normal; min-width: 14rem; }
.months tbody th[colspan] { text-align: left; padding-top: 1rem; }
.tiles, .charts { display: grid; gap: .75rem 1.5rem; }
.tiles { grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); }
.charts { grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); margin-top: .75rem; }
.card { border-top: 1px solid var(--line); padding: .875rem 0; min-width: 0; }
.wide { grid-column: 1 / -1; }
.big { font-size: 2rem; line-height: 1.2; font-weight: 600; }
.key { display: flex; flex-wrap: wrap; gap: .25rem 1rem; list-style: none; margin: .25rem 0 0; padding: 0; font-size: .875rem; color: var(--soft); }
.key i, .tip i { display: inline-block; width: .875rem; height: 2px; vertical-align: middle; margin-right: .375rem; background: var(--s); }
.a { --s: var(--a); } .b { --s: var(--b); } .c { --s: var(--c); }
.plot { position: relative; height: 10rem; margin: 1rem 0 0 2.75rem; display: flex; }
.wide .plot { height: 13rem; }
.named { margin-right: 6.5rem; }
.grid { position: absolute; left: 0; right: 0; height: 1px; background: var(--line); }
.grid span { position: absolute; right: calc(100% + .5rem); top: -.6em; font-size: .75rem; line-height: 1.2; color: var(--soft); font-variant-numeric: tabular-nums; }
.slot { position: relative; flex: 1 1 0; min-width: 0; height: 100%; outline: none; }
.slot:hover, .slot:focus { z-index: 2; }
.bar { position: absolute; bottom: 0; left: 50%; transform: translateX(-50%); width: 80%; max-width: 24px; background: var(--a); border-radius: 4px 4px 0 0; }
.slot:hover .bar, .slot:focus .bar { filter: brightness(1.2); }
.slot:focus-visible .bar, .slot:focus-visible::before { outline: 2px solid var(--ink); outline-offset: 1px; }
.lined .slot:hover::before, .lined .slot:focus::before { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: var(--soft); }
.plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.plot path { fill: none; stroke: var(--s); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.dot { position: absolute; width: 12px; height: 12px; margin: 0 0 -6px -6px; border-radius: 50%; background: var(--s); border: 2px solid var(--card); }
.end { position: absolute; left: calc(100% + .375rem); margin-bottom: -.6em; font-size: .8125rem; line-height: 1.2; white-space: nowrap; }
.tip { display: none; position: absolute; top: 0; left: calc(50% + .5rem); padding: .375rem .625rem; border-radius: 6px; background: var(--card);
  border: 1px solid var(--line); box-shadow: 0 2px 10px rgb(0 0 0 / .18); font-size: .8125rem; color: var(--soft); white-space: nowrap; pointer-events: none; }
.late .tip { left: auto; right: calc(50% + .5rem); }
.tip b { color: var(--ink); }
.slot:hover .tip, .plot:not(:hover) .slot:focus .tip { display: block; }
.dates { display: flex; justify-content: space-between; margin: .375rem 0 0 2.75rem; font-size: .75rem; color: var(--soft); }
.named + .dates { margin-right: 6.5rem; }
.few span { flex: 1 1 0; display: flex; justify-content: center; white-space: nowrap; }
.rows { display: grid; grid-template-columns: max-content 1fr max-content; gap: .5rem .75rem; align-items: center; margin-top: .875rem; font-size: .875rem; }
.rows span { height: 14px; border-radius: 0 4px 4px 0; background: var(--a); }
.rows b { font-weight: 600; font-variant-numeric: tabular-nums; }
dl { display: grid; grid-template-columns: 1fr max-content; gap: .375rem 1rem; margin: .75rem 0 0; font-size: .875rem; }
dt { color: var(--soft); } dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
details { margin-top: .75rem; } summary { cursor: pointer; font-weight: 600; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; margin-top: .75rem; font-size: .8125rem; width: 100%; font-variant-numeric: tabular-nums; }
th, td { padding: .375rem .625rem; text-align: right; border-bottom: 1px solid var(--line); white-space: nowrap; }
th:first-child, td:first-child { text-align: left; } th { font-weight: 600; vertical-align: bottom; }
footer { margin-top: 1rem; display: grid; gap: .25rem; }
a:focus-visible, summary:focus-visible, input:focus-visible, button:focus-visible { outline: 2px solid var(--a); outline-offset: 2px; }
form { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; margin-top: 1rem; font-size: .875rem; }
label { display: grid; gap: .25rem; }
input, button { font: inherit; color: inherit; padding: .5rem .75rem; border: 1px solid var(--soft); border-radius: 6px; background: var(--card); }
input { width: 12rem; }
button { border-color: var(--a); background: var(--a); color: var(--card); font-weight: 600; cursor: pointer; }
@media (forced-colors: active) { .bar, .rows span, .dot, .key i, .tip i { forced-color-adjust: none; } }
`;
/** The left and right arrow keys go from day to day in a chart. */
export const SCRIPT = `
for (const plot of document.querySelectorAll(".plot")) {
  const slots = [...plot.querySelectorAll(".slot")];
  plot.addEventListener("keydown", e => {
    const i = slots.indexOf(document.activeElement),
      to = slots[{ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: slots.length - 1 }[e.key]];
    if (!to) return;
    e.preventDefault();
    slots[i].tabIndex = -1;
    to.tabIndex = 0;
    to.focus();
  });
}
`;

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const count = (n: number) => n.toLocaleString("en-US");
const some = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
const date = (day: string, year = false) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(year ? { year: "numeric" } : {}),
  });
const upTo = (n: number, digits: number) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const size = (n: number) =>
  n < 1e6 ? `${count(Math.round(n / 1000))} KB` : n < 1e9 ? `${upTo(n / 1e6, 1)} MB` : `${upTo(n / 1e9, 2)} GB`;
const more = (n: number) => `${n < 0 ? "−" : "+"}${size(Math.abs(n))}`;
const percent = (n: number) => `${upTo(n * 100, n < 0.1 ? 1 : 0)}%`;
/** Milliseconds, as a person says them. */
const time = (ms: number) =>
  ms < 950
    ? `${Math.round(ms / 10) * 10} ms`
    : ms < 60_000
      ? `${upTo(ms / 1000, 1)} s`
      : ms < 7_200_000
        ? `${upTo(ms / 60_000, 1)} min`
        : `${upTo(ms / 3_600_000, 1)} hours`;
const kwh = (n: number) => `${upTo(n, n < 1 ? 2 : 1)} kWh`;

/** The lines of a scale up to n: whole numbers, five at most. */
export function ticks(n: number): number[] {
  let step = 1;
  for (let k = 0; n / step > 4; k++) step = [1, 2, 5][k % 3]! * 10 ** Math.floor(k / 3);
  const top = Math.max(1, Math.ceil(n / step));
  return Array.from({ length: top + 1 }, (_, i) => i * step);
}
const share = (n: number, of: number) => `${Math.round((n / of) * 10_000) / 100}%`;
const grid = (marks: number[]) =>
  marks.map(n => `<div class="grid" style="bottom:${share(n, marks.at(-1)!)}"><span>${count(n)}</span></div>`).join("");
/** A few days have their dates under them, every other one. Many have the first, the middle one and the last. */
const dates = (days: string[]) => {
  const few = days.length <= 8,
    shown = few
      ? days.map((d, i) => ((days.length - 1 - i) % 2 ? "" : date(d)))
      : [days[0]!, days[Math.floor(days.length / 2)]!, days.at(-1)!].map(d => date(d));
  return `<div class="dates${few ? " few" : ""}" aria-hidden="true">${shown.map(d => `<span>${d}</span>`).join("")}</div>`;
};
const slot = (i: number, of: number, label: string, tip: string, mark = "") =>
  `<div class="slot${i >= of / 2 ? " late" : ""}" role="img" tabindex="${i === of - 1 ? 0 : -1}" aria-label="${esc(label)}">${mark}<div class="tip">${tip}</div></div>`;

type Cell = { day: string; n: number | undefined };
/** what: the word for one of them, or how to say a number. */
function columns(title: string, note: string, cells: Cell[], what: string | ((n: number) => string)) {
  const marks = ticks(Math.max(0, ...cells.map(c => c.n ?? 0))),
    slots = cells.map(({ day, n }, i) => {
      const says = n === undefined ? "Not counted" : typeof what === "string" ? some(n, what) : what(n);
      return slot(
        i,
        cells.length,
        `${date(day)}: ${says}`,
        `<b>${says}</b><br>${date(day)}`,
        n ? `<div class="bar" style="height:${share(n, marks.at(-1)!)}"></div>` : "",
      );
    });
  return `<section class="card"><h2>${title}</h2><p class="note">${note}</p><div class="plot" role="group" aria-label="${title}">${grid(marks)}${slots.join("")}</div>${dates(cells.map(c => c.day))}</section>`;
}

function lines(note: string, days: (Early | undefined)[], names: string[]) {
  const marks = ticks(Math.max(0, ...days.flatMap(d => (d ? LINES.map(([k]) => d[k]) : [])))),
    top = marks.at(-1)!,
    at = (i: number) => ((i + 0.5) / days.length) * 100,
    last = days.findLastIndex(d => d),
    end = days[last],
    apart = LINES.map(([k]) => end?.[k] ?? 0).sort((a, b) => a - b),
    // Names stand at the ends of the lines where there is room for them.
    named = !!end && apart.every((n, i) => !i || (n - apart[i - 1]!) / top >= 0.09);
  const paths = LINES.map(([k, , c]) => {
    const points = days.flatMap((d, i) => (d ? [`${at(i).toFixed(2)} ${(100 - (d[k] / top) * 100).toFixed(2)}`] : []));
    return `<path class="${c}" d="M${points.join("L")}"/>`;
  });
  const ends = end
    ? LINES.map(
        ([k, name, c]) =>
          `<div class="dot ${c}" style="left:${at(last).toFixed(2)}%;bottom:${share(end[k], top)}"></div>${named ? `<div class="end" style="bottom:${share(end[k], top)}">${name}</div>` : ""}`,
      ).join("")
    : "";
  const slots = days.map((d, i) =>
    slot(
      i,
      days.length,
      `${date(names[i]!)}: ${d ? LINES.map(([k, name]) => `${name} ${count(d[k])}`).join(", ") : "Not counted"}`,
      `${date(names[i]!)}${d ? LINES.map(([k, name, c]) => `<br><i class="${c}"></i><b>${count(d[k])}</b> ${name.toLowerCase()}`).join("") : "<br><b>Not counted</b>"}`,
    ),
  );
  return `<section class="card wide"><h2>Households, members and devices</h2><p class="note">${note}</p>
<ul class="key">${LINES.map(([, name, c]) => `<li class="${c}"><i></i>${name}</li>`).join("")}</ul>
<div class="plot lined${named ? " named" : ""}" role="group" aria-label="Households, members and devices">${grid(marks)}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths.join("")}</svg>${ends}${slots.join("")}</div>${dates(names)}</section>`;
}

function sizes(d: Day) {
  const most = Math.max(1, ...d.sizes);
  return `<section class="card"><h2>Household size</h2><p class="note">Today</p><div class="rows">${d.sizes
    .map(
      (n, i) =>
        `<div>${i === 4 ? "5 or more members" : some(i + 1, "member")}</div><span style="width:${share(n, most)}"></span><b>${count(n)}</b>`,
    )
    .join("")}</div></section>`;
}

function synced(all: Sync[], since: string) {
  const rows = all.filter(r => r.day >= since),
    steps = (metric: string) => {
      const n: number[] = [];
      for (const r of rows) if (r.metric === metric) n[r.step] = (n[r.step] ?? 0) + r.n;
      return Array.from(n, x => x ?? 0);
    },
    sum = (metric: string) => steps(metric).reduce((a, b) => a + b, 0),
    saves = steps("saves"),
    names: Record<(typeof COUNTS)[number], string> = {
      waited: "Sent later, after no connection",
      refused: "Refused by the server",
      missing: "Saved but not shown",
      reconnects: "Reconnects",
    };
  const list: [string, string][] = [
    ["Changes saved", count(sum("saves"))],
    ["Half of them saved within", within(saves, 0.5)],
    ["95% of them saved within", within(saves, 0.95)],
    ...COUNTS.map((c): [string, string] => [names[c], count(sum(c))]),
  ];
  return `<section class="card"><h2>Sync</h2><p class="note">What devices reported in this period</p><dl>${list.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl></section>`;
}

function table(names: string[], days: Map<string, Day>, early: Map<string, Early>) {
  const cols: [string, (d: Early) => number, ((d: Day) => number)?][] = [
    ["Households", d => d.households],
    ["Members", d => d.members],
    ["Devices", d => d.devices],
    ["New households", d => d.newHouseholds],
    ["New members", d => d.newMembers],
    ["New devices", d => d.newDevices],
  ];
  const more: [string, (d: Day) => string][] = [
    ["Active households", d => count(d.activeHouseholds[0])],
    ["…in 7 days", d => count(d.activeHouseholds[1])],
    ["…in 30 days", d => count(d.activeHouseholds[2])],
    ["Active members", d => count(d.activeMembers[0])],
    ["…in 7 days", d => count(d.activeMembers[1])],
    ["…in 30 days", d => count(d.activeMembers[2])],
    ["Changes", d => count(d.changes)],
    ["Stored", d => size(d.bytes)],
  ];
  const rows = [...names].reverse().map(day => {
    const d = days.get(day),
      e = d ?? early.get(day);
    return `<tr><td>${date(day, true)}</td>${cols.map(([, f]) => `<td>${e ? count(f(e)) : "–"}</td>`).join("")}${more.map(([, f]) => `<td>${d ? f(d) : "–"}</td>`).join("")}</tr>`;
  });
  return `<details class="card"><summary>All numbers as a table</summary><div class="scroll" tabindex="0" role="region" aria-label="All numbers"><table><thead><tr><th>Day</th>${[...cols, ...more].map(([name]) => `<th>${name}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div></details>`;
}

const DONE = { receipts: "Receipt photos", pictures: "Pictures", names: "Names", reviews: "Name checks" } as const;
type Kind = keyof typeof DONE;
const KINDS = Object.keys(DONE) as Kind[];
/** What the server did, how hard it worked, and what that costs. */
function serverView(seen: Seen, names: string[], days: Map<string, Day>, rates: Rates): string {
  const all = months(seen.days, rates),
    now = all[0]!,
    last = seen.days.at(-1)!,
    money = new Intl.NumberFormat("en-US", { style: "currency", currency: rates.currency }),
    format = (n: number) => (n > 0 && n < 0.01 ? `under ${money.format(0.01)}` : money.format(n)),
    each = (f: (d: Day) => number | undefined): Cell[] =>
      names.map(day => ({ day, n: days.has(day) ? f(days.get(day)!) : undefined })),
    tile = (name: string, n: string, note: string) =>
      `<section class="card"><h2 class="soft">${name}</h2><p class="big">${n}</p><p class="note">${note}</p></section>`,
    total = (m: Month, k: "n" | "failed" | "waited" | "took") => KINDS.reduce((n, kind) => n + m.done[kind][k], 0),
    // Before the gateway counted, there is nothing to say, not even none
    did = (f: (m: Month) => string) => (m: Month) => (m.worked ? f(m) : "–"),
    took = (m: Month, kind: Kind) => (m.done[kind].n ? time(m.done[kind].took / m.done[kind].n) : "–"),
    maybe = <T>(v: T | null | undefined, f: (v: T) => string) => (v === null || v === undefined ? "–" : f(v)),
    part = (d: Day, f: (c: NonNullable<Day["computer"]>) => number | undefined, over: "seconds" | "gpuSeconds") => {
      const c = d.computer,
        s = c?.[over],
        n = c && f(c);
      return s && n !== undefined ? Math.round((n / s) * 1000) / 10 : undefined;
    },
    /** The step that 95 of 100 waited no longer than. */
    most = (m: Month) => {
      const all = m.waits.reduce((a, b) => a + b, 0);
      let n = 0;
      const at = m.waits.findIndex(w => (n += w) >= all * 0.95);
      return !all ? "–" : at < WAITS.length ? time(WAITS[at]! * 1000) : `over ${time(WAITS.at(-1)! * 1000)}`;
    },
    mb = (n: number | undefined) => (n === undefined ? undefined : Math.round(n / 1e5) / 10),
    says = (unit: string) => (n: number) => `${upTo(n, 1)}${unit}`;
  const rows: (string | [string, (m: Month) => string])[] = [
    ["Active households", m => count(m.active)],
    "Requests",
    ["Receipt photos", did(m => count(m.done.receipts.n))],
    ["AI picture imports", did(m => count(m.done.pictures.n))],
    ["AI receipt name requests", did(m => count(m.done.names.n))],
    [
      "Receipt lines named without AI",
      did(m => (m.lines.asked ? `${percent(m.lines.known / m.lines.asked)} of ${count(m.lines.asked)}` : "–")),
    ],
    ["AI checks of corrected names", did(m => count(m.done.reviews.n))],
    ["Failed requests", did(m => count(total(m, "failed")))],
    "Queue and processing time",
    ["Average wait", m => (total(m, "n") ? time(total(m, "waited") / total(m, "n")) : "–")],
    ["95% of requests started within", most],
    ["Longest queue", did(m => count(m.most))],
    ...KINDS.map((k): [string, (m: Month) => string] => [`Average time, ${DONE[k].toLowerCase()}`, m => took(m, k)]),
    ["Total AI time", did(m => time(m.done.pictures.took + m.done.names.took + m.done.reviews.took))],
    "Computer",
    ["Processor use, whole computer", m => maybe(m.cpu, percent)],
    ["Processor use, 7day Pantry", m => maybe(m.own, percent)],
    ["Graphics card use", m => maybe(m.gpu, percent)],
    ["Memory use, 7day Pantry", m => maybe(m.memory, size)],
    ["Data received", did(m => size(m.received))],
    ["Data sent", did(m => size(m.sent))],
    "Storage",
    ["Encrypted data per household", m => maybe(m.each, size)],
    ["Database", m => maybe(m.stored, s => size(s.database))],
    ["Database growth", m => maybe(m.stored, s => more(s.databaseMore))],
    ["Backups on this computer", m => maybe(m.stored, s => size(s.backups))],
    ["Backup growth", m => maybe(m.stored, s => more(s.backupsMore))],
    "Estimated costs",
    ["Electricity, 7day Pantry", m => maybe(m.power, p => kwh(p.own))],
    ["Electricity, whole computer", m => maybe(m.power, p => kwh(p.whole))],
    ["Cost per month, 7day Pantry", m => maybe(m.cost, c => format(c.own))],
    ["Cost per month, whole computer", m => maybe(m.cost, c => format(c.whole))],
    ["Cost per active household, 7day Pantry", m => (m.cost && m.active ? format(m.cost.own / m.active) : "–")],
    ["Cost per active household, whole computer", m => (m.cost && m.active ? format(m.cost.whole / m.active) : "–")],
  ];
  const named = (m: string) =>
    new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
  const today = last.computer,
    n = total(now, "n");
  return `<div class="tiles">
${tile("Queue", count(seen.waiting ?? 0), `Longest today: ${count(last.work?.most ?? 0)}`)}
${tile("Processing time", n ? time(total(now, "took") / n) : "–", n ? `Average of ${some(n, "request")} this month` : "No requests this month")}
${tile(
  "Processor",
  maybe(today, c => percent(c.cpu / c.seconds)),
  maybe(today?.own, own => `Average today. 7day Pantry used ${percent(own / today!.seconds)}.`),
)}
${tile(
  "Graphics card",
  maybe(today?.gpuSeconds, s => percent(today!.gpu! / s)),
  "Average today",
)}
${tile("Cost per household", now.cost && now.active ? format(now.cost.own / now.active) : "–", now.cost ? "Estimate for each active household per month" : "Not set up")}
</div>
<section class="card" style="margin-top:.75rem"><h2>By month</h2><div class="scroll" tabindex="0" role="region" aria-label="By month"><table class="months"><thead><tr><th></th>${all.map(m => `<th scope="col">${named(m.month)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(r =>
      typeof r === "string"
        ? `<tr><th colspan="${all.length + 1}" scope="rowgroup">${r}</th></tr>`
        : `<tr><th scope="row">${r[0]}</th>${all.map(m => `<td>${r[1](m)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div></section>
<div class="charts">
${columns(
  "Requests",
  "Receipt photos, pictures, names and name checks",
  each(d => (d.work ? KINDS.reduce((n, k) => n + (d.work!.done[k]?.n ?? 0), 0) : undefined)),
  "request",
)}
${columns(
  "Processor",
  "Average use of the whole computer, in percent",
  each(d => part(d, c => c.cpu, "seconds")),
  says("%"),
)}
${
  today?.gpuSeconds
    ? columns(
        "Graphics card",
        "Average use, in percent",
        each(d => part(d, c => c.gpu, "gpuSeconds")),
        says("%"),
      )
    : ""
}
${columns(
  "Data sent and received",
  "MB per day",
  each(d => mb(d.work && d.work.sent + d.work.received)),
  says(" MB"),
)}
${columns(
  "Database",
  "MB, at the last backup of the day",
  each(d => mb(d.stored?.database)),
  says(" MB"),
)}
${columns(
  "Backups",
  "MB, all copies on this computer",
  each(d => mb(d.stored?.backups)),
  says(" MB"),
)}
</div>
<form id="costs" method="post" action="/prices">
<label>Electricity, ${rates.currency} per kWh <input name="price" type="number" min="0" max="999999" step="0.0001" required value="${rates.price}"></label>
<label>Other costs, ${rates.currency} per month <input name="monthly" type="number" min="0" max="999999" step="0.0001" required value="${rates.monthly}"></label>
<button>Save</button></form>
<p class="note" style="margin-top:.75rem">${
    now.cost
      ? `Costs are estimates for a full month. They assume that this computer uses ${count(rates.idle)} W when idle and ${count(rates.busy)} W at full load. The graphics card reports its own use. The costs of 7day Pantry are the electricity that its work adds and the other costs per month.`
      : "To see costs, enter a price for electricity here and the watts that this computer uses in the .env file. The .env.example file explains the settings."
  }</p>`;
}

const DAY_MS = 86_400_000;
export function page(seen: Seen | null, from: string, asked: string, view = "", rates?: Rates): string {
  const wrap = (body: string) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>7day Pantry usage</title><style>${STYLE}</style></head><body><main>${body}</main><script>${SCRIPT}</script></body></html>`;
  if (!seen) return wrap(`<h1>7day Pantry usage</h1><p>Counting starts on ${date(from, true)}.</p>`);
  const range = RANGES.includes(Number(asked)) ? Number(asked) : 30,
    days = new Map(seen.days.map(d => [d.day, d])),
    early = new Map(seen.early.map(d => [d.day, d])),
    now = seen.days.at(-1)!,
    first = [...early.keys(), seen.days[0]!.day].sort()[0]!,
    names: string[] = [];
  for (let t = Date.parse(now.day), n = 0; n < range; n++, t -= DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day < first) break;
    names.unshift(day);
  }
  const server = view === "server" && !!rates,
    link = (v: string, name: string, on: boolean) =>
      `<a href="?${v ? `view=${v}&amp;` : ""}days=${range}"${on ? ' aria-current="page"' : ""}>${name}</a>`,
    top = `<header><h1>7day Pantry usage</h1>${
      rates
        ? `<nav class="views" aria-label="Page">${link("", "People", !server)}${link("server", "Server", server)}</nav>`
        : ""
    }<nav aria-label="Period">${RANGES.map(
      r =>
        `<a href="?${server ? "view=server&amp;" : ""}days=${r}"${r === range ? ' aria-current="page"' : ""}>${r === 365 ? "1 year" : `${r} days`}</a>`,
    ).join("")}</nav></header>`,
    bottom = `<footer class="soft"><p>A day begins at midnight UTC. Daily counts started on ${date(seen.days[0]!.day, true)}.</p>`;
  if (server) return wrap(top + serverView(seen, names, days, rates) + bottom + "</footer>");
  const each = (f: (d: Day) => number): Cell[] =>
      names.map(day => ({ day, n: days.has(day) ? f(days.get(day)!) : undefined })),
    tile = (name: string, n: string, more: string) =>
      `<section class="card"><h2 class="soft">${name}</h2><p class="big">${n}</p><p class="note">${more}</p></section>`,
    opened = (one: string) => `${one} with at least one member who opened the app`;
  const news = names.map(day => ({ day, n: (days.get(day) ?? early.get(day))?.newHouseholds }));
  return wrap(`${top}
<div class="tiles">
${tile("Households", count(now.households), now.leaving ? `${count(now.leaving)} set to be deleted` : "None set to be deleted")}
${tile("Active households", count(now.activeHouseholds[1]), "In the last 7 days")}
${tile("Members", count(now.members), `${count(now.activeMembers[1])} active in 7 days`)}
${tile("Devices", count(now.devices), now.members ? `${(now.devices / now.members).toFixed(1)} a member` : "")}
${tile("Encrypted data", size(now.bytes), now.households ? `${size(now.bytes / now.households)} a household` : "")}
</div>
<div class="charts">
${lines(
  seen.early.length ? `Before ${date(seen.days[0]!.day)}, only what still exists is counted` : "At the end of each day",
  names.map(day => days.get(day) ?? early.get(day)),
  names,
)}
${columns(
  "Active households",
  opened("Households"),
  each(d => d.activeHouseholds[0]),
  "household",
)}
${columns(
  "Active members",
  "Members who opened the app",
  each(d => d.activeMembers[0]),
  "member",
)}
${columns("New households", "Created that day", news, "new household")}
${columns(
  "Changes",
  "Sent by all households together",
  each(d => d.changes),
  "change",
)}
${sizes(now)}
${synced(seen.sync, names[0]!)}
</div>
${table(names, days, early)}
${bottom}</footer>`);
}
