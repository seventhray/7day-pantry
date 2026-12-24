// Receipt scans that go on by themselves: while other parts of the app are used, and after it is closed.
//
// A scan belongs to the phone, not to a screen. Its photo stays here until the receipt is read, so a server that
// restarted, or a phone with no signal, only means it is sent again. The server reads it with nobody watching and keeps
// the answer a day; the phone takes it when it is next open, tells the server to drop it, and drops the photo. What was
// read, and what the person has changed on it, stays on the phone until they confirm or cancel.
import type { RawReceipt, Receipt, ReceiptLine } from "../../shared/receipt-ocr.ts";
import type { Said } from "../../shared/receipt-names.ts";
import type { Read, Why } from "../../shared/ocr-steps.ts";
import type { Op } from "./overlay.ts";

/**
 * A line under review: as read, and what the person makes of it. choice is a list item's uid, "past" (History), "new",
 * "skip", or "line:3": the same as line 3.
 */
export type Draft = {
  l: ReceiptLine;
  choice: string;
  name: string;
  qty: string;
  price: string;
  touched: boolean;
  /** Keep the line's own name as another name for the item. */ also?: boolean;
  /** Picked as a new product, or named, by the person: other lines can be the same. */ meant?: boolean;
};
export type Scan = {
  id: string;
  at: number;
  household: string;
  listUid: string;
  job: string; // the server's name for it, "" when it has yet to be sent
  tries: number; // times sent
  receipt: Receipt | null; // what is read so far
  whole: boolean; // all of it is read
  error: string; // it can't be read, and why
  review: { storeUid: string; drafts: Draft[] } | null;
  /**
   * Read on the phone: its rows, what their amounts are in, how long it took, and what the server has said its lines
   * are.
   */
  raw?: RawReceipt;
  currency?: string;
  ms?: number;
  said?: Record<string, Said>;
  /** The server reads it, because the phone did not. */ byServer?: Why | "off";
  /** The phone can't read it, and the photo goes nowhere until the person says so (encrypted households). */
  asks?: boolean;
  /** They said so. */ allowed?: boolean;
  /** The phone is to try once more, whatever came before: they asked for it. */ again?: boolean;
  /** Confirmed: the changes it made, followed until the server has them all (it was gone at once, and with it any
   *  way to put a refused one right). */
  applied?: string[];
  refused?: { op: Op; why: string }[];
  /** What it waits for just now: a connection, or its turn. Not kept. */
  waits?: "" | "signal" | "turn" | "reader";
  ahead?: number;
  began?: number;
};
type Kept = Omit<Scan, "waits" | "ahead" | "began">;
export type ScanDisk = {
  scans: () => Promise<Kept[]>;
  photo: (id: string) => Promise<ArrayBuffer | undefined>;
  saveScan: (s: Kept, photo?: ArrayBuffer | null) => Promise<void>;
  dropScan: (id: string) => Promise<void>;
};

const POST = "/api/receipt",
  MAX_TRIES = 5,
  OLD_MS = 30 * 86_400_000;

export function keepScans({
  disk,
  name,
  token,
  household,
  sealed,
  currency,
  namesFor,
  phone,
  compose,
  broke,
  waiting,
  changed,
}: {
  /** The household is encrypted: nothing of a receipt is sent unasked. */ sealed: () => boolean;
  /** All that goes with a photo then: what the household counts in. */ currency: () => string;
  /** The item names to send with lines nobody knows; null: the person has not allowed asking. */ namesFor: (
    lines: string[],
  ) => string[] | null;
  /** Something here failed that should not. */ broke: (e: unknown) => void;
  disk: ScanDisk;
  /** Read a photo on the phone, or say why not. */ phone: (
    photo: ArrayBuffer,
    signal: AbortSignal,
    now?: boolean,
  ) => Promise<Read | Why | "off">;
  /** A receipt from its rows and what is known of its lines, and the lines nobody knows. */ compose: (
    raw: RawReceipt,
    currency: string,
    said: Record<string, Said>,
  ) => { receipt: Receipt; open: { text: string; code: string }[] };
  /** Whether a change has yet to reach the server. */ waiting: (changeId: string) => boolean;
  name: string;
  token: () => string;
  /** "" while it is not known. */ household: () => string;
  changed: () => void;
}) {
  let list: Scan[] = [];
  const photos = new Map<string, ArrayBuffer>(); // on disk too, unless the phone has no room
  const working = new Map<string, AbortController>(),
    loose = new Set<string>(); // loose: not on disk, or not yet
  const mineToRead = new Set<string>(); // this tab has the lock: what it knows of a scan is newer than the disk
  const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(`list-scans:${name}`);
  const auth = () => ({ authorization: `Bearer ${token()}` });
  const kept = ({ waits: _w, ahead: _a, began: _b, ...s }: Scan): Kept => s;
  const has = (s: Scan) => list.includes(s);

  /** photo: null drops it. */
  async function save(s: Scan, photo?: ArrayBuffer | null) {
    if (!has(s)) return;
    if (photo === null) photos.delete(s.id);
    try {
      await disk.saveScan(kept(s), photo);
      loose.delete(s.id);
      tabs?.postMessage("");
    } catch {
      loose.add(s.id);
    }
  }
  /** Waits, or goes on at once when the phone finds signal or the app comes to the front. */
  const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>(done => {
      const end = () => {
        clearTimeout(t);
        removeEventListener("online", end);
        document.removeEventListener("visibilitychange", seen);
        signal.removeEventListener("abort", end);
        done();
      };
      const seen = () => {
        if (document.visibilityState === "visible") end();
      };
      const t = setTimeout(end, ms);
      addEventListener("online", end);
      document.addEventListener("visibilitychange", seen);
      signal.addEventListener("abort", end);
    });
  const state = (s: Scan, waits: Scan["waits"], ahead = 0) => {
    if (s.waits !== waits || s.ahead !== ahead) {
      s.waits = waits;
      s.ahead = ahead;
      changed();
    }
  };
  const fail = async (s: Scan, error: string) => {
    s.error = error;
    s.job = "";
    changed();
    await save(s, null);
  };

  async function send(s: Scan, signal: AbortSignal) {
    const photo = photos.get(s.id) ?? (await disk.photo(s.id).catch(() => undefined));
    if (!photo) return fail(s, "The photo is no longer available. Scan the receipt again.");
    if (!s.byServer) {
      const got = await phone(photo, signal, !!s.again);
      if (signal.aborted) return;
      // The phone's reader is on its way, once: worth the wait where the photo may not leave the phone.
      if (got === "fetching" && sealed() && Date.now() - (s.began ??= Date.now()) < 5 * 60_000) {
        state(s, navigator.onLine === false ? "signal" : "reader");
        return pause(2000, signal);
      }
      if (typeof got === "string") {
        s.byServer = got;
        s.waits = "";
        if (sealed()) s.asks = true;
        changed();
        return save(s);
      }
      Object.assign(s, {
        raw: got.raw,
        currency: got.currency,
        ms: got.ms,
        said: {},
        receipt: compose(got.raw, got.currency, {}).receipt,
      });
      changed();
      return save(s, null); // the photo's work is done
    }
    if (s.tries >= MAX_TRIES) return fail(s, "Couldn't read the receipt.");
    // However it came to this point, one saved by an older version too: without a yes the photo stays here.
    if (sealed() && !s.allowed) {
      s.asks = true;
      s.waits = "";
      changed();
      return save(s);
    }
    let r: Response;
    try {
      r = await fetch(sealed() ? `${POST}?rows=1` : POST, {
        method: "POST",
        headers: { ...auth(), "content-type": "image/jpeg", ...(sealed() ? { "x-currency": currency() } : {}) },
        body: photo,
        signal,
      });
    } catch {
      if (!signal.aborted) {
        state(s, "signal");
        await pause(15_000, signal);
      }
      return;
    }
    const a = await r.json().catch(() => ({}));
    if (r.status === 202 && a.job) {
      s.job = String(a.job);
      s.tries++;
      s.began = Date.now();
      state(s, "");
      return save(s);
    }
    // Full, or restarting: in a while. Anything else would be answered the same way again.
    if (r.status === 429 || r.status >= 500) {
      state(s, "turn");
      return pause(20_000, signal);
    }
    return fail(s, a.error ?? "Couldn't send the receipt.");
  }
  /** A receipt the phone read: what its unknown lines are, if any. Without an answer it is as good as it is. */
  async function askNames(s: Scan, signal: AbortSignal) {
    const lines = compose(s.raw!, s.currency!, s.said ?? {}).open.map(l => ({ text: l.text, code: l.code })),
      over = () => {
        s.whole = true;
        s.waits = "";
        changed();
        return save(s);
      };
    const names = sealed() ? namesFor(lines.map(l => l.text)) : undefined;
    if (!lines.length || s.tries >= MAX_TRIES || names === null) return over();
    let r: Response;
    try {
      r = await fetch(POST, {
        method: "POST",
        headers: { ...auth(), "content-type": "application/json" },
        body: JSON.stringify({ lines, ...(names ? { names } : {}) }),
        signal,
      });
    } catch {
      if (!signal.aborted) {
        state(s, "signal");
        await pause(15_000, signal);
      }
      return;
    }
    const a = await r.json().catch(() => ({}));
    if (r.status === 202 && a.job) {
      s.job = String(a.job);
      s.tries++;
      s.began = Date.now();
      state(s, "");
      return save(s);
    }
    if (r.status === 429 || r.status >= 500) {
      state(s, "turn");
      return pause(20_000, signal);
    }
    return over();
  }
  async function look(s: Scan, signal: AbortSignal) {
    const waited = Date.now() - (s.began ??= Date.now());
    await pause(waited < 2000 ? 400 : waited < 15_000 ? 1000 : 3000, signal);
    if (signal.aborted) return;
    let r: Response;
    try {
      r = await fetch(`${POST}/${s.job}`, { headers: auth(), signal });
    } catch {
      if (!signal.aborted) {
        state(s, "signal");
        await pause(5000, signal);
      }
      return;
    }
    if (r.status === 404) {
      s.job = "";
      return save(s);
    } // the server restarted, or a day has passed: the photo goes again
    const a = await r.json().catch(() => null);
    if (!r.ok || !a) return pause(3000, signal);
    if (a.state === "failed") {
      if (!s.raw) return fail(s, a.error ?? "Couldn't read the receipt.");
      s.job = "";
      s.tries = MAX_TRIES;
      return;
    }
    // Rows alone: the server read the photo, and this phone knows what its household calls things.
    if (!s.raw && a.receipt?.raw) {
      if (a.state !== "done") return;
      const { raw, currency } = a.receipt as { raw: RawReceipt; currency: string },
        job = s.job;
      Object.assign(s, { raw, currency, said: {}, job: "", tries: 0, receipt: compose(raw, currency, {}).receipt });
      changed();
      await save(s, null);
      void fetch(`${POST}/${job}`, { method: "DELETE", headers: auth(), keepalive: true }).catch(() => {});
      return;
    }
    if (s.raw && a.receipt) {
      s.said = { ...s.said, ...a.receipt.names };
      a.receipt = compose(s.raw, s.currency!, s.said!).receipt;
    }
    if (a.receipt && JSON.stringify(a.receipt) !== JSON.stringify(s.receipt)) {
      s.receipt = a.receipt;
      if (a.state !== "done") void save(s);
      changed();
    }
    if (a.state !== "done") return state(s, "", a.state === "waiting" ? (a.ahead ?? 0) : 0);
    const job = s.job;
    s.whole = true;
    s.job = "";
    s.waits = "";
    changed();
    await save(s, null);
    void fetch(`${POST}/${job}`, { method: "DELETE", headers: auth(), keepalive: true }).catch(() => {});
  }
  function work(s: Scan) {
    if (working.has(s.id) || s.whole || s.error || s.asks) return;
    const stop = new AbortController();
    working.set(s.id, stop);
    const go = async () => {
      // Another tab may have finished it while this one waited for the lock.
      if (!loose.has(s.id)) await refresh();
      mineToRead.add(s.id);
      while (!stop.signal.aborted && has(s) && !s.whole && !s.error && !s.asks)
        await (s.job ? look(s, stop.signal) : s.raw ? askNames(s, stop.signal) : send(s, stop.signal));
    };
    // One tab at a time works on a scan; when it closes, the next one takes over.
    const locked = navigator.locks
      ? navigator.locks.request(`list-scan:${name}:${s.id}`, { signal: stop.signal }, go)
      : go();
    // A fault here must not leave a receipt hanging: it is told, and the server reads it instead, once.
    void Promise.resolve(locked)
      .catch((e: unknown) => {
        if (stop.signal.aborted || !has(s)) return;
        broke(e);
        if (!s.byServer) {
          s.byServer = "failed";
          s.raw = undefined;
          if (sealed()) {
            s.asks = true;
            void save(s);
            changed();
          } else setTimeout(() => work(s), 0);
        } else void fail(s, "Couldn't read the receipt.");
      })
      .finally(() => {
        mineToRead.delete(s.id);
        if (working.get(s.id) === stop) working.delete(s.id);
      });
  }
  /** Take in what is on disk: at the start, and when another tab wrote. */
  async function refresh() {
    // on disk before it was read: one added meanwhile is not missed
    const there = new Set(list.filter(s => !loose.has(s.id)).map(s => s.id));
    const rows = await disk.scans().catch(() => null);
    if (!rows) return;
    for (const row of rows) {
      const mine = list.find(s => s.id === row.id);
      if (!mine) {
        if (Date.now() - row.at < OLD_MS) list = [...list, { ...row }];
        else void disk.dropScan(row.id).catch(() => {});
      } else if (mineToRead.has(row.id)) mine.review ??= row.review;
      else if (JSON.stringify(row.receipt) === JSON.stringify(mine.receipt))
        Object.assign(mine, { ...row, receipt: mine.receipt, review: mine.review ?? row.review });
      else if (row.whole || !mine.whole) Object.assign(mine, { ...row, review: mine.review ?? row.review });
    }
    for (const s of list)
      if (there.has(s.id) && !loose.has(s.id) && !rows.some(r => r.id === s.id)) {
        list = list.filter(x => x !== s);
        photos.delete(s.id);
        working.get(s.id)?.abort();
      } // ended in another tab
    list.sort((a, b) => a.at - b.at);
    changed();
    list.forEach(work);
  }

  const dirty = new Set<Scan>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    for (const s of dirty) void save(s);
    dirty.clear();
  };
  return {
    start() {
      void refresh();
      if (tabs) tabs.onmessage = () => void refresh();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
      addEventListener("pagehide", flush);
    },
    /** This household's scans, oldest first. Those of one the phone has left go. */
    all(): Scan[] {
      const hh = household();
      if (hh) for (const s of list) if (s.household && s.household !== hh) queueMicrotask(() => this.drop(s.id));
      // A confirmed one goes once nothing of it waits and nothing was refused.
      for (const s of list)
        if (s.applied && !s.refused?.length && !s.applied.some(waiting)) queueMicrotask(() => this.drop(s.id));
      return list.filter(s => !hh || !s.household || s.household === hh);
    },
    /** A photo, already made small. Its scan starts, and goes on whatever happens on the screen. */
    async add(id: string, listUid: string, photo: ArrayBuffer) {
      const s: Scan = {
        id,
        at: Date.now(),
        household: household(),
        listUid,
        job: "",
        tries: 0,
        receipt: null,
        whole: false,
        error: "",
        review: null,
        began: Date.now(),
      };
      photos.set(id, photo);
      loose.add(id);
      list = [...list, s];
      changed();
      await save(s, photo);
      work(s);
    },
    /** The household got a new number: its receipts go along. */
    moved(from: string, to: string) {
      for (const s of list)
        if (s.household === from) {
          s.household = to;
          void save(s);
        }
    },
    /** The person lets the server see this photo. */
    allow(id: string) {
      const s = list.find(x => x.id === id);
      if (!s?.asks) return;
      s.asks = false;
      s.allowed = true;
      s.began = Date.now();
      changed();
      void save(s);
      work(s);
    },
    /** They want the phone to try again. */
    retry(id: string) {
      const s = list.find(x => x.id === id);
      if (!s?.asks) return;
      s.asks = false;
      s.byServer = undefined;
      s.again = true;
      s.began = Date.now();
      changed();
      void save(s);
      work(s);
    },
    /** What the person has changed: kept a moment later, and at once when the app goes away. */
    review(id: string, review: Scan["review"]) {
      const s = list.find(x => x.id === id);
      if (!s) return;
      s.review = review;
      dirty.add(s);
      clearTimeout(timer);
      timer = setTimeout(flush, 400);
    },
    /** Confirmed: its changes are on their way. */
    confirm(id: string, changes: string[]) {
      const s = list.find(x => x.id === id);
      if (!s) return;
      s.applied = changes;
      s.refused = [];
      dirty.delete(s);
      photos.delete(id);
      void save(s, null);
      changed();
    },
    /** The server would not take a change. If it was a receipt's, the receipt says so. */
    refused(op: Op, why: string) {
      const s = list.find(x => x.applied?.includes(String(op.args.changeId)));
      if (!s) return;
      s.refused = [...(s.refused ?? []), { op, why }];
      void save(s);
      changed();
    },
    /** Done with or cancelled: gone from the phone, and from the server if it still has it. */
    drop(id: string) {
      const s = list.find(x => x.id === id);
      if (!s) return;
      list = list.filter(x => x !== s);
      dirty.delete(s);
      photos.delete(id);
      loose.delete(id);
      working.get(id)?.abort();
      if (s.job) void fetch(`${POST}/${s.job}`, { method: "DELETE", headers: auth(), keepalive: true }).catch(() => {});
      void disk.dropScan(id).then(
        () => tabs?.postMessage(""),
        () => {},
      );
      changed();
    },
  };
}
