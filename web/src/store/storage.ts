// The device's storage (disk.ts). A new change is written to localStorage at once, which finishes before the tap
// does, and then to IndexedDB; once it is there the first note is erased. Without IndexedDB (some private windows)
// the notes and a copy without recipes are the storage.
import type { Op, Snapshot } from "../overlay.ts";
import { DEMO } from "../demo-apart.ts";
import { demoDisk } from "../demo.ts";
import { openDisk } from "../disk.ts";
import { CACHE_KEY, DB, OUTBOX_KEY, app, bump, idOf, newId, save } from "./base.ts";
import { t } from "../words.ts";

export const disk = DEMO ? demoDisk() : openDisk(`list:${DB}`);
export const TAB_NOTES = `${OUTBOX_KEY}.${newId()}`; // this tab's own notes, so tabs never write over each other's
export const unsaved = new Map<string, Op>(); // changes not yet in IndexedDB
export const finished = new Set<string>(); // changes answered or given up this visit: never taken back in
export let answered: string[] = []; // answered, waiting for a copy of the lists that contains them
let contained: string[] = []; // in the lists on screen: they leave the storage with its next copy
export const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(`list:${DB}`);

/** This tab's notes of changes not in IndexedDB yet. False when they could not be written. */
export function writeNotes() {
  if (unsaved.size) return save(TAB_NOTES, [...unsaved.values()]);
  try {
    localStorage.removeItem(TAB_NOTES);
  } catch {
    /* none */
  }
  return true;
}

export function keepOps(ops: Op[]) {
  for (const op of ops) unsaved.set(idOf(op), op);
  const noted = writeNotes();
  return disk.putOps(ops).then(
    () => {
      for (const op of ops) unsaved.delete(idOf(op));
      writeNotes();
      tabs?.postMessage("ops");
      return true;
    },
    () => {
      if (!noted && ops.some(op => unsaved.has(idOf(op)))) {
        // Said out loud: these changes would be lost if the app closed.
        app.notice = t("Device storage is full. Keep the app open until your changes are saved.");
        bump();
      }
      return false;
    },
  );
}

/** Changes noted in localStorage by any tab, one closed in the middle of writing them too. */
export function notesHere(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k === OUTBOX_KEY || k.startsWith(OUTBOX_KEY + ".")) out.push(k);
    }
  } catch {
    /* no storage */
  }
  return out;
}

let clearings = 0; // what was on its way to storage before the last one is not put anywhere else after it
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Not put off by later updates: a busy list is still saved. */
export const saveSoon = () => {
  saveTimer ??= setTimeout(saveCopy, 300);
};

export const saveIfDue = () => {
  if (saveTimer) saveCopy();
};

/** No copy of what is here is written any more. all: nor is anything remembered of the changes in it. */
export function forgetCopy(all: boolean) {
  if (all) {
    contained = [];
    answered = [];
  }
  clearings++;
  clearTimeout(saveTimer);
  saveTimer = undefined;
}

/** The lists on screen contain every change answered so far, and these. */
export function containAnswered(ids: string[]) {
  contained.push(...answered, ...ids);
  answered = [];
}

/** The index alone, as the saved copy keeps it. */
const indexOnly = (s: Snapshot): Snapshot => ({
  ...s,
  recipes: (s.recipes ?? []).map(r => ({ ...r, ingredients: "", steps: "", notes: "", partial: true })),
});

export function saveCopy() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const ids = contained,
    copy = indexOnly(app.cache),
    at = clearings;
  contained = [];
  void disk.saveSnapshot(copy, ids).then(
    () => {
      try {
        localStorage.removeItem(CACHE_KEY);
      } catch {
        /* none */
      }
      if (ids.length) tabs?.postMessage("ops");
    },
    () => {
      if (at !== clearings) return;
      contained.push(...ids);
      save(CACHE_KEY, copy);
    },
  );
}
