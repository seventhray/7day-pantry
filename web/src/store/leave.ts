// Leaving a household: signing out, going over to another, coming back, and what a device does when the server has
// lost it.
import { cleanSecret } from "../../../shared/seal.ts";
import { Keeper, Undecided } from "../../../shared/keeper.ts";
import { BEFORE_KEY, INVITE_KEY, LEAVING_KEY, app, bump, newId, phoneKind, save, serverChanged } from "./base.ts";
import {
  NO_STORAGE,
  behindHome,
  behindStore,
  dayFull,
  dropBehind,
  events,
  homeStore,
  isFull,
  keepBehind,
  leftFor,
  noRoom,
  sealedRow,
  wire,
} from "./household.ts";
import { connect, reached } from "./connection.ts";
import { direct, sealedCall } from "./calls.ts";
import { meIn, shown } from "./shown.ts";
import { clearHousehold } from "./clear.ts";
import { arrived, deadInvite, inviteFrom, joinFromLink, settled } from "./join.ts";
import { t, w, many, together, original } from "../words.ts";
import { heard } from "../heard.ts";

/** This device alone: the person's others stay as they are. */
export const signOutHere = async () => {
  if (!app.keeper) return t("No connection.");
  if (!(await reached()) || !app.keeper) return t("No connection.");
  app.leaving = true;
  save(LEAVING_KEY, app.keeper.me.home);
  try {
    await app.keeper.signOut();
    app.leaving = false;
    await clearHousehold();
    return "";
  } catch (e: any) {
    const m = String(e?.message ?? e);
    app.leaving = false;
    // It may have gone through, and only the answer is lost: then the server's lists say so once the connection is
    // back.
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to signing out");
      connect();
      return t("The server isn't responding. This device will sign out when the connection is restored.");
    }
    save(LEAVING_KEY, "");
    return /^(no connection|not up to date)/.test(m) ? t("No connection.") : heard(m);
  }
};

/** The invite that was opened is not wanted, or no use here. */
export const dropInvite = () => {
  overError = "";
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* none */
  }
  if (location.pathname !== "/") history.replaceState(history.state, "", "/");
  bump();
};

/**
 * Go over from this household to the one the opened invite is for. The server does both in one step, so there is no
 * moment with neither. alone: nobody else is here, and this one ends; its copy stays on this device until the other has
 * let it in. '' or an error.
 */
export const leaveForInvite = (
  alone: boolean,
  /** Also when no copy can be kept. */ anyway = false,
): Promise<string> => {
  overError = "";
  return (app.going ??= leaveNow(alone, anyway)
    .catch(e => {
      events.broke(e);
      return t("Something went wrong. Nothing was changed.");
    })
    .then(e => (overError = e))
    .finally(() => {
      app.going = null;
      bump();
    }));
};

/** Why it did not happen, until it is read: the question is drawn anew after the try. */
export let overError = "";

export const NO_COPY = w(
  "This device can't keep a copy of your household. If the other one doesn't let you in, yours can't be restored. Join anyway?",
);

async function leaveNow(alone: boolean, anyway: boolean): Promise<string> {
  const code = cleanSecret(joinFromLink());
  bump();
  if (!(await reached()) || !app.keeper) return t("No connection.");
  if (!code || !(await inviteFrom(code)))
    return app.state === "online"
      ? t("This invite has expired. Ask for a new one. Nothing was changed.")
      : t("No connection.");
  const end = Date.now() + 8000;
  while (app.outbox.length && !isFull() && Date.now() < end) await new Promise(r => setTimeout(r, 100));
  if (app.outbox.length)
    return noRoom()
      ? t("Some changes haven't synced, because your household has no storage left.")
      : dayFull()
        ? t("Some changes haven't synced, because your household reached today's sync limit. Try again tomorrow.")
        : t("Some changes haven't synced yet. Try again in a moment.");
  if (!app.keeper) return t("No connection.");
  const old = app.keeper,
    name = meIn(shown())?.name || t("Me");
  app.settling++;
  try {
    // One copy at a time: the one there is may be the last of another household.
    if (alone && behindHome() && behindHome() !== old.me.home)
      return t("Your previous household is still on this device. Restore or delete it first.");
    if (alone && !(await keepBehind(old)) && !anyway) return NO_COPY;
    try {
      await old.switchTo({ code, name, label: phoneKind() }, alone);
    } catch (e: any) {
      const m = String(e?.message ?? e);
      // It may have gone through. Both households' keys and the copy stay, and the server's lists tell, on a new
      // connection (applyServer).
      if (e instanceof Undecided) {
        console.info("[list] reconnect: no answer to going over");
        connect();
        return "";
      }
      if (alone) await dropBehind();
      return /^(no connection|not up to date|not connected)/i.test(m)
        ? t("No connection.")
        : together(heard(m), t("Nothing was changed."));
    }
    before = name;
    const e = await goOver(old);
    if (/expired/.test(original(e) || e)) deadInvite(code);
    return e;
  } finally {
    app.settling--;
    serverChanged();
  }
}

/** The server has this device in the other household. */
async function goOver(old: Keeper): Promise<string> {
  const to = old.me.next;
  if (!to) return t("Something went wrong. Try again.");
  // Only a copy of the household being left goes once the other one lets this device in. One of an earlier household
  // stays, and is offered.
  const ours = !!behindHome() && behindHome() === old.me.home;
  if (ours) leftFor(to.home);
  const lost = app.outbox.length;
  await clearHousehold(false, false, true);
  app.welcome = true;
  const e = await arrived(await Keeper.goOver(homeStore, events, old));
  if (e) app.welcome = false;
  else {
    if (ours) void dropBehind();
    try {
      localStorage.removeItem(INVITE_KEY);
    } catch {
      /* none */
    }
  } // let in: what was left behind is not needed any more
  if (lost)
    app.notice = many(
      lost,
      "A change made in your previous household couldn't be saved.",
      "{n} changes made in your previous household couldn't be saved.",
    );
  return e;
}

/** It was on its way when the answer was lost, or the app was closed, and the server says that it is there. */
export function goOn(old: Keeper) {
  if (app.going) return;
  app.settling++;
  app.going = goOver(old)
    .catch(e => {
      events.broke(e);
      return t("Something went wrong. Try again.");
    })
    .finally(() => {
      app.going = null;
      app.settling--;
      serverChanged();
      bump();
    });
  bump();
}

export const isGoing = () => !!app.going;

/** Asked for, and no word yet of whether it happened. */
export const undecided = () => !app.going && !!app.keeper?.me.next?.open;

/** The household that was left for another is still on this device: the other one has not let it in. */
export const leftBehind = () => !app.going && !!behindHome() && behindHome() !== app.keeper?.me.home;

/** Back to it, as a new household with everything in it: on the server it ended when it was left. '' or an error. */
export const restorePrevious = (): Promise<string> =>
  (restoring ??= bringBack().finally(() => {
    restoring = null;
    bump();
  }));

export let restoring: Promise<string> | null = null;

async function bringBack(): Promise<string> {
  bump();
  if (!(await reached()) || !app.conn) return t("No connection.");
  let old: Keeper | null;
  try {
    old = await Keeper.load(behindStore, events);
  } catch {
    return t(NO_STORAGE);
  }
  if (!old?.home.phones().length) return t("There's nothing to restore.");
  // Out of the one this device is in now. Where others are in it and it is one of them, they are told, as with any
  // leaving.
  if (app.keeper?.standing === "current" && !aloneHere() && (app.cache.people?.length ?? 0) > 1) {
    const e = await leaveHousehold();
    if (e) return e;
  } else if (sealedRow(app.conn)) {
    const e = await direct("leaveSealed", {
      home: sealedRow(app.conn).pub,
      id: newId(),
      rules: 0,
      epoch: 0,
      box: new Uint8Array(0),
    });
    if (e) return e;
  }
  await clearHousehold(false, false, false, true);
  // Whole, in the place of what was there, before the server hears of it: whatever comes between, it is in both places
  // until it is done.
  try {
    await old.keepIn(homeStore);
  } catch {
    return t(NO_STORAGE);
  }
  const name = old.home.people().find(p => p.account === old!.account)?.name || t("Me"),
    here = await Keeper.load(homeStore, events),
    e = here
      ? await settled(() => Keeper.again(wire(), homeStore, events, here, { name, label: phoneKind() }))
      : t("There's nothing to restore.");
  if (!e) await dropBehind();
  return e;
}

export const discardPrevious = async () => {
  await dropBehind();
  bump();
};

let before = "";

/** The name this person had in the household they just left. */
export const nameBefore = () => before;

export const leaveHousehold = async () => {
  if (!app.conn || !sealedRow(app.conn)) return direct("leaveHousehold", {});
  // Without a key there is nothing to sign with: the server lets this phone go, and only this one, while its person has
  // another. For the very last phone that ends the household, so it is only for a phone that has no key, never for one
  // that is just behind.
  if (app.keeper) {
    app.leaving = true;
    save(LEAVING_KEY, app.keeper.me.home);
  }
  const e =
    app.keeper && !["no key", "out"].includes(app.keeper.standing)
      ? await sealedCall(k => k.leave())
      : await direct("leaveSealed", {
          home: sealedRow(app.conn).pub,
          id: newId(),
          rules: 0,
          epoch: 0,
          box: new Uint8Array(0),
        });
  app.leaving = false;
  if (!e) await clearHousehold(false, !app.keeper || app.plight === "no key");
  else if (e !== t("No connection.")) save(LEAVING_KEY, ""); // refused; with no answer, the server's lists will tell
  return e;
};

/** This phone is the household's only one, as far as the server knows. */
export function aloneHere() {
  const db = app.conn && app.subscribed ? (app.conn.db as any) : null;
  return !!db && [...db.myPeople.iter()].length <= 1 && [...db.myDevices.iter()].length <= 1;
}

/** Taken out, and seen: what this phone holds of the household goes. */
export const forgetHousehold = async () => {
  if (await movedOn()) return;
  await clearHousehold();
};

/**
 * Another tab has put another household in the storage they share since: then that is this one's now, and nothing of it
 * is touched.
 */
async function movedOn(): Promise<boolean> {
  const held = await homeStore.load().catch(() => null);
  if (!held || !app.keeper || held.me.home === app.keeper.me.home) return false;
  app.keeper.end();
  app.keeper = null;
  app.plight = "";
  serverChanged();
  return true;
}

/**
 * The server lost the household, and this phone has it: a new one there, with everything in it. The others are invited
 * again.
 */
export const putHouseholdBack = async () => {
  const old = app.keeper;
  if (!old) return t("There's nothing to restore.");
  if (await movedOn()) return "";
  const was = app.cache.household?.id;
  if (was) save(BEFORE_KEY, was);
  const me = old.home.people().find(p => p.account === old.account)?.name || t("Me");
  return settled(() => Keeper.again(wire(), homeStore, events, old, { name: me, label: phoneKind() }));
};
