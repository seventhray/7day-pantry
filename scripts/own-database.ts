// A SpacetimeDB of this project's own, for development (dev.ts) and for a server started with npm start (start.ts).
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, TOOLS } from "../gateway/settings.ts";

export const hasTools = () => fs.existsSync(path.join(TOOLS, "bin/current/spacetimedb-standalone"));

/** What was started here. It is stopped with this program, the last one first, however this one ends. */
const started: ChildProcess[] = [];
const runs = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
export function keep(child: ChildProcess): ChildProcess {
  if (!started.length) {
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => void end(0));
    process.on("exit", () => started.filter(runs).forEach(c => c.kill()));
  }
  started.push(child);
  return child;
}
let ending = false;
async function end(code: number): Promise<never> {
  if (ending) return new Promise<never>(() => {});
  ending = true;
  for (const c of [...started].reverse())
    if (runs(c)) {
      const gone = new Promise(done => c.once("exit", done));
      c.kill("SIGTERM");
      await Promise.race([gone, sleep(10_000)]);
    }
  process.exit(code);
}
/** Ends with a word on what to do, instead of a stack. */
export const stop = (why: string): Promise<never> => {
  if (!ending) console.error(why);
  return end(1);
};
/** Runs until one of them ends or this is told to stop. */
export function together(): void {
  for (const c of started)
    if (!runs(c)) void end(1);
    else c.once("exit", code => void end(code || 1));
}

const answers = (url: string) =>
  fetch(`${url}/v1/ping`).then(
    r => r.ok,
    () => false,
  );
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

/**
 * The server on its data folder. keys: the folder with the keys that sign people's sign-ins, made at the first start.
 * What it says goes to a file beside the data.
 */
export async function startDatabase({
  port,
  data,
  keys,
}: {
  port: number;
  data: string;
  keys: string;
}): Promise<string> {
  const url = `http://127.0.0.1:${port}`;
  if (await answers(url)) await stop(`Something is running on port ${port} already. Stop it first.`);
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  const log = `${data}.log`,
    said = fs.openSync(log, "w", 0o600);
  // In a group of its own: Ctrl-C reaches this program, which stops it once the gateway is gone.
  const child = keep(
    spawn(
      path.join(TOOLS, "bin/current/spacetimedb-standalone"),
      ["start", "--listen-addr", `127.0.0.1:${port}`, "--data-dir", data, "--jwt-key-dir", keys],
      { stdio: ["ignore", said, said], detached: true },
    ),
  );
  for (let i = 0; i < 300 && runs(child); i++) {
    if (await answers(url)) return url;
    await sleep(100);
  }
  return stop(`The database didn't start.\n${fs.readFileSync(log, "utf8").trim().split("\n").slice(-5).join("\n")}`);
}

const cli = (keys: string, args: string[]) =>
  execFileSync(
    path.join(TOOLS, "bin/current/spacetimedb-cli"),
    [`--root-dir=${TOOLS}`, `--config-path=${ownerFile(keys)}`, ...args],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
/** The database owner's sign-in, which publishes the module and reads as the owner. */
export const ownerFile = (keys: string) => path.join(keys, "cli.toml");
export async function publish({
  url,
  keys,
  db,
  module,
}: {
  url: string;
  keys: string;
  db: string;
  module: string[];
}): Promise<void> {
  const file = ownerFile(keys);
  if (!fs.existsSync(file) || !/^spacetimedb_token/m.test(fs.readFileSync(file, "utf8"))) {
    const { token } = (await fetch(`${url}/v1/identity`, { method: "POST" }).then(r => r.json())) as { token: string };
    cli(keys, ["login", "--token", token]);
    fs.chmodSync(file, 0o600);
  }
  try {
    cli(keys, ["publish", "-s", url, ...module, "-y", db]);
  } catch (e) {
    await stop(`The database refused this version of the app.\n${(e as { stderr?: string }).stderr ?? e}`);
  }
}
export const ownerSql = (keys: string, url: string, db: string, query: string) =>
  cli(keys, ["sql", "-s", url, db, query]);
