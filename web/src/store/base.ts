// What every part of the store stands on: names in this device's storage, small helpers, what the parts share (app),
// and the signals that something has changed.
import { DEMO } from "../demo-apart.ts";
import type { Op, Region, Snapshot } from "../overlay.ts";
import type { DbConnection } from "../module_bindings/index.ts";
import type { Keeper } from "../../../shared/keeper.ts";
import { w } from "../words.ts";

export const DB = DEMO
  ? "demo"
  : ((import.meta.env.VITE_DB as string | undefined) ?? (import.meta.env.DEV ? "shopping-dev" : "shopping"));

export const URI = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`;
export const TOKEN_KEY = `list.token:${DB}`;
export const CACHE_KEY = `list.cache:${DB}`;
export const OUTBOX_KEY = `list.outbox:${DB}`;
export const LIST_KEY = `list.current:${DB}`;
export const SEEN_KEY = `list.people:${DB}`;

/**
 * Which household this phone asked to leave, while the answer is out. Once the server lists it again, it did not leave,
 * and the note goes.
 */
export const LEAVING_KEY = "list.leaving";

/** Which household is being put back as a new one: its number. */
export const BEFORE_KEY = "list.before";

/** A recipe being typed, by the recipe's ID or "new": kept until it is saved or given up. */
export const DRAFT_KEY = "list.recipedraft";

/**
 * Pairs someone said are not the same, on this phone: Duplicates leaves them out. An item pair by its keys, a recipe
 * pair by its uids.
 */
export const APART_KEY = "list.apart";

export const INVITE_KEY = "list.invite";
export const SEND_TIMEOUT_MS = 8000;

export type ConnState = "connecting" | "online" | "offline";

/**
 * Where the list can't be the thing to look at (App.tsx): "no key" in this household; "removed" from it, or it was
 * deleted, by the server's word; "gone", when the server lists the phone nowhere and gives no reason: then it has lost
 * something, and the phone may hold the only copy.
 */
export type Plight = "" | "no key" | "removed" | "gone";

type Arrival = { id: string; text: string };

export const HOME_REGION: Region = { currency: "USD", measures: "us" }; // a household that has picked none

export const load = <T>(k: string, d: T): T => {
  try {
    const s = localStorage.getItem(k);
    return s ? JSON.parse(s) : d;
  } catch {
    return d;
  }
};

export const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};

export const jitter = (ms: number) => Math.round(ms * (0.75 + Math.random() * 0.5)); // spreads phones' retries apart

export const EMPTY: Snapshot = {
  household: null,
  members: [],
  lists: [],
  items: [],
  known: [],
  stores: [],
  sections: [],
  options: [],
  prices: [],
  storePrices: [],
};

/** What several parts of the store read and change. What only one part changes is its own. */
export const app = {
  conn: null as DbConnection | null,
  state: "connecting" as ConnState,
  subscribed: false,
  identityHex: "",
  notice: "", // a change the server refused, shown once
  cache: EMPTY as Snapshot, // read from the phone by restore(), before the first render
  outbox: [] as Op[],
  applied: new Set<string>(), // change IDs from this phone that the server has applied
  /**
   * The household has handed in all it may for today: until when its changes wait. The day is the server's, which counts
   * in UTC.
   */
  full: null as {
    home: string;
    /** On the clock that only goes forward: the phone's own can be set. */ until: number;
    /** Not the day's limit: the household has no room left, and had so many bytes then. */ bytes?: number;
  } | null,
  sending: false,
  sendGen: 0, // a new connection starts a new send loop; the old one stops at its next step
  keeper: null as Keeper | null,
  keeperRead: false,
  /**
   * What this phone holds could not be read, and why, in words for the person. Not the same as having no key: nobody
   * should leave over it.
   */
  blocked: "",
  plight: "" as Plight,
  /** Something about the household's encryption the person has to know, for as long as it is so. */
  trouble: "",
  leaving: false,
  /**
   * The changes in storage are the outbox, with this tab's newest not there yet: another tab may have added or sent some.
   */
  outboxRead: false,
  serverRead: false, // this connection's rows have been read: which household this phone is in is known
  settling: 0, // starting, joining or moving: a household the server has not told of yet
  arrivals: [] as Arrival[], // people and phones that joined since someone last looked
  /** A household was put back: a new recovery code comes first. */
  welcome: false,
  /** On its way from one household to another: nothing else may start meanwhile, and the list is not shown. */
  going: null as Promise<string> | null,
};

export let version = 0;
export const listeners = new Set<() => void>();

export const bump = () => {
  version++;
  listeners.forEach(l => {
    try {
      l();
    } catch (e) {
      console.error(e);
    }
  });
};

/** This phone's sign-in, for the gateway. */
export const myToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
};

export const signedIn = () => ({ authorization: `Bearer ${myToken()}` });
export const n = (v: unknown) => (typeof v === "bigint" ? Number(v) : Number(v ?? 0));

export const newId = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

export const parseOrder = (s: string): string[] => {
  try {
    const a = JSON.parse(s || "[]");
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

export const dayBefore = (day: string | null, days: number) => {
  const d = day ? new Date(`${day}T12:00`) : new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const idOf = (op: Op) => String(op.args.changeId);

export const phoneKind = () => {
  const u = navigator.userAgent;
  return /iPhone/.test(u)
    ? "iPhone"
    : /iPad/.test(u)
      ? "iPad"
      : /Android/.test(u)
        ? w("Android device")
        : w("Computer");
};

let changePending = false;
let takeRows = () => {};

/** What takes the server's rows in (update.ts). */
export const onServerChange = (f: () => void) => {
  takeRows = f;
};

/**
 * A server update arrives as many row changes. The screen is redrawn once, after the last of them, so it never draws a
 * half-applied update (a view's rows can be removed and added back within one update).
 */
export function serverChanged() {
  if (changePending) return;
  changePending = true;
  setTimeout(() => {
    changePending = false;
    takeRows();
  }, 0);
}

/** Rows that have come and are not drawn yet are taken in now. */
export const takeWaitingRows = () => {
  if (changePending) takeRows();
};
