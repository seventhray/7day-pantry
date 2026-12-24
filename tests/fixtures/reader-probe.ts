// Started by tests/queue.test.ts with the reader's permissions: tries what a reader must not be able to do.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
const can = (f: () => unknown) => { try { f(); return true; } catch { return false; } };
process.send!({ read: can(() => fs.readFileSync(process.argv[2])), write: can(() => fs.writeFileSync(new URL("./x", import.meta.url), "x")),
  run: can(() => { const r = spawnSync("true"); if (r.error) throw r.error; }), own: can(() => fs.readFileSync(new URL(import.meta.url))) });
