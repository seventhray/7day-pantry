// An encrypted household on this phone (docs/ENCRYPTION.md): where its keys and its state are kept, and its rows as the
// rest of the app reads them. shared/keeper.ts keeps it in step with the other phones.
import type { DbConnection } from "./module_bindings/index.ts";
import type { Change, Manifest } from "../../shared/home.ts";
import { KEEP_LAST, type Keeper, type Lost, type Me, type Store } from "../../shared/keeper.ts";
import { newKeys, type Keys } from "../../shared/seal.ts";

const load = <T>(k: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null");
  } catch {
    return null;
  }
};
const save = (k: string, v: unknown): boolean => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};
const SILENT = "storage does not answer";

/**
 * A database of its own beside the app's (disk.ts), so going back to an older version of the app still finds that one
 * as it was. One store: "me", "copy" (what holds the pieces together), "p <piece>", "c <number>" (a change since the
 * copy), "r <time>" (the last changes, for a server that lost them), "lost" (those being sent again). The keys are also
 * in localStorage: losing one of the two must not lose the household.
 */
export function homeDisk(name: string): Store & {
  /** What an earlier clearing left. */ tidy(): Promise<void>;
  /** Whose household is kept here: '' for none. */ home(): Promise<string>;
} {
  // LEFT: the database should be empty and may not be, because it did not answer, or the app was closed. Whatever comes
  // next clears it first.
  const ME = `list.home:${name}`,
    LEFT = `list.left:${name}`,
    piece = "p ",
    change = (seq: number) => `c ${String(seq).padStart(12, "0")}`;
  let opened: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(`${name}:home`, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("home");
      };
      r.onsuccess = () => {
        const db = r.result;
        db.onclose = () => {
          opened = null;
        };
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
   * Storage sometimes does not answer at all (iOS, as an app starts). It is waited for a few seconds, and then left
   * alone for a minute.
   */
  let down = 0;
  const run = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => () => T): Promise<T> =>
    Date.now() - down < 60_000
      ? Promise.reject(new Error(SILENT))
      : new Promise<T>((resolve, reject) => {
          const t = setTimeout(() => {
            down = Date.now();
            opened = null;
            reject(new Error(SILENT));
          }, 6000);
          go(mode, work)
            .then(resolve, reject)
            .finally(() => clearTimeout(t));
        });
  async function go<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => () => T): Promise<T> {
    let tx: IDBTransaction;
    try {
      tx = (await open()).transaction("home", mode);
    } catch {
      opened = null;
      tx = (await open()).transaction("home", mode);
    }
    const left = mode === "readwrite" && load<boolean>(LEFT);
    return new Promise<T>((resolve, reject) => {
      const s = tx.objectStore("home");
      if (left) s.clear();
      const result = work(s);
      tx.oncomplete = () => {
        if (left) save(LEFT, null);
        resolve(result());
      };
      tx.onabort = () => reject(tx.error ?? new Error("storage stopped"));
    });
  }
  const text = (from: string, to: string) => IDBKeyRange.bound(from, `${to}￿`);
  return {
    async load() {
      const noted = load<Me>(ME);
      if (load<boolean>(LEFT)) {
        await run("readwrite", s => {
          if (noted) s.put(noted, "me");
          return () => {};
        }).catch(() => {});
        return noted ? { me: noted, copy: null, changes: [] } : null;
      }
      try {
        const got = await run("readonly", s => {
          const me = s.get("me"),
            copy = s.get("copy"),
            names = s.getAllKeys(text(piece, piece)),
            texts = s.getAll(text(piece, piece)),
            changes = s.getAll(text("c ", "c ")),
            lost = s.get("lost");
          return () => ({
            me: me.result as Me | undefined,
            copy: copy.result as Manifest | undefined,
            pieces: new Map(
              (names.result as string[]).map((n, i) => [n.slice(piece.length), texts.result[i] as string]),
            ),
            changes: changes.result as Change[],
            lost: lost.result as Lost[] | undefined,
          });
        });
        const me = got.me ?? noted;
        return me
          ? {
              me,
              copy: got.me && got.copy ? { manifest: got.copy, pieces: got.pieces } : null,
              changes: got.me ? got.changes : [],
              lost: got.lost,
            }
          : null;
      } catch (e) {
        if (noted) return { me: noted, copy: null, changes: [] }; // the state comes from the server again
        // Refused at once, as in some private windows, there is nothing kept there. No answer at all is another matter.
        if ((e as Error)?.message !== SILENT) return null;
        throw e;
      }
    },
    // Where IndexedDB refuses, localStorage alone has the keys, and the state comes from the server at each start.
    async me(me) {
      const noted = save(ME, me);
      await run("readwrite", s => {
        s.put(me, "me");
        return () => {};
      }).catch(e => {
        if (!noted) throw e;
      });
    },
    recent: () =>
      run("readonly", s => {
        const all = s.getAll(text("r ", "r "));
        return () => (all.result as Change[]).slice(-KEEP_LAST);
      }),
    lost: list =>
      run("readwrite", s => {
        if (list.length) s.put(list, "lost");
        else s.delete("lost");
        return () => {};
      }),
    changes: list =>
      run("readwrite", s => {
        const at = Date.now();
        list.forEach((c, i) => {
          s.put(c, change(c.seq));
          s.put(c, `r ${at}${String(i).padStart(5, "0")}`);
        });
        return () => {};
      }),
    copy: (m, changed, whole, more) => {
      if (more?.me) save(ME, more.me);
      return run("readwrite", s => {
        if (more?.me) s.put(more.me, "me");
        if (more?.lost?.length) s.put(more.lost, "lost");
        // Another tab may have written a later one.
        const old = s.get("copy");
        old.onsuccess = () => {
          if (!whole && old.result && (old.result as Manifest).seq >= m.seq) return;
          if (whole) {
            s.delete(text(piece, piece));
            s.delete(text("c ", "c "));
          }
          for (const [n, t] of changed) s.put(t, piece + n);
          const names = s.getAllKeys(text(piece, piece));
          names.onsuccess = () => {
            for (const n of names.result as string[]) if (!(n.slice(piece.length) in m.pieces)) s.delete(n);
          };
          s.put(m, "copy");
          s.delete(IDBKeyRange.bound(change(0), change(m.seq)));
          const last = s.getAllKeys(text("r ", "r "));
          last.onsuccess = () => {
            for (const n of last.result.slice(0, -KEEP_LAST)) s.delete(n);
          };
        };
        return () => {};
      });
    },
    // Cleared whether or not the note got written (localStorage may be full): the note is only for storage that does
    // not answer.
    async clear(me) {
      save(LEFT, true);
      save(ME, me ?? null);
      await run("readwrite", s => {
        s.clear();
        if (me) s.put(me, "me");
        return () => {};
      }).catch(() => {});
    },
    // The database is asked, not only the note beside it: the note can be missing, and the household still be there.
    async home() {
      const noted = load<Me>(ME)?.home ?? "";
      if (load<boolean>(LEFT)) return noted;
      return run("readonly", s => {
        const me = s.get("me");
        return () => (me.result as Me | undefined)?.home ?? noted;
      }).catch(() => noted);
    },
    async tidy() {
      if (load<boolean>(LEFT)) await this.clear(load<Me>(ME) ?? undefined);
    },
  };
}

/**
 * This phone's keys while its household is still readable: made once, and registered for the day it moves (docs, step
 * 1).
 */
export function phoneKeys(name: string): Keys {
  const old = hasPhoneKeys(name);
  if (old) return old;
  const made = newKeys();
  save(`list.keys:${name}`, made);
  return made;
}
export function hasPhoneKeys(name: string): Keys | null {
  const old = load<Keys>(`list.keys:${name}`);
  return old?.box?.priv && old.sign?.priv ? old : null;
}

// ---- its rows, as the server's connection has them for a readable household

export const WORDS = [
  "Lists",
  "ListShares",
  "Items",
  "KnownItems",
  "Stores",
  "Sections",
  "SectionIcons",
  "Options",
  "Prices",
  "StorePrices",
  "RecipeIndex",
  "Recipes",
  "Meals",
  "LastBought",
  "StoreSites",
  "Region",
  "AlsoCalled",
  "OfferPacks",
  "Paid",
  "ItemRecipes",
  "Receipts",
  "ReceiptNames",
];
const snake = (s: string) => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
export const viewOf = (word: string) => `my${snake(word)}`;
const CODE_MS = 24 * 3600_000;
export type Rows = Record<string, { iter(): Iterable<any> }>;
/**
 * The household's words from this phone's own state, and what the server still knows (who, roles, times) from the
 * connection.
 */
export function rowsOf(k: Keeper, c: DbConnection): Rows {
  const db = c.db as any,
    home = k.home,
    all = (t: string): any[] => [...db[t].iter()],
    names = new Map(home.people().map(p => [p.account, p.name])),
    phones = home.phones();
  const rows: Record<string, () => any[]> = {
    ...Object.fromEntries(WORDS.map(w => [`my${w}`, () => home.view(viewOf(w), k.account)])),
    myHousehold: () => all("myHousehold").map(h => ({ ...h, name: home.say("name"), code: home.invite()?.code ?? "" })),
    myMembers: () => phones.map(p => ({ identity: { toHexString: () => p.who }, name: names.get(p.account) ?? "" })),
    // Someone the server lists and the household does not: an invite taken up a moment ago, or a phone that lost its
    // keys.
    myPeople: () => all("myPeople").map(p => ({ ...p, name: names.get(String(p.accountId)) ?? "" })),
    myAccount: () => all("myAccount").map(a => ({ ...a, recoveryAt: all("mySealedCodes")[0]?.recoveryAt ?? 0n })),
    myDevices: () =>
      all("myDevices").map(d => ({ ...d, label: phones.find(p => p.who === d.identity.toHexString())?.label ?? "" })),
    myHouseholdState: () =>
      all("myHouseholdState").map(s => ({
        ...s,
        deleteBy: names.get(/^account (\d+)$/.exec(s.deleteBy)?.[1] ?? "") ?? s.deleteBy,
      })),
    myCodeMade: () => {
      const until = home.invite()?.until ?? 0,
        there = Number(all("mySealedCodes")[0]?.inviteUntil ?? 0);
      return [{ at: BigInt(until && there ? Math.min(until, there) - CODE_MS : 0) }];
    },
    myCalendarLink: () => (home.say("calendar") ? [{ token: home.say("calendar") }] : []),
    myAppliedChanges: () =>
      home.db.tables
        .done!.who.filter(phones.find(p => p.sign === k.me.keys.sign.pub)?.who ?? "")
        .filter((d: any) => !d.no)
        .map((d: any) => ({ changeId: d.id })), // refused ones are sent once more, and so their person hears it
    myStatus: () => all("myStatus"),
  };
  return Object.fromEntries(Object.entries(rows).map(([t, f]) => [t, { iter: f }]));
}
