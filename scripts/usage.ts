// How many households, members and devices use this server: a page for whoever runs it, which the app's address doesn't
// have. Off until LIST_USAGE_FROM has the day it may count from (.env.example).
//   node scripts/usage.ts            today's totals
//   node scripts/usage.ts --serve    the page, at LIST_USAGE_HOST and LIST_USAGE_PORT, and a count every 10 minutes
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "../gateway/database.ts";
import { readWork } from "../gateway/work.ts";
import { RATES, USAGE_DIR, USAGE_FROM as FROM, USAGE_HOST, USAGE_PORT } from "../gateway/settings.ts";
import { countDay, dayOf, daysChanges, earlier, withDay, type Day, type Look, type Rows } from "./usage-count.ts";
import { between, plus, reading, type Computer, type Reading } from "./usage-computer.ts";
import { pricesFrom, type Prices } from "./usage-cost.ts";
import { page, SCRIPT, STYLE, type Sync } from "./usage-page.ts";

const FILE = path.join(USAGE_DIR, "days.json"),
  /** Written with every backup (backup.sh). */ STORED = path.join(USAGE_DIR, "stored.json"),
  /** Typed on the page. */ PRICES = path.join(USAGE_DIR, "prices.json");
/** A number, or a time in the shape SpacetimeDB gives it, in microseconds. */
const num = (v: unknown) => Number(/-?\d+/.exec(JSON.stringify(v))?.[0] ?? 0);

/** changes: only those still there. last: each household's last change. */
export async function readRows(now: number): Promise<Rows & { last: Map<string, number> }> {
  const start = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const [households, members, devices, lastDays, leaving, changes, homes] = await Promise.all(
    [
      "SELECT id, created_at FROM household",
      "SELECT account_id, household_id, joined_at FROM membership",
      "SELECT account_id, added_at FROM device",
      "SELECT account_id, day FROM last_day",
      "SELECT COUNT(*) AS n FROM household_state WHERE delete_at > 0",
      `SELECT COUNT(*) AS n FROM sealed_change WHERE time >= ${start}`,
      "SELECT household_id, bytes, seq FROM sealed_home",
    ].map(sql),
  );
  return {
    households: households!.map(r => ({ id: String(num(r[0])), at: num(r[1]) / 1000 })),
    members: members!.map(r => ({ account: String(num(r[0])), household: String(num(r[1])), at: num(r[2]) })),
    devices: devices!.map(r => ({ account: String(num(r[0])), at: num(r[1]) })),
    lastDays: lastDays!.map(r => ({ account: String(num(r[0])), day: num(r[1]) })),
    leaving: num(leaving![0]?.[0]),
    changes: num(changes![0]?.[0]),
    bytes: homes!.reduce((n, r) => n + num(r[1]), 0),
    last: new Map(homes!.map(r => [String(num(r[0])), num(r[2])])),
  };
}
const readDays = (): Day[] => (fs.existsSync(FILE) ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as Day[]) : []);

let last: Reading | null = null,
  /** Since the last count. */ worked: Computer | undefined;
async function feel() {
  const now = await reading(),
    c = last && now && between(last, now, os.cpus().length);
  if (c) worked = plus(worked, c);
  last = now;
}
const readJson = <T>(file: string): T | undefined => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return undefined; // not there, or being written
  }
};
function keep(file: string, what: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(what), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
/** What isn't in the database: the gateway's own count, how hard the computer worked, and how much is stored. */
function rest(days: Day[], day: string): { days: Day[]; waiting: number } {
  let work: ReturnType<typeof readWork> = { days: [], waiting: 0 };
  try {
    work = readWork();
  } catch {
    /* as above */
  }
  const did = new Map(work.days.map(({ day, ...w }) => [day, w])),
    stored = readJson<{ database: number; backups: number }>(STORED);
  const all = days.map(d => {
    const now = did.has(d.day) ? { ...d, work: did.get(d.day)! } : d;
    if (d.day !== day) return now;
    return {
      ...now,
      ...(worked ? { computer: plus(d.computer, worked) } : {}),
      ...(stored ? { stored: { database: stored.database, backups: stored.backups } } : {}),
    };
  });
  worked = undefined;
  return { days: all, waiting: work.waiting };
}

let seen: Look | null = null;
/** Counts today, keeps it, and gives all there is for the page. */
async function look(now = Date.now()) {
  const rows = await readRows(now),
    old = readDays(),
    day = dayOf(now);
  seen = daysChanges(seen, { day, there: rows.changes, last: rows.last }, old.find(d => d.day === day)?.changes);
  const { days, waiting } = rest(withDay(old, countDay({ ...rows, changes: seen.changes }, now)), day);
  keep(FILE, days);
  return { days, waiting, early: earlier(rows, days[0]!.day) };
}
const syncs = async (): Promise<Sync[]> =>
  (await sql("SELECT day, metric, step, n FROM sync_stat")).map(r => ({
    day: String(r[0]),
    metric: String(r[1]),
    step: num(r[2]),
    n: num(r[3]),
  }));

/** LIST_USAGE_HOST is an address, or a network of this computer's, such as tailscale0: then its address there. */
const address = () =>
  net.isIP(USAGE_HOST) ? USAGE_HOST : os.networkInterfaces()[USAGE_HOST]?.find(a => a.family === "IPv4")?.address;
/** Asked for by an address or this computer's name. A site elsewhere can lead its own name here, to read the page. */
const byName = (host = "") => {
  const name = host
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  return !!net.isIP(name) || name === "localhost" || name === os.hostname().toLowerCase();
};
const hash = (s: string) => `'sha256-${crypto.createHash("sha256").update(s).digest("base64")}'`;
const HEAD = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy": `default-src 'none'; style-src ${hash(STYLE)}; script-src ${hash(SCRIPT)}; style-src-attr 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!FROM) {
    console.error(
      "Set LIST_USAGE_FROM to the first day to count, such as 2027-01-31. Your privacy page has to say so.",
    );
    process.exit(1);
  }
  const early = () => dayOf(Date.now()) < FROM;
  if (!process.argv.includes("--serve")) {
    if (early()) console.log(`Counting starts on ${FROM}.`);
    else console.log((await look()).days.at(-1));
  } else {
    // Often enough that a day's last count is near its end, when most of those who came have come
    const count = () => {
      if (!early()) look().catch(e => console.error("usage: not counted:", e instanceof Error ? e.message : e));
    };
    count();
    setInterval(count, 600_000);
    const measure = () => {
      if (!early()) feel().catch(e => console.error("usage: not measured:", e instanceof Error ? e.message : e));
    };
    measure();
    setTimeout(measure, 4000); // the page has something to show soon
    setInterval(measure, 60_000);
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://usage");
      if (!byName(req.headers.host)) return void res.writeHead(403).end();
      if (req.method === "POST" && url.pathname === "/prices") {
        // From this page alone: a site elsewhere could send a form here too
        if (req.headers.origin !== `http://${req.headers.host}`) return void res.writeHead(403).end();
        let sent = "";
        req.setEncoding("utf8").on("data", (s: string) => {
          sent += s;
          if (sent.length > 500) req.destroy();
        });
        req.on("end", () => {
          const prices = pricesFrom(new URLSearchParams(sent));
          try {
            if (prices) keep(PRICES, prices);
          } catch (e) {
            console.error("usage: prices not saved:", e instanceof Error ? e.message : e);
          }
          res.writeHead(303, { location: "/?view=server#costs" }).end();
        });
        return;
      }
      if (req.method !== "GET" || url.pathname !== "/") return void res.writeHead(404).end();
      void (async () => {
        try {
          const seen = early() ? null : { ...(await look()), sync: await syncs() };
          res.writeHead(200, HEAD).end(
            page(seen, FROM, url.searchParams.get("days") ?? "", url.searchParams.get("view") ?? "", {
              ...RATES,
              ...readJson<Prices>(PRICES),
            }),
          );
        } catch (e) {
          console.error("usage:", e instanceof Error ? e.message : e);
          res
            .writeHead(503, { "content-type": "text/plain" })
            .end("Couldn't read the database. Try again in a minute.");
        }
      })();
    });
    // The network may come up after this, or the port be another's for now. The counting goes on meanwhile.
    const open = () => {
      const at = address();
      if (at) server.listen(USAGE_PORT, at);
      else later(`this computer has no network ${USAGE_HOST} now`);
    };
    const later = (why: string) => {
      console.error(`usage: no page: ${why}. Trying again in 15 seconds.`);
      setTimeout(open, 15_000);
    };
    server.on("listening", () => console.log(`usage page on http://${address()}:${USAGE_PORT}`));
    server.on("error", e => later(e.message));
    open();
  }
}
