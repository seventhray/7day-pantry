// The household's rules, as the server has them. Loaded with shared/local-db.ts in the place of 'spacetimedb/server'
// (web/vite.config.ts, tests/with-rules.mjs), they run on a phone. Plain JavaScript with its own types (rules.d.mts),
// as the module's are the server's.
import * as module from "../server/src/index.ts";
export * from "../server/src/index.ts";
export { leaveLists } from "../server/src/shares.ts";
// (The test runner takes the server's folder for CommonJS, and so wraps its default export once more.)
export const tables = (module.default.tables ? module.default : module.default.default).tables;
