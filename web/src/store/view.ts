// What the screens draw, drawn anew on any change.
import { useSyncExternalStore } from "react";
import { app, bump, listeners, version } from "./base.ts";
import { confirmedAt, upToDate } from "./household.ts";
import { mealsFrom } from "./connection.ts";
import { meIn, shown } from "./shown.ts";
import { scans } from "./scans.ts";
import { undo } from "./undo.ts";
import { asking, sheets } from "./products.ts";
import { aloneHere, overError, restoring, undecided } from "./leave.ts";
import { status } from "./update.ts";
import { t, many } from "../words.ts";
import { heard } from "../heard.ts";

export const clearNotice = () => {
  app.notice = "";
  bump();
};

let view: { version: number; data: ReturnType<typeof compute> } | null = null;

function compute() {
  const data = shown(),
    me = meIn(data);
  return {
    ...data,
    undo: undo ? undo.text : null,
    canUndo: !!undo?.put,
    undoOver: !!undo?.over,
    asking,
    sheets,
    me,
    confirmedAt,
    state: app.state,
    waiting: app.outbox.length,
    mealsFrom,
    scans: scans.all(),
    arrivals: app.arrivals,
    thisPhone: app.identityHex,
    synced: !app.conn || upToDate(),
    iOwn: !!data.people?.find(p => p.accountId === data.account?.accountId)?.owner,
    status: heard(status),
    notice: app.notice,
    trouble: undecided()
      ? t(
          "Waiting to hear if you joined the other household. This needs a connection. Changes you make now may be lost.",
        )
      : app.trouble,
    plight: app.plight,
    going: !!app.going,
    overError,
    restoring: !!restoring,
    cameByInvite: app.keeper?.me.hello?.by === "invite",
    alone: aloneHere(),
    held: app.plight === "no key" ? app.outbox.length : 0,
    others: app.keeper ? app.keeper.others.map(p => p.who) : null,
    codeComing: !!app.keeper?.codeComing,
    sealed: !!app.keeper?.me.sure,
    unready:
      app.keeper || !app.conn
        ? []
        : [...(app.conn.db as any).myPhoneKeys.iter()].map((p: any) => ({
            accountId: String(p.accountId),
            label: String(p.label),
            ready: !!p.box,
          })),
    welcome: app.welcome,
    joined: !!data.household,
  };
}

/** Everything the screens draw, re-drawn on any change. */
export function useList() {
  return useSyncExternalStore(
    l => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => {
      if (!view || view.version !== version) view = { version, data: compute() };
      return view.data;
    },
  );
}

/** "just now", "4 minutes ago", "2 hours ago", "yesterday". */
export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, now - at) / 1000;
  if (!at) return t("never");
  if (s < 60) return t("just now");
  if (s < 3600) {
    const m = Math.floor(s / 60);
    return many(m, "{n} minute ago", "{n} minutes ago");
  }
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    return many(h, "{n} hour ago", "{n} hours ago");
  }
  const d = Math.floor(s / 86400);
  return d === 1 ? t("yesterday") : many(d, "{n} day ago", "{n} days ago");
}
