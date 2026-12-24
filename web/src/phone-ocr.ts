// A receipt's photo read on the phone itself (as much on the device as possible): in every encrypted
// household. The photo leaves the phone only when this can't read it, and only after a yes.
import { readRows } from "../../shared/receipt-names.ts";
import type { Ask, Read, Told, Why } from "../../shared/ocr-steps.ts";
import { report } from "./crash.ts";

const BASE = "/ocr-models/v6s",
  FILES = [`/ocr-models/ort-${__ORT_VERSION__}.wasm`, `${BASE}/find.onnx`, `${BASE}/read.onnx`, `${BASE}/chars.json`],
  STORE = "ocr-models";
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

const here = async () => {
  const c = await caches.open(STORE);
  return (await Promise.all(FILES.map(f => c.match(f)))).every(Boolean);
};
let coming: Promise<void> | null = null,
  missed = 0; // missed: how often it could not be had, though there was a connection
/** Get the reader onto the phone, once: about 45 MB. */
function prepare(): Promise<void> {
  return (coming ??= (async () => {
    const c = await caches.open(STORE);
    for (const f of FILES) if (!(await c.match(f))) await c.add(f);
    missed = 0;
  })()
    .catch(() => {
      if (navigator.onLine !== false) missed++;
    })
    .finally(() => {
      coming = null;
    }));
}

let worker: Worker | null = null,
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
      if (!(await here().catch(() => false))) {
        if (missed >= 2) {
          missed = 0;
          return "failed";
        }
        void prepare();
        return "fetching";
      }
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
      let timer: ReturnType<typeof setTimeout>,
        abort = () => {};
      const got = await new Promise<Told | "late" | "stopped">(done => {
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
        w.postMessage({ photo, models: BASE, side: SIDE } satisfies Ask);
      });
      clearTimeout(timer!);
      signal.removeEventListener("abort", abort);
      document.removeEventListener("visibilitychange", seen);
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
      idle = setTimeout(stop, IDLE_MS);
      rest(false);
      const { raw, currency } = readRows(got.ocr, o);
      return raw.lines.length ? { raw, currency, ms: Math.round(performance.now() - t0) } : "nothing";
    })
    .catch((): Why => "failed");
  line = next;
  return next;
}
