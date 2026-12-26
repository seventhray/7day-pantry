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
import { USAGE_DIR, USAGE_FROM as FROM, USAGE_HOST, USAGE_PORT } from "../gateway/settings.ts";
import { countDay, dayOf, earlier, withDay, type Day, type Rows } from "./usage-count.ts";
import { page, SCRIPT, STYLE, type Sync } from "./usage-page.ts";

const FILE = path.join(USAGE_DIR, "days.json");
/** A number, or a time in the shape SpacetimeDB gives it, in microseconds. */
const num = (v: unknown) => Number(/-?\d+/.exec(JSON.stringify(v))?.[0] ?? 0);

export async function readRows(now: number): Promise<Rows> {
  const start = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const [households, members, devices, lastDays, leaving, changes, bytes] = await Promise.all(
    [
      "SELECT id, created_at FROM household",
      "SELECT account_id, household_id, joined_at FROM membership",
      "SELECT account_id, added_at FROM device",
      "SELECT account_id, day FROM last_day",
      "SELECT COUNT(*) AS n FROM household_state WHERE delete_at > 0",
      `SELECT COUNT(*) AS n FROM sealed_change WHERE time >= ${start}`,
      "SELECT bytes FROM sealed_home",
    ].map(sql),
  );
  return {
    households: households!.map(r => ({ id: String(num(r[0])), at: num(r[1]) / 1000 })),
    members: members!.map(r => ({ account: String(num(r[0])), household: String(num(r[1])), at: num(r[2]) })),
    devices: devices!.map(r => ({ account: String(num(r[0])), at: num(r[1]) })),
    lastDays: lastDays!.map(r => ({ account: String(num(r[0])), day: num(r[1]) })),
    leaving: num(leaving![0]?.[0]),
    changes: num(changes![0]?.[0]),
    bytes: bytes!.reduce((n, r) => n + num(r[0]), 0),
  };
}
const readDays = (): Day[] => (fs.existsSync(FILE) ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as Day[]) : []);

/** Counts today, keeps it, and gives all there is for the page. */
async function look(now = Date.now()) {
  const rows = await readRows(now),
    days = withDay(readDays(), countDay(rows, now));
  fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(days), { mode: 0o600 });
  fs.renameSync(`${FILE}.tmp`, FILE);
  return { days, early: earlier(rows, days[0]!.day) };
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
  "content-security-policy": `default-src 'none'; style-src ${hash(STYLE)}; script-src ${hash(SCRIPT)}; style-src-attr 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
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
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://usage");
      if (!byName(req.headers.host)) return void res.writeHead(403).end();
      if (req.method !== "GET" || url.pathname !== "/") return void res.writeHead(404).end();
      void (async () => {
        try {
          const seen = early() ? null : { ...(await look()), sync: await syncs() };
          res.writeHead(200, HEAD).end(page(seen, FROM, url.searchParams.get("days") ?? ""));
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
