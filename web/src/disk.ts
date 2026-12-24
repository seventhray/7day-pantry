// The phone's own storage for the list: IndexedDB.
//
// Three stores. "ops" holds each waiting change as its own row, by change ID, so two open tabs never write over each
// other's changes. "kv" holds the saved copy of the lists. The copy and the removal of the changes it now contains go
// in one transaction, so a closed app never comes back missing a change that was sent. IndexedDB runs writing
// transactions one at a time across tabs. "recipes" holds each recipe's text by recipe ID: it is written when it
// arrives, not with every copy. "scans" holds receipts being read or reviewed, and "photos" their photos until they are
// read (scans.ts). Small preferences stay in localStorage, which reads at once.
import type { Op, RecipeText, Snapshot } from "./overlay.ts";
import type { ScanDisk } from "./scans.ts";

const idOf = (op: Op) => String(op.args.changeId),
  ALL = ["ops", "kv", "recipes", "scans", "photos"];
type Owed = "all" | "all but changes";

export function openDisk(name: string) {
  // LEFT: the household was left, and this may not be empty yet: the storage did not answer, or the app was closed.
  // Whatever comes next clears it first, in the same step, so nothing of it is ever read again (sealed.ts does the same
  // for the keys).
  const LEFT = `list.left:${name}:lists`;
  const owed = (): Owed | null => {
    try {
      return localStorage.getItem(LEFT) as Owed | null;
    } catch {
      return null;
    }
  };
  const owe = (what: Owed | null) => {
    try {
      if (what) localStorage.setItem(LEFT, what);
      else localStorage.removeItem(LEFT);
    } catch {
      /* cleared all the same, where storage answers */
    }
  };
  let opened: Promise<IDBDatabase> | null = null,
    clearings = 0;
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, 3);
      r.onupgradeneeded = e => {
        if (e.oldVersion < 1) {
          r.result.createObjectStore("ops");
          r.result.createObjectStore("kv");
        }
        if (e.oldVersion < 2) r.result.createObjectStore("recipes");
        if (e.oldVersion < 3) {
          r.result.createObjectStore("scans");
          r.result.createObjectStore("photos");
        }
      };
      r.onsuccess = () => {
        const db = r.result;
        db.onclose = () => {
          opened = null;
        }; // the browser closed it (iOS does, in the background)
        db.onversionchange = () => {
          db.close();
          opened = null;
        };
        resolve(db);
      };
      r.onerror = () => reject(r.error);
    }).catch(e => {
      opened = null;
      throw e;
    }));

  /**
   * One transaction: done when it is on disk, not when the request answered. A closed database is opened again once.
   */
  async function run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => () => T,
    clear: Owed | null = null,
  ): Promise<T> {
    const begin = (db: IDBDatabase) => {
      const left = owed() === "all" ? "all" : (clear ?? owed());
      return { left, tx: left ? db.transaction(ALL, "readwrite") : db.transaction(stores, mode) };
    };
    let on: ReturnType<typeof begin>;
    try {
      on = begin(await open());
    } catch {
      opened = null;
      on = begin(await open());
    }
    const { tx, left } = on,
      asked = clearings;
    return new Promise<T>((resolve, reject) => {
      if (left) for (const s of ALL) if (s !== "ops" || left === "all") tx.objectStore(s).clear();
      const result = work(tx);
      tx.oncomplete = () => {
        if (left && asked === clearings) owe(null);
        resolve(result());
      };
      tx.onabort = () => reject(tx.error ?? new Error("storage stopped"));
    });
  }

  return {
    load: () =>
      run(["ops", "kv", "recipes"], "readonly", tx => {
        const ops = tx.objectStore("ops").getAll(),
          snapshot = tx.objectStore("kv").get("snapshot"),
          texts = tx.objectStore("recipes").getAll();
        return () => ({
          ops: ops.result as Op[],
          snapshot: snapshot.result as Snapshot | undefined,
          texts: texts.result as RecipeText[],
        });
      }),
    ops: () =>
      run(["ops"], "readonly", tx => {
        const all = tx.objectStore("ops").getAll();
        return () => all.result as Op[];
      }),
    putOps: (ops: Op[]) =>
      run(["ops"], "readwrite", tx => {
        for (const op of ops) tx.objectStore("ops").put(op, idOf(op));
        return () => {};
      }),
    dropOps: (ids: string[]) =>
      run(["ops"], "readwrite", tx => {
        for (const id of ids) tx.objectStore("ops").delete(id);
        return () => {};
      }),
    /** Recipe texts that arrived, and those whose recipe is gone. */
    saveTexts: (texts: RecipeText[], gone: string[]) =>
      run(["recipes"], "readwrite", tx => {
        for (const t of texts) tx.objectStore("recipes").put(t, t.uid);
        for (const uid of gone) tx.objectStore("recipes").delete(uid);
        return () => {};
      }),
    /** Nothing of the household stays: it was left. */
    clear: (keepOps = false) => {
      const what: Owed = keepOps && owed() !== "all" ? "all but changes" : "all";
      owe(what);
      clearings++;
      return run(ALL, "readwrite", () => () => {}, what);
    },
    /** Something of a household that was left may still be here. */
    owed: () => !!owed(),
    /** Clear what an earlier clearing left. */
    tidy: () => run(["kv"], "readonly", () => () => {}),
    scans: () =>
      run(["scans"], "readonly", tx => {
        const all = tx.objectStore("scans").getAll();
        return () => all.result;
      }),
    photo: (id: string) =>
      run(["photos"], "readonly", tx => {
        const one = tx.objectStore("photos").get(id);
        return () => one.result as ArrayBuffer | undefined;
      }),
    /** A scan, and its photo: put when given, taken out when null. */
    saveScan: (s: { id: string }, photo?: ArrayBuffer | null) =>
      run(["scans", "photos"], "readwrite", tx => {
        tx.objectStore("scans").put(s, s.id);
        if (photo) tx.objectStore("photos").put(photo, s.id);
        else if (photo === null) tx.objectStore("photos").delete(s.id);
        return () => {};
      }),
    dropScan: (id: string) =>
      run(["scans", "photos"], "readwrite", tx => {
        tx.objectStore("scans").delete(id);
        tx.objectStore("photos").delete(id);
        return () => {};
      }),
    /** The copy of the lists, and the changes it already contains taken out, together. */
    saveSnapshot: (snapshot: Snapshot, contained: string[]) =>
      run(["ops", "kv"], "readwrite", tx => {
        tx.objectStore("kv").put(snapshot, "snapshot");
        for (const id of contained) tx.objectStore("ops").delete(id);
        return () => {};
      }),
  } satisfies ScanDisk & Record<string, unknown>;
}
