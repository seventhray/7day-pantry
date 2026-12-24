// node --import ./tests/with-rules.mjs: the server's module file gets shared/local-db.ts for its database.
import { registerHooks } from "node:module";
const LOCAL = new URL("../shared/local-db.ts", import.meta.url).href;
registerHooks({
  resolve: (what, ctx, next) =>
    what === "spacetimedb/server" && !/node_modules/.test(ctx.parentURL ?? "")
      ? { url: LOCAL, shortCircuit: true }
      : next(what, ctx),
});
