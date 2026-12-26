// Noticing when the app breaks: code that fails, a screen that can't be drawn, the app gone while it was on the screen.
// A report goes to the app's own server and only with permission, asked once and kept in Settings; until the answer it
// waits on the phone. It says what broke and where in the code, never anyone's words (shared/errors.ts takes them out).
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { asReport, sameFault, type ErrorReport } from "../../shared/errors.ts";

const MAY = "list.reports",
  WAITING = "list.reports.waiting",
  SENT = "list.reports.sent",
  ALIVE = "list.alive";
const read = <T>(k: string, d: T): T => {
  try {
    const s = localStorage.getItem(k);
    return s ? JSON.parse(s) : d;
  } catch {
    return d;
  }
};
const write = (k: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* private mode, or full */
  }
};

type Mark = { at: number; doing: string; version: string };
const readMark = (): Mark | null => {
  try {
    return JSON.parse(sessionStorage.getItem(ALIVE) ?? "null") as Mark | null;
  } catch {
    return null;
  }
};
const writeMark = (m: Mark | null) => {
  try {
    if (m) sessionStorage.setItem(ALIVE, JSON.stringify(m));
    else sessionStorage.removeItem(ALIVE);
  } catch {
    /* no storage */
  }
};

/** "": not asked yet. */
export const mayReport = (): "" | "yes" | "no" => {
  const v = read<string>(MAY, "");
  return v === "yes" || v === "no" ? v : "";
};
export function setMayReport(on: boolean) {
  write(MAY, on ? "yes" : "no");
  if (on) void send();
  else write(WAITING, null);
}

// The last few things done, by the names the code has for them: "tab shop > checkItemAt > checkItemAt".
const trail: string[] = [];
export function did(what: string) {
  trail.push(what);
  if (trail.length > 8) trail.shift();
}
let where = () => "";
/** Where the app is now, in a few plain words, from the store. */
export const tellsWhere = (f: () => string) => {
  where = f;
};
const doing = () => {
  let w = "";
  try {
    w = where();
  } catch {
    /* the store is what broke */
  }
  return [w, trail.join(" > ")].filter(Boolean).join(", ");
};
const phone = () => {
  const u = navigator.userAgent,
    kind = /iPhone|iPad/.test(u)
      ? "iPhone or iPad"
      : /; wv\)/.test(u)
        ? "Android app"
        : /Android/.test(u)
          ? "Android"
          : "Computer";
  // Safari's number is its "Version". The page in the Android app has a "Version" too, and it is always 4.
  return `${kind} ${(/(?:Chrome|Firefox)\/\d+/.exec(u) ?? /Version\/\d+/.exec(u))?.[0].replace("/", " ") ?? ""}`.trim();
};

/** Not the app's fault: no signal, a request given up, a browser's own notice, an extension's code. */
const NOISE =
  /ResizeObserver loop|^Script error|Failed to fetch|Load failed|NetworkError|network connection|AbortError|aborted|The operation was cancell?ed/i;
export function report(kind: ErrorReport["kind"], e: unknown) {
  try {
    if (mayReport() === "no") return;
    const err = e as { name?: string; message?: string; stack?: string } | null,
      text = err?.message ? `${err.name && err.name !== "Error" ? `${err.name}: ` : ""}${err.message}` : String(e);
    if (kind === "error" && NOISE.test(text)) return;
    const r = asReport({
      kind,
      message: text,
      stack: err?.stack ?? "",
      version: __APP_COMMIT__,
      phone: phone(),
      doing: doing(),
    });
    if (!r) return;
    // One a day for one fault: a loop must not flood anyone.
    // Kept as a hash: a message can have words from the page in it.
    const fault = hashed(`${r.version} ${sameFault(r)}`),
      today = new Date().toISOString().slice(0, 10),
      sent = read<Record<string, string>>(SENT, {});
    if (sent[fault] === today) return;
    write(
      SENT,
      Object.fromEntries([...Object.entries(sent).filter(([, d]) => d === today), [fault, today]].slice(-40)),
    );
    write(WAITING, [...read<ErrorReport[]>(WAITING, []), r].slice(-10));
    void send();
  } catch {
    /* the reporter never breaks the app */
  }
}
const hashed = (s: string) => bytesToHex(sha256(new TextEncoder().encode(s))).slice(0, 32);
let sending = false;
async function send() {
  if (sending || mayReport() !== "yes") return;
  sending = true;
  try {
    for (let next = read<ErrorReport[]>(WAITING, [])[0]; next; next = read<ErrorReport[]>(WAITING, [])[0]) {
      const r = await fetch("/api/error", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
        keepalive: true,
      });
      if (r.status >= 500 || r.status === 429) break; // later: at the next start, or once back online
      const rest = read<ErrorReport[]>(WAITING, []).slice(1);
      write(WAITING, rest.length ? rest : null);
    }
  } catch {
    /* no connection: it waits */
  }
  sending = false;
}

/** From the first line of the app on (main.tsx). seen: the page has a window. */
export function watchErrors(seen = true) {
  write(ALIVE, null); // it was in localStorage up to version 1.1.0
  // Up to version 1.12.0 it had the messages themselves
  if (Object.keys(read<Record<string, string>>(SENT, {})).some(k => !/^[0-9a-f]{32}$/.test(k))) write(SENT, null);
  const ours = (s: unknown) => String(s ?? "").includes(location.origin);
  addEventListener("error", e => {
    if (e.error ? ours((e.error as Error).stack) || ours(e.filename) : ours(e.filename))
      report("error", e.error ?? e.message);
  });
  addEventListener("unhandledrejection", e => {
    if (ours((e.reason as Error | undefined)?.stack)) report("error", e.reason);
  });
  addEventListener("online", () => void send());
  void send();
  if (!seen) return;
  // The app marks itself alive while it is on the screen and takes the mark away when it leaves it. A mark still there
  // when the same tab loads the app again means that the page crashed or was ended. The mark is in the tab's own storage,
  // which is new in a second tab and after the app was closed: Android ends an app that is swiped away in the list of open
  // apps while its page still counts as visible, and tells the page nothing.
  const left = readMark();
  if (left && Date.now() - left.at < 86_400_000) {
    did(`before ${left.doing}`.replace(/[^\w ,.:>-]/g, "").slice(0, 200));
    report("died", "The app was gone while it was on the screen");
  }
  const mark = () =>
    writeMark(
      document.visibilityState === "visible" ? { at: Date.now(), doing: doing(), version: __APP_COMMIT__ } : null,
    );
  mark();
  setInterval(() => {
    if (document.visibilityState === "visible") mark();
  }, 10_000);
  document.addEventListener("visibilitychange", mark);
  addEventListener("pagehide", () => writeMark(null));
  addEventListener("pageshow", mark);
}
