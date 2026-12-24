// A phone's storage in memory (shared/keeper.ts, Store), through JSON as a disk would have it.
import type { Change, Manifest } from "../shared/home.ts";
import { KEEP_LAST, type Lost, type Me, type Saved, type Store } from "../shared/keeper.ts";

export function openDisk0(): Store & { writes(): number } {
  let me: string | null = null,
    m: string | null = null,
    pieces = new Map<string, string>(),
    writes = 0;
  const changes = new Map<number, string>();
  let lost: Lost[] = [],
    last: string[] = [];
  return {
    writes: () => writes,
    load: async () =>
      me
        ? ({
            me: JSON.parse(me) as Me,
            copy: m ? { manifest: JSON.parse(m) as Manifest, pieces: new Map(pieces) } : null,
            changes: [...changes.values()].map(x => JSON.parse(x) as Change),
            lost: structuredClone(lost),
          } satisfies Saved)
        : null,
    recent: async () => last.map(x => JSON.parse(x) as Change),
    lost: async l => {
      lost = structuredClone(l);
    },
    me: async x => {
      me = JSON.stringify(x);
    },
    changes: async l => {
      for (const c of l) {
        changes.set(c.seq, JSON.stringify(c));
        last.push(JSON.stringify(c));
      }
      last = last.slice(-KEEP_LAST);
    },
    copy: async (x, changed, whole, more) => {
      if (more?.me) me = JSON.stringify(more.me);
      if (more?.lost) lost = structuredClone(more.lost);
      if (whole) {
        pieces = new Map();
        changes.clear();
      }
      for (const [k, v] of changed) {
        pieces.set(k, v);
        writes++;
      }
      for (const k of [...pieces.keys()]) if (!(k in x.pieces)) pieces.delete(k);
      m = JSON.stringify(x);
      for (const k of [...changes.keys()]) if (k <= x.seq) changes.delete(k);
    },
    clear: async (x?: Me) => {
      lost = [];
      last = [];
      m = null;
      me = x ? JSON.stringify(x) : null;
      pieces.clear();
      changes.clear();
    },
  };
}
