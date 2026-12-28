// A receipt's photo read on the phone itself (as much on the device as possible): in every encrypted
// household. The photo leaves the phone only when this can't read it, and only after a yes.
import { holds, readRows } from "../../shared/receipt-names.ts";
import { largerSide, type Ask, type Read, type Told, type Why } from "../../shared/ocr-steps.ts";
import { MODEL, megabytes, readerFiles, scriptFiles, type Script } from "../../shared/reader-files.ts";
import { bring } from "./bring.ts";
import { report } from "./crash.ts";
import { receiptScript } from "./receipt-script.ts";

const at = (f: string) => `/ocr-models/${f}`,
  MODELS = { find: at(MODEL.find), read: at(MODEL.read), chars: at(MODEL.chars) },
  FILES = readerFiles(__ORT_VERSION__).map(at),
  STORE = "ocr-models";
/** The reader for another script, if this device has one. */
const other = () => {
  const script = receiptScript();
  return script && { script, read: at(scriptFiles(script).read), chars: at(scriptFiles(script).chars) };
};
/** What there is to download on this device. */
export const readerMb = () => megabytes(receiptScript());
/** Longest side the first model gets; how long reading may take; how long its memory is kept for another receipt. */
const SIDE = 1600,
  READ_MS = 15_000,
  ALL_MS = 40_000,
  IDLE_MS = 90_000;

// One receipt that took too long says little: it was a long one, or the phone was hot or busy. After two in a row it is
// not tried by itself for an hour, after more for a day, and one that is read starts it over (a single one put it off
// for 30 days). The person can have it try at any time, and one receipt tried again is still one.
const MARK = "list.reader",
  REST = [0, 0, 3600_000, 86_400_000];
const mark = () => {
  try {
    const m = JSON.parse(localStorage.getItem(MARK) ?? "null") as { at: number; n?: number } | null;
    return m && Number.isFinite(m.at) ? { at: m.at, n: m.n ?? 1 } : null;
  } catch {
    return null;
  }
};
export function resting(now = Date.now()): boolean {
  const m = mark();
  return !!m && now - m.at >= 0 && now - m.at < REST[Math.min(m.n, REST.length - 1)]!;
}
export const rest = (wrong: boolean, now = Date.now()) => {
  try {
    if (wrong) localStorage.setItem(MARK, JSON.stringify({ at: now, n: (mark()?.n ?? 0) + 1 }));
    else localStorage.removeItem(MARK);
  } catch {
    /* it tries each time */
  }
};

const brought = (files: string[]) =>
  bring(files, {
    store: () => caches.open(STORE),
    get: f => fetch(f),
    online: () => navigator.onLine !== false,
    now: Date.now,
    failed(why, gaveUp) {
      console.warn(`receipt: the reader is not here yet. ${why}`);
      if (gaveUp) report("error", new Error(`receipt reader not downloaded. ${why}`));
    },
  });
/** The reader's files on their way to the device, once. */
const reader = brought(FILES),
  others = new Map<Script, typeof reader>();
function bringOther(o: NonNullable<ReturnType<typeof other>>) {
  if (!others.has(o.script)) others.set(o.script, brought([o.read, o.chars]));
  return others.get(o.script)!();
}

/** Files of a reader before this one, or for a script that is no longer picked. */
let tidied: Script | "" | null = null;
async function tidy(also: ReturnType<typeof other>) {
  if (tidied === (also?.script ?? "")) return;
  tidied = also?.script ?? "";
  for (const s of others.keys()) if (s !== tidied) others.delete(s);
  const store = await caches.open(STORE);
  for (const r of await store.keys()) {
    const { pathname } = new URL(r.url);
    if (pathname.startsWith("/ocr-models/") && ![...FILES, also?.read, also?.chars].includes(pathname))
      await store.delete(r);
  }
}

let worker: Worker | null = null,
  has: Script | null = null, // the other script that the worker has the reader for
  idle: ReturnType<typeof setTimeout> | undefined,
  line: Promise<unknown> = Promise.resolve();
const stop = () => {
  worker?.terminate();
  worker = null;
};
/** Read a photo, after any other. */
export function readOnPhone(
  photo: Blob,
  o: { stores: string[]; currency: string; money: Map<string, string> },
  signal: AbortSignal,
  /** The person asked for it. */ now = false,
): Promise<Read | Why> {
  const next = line
    .then(async (): Promise<Read | Why> => {
      if (!now && resting()) return "paused";
      if (!globalThis.caches || !globalThis.Worker || !globalThis.OffscreenCanvas) return "failed";
      const own = await reader();
      if (own !== "here") return own;
      // A server without the other one, or a device without room for it, still reads what it can.
      const second = other(),
        came = second ? await bringOther(second) : "absent";
      if (came === "fetching") return came;
      void tidy(second).catch(() => {});
      const also = second && came === "here" ? second : null;
      if (has !== (also?.script ?? null)) stop();
      has = also?.script ?? null;
      if (signal.aborted) return "failed";
      clearTimeout(idle);
      const w = (worker ??= new Worker(new URL("./ocr.worker.ts", import.meta.url), { type: "module" })),
        t0 = performance.now();
      // A phone put away stops the clock of everything on it: that is not being slow.
      let away = document.visibilityState === "hidden";
      const seen = () => {
        if (document.visibilityState === "hidden") away = true;
      };
      document.addEventListener("visibilitychange", seen);
      const ask = async (side: number, turn?: number) => {
        let timer: ReturnType<typeof setTimeout>,
          abort = () => {};
        const told = await new Promise<Told | "late" | "stopped">(done => {
          timer = setTimeout(() => done("late"), ALL_MS);
          abort = () => done("stopped");
          signal.addEventListener("abort", abort);
          let reading = false;
          w.onerror = e => done({ error: e.message || "the reader did not start" });
          w.onmessage = (e: MessageEvent<Told>) => {
            if (!("step" in e.data)) return done(e.data);
            if (e.data.step === "reading" && !reading) {
              reading = true;
              clearTimeout(timer);
              timer = setTimeout(() => done("late"), READ_MS);
            }
          };
          w.postMessage({
            photo,
            models: { ...MODELS, ...(also ? { also } : {}) },
            side,
            ...(turn === undefined ? {} : { turn }),
          } satisfies Ask);
        });
        clearTimeout(timer!);
        signal.removeEventListener("abort", abort);
        return told;
      };
      const got = await ask(SIDE).finally(() => document.removeEventListener("visibilitychange", seen));
      if (got === "stopped") {
        stop();
        return "failed";
      }
      if (got === "late") {
        stop();
        if (away) return "failed";
        if (!now) rest(true);
        return "slow";
      }
      if ("error" in got || "step" in got) {
        stop();
        if (!now) rest(true);
        report("error", new Error(`receipt reader: ${"error" in got ? got.error : "no answer"}`));
        return "failed";
      }
      rest(false);
      let rows = readRows(got.ocr, o);
      // Small print whose sums don't agree is read once more, larger. The better of the two counts, and when the second
      // doesn't come there is the first.
      const larger = largerSide(got.ocr, SIDE),
        first = larger ? holds(rows) : null;
      if (first && !first.adds) {
        const more = await ask(larger, got.turn);
        if (more === "stopped") {
          stop();
          return "failed";
        }
        if (typeof more === "object" && "ocr" in more) {
          const next = readRows(more.ocr, o);
          if (holds(next).worth > first.worth) rows = next;
        } else stop();
      }
      idle = setTimeout(stop, IDLE_MS);
      const { raw, currency } = rows;
      return raw.lines.length ? { raw, currency, ms: Math.round(performance.now() - t0) } : "nothing";
    })
    .catch((): Why => "failed");
  line = next;
  return next;
}
