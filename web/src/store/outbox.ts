// The outbox: every change waits here, in order, until the server has answered it.
import type { Op } from "../overlay.ts";
import { did } from "../crash.ts";
import { NO_ROOM } from "../../../shared/room.ts";
import { DAY_FULL, FULL, nextDay } from "../../../shared/keeper.ts";
import { stepOf } from "../../../shared/sync-stats.ts";
import {
  BEFORE_KEY,
  SEND_TIMEOUT_MS,
  app,
  bump,
  idOf,
  jitter,
  load,
  n,
  newId,
  serverChanged,
  takeWaitingRows,
} from "./base.ts";
import { answered, disk, finished, keepOps, tabs, unsaved, writeNotes } from "./storage.ts";
import { noteDrafts } from "./recipe-texts.ts";
import {
  ADDS,
  bytesNow,
  confirmed,
  dayFull,
  events,
  fits,
  held,
  noRoom,
  roomAgain,
  tooBig,
  troubleNow,
} from "./household.ts";
import { keepStats, madeOnline, stats } from "./stats.ts";
import { connect } from "./connection.ts";
import { handInPlan } from "./calendar.ts";
import { scans } from "./scans.ts";
import { t, many } from "../words.ts";
import { heard } from "../heard.ts";

// what became of a change this visit sent, for progress that means saved
export const outcome = new Map<string, "ok" | "failed">();

let lastAt = 0;

/** The phone's time of a change: always later than the last one, even if the clock steps back. */
const stamp = () => (lastAt = Math.max(Date.now(), lastAt + 1));

let gathering: string[] | null = null;

/** The IDs of the changes made in f, to follow what becomes of them. */
export function together(f: () => void): string[] {
  const ids: string[] = (gathering = []);
  try {
    f();
  } finally {
    gathering = null;
  }
  return ids;
}

export const queue = (reducer: string, args: Record<string, unknown>): string => put(reducer, args).id;

/** Put a change in the outbox. kept: once it is on the phone's storage, or false when it can't be. */
export function put(reducer: string, args: Record<string, unknown>): { id: string; kept: Promise<boolean> } {
  const op: Op = {
    reducer,
    args: { changeId: newId(), clientAt: stamp(), ...args },
    household: app.cache.household?.id,
    identity: app.identityHex || undefined,
  };
  app.outbox.push(op);
  did(reducer);
  if (app.state === "online") madeOnline.set(idOf(op), performance.now());
  noteDrafts(op);
  gathering?.push(idOf(op));
  const kept = keepOps([op]);
  bump();
  void send();
  return { id: idOf(op), kept };
}

/**
 * Take changes out of the outbox. A refused one leaves the storage now; a saved one when a copy of the lists contains
 * it.
 */
function finish(ids: string[], refused = false) {
  if (!ids.length) return;
  const gone = new Set(ids);
  for (const id of ids) {
    finished.add(id);
    unsaved.delete(id);
  }
  app.outbox = app.outbox.filter(o => !gone.has(idOf(o)));
  writeNotes();
  if (refused)
    void disk.dropOps(ids).then(
      () => tabs?.postMessage("ops"),
      () => {},
    );
  else {
    answered.push(...ids);
    serverChanged();
  }
}

/** Changes made in another household never go into this one. */
export function dropStrays() {
  const home = app.serverRead ? app.cache.household?.id : undefined,
    was = home ? load(BEFORE_KEY, "") : "";
  if (home && was) {
    // The household was put back as a new one: what waits here for the old one is for it.
    if (was !== home) {
      const its = app.outbox.filter(op => op.household === was);
      for (const op of its) op.household = home;
      if (its.length) void keepOps(its);
      scans.moved(was, home);
      try {
        localStorage.removeItem(BEFORE_KEY);
      } catch {
        /* nothing is of the old one any more */
      }
    }
  }
  const strays = home ? app.outbox.filter(op => op.household && op.household !== home).map(idOf) : [];
  if (!strays.length) return;
  for (const id of strays) {
    outcome.set(id, "failed");
    const op = app.outbox.find(o => idOf(o) === id);
    if (op) scans.refused(op, "made in another household");
  }
  finish(strays, true);
  app.notice = many(
    strays.length,
    "A change made in another household could not be saved.",
    "{n} changes made in another household could not be saved.",
  );
}

export function mergeOps(stored: Op[]) {
  app.outboxRead = true;
  const have = new Map(stored.map(op => [idOf(op), op]));
  for (const [id, op] of unsaved) have.set(id, op);
  app.outbox = [...have.values()]
    .filter(op => !finished.has(idOf(op)) && !app.applied.has(idOf(op)))
    .sort((a, b) => n(a.args.clientAt) - n(b.args.clientAt));
  for (const op of app.outbox) noteDrafts(op);
  for (const op of app.outbox) lastAt = Math.max(lastAt, n(op.args.clientAt));
  dropStrays();
}

const inWords = (args: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...args };
  if ("clientAt" in out) out.clientAt = BigInt(n(out.clientAt));
  return out;
};

/** What an entry of the outbox is about: the IDs in it. */
function about(v: unknown, key = ""): string[] {
  return typeof v === "string"
    ? /uid$/i.test(key) && v
      ? [v]
      : []
    : Array.isArray(v)
      ? v.flatMap(x => about(x))
      : v && typeof v === "object"
        ? Object.entries(v).flatMap(([k, x]) => about(x, k))
        : [];
}

/** The next one to send. In a full household what is small still goes, or nothing could be deleted to make room. */
function nextOp(): Op | undefined {
  roomAgain();
  if (!noRoom()) return app.outbox[0];
  const waits = new Set<string>();
  for (const op of app.outbox) {
    const ids = about(op.args);
    if (!held(op) && !ids.some(x => waits.has(x))) return op;
    for (const x of ids) waits.add(x);
  }
}

let retry: ReturnType<typeof setTimeout> | undefined;

/**
 * Send the outbox in order, one change at a time, while the connection is up and the household is known. Changes leave
 * by ID, never by position: while a send waits, the server's update may already have taken the change out (update.ts).
 */
export async function send() {
  if (app.sending || (dayFull() && performance.now() < app.full!.until)) return;
  roomAgain();
  app.sending = true;
  const g = app.sendGen;
  let sent = false;
  try {
    while (
      app.outbox.length &&
      app.conn &&
      app.state === "online" &&
      app.serverRead &&
      app.cache.household &&
      g === app.sendGen
    ) {
      const op = nextOp();
      if (!op) {
        if (!sent || !app.keeper) break;
        sent = false;
        await app.keeper.makeRoom().catch(() => false);
        continue;
      } // what was deleted takes up room until then
      if (app.applied.has(String(op.args.changeId))) {
        finish([idOf(op)]);
        continue;
      }
      let failure: string | null = null;
      let timedOut = false,
        unsure = false; // unsure: not known to be refused, so it is tried again
      if (app.keeper)
        try {
          // Its answer is what became of it here, from the household's log: only the rules on a phone can refuse a
          // change.
          if (ADDS.test(op.reducer) && !fits(op)) throw new Error(NO_ROOM);
          const o = await app.keeper.send(idOf(op), op.reducer, op.args);
          failure = o.refused ?? (o.void ? "it could not be read back" : null);
        } catch (e: any) {
          failure = String(e?.message ?? e);
          unsure = true;
          timedOut = failure.startsWith("timeout");
        }
      else
        try {
          await Promise.race([
            (app.conn.reducers as any)[op.reducer](inWords(op.args)),
            new Promise((_, reject) =>
              setTimeout(() => {
                timedOut = true;
                reject(new Error("timeout"));
              }, SEND_TIMEOUT_MS),
            ),
          ]);
        } catch (e: any) {
          failure = String(e?.message ?? e);
        }
      if (g !== app.sendGen) return; // the connection was rebuilt meanwhile: the new loop sends this change again
      if (failure && (timedOut || unsure || app.state !== "online" || /connect|closed|socket|network/i.test(failure))) {
        // Send it again later. A phone that lost signal can keep a dead connection for a while, so a send with no
        // answer rebuilds the connection, and the new one sends what waits.
        if (timedOut) {
          console.info("[list] reconnect: a change got no answer");
          connect();
          return;
        }
        clearTimeout(retry);
        if (app.keeper && FULL.test(failure)) {
          const first = !noRoom();
          tooBig.add(idOf(op));
          app.full = { home: app.keeper.me.home, until: performance.now() + 3600_000, bytes: bytesNow() };
          app.trouble = troubleNow();
          bump();
          clearTimeout(retry);
          retry = setTimeout(() => void send(), 3601_000);
          if (first) await app.keeper.makeRoom().catch(() => false);
          continue;
        }
        // Asking again every few seconds would get the same answer until the day is over. It is asked again when the
        // server's day is over, and every hour until then, so no clock that is wrong makes it wait for days.
        const rest =
          app.keeper && DAY_FULL.test(failure)
            ? Math.min(3600_000, nextDay(app.keeper.serverNow()) - app.keeper.serverNow() + 60_000) +
              Math.random() * 300_000
            : 0;
        if (rest) {
          app.full = { home: app.keeper!.me.home, until: performance.now() + rest };
          app.trouble = troubleNow();
          bump();
        }
        retry = setTimeout(() => void send(), rest ? rest + 1000 : jitter(5000));
        break;
      }
      if (dayFull() && !failure) {
        app.full = null;
        app.trouble = troubleNow();
      }
      sent ||= noRoom() && !failure;
      confirmed();
      // The rows this change made came with its answer and may not be drawn yet: they are taken in first, or the screen
      // would show the list without the change for a moment (a moved item flashing back).
      const made = madeOnline.get(idOf(op));
      madeOnline.delete(idOf(op));
      if (failure) stats.refused++;
      else if (made === undefined) stats.waited++;
      else stats.saves[stepOf(performance.now() - made)]++;
      if (!failure) takeWaitingRows();
      // saved, it says, and not among what it shows
      if (!failure && app.serverRead && !app.applied.has(idOf(op))) stats.missing++;
      keepStats();
      finish([idOf(op)], !!failure);
      if (app.keeper && !failure && /Meal$/.test(op.reducer)) handInPlan(app.keeper, true).catch(events.broke);
      outcome.set(String(op.args.changeId), failure ? "failed" : "ok");
      if (failure) scans.refused(op, failure);
      if (failure) app.notice = t("Not saved: {why}", { why: heard(failure) });
      bump();
    }
  } finally {
    if (g === app.sendGen) app.sending = false;
  }
}
