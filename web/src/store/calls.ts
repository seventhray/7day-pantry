// Calls that wait for the server's answer, and are not put in the outbox. '' or what went wrong, in words.
import { DAY_FULL, FULL, type Keeper } from "../../../shared/keeper.ts";
import { DEMO, NOT_HERE } from "../demo-apart.ts";
import { app, serverChanged } from "./base.ts";
import { connect, reached } from "./connection.ts";

/** Joining and starting a household need the connection, since they decide which rows this phone may see. */
export const direct = async (reducer: string, args: Record<string, unknown>) => {
  if (!(await reached()) || !app.conn) return "No connection.";
  try {
    await (app.conn.reducers as any)[reducer](args);
    return "";
  } catch (e: any) {
    return String(e?.message ?? e);
  }
};

/** For what does not wait to be sent again. */
const DAY_OVER = "Not done: your household reached today's sync limit. Try again tomorrow.";

/** A call that makes the household's keys do something: '' or what went wrong, in words. */
export async function sealedCall(
  f: (k: Keeper) => Promise<unknown>,
  /** Its log alone hears of it. */ inDemo = false,
): Promise<string> {
  if (DEMO && !inDemo) return NOT_HERE;
  if (!(await reached()) || !app.keeper) return "No connection.";
  try {
    await f(app.keeper);
    serverChanged();
    return "";
  } catch (e: any) {
    const m = String(e?.message ?? e);
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to a call");
      connect();
    }
    return /^(timeout|no connection|not up to date)/.test(m)
      ? "No connection."
      : DAY_FULL.test(m)
        ? DAY_OVER
        : FULL.test(m)
          ? "Not done: your household has no storage left. Delete some recipes."
          : m;
  }
}
