// Starting the app: what the device holds, the connection, and what is looked after while it is open.
import type { Op, Snapshot } from "../overlay.ts";
import { demoRegion } from "./region.ts";
import { Keeper } from "../../../shared/keeper.ts";
import { fill } from "../demo.ts";
import {
  CACHE_KEY,
  EMPTY,
  LEAVING_KEY,
  SEND_TIMEOUT_MS,
  app,
  bump,
  idOf,
  jitter,
  load,
  serverChanged,
} from "./base.ts";
import { TAB_NOTES, disk, keepOps, notesHere, saveCopy, saveIfDue, tabs, unsaved } from "./storage.ts";
import { texts, withText } from "./recipe-texts.ts";
import { NEWER, NO_STORAGE, confirmed, events, homeStore, readBehind, troubleNow, upToDate } from "./household.ts";
import { fillRecipes } from "./rows.ts";
import { keepStats, startStatsOver, stats } from "./stats.ts";
import { connect, forgetFailures, ping, reached, retryIfDown } from "./connection.ts";
import { direct } from "./calls.ts";
import { readsReceipts, scans } from "./scans.ts";
import { beginAsking, loadNames } from "./shared-names.ts";
import { loadPrices, sendPrices } from "./shared-prices.ts";
import { sendWordings } from "./wording.ts";
import { mergeOps, send } from "./outbox.ts";
import { clearHousehold, tidyUp } from "./clear.ts";
import { addItem, addList } from "./lists.ts";
import { addStore, markNotSold, putOffer, setStorePrice } from "./stores.ts";
import { askPrice } from "./products.ts";
import { putMeal, putRecipe } from "./recipes.ts";
import { createHousehold } from "./join.ts";
import { startBack } from "./tabs.ts";
import { t } from "../words.ts";

/**
 * Read the saved copy and the waiting changes, before the first render. Notes in localStorage (from before 2026-12-22,
 * or from a tab closed mid-write) move to IndexedDB, and are erased only once they are there. Storage that does not
 * answer in 2.5 seconds is not waited for: the app opens, and what it held joins in when it answers.
 */
export async function restore() {
  // Closed just after it left, with the household's keys gone and its lists not yet: the rest goes now, before any of
  // it is shown.
  if (
    load(LEAVING_KEY, "") &&
    !(await Promise.race([homeStore.home(), new Promise<string>(r => setTimeout(r, 2000, "no answer"))]))
  )
    await clearHousehold();
  const notes = notesHere(),
    noted: Op[] = [];
  for (const k of notes) {
    const ops = load<Op[]>(k, []);
    if (Array.isArray(ops)) noted.push(...ops.filter(op => op?.reducer && op.args?.changeId));
  }
  const old = load<Snapshot | null>(CACHE_KEY, null);
  const adopt = (ops: Op[], copy: Snapshot | null | undefined) => {
    if (copy && !app.cache.household && !app.serverRead)
      // a copy saved by an older version lacks the newer parts
      app.cache = { ...EMPTY, ...copy, recipes: (copy.recipes ?? []).map(({ partial: _, ...r }) => withText(r)) };
    mergeOps(ops);
    bump();
    fillRecipes();
  };
  for (const op of noted) unsaved.set(idOf(op), op);
  const reading = disk
    .load()
    .then(async ({ ops, snapshot, texts: saved }) => {
      for (const t of saved) texts.set(t.uid, t);
      // A copy from before 2026-12-22 holds the text inside: it moves to its own place.
      const inside = ((old ?? snapshot)?.recipes ?? [])
        .filter(r => !r.partial && texts.get(r.uid)?.at !== r.at)
        .map(r => ({ uid: r.uid, at: r.at, ingredients: r.ingredients, steps: r.steps, notes: r.notes }));
      for (const t of inside) texts.set(t.uid, t);
      if (inside.length) await disk.saveTexts(inside, []).catch(() => {});
      // A copy in localStorage is newer than one in IndexedDB: it is written only when IndexedDB fails, and erased when
      // it works.
      adopt(ops, old ?? snapshot);
      if (noted.length && (await keepOps(noted)))
        for (const k of notes)
          if (k !== TAB_NOTES)
            try {
              localStorage.removeItem(k);
            } catch {
              /* none */
            }
      if (old && !app.serverRead) saveCopy();
    })
    .catch(e => {
      console.warn("[list] no IndexedDB:", e?.message ?? e);
      adopt([], old);
      if (disk.owed()) {
        app.trouble = troubleNow();
        bump();
        setTimeout(tidyUp, 3000);
      }
    });
  if (tabs)
    tabs.onmessage = e =>
      e.data?.left !== undefined
        ? void (app.keeper && app.keeper.me.home !== e.data.left ? 0 : clearHousehold(true))
        : void disk.ops().then(
            ops => {
              mergeOps(ops);
              bump();
              // The tab that made a change sends it. This one does too a little later, in case that tab was closed;
              // twice is harmless.
              setTimeout(() => void send(), 3000);
            },
            () => {},
          );
  const held = Keeper.load(homeStore, events)
    .then(
      k => {
        app.keeper ??= k;
        fillRecipes();
      },
      e => {
        if ((e as Error)?.name === "NewerRules") app.blocked = t(NEWER);
        else {
          app.blocked = t(NO_STORAGE);
          events.broke(e);
        }
      },
    )
    .finally(() => {
      app.keeperRead = true;
      serverChanged();
    });
  await Promise.race([Promise.all([reading, held]), new Promise(r => setTimeout(r, 2500))]);
}

/** The household at /demo (demo-apart.ts): started and filled in this page, anew each time. */
export async function openDemo() {
  app.keeperRead = true;
  start();
  const e = await createHousehold("Alex");
  if (e) throw new Error(e);
  app.welcome = false;
  fill(
    { addItem, addList, addStore, setStorePrice, markNotSold, putOffer, putRecipe, putMeal },
    app.cache.lists[0]!.uid,
    demoRegion().measures === "metric",
  );
  for (const end = Date.now() + 15_000; app.outbox.length && Date.now() < end;)
    await new Promise(r => setTimeout(r, 30));
}

let reportedAt = 0;

/** Hand the counts in, at most every ten minutes; they start over once the server has them. */
async function report() {
  const some = [...stats.saves, ...stats.catchups, stats.waited, stats.refused, stats.missing, stats.reconnects].some(
    Boolean,
  );
  if (!some || !app.conn || app.state !== "online" || !app.cache.household || Date.now() - reportedAt < 600_000) return;
  reportedAt = Date.now();
  const sent = startStatsOver();
  if (await direct("reportSync", sent)) {
    // not taken: they count again
    for (const k of ["saves", "catchups"] as const) stats[k] = stats[k].map((x, i) => x + sent[k][i]);
    for (const k of ["waited", "refused", "missing", "reconnects"] as const) stats[k] += sent[k];
  }
  keepStats();
}

/**
 * Prove the list is current, for Done shopping: the server answers a check, and then every change waiting on this phone
 * is saved (up to 8 seconds). The server sends its updates in order, so once the check is answered, everything others
 * saved before it is already on this phone.
 */
export async function verify(again = false): Promise<{ reached: boolean; saved: boolean }> {
  const left = () => app.outbox.filter(o => !app.applied.has(String(o.args.changeId))).length,
    no = () => ({ reached: false, saved: left() === 0 });
  // Offline is only said after a failed attempt, so it is an answer already; Retry asks for a new one.
  if (app.state === "offline" && !again) {
    retryIfDown(1000, "checkout check");
    return no();
  }
  if (!(await reached())) return no();
  let c = app.conn!;
  try {
    await Promise.race([
      (c.reducers as any).ping({}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS / 2)),
    ]);
  } catch {
    if (c === app.conn) {
      console.info("[list] reconnect: no answer to the checkout check");
      connect();
    }
  }
  // The connection was dead and is rebuilt: a new one starts by loading the list, which proves as much.
  if (c !== app.conn || app.state !== "online") {
    if (!(await reached())) return no();
    c = app.conn!;
  }
  void send();
  const end = Date.now() + 8000,
    behind = () => !upToDate();
  while ((left() || behind()) && Date.now() < end && c === app.conn && app.state === "online")
    await new Promise(r => setTimeout(r, 200));
  if (behind()) {
    bump();
    return no();
  }
  confirmed();
  bump();
  return { reached: true, saved: left() === 0 };
}

let hiddenAt = 0;

/**
 * Signal is back, but the connection from before may be dead without saying so, and a change sent on it waits for all of
 * SEND_TIMEOUT_MS: someone else in the store still sees milk to get. So for a while the first waiting change has less
 * time, and then goes over a new connection. Sent twice, it counts once.
 */
const HURRY_MS = 2500;
function hurry(rounds = 4) {
  const first = app.outbox[0] && idOf(app.outbox[0]),
    gen = app.sendGen;
  if (!first || !rounds) return;
  setTimeout(() => {
    if (!app.outbox[0] || app.sendGen !== gen) return;
    if (idOf(app.outbox[0]) !== first || !app.sending) return hurry(rounds - 1);
    console.info("[list] reconnect: online again, and a change got no answer");
    connect();
  }, HURRY_MS);
}

/** quiet: the page has no window (widgets.ts). What only a person at the screen has a use for waits for the next one. */
export function start(quiet = false) {
  startBack();
  readBehind();
  if (app.conn) return;
  beginAsking();
  connect();
  if (quiet) return;
  setInterval(() => {
    if (document.visibilityState === "visible") void ping("every minute");
    void report();
  }, jitter(60000));
  try {
    (navigator as any).storage?.persist?.();
  } catch {
    /* not offered */
  }
  scans.start();
  const names = () => {
    if (!readsReceipts()) return;
    void loadNames();
    void loadPrices();
    void sendWordings();
  };
  setTimeout(names, 3000);
  setInterval(() => void sendPrices(), jitter(600_000));
  setInterval(() => retryIfDown(10000, "watchdog"), 5000);
  // Signal back, or the app brought to the front: try at once.
  addEventListener("online", () => {
    retryIfDown(0, "online event");
    void send();
    hurry();
    names();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      saveIfDue();
      void app.keeper?.keepCopy();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt > 3000) forgetFailures();
    retryIfDown(1000, "visible");
    askPrice();
    if (hiddenAt && Date.now() - hiddenAt > 15000) void ping("back in front");
    names();
  });
}
