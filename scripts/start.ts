// The whole server in one go: npm start. The database, the gateway and the built app, on http://localhost:4290 unless
// .env says otherwise. Everything it keeps is in one folder (LIST_FOLDER): the database, the keys people's sign-ins
// hang on, and error reports.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hasTools, ownerFile, publish, startDatabase, stop, together } from "./own-database.ts";
import { DIST, ROOT } from "../gateway/settings.ts";

const MODULE = "server/dist/bundle.js";
if (!hasTools() || ![path.join(ROOT, MODULE), path.join(DIST, "index.html")].every(f => fs.existsSync(f)))
  stop("Run npm run setup first.");
const folder = path.resolve(ROOT, process.env.LIST_FOLDER || ".data/server"),
  data = path.join(folder, "db"),
  keys = path.join(folder, "keys"),
  db = "shopping";
// Keys without a database: it was moved or lost. An empty one in its place would look to every device like a server
// that forgot its household.
if (fs.existsSync(ownerFile(keys)) && !fs.existsSync(data))
  stop(`The database is missing: ${data}\nPut it back from a backup. To start over with an empty one, delete ${keys}`);
const { url, child } = await startDatabase({ port: Number(process.env.LIST_DB_PORT || 3031), data, keys });
await publish({ url, keys, db, module: ["--js-path", MODULE] });
const gateway = spawn(process.execPath, ["gateway/main.ts"], {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    LIST_DB: db,
    LIST_STDB: url,
    LIST_OWNER_TOKEN_FILE: ownerFile(keys),
    LIST_ERRORS: process.env.LIST_ERRORS || path.join(folder, "errors.json"),
    LIST_MODELS: process.env.LIST_MODELS || path.join(folder, "ocr-models"),
  },
});
together([child, gateway]);
