// The calendar link. It needs the plan in words, so an encrypted household hands in its days and names only while
// the link is on.
import type { Keeper } from "../../../shared/keeper.ts";
import { DAYS_BACK } from "../../../shared/calendar.ts";
import { planHash } from "../../../shared/chain.ts";
import { app, dayBefore, n } from "./base.ts";
import { events, upToDate, wire } from "./household.ts";
import { direct, sealedCall } from "./calls.ts";

let planTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The calendar link needs the plan in words. Its days and names are handed in only while the household's own state says
 * the link is on, by whichever phone first sees that the server has another plan.
 */
export async function handInPlan(k: Keeper, now = false) {
  const token = k.home.say("calendar"),
    from = dayBefore(null, DAYS_BACK + 1),
    plan = () => [...((app.conn?.db as any)?.mySealedCodes.iter() ?? [])][0]?.plan ?? "";
  const meals = token
      ? JSON.stringify(
          k.home
            .view("my_meals")
            .filter(m => m.day >= from)
            .map(m => ({ uid: m.uid, day: m.day, text: m.text, at: n(m.at) })),
        )
      : "",
    differs = () => app.keeper === k && upToDate() && plan() !== planHash(token, meals);
  if (!differs()) return;
  const put = () => wire().call("putPlan", { home: k.me.home, token, meals });
  if (now) return put();
  planTimer ??= setTimeout(
    () => {
      planTimer = undefined;
      if (differs()) put().catch(events.broke);
      else if (app.keeper) void handInPlan(app.keeper);
    },
    500 + Math.random() * 2500,
  );
}

const newToken = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

/** A new calendar link, in place of any before; or none. */
export const setCalendarLink = (on: boolean) => {
  const token = on ? newToken() : "";
  return app.keeper
    ? sealedCall(async k => {
        await k.tell("calendar", { token });
        await handInPlan(k, true);
      })
    : direct("setCalendarLink", { token });
};

export const calendarAddress = (token: string) => `${location.origin}/calendar/${token}.ics`;
