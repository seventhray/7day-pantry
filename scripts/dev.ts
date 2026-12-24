// Development in one go: npm run dev. A database of its own (port 3011, data in .data/dev), the gateway (4291) and the
// app (4280), which is built as its files change. After a change to server/: npm run publish:dev, and npm run generate
// if tables or reducers changed.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hasTools, keep, ownerFile, ownerSql, publish, startDatabase, stop, together } from "./own-database.ts";
import { ROOT, TOOLS } from "../gateway/settings.ts";

if (!hasTools() || !fs.existsSync(path.join(ROOT, "web/node_modules"))) await stop("Run npm run setup first.");
// The keys are the CLI's own, so bin/stdb and the tests are the owner too.
const keys = path.join(TOOLS, "config"),
  db = "shopping-dev";
const url = await startDatabase({ port: 3011, data: path.join(ROOT, ".data/dev"), keys });
await publish({ url, keys, db, module: ["--module-path", "server"] });
// Tests start hundreds of households, some of them the kind from before encryption.
try {
  ownerSql(keys, url, db, "INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, true, 1000000)");
} catch {
  /* they are there */
}
keep(
  spawn(process.execPath, ["gateway/main.ts"], {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      LIST_PORT: "4291",
      LIST_DB: db,
      LIST_STDB: url,
      LIST_OWNER_TOKEN_FILE: ownerFile(keys),
      LIST_ERRORS: path.join(ROOT, ".data/errors.json"),
    },
  }),
);
keep(
  spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", "4280", "--strictPort", "--host", "127.0.0.1"], {
    cwd: path.join(ROOT, "web"),
    stdio: "inherit",
    env: { ...process.env, VITE_DB: db },
  }),
);
together();
