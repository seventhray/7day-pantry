// Tabs, shopping trips, and Back.
import { did, tellsWhere } from "../crash.ts";
import { app, bump, load, save } from "./base.ts";

/**
 * The list has one tab, Lists. There the circle checks an item off and its name opens it. A device can have two tabs
 * instead, Plan and Shop, both of the same list: in Plan nothing is checked off, in Shop a tap anywhere on an item does
 * it. The first item checked off here starts a trip on this device: from then on, items checked off (by anyone) go to In
 * the cart, items others add are marked new, and the trip bar totals the cart. Done shopping ends the trip; its items
 * then show under Recently bought. In Lists it also ends by itself an hour after the last item, as items are checked off
 * there at home too; any trip ends after 12 hours. The app reopens on the tab last used, on Shop for 12 hours.
 */
export type Tab = "list" | "shop" | "meals" | "recipes";

const TABS: Tab[] = ["list", "shop", "meals", "recipes"];

export type Trip = { since: number; seen?: number; /** When an item was last checked off here. */ last?: number };

const TAB_KEY = "list.tab";
const TRIP_KEY = "list.trip";
const SHOP_KEY = "list.shopAt";
const TRIP_MS = 12 * 3600 * 1000;
const IDLE_MS = 3600 * 1000;

export function trip(): Trip | null {
  const t = load<Trip | null>(TRIP_KEY, null);
  return t && Date.now() - t.since < TRIP_MS && !(oneTab() && Date.now() - (t.last ?? t.since) > IDLE_MS) ? t : null;
}

export const oneTab = () => load<string>("list.tabs", "one") === "one";

/** Whether this device is still to be told that Lists has changed, and is what new ones get. */
const TABS_NEWS = "list.tabsNews";
export const tellTabs = () => load(TABS_NEWS, false);

export function toldTabs() {
  save(TABS_NEWS, false);
  bump();
}

/**
 * At the start, before anyone can join: a device with a household from before Lists was the usual keeps the tabs it has,
 * and is told once. Noted for new ones too, or they would look like those at the next start.
 */
export function settleTabs() {
  try {
    if (localStorage.getItem(TABS_NEWS)) return;
    const before = Object.keys(localStorage).some(k => /^list\.(home|cache|people):/.test(k));
    save(TABS_NEWS, before);
    if (!localStorage.getItem("list.tabs")) save("list.tabs", before ? "two" : "one");
  } catch {
    /* no storage */
  }
}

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

/** A recipe to show in the Recipes tab (from a planned meal, an item or a cooking timer). */
let wantRecipe = "";

export function showRecipe(uid: string) {
  wantRecipe = uid;
  setTab("recipes");
}

export const wantedRecipe = () => wantRecipe;

export function takeWantedRecipe() {
  const u = wantRecipe;
  wantRecipe = "";
  return u;
}

/** The popup of the +, or none, for the app opened by a widget on the home screen; null for as it is. */
let wantSheet: "add" | "" | null = null;

export function wantAdd(add: boolean) {
  wantSheet = add ? "add" : "";
  bump();
}

export function takeWantedSheet() {
  const w = wantSheet;
  wantSheet = null;
  return w;
}

export function setTab(t: Tab) {
  if (t === "shop") save(SHOP_KEY, Date.now());
  const was = tab();
  did(`tab ${t}`);
  save(TAB_KEY, t);
  bump();
  if (t !== was) tabVisited(t);
}

// Back. The app kept no history, so Android's Back left it in the middle of a trip.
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

export function startBack() {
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

tellsWhere(() => `${tab()} ${app.state}`);
