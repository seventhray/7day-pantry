// The encrypted household on this device (docs/ENCRYPTION.md). Its words come from the device's own state, which the
// keeper (shared/keeper.ts) builds from the household's log. Here is what holds that state, whether it is up to
// date, what keeps it from syncing, and the copy of a household that was left for another.
import type { Op } from "../overlay.ts";
import { HOME_MAX } from "../../../shared/room.ts";
import { DEMO } from "../demo-apart.ts";
import { demoHome } from "../demo.ts";
import { homeDisk } from "../sealed.ts";
import { Keeper, wireOf, type Events } from "../../../shared/keeper.ts";
import type { DbConnection } from "../module_bindings/index.ts";
import { report as reportError } from "../crash.ts";
import { DB, app, bump, idOf, load, n, save, serverChanged } from "./base.ts";
import { disk } from "./storage.ts";
import { t, w } from "../words.ts";
import { heard } from "../heard.ts";

export const NEWER = w("A new version is available. Close and reopen the app to update.");
export const NO_STORAGE = w("This device's storage isn't responding. Close and reopen the app.");
export const homeStore = DEMO ? demoHome() : homeDisk(`list:${DB}`);

/** The household it was left for: when that one has let this phone in, the copy goes. */
const BEHIND_FOR = "list.behindfor";

/**
 * A household that ended because its only person went over to another: its copy, until the other one has let this phone
 * in.
 */
export const behindStore = DEMO ? demoHome() : homeDisk(`list:${DB}:behind`);
let behindIs = load<{ home?: string } | null>(`list.home:list:${DB}:behind`, null)?.home ?? "";
export let behindFor = load(BEHIND_FOR, ""); // until the storage has said (readBehind)
let behindTurn = 0; // counts every change of it: what storage says later about an earlier moment is not taken
export const behindHome = () => behindIs;

export const dropBehind = async () => {
  behindIs = "";
  behindTurn++;
  await behindStore.clear();
};

/** Which one is there, asked of the storage at the start. */
export function readBehind() {
  const turn = behindTurn;
  void behindStore
    .tidy()
    .then(() => behindStore.home())
    .then(h => {
      if (turn === behindTurn && h !== behindIs && !app.going) {
        behindIs = h;
        bump();
      }
    });
}

/** Its copy goes once this household has let the phone in. */
export function leftFor(home: string) {
  behindFor = home;
  save(BEHIND_FOR, home);
}

/**
 * Keep this household beside the other. It counts as kept only once it has been read back whole: it may be the last
 * copy there is.
 */
export async function keepBehind(old: Keeper): Promise<boolean> {
  try {
    await old.keepIn(behindStore);
    const there = await Keeper.load(behindStore, events);
    if (
      there?.me.home === old.me.home &&
      there.home.seq === old.home.seq &&
      there.home.digest === old.home.digest &&
      there.home.phones().length
    ) {
      behindIs = old.me.home;
      behindTurn++;
      return true;
    }
  } catch (e) {
    events.broke(e);
  }
  await dropBehind();
  return false;
}

/**
 * A page that may use several cores reads a receipt faster; the gateway serves one when asked by this cookie, from the
 * next start on.
 */
export function severalCores() {
  if (!/(?:^|;\s*)list-test=1/.test(document.cookie))
    document.cookie = `list-test=1; path=/; max-age=31536000; SameSite=Strict${location.protocol === "https:" ? "; Secure" : ""}`;
}

export const sealedRow = (c: DbConnection): any => [...(c.db as any).mySealed.iter()][0];

/**
 * The household is known not to be encrypted: the server says so now, and nothing here says otherwise. While that is
 * not known (starting up, no signal, keys that could not be read), nothing leaves this phone without a yes.
 */
export const knownReadable = () =>
  app.keeperRead &&
  !app.keeper &&
  !app.plight &&
  app.state === "online" &&
  !!app.conn &&
  !!app.cache.household &&
  !sealedRow(app.conn);

/** This phone holds the keys of the household the server has it in. */
export const sealedOn = (c: DbConnection | null) => !!app.keeper && !!c && sealedRow(c)?.pub === app.keeper.me.home;

/**
 * An encrypted household is as new as the last change this phone could read, and without its key not at all. One in
 * words is, as its rows arrive.
 */
export const upToDate = () => {
  const there = app.conn && app.subscribed ? sealedRow(app.conn) : null;
  return there
    ? !!app.keeper && app.keeper.standing === "current" && app.keeper.home.seq === n(there.seq)
    : !app.keeper;
};

// The last time the server proved the list current: the subscription loaded, a change was
// saved, an update arrived, or a check was answered. Kept on the phone, so offline it can say how old the list is.
const CONFIRMED_KEY = "list.confirmedAt";

export let confirmedAt = (() => {
  try {
    return Number(localStorage.getItem(CONFIRMED_KEY)) || 0;
  } catch {
    return 0;
  }
})();

let confirmedSaved = 0;

export function confirmed() {
  if (app.conn && !upToDate()) return;
  confirmedAt = Date.now();
  if (confirmedAt - confirmedSaved > 10_000) {
    confirmedSaved = confirmedAt;
    try {
      localStorage.setItem(CONFIRMED_KEY, String(confirmedAt));
    } catch {
      /* full */
    }
  }
}

export const isFull = () => !!app.full && app.full.home === app.keeper?.me.home;
export const dayFull = () => isFull() && app.full!.bytes === undefined;
export const noRoom = () => isFull() && app.full!.bytes !== undefined;

/** Changes that were refused for want of room: those after them go first, unless they are about the same things. */
export const tooBig = new Set<string>();

/**
 * What adds a lot. In a full household it waits here, so that what the server still takes is left for deleting and for
 * the lists.
 */
export const ADDS = /^putRecipes?$/;

export const held = (op: Op) => tooBig.has(idOf(op)) || ADDS.test(op.reducer);
export const bytesNow = () => Number((app.conn && sealedRow(app.conn)?.bytes) ?? 0);
export const fits = (op: Op) => bytesNow() + JSON.stringify(op.args).length <= HOME_MAX;

/** There is room again for what waits, or it is time to ask. */
export function roomAgain() {
  if (!noRoom()) return;
  const op = app.outbox.find(held);
  if (op && performance.now() < app.full!.until && (bytesNow() === app.full!.bytes || !fits(op))) return;
  app.full = null;
  tooBig.clear();
  app.trouble = troubleNow();
  bump();
}

const TOLD = {
  "went back": w("Some changes were missing on the server. This device restored them."),
  unsure: w("Some changes were missing on the server, and not all of them could be restored. Check your lists."),
  "back again": w(
    "Some changes were missing on the server. Someone who was removed may be back in the household. An admin should remove them again under Household.",
  ),
  unreadable: w("A change from another device couldn't be read."),
  split: w(
    "Your household's devices are out of sync. Changes made on one may be missing on another. Report it with Send feedback.",
  ),
};

export const events: Events = {
  changed: () => {
    if (app.conn && app.keeper && upToDate()) confirmed();
    serverChanged();
  },
  settled: list => {
    for (const o of list) if (o.fault) console.warn("[list] a rule broke");
  },
  tell: what => {
    app.notice = t(TOLD[what]);
    bump();
  },
  broke: e => {
    console.warn("[list] household:", e);
    reportError("error", e);
  },
};

export const wire = () => wireOf(app.conn, app.identityHex);
const LEFT_HERE = w("Some of your household's data is still on this device. Close and reopen the app to delete it.");

export function troubleNow(): string {
  if (noRoom() && app.keeper?.standing === "current")
    return t("Your household has no storage left. New recipes stay on this device until you delete some.");
  if (dayFull() && app.keeper?.standing === "current")
    return t("Your household reached today's sync limit. New changes stay on this device and sync tomorrow.");
  switch (app.keeper?.standing) {
    case "no key":
      return t(
        "Waiting for the household's new key. It arrives when another device in the household is online. If it doesn't, ask for a new invite.",
      );
    case "old app":
      return t(NEWER);
    case "clock":
      return t("Not syncing. Check this device's date and time.");
    case "stopped":
      return heard(`Not syncing: ${app.keeper.why}`);
    case "out":
      return app.keeper.why ? heard(app.keeper.why.replace("has ended", "has expired")) : "";
    default:
      return !app.keeper && disk.owed() ? t(LEFT_HERE) : "";
  }
}
