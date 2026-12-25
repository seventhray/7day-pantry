// The shared list of receipt names (shared/shared-names.ts), on this device: names corrected here go out, without a sign-in
// or anything that says whose they are, and the list everyone's make comes in once a day. A device that has not been told
// about it sends nothing; the review of a receipt tells it.
import { DEMO } from "../demo-apart.ts";
import {
  asCorrection,
  asName,
  asPrinted,
  markFor,
  meaningsOf,
  type Correction,
  type Meanings,
  type Printed,
  type SharedRow,
} from "../../../shared/shared-names.ts";
import { bump, load, myToken, save } from "./base.ts";

const MAY = "list.names",
  SECRET = "list.names.secret",
  WAITING = "list.names.waiting",
  FETCHED = "list.names.fetched",
  STORE = "receipt-names",
  ADDRESS = "/api/names",
  DAY = 86_400_000;

/** "": not told yet. */
export const sharesNames = (): "" | "yes" | "no" => {
  const v = load<string>(MAY, "");
  return v === "yes" || v === "no" ? v : "";
};
export function setSharesNames(on: boolean) {
  save(MAY, on ? "yes" : "no");
  if (on) void sendNames();
  else save(WAITING, []);
  bump();
}

const secret = () => {
  let s = load<string>(SECRET, "");
  if (!s) {
    s = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
    save(SECRET, s);
  }
  return s;
};
export type Corrected = Omit<Correction, "mark">;
/** What would go out of these: a line with a prescription or a long number on it doesn't. */
export const shareable = (all: Corrected[]): Correction[] =>
  all.flatMap(c => {
    const ok = asCorrection({ ...c, mark: "0".repeat(32) });
    return ok ? [{ ...ok, mark: markFor(secret(), ok) }] : [];
  });
export function shareNames(all: Corrected[]) {
  if (DEMO || sharesNames() !== "yes") return;
  const fresh = shareable(all);
  if (!fresh.length) return;
  const marks = new Set(fresh.map(c => c.mark));
  save(WAITING, [...load<Correction[]>(WAITING, []).filter(c => !marks.has(c.mark)), ...fresh].slice(-300));
  void sendNames();
}
let sending = false;
/** Those that wait, also from when there was no connection. */
export async function sendNames() {
  const all = load<Correction[]>(WAITING, []).slice(0, 100);
  if (DEMO || sending || !all.length || sharesNames() !== "yes") return;
  sending = true;
  try {
    const r = await fetch(ADDRESS, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      body: JSON.stringify({ names: all }),
    });
    // 400: this server won't take them, now or later
    if (r.ok || r.status === 400) {
      const sent = new Set(all.map(c => c.mark + c.name));
      save(
        WAITING,
        load<Correction[]>(WAITING, []).filter(c => !sent.has(c.mark + c.name)),
      );
    }
  } catch {
    /* no connection: next time */
  } finally {
    sending = false;
  }
}

/** Whether the server is asked what lines are that this device can't read. */
export const asksNames = () => load<boolean>("list.mayName", false);
/**
 * On from the start. A device from before 1.2.0 had it off unless the person turned it on, and it stays as it was there.
 * Before the device signs in for the first time.
 */
export function beginAsking() {
  if (load<boolean | null>("list.mayName", null) === null) save("list.mayName", !myToken());
}
export function setAsksNames(on: boolean) {
  save("list.mayName", on);
  bump();
}
const AT_ONCE = 12;
/** What would be asked of these: a line with a prescription or a long number on it isn't. */
export const askable = (lines: { text: string; code: string }[], store: string): Printed[] => [
  ...new Map(
    lines.flatMap(l => {
      const p = asPrinted({ store, text: l.text, code: l.code });
      return p ? [[p.text, p] as const] : [];
    }),
  ).values(),
];
/** The names the server's list or its language model has for lines, by their words. */
export async function askNames(
  lines: Printed[],
  signal: AbortSignal,
): Promise<Record<string, string> | "signal" | "turn" | null> {
  const said: Record<string, string> = {};
  for (let i = 0; i < lines.length; i += AT_ONCE) {
    const some = lines.slice(i, i + AT_ONCE);
    let r: Response;
    try {
      r = await fetch(`${ADDRESS}/read`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        body: JSON.stringify({ lines: some }),
        signal,
      });
    } catch {
      return "signal";
    }
    if (r.status === 429 || r.status >= 500) return "turn";
    if (!r.ok) return null;
    const { names } = (await r.json().catch(() => ({}))) as { names?: unknown[] };
    some.forEach((p, j) => {
      const name = asName(names?.[j]);
      if (name) said[p.text] = name;
    });
  }
  return said;
}

let meanings: Meanings | null = null;
/** What others call a line, the likeliest first, and what they have shown a shortened word to be. */
export const othersCall: Meanings = {
  names: (l, store) => meanings?.names(l, store) ?? [],
  word: (short, store) => meanings?.word(short, store) ?? "",
};
const take = async (r: Response) => {
  const rows = ((await r.json()) as { names?: SharedRow[] }).names;
  if (Array.isArray(rows)) meanings = meaningsOf(rows);
};
/** The list from this device's storage, and a new one if that is a day old. */
export async function loadNames() {
  if (DEMO) return;
  void sendNames();
  const store = await globalThis.caches?.open(STORE).catch(() => null),
    here = await store?.match(ADDRESS).catch(() => undefined);
  if (here && !meanings) await take(here.clone()).catch(() => {});
  if (here && Date.now() - load<number>(FETCHED, 0) < DAY) return;
  try {
    const tag = here?.headers.get("etag"),
      r = await fetch(ADDRESS, { credentials: "omit", headers: tag ? { "if-none-match": tag } : {} });
    if (r.status !== 304) {
      if (!r.ok) return;
      await store?.put(ADDRESS, r.clone()).catch(() => {});
      await take(r);
    }
    save(FETCHED, Date.now());
  } catch {
    /* no connection: the one from before does */
  }
}
