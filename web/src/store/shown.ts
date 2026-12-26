// The lists as the person has them: the server's rows with this device's own changes on top.
import { NOT_SOLD, applyOps, fromNotes, type Snapshot } from "../overlay.ts";
import { app } from "./base.ts";

/** The lists as they are with this phone's own changes. */
export function shown() {
  const data = applyOps(
    app.cache,
    app.outbox.filter(op => !app.applied.has(String(op.args.changeId))),
    app.identityHex,
  );
  data.lists.sort((a, b) => a.position - b.position);
  data.items = fromNotes(data.items, data.recipes);
  data.notAt = data.options.filter(o => o.product === NOT_SOLD);
  data.options = data.options.filter(o => o.product !== NOT_SOLD);
  return data;
}

/** This phone's own line among the household's. */
export const meIn = (data: Snapshot) => data.members.find(m => m.identityHex === app.identityHex) ?? null;
