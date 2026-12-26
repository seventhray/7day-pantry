// Nothing of a household stays on this device.
import { APART_KEY, BEFORE_KEY, CACHE_KEY, DB, DRAFT_KEY, EMPTY, LEAVING_KEY, SEEN_KEY, app, bump } from "./base.ts";
import { COOKING_KEY, NOW_KEY } from "../cooking.ts";
import { TIMERS_KEY, dropTimers } from "../timers.ts";
import { disk, forgetCopy, notesHere, tabs, unsaved, writeNotes } from "./storage.ts";
import { drafts, texts } from "./recipe-texts.ts";
import { behindHome, dropBehind, homeStore, tooBig, troubleNow } from "./household.ts";
import { scans } from "./scans.ts";
import { WAITING } from "./shared-prices.ts";

/**
 * Nothing of the household stays on this phone. told: another tab of the app did it, and this one follows. keepWaiting:
 * but the changes that wait to be sent, for when this phone is let back in (the household's number stays the same; in
 * another household they are dropped, and it says so).
 */
export async function clearHousehold(told = false, keepWaiting = false, keepHome = false, keepBehind = false) {
  if (!keepWaiting) {
    app.full = null;
    tooBig.clear();
  }
  forgetCopy(!keepWaiting);
  // a copy of this very one, from a going over that did not happen
  const behind = !told && !keepHome && !keepBehind && !!app.keeper && app.keeper.me.home === behindHome();
  if (!told) tabs?.postMessage({ left: app.keeper?.me.home ?? "" });
  app.keeper?.end();
  app.keeper = null;
  app.trouble = "";
  app.plight = "";
  app.blocked = "";
  app.welcome = false;
  app.cache = EMPTY;
  if (!keepWaiting) {
    app.outbox = [];
    unsaved.clear();
    writeNotes();
  }
  texts.clear();
  drafts.clear();
  app.arrivals = [];
  if (!told) for (const s of scans.all()) scans.drop(s.id);
  // The tab that left has cleared what they share. By the time this one hears of it, another household's keys may be
  // there. Each notes that it is clearing before anything here is waited for, so what a closed app leaves is cleared by
  // the next one.
  const cleared = told
    ? null
    : Promise.allSettled([
        disk.clear(keepWaiting).catch(() => {
          setTimeout(tidyUp, 3000);
        }),
        keepHome ? null : homeStore.clear(),
        behind ? dropBehind() : null,
      ]);
  if (!told)
    for (const k of [
      SEEN_KEY,
      APART_KEY,
      CACHE_KEY,
      LEAVING_KEY,
      BEFORE_KEY,
      DRAFT_KEY,
      TIMERS_KEY,
      COOKING_KEY,
      NOW_KEY,
      `list.keys:list:${DB}`,
      ...(keepWaiting ? [] : [WAITING, ...notesHere()]),
    ])
      try {
        localStorage.removeItem(k);
      } catch {
        /* none */
      }
  dropTimers();
  await cleared;
  app.trouble = troubleNow();
  bump();
}

/**
 * What could not be cleared is tried again while the app is open, and at every start (disk.ts). Until then the person
 * is told.
 */
export function tidyUp(tries = 0) {
  if (!disk.owed()) return;
  void disk.tidy().then(
    () => {
      app.trouble = troubleNow();
      bump();
    },
    () => {
      if (tries < 20) setTimeout(() => tidyUp(tries + 1), 15_000);
    },
  );
}
