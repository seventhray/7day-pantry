// The connection to the database: made, checked, made anew, and when the app says that it is offline.
import { demoServer } from "../demo.ts";
import { DEMO } from "../demo-apart.ts";
import { DbConnection } from "../module_bindings/index.ts";
import { TABLES, VIEWS } from "../../../shared/views.ts";
import { stepOf } from "../../../shared/sync-stats.ts";
import { DB, SEND_TIMEOUT_MS, TOKEN_KEY, URI, app, bump, dayBefore, jitter, serverChanged } from "./base.ts";
import { confirmed, sealedOn, wire } from "./household.ts";
import { keepStats, stats } from "./stats.ts";

/** Meals are kept from this day on: four weeks back, further once someone pages there. */
export let mealsFrom = dayBefore(null, 35);

let mealsComing = "";

/**
 * Paging to a week before mealsFrom: ask for it and eight weeks more. A new connection asks for everything seen so far.
 */
export function showMeals(day: string) {
  if (day < mealsFrom && app.keeper) {
    mealsFrom = day;
    bump();
    return;
  } // encrypted: they are all here
  if (day >= mealsFrom || mealsComing || !app.conn || !app.subscribed || app.state !== "online") return;
  const from = (mealsComing = dayBefore(day, 56)),
    c = app.conn;
  const over = () => {
    if (mealsComing === from) mealsComing = "";
  };
  c.subscriptionBuilder()
    .onApplied(() => {
      over();
      if (c === app.conn) {
        mealsFrom = from;
        serverChanged();
      }
    })
    .onError(over)
    .subscribe([`SELECT * FROM my_meals WHERE day >= '${from}' AND day < '${mealsFrom}'`]);
}

/**
 * The app says it is offline only once an attempt to connect has failed. Phones drop connections in the background and
 * often fail the first try as they wake, so for PATIENCE_MS after a loss a failure only leads to the next try; a phone
 * that says itself it has no network is believed at the first. Until then the state is "connecting", which shows on the
 * dot alone. An attempt with no answer in SEND_TIMEOUT_MS has failed too.
 */
const PATIENCE_MS = 4000;

let lostAt = Date.now();
let failures = 0;
let tryTimer: ReturnType<typeof setTimeout> | undefined;

function attemptFailed() {
  if (app.state === "online") return;
  failures++;
  if (app.state !== "offline" && (navigator.onLine === false || Date.now() - lostAt >= PATIENCE_MS))
    app.state = "offline";
  bump();
}

/** From a loss, or from a new attempt once offline: with no connection by the end of this, trying has failed. */
function startClock() {
  clearTimeout(tryTimer);
  tryTimer = setTimeout(() => {
    tryTimer = undefined;
    attemptFailed();
  }, SEND_TIMEOUT_MS);
}

/** Attempts that failed while the app was away say nothing about now. */
export function forgetFailures() {
  if (app.state === "online") return;
  lostAt = Date.now();
  app.state = "connecting";
  startClock();
  bump();
}

const stopClock = () => {
  clearTimeout(tryTimer);
  tryTimer = undefined;
};

/**
 * Connected, or the next attempt's failure: what a button that needs the server waits for before it says there is no
 * connection.
 */
export async function reached(): Promise<boolean> {
  if (app.conn && app.state === "online") return true;
  const before = failures,
    end = Date.now() + 2 * SEND_TIMEOUT_MS;
  if (app.state === "offline") retryIfDown(1000, "asked for");
  while (Date.now() < end) {
    if (app.conn && app.state === "online") return true;
    if (app.state === "offline" && failures > before) return false;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
}

let generation = 0; // a newer connection makes an older one's late callbacks stale
let lastTry = 0;
let everOnline = false;
let demo: ReturnType<typeof demoServer> | null = null;

/**
 * Build a connection. The SDK reconnects a dropped one by itself, but not one that never connected, so the watchdog in
 * start() builds a fresh one whenever the phone has been without a connection for a while.
 */
export function connect() {
  const gen = ++generation,
    live = () => gen === generation;
  const old = app.conn;
  app.conn = null;
  app.subscribed = false;
  app.serverRead = false;
  mealsComing = "";
  app.keeper?.detach();
  app.sendGen++;
  app.sending = false;
  if (old)
    try {
      old.disconnect();
    } catch {
      /* already closed */
    }
  if (DEMO) {
    demo ??= demoServer(() => {
      confirmed();
      if (app.keeper) void app.keeper.sync();
      serverChanged();
    });
    app.conn = demo.conn as unknown as DbConnection;
    app.identityHex = demo.who;
    app.subscribed = true;
    app.state = "online";
    stopClock();
    serverChanged();
    return;
  }
  let token: string | undefined;
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    /* none */
  }
  lastTry = Date.now();
  if (app.state === "online") lostAt = lastTry;
  if (app.state !== "offline") {
    app.state = "connecting";
    bump();
  }
  if (app.state === "offline" || !tryTimer) startClock(); // a retry during the first seconds does not start them over
  app.conn = DbConnection.builder()
    .withUri(URI)
    .withDatabaseName(DB)
    .withToken(token)
    .withAutomaticReconnect({ maxDelayMs: 10000 })
    .onConnect((c: DbConnection, identity: any, tok: string) => {
      if (!live()) return;
      app.identityHex = identity.toHexString();
      try {
        localStorage.setItem(TOKEN_KEY, tok);
      } catch {
        /* this visit only */
      }
      const db = c.db as any;
      const changed = () => {
        if (live()) {
          if (app.subscribed) {
            confirmed();
            if (app.keeper) void app.keeper.sync();
          }
          serverChanged();
        }
      };
      for (const t of [...TABLES, "myMeals"]) {
        db[t].onInsert(changed);
        db[t].onDelete(changed);
        db[t].onUpdate?.(changed);
      }
      c.subscriptionBuilder()
        .onApplied(() => {
          if (!live()) return;
          app.subscribed = true;
          app.state = "online";
          stopClock();
          confirmed();
          stats.catchups[stepOf(Date.now() - lastTry)]++;
          if (everOnline) stats.reconnects++;
          everOnline = true;
          keepStats();
          if (sealedOn(c)) app.keeper!.attach(wire());
          serverChanged(); // and what waits is sent once the rows are in (update.ts)
        })
        .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`).concat(`SELECT * FROM my_meals WHERE day >= '${mealsFrom}'`));
    })
    // The SDK's own reconnect is followed by a fresh connection and subscription, so "online" always means the list was
    // reloaded.
    .onAutomaticReconnect(() => {
      if (live()) {
        console.info("[list] reconnect: after the SDK's reconnect");
        connect();
      }
    })
    .onDisconnect(() => {
      if (live()) {
        if (app.state === "online") {
          lostAt = Date.now();
          app.state = "connecting";
          startClock();
        }
        bump();
      }
    }) // the SDK tries again in about a second
    .onConnectError(() => {
      if (!live()) return;
      attemptFailed();
      // The SDK retries only a connection that was once up. A fresh one that failed is tried again here, every 2
      // seconds.
      setTimeout(() => {
        if (live()) retryIfDown(1500, "after a failed connect");
      }, jitter(2000));
    })
    .build();
}

/** Without a connection: try again now if the last try was a while ago. */
export function retryIfDown(minGapMs: number, why = "") {
  if (app.state !== "online" && Date.now() - lastTry > minGapMs) {
    console.info(`[list] reconnect: ${why}, state ${app.state}`);
    connect();
  }
}

let pinging = false;

/**
 * Prove the connection still answers: a phone back from the background, or one idle a while, can hold a socket that
 * looks open and carries nothing. No answer in 8 seconds rebuilds the connection, which reloads the list.
 */
export async function ping(why: string) {
  if (pinging || !app.conn || app.state !== "online" || !app.cache.household) return; // in no household there is nothing to check
  pinging = true;
  const c = app.conn;
  try {
    await Promise.race([
      (c.reducers as any).ping({}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS)),
    ]);
    if (c === app.conn) {
      if (app.keeper) void app.keeper.sync();
      confirmed();
      bump();
    }
  } catch (e: any) {
    if (c === app.conn) {
      console.info(`[list] reconnect: no answer to a check (${why}): ${e?.message ?? e}`);
      connect();
    }
  } finally {
    pinging = false;
  }
}
