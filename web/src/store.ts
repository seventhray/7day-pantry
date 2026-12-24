// The phone's side of the list: one connection, a saved copy of the lists, and the outbox.
//
// What the screen shows is the server's rows (or the saved copy, before the connection is up) with the outbox's changes
// applied on top, so a change shows at once, online or not. The outbox sends its changes in order while the connection
// is up, and drops each one when the server answers. Each change has an ID, so sending one twice is harmless
// (DESIGN.md, the outbox contract).
import { DEMO, NOT_HERE } from "./demo-apart.ts";
import { demoDisk, demoHome, demoServer, fill } from "./demo.ts";
import { DEVICE_MS } from "../../shared/home.ts";
import { did, report as reportError, tellsWhere } from "./crash.ts";
import { keyOf } from "./parse.ts";
import { TABLES, VIEWS } from "../../shared/views.ts";
import { readOnPhone } from "./phone-ocr.ts";
import { has } from "./extras.ts";
import { composeReceipt, shortList } from "../../shared/receipt-names.ts";
import { domainOf, kindOfSite, siteOf } from "../../shared/stores.ts";
import { currencyOfRegion, storeCurrency } from "../../shared/money.ts";
import { useSyncExternalStore } from "react";
import { DbConnection } from "./module_bindings/index.ts";
import { openDisk } from "./disk.ts";
import { packFrom, type Pack } from "../../shared/sizes.ts";
import { keepScans } from "./scans.ts";
export type { Scan, Draft } from "./scans.ts";
import { noStats, stepOf, type SyncStats } from "../../shared/sync-stats.ts";
import { DAY_FULL, FULL, Keeper, Undecided, nextDay, wireOf, type Events } from "../../shared/keeper.ts";
import { HOME_MAX, NO_ROOM } from "../../shared/room.ts";
import { INVITE, RECOVERY, cleanSecret, isSecret } from "../../shared/seal.ts";
import { WORDS, hasPhoneKeys, homeDisk, phoneKeys, rowsOf, viewOf, type Rows } from "./sealed.ts";
import { planHash } from "../../shared/chain.ts";
import { DAYS_BACK } from "../../shared/calendar.ts";
import { DELETED, TAKEN_OUT } from "../../shared/out.ts";

const DB = DEMO
  ? "demo"
  : ((import.meta.env.VITE_DB as string | undefined) ?? (import.meta.env.DEV ? "shopping-dev" : "shopping"));
const URI = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`;
const TOKEN_KEY = `list.token:${DB}`,
  CACHE_KEY = `list.cache:${DB}`,
  OUTBOX_KEY = `list.outbox:${DB}`,
  LIST_KEY = `list.current:${DB}`;
const SEND_TIMEOUT_MS = 8000;

import {
  applyOps,
  fromNotes,
  type ForRecipe,
  type Region,
  type RecipeText,
  type Snapshot,
  type Op,
  type Item,
  type StorePrice,
  type Recipe,
  type Meal,
} from "./overlay.ts";
export type {
  Also,
  ForRecipe,
  Item,
  List,
  Known,
  Member,
  Household,
  Store,
  Section,
  Option,
  Price,
  StorePrice,
  Recipe,
  Meal,
  Person,
  Region,
} from "./overlay.ts";
export type ConnState = "connecting" | "online" | "offline";

const load = <T>(k: string, d: T): T => {
  try {
    const s = localStorage.getItem(k);
    return s ? JSON.parse(s) : d;
  } catch {
    return d;
  }
};
const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};
tellsWhere(() => `${tab()} ${state}`);
const jitter = (ms: number) => Math.round(ms * (0.75 + Math.random() * 0.5)); // spreads phones' retries apart
const EMPTY: Snapshot = {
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

let conn: DbConnection | null = null;
let state: ConnState = "connecting";
let subscribed = false;
let identityHex = "";
let status = ""; // the server's soft message to this phone (a wrong join code)
let notice = ""; // a change the server refused, shown once
let cache: Snapshot = EMPTY; // read from the phone by restore(), before the first render
let outbox: Op[] = [];
let seeded = false;
let undo: { text: string; put: () => void; until: number } | null = null; // the last removal, for six seconds
let applied = new Set<string>(); // change IDs from this phone that the server has applied
// what became of a change this visit sent, for progress that means saved
const outcome = new Map<string, "ok" | "failed">();
let lastAt = 0;
/**
 * The household has handed in all it may for today: until when its changes wait. The day is the server's, which counts
 * in UTC.
 */
let full: {
  home: string;
  /** On the clock that only goes forward: the phone's own can be set. */ until: number;
  /** Not the day's limit: the household has no room left, and had so many bytes then. */ bytes?: number;
} | null = null;
const isFull = () => !!full && full.home === keeper?.me.home,
  dayFull = () => isFull() && full!.bytes === undefined,
  noRoom = () => isFull() && full!.bytes !== undefined;
/** Changes that were refused for want of room: those after them go first, unless they are about the same things. */
const tooBig = new Set<string>();
/**
 * What adds a lot. In a full household it waits here, so that what the server still takes is left for deleting and for
 * the lists.
 */
const ADDS = /^putRecipes?$/,
  held = (op: Op) => tooBig.has(idOf(op)) || ADDS.test(op.reducer);
const bytesNow = () => Number((conn && sealedRow(conn)?.bytes) ?? 0),
  fits = (op: Op) => bytesNow() + JSON.stringify(op.args).length <= HOME_MAX;
/** There is room again for what waits, or it is time to ask. */
function roomAgain() {
  if (!noRoom()) return;
  const op = outbox.find(held);
  if (op && performance.now() < full!.until && (bytesNow() === full!.bytes || !fits(op))) return;
  full = null;
  tooBig.clear();
  trouble = troubleNow();
  bump();
}
let sending = false;
let sendGen = 0; // a new connection starts a new send loop; the old one stops at its next step
// The last time the server proved the list current: the subscription loaded, a change was
// saved, an update arrived, or a check was answered. Kept on the phone, so offline it can say how old the list is.
const CONFIRMED_KEY = "list.confirmedAt";
let confirmedAt = (() => {
  try {
    return Number(localStorage.getItem(CONFIRMED_KEY)) || 0;
  } catch {
    return 0;
  }
})();
let confirmedSaved = 0;
function confirmed() {
  if (conn && !upToDate()) return;
  confirmedAt = Date.now();
  if (confirmedAt - confirmedSaved > 10_000) {
    confirmedSaved = confirmedAt;
    try {
      localStorage.setItem(CONFIRMED_KEY, String(confirmedAt));
    } catch {
      /* full */
    }
  }
}
/**
 * An encrypted household is as new as the last change this phone could read, and without its key not at all. One in
 * words is, as its rows arrive.
 */
const upToDate = () => {
  const there = conn && subscribed ? sealedRow(conn) : null;
  return there ? !!keeper && keeper.standing === "current" && keeper.home.seq === n(there.seq) : !keeper;
};
let retry: ReturnType<typeof setTimeout> | undefined;
let version = 0;
let view: { version: number; data: ReturnType<typeof compute> } | null = null;
const listeners = new Set<() => void>();

const bump = () => {
  version++;
  listeners.forEach(l => {
    try {
      l();
    } catch (e) {
      console.error(e);
    }
  });
};
const n = (v: unknown) => (typeof v === "bigint" ? Number(v) : Number(v ?? 0));
const newId = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};
/** The phone's time of a change: always later than the last one, even if the clock steps back. */
const stamp = () => (lastAt = Math.max(Date.now(), lastAt + 1));

const parseOrder = (s: string): string[] => {
  try {
    const a = JSON.parse(s || "[]");
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

// ---- recipe text
// The server sends the recipe box as an index. Each recipe's text is asked for once per change and kept on the phone,
// so the box still reads, searches and exports with no signal.

type RecipeRow = Omit<Recipe, "ingredients" | "steps" | "notes" | "partial">;
const texts = new Map<string, RecipeText>();
const drafts = new Map<string, RecipeText>(); // this phone's own changes: as good as the server's text until it arrives
let wanted = ""; // the open recipe: asked for first
let fetchingTexts = false;
function withText(r: RecipeRow): Recipe {
  const t = texts.get(r.uid),
    draft = drafts.get(r.uid);
  const current = t?.at === r.at ? t : draft?.at === r.at ? draft : undefined,
    shown = current ?? t ?? draft;
  return {
    ...r,
    ingredients: shown?.ingredients ?? "",
    steps: shown?.steps ?? "",
    notes: shown?.notes ?? "",
    partial: current ? undefined : true,
  };
}
/** The index alone, as the saved copy keeps it. */
const indexOnly = (s: Snapshot): Snapshot => ({
  ...s,
  recipes: (s.recipes ?? []).map(r => ({ ...r, ingredients: "", steps: "", notes: "", partial: true })),
});
function noteDrafts(op: Op) {
  const list =
    op.reducer === "putRecipe"
      ? [op.args]
      : op.reducer === "putRecipes"
        ? (op.args.recipes as Record<string, unknown>[])
        : [];
  for (const r of list)
    drafts.set(String(r.recipeUid), {
      uid: String(r.recipeUid),
      at: n(op.args.clientAt),
      ingredients: String(r.ingredients ?? ""),
      steps: String(r.steps ?? ""),
      notes: String(r.notes ?? ""),
    });
}
/** Ask for the texts this phone lacks, up to 100 at a time, and drop those whose recipe is gone. */
async function fetchTexts() {
  if (fetchingTexts || !conn || !serverRead || !cache.household || keeper) return; // encrypted: they are all here
  const here = new Set((cache.recipes ?? []).map(r => r.uid)),
    gone = [...texts.keys()].filter(uid => !here.has(uid));
  if (gone.length) {
    for (const uid of gone) texts.delete(uid);
    void disk.saveTexts([], gone).catch(() => {});
  }
  fetchingTexts = true;
  const c = conn;
  try {
    while (c === conn && state === "online") {
      const lack = (cache.recipes ?? [])
        .filter(r => texts.get(r.uid)?.at !== r.at)
        .sort((a, b) => Number(b.uid === wanted) - Number(a.uid === wanted) || b.at - a.at)
        .slice(0, 100);
      if (!lack.length) return;
      const got: RecipeText[] = (
        await Promise.race([
          (c.procedures as any).recipeTexts({ uids: lack.map(r => r.uid) }) as Promise<any[]>,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20000)),
        ])
      ).map(t => ({ uid: t.uid, at: n(t.at), ingredients: t.ingredients, steps: t.steps, notes: t.notes }));
      // An answer newer than the index, or none, is settled by the index's next update, which asks again.
      if (!got.some(t => lack.some(r => r.uid === t.uid && r.at === t.at))) return;
      for (const t of got) {
        texts.set(t.uid, t);
        drafts.delete(t.uid);
      }
      cache = { ...cache, recipes: (cache.recipes ?? []).map(withText) };
      void disk.saveTexts(got, []).catch(() => {}); // no room: they are asked for again next time
      bump();
    }
  } catch (e: any) {
    console.info(`[list] recipe texts: ${e?.message ?? e}`);
  } finally {
    // asked for again at the next update or connection
    fetchingTexts = false;
  }
}
/** The recipe on screen: its text comes before the others'. */
export function wantRecipeText(uid: string) {
  wanted = uid;
  void fetchTexts();
}

const HOME_REGION: Region = { currency: "USD", measures: "us" }; // a household that has picked none
function siteRow(db: Rows, uid: string) {
  const w = [...db.myStoreSites.iter()].find((w: any) => w.storeUid === uid);
  return { site: String(w?.site ?? ""), search: String(w?.search ?? ""), currency: String(w?.currency ?? "") };
}
function accountOf(db: Rows) {
  const a = [...db.myAccount.iter()][0];
  return a
    ? {
        accountId: String(a.accountId),
        recoveryAt: n(a.recoveryAt),
        phones: [...db.myDevices.iter()].map((d: any) => ({
          identityHex: d.identity.toHexString(),
          label: d.label,
          addedAt: n(d.addedAt),
        })),
      }
    : null;
}

const lastDays = (c: DbConnection) =>
  new Map(
    [...(c.db as any).myLastDays.iter()].map((x: any) => [
      String(x.accountId),
      { day: x.day as number, claimedAt: n(x.claimedAt) },
    ]),
  );
/** The server's rows as the screen uses them, saved for the next launch. */
function fromServer(c: DbConnection): Snapshot {
  const db = sealedOn(c) ? rowsOf(keeper!, c) : (c.db as unknown as Rows);
  const h = [...db.myHousehold.iter()][0];
  const links = new Map<string, ForRecipe[]>();
  for (const r of [...db.myItemRecipes.iter()].sort(
    (a: any, b: any) => Number(a.at - b.at) || (a.hk < b.hk ? -1 : 1),
  ) as any[])
    links.set(r.itemUid, [...(links.get(r.itemUid) ?? []), { uid: r.recipeUid, name: r.name, line: r.line }]);
  const packs = new Map(
    [...db.myOfferPacks.iter()].map((x: any): [string, Pack] => [
      x.offerUid,
      { count: x.count, how: x.how === "total" ? "total" : "each", sure: x.sure },
    ]),
  );
  return {
    household: h ? { id: String(h.id), name: h.name, code: h.code } : null,
    members: [...db.myMembers.iter()].map((m: any) => ({ identityHex: m.identity.toHexString(), name: m.name })),
    lists: [...db.myLists.iter()].map((l: any) => ({
      uid: l.uid,
      name: l.name,
      position: l.position,
      storeUid: l.storeUid,
    })),
    items: [...db.myItems.iter()].map((x: any) => ({
      uid: x.uid,
      listUid: x.listUid,
      key: x.key,
      name: x.name,
      qty: x.qty,
      note: x.note,
      checked: x.checked,
      addedBy: x.addedBy,
      addedAt: n(x.addedAt),
      askedAt: n(x.askedAt ?? 0n) || n(x.addedAt),
      askedBy: x.askedBy || x.addedBy,
      checkAt: n(x.checkAt),
      sectionUid: x.sectionUid,
      boughtAt: x.boughtAt,
      price: x.price,
      unit: x.unit ?? "",
      ...(links.has(x.uid) ? { recipes: links.get(x.uid) } : {}),
    })),
    known: [...db.myKnownItems.iter()].map((k: any) => ({
      name: k.name,
      count: k.count,
      lastAt: n(k.lastAt),
      sectionUid: k.sectionUid,
    })),
    stores: [...db.myStores.iter()].map((x: any) => ({
      uid: x.uid,
      name: x.name,
      kind: x.kind,
      ...siteRow(db, x.uid),
      position: x.position,
      sectionOrder: parseOrder(x.sectionOrder),
      uses: x.uses ?? 0,
    })),
    sections: [...db.mySections.iter()].map((x: any) => ({ uid: x.uid, name: x.name, position: x.position })),
    options: [...db.myOptions.iter()].map((o: any) => ({
      uid: o.uid,
      key: o.key,
      storeUid: o.storeUid,
      product: o.product,
      url: o.url,
    })),
    storePrices: [...db.myStorePrices.iter()].map((p: any) => ({
      uid: p.uid,
      key: p.key,
      storeUid: p.storeUid,
      price: p.price,
      at: Number(p.at),
      product: p.product,
      url: p.url,
      sizeQty: p.sizeQty,
      sizeUnit: p.sizeUnit,
      code: p.code ?? "",
      source: p.source ?? "",
      // A size saved before packs were kept is one if its product's name says so: a guess, to be settled.
      pack: packs.get(p.uid) ?? (p.sizeQty > 0 ? packFrom(p.product, { qty: p.sizeQty, unit: p.sizeUnit }) : null),
    })),
    prices: [...db.myPrices.iter()].map((p: any) => ({
      key: p.key,
      storeUid: p.storeUid,
      price: p.price,
      at: n(p.at),
    })),
    calendar: String([...db.myCalendarLink.iter()][0]?.token ?? ""),
    region:
      [...db.myRegion.iter()].map((r: any) => ({
        currency: r.currency,
        measures: r.measures === "metric" ? ("metric" as const) : ("us" as const),
      }))[0] ?? HOME_REGION,
    also: [...db.myAlsoCalled.iter()].map((x: any) => ({ key: x.key, name: x.name, target: x.target })),
    paid: [...db.myPaid.iter()].map((p: any) => ({
      itemUid: p.itemUid,
      total: p.total,
      discount: p.discount,
      qty: p.qty,
      unit: p.unit,
      sizeQty: p.sizeQty,
      sizeUnit: p.sizeUnit,
      currency: p.currency,
    })),
    printed: [...db.myReceiptNames.iter()].map((x: any) => ({ text: x.text, name: x.name })),
    receipts: [...db.myReceipts.iter()].map((x: any) => ({ print: x.print, at: n(x.at), by: x.by })),
    lastBought: [...db.myLastBought.iter()].map((p: any) => ({
      key: p.key,
      at: n(p.at),
      storeUid: p.storeUid,
      price: p.price,
    })),
    people: [...db.myPeople.iter()].map((p: any) => ({
      accountId: String(p.accountId),
      name: p.name,
      owner: p.role === "owner",
      joinedAt: n(p.joinedAt),
      phones: p.phones,
      ...lastDays(c).get(String(p.accountId)),
    })),
    account: accountOf(db),
    home: {
      joinOff: false,
      deleteAt: 0,
      deleteBy: "",
      ...[...db.myHouseholdState.iter()]
        .map((h: any) => ({ joinOff: h.joinOff, deleteAt: n(h.deleteAt), deleteBy: h.deleteBy }))
        .at(0),
      codeUntil: [...db.myCodeMade.iter()].map((c: any) => n(c.at) && n(c.at) + 24 * 3600_000)[0] ?? 0,
    },
    recipes: sealedOn(c)
      ? recipesOf(keeper!)
      : [...db.myRecipeIndex.iter()].map((r: any) =>
          withText({
            uid: r.uid,
            name: r.name,
            source: r.source,
            servings: r.servings,
            tags: r.tags,
            at: n(r.at),
            addedBy: r.addedBy,
            addedAt: n(r.addedAt),
          }),
        ),
    meals: [...(db.myMeals?.iter() ?? [])].map((m: any) => ({
      uid: m.uid,
      day: m.day,
      recipeUid: m.recipeUid,
      text: m.text,
      at: n(m.at),
      addedBy: m.addedBy,
      addedAt: n(m.addedAt),
    })),
  };
}

// ---- an encrypted household (docs/ENCRYPTION.md)
// Its words come from this phone's own state, which the keeper builds from the household's log; the connection brings
// the log, and what the server still knows: who is in it, their roles, times.

let keeper: Keeper | null = null,
  keeperRead = false;
/**
 * What this phone holds could not be read, and why, in words for the person. Not the same as having no key: nobody
 * should leave over it.
 */
let blocked = "";
const NEWER = "A new version is available. Close and reopen the app to update.",
  NO_STORAGE = "This device's storage isn't responding. Close and reopen the app.";
/**
 * Where the list can't be the thing to look at (App.tsx): "no key" in this household; "removed" from it, or it was
 * deleted, by the server's word; "gone", when the server lists the phone nowhere and gives no reason: then it has lost
 * something, and the phone may hold the only copy.
 */
export type Plight = "" | "no key" | "removed" | "gone";
let plight: Plight = "";
const homeStore = DEMO ? demoHome() : homeDisk(`list:${DB}`);
/**
 * A household that ended because its only person went over to another: its copy, until the other one has let this phone
 * in.
 */
// the household it was left for: when that one has let this phone in, the copy goes
const BEHIND_FOR = "list.behindfor";
const behindStore = DEMO ? demoHome() : homeDisk(`list:${DB}:behind`);
let behindIs = load<{ home?: string } | null>(`list.home:list:${DB}:behind`, null)?.home ?? "",
  behindFor = load(BEHIND_FOR, ""); // until the database has said (startBack)
let behindTurn = 0; // counts every change of it: what storage says later about an earlier moment is not taken
const behindHome = () => behindIs,
  dropBehind = async () => {
    behindIs = "";
    behindTurn++;
    await behindStore.clear();
  };
/**
 * Keep this household beside the other. It counts as kept only once it has been read back whole: it may be the last
 * copy there is.
 */
async function keepBehind(old: Keeper): Promise<boolean> {
  try {
    await old.keepIn(behindStore);
    const there = await Keeper.load(behindStore, events);
    if (
      there?.me.home === old.me.home &&
      there.home.seq === old.home.seq &&
      there.home.digest === old.home.digest &&
      there.home.phones().length
    ) {
      behindIs = old.me.home;
      behindTurn++;
      return true;
    }
  } catch (e) {
    events.broke(e);
  }
  await dropBehind();
  return false;
}
/**
 * A page that may use several cores reads a receipt faster; the gateway serves one when asked by this cookie, from the
 * next start on.
 */
function severalCores() {
  if (!/(?:^|;\s*)list-test=1/.test(document.cookie))
    document.cookie = `list-test=1; path=/; max-age=31536000; SameSite=Strict${location.protocol === "https:" ? "; Secure" : ""}`;
}
/** Something about the household's encryption the person has to know, for as long as it is so. */
let trouble = "";
const sealedRow = (c: DbConnection): any => [...(c.db as any).mySealed.iter()][0];
/**
 * The household is known not to be encrypted: the server says so now, and nothing here says otherwise. While that is
 * not known (starting up, no signal, keys that could not be read), nothing leaves this phone without a yes.
 */
const knownReadable = () =>
  keeperRead && !keeper && !plight && state === "online" && !!conn && !!cache.household && !sealedRow(conn);
/** This phone holds the keys of the household the server has it in. */
const sealedOn = (c: DbConnection | null) => !!keeper && !!c && sealedRow(c)?.pub === keeper.me.home;
const TOLD = {
  "went back": "Some changes were missing on the server. This device restored them.",
  unsure: "Some changes were missing on the server, and not all of them could be restored. Check your lists.",
  "back again":
    "Some changes were missing on the server. Someone who was removed may be back in the household. An admin should remove them again under Household.",
  unreadable: "A change from another device couldn't be read.",
  split:
    "Your household's devices are out of sync. Changes made on one may be missing on another. Report it with Send feedback.",
};
const events: Events = {
  changed: () => {
    if (conn && keeper && upToDate()) confirmed();
    serverChanged();
  },
  settled: list => {
    for (const o of list) if (o.fault) console.warn("[list] a rule broke");
  },
  tell: what => {
    notice = TOLD[what];
    bump();
  },
  broke: e => {
    console.warn("[list] household:", e);
    reportError("error", e);
  },
};
const wire = () => wireOf(conn, identityHex);
const LEFT_HERE = "Some of your household's data is still on this device. Close and reopen the app to delete it.";
function troubleNow(): string {
  if (noRoom() && keeper?.standing === "current")
    return "Your household has no storage left. New recipes stay on this device until you delete some.";
  if (dayFull() && keeper?.standing === "current")
    return "Your household reached today's sync limit. New changes stay on this device and sync tomorrow.";
  switch (keeper?.standing) {
    case "no key":
      return "Waiting for the household's new key. It arrives when another device in the household is online. If it doesn't, ask for a new invite.";
    case "old app":
      return NEWER;
    case "clock":
      return "Not syncing. Check this device's date and time.";
    case "stopped":
      return `Not syncing: ${keeper.why}.`;
    case "out":
      return keeper.why
        ? `${keeper.why[0]!.toUpperCase()}${keeper.why.slice(1).replace("has ended", "has expired")}.`
        : "";
    default:
      return !keeper && disk.owed() ? LEFT_HERE : "";
  }
}
/**
 * The household moved over on another phone: this one's key is in a box for it. Without one, it can only join again.
 */
let adopting = false,
  puttingBack = false;
/**
 * Which household this phone asked to leave, while the answer is out. Once the server lists it again, it did not leave,
 * and the note goes.
 */
const LEAVING_KEY = "list.leaving";
let leaving = false;
async function adopt() {
  if (adopting || !conn) return;
  adopting = true;
  try {
    // Only the household this phone had in words until now, and only with the keys it registered for that: the server's
    // word alone moves no phone into a household, least of all one whose household is encrypted already. First what is
    // here already: the answer to a call can be lost after the server took it, and the keys are on the phone before it
    // is made.
    const held = await Keeper.load(homeStore, events).catch(() => null),
      pub = sealedRow(conn)?.pub;
    if (held?.me.next?.hello && held.me.next.home === pub) {
      keeper?.end();
      keeper = held;
      goOn(held);
      return;
    } // another tab began it and was closed
    if (held && held.me.home === pub) {
      keeper?.end();
      keeper = held;
      plight = "";
      trouble = "";
      keeper.attach(wire());
      return;
    } // (another tab may have put it there, too)
    if (!conn) return;
    if (keeper?.me.sure) {
      trouble = "Not syncing: the server has another household in the place of yours.";
      bump();
      return;
    }
    const keys = hasPhoneKeys(`list:${DB}`),
      here = !!cache.household && cache.household.id === String([...(conn.db as any).myHousehold.iter()][0]?.id),
      k = keys && here ? await Keeper.adopt(wire(), homeStore, events, keys) : null;
    if (k) {
      keeper = k;
      keeper.attach(wire());
      trouble = "";
      plight = "";
    } else {
      plight = "no key";
      bump();
    }
  } catch (e) {
    events.broke(e);
  } finally {
    adopting = false;
  }
}
/**
 * The calendar link needs the plan in words. Its days and names are handed in only while the household's own state says
 * the link is on, by whichever phone first sees that the server has another plan.
 */
let planTimer: ReturnType<typeof setTimeout> | undefined;
async function handInPlan(k: Keeper, now = false) {
  const token = k.home.say("calendar"),
    from = dayBefore(null, DAYS_BACK + 1),
    plan = () => [...((conn?.db as any)?.mySealedCodes.iter() ?? [])][0]?.plan ?? "";
  const meals = token
      ? JSON.stringify(
          k.home
            .view("my_meals")
            .filter(m => m.day >= from)
            .map(m => ({ uid: m.uid, day: m.day, text: m.text, at: n(m.at) })),
        )
      : "",
    differs = () => keeper === k && upToDate() && plan() !== planHash(token, meals);
  if (!differs()) return;
  const put = () => wire().call("putPlan", { home: k.me.home, token, meals });
  if (now) return put();
  planTimer ??= setTimeout(
    () => {
      planTimer = undefined;
      if (differs()) put().catch(events.broke);
      else if (keeper) void handInPlan(keeper);
    },
    500 + Math.random() * 2500,
  );
}
/**
 * Nothing of the household stays on this phone. told: another tab of the app did it, and this one follows. keepWaiting:
 * but the changes that wait to be sent, for when this phone is let back in (the household's number stays the same; in
 * another household they are dropped, and it says so).
 */
async function clearHousehold(told = false, keepWaiting = false, keepHome = false, keepBehind = false) {
  if (!keepWaiting) {
    full = null;
    tooBig.clear();
    contained = [];
    answered = [];
  }
  clearings++;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  // a copy of this very one, from a going over that did not happen
  const behind = !told && !keepHome && !keepBehind && !!keeper && keeper.me.home === behindHome();
  if (!told) tabs?.postMessage({ left: keeper?.me.home ?? "" });
  keeper?.end();
  keeper = null;
  trouble = "";
  plight = "";
  blocked = "";
  welcome = false;
  cache = EMPTY;
  if (!keepWaiting) {
    outbox = [];
    unsaved.clear();
    writeNotes();
  }
  texts.clear();
  drafts.clear();
  arrivals = [];
  if (!told) for (const s of scans.all()) scans.drop(s.id);
  // The tab that left has cleared what they share. By the time this one hears of it, another household's keys may be
  // there. Each notes that it is clearing before anything here is waited for, so what a closed app leaves is cleared by
  // the next one.
  const cleared = told
    ? null
    : Promise.allSettled([
        disk.clear(keepWaiting).catch(() => {
          setTimeout(tidyUp, 3000);
        }),
        keepHome ? null : homeStore.clear(),
        behind ? dropBehind() : null,
      ]);
  if (!told)
    for (const k of [
      SEEN_KEY,
      APART_KEY,
      CACHE_KEY,
      LEAVING_KEY,
      BEFORE_KEY,
      DRAFT_KEY,
      `list.keys:list:${DB}`,
      ...(keepWaiting ? [] : notesHere()),
    ])
      try {
        localStorage.removeItem(k);
      } catch {
        /* none */
      }
  await cleared;
  trouble = troubleNow();
  bump();
}
let clearings = 0; // what was on its way to storage before the last one is not put anywhere else after it
/**
 * What could not be cleared is tried again while the app is open, and at every start (disk.ts). Until then the person
 * is told.
 */
function tidyUp(tries = 0) {
  if (!disk.owed()) return;
  void disk.tidy().then(
    () => {
      trouble = troubleNow();
      bump();
    },
    () => {
      if (tries < 20) setTimeout(() => tidyUp(tries + 1), 15_000);
    },
  );
}
/** Changes noted in localStorage by any tab, one closed in the middle of writing them too. */
function notesHere(): string[] {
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
const recipesOf = (k: Keeper): Recipe[] =>
  k.home.view("my_recipes").map((r: any) => ({
    uid: r.uid,
    name: r.name,
    source: r.source,
    servings: r.servings,
    tags: r.tags,
    at: n(r.at),
    addedBy: r.addedBy,
    addedAt: n(r.addedAt),
    ingredients: r.ingredients,
    steps: r.steps,
    notes: r.notes,
  }));
/** With no connection yet: the saved copy has no recipe texts, and this phone's own state does. */
function fillRecipes() {
  if (keeper && !serverRead && cache.household && keeper.home.seq && cache.recipes?.some(r => r.partial)) {
    cache = { ...cache, recipes: recipesOf(keeper) };
    bump();
  }
}
/** Wait for the household to be here, after starting or joining one. '' or what went wrong. */
async function arrived(k: Keeper): Promise<string> {
  keeper = k;
  trouble = "";
  plight = "";
  blocked = "";
  if (!k.attached) keeper.attach(wire());
  else void k.sync();
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (keeper !== k) return "Something went wrong. Try again.";
    if (k.standing === "current" && cache.household) return "";
    if (k.standing === "clock") return "Check this device's date and time, then try again.";
    if (k.standing === "stopped" || (k.standing === "out" && k.why))
      return `${k.why[0]!.toUpperCase()}${k.why.slice(1)}.`;
    await new Promise(r => setTimeout(r, 60));
  }
  return "No connection.";
}
/** For what does not wait to be sent again. */
const DAY_OVER = "Not done: your household reached today's sync limit. Try again tomorrow.";
/** A call that makes the household's keys do something: '' or what went wrong, in words. */
async function sealedCall(
  f: (k: Keeper) => Promise<unknown>,
  /** Its log alone hears of it. */ inDemo = false,
): Promise<string> {
  if (DEMO && !inDemo) return NOT_HERE;
  if (!(await reached()) || !keeper) return "No connection.";
  try {
    await f(keeper);
    serverChanged();
    return "";
  } catch (e: any) {
    const m = String(e?.message ?? e);
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to a call");
      connect();
    }
    return /^(timeout|no connection|not up to date)/.test(m)
      ? "No connection."
      : DAY_FULL.test(m)
        ? DAY_OVER
        : FULL.test(m)
          ? "Not done: your household has no storage left. Delete some recipes."
          : m;
  }
}

// ---- the phone's storage (disk.ts)
// A new change is written to localStorage at once, which finishes before the tap does, and then to IndexedDB; once it
// is there the first note is erased. Without IndexedDB (some private windows) the notes and a copy without recipes are
// the storage.

const disk = DEMO ? demoDisk() : openDisk(`list:${DB}`);
const idOf = (op: Op) => String(op.args.changeId);
const TAB_NOTES = `${OUTBOX_KEY}.${newId()}`; // this tab's own notes, so tabs never write over each other's
const unsaved = new Map<string, Op>(); // changes not yet in IndexedDB
const finished = new Set<string>(); // changes answered or given up this visit: never taken back in
let answered: string[] = []; // answered, waiting for a copy of the lists that contains them
let contained: string[] = []; // in the lists on screen: they leave the storage with its next copy
const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(`list:${DB}`);

/** This tab's notes of changes not in IndexedDB yet. False when they could not be written. */
function writeNotes() {
  if (unsaved.size) return save(TAB_NOTES, [...unsaved.values()]);
  try {
    localStorage.removeItem(TAB_NOTES);
  } catch {
    /* none */
  }
  return true;
}
function keepOps(ops: Op[]) {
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
        notice = "Device storage is full. Keep the app open until your changes are saved.";
        bump();
      }
      return false;
    },
  );
}
/**
 * Take changes out of the outbox. A refused one leaves the storage now; a saved one when a copy of the lists contains
 * it.
 */
function finish(ids: string[], refused = false) {
  if (!ids.length) return;
  const gone = new Set(ids);
  for (const id of ids) {
    finished.add(id);
    unsaved.delete(id);
  }
  outbox = outbox.filter(o => !gone.has(idOf(o)));
  writeNotes();
  if (refused)
    void disk.dropOps(ids).then(
      () => tabs?.postMessage("ops"),
      () => {},
    );
  else {
    answered.push(...ids);
    serverChanged();
  }
}
/** A recipe being typed, by the recipe's ID or "new": kept until it is saved or given up. */
const DRAFT_KEY = "list.recipedraft";
export const recipeDraft = (id: string) => load<Record<string, ImportedRecipe>>(DRAFT_KEY, {})[id] ?? null;
export function keepRecipeDraft(id: string, r: ImportedRecipe | null) {
  const all = load<Record<string, ImportedRecipe>>(DRAFT_KEY, {});
  if (r) all[id] = r;
  else delete all[id];
  save(DRAFT_KEY, all);
}
/** Which household is being put back as a new one: its number. */
const BEFORE_KEY = "list.before";
/** Changes made in another household never go into this one. */
function dropStrays() {
  const home = serverRead ? cache.household?.id : undefined,
    was = home ? load(BEFORE_KEY, "") : "";
  if (home && was) {
    // The household was put back as a new one: what waits here for the old one is for it.
    if (was !== home) {
      const its = outbox.filter(op => op.household === was);
      for (const op of its) op.household = home;
      if (its.length) void keepOps(its);
      scans.moved(was, home);
      try {
        localStorage.removeItem(BEFORE_KEY);
      } catch {
        /* nothing is of the old one any more */
      }
    }
  }
  const strays = home ? outbox.filter(op => op.household && op.household !== home).map(idOf) : [];
  if (!strays.length) return;
  for (const id of strays) {
    outcome.set(id, "failed");
    const op = outbox.find(o => idOf(o) === id);
    if (op) scans.refused(op, "made in another household");
  }
  finish(strays, true);
  notice = `${strays.length === 1 ? "A change" : `${strays.length} changes`} made in another household could not be saved.`;
}
/**
 * The changes in storage are the outbox, with this tab's newest not there yet: another tab may have added or sent some.
 */
let outboxRead = false;
function mergeOps(stored: Op[]) {
  outboxRead = true;
  const have = new Map(stored.map(op => [idOf(op), op]));
  for (const [id, op] of unsaved) have.set(id, op);
  outbox = [...have.values()]
    .filter(op => !finished.has(idOf(op)) && !applied.has(idOf(op)))
    .sort((a, b) => n(a.args.clientAt) - n(b.args.clientAt));
  for (const op of outbox) noteDrafts(op);
  for (const op of outbox) lastAt = Math.max(lastAt, n(op.args.clientAt));
  dropStrays();
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveCopy() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const ids = contained,
    copy = indexOnly(cache),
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

/**
 * Read the saved copy and the waiting changes, before the first render. Notes in localStorage (from before 2026-12-22,
 * or from a tab closed mid-write) move to IndexedDB, and are erased only once they are there. Storage that does not
 * answer in 2.5 seconds is not waited for: the app opens, and what it held joins in when it answers.
 */
export async function restore() {
  // Closed just after it left, with the household's keys gone and its lists not yet: the rest goes now, before any of
  // it is shown.
  if (
    load(LEAVING_KEY, "") &&
    !(await Promise.race([homeStore.home(), new Promise<string>(r => setTimeout(r, 2000, "no answer"))]))
  )
    await clearHousehold();
  const notes = notesHere(),
    noted: Op[] = [];
  for (const k of notes) {
    const ops = load<Op[]>(k, []);
    if (Array.isArray(ops)) noted.push(...ops.filter(op => op?.reducer && op.args?.changeId));
  }
  const old = load<Snapshot | null>(CACHE_KEY, null);
  const adopt = (ops: Op[], copy: Snapshot | null | undefined) => {
    if (copy && !cache.household && !serverRead)
      // a copy saved by an older version lacks the newer parts
      cache = { ...EMPTY, ...copy, recipes: (copy.recipes ?? []).map(({ partial: _, ...r }) => withText(r)) };
    mergeOps(ops);
    bump();
    fillRecipes();
  };
  for (const op of noted) unsaved.set(idOf(op), op);
  const reading = disk
    .load()
    .then(async ({ ops, snapshot, texts: saved }) => {
      for (const t of saved) texts.set(t.uid, t);
      // A copy from before 2026-12-22 holds the text inside: it moves to its own place.
      const inside = ((old ?? snapshot)?.recipes ?? [])
        .filter(r => !r.partial && texts.get(r.uid)?.at !== r.at)
        .map(r => ({ uid: r.uid, at: r.at, ingredients: r.ingredients, steps: r.steps, notes: r.notes }));
      for (const t of inside) texts.set(t.uid, t);
      if (inside.length) await disk.saveTexts(inside, []).catch(() => {});
      // A copy in localStorage is newer than one in IndexedDB: it is written only when IndexedDB fails, and erased when
      // it works.
      adopt(ops, old ?? snapshot);
      if (noted.length && (await keepOps(noted)))
        for (const k of notes)
          if (k !== TAB_NOTES)
            try {
              localStorage.removeItem(k);
            } catch {
              /* none */
            }
      if (old && !serverRead) saveCopy();
    })
    .catch(e => {
      console.warn("[list] no IndexedDB:", e?.message ?? e);
      adopt([], old);
      if (disk.owed()) {
        trouble = troubleNow();
        bump();
        setTimeout(tidyUp, 3000);
      }
    });
  if (tabs)
    tabs.onmessage = e =>
      e.data?.left !== undefined
        ? void (keeper && keeper.me.home !== e.data.left ? 0 : clearHousehold(true))
        : void disk.ops().then(
            ops => {
              mergeOps(ops);
              bump();
              // The tab that made a change sends it. This one does too a little later, in case that tab was closed;
              // twice is harmless.
              setTimeout(() => void send(), 3000);
            },
            () => {},
          );
  const held = Keeper.load(homeStore, events)
    .then(
      k => {
        keeper ??= k;
        fillRecipes();
      },
      e => {
        if ((e as Error)?.name === "NewerRules") blocked = NEWER;
        else {
          blocked = NO_STORAGE;
          events.broke(e);
        }
      },
    )
    .finally(() => {
      keeperRead = true;
      serverChanged();
    });
  await Promise.race([Promise.all([reading, held]), new Promise(r => setTimeout(r, 2500))]);
}

let serverRead = false; // this connection's rows have been read: which household this phone is in is known
let changePending = false;
/** A server update arrives as many row changes. The screen is redrawn once, after the last of them, so it never draws a
 * half-applied update (a view's rows can be removed and added back within one update). */
function serverChanged() {
  if (changePending) return;
  changePending = true;
  setTimeout(() => {
    changePending = false;
    applyServer();
  }, 0);
}
function applyServer() {
  if (!conn || !subscribed) return;
  const there = sealedRow(conn),
    house = [...(conn.db as any).myHousehold.iter()][0];
  if (!keeperRead && (there || !house)) return; // a household in words has no use for it, and does not wait
  if (there && !sealedOn(conn)) {
    if (settling) return;
    if (blocked) {
      trouble = blocked;
      bump();
      return;
    }
    plight = "";
    if (keeper?.me.next?.hello && keeper.me.next.home === there.pub) {
      goOn(keeper);
      return;
    }
    if (keeper?.me.next && keeper.me.next.home === there.pub) {
      plight = "gone";
      if (!puttingBack) {
        puttingBack = true;
        void putHouseholdBack().finally(() => {
          puttingBack = false;
        });
      }
      bump();
      return;
    } // it was on its way back when something came between
    void adopt();
    return;
  }
  if (!there && keeper) {
    // Started, joined or moved, and the server has not heard of it: it did not happen. Once it has, nothing goes to it
    // in words again.
    if (!keeper.me.sure) {
      if (!settling) {
        keeper.end();
        keeper = null;
        void homeStore.clear();
      }
    } else if (house) {
      trouble = "Not syncing: the server says this household is not encrypted.";
      bump();
      return;
    } else if (!settling && keeper.home.phones().length) {
      // What is here stays until the person says otherwise: a server put back from an old copy, or one that lies, must
      // not empty a phone. The server's word that the phone is out counts for the household it names: an older copy of
      // the server may speak of one before. It did go over, and was taken out there before it knew: this household was
      // left.
      if (keeper.me.next?.hello && [...(conn.db as any).myTakenOut.iter()][0]?.pub === keeper.me.next.home) {
        serverRead = true;
        status = [...(conn.db as any).myStatus.iter()][0]?.status ?? "";
        void clearHousehold(false, false, false, true);
        return;
      }
      const out = [...(conn.db as any).myTakenOut.iter()][0]?.pub === keeper.me.home;
      status = [...(conn.db as any).myStatus.iter()][0]?.status ?? "";
      if (![TAKEN_OUT, DELETED].includes(status)) status = "";
      if (load(LEAVING_KEY, "") === keeper.me.home) {
        void clearHousehold();
        return;
      } // left, and only the answer was lost
      plight = out ? "removed" : "gone";
      serverRead = true;
      bump();
      return;
    }
  }
  plight = "";
  if (there && !leaving && load(LEAVING_KEY, "")) save(LEAVING_KEY, ""); // still in: it did not leave
  // the connection was there before what this phone holds had been read
  if (there && !keeper!.attached) keeper!.attach(wire());
  trouble = troubleNow();
  // On the server's list and not on the household's own: it was joining when the key changed. It has to start again.
  if (there && keeper!.standing === "out" && !settling) {
    plight = "no key";
    bump();
    return;
  }
  if (there && !keeper!.home.phones().length) {
    bump();
    return;
  } // its state is on the way
  if (!there && house) registerKeys();
  if (there && keeper!.standing === "current" && !settling && behindHome() && keeper!.me.home === behindFor)
    void dropBehind(); // let in: what was left behind for it is not needed any more
  if (there && keeper!.me.next?.open && !settling) {
    void keeper!.stayed();
    notice = "You're still in your household. To join the other one, open the invite again.";
  } // a new connection, and the server has it here
  const had = !!cache.household;
  cache = fromServer(conn);
  serverRead = true;
  if (had && !cache.household) console.info("[list] household vanished");
  applied = new Set(
    [...(there ? rowsOf(keeper!, conn) : (conn.db as unknown as Rows)).myAppliedChanges!.iter()].map(
      (c: any) => c.changeId,
    ),
  );
  // A change the server applied, whose answer was lost, leaves the outbox here.
  const done = outbox.map(idOf).filter(id => applied.has(id));
  for (const id of done) {
    outcome.set(id, "ok");
    finished.add(id);
    unsaved.delete(id);
  }
  if (done.length) {
    outbox = outbox.filter(op => !applied.has(idOf(op)));
    writeNotes();
  }
  // The server sends a change's rows before its answer, so these rows contain every change answered so far.
  contained.push(...answered, ...done);
  answered = [];
  dropStrays();
  // A household made before stores and sections existed gets its defaults, once.
  if (!there && cache.household && cache.sections.length === 0 && !seeded) {
    seeded = true;
    void direct("seedDefaults", {});
  }
  settleAccount();
  const s = [...(conn.db as any).myStatus.iter()][0];
  status = s?.status ?? "";
  if (there && !DEMO) {
    void handInPlan(keeper!);
    severalCores();
  }
  // The first copy with a household in it is saved at once: closed before that, the app would open with no signal as if
  // there were none.
  if (!had && cache.household) saveCopy();
  else saveTimer ??= setTimeout(saveCopy, 300); // not put off by later updates: a busy list is still saved
  bump();
  void send();
  void fetchTexts();
}

let settling = 0; // starting, joining or moving: a household the server has not told of yet
/** The public halves of this phone's keys, for the day its household moves over (docs, step 1). */
let registered = "",
  registeredAt = 0;
function registerKeys() {
  if ((registered === identityHex && keysThere()) || !conn) return;
  if (registered === identityHex && Date.now() - registeredAt < 10_000) return;
  registeredAt = Date.now();
  if (keysThere()) {
    registered = identityHex;
    return;
  }
  const k = phoneKeys(`list:${DB}`),
    who = identityHex;
  registered = who;
  void direct("registerKeys", { box: k.box.pub, sign: k.sign.pub }).then(e => {
    if (e && registered === who) registered = "";
  }); // not taken: again at the next update
}
/** The server has this phone's keys, and the ones this phone has. */
function keysThere(): boolean {
  const k = hasPhoneKeys(`list:${DB}`),
    mine = conn && [...(conn.db as any).myPhoneKeys.iter()].find((p: any) => p.who === identityHex);
  return !!k && mine?.box === k.box.pub && mine?.sign === k.sign.pub;
}

// ---- the household's people

const SEEN_KEY = `list.people:${DB}`;
type Arrival = { id: string; text: string };
let arrivals: Arrival[] = []; // people and phones that joined since someone last looked
let named = "",
  seededAccounts = "",
  clearing: ReturnType<typeof setTimeout> | undefined;
const phoneKind = () => {
  const u = navigator.userAgent;
  return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android device" : "Computer";
};
/** After each update: name this phone, give an older household its accounts, and notice who is new. */
function settleAccount() {
  const home = cache.household?.id ?? "",
    me = cache.account;
  if (!home) {
    // Taken out of the household: its recipes leave this phone too. The wait is for a household only gone for a moment.
    arrivals = [];
    clearing ??= setTimeout(() => {
      clearing = undefined;
      if (cache.household || !serverRead) return;
      const gone = [...texts.keys()];
      texts.clear();
      drafts.clear();
      if (gone.length) void disk.saveTexts([], gone).catch(() => {});
      try {
        localStorage.removeItem(SEEN_KEY);
      } catch {
        /* none */
      }
    }, 5000);
    return;
  }
  if (!cache.people?.length || !me) {
    if (seededAccounts !== home && !keeper) {
      seededAccounts = home;
      void direct("seedAccounts", {});
    }
    return;
  }
  const mine = me.phones.find(p => p.identityHex === identityHex);
  if (!keeper && mine && !mine.label && named !== identityHex) {
    named = identityHex;
    void direct("nameDevice", { label: phoneKind() });
  }
  const now = [
    ...cache.people
      .filter(p => p.name)
      .map(p => ({
        id: `${home}:${p.accountId}`,
        text: p.accountId === me.accountId ? "" : `${p.name} joined the household.`,
      })),
    ...cache.people
      .filter(p => p.claimedAt && p.name)
      .map(p => ({
        id: `${home}:claim:${p.accountId}:${p.claimedAt}`,
        text: p.accountId === me.accountId ? "" : `${p.name} became an admin: no admin had been here for 30 days.`,
      })),
    ...me.phones.map(p => ({
      id: `${home}:${p.identityHex.slice(0, 24)}`,
      text: p.identityHex === identityHex ? "" : `New sign-in to your account${p.label ? `: ${p.label}` : ""}.`,
    })),
  ];
  const seen = load<string[] | null>(SEEN_KEY, null);
  if (!seen || !seen.some(id => id.startsWith(`${home}:`)))
    save(
      SEEN_KEY,
      now.map(x => x.id),
    );
  else {
    arrivals = now.filter(x => x.text && !seen.includes(x.id));
    if (!arrivals.length && seen.length !== now.length)
      save(
        SEEN_KEY,
        now.map(x => x.id),
      );
  }
}
export function seeArrivals() {
  const home = cache.household?.id ?? "";
  save(SEEN_KEY, [
    ...(cache.people ?? []).flatMap(p => [
      `${home}:${p.accountId}`,
      ...(p.claimedAt ? [`${home}:claim:${p.accountId}:${p.claimedAt}`] : []),
    ]),
    ...(cache.account?.phones ?? []).map(p => `${home}:${p.identityHex.slice(0, 24)}`),
  ]);
  arrivals = [];
  bump();
}

function compute() {
  const data = applyOps(
    cache,
    outbox.filter(op => !applied.has(String(op.args.changeId))),
    identityHex,
  );
  data.lists.sort((a, b) => a.position - b.position);
  data.items = fromNotes(data.items, data.recipes);
  const me = data.members.find(m => m.identityHex === identityHex) ?? null;
  return {
    ...data,
    undo: undo && undo.until > Date.now() ? undo.text : null,
    asking,
    sheets,
    me,
    confirmedAt,
    state,
    waiting: outbox.length,
    mealsFrom,
    scans: scans.all(),
    arrivals,
    thisPhone: identityHex,
    synced: !conn || upToDate(),
    iOwn: !!data.people?.find(p => p.accountId === data.account?.accountId)?.owner,
    status,
    notice,
    trouble: undecided()
      ? "Waiting to hear if you joined the other household. This needs a connection. Changes you make now may be lost."
      : trouble,
    plight,
    going: !!going,
    overError,
    restoring: !!restoring,
    cameByInvite: keeper?.me.hello?.by === "invite",
    alone: aloneHere(),
    held: plight === "no key" ? outbox.length : 0,
    others: keeper ? keeper.others.map(p => p.who) : null,
    codeComing: !!keeper?.codeComing,
    sealed: !!keeper?.me.sure,
    unready:
      keeper || !conn
        ? []
        : [...(conn.db as any).myPhoneKeys.iter()].map((p: any) => ({
            accountId: String(p.accountId),
            label: String(p.label),
            ready: !!p.box,
          })),
    welcome,
    joined: !!data.household,
  };
}

/** Everything the screens draw, re-drawn on any change. */
export function useList() {
  return useSyncExternalStore(
    l => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => {
      if (!view || view.version !== version) view = { version, data: compute() };
      return view.data;
    },
  );
}

// ---- how well changes get through (release roadmap 6): counts for the server to add up, nothing about whose or what

const STATS_KEY = "list.syncStats";
let stats: SyncStats = { ...noStats(), ...load<Partial<SyncStats>>(STATS_KEY, {}) };
let reportedAt = 0;
const madeOnline = new Map<string, number>(); // changes made with a connection: when
const keepStats = () => {
  save(STATS_KEY, stats);
};
/** Hand the counts in, at most every ten minutes; they start over once the server has them. */
async function report() {
  const some = [...stats.saves, ...stats.catchups, stats.waited, stats.refused, stats.missing, stats.reconnects].some(
    Boolean,
  );
  if (!some || !conn || state !== "online" || !cache.household || Date.now() - reportedAt < 600_000) return;
  reportedAt = Date.now();
  const sent = stats;
  stats = noStats();
  if (await direct("reportSync", sent)) {
    // not taken: they count again
    for (const k of ["saves", "catchups"] as const) stats[k] = stats[k].map((x, i) => x + sent[k][i]);
    for (const k of ["waited", "refused", "missing", "reconnects"] as const) stats[k] += sent[k];
  }
  keepStats();
}

// ---- the outbox

let gathering: string[] | null = null;
/** The IDs of the changes made in f, to follow what becomes of them. */
export function together(f: () => void): string[] {
  const ids: string[] = (gathering = []);
  try {
    f();
  } finally {
    gathering = null;
  }
  return ids;
}
const queue = (reducer: string, args: Record<string, unknown>): string => put(reducer, args).id;
/** Put a change in the outbox. kept: once it is on the phone's storage, or false when it can't be. */
function put(reducer: string, args: Record<string, unknown>): { id: string; kept: Promise<boolean> } {
  const op: Op = {
    reducer,
    args: { changeId: newId(), clientAt: stamp(), ...args },
    household: cache.household?.id,
    identity: identityHex || undefined,
  };
  outbox.push(op);
  did(reducer);
  if (state === "online") madeOnline.set(idOf(op), performance.now());
  noteDrafts(op);
  gathering?.push(idOf(op));
  const kept = keepOps([op]);
  bump();
  void send();
  return { id: idOf(op), kept };
}

const inWords = (args: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...args };
  if ("clientAt" in out) out.clientAt = BigInt(n(out.clientAt));
  return out;
};

/**
 * Send the outbox in order, one change at a time, while the connection is up and the household is known. Changes leave
 * by ID, never by position: while a send waits, the server's update may already have taken the change out
 * (applyServer).
 */
/** What an entry of the outbox is about: the IDs in it. */
function about(v: unknown, key = ""): string[] {
  return typeof v === "string"
    ? /uid$/i.test(key) && v
      ? [v]
      : []
    : Array.isArray(v)
      ? v.flatMap(x => about(x))
      : v && typeof v === "object"
        ? Object.entries(v).flatMap(([k, x]) => about(x, k))
        : [];
}
/** The next one to send. In a full household what is small still goes, or nothing could be deleted to make room. */
function nextOp(): Op | undefined {
  roomAgain();
  if (!noRoom()) return outbox[0];
  const waits = new Set<string>();
  for (const op of outbox) {
    const ids = about(op.args);
    if (!held(op) && !ids.some(x => waits.has(x))) return op;
    for (const x of ids) waits.add(x);
  }
}
async function send() {
  if (sending || (dayFull() && performance.now() < full!.until)) return;
  roomAgain();
  sending = true;
  const g = sendGen;
  let sent = false;
  try {
    while (outbox.length && conn && state === "online" && serverRead && cache.household && g === sendGen) {
      const op = nextOp();
      if (!op) {
        if (!sent || !keeper) break;
        sent = false;
        await keeper.makeRoom().catch(() => false);
        continue;
      } // what was deleted takes up room until then
      if (applied.has(String(op.args.changeId))) {
        finish([idOf(op)]);
        continue;
      }
      let failure: string | null = null;
      let timedOut = false,
        unsure = false; // unsure: not known to be refused, so it is tried again
      if (keeper)
        try {
          // Its answer is what became of it here, from the household's log: only the rules on a phone can refuse a
          // change.
          if (ADDS.test(op.reducer) && !fits(op)) throw new Error(NO_ROOM);
          const o = await keeper.send(idOf(op), op.reducer, op.args);
          failure = o.refused ?? (o.void ? "it could not be read back" : null);
        } catch (e: any) {
          failure = String(e?.message ?? e);
          unsure = true;
          timedOut = failure.startsWith("timeout");
        }
      else
        try {
          await Promise.race([
            (conn.reducers as any)[op.reducer](inWords(op.args)),
            new Promise((_, reject) =>
              setTimeout(() => {
                timedOut = true;
                reject(new Error("timeout"));
              }, SEND_TIMEOUT_MS),
            ),
          ]);
        } catch (e: any) {
          failure = String(e?.message ?? e);
        }
      if (g !== sendGen) return; // the connection was rebuilt meanwhile: the new loop sends this change again
      if (failure && (timedOut || unsure || state !== "online" || /connect|closed|socket|network/i.test(failure))) {
        // Send it again later. A phone that lost signal can keep a dead connection for a while, so a send with no
        // answer rebuilds the connection, and the new one sends what waits.
        if (timedOut) {
          console.info("[list] reconnect: a change got no answer");
          connect();
          return;
        }
        clearTimeout(retry);
        if (keeper && FULL.test(failure)) {
          const first = !noRoom();
          tooBig.add(idOf(op));
          full = { home: keeper.me.home, until: performance.now() + 3600_000, bytes: bytesNow() };
          trouble = troubleNow();
          bump();
          clearTimeout(retry);
          retry = setTimeout(() => void send(), 3601_000);
          if (first) await keeper.makeRoom().catch(() => false);
          continue;
        }
        // Asking again every few seconds would get the same answer until the day is over. It is asked again when the
        // server's day is over, and every hour until then, so no clock that is wrong makes it wait for days.
        const rest =
          keeper && DAY_FULL.test(failure)
            ? Math.min(3600_000, nextDay(keeper.serverNow()) - keeper.serverNow() + 60_000) + Math.random() * 300_000
            : 0;
        if (rest) {
          full = { home: keeper!.me.home, until: performance.now() + rest };
          trouble = troubleNow();
          bump();
        }
        retry = setTimeout(() => void send(), rest ? rest + 1000 : jitter(5000));
        break;
      }
      if (dayFull() && !failure) {
        full = null;
        trouble = troubleNow();
      }
      sent ||= noRoom() && !failure;
      confirmed();
      // The rows this change made came with its answer and may not be drawn yet: they are taken in first, or the screen
      // would show the list without the change for a moment (a moved item flashing back).
      const made = madeOnline.get(idOf(op));
      madeOnline.delete(idOf(op));
      if (failure) stats.refused++;
      else if (made === undefined) stats.waited++;
      else stats.saves[stepOf(performance.now() - made)]++;
      if (!failure && changePending) applyServer();
      // saved, it says, and not among what it shows
      if (!failure && serverRead && !applied.has(idOf(op))) stats.missing++;
      keepStats();
      finish([idOf(op)], !!failure);
      if (keeper && !failure && /Meal$/.test(op.reducer)) handInPlan(keeper, true).catch(events.broke);
      outcome.set(String(op.args.changeId), failure ? "failed" : "ok");
      if (failure) scans.refused(op, failure);
      if (failure) notice = `Not saved: ${failure}`;
      bump();
    }
  } finally {
    if (g === sendGen) sending = false;
  }
}

// ---- the connection

/** Meals are kept from this day on: four weeks back, further once someone pages there. */
const dayBefore = (day: string | null, days: number) => {
  const d = day ? new Date(`${day}T12:00`) : new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
let mealsFrom = dayBefore(null, 35);
let mealsComing = "";
/**
 * Paging to a week before mealsFrom: ask for it and eight weeks more. A new connection asks for everything seen so far.
 */
export function showMeals(day: string) {
  if (day < mealsFrom && keeper) {
    mealsFrom = day;
    bump();
    return;
  } // encrypted: they are all here
  if (day >= mealsFrom || mealsComing || !conn || !subscribed || state !== "online") return;
  const from = (mealsComing = dayBefore(day, 56)),
    c = conn;
  const over = () => {
    if (mealsComing === from) mealsComing = "";
  };
  c.subscriptionBuilder()
    .onApplied(() => {
      over();
      if (c === conn) {
        mealsFrom = from;
        serverChanged();
      }
    })
    .onError(over)
    .subscribe([`SELECT * FROM my_meals WHERE day >= '${from}' AND day < '${mealsFrom}'`]);
}

/**
 * The app says it is offline only once an attempt to connect has failed. Phones drop connections in the background and
 * often fail the first try as they wake, so for PATIENCE_MS after a loss a failure only leads to the next try; a phone
 * that says itself it has no network is believed at the first. Until then the state is "connecting", which shows on the
 * dot alone. An attempt with no answer in SEND_TIMEOUT_MS has failed too.
 */
const PATIENCE_MS = 4000;
let lostAt = Date.now(),
  failures = 0,
  tryTimer: ReturnType<typeof setTimeout> | undefined;
function attemptFailed() {
  if (state === "online") return;
  failures++;
  if (state !== "offline" && (navigator.onLine === false || Date.now() - lostAt >= PATIENCE_MS)) state = "offline";
  bump();
}
/** From a loss, or from a new attempt once offline: with no connection by the end of this, trying has failed. */
function startClock() {
  clearTimeout(tryTimer);
  tryTimer = setTimeout(() => {
    tryTimer = undefined;
    attemptFailed();
  }, SEND_TIMEOUT_MS);
}
const stopClock = () => {
  clearTimeout(tryTimer);
  tryTimer = undefined;
};
/**
 * Connected, or the next attempt's failure: what a button that needs the server waits for before it says there is no
 * connection.
 */
async function reached(): Promise<boolean> {
  if (conn && state === "online") return true;
  const before = failures,
    end = Date.now() + 2 * SEND_TIMEOUT_MS;
  if (state === "offline") retryIfDown(1000, "asked for");
  while (Date.now() < end) {
    if (conn && state === "online") return true;
    if (state === "offline" && failures > before) return false;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
}

let generation = 0; // a newer connection makes an older one's late callbacks stale
let lastTry = 0;
let everOnline = false;

let demo: ReturnType<typeof demoServer> | null = null;
/** The household at /demo (demo-apart.ts): started and filled in this page, anew each time. */
export async function openDemo() {
  keeperRead = true;
  start();
  const e = await createHousehold("Alex");
  if (e) throw new Error(e);
  welcome = false;
  fill({ addItem, addList, addStore, setStorePrice, putOffer, putRecipe, putMeal }, cache.lists[0]!.uid);
  for (const end = Date.now() + 15_000; outbox.length && Date.now() < end;) await new Promise(r => setTimeout(r, 30));
}
/**
 * Build a connection. The SDK reconnects a dropped one by itself, but not one that never connected, so the watchdog in
 * start() builds a fresh one whenever the phone has been without a connection for a while.
 */
function connect() {
  const gen = ++generation,
    live = () => gen === generation;
  const old = conn;
  conn = null;
  subscribed = false;
  serverRead = false;
  mealsComing = "";
  keeper?.detach();
  sendGen++;
  sending = false;
  if (old)
    try {
      old.disconnect();
    } catch {
      /* already closed */
    }
  if (DEMO) {
    demo ??= demoServer(() => {
      confirmed();
      if (keeper) void keeper.sync();
      serverChanged();
    });
    conn = demo.conn as unknown as DbConnection;
    identityHex = demo.who;
    subscribed = true;
    state = "online";
    stopClock();
    serverChanged();
    return;
  }
  let token: string | undefined;
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    /* none */
  }
  lastTry = Date.now();
  if (state === "online") lostAt = lastTry;
  if (state !== "offline") {
    state = "connecting";
    bump();
  }
  if (state === "offline" || !tryTimer) startClock(); // a retry during the first seconds does not start them over
  conn = DbConnection.builder()
    .withUri(URI)
    .withDatabaseName(DB)
    .withToken(token)
    .withAutomaticReconnect({ maxDelayMs: 10000 })
    .onConnect((c: DbConnection, identity: any, tok: string) => {
      if (!live()) return;
      identityHex = identity.toHexString();
      try {
        localStorage.setItem(TOKEN_KEY, tok);
      } catch {
        /* this visit only */
      }
      const db = c.db as any;
      const changed = () => {
        if (live()) {
          if (subscribed) {
            confirmed();
            if (keeper) void keeper.sync();
          }
          serverChanged();
        }
      };
      for (const t of [...TABLES, "myMeals"]) {
        db[t].onInsert(changed);
        db[t].onDelete(changed);
        db[t].onUpdate?.(changed);
      }
      c.subscriptionBuilder()
        .onApplied(() => {
          if (!live()) return;
          subscribed = true;
          state = "online";
          stopClock();
          confirmed();
          stats.catchups[stepOf(Date.now() - lastTry)]++;
          if (everOnline) stats.reconnects++;
          everOnline = true;
          keepStats();
          if (sealedOn(c)) keeper!.attach(wire());
          serverChanged();
          void send();
        })
        .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`).concat(`SELECT * FROM my_meals WHERE day >= '${mealsFrom}'`));
    })
    // The SDK's own reconnect is followed by a fresh connection and subscription, so "online" always means the list was
    // reloaded.
    .onAutomaticReconnect(() => {
      if (live()) {
        console.info("[list] reconnect: after the SDK's reconnect");
        connect();
      }
    })
    .onDisconnect(() => {
      if (live()) {
        if (state === "online") {
          lostAt = Date.now();
          state = "connecting";
          startClock();
        }
        bump();
      }
    }) // the SDK tries again in about a second
    .onConnectError(() => {
      if (!live()) return;
      attemptFailed();
      // The SDK retries only a connection that was once up. A fresh one that failed is tried again here, every 2
      // seconds.
      setTimeout(() => {
        if (live()) retryIfDown(1500, "after a failed connect");
      }, jitter(2000));
    })
    .build();
}

/** Without a connection: try again now if the last try was a while ago. */
function retryIfDown(minGapMs: number, why = "") {
  if (state !== "online" && Date.now() - lastTry > minGapMs) {
    console.info(`[list] reconnect: ${why}, state ${state}`);
    connect();
  }
}

/**
 * Prove the connection still answers: a phone back from the background, or one idle a while, can hold a socket that
 * looks open and carries nothing. No answer in 8 seconds rebuilds the connection, which reloads the list.
 */
let pinging = false;
async function ping(why: string) {
  if (pinging || !conn || state !== "online" || !cache.household) return; // in no household there is nothing to check
  pinging = true;
  const c = conn;
  try {
    await Promise.race([
      (c.reducers as any).ping({}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS)),
    ]);
    if (c === conn) {
      if (keeper) void keeper.sync();
      confirmed();
      bump();
    }
  } catch (e: any) {
    if (c === conn) {
      console.info(`[list] reconnect: no answer to a check (${why}): ${e?.message ?? e}`);
      connect();
    }
  } finally {
    pinging = false;
  }
}

/**
 * Prove the list is current, for Done shopping: the server answers a check, and then every change waiting on this phone
 * is saved (up to 8 seconds). The server sends its updates in order, so once the check is answered, everything others
 * saved before it is already on this phone.
 */
export async function verify(again = false): Promise<{ reached: boolean; saved: boolean }> {
  const left = () => outbox.filter(o => !applied.has(String(o.args.changeId))).length,
    no = () => ({ reached: false, saved: left() === 0 });
  // Offline is only said after a failed attempt, so it is an answer already; Retry asks for a new one.
  if (state === "offline" && !again) {
    retryIfDown(1000, "checkout check");
    return no();
  }
  if (!(await reached())) return no();
  let c = conn!;
  try {
    await Promise.race([
      (c.reducers as any).ping({}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS / 2)),
    ]);
  } catch {
    if (c === conn) {
      console.info("[list] reconnect: no answer to the checkout check");
      connect();
    }
  }
  // The connection was dead and is rebuilt: a new one starts by loading the list, which proves as much.
  if (c !== conn || state !== "online") {
    if (!(await reached())) return no();
    c = conn!;
  }
  void send();
  const end = Date.now() + 8000,
    behind = () => !upToDate();
  while ((left() || behind()) && Date.now() < end && c === conn && state === "online")
    await new Promise(r => setTimeout(r, 200));
  if (behind()) {
    bump();
    return no();
  }
  confirmed();
  bump();
  return { reached: true, saved: left() === 0 };
}

/** "just now", "4 minutes ago", "2 hours ago", "yesterday". */
export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, now - at) / 1000;
  if (!at) return "never";
  if (s < 60) return "just now";
  if (s < 3600) {
    const m = Math.floor(s / 60);
    return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  }
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  }
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
let hiddenAt = 0;

export function start() {
  const turn = behindTurn;
  startBack();
  void behindStore
    .tidy()
    .then(() => behindStore.home())
    .then(h => {
      if (turn === behindTurn && h !== behindIs && !going) {
        behindIs = h;
        bump();
      }
    });
  if (conn) return;
  connect();
  setInterval(() => {
    if (document.visibilityState === "visible") void ping("every minute");
    void report();
  }, jitter(60000));
  try {
    (navigator as any).storage?.persist?.();
  } catch {
    /* not offered */
  }
  scans.start();
  setInterval(() => retryIfDown(10000, "watchdog"), 5000);
  // Signal back, or the app brought to the front: try at once.
  addEventListener("online", () => {
    retryIfDown(0, "online event");
    void send();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      if (saveTimer) saveCopy();
      void keeper?.keepCopy();
      return;
    }
    // Attempts that failed while the app was away say nothing about now.
    if (state !== "online" && hiddenAt && Date.now() - hiddenAt > 3000) {
      lostAt = Date.now();
      state = "connecting";
      startClock();
      bump();
    }
    retryIfDown(1000, "visible");
    // Back from a store's page that was opened from the list: ask what it costs there.
    if (opened && Date.now() - opened.at > 1500 && Date.now() - opened.at < 30 * 60_000) {
      asking = opened;
      bump();
    }
    opened = null;
    if (hiddenAt && Date.now() - hiddenAt > 15000) void ping("back in front");
  });
}

// ---- what the screens call

/** The household's join code, or the code from a join link. */
const INVITE_KEY = "list.invite";
/**
 * An invite's code comes after #, which no server sees. It leaves the address at once, as an installed app's address
 * goes to Google on Android. (The browser has written the link into its history by then; it works for a day at most.)
 * On an iPhone it stays until the app is installed, as the address is how it gets into that app, which has storage of
 * its own.
 */
export function takeInvite(keep: boolean) {
  const code = /^\/join\/?$/.test(location.pathname) ? codeFrom(`/join${location.hash}`) : "";
  if (!isSecret(code, "invite")) return;
  if (keep) return;
  if (code !== load("list.dead", ""))
    save(INVITE_KEY, { code, at: Date.now() }); // also where there is a household: it may turn out to be gone
  // Noted as ended, and opened again: an invite can work again after a new key (keeper.ts, offer). The server is asked
  // once the app is connected.
  else
    void inviteFrom(code).then(x => {
      if (x && !x.here && load("list.dead", "") === code) {
        save("list.dead", "");
        save(INVITE_KEY, { code, at: Date.now() });
        bump();
      }
    });
  history.replaceState(history.state, "", "/");
}
/** An invite that has ended is not offered again: an installed iPhone app has it in its address for good. */
function deadInvite(code: string) {
  save("list.dead", code);
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* none */
  }
}
const keptInvite = () => {
  const i = load<{ code: string; at: number } | null>(INVITE_KEY, null);
  return i && Date.now() - i.at < 24 * 3600_000 && isSecret(i.code, "invite") ? i.code : "";
};
export const joinFromLink = () => {
  const code = /^\/join\/?$/.test(location.pathname) ? codeFrom(`/join${location.hash}`) : "";
  if (isSecret(code, "invite") && code !== load("list.dead", "")) return code;
  const kept = keptInvite();
  if (kept) return kept;
  const m = location.pathname.match(/^\/join\/([A-Za-z0-9]+)/) || location.search.match(/[?&]join=([A-Za-z0-9]+)/);
  return m ? m[1].toUpperCase() : "";
};
/** An invite's link, without its code: it was lost on the way. */
export const codeLost = () => /^\/join\/?$/.test(location.pathname) && !joinFromLink();
/** Where an invite's code goes: in the link, after #. A household not encrypted yet has the older kind. */
export const joinLink = (code: string) =>
  isSecret(code, "invite") ? `${location.origin}/join#${cleanSecret(code)}` : `${location.origin}/join/${code}`;

export const currentListUid = () => {
  try {
    return localStorage.getItem(LIST_KEY) ?? "";
  } catch {
    return "";
  }
};
export const setCurrentList = (uid: string) => {
  try {
    localStorage.setItem(LIST_KEY, uid);
  } catch {
    /* this visit */
  }
  bump();
};
export const clearNotice = () => {
  notice = "";
  bump();
};

/** Joining and starting a household need the connection, since they decide which rows this phone may see. */
const direct = async (reducer: string, args: Record<string, unknown>) => {
  if (!(await reached()) || !conn) return "No connection.";
  try {
    await (conn.reducers as any)[reducer](args);
    return "";
  } catch (e: any) {
    return String(e?.message ?? e);
  }
};
/** Starting or joining an encrypted household: '' once it is here. */
async function settled(
  f: () => Promise<Keeper>,
  want?: { by: "start" | "invite" | "recovery" | "device"; code?: string },
): Promise<string> {
  if (!(await reached()) || !conn) return "No connection.";
  settling++;
  try {
    // The recovery code is the next step (a lost phone must not mean lost lists). Set before the household is here, so
    // the list does not flash by. Not for someone who has one: it goes on working. One that has begun, and was held up
    // (a wrong clock, a lost connection), goes on instead of beginning again. Another one is not that one: then it is
    // over, and the server forgets it first.
    const held = keeper?.me.hello,
      on = !!held && !!conn && sealedOn(conn),
      begun = on && held.by === want?.by && (held.code ?? "") === (want?.code ?? "");
    if (on && !begun)
      await wire().call("leaveSealed", {
        home: keeper!.me.home,
        id: newId(),
        rules: 0,
        epoch: 0,
        box: new Uint8Array(0),
      });
    // Another device of someone's who has a code already, or will be told on the list that there is none.
    if (!begun) keeper?.end();
    welcome = want?.by !== "device" && want?.by !== "recovery";
    const e = await arrived(begun ? keeper! : await f());
    if (e) welcome = false;
    else
      try {
        localStorage.removeItem(INVITE_KEY);
      } catch {
        /* none */
      }
    return e;
  } catch (e: any) {
    const m = String(e?.message ?? e);
    // The server may have taken it, and only the answer is lost. A new connection tells: then the household is there
    // (adopt).
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to a call");
      connect();
      return "The server isn't responding. Try again.";
    }
    welcome = false;
    return `${m[0]?.toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}`;
  } finally {
    settling--;
    serverChanged();
  }
}
/** Just started or joined: a recovery code comes first. */
let welcome = false;
export function passWelcome() {
  welcome = false;
  bump();
}
/** For the tests of moving over: a household in words, as they all were before 2026-12-23. */
const readableStart =
  import.meta.env.VITE_READABLE === "1" ||
  (import.meta.env.DEV && new URLSearchParams(location.search).has("readable"));
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A 12-character join code from the phone's secure random source (32 characters, so each byte maps evenly). */
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => CODE_ALPHABET[b % 32]).join("");
export const createHousehold = async (memberName: string) => {
  // A new household is encrypted from its first change on.
  if (!readableStart)
    return settled(
      async () => {
        const here = DEMO ? HOME_REGION : phoneRegion();
        return Keeper.start(wire(), homeStore, events, {
          name: memberName,
          label: phoneKind(),
          home: "Home",
          listUid: newId(),
          currency: here.currency,
          measures: here.measures,
        });
      },
      { by: "start" },
    );
  const e = await direct("createHousehold", { householdName: "Home", memberName, listUid: newId(), code: newCode() }),
    here = phoneRegion();
  if (!e && (here.currency !== "USD" || here.measures !== "us")) void setRegion(here);
  return e;
};
/**
 * All that leaves this phone of a code from before encryption. A code is never sent as it was typed: one short of a
 * group, or in the wrong box, may be a code that opens an encrypted household, and the server could try out what is
 * missing.
 */
const sha256 = async (code: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)))]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
/** A join code as typed or read aloud: dashes, spaces and lower case are all fine. */
export const cleanCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** What someone typed or pasted into the code box: a code, a code with dashes, or the whole join link. */
export const codeFrom = (text: string) => {
  const link = text.match(/\/join\/([A-Za-z0-9-]+)/) || text.match(/[?&]join=([A-Za-z0-9-]+)/);
  const invite = text.match(/\/join#([A-Za-z0-9-]+)/);
  return cleanCode(invite ? invite[1] : link ? link[1] : text).slice(0, INVITE);
};
/** Is it all there? An invite has 20 characters; a household not encrypted yet has 12. */
export const wholeCode = (code: string) => [12, INVITE].includes(cleanCode(code).length);
/** A join code in groups of four, easier to read aloud and type: NAHT-P3KV-E668. */
export const showCode = (code: string) => cleanCode(code).replace(/(.{4})(?=.)/g, "$1-");
/**
 * Into a household in words, by the person's own doing: what this phone held of an encrypted one it is no longer in
 * goes first.
 */
async function fresh() {
  if (keeper && !cache.household) await clearHousehold();
}
/** With whatever code is in the box: also one from another device, where the screen has not found out yet. */
export async function joinHousehold(code: string, memberName: string): Promise<string> {
  if (isSecret(code, "invite")) {
    if (!(await reached())) return "No connection.";
    try {
      if ((await Keeper.peek(wire(), cleanSecret(code)))?.use === "device") return signInWith(code);
    } catch {
      return "No connection.";
    }
  }
  return joinAs(code, memberName);
}
const joinAs = (code: string, memberName: string) =>
  isSecret(code, "invite")
    ? settled(
        () => Keeper.join(wire(), homeStore, events, { code: cleanSecret(code), name: memberName, label: phoneKind() }),
        { by: "invite", code: cleanSecret(code) },
      ).then(e => {
        if (/ended|expired/.test(e)) deadInvite(cleanSecret(code));
        return e;
      })
    : fresh().then(async () => direct("joinBy", { hash: await sha256(cleanCode(code)), memberName }));
/** Sign this device in with a code from another one of the person's. */
export const signInWith = (code: string) =>
  settled(() => Keeper.link(wire(), homeStore, events, { code: cleanSecret(code), label: phoneKind() }), {
    by: "device",
    code: cleanSecret(code),
  }).then(e => {
    if (/ended|expired/.test(e)) deadInvite(cleanSecret(code));
    return e;
  });
/** A code for another device of this person's: ten minutes, once. Or what went wrong. */
// the one made last, for as long as it works: closing the sheet does not end it
let deviceMade: { code: string; sign: string; until: number; used?: boolean } | null = null;
export async function deviceCode(): Promise<string> {
  return sealedCall(async k => {
    deviceMade = { ...(await k.device()), until: Date.now() + DEVICE_MS };
  });
} // by this phone's clock, wrong or not
/** The code made last, and what has become of it. Once used it stays so, also when a new key has cleared it away. */
export function deviceCodeNow() {
  if (!deviceMade || !keeper) return null;
  if (!deviceMade.used && keeper.deviceCode(deviceMade.sign) === "used") deviceMade.used = true;
  return {
    ...deviceMade,
    state: deviceMade.used
      ? ("used" as const)
      : deviceMade.until < Date.now()
        ? ("ended" as const)
        : keeper.deviceCode(deviceMade.sign),
  };
}
/** What became of it has been said. */
export const passDeviceCode = () => {
  if (deviceMade && deviceCodeNow()?.state !== "open") deviceMade = null;
};
export const endDeviceCode = async () => {
  const e = await sealedCall(k => k.noDevice());
  if (!e) {
    deviceMade = null;
    bump();
  }
  return e;
};
/** This phone was signing in with a code from another device, and did not get in. */
export const cameByDevice = () => keeper?.me.hello?.by === "device";
/** This device alone: the person's others stay as they are. */
export const signOutHere = async () => {
  if (!keeper) return "No connection.";
  if (!(await reached()) || !keeper) return "No connection.";
  leaving = true;
  save(LEAVING_KEY, keeper.me.home);
  try {
    await keeper.signOut();
    leaving = false;
    await clearHousehold();
    return "";
  } catch (e: any) {
    const m = String(e?.message ?? e);
    leaving = false;
    // It may have gone through, and only the answer is lost: then the server's lists say so once the connection is
    // back.
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to signing out");
      connect();
      return "The server isn't responding. This device will sign out when the connection is restored.";
    }
    save(LEAVING_KEY, "");
    return /^(no connection|not up to date)/.test(m) ? "No connection." : `${m[0]?.toUpperCase()}${m.slice(1)}.`;
  }
};
/** What a code is for and whose it is, before it is used: an invite, or a code from another device. null: neither. */
export async function inviteFrom(code: string) {
  if (!isSecret(code, "invite") || !(await reached())) return null;
  try {
    const x = await Keeper.peek(wire(), cleanSecret(code));
    return x && { ...x, here: !!keeper && x.pub === keeper.me.home };
  } catch {
    return null;
  }
}
/** The invite that was opened is not wanted, or no use here. */
export const dropInvite = () => {
  overError = "";
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* none */
  }
  if (location.pathname !== "/") history.replaceState(history.state, "", "/");
  bump();
};
/**
 * Go over from this household to the one the opened invite is for. The server does both in one step, so there is no
 * moment with neither. alone: nobody else is here, and this one ends; its copy stays on this device until the other has
 * let it in. '' or an error.
 */
export const leaveForInvite = (
  alone: boolean,
  /** Also when no copy can be kept. */ anyway = false,
): Promise<string> => {
  overError = "";
  return (going ??= leaveNow(alone, anyway)
    .catch(e => {
      events.broke(e);
      return "Something went wrong. Nothing has changed here.";
    })
    .then(e => (overError = e))
    .finally(() => {
      going = null;
      bump();
    }));
};
/** Why it did not happen, until it is read: the question is drawn anew after the try. */
let overError = "";
/** On its way from one household to another: nothing else may start meanwhile, and the list is not shown. */
let going: Promise<string> | null = null;
export const NO_COPY =
  "This device can't keep a copy of your household. If the other one doesn't let you in, yours can't be restored. Join anyway?";
async function leaveNow(alone: boolean, anyway: boolean): Promise<string> {
  const code = cleanSecret(joinFromLink());
  bump();
  if (!(await reached()) || !keeper) return "No connection.";
  if (!code || !(await inviteFrom(code)))
    return state === "online"
      ? "This invite has expired. Ask for a new one. Nothing has changed here."
      : "No connection.";
  const end = Date.now() + 8000;
  while (outbox.length && !isFull() && Date.now() < end) await new Promise(r => setTimeout(r, 100));
  if (outbox.length)
    return noRoom()
      ? "Some changes haven't synced, because your household has no storage left."
      : dayFull()
        ? "Some changes haven't synced, because your household reached today's sync limit. Try again tomorrow."
        : "Some changes haven't synced yet. Try again in a moment.";
  if (!keeper) return "No connection.";
  const old = keeper,
    name = compute().me?.name || "Me";
  settling++;
  try {
    // One copy at a time: the one there is may be the last of another household.
    if (alone && behindHome() && behindHome() !== old.me.home)
      return "Your previous household is still on this device. Restore or delete it first.";
    if (alone && !(await keepBehind(old)) && !anyway) return NO_COPY;
    try {
      await old.switchTo({ code, name, label: phoneKind() }, alone);
    } catch (e: any) {
      const m = String(e?.message ?? e);
      // It may have gone through. Both households' keys and the copy stay, and the server's lists tell, on a new
      // connection (applyServer).
      if (e instanceof Undecided) {
        console.info("[list] reconnect: no answer to going over");
        connect();
        return "";
      }
      if (alone) await dropBehind();
      return /^(no connection|not up to date|not connected)/i.test(m)
        ? "No connection."
        : `${m[0]?.toUpperCase()}${m.slice(1)}. Nothing has changed here.`;
    }
    before = name;
    const e = await goOver(old);
    if (/expired/.test(e)) deadInvite(code);
    return e;
  } finally {
    settling--;
    serverChanged();
  }
}
/** The server has this device in the other household. */
async function goOver(old: Keeper): Promise<string> {
  const to = old.me.next;
  if (!to) return "Something went wrong. Try again.";
  // Only a copy of the household being left goes once the other one lets this device in. One of an earlier household
  // stays, and is offered.
  const ours = !!behindHome() && behindHome() === old.me.home;
  if (ours) {
    behindFor = to.home;
    save(BEHIND_FOR, to.home);
  }
  const lost = outbox.length;
  await clearHousehold(false, false, true);
  welcome = true;
  const e = await arrived(await Keeper.goOver(homeStore, events, old));
  if (e) welcome = false;
  else {
    if (ours) void dropBehind();
    try {
      localStorage.removeItem(INVITE_KEY);
    } catch {
      /* none */
    }
  } // let in: what was left behind is not needed any more
  if (lost)
    notice = `${lost === 1 ? "A change" : `${lost} changes`} made in your previous household couldn't be saved.`;
  return e;
}
/** It was on its way when the answer was lost, or the app was closed, and the server says that it is there. */
function goOn(old: Keeper) {
  if (going) return;
  settling++;
  going = goOver(old)
    .catch(e => {
      events.broke(e);
      return "Something went wrong. Try again.";
    })
    .finally(() => {
      going = null;
      settling--;
      serverChanged();
      bump();
    });
  bump();
}
export const isGoing = () => !!going;
/** Asked for, and no word yet of whether it happened. */
const undecided = () => !going && !!keeper?.me.next?.open;
/** The household that was left for another is still on this device: the other one has not let it in. */
export const leftBehind = () => !going && !!behindHome() && behindHome() !== keeper?.me.home;
/** Back to it, as a new household with everything in it: on the server it ended when it was left. '' or an error. */
export const restorePrevious = (): Promise<string> =>
  (restoring ??= bringBack().finally(() => {
    restoring = null;
    bump();
  }));
let restoring: Promise<string> | null = null;
async function bringBack(): Promise<string> {
  bump();
  if (!(await reached()) || !conn) return "No connection.";
  let old: Keeper | null;
  try {
    old = await Keeper.load(behindStore, events);
  } catch {
    return NO_STORAGE;
  }
  if (!old?.home.phones().length) return "There's nothing to restore.";
  // Out of the one this device is in now. Where others are in it and it is one of them, they are told, as with any
  // leaving.
  if (keeper?.standing === "current" && !aloneHere() && (cache.people?.length ?? 0) > 1) {
    const e = await leaveHousehold();
    if (e) return e;
  } else if (sealedRow(conn)) {
    const e = await direct("leaveSealed", {
      home: sealedRow(conn).pub,
      id: newId(),
      rules: 0,
      epoch: 0,
      box: new Uint8Array(0),
    });
    if (e) return e;
  }
  await clearHousehold(false, false, false, true);
  // Whole, in the place of what was there, before the server hears of it: whatever comes between, it is in both places
  // until it is done.
  try {
    await old.keepIn(homeStore);
  } catch {
    return NO_STORAGE;
  }
  const name = old.home.people().find(p => p.account === old!.account)?.name || "Me",
    here = await Keeper.load(homeStore, events),
    e = here
      ? await settled(() => Keeper.again(wire(), homeStore, events, here, { name, label: phoneKind() }))
      : "There's nothing to restore.";
  if (!e) await dropBehind();
  return e;
}
export const discardPrevious = async () => {
  await dropBehind();
  bump();
};
let before = "";
/** The name this person had in the household they just left. */
export const nameBefore = () => before;
export const renameMe = (memberName: string) =>
  keeper ? sealedCall(k => k.tell("namePerson", { name: memberName }), true) : direct("renameMember", { memberName });
/** Remove a phone; the household gets a new code in the same step, so the removed phone cannot join again. */
export const removePhone = (identityHex: string) =>
  keeper
    ? sealedCall(k => k.rekey([], [identityHex]))
    : direct("removeMemberNewCode", { identityHex, newCode: newCode() });
export const removePerson = (accountId: string) =>
  keeper
    ? sealedCall(k => k.rekey([accountId]))
    : direct("removePerson", { accountId: BigInt(accountId), newCode: newCode() });
/** Delete this person's recovery code. */
export const deleteRecovery = () => (keeper ? sealedCall(k => k.noRecovery()) : direct("deleteRecovery", {}));
export const setOwner = (accountId: string, owner: boolean) =>
  direct("setOwner", { accountId: BigInt(accountId), owner });
/** Off: with an encrypted household, a new key goes with it, or whoever kept the code could still read along. */
export const setJoining = (on: boolean) => (keeper && !on ? sealedCall(k => k.rekey()) : direct("setJoining", { on }));
/** To whoever runs the app: the words, this person's name, the app's version and the kind of phone. */
const signedBy = () => (keeper ? `\n\nFrom ${compute().me?.name ?? ""}` : "");
/** An address for a reply goes at the end of the words, so it is kept and deleted with them. */
const replyTo = (email: string) => (email ? `\n\nReply to ${email}` : "");
export const EMAIL_MAX = 200;
/** How long it may be: the server takes 2000 characters, the name and the address that go with it included. */
export const feedbackMax = () => 2000 - signedBy().length - replyTo("x".repeat(EMAIL_MAX)).length;
export const sendFeedback = (text: string, email = "") =>
  direct("sendFeedback", {
    text: text.trim() + signedBy() + replyTo(email),
    version: __APP_COMMIT__,
    phone: phoneKind(),
  });
export const leaveHousehold = async () => {
  if (!conn || !sealedRow(conn)) return direct("leaveHousehold", {});
  // Without a key there is nothing to sign with: the server lets this phone go, and only this one, while its person has
  // another. For the very last phone that ends the household, so it is only for a phone that has no key, never for one
  // that is just behind.
  if (keeper) {
    leaving = true;
    save(LEAVING_KEY, keeper.me.home);
  }
  const e =
    keeper && !["no key", "out"].includes(keeper.standing)
      ? await sealedCall(k => k.leave())
      : await direct("leaveSealed", {
          home: sealedRow(conn).pub,
          id: newId(),
          rules: 0,
          epoch: 0,
          box: new Uint8Array(0),
        });
  leaving = false;
  if (!e) await clearHousehold(false, !keeper || plight === "no key");
  else if (e !== "No connection.") save(LEAVING_KEY, ""); // refused; with no answer, the server's lists will tell
  return e;
};
/** This phone is the household's only one, as far as the server knows. */
function aloneHere() {
  const db = conn && subscribed ? (conn.db as any) : null;
  return !!db && [...db.myPeople.iter()].length <= 1 && [...db.myDevices.iter()].length <= 1;
}
/** Taken out, and seen: what this phone holds of the household goes. */
export const forgetHousehold = async () => {
  if (await movedOn()) return;
  await clearHousehold();
};
/**
 * Another tab has put another household in the storage they share since: then that is this one's now, and nothing of it
 * is touched.
 */
async function movedOn(): Promise<boolean> {
  const held = await homeStore.load().catch(() => null);
  if (!held || !keeper || held.me.home === keeper.me.home) return false;
  keeper.end();
  keeper = null;
  plight = "";
  serverChanged();
  return true;
}
/**
 * The server lost the household, and this phone has it: a new one there, with everything in it. The others are invited
 * again.
 */
export const putHouseholdBack = async () => {
  const old = keeper;
  if (!old) return "There's nothing to restore.";
  if (await movedOn()) return "";
  const was = cache.household?.id;
  if (was) save(BEFORE_KEY, was);
  const me = old.home.people().find(p => p.account === old.account)?.name || "Me";
  return settled(() => Keeper.again(wire(), homeStore, events, old, { name: me, label: phoneKind() }));
};
/** When no admin has been here for 30 days, anyone can become one. */
export const claimAdmin = () => direct("claimAdmin", {});
export const deleteHousehold = () => direct("deleteHousehold", {});
export const keepHousehold = () => direct("keepHousehold", {});
/** Sign this phone in with a recovery code. It goes on working (Keeper.renew). */
export const recover = async (code: string) => {
  const e = isSecret(code, "recovery")
    ? await settled(
        () => {
          trouble = "";
          return Keeper.recover(wire(), homeStore, events, { code: cleanSecret(code), label: phoneKind() });
        },
        { by: "recovery", code: cleanSecret(code) },
      )
    : await fresh().then(async () => direct("recoverBy", { hash: await sha256(cleanCode(code)), label: phoneKind() }));
  if (!e)
    try {
      localStorage.removeItem("list.hint.recovery");
    } catch {
      /* none */
    }
  return e;
};
/** A recovery code has 24 characters; one from before the household was encrypted, 20. */
export const wholeRecovery = (code: string) => [20, RECOVERY].includes(cleanCode(code).length);
/** A code to show; it does nothing until saveRecovery. */
export const newRecovery = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(keeper ? RECOVERY : 20)), b => CODE_ALPHABET[b % 32]).join("");
/**
 * The person has the code: from here on it works, and the one before does not. The server gets nothing that opens
 * anything. '' or an error.
 */
export async function saveRecovery(code: string): Promise<string> {
  if (keeper) return sealedCall(k => k.recovery(code));
  const hash = await sha256(code);
  return direct("setRecovery", { hash });
}
/**
 * Encrypt a household that is still in words (docs, "Moving a household over"). Everything the screens show is compared
 * before the server lets go of a row. '' or what went wrong; then all is as it was.
 */
export async function encryptHousehold(progress: (share: number) => void): Promise<string> {
  if (!(await reached()) || !conn || !cache.household || keeper) return "No connection.";
  const end = Date.now() + 8000;
  while (outbox.length && Date.now() < end) await new Promise(r => setTimeout(r, 200));
  if (outbox.length) return "Some changes haven't synced yet. Try again in a moment.";
  for (let i = 0; i < 50 && !keysThere(); i++) {
    registeredAt = 0;
    registerKeys();
    await new Promise(r => setTimeout(r, 200));
  }
  if (!keysThere() || !conn) return "This device isn't ready yet. Close and reopen the app, then try again.";
  const c = conn,
    db = c.db as any,
    before = c.db as unknown as Rows,
    loose = new Set(["householdId", "hk", "id"]),
    plain = (r: any) =>
      JSON.stringify(
        Object.keys(r)
          .filter(k => !loose.has(k))
          .sort()
          .map(k => [k, typeof r[k] === "bigint" ? String(r[k]) : r[k]]),
      ),
    all = (rows: Iterable<any>) => [...rows].map(plain).sort().join("\n");
  settling++;
  try {
    const k = await Keeper.move(wire(), homeStore, events, {
      keys: phoneKeys(`list:${DB}`),
      number: cache.household.id!,
      name: cache.household.name,
      calendar: cache.calendar ?? "",
      progress,
      people: (cache.people ?? []).map(p => ({ account: p.accountId, name: p.name })),
      phones: [...db.myPhoneKeys.iter()]
        .filter((p: any) => p.box)
        .map((p: any) => ({ who: p.who, account: String(p.accountId), box: p.box, sign: p.sign, label: p.label })),
      alike: home =>
        WORDS.filter(
          w =>
            w !== "Recipes" &&
            w !== "Meals" &&
            w !== "Prices" &&
            all(before[`my${w}`]!.iter()) !== all(home.view(viewOf(w))),
        ).join(", "),
    });
    return await arrived(k);
  } catch (e: any) {
    const m = String(e?.message ?? e);
    events.broke(e);
    return /connect|closed|socket/i.test(m) ? "No connection." : `${m[0]?.toUpperCase()}${m.slice(1)}.`;
  } finally {
    settling--;
    serverChanged();
  }
}
/** A join code for the next 24 hours: links and codes given out before stop working. */
export const changeCode = () =>
  keeper
    ? sealedCall(async k => {
        if (k.home.invite()) await k.rekey();
        await k.invite();
      })
    : direct("newCode", { newCode: newCode() });

export const addItem = (listUid: string, name: string, qty: number, note: string, unit = "") => {
  const itemUid = newId();
  queue("addItemWithUnit", { listUid, itemUid, name, qty, note, unit });
  return itemUid;
};
export const setUnit = (itemUid: string, unit: string) => queue("setUnit", { itemUid, unit });
export const checkItem = (itemUid: string, checked: boolean, storeUid = "") =>
  queue("checkItemAt", { itemUid, checked, storeUid });
/** The recipes items are on the list for, several items in one change. */
export function linkRecipes(links: { itemUid: string; recipes: ForRecipe[] }[]) {
  const all = links.flatMap(l =>
    l.recipes.map(r => ({ itemUid: l.itemUid, recipeUid: r.uid, name: r.name, line: r.line })),
  );
  if (all.length) queue("linkRecipes", { links: all });
}
/** Change an item's name, quantity or note; fields is which of them changed (1 name, 2 quantity, 4 note). */
export const editItem = (itemUid: string, name: string, qty: number, note: string, fields: number) => {
  // Recipes only the old note named are linked now, as the new note doesn't.
  if (fields & 4)
    linkRecipes([
      {
        itemUid,
        recipes:
          compute()
            .items.find(x => x.uid === itemUid)
            ?.recipes?.filter(r => r.said) ?? [],
      },
    ]);
  queue("editItemFields", { itemUid, name, qty, note, fields });
};
export const deleteItem = (itemUid: string) => queue("deleteItem", { itemUid });
export const clearChecked = (listUid: string) => queue("clearChecked", { listUid });
/** A remembered item's section, and its name everywhere: products, prices and purchases go along. */
export const setKnownSection = (name: string, sectionUid: string) => queue("setKnownSection", { name, sectionUid });
export const renameKnown = (from: string, to: string) => queue("renameKnown", { from, to });
/** Another name for an item, or no longer one. */
export const setAlso = (name: string, also: string, on: boolean) => queue("setAlso", { name, also, on });
/** Take a name out of the household's memory. */
export const forgetItem = (name: string) => queue("forgetItem", { name });
export type Bought = { at: number; storeUid: string; price: number; by: string };
/** An item's purchases, newest first; null without a connection. */
export async function itemHistory(key: string): Promise<Bought[] | null> {
  if (keeper)
    return keeper.home
      .call("itemHistory", { key })
      .map(p => ({ at: n(p.at), storeUid: p.storeUid, price: p.price, by: p.by }));
  if (!conn || state !== "online") return null;
  try {
    return ((await (conn.procedures as any).itemHistory({ key })) as any[]).map(p => ({
      at: n(p.at),
      storeUid: p.storeUid,
      price: p.price,
      by: p.by,
    }));
  } catch {
    return null;
  }
}
export const addList = (name: string) => {
  const listUid = newId();
  queue("addList", { listUid, name });
  return listUid;
};
export const renameList = (listUid: string, name: string) => queue("renameList", { listUid, name });
export const setListStore = (listUid: string, storeUid: string) => queue("setListStore", { listUid, storeUid });
export const setSection = (itemUid: string, sectionUid: string) => queue("setSection", { itemUid, sectionUid });
export const setPrice = (itemUid: string, cents: number) => queue("setPrice", { itemUid, cents });
/**
 * What a receipt says was paid for a line: all of it, after discounts. Sent after setPrice, which is what one costs.
 */
export const setPaid = (
  itemUid: string,
  p: { total: number; discount: number; qty: number; unit: string; currency: string },
) => queue("setPaid", { itemUid, ...p });
export const setStorePrice = (name: string, storeUid: string, cents: number) =>
  queue("setStorePrice", { name, storeUid, cents });
/** Add or change an offer at a store. A new offer gets a new uid; the store's plain price is "<storeUid>|<key>". */
export type PriceSource = "receipt" | "paid" | "typed" | "page" | "search" | "";
export const putOffer = (o: {
  uid?: string;
  name: string;
  storeUid: string;
  product: string;
  url: string;
  cents: number;
  sizeQty: number;
  sizeUnit: string;
  source: PriceSource;
  /** null: not a pack. Left out: as it was, if the size is. */ pack?: Pack | null;
}) => {
  const offerUid = o.uid ?? newId();
  queue("putOfferFrom", {
    offerUid,
    name: o.name,
    storeUid: o.storeUid,
    product: o.product,
    url: o.url,
    cents: o.cents,
    sizeQty: o.sizeQty,
    sizeUnit: o.sizeUnit,
    source: o.source,
  });
  if (o.pack !== undefined)
    queue("setOfferPack", {
      offerUid,
      count: o.pack?.count ?? 0,
      how: o.pack?.how ?? "each",
      sure: o.pack?.sure ?? false,
    });
  return offerUid;
};
/** Add or change a recipe in the recipe box. Returns its uid. */
export const putRecipe = (r: {
  uid?: string;
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
}) => {
  const recipeUid = r.uid ?? newId();
  queue("putRecipe", {
    recipeUid,
    name: r.name,
    source: r.source,
    servings: r.servings,
    ingredients: r.ingredients,
    steps: r.steps,
    notes: r.notes,
    tags: r.tags,
  });
  return recipeUid;
};
/**
 * Save imported recipes, 25 to a change. Progress counts what the server has saved, never what is only queued; a batch
 * the server refuses counts as failed. All of them go into the phone's storage first (with no signal the rest waited in
 * the open app alone, and closing it lost them), and are sent from there whenever there is a connection. Only a phone
 * that can't store them has them wait here, a few at a time.
 */
export async function saveRecipes(
  list: (ImportedRecipe & { /** One in the box, to change. */ uid?: string })[],
  onProgress?: (p: { saved: number; failed: number; queued: number }) => void,
) {
  const batches: { id: string; size: number }[] = [];
  const report = () => {
    let saved = 0,
      failed = 0;
    for (const b of batches) {
      const r = outcome.get(b.id);
      if (r === "ok") saved += b.size;
      else if (r === "failed") failed += b.size;
    }
    onProgress?.({ saved, failed, queued: list.length - saved - failed });
    return saved + failed;
  };
  for (let i = 0; i < list.length; i += 25) {
    const chunk = list.slice(i, i + 25);
    const { id, kept } = put("putRecipes", {
      recipes: chunk.map(r => ({
        recipeUid: r.uid ?? newId(),
        name: r.name,
        source: r.source,
        servings: r.servings,
        ingredients: r.ingredients,
        steps: r.steps,
        notes: r.notes,
        tags: r.tags,
      })),
    });
    batches.push({ id, size: chunk.length });
    report();
    if (!(await kept))
      while (outbox.length >= 4 && !isFull()) {
        report();
        await new Promise(r => setTimeout(r, 250));
      }
  }
  while (report() < list.length && state === "online" && !isFull()) await new Promise(r => setTimeout(r, 250));
  return report();
}
/** Plan a meal on a day: a recipe, or words alone. Returns its uid. */
export const putMeal = (m: { uid?: string; day: string; recipeUid?: string; text: string }) => {
  const mealUid = m.uid ?? newId();
  queue("putMeal", { mealUid, day: m.day, recipeUid: m.recipeUid ?? "", text: m.text });
  return mealUid;
};
/** Take a meal off the plan, with Undo. */
export const deleteMeal = (m: Meal) => {
  queue("deleteMeal", { mealUid: m.uid });
  offerUndo(`Took ${m.text} off the plan`, () => putMeal(m));
};

/** Delete a recipe, with Undo. */
export const deleteRecipe = (r: Recipe) => {
  queue("deleteRecipe", { recipeUid: r.uid });
  // without its text, Undo would bring back an empty recipe
  if (!r.partial) offerUndo(`Deleted ${r.name}`, () => putRecipe(r));
};
/** Recipes written anew at once, each with all of its text; was: as they were, for Undo. */
export function changeRecipes(list: Recipe[], text: string, was: Recipe[]) {
  if (!list.length || list.some(r => r.partial)) return; // without its text a recipe would be saved empty
  void saveRecipes(list);
  offerUndo(text, () => void saveRecipes(was));
}
/**
 * Two recipes of the box made one: keep takes the merged text, the other's planned meals become its, and the other
 * goes. Returns the Undo.
 */
export function joinRecipes(keep: Recipe, gone: Recipe, whole: ImportedRecipe): () => void {
  const moved = (compute().meals ?? []).filter(m => m.recipeUid === gone.uid);
  putRecipe({ ...whole, uid: keep.uid });
  for (const m of moved)
    putMeal({ uid: m.uid, day: m.day, recipeUid: keep.uid, text: m.text === gone.name ? whole.name : m.text });
  queue("deleteRecipe", { recipeUid: gone.uid });
  return () => {
    putRecipe(keep);
    putRecipe(gone);
    for (const m of moved) putMeal(m);
  };
}
/**
 * Pairs someone said are not the same, on this phone: Duplicates leaves them out. An item pair by its keys, a recipe
 * pair by its uids.
 */
const APART_KEY = "list.apart";
export const pairOf = (kind: "items" | "recipes", a: string, b: string) => `${kind} ${[a, b].sort().join("|")}`;
export const keptApart = () => new Set(load<string[]>(APART_KEY, []));
export function keepApart(pair: string, on: boolean) {
  const all = keptApart();
  if (on) all.add(pair);
  else all.delete(pair);
  save(APART_KEY, [...all].slice(-3000));
  bump();
}
export function forgetApart(kind: "items" | "recipes") {
  save(
    APART_KEY,
    [...keptApart()].filter(p => !p.startsWith(`${kind} `)),
  );
  bump();
}
/** The words of applied receipt lines and the items they were: the next receipt names them with no model. */
export const learnReceipt = (pairs: { text: string; name: string }[]) => {
  if (pairs.length) queue("learnReceipt", { pairs });
};
/** Save a barcode number with an offer (from a receipt line or a product page). */
export const setOfferCode = (offerUid: string, code: string) => queue("setOfferCode", { offerUid, code });
/** Remove a price or product at a store, with Undo. name is the item's name, which the offer is kept under. */
export const removeOffer = (o: StorePrice, name: string, storeName: string) => {
  queue("removeOffer", { offerUid: o.uid });
  offerUndo(`Removed ${o.product || "the price"} at ${storeName}`, () =>
    putOffer({
      uid: o.uid,
      name,
      storeUid: o.storeUid,
      product: o.product,
      url: o.url,
      cents: o.price,
      sizeQty: o.sizeQty,
      sizeUnit: o.sizeUnit,
      source: (o.source ?? "") as PriceSource,
      ...(o.pack ? { pack: o.pack } : {}),
    }),
  );
};

/** How rows compare prices: the lowest price, or the best value per ounce or item. Kept on this phone. */
/** How this phone orders the store chips and pickers: the household's order, or most used first. */
export function storeSort(): "ours" | "used" {
  try {
    return localStorage.getItem("list.storeSort") === "used" ? "used" : "ours";
  } catch {
    return "ours";
  }
}
export function setStoreSort(v: "ours" | "used") {
  try {
    localStorage.setItem("list.storeSort", v);
  } catch {
    /* private mode */
  }
  bump();
}
/** How this phone groups All stores: by section, or by each item's store. */
export function groupBy(): "section" | "store" {
  try {
    return localStorage.getItem("list.groupBy") === "store" ? "store" : "section";
  } catch {
    return "section";
  }
}
export function setGroupBy(v: "section" | "store") {
  try {
    localStorage.setItem("list.groupBy", v);
  } catch {
    /* private mode */
  }
  bump();
}

export function priceMode(): "lowest" | "value" {
  try {
    return localStorage.getItem("list.priceMode") === "value" ? "value" : "lowest";
  } catch {
    return "lowest";
  }
}
export function setPriceMode(mode: "lowest" | "value") {
  try {
    localStorage.setItem("list.priceMode", mode);
  } catch {
    /* private mode */
  }
  bump();
}
export const addSection = (name: string) => queue("addSection", { sectionUid: newId(), name });
export const setStoreOrder = (order: string[]) => queue("setStoreOrder", { order: JSON.stringify(order) });
export const setSectionOrder = (storeUid: string, order: string[]) =>
  queue("setSectionOrder", { storeUid, order: JSON.stringify(order) });
/** Add a store: a name, and its website if it has one. */
export const addStore = (name: string, website = "") => {
  const storeUid = newId(),
    site = siteOf(website),
    kind = site ? kindOfSite(site) : "other";
  queue("addStore", { storeUid, name, kind });
  if (site && kind === "other") setStoreSite(storeUid, site, "", "");
  return storeUid;
};
export const setStoreSite = (storeUid: string, site: string, search: string, currency: string) =>
  queue("setStoreSite", { storeUid, site, search, currency });
/** A new calendar link, in place of any before; or none. */
const newToken = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
export const setCalendarLink = (on: boolean) => {
  const token = on ? newToken() : "";
  return keeper
    ? sealedCall(async k => {
        await k.tell("calendar", { token });
        await handInPlan(k, true);
      })
    : direct("setCalendarLink", { token });
};
export const calendarAddress = (token: string) => `${location.origin}/calendar/${token}.ics`;
export const setRegion = (region: Region) =>
  keeper ? sealedCall(k => k.tell("setRegion", { ...region }), true) : direct("setRegion", region);
/** What a store's prices are in; without a store, the household's currency. */
export function currencyAt(storeUid = ""): string {
  const st = storeUid ? cache.stores.find(s => s.uid === storeUid) : undefined,
    home = (cache.region ?? HOME_REGION).currency;
  return st ? storeCurrency(st.currency ?? "", domainOf(st), home) : home;
}
export const region = (): Region => cache.region ?? HOME_REGION;
/** The phone's own region, for a household it starts. */
function phoneRegion(): Region {
  let code = "US";
  try {
    code = new Intl.Locale(navigator.language).maximize().region ?? "US";
  } catch {
    /* the usual */
  }
  return { currency: currencyOfRegion(code) || "USD", measures: ["US", "LR", "MM"].includes(code) ? "us" : "metric" };
}
export const renameStore = (storeUid: string, name: string) => queue("renameStore", { storeUid, name });
export const removeStore = (storeUid: string) => queue("removeStore", { storeUid });
export const linkOption = (name: string, storeUid: string, product: string, url: string) =>
  queue("linkOption", { optionUid: newId(), name, storeUid, product, url });
export const unlinkOption = (optionUid: string) => queue("unlinkOption", { optionUid });

// The store the list is being shopped at, per list on this phone. Unset means the list's own store.
const storeKey = (listUid: string) => `list.store:${DB}:${listUid}`;
export const pickedStore = (listUid: string, listDefault: string) => {
  try {
    return localStorage.getItem(storeKey(listUid)) ?? listDefault;
  } catch {
    return listDefault;
  }
};
export const pickStore = (listUid: string, storeUid: string) => {
  try {
    localStorage.setItem(storeKey(listUid), storeUid);
  } catch {
    /* this visit */
  }
  bump();
};

/**
 * Product pages for an item at a store, through the gateway (it checks this phone is in the household). Needs a
 * connection.
 */
// ---- prices from store pages

/**
 * A store page opened from the list: a product's page (its link and name) or a search (url ""). Coming back asks its
 * price.
 */
export type Opened = { name: string; storeUid: string; product: string; url: string; at: number };
let opened: Opened | null = null,
  asking: Opened | null = null;
export function noteOpened(name: string, storeUid: string, product: string, url: string) {
  opened = { name, storeUid, product, url, at: Date.now() };
}
export function stopAsking() {
  asking = null;
  bump();
}
/** Sheets open now: the price question shows in the first one, or on the list when none is open. */
let sheets: symbol[] = [];
export const anySheet = () => sheets.length > 0;
export function sheetOpened() {
  const me = Symbol();
  sheets = [...sheets, me];
  bump();
  return {
    me,
    close: () => {
      sheets = sheets.filter(s => s !== me);
      bump();
    },
  };
}

/** What a lookup needs to know of the store. The server has no list of ours to find it in. */
function aboutStore(uid: string) {
  const s = cache.stores.find(x => x.uid === uid);
  return new URLSearchParams({ kind: s?.kind ?? "other", site: s?.site ?? "", currency: currencyAt(uid) }).toString();
}
/** A product page's price, read once on the server for stores whose pages answer (shared/stores.ts, pagePrice). */
export async function readPage(
  storeUid: string,
  url: string,
): Promise<{ price: number; title: string; code: string; currency: string }> {
  let token = "";
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    /* none */
  }
  try {
    const r = await fetch(`/api/page?${aboutStore(storeUid)}&u=${encodeURIComponent(url)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const b = await r.json().catch(() => ({}));
    return {
      price: typeof b.price === "number" ? b.price : -1,
      title: String(b.title ?? ""),
      code: String(b.code ?? ""),
      currency: String(b.currency ?? ""),
    };
  } catch {
    return { price: -1, title: "", code: "", currency: "" };
  }
}

export async function findProducts(
  storeUid: string,
  name: string,
): Promise<{ hits: { title: string; url: string; price: number; image: string }[]; error: string }> {
  let token = "";
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    /* none */
  }
  try {
    const r = await fetch(`/api/products?${aboutStore(storeUid)}&q=${encodeURIComponent(name)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await r.json().catch(() => ({}));
    return r.ok ? { hits: body.hits ?? [], error: "" } : { hits: [], error: body.error ?? "Search failed." };
  } catch {
    return { hits: [], error: "No connection." };
  }
}

/** Remove an item, keeping it for six seconds so it can be put back. */
export function removeItem(item: Item) {
  queue("deleteItem", { itemUid: item.uid });
  offerUndo(`Removed ${item.name}`, () => {
    putBack(item);
  });
}
/**
 * Put an item back as it was, on a list (its own, or another when moving): name, quantity, note, recipes, section, and
 * bought or not.
 */
function putBack(x: Item, listUid = x.listUid) {
  const itemUid = newId();
  queue("addItemWithUnit", { listUid, itemUid, name: x.name, qty: x.qty, note: x.note, unit: x.unit });
  linkRecipes([{ itemUid, recipes: x.recipes ?? [] }]);
  if (x.sectionUid) queue("setSection", { itemUid, sectionUid: x.sectionUid });
  if (x.checked) queue("checkItemAt", { itemUid, checked: true, storeUid: x.boughtAt });
  if (x.checked && x.price >= 0) queue("setPrice", { itemUid, cents: x.price });
  return itemUid;
}
const many = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
/** Several items at once, from Select on the list. One Undo puts them all back. */
export function removeItems(items: Item[]) {
  for (const x of items) queue("deleteItem", { itemUid: x.uid });
  offerUndo(items.length === 1 ? `Removed ${items[0].name}` : `Removed ${many(items.length)}`, () => {
    for (const x of items) putBack(x);
  });
}
export function moveItems(items: Item[], listUid: string, listName: string) {
  // The other list merges a same-named open item into its own, and the moved row's id becomes another name for that
  // item. So Undo never deletes there: an item the list already had goes back to its own quantity and unit; only an
  // item the move brought is taken off (Undo deleted the other list's Milk).
  const there = compute().items.filter(y => y.listUid === listUid && !y.checked);
  const plan = items.map(x => ({ x, had: x.checked ? undefined : there.find(y => y.key === x.key) }));
  const made = plan.map(({ x }) => {
    queue("deleteItem", { itemUid: x.uid });
    return putBack(x, listUid);
  });
  offerUndo(`Moved ${many(items.length)} to ${listName}`, () => {
    plan.forEach(({ x, had }, i) => {
      if (had) {
        editItem(had.uid, had.name, had.qty, had.note, 2 | 4);
        linkRecipes([
          {
            itemUid: had.uid,
            recipes: (x.recipes ?? [])
              .filter(r => !had.recipes?.some(h => h.uid === r.uid))
              .map(r => ({ ...r, line: "" })),
          },
        ]);
        if (had.unit !== x.unit) queue("setUnit", { itemUid: had.uid, unit: had.unit });
      } else queue("deleteItem", { itemUid: made[i] });
      putBack(x);
    });
  });
}
export function checkItems(items: Item[], checked: boolean, storeUid = "") {
  for (const x of items)
    if (x.checked !== checked) queue("checkItemAt", { itemUid: x.uid, checked, storeUid: checked ? storeUid : "" });
}
export function setSections(items: Item[], sectionUid: string) {
  for (const x of items) queue("setSection", { itemUid: x.uid, sectionUid });
}

/** Show "Undo" for six seconds after a removal; put is what puts it back. */
function offerUndo(text: string, put: () => void) {
  undo = { text, put, until: Date.now() + 6000 };
  bump();
  setTimeout(() => {
    if (undo && undo.until <= Date.now()) {
      undo = null;
      bump();
    }
  }, 6100);
}
export function undoRemove() {
  if (!undo) return;
  const put = undo.put;
  undo = null;
  put();
  bump();
}

// ---- paper receipts

// the gateway's answer, one definition for both
export type { Receipt, ReceiptLine } from "../../shared/receipt-ocr.ts";

/**
 * A photo made small enough to send quickly and still sharp enough to read: at most 2000 pixels on its long side, JPEG.
 */
async function shrink(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return await new Promise((resolve, reject) =>
    c.toBlob(b => (b ? resolve(b) : reject(new Error("no picture"))), "image/jpeg", 0.85),
  );
}

/** How long a picture or file has been read, and how many are read before it on the server. */
export type Wait = { seconds: number; ahead: number };
/**
 * Wait for a job on the server: asked about often at first, then every three seconds. Six minutes of reading at most;
 * waiting in line does not count toward it. Cancelled here is cancelled there.
 */
async function waitForJob(
  path: string,
  auth: Record<string, string>,
  onWait?: (w: Wait) => void,
  signal?: AbortSignal,
): Promise<{ done?: any; error?: string; cancelled?: boolean }> {
  const began = Date.now();
  let reading = began,
    missed = 0;
  while (Date.now() - reading < 6 * 60_000 && Date.now() - began < 30 * 60_000) {
    const waited = Date.now() - began;
    await new Promise<void>(res => {
      const t = setTimeout(res, waited < 2000 ? 400 : waited < 15_000 ? 1000 : 3000);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          res();
        },
        { once: true },
      );
    });
    if (signal?.aborted) {
      void fetch(path, { method: "DELETE", headers: auth, keepalive: true }).catch(() => {});
      return { cancelled: true };
    }
    const c = await fetch(path, { headers: auth })
      .then(x => x.json())
      .catch(() => null);
    if (!c) {
      if (++missed > 40) return { error: "No connection." };
      continue;
    } // signal comes and goes
    missed = 0;
    if (c.state === "done") return { done: c.result };
    if (c.error) return { error: c.error };
    if (c.state === "waiting") reading = Date.now();
    onWait?.({ seconds: Math.round((Date.now() - began) / 1000), ahead: c.ahead ?? 0 });
  }
  void fetch(path, { method: "DELETE", headers: auth }).catch(() => {});
  return { error: "The request timed out. Try again." };
}

/** All the household has taught that names a receipt's lines, as the server would use it (gateway/jobs.ts, namesOf). */
function taught() {
  const d = compute(),
    name = new Map(d.known.map(k => [keyOf(k.name), k.name])),
    codes = new Map<string, string>();
  for (const p of d.storePrices) {
    const n = name.get(p.key);
    if (p.code && n) {
      codes.set(p.code, n);
      codes.set(p.code.replace(/^0+/, ""), n);
    }
  }
  const also = new Map(
    (d.also ?? []).flatMap(a => {
      const n = name.get(a.target);
      return n ? [[a.name.toLowerCase(), n] as const] : [];
    }),
  );
  return {
    known: [
      ...new Set([
        ...d.items.map(x => x.name),
        ...d.known.map(k => k.name),
        ...(d.also ?? []).filter(a => name.has(a.target)).map(a => a.name),
      ]),
    ],
    names: new Map((d.printed ?? []).map(p => [p.text, p.name])),
    codes,
    also,
  };
}
/** Receipts being read or reviewed (scans.ts). Reading goes on while the app is used for something else, or closed. */
const scans = keepScans({
  disk,
  name: DB,
  token: () => {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? "";
    } catch {
      return "";
    }
  },
  household: () => cache.household?.id ?? "",
  sealed: () => !knownReadable(),
  currency: () => currencyAt(),
  namesFor: lines => (mayName() ? shortList(lines, taught().known) : null),
  broke: e => {
    console.warn("[list] receipt:", e);
    reportError("error", e);
  },
  phone: async (photo, signal, now) =>
    phoneReads()
      ? !has("reader")
        ? "failed"
        : readOnPhone(
            new Blob([photo], { type: "image/jpeg" }),
            {
              stores: cache.stores.map(s => s.name),
              currency: currencyAt(),
              money: new Map(
                cache.stores.filter(s => currencyAt(s.uid) !== currencyAt()).map(s => [s.name, currencyAt(s.uid)]),
              ),
            },
            signal,
            now,
          )
      : "off",
  compose: (raw, currency, said) => composeReceipt(raw, { currency, ...taught() }, new Map(Object.entries(said))),
  waiting: id => !outboxRead || outbox.some(o => idOf(o) === id),
  changed: () => bump(),
});
/** Start one from a photo. Its id, or why the photo can't be used. */
export async function scanReceipt(file: Blob, listUid: string): Promise<{ id?: string; error?: string }> {
  try {
    const id = newId();
    const photo = await shrink(file);
    await scans.add(id, listUid, await photo.arrayBuffer());
    return { id };
  } catch {
    return { error: "Couldn't open the photo." };
  }
}
export const keepReview = scans.review;
export const dropScan = (id: string) => scans.drop(id);
/** Let the server read this photo: the phone couldn't. Asked each time. */
export const sendScan = (id: string) => scans.allow(id);
export const readScanAgain = (id: string) => scans.retry(id);
/** A receipt confirmed: apply makes its changes. It stays on the phone until the server has all of them. */
export const confirmScan = (id: string, print: string, apply: () => void) =>
  scans.confirm(
    id,
    together(() => {
      apply();
      if (print) queue("noteReceipt", { print });
    }),
  );
/** Send what the server refused of a receipt once more. */
export function retryScan(id: string) {
  const ops =
    scans
      .all()
      .find(s => s.id === id)
      ?.refused?.map(x => x.op) ?? [];
  if (ops.length)
    scans.confirm(
      id,
      together(() => {
        for (const {
          reducer,
          args: { changeId: _c, clientAt: _t, ...args },
        } of ops)
          queue(reducer, args);
      }),
    );
}

// ---- imports

/** A recipe as an import reads it, before it is saved. */
export type ImportedRecipe = {
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
};
export type Imported = {
  items: { text: string; done: boolean }[];
  recipes: ImportedRecipe[];
  note?: string;
  skipped?: number;
  left?: number;
  cut?: string[];
};

/** Pasted text or a file, read here (import.worker.ts). A minute at most: a broken file must not go on for ever. */
function readHere(
  what: { text: string } | { file: ArrayBuffer; name: string },
  signal?: AbortSignal,
): Promise<{ result?: Imported; error?: string; cancelled?: boolean }> {
  const w = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
  return new Promise<{ result?: Imported; error?: string; cancelled?: boolean }>(done => {
    const t = setTimeout(() => done({ error: "Reading the file took too long. Try again." }), 60_000);
    w.onmessage = e => {
      clearTimeout(t);
      done(e.data);
    };
    w.onerror = () => done({ error: "Couldn't read that file." });
    signal?.addEventListener("abort", () => done({ cancelled: true }));
    w.postMessage(what, "file" in what ? [what.file] : []);
  }).finally(() => w.terminate());
}
/** A picture goes to the server's model; anything else is read on the phone. */
export const isPicture = (f: Blob) => /^image\//.test(f.type);
/**
 * Read an import: pasted text or a file on this phone, a recipe link through the server, which fetches its page. A
 * picture (a screenshot or photo) is shrunk here and read by the server's model, which takes a minute; onWait counts
 * the seconds. Nothing is saved by reading.
 */
export async function readImport(
  kind: "text" | "link" | "file",
  body: string | Blob,
  name = "",
  onWait?: (w: Wait) => void,
  signal?: AbortSignal,
): Promise<{ result?: Imported; error?: string; cancelled?: boolean }> {
  if (typeof body === "string" && kind === "text")
    return body.length > 5_000_000
      ? { error: "Text too long. Import it as a file instead." }
      : readHere({ text: body }, signal);
  if (body instanceof Blob && !isPicture(body))
    return body.size > 60 * 1024 * 1024
      ? { error: "File too large. The maximum size is 60 MB." }
      : readHere({ file: await body.arrayBuffer(), name }, signal);
  let token = "";
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    /* none */
  }
  const auth = { authorization: `Bearer ${token}` };
  try {
    const picture = body instanceof Blob;
    const send = picture ? await shrink(body as Blob) : body;
    const r = await fetch(`/api/import?type=${kind}`, { method: "POST", headers: auth, body: send, signal });
    const start = await r.json().catch(() => ({}));
    if (r.status === 200) return { result: start };
    if (r.status !== 202 || !start.job) return { error: start.error ?? "Couldn't send it." };
    const { done, ...end } = await waitForJob(`/api/import/${start.job}`, auth, onWait, signal);
    return done ? { result: done } : end;
  } catch (e) {
    if (signal?.aborted) return { cancelled: true };
    return { error: "Couldn't send the file." };
  }
}

// ---- tabs and shopping trips

/**
 * The bottom bar's Plan and Shop are two views of the same list. Plan is for what to get: nothing is checked off there.
 * The first item checked off here starts a trip on this phone (before, opening Shop did, also for a look at it): from
 * then on, items checked off (by anyone) go to In the cart, items others add are marked new, and the trip bar totals
 * the cart. Done shopping ends the trip; its items then show under Recently bought. The app reopens on the tab last
 * used, on Shop for 12 hours. A phone can have one tab, Lists, for both: there the trip ends by itself an hour after
 * the last item, with nothing to tap. A trip left open for 12 hours ends by itself.
 */
export type Tab = "list" | "shop" | "meals" | "recipes";
const TABS: Tab[] = ["list", "shop", "meals", "recipes"];
export type Trip = { since: number; seen?: number; /** When an item was last checked off here. */ last?: number };
const TAB_KEY = "list.tab",
  TRIP_KEY = "list.trip",
  SHOP_KEY = "list.shopAt",
  TRIP_MS = 12 * 3600 * 1000,
  IDLE_MS = 3600 * 1000;
export function trip(): Trip | null {
  const t = load<Trip | null>(TRIP_KEY, null);
  return t && Date.now() - t.since < TRIP_MS && !(oneTab() && Date.now() - (t.last ?? t.since) > IDLE_MS) ? t : null;
}
/** Receipts are read on this device: in an encrypted household, always. */
export const phoneReads = () => !knownReadable();
/** A receipt can be read: here, or on the server. */
export const readsReceipts = () => has("receipts") || (phoneReads() && has("reader"));
/**
 * Whether the server may be asked what a receipt's new lines are, in an encrypted household: it sees their words, and
 * item names they may be.
 */
export const mayName = () => has("names") && (knownReadable() || load<boolean>("list.mayName", false) === true);
export function setMayName(on: boolean) {
  save("list.mayName", on);
  bump();
}
export const oneTab = () => load<string>("list.tabs", "two") === "one";
export function setOneTab(on: boolean) {
  save("list.tabs", on ? "one" : "two");
  bump();
}
/**
 * An item is checked off: a trip starts, or goes on. going: there is one with something in its cart; one with nothing
 * in it was a slip of the finger.
 */
export function startTrip(going: boolean) {
  const now = Date.now();
  save(TRIP_KEY, { ...((going && trip()) || { since: now }), last: now });
  bump();
}
/** Shop was opened not long ago, or a trip is on: the app may open on it. */
const inShop = () => !oneTab() && (!!trip() || Date.now() - load<number>(SHOP_KEY, 0) < TRIP_MS);
export function tab(): Tab {
  const t = load<Tab>(TAB_KEY, "list");
  return !TABS.includes(t) || (t === "shop" && !inShop()) ? "list" : t;
}
/** A recipe to show when the Recipes tab opens (from a planned meal). */
let wantRecipe = "";
export function showRecipe(uid: string) {
  wantRecipe = uid;
  setTab("recipes");
}
export function takeWantedRecipe() {
  const u = wantRecipe;
  wantRecipe = "";
  return u;
}
export function setTab(t: Tab) {
  if (t === "shop") save(SHOP_KEY, Date.now());
  const was = tab();
  did(`tab ${t}`);
  save(TAB_KEY, t);
  bump();
  if (t !== was) tabVisited(t);
}

// ---- Back (the app kept no history, so Android's Back left it mid-trip)
// Every tab change and every open sheet, view or Select is an entry in the browser's history, which keeps the tab, so a
// reload keeps the trail. Back closes the top open layer, else goes to the tab before; from the first entry it leaves
// the app. Chrome runs a history.back() after a pushState made in the same moment, so while one of ours is on its way,
// new entries wait for it to land (a sheet closing as the next one opens). A tab's entry is added after the tap's
// render, once a sheet the tap closed has taken its own entry away.
type NavState = { tab: Tab; layer?: number };
type Layer = { close: () => void; state: NavState };
let layers: Layer[] = []; // open layers, the top one last
let landing = 0; // our history.back() calls that have not landed yet
let waiting: NavState[] = []; // entries to add once it has
let landTimer: ReturnType<typeof setTimeout> | undefined;
let trail: Tab[] = []; // the tabs this visit went through: tapping the one before goes back instead of forward
function addEntry(s: NavState) {
  if (landing) waiting.push(s);
  else history.pushState(s, "");
}
function goBackOurs() {
  landing++;
  history.back();
  clearTimeout(landTimer);
  landTimer = setTimeout(() => {
    landing = 1;
    landed();
  }, 1000);
}
function landed() {
  if (--landing > 0) return;
  clearTimeout(landTimer);
  landing = 0;
  const w = waiting;
  waiting = [];
  for (const s of w) history.pushState(s, "");
}
function tabVisited(t: Tab) {
  setTimeout(() => tabEntry(t), 0);
}
function tabEntry(t: Tab) {
  if (trail[trail.length - 1] === t) return;
  if (trail.length >= 2 && trail[trail.length - 2] === t && !layers.length && !waiting.length) {
    trail.pop();
    goBackOurs();
    return;
  }
  trail.push(t);
  addEntry({ tab: t });
}
/** Back closes this layer while it is open. The returned function is for closing it some other way. */
export function backLayer(close: () => void): () => void {
  const me: Layer = { close, state: { tab: tab(), layer: layers.length + 1 } };
  layers.push(me);
  addEntry(me.state);
  return () => {
    const i = layers.indexOf(me);
    if (i < 0) return; // Back closed it: its entry is gone already
    layers.splice(i, 1);
    const w = waiting.indexOf(me.state);
    if (w >= 0)
      waiting.splice(w, 1); // its entry was never added
    else if (i === layers.length) goBackOurs(); // the top entry is its own
  };
}
function startBack() {
  const s = history.state as NavState | null;
  if (!s?.tab) history.replaceState({ tab: tab() } satisfies NavState, "");
  trail = [tab()];
  addEventListener("popstate", e => {
    if (landing) {
      landed();
      return;
    }
    if (layers.length) {
      layers.pop()!.close();
      return;
    }
    const t = (e.state as NavState | null)?.tab ?? "list";
    if (trail[trail.length - 1] !== t) trail.pop();
    if (t === "shop" && !inShop()) {
      history.back();
      return;
    } // the trip has ended, or the tab is gone: Back goes on past it
    if (TABS.includes(t) && t !== tab()) {
      save(TAB_KEY, t);
      scrollTo(0, 0);
      bump();
    }
  });
}
/** The shopper has looked at what others asked for so far: the banner waits for the next one. */
export function seeIncoming() {
  const t = trip();
  if (t) {
    save(TRIP_KEY, { ...t, seen: Date.now() });
    bump();
  }
}
export function endTrip() {
  try {
    localStorage.removeItem(TRIP_KEY);
    localStorage.removeItem(SHOP_KEY);
  } catch {
    /* private mode */
  }
  save(TAB_KEY, "list");
  bump();
  tabVisited("list");
}

// ---- one-time hints on this phone

export function hintSeen(name: string) {
  try {
    return localStorage.getItem(`list.hint.${name}`) === "1";
  } catch {
    return true;
  }
}
/** For the next start: nothing on the screen changes now. */
export function noteHint(name: string) {
  try {
    localStorage.setItem(`list.hint.${name}`, "1");
  } catch {
    /* private mode */
  }
}
export function seeHint(name: string) {
  try {
    localStorage.setItem(`list.hint.${name}`, "1");
  } catch {
    /* private mode */
  }
  bump();
}
