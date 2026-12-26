// The whole server in one go: npm start. The database, the gateway and the built app, on http://localhost:4290 unless
// .env says otherwise. Everything it keeps is in one folder (LIST_FOLDER): the database, the keys people's sign-ins
// hang on, and error reports.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hasTools, keep, ownerFile, publish, startDatabase, stop, together } from "./own-database.ts";
import { DIST, ROOT, USAGE_FROM } from "../gateway/settings.ts";

const MODULE = "server/dist/bundle.js";
const folder = path.resolve(ROOT, process.env.LIST_FOLDER || ".data/server"),
  data = path.join(folder, "db"),
  keys = path.join(folder, "keys"),
  db = "shopping";
const inside = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

/**
 * How far this folder is: "starting" from the first start until it has gone through once, then "installed". With it a
 * database that is gone is told from one that was never made: an empty one in its place would look to every device like
 * a server that forgot its household.
 */
const record = path.join(folder, "installation"),
  note = (how: "starting" | "installed") => fs.writeFileSync(record, `${how}\n`, { mode: 0o600 });
async function firstStart(): Promise<boolean> {
  const how = fs.existsSync(record) ? fs.readFileSync(record, "utf8").trim() : "";
  if (how === "starting" || (!how && !inside(data).length && !inside(keys).length)) return true;
  if (!inside(path.join(data, "replicas")).length)
    await stop(
      `The database is missing: ${data} has none.\nPut it back from a backup. To start over with nothing, empty ${folder}`,
    );
  if (!["id_ecdsa", "id_ecdsa.pub", path.basename(ownerFile(keys))].every(f => fs.existsSync(path.join(keys, f))))
    await stop(
      `The server's keys are missing from ${keys}\nPut them back from the same backup as the database. Without them every device is signed out.`,
    );
  return false;
}

try {
  if (!hasTools() || ![path.join(ROOT, MODULE), path.join(DIST, "index.html")].every(f => fs.existsSync(f)))
    await stop("Run npm run setup first.");
  const first = await firstStart();
  if (first) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    note("starting");
  }
  const url = await startDatabase({ port: Number(process.env.LIST_DB_PORT || 3031), data, keys });
  if (!first && !(await fetch(`${url}/v1/database/${db}`)).ok)
    await stop(`The database in ${data} isn't this app's, or is damaged.\nPut it back from a backup.`);
  await publish({ url, keys, db, module: ["--js-path", MODULE] });
  note("installed");
  const env = {
      ...process.env,
      LIST_DB: db,
      LIST_STDB: url,
      LIST_OWNER_TOKEN_FILE: ownerFile(keys),
      LIST_ERRORS: process.env.LIST_ERRORS || path.join(folder, "errors.json"),
      LIST_USAGE_DIR: process.env.LIST_USAGE_DIR || path.join(folder, "usage"),
    },
    run = (...what: string[]) => keep(spawn(process.execPath, what, { cwd: ROOT, stdio: "inherit", env }));
  run("gateway/main.ts");
  if (USAGE_FROM) run("scripts/usage.ts", "--serve");
  together();
} catch (e) {
  await stop(`The server didn't start: ${(e as Error)?.stack ?? e}`);
}
