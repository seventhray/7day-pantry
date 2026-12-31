// The main screen: the list under its tabs, and every sheet that opens over it.
import { useRef, useState, useMemo, useEffect, useLayoutEffect } from "react";
import { Dots, Typed, Careful } from "./fields.tsx";
import { dayAndDate } from "../locale.ts";
import { RECENT_MS } from "../../../shared/recent.ts";
import { unitPrice } from "../../../shared/sizes.ts";
import { lastMeasured } from "../../../shared/totals.ts";
import { DAY_MS } from "../../../shared/unopened.ts";
import { offersBeta, BETA_GROUP, BETA_JOIN } from "../beta.ts";
import { mayReport, setMayReport } from "../crash.ts";
import { DEMO } from "../demo-apart.ts";
import { USAGE_FROM } from "../extras.ts";
import { longDate, hint, inWords } from "../format.ts";
import { useLinger, useWakeLock, useRowAnchor, useBars } from "../hooks.ts";
import { lookup, forStore, inSections, walkingOrder, pickOffer, estimate } from "../overlay.ts";
import { amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { loadTheme } from "../theme.ts";
import { AddBox, AddSheet, AddButton } from "./AddBox.tsx";
import { AndroidTest } from "./AndroidTest.tsx";
import { Recovery, useRecoveryTitle } from "./Codes.tsx";
import { Columns } from "./Columns.tsx";
import { AccessSheet } from "./Access.tsx";
import { PhoneSheet } from "./Appearance.tsx";
import { type SheetName, BottomBar } from "./BottomBar.tsx";
import { EditSheet } from "./EditItem.tsx";
import { PastSheet } from "./History.tsx";
import { HouseholdSheet } from "./Household.tsx";
import { CloseIcon } from "./icons.tsx";
import { Tour, tourSeen, type Stop } from "./Tour.tsx";
import { ListTitle, StoreTabs, SyncDot } from "./ListTop.tsx";
import { EditListsSheet, NewListSheet, ListsSheet, PickListSheet } from "./Lists.tsx";
import { MealPlan } from "./Meals.tsx";
import { MenuSheet, HelpSheet, FeedbackSheet, AboutSheet, ViewSheet, ImportAndSort } from "./Menu.tsx";
import { AskPrice } from "./Offers.tsx";
import { LeftBehind } from "./Plight.tsx";
import { ScanNotes, ReceiptSheet } from "./Receipt.tsx";
import { RecipeBox } from "./Recipes.tsx";
import { MergeSheet, Row, SelectBar } from "./Row.tsx";
import { SectionIcon } from "./SectionIcon.tsx";
import { SettingsSheet } from "./Settings.tsx";
import { useBack, Sheet } from "./Sheet.tsx";
import { sortedStores, AddStoreSheet } from "./Stores.tsx";
import { Timers } from "./Timers.tsx";
import { TripBar, CheckoutSheet } from "./Trip.tsx";
import { along, commas, t, many, original, together } from "../words.ts";
import { rich } from "./rich.tsx";
import { sectionName } from "../section-names.ts";
import { TabsNews } from "./TabsNews.tsx";

export function ListScreen() {
  const d = S.useList(),
    codeTold = useRef(S.hintSeen("code-told"));
  const { linger, add: lingerAdd } = useLinger();
  const [tourAt, setTourAt] = useState<Stop | null>(null); // the tab the tour shows
  const [sheet, setSheet] = useState<null | SheetName | { item: Item } | { merge: Item[] }>(null);
  const byWidget = useRef(false);
  // A widget on the home screen opened the app: what was open here is in the way.
  useEffect(() => {
    const w = S.takeWantedSheet();
    if (w !== null) {
      byWidget.current = true;
      setSheet(w || null);
    }
  });
  // The tour, once for each household on this device, or the news about Lists. Not over what a widget or an invite opened, and not during a trip:
  // then it comes the next time.
  useEffect(() => {
    if (byWidget.current || S.inviteElsewhere() || S.trip()) return;
    if (!tourSeen()) setSheet(s => s ?? "tour");
    else if (S.tellTabs()) setSheet(s => s ?? "tabsnews");
  }, []);
  const [added, setAdded] = useState(""); // with the +: said aloud, as its popup has closed
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(""), 3000);
    return () => clearTimeout(t);
  }, [added]);
  const current = d.lists.find(l => l.uid === S.currentListUid()) ?? d.lists[0];
  const stores = sortedStores(d);
  const pickedUid = current ? S.pickedStore(current.uid, current.storeUid) : "";
  const store = stores.find(s => s.uid === pickedUid);
  const items = d.items.filter(x => x.listUid === current?.uid);
  // The first item checked off starts a trip (opening Shop did, also for a look at it). What is checked during it goes
  // to In the cart, at the bottom, until Done shopping. Items are checked off in Shop and not in Plan, or in Lists,
  // the one tab for both. Put back again, the only one in the cart was a slip of the finger: then there is no trip.
  const tab = !tourAt ? S.tab() : tourAt === "more" ? "list" : tourAt;
  const onList = tab === "list" || tab === "shop";
  const one = S.oneTab(),
    canBuy = tab === "shop" || one;
  const began = tab === "shop" || (one && tab === "list") ? S.trip() : null,
    trip = began && d.items.some(x => x.checked && x.checkAt >= began.since) ? began : null;
  const shopping = tab === "shop" || !!trip,
    planning = !shopping || one;
  const inPlace = (x: Item) => !x.checked || linger.has(x.uid);
  // The trip's bar: in Shop always, in Lists once something is in the cart.
  const barOn = onList && (one ? !!trip && items.some(x => x.checked && x.checkAt >= trip.since) : shopping);
  const cart = trip
    ? items.filter(x => !inPlace(x) && x.checkAt >= trip.since).sort((a, b) => b.checkAt - a.checkAt)
    : [];
  const ix = useMemo(() => lookup(d), [d.options, d.storePrices, d.prices, d.notAt]);
  const { here, others } = forStore(items.filter(inPlace), ix, store?.uid ?? "");
  // Items for other stores: spacious keeps them in their places, in gray; compact leaves them out. What the store is
  // said not to have is left out in both. All that is left out is counted.
  const roomy = loadTheme().rows === "spacious",
    gray = new Set(roomy ? others.map(x => x.uid) : []),
    rows = gray.size ? [...here, ...others] : here,
    hidden = items.filter(inPlace).length - rows.length,
    away = (x: Item) => gray.has(x.uid);
  // Bought in the last day; then an item is only in History.
  const bought = items
    .filter(x => !inPlace(x) && !cart.includes(x) && x.checkAt > Date.now() - RECENT_MS)
    .sort((a, b) => b.checkAt - a.checkAt);
  // addedBy is the adder's name, as the server and the overlay both write it (compared to the identity).
  // Asked for by someone else during the trip: new, more of it, or put back after buying.
  const fresh = (x: Item) => !!trip && !x.checked && x.askedAt > trip.since && x.askedBy !== d.me?.name;
  // Until reviewed, a banner names them, the ones the store filter hides too; nothing scrolls the shopper away.
  const incoming = trip
    ? items.filter(x => fresh(x) && x.askedAt > (trip.seen ?? 0)).sort((a, b) => b.askedAt - a.askedAt)
    : [];
  const heard = useRef(0);
  useEffect(() => {
    if (incoming.length > heard.current) navigator.vibrate?.([40, 60, 40]);
    heard.current = incoming.length;
  }, [incoming.length]);
  useWakeLock(shopping && loadTheme().screen === "yes");
  useRowAnchor();
  // Select: Select, or a long press on a row, picks several items to remove, move, check off or file.
  const [sel, setSel] = useState<Set<string> | null>(null);
  const selecting = !!sel && onList && planning;
  // Only what can be seen: one the store leaves out is not removed with the others.
  const picked = selecting ? items.filter(x => sel!.has(x.uid) && (!inPlace(x) || rows.includes(x))) : [];
  const pick = (uid: string) =>
    setSel(s => {
      const t = new Set(s ?? []);
      t.has(uid) ? t.delete(uid) : t.add(uid);
      return t;
    });
  useEffect(() => {
    setSel(null);
  }, [current?.uid, tab, store?.uid]);
  useBack(selecting, () => setSel(null));
  // Open items grouped by section, in the picked store's walking order; items with no section go last.
  const groups = inSections(rows, d.sections, store);
  // On All stores, the list can be grouped by store instead, each item under the store it would be bought at, else Any
  // store. Inside a store, items keep the section order.
  const byStore = !store && S.groupBy() === "store" && stores.length > 0;
  const shownGroups = !byStore
    ? groups.map(g => ({
        id: g.sec.uid || "other",
        name: sectionName(g.sec.name),
        icon: <SectionIcon of={g.sec} />,
        items: g.items,
      }))
    : (() => {
        const sectioned = groups.flatMap(g => g.items);
        // The item's own stores ("Buy at") come first: the best offer among them, else the first of them. With none
        // chosen, the best offer anywhere.
        const home = (x: Item) => {
          const mine = (ix.options.get(x.key) ?? []).map(o => o.storeUid);
          const pick = pickOffer(
            (ix.offers.get(x.key) ?? []).filter(p => !mine.length || mine.includes(p.storeUid)),
            S.priceMode(),
            S.currencyAt,
            S.currencyAt(),
          );
          if (pick) return pick.offer.storeUid;
          return stores.find(st => mine.includes(st.uid))?.uid ?? "";
        };
        const out = [
          ...stores.map(st => ({ id: st.uid, name: st.name, icon: null, items: [] as Item[] })),
          { id: "any", name: t("list/Any store"), icon: null, items: [] as Item[] },
        ];
        for (const x of sectioned) (out.find(g => g.id === home(x)) ?? out[out.length - 1]).items.push(x);
        return out;
      })();
  // An item's store links: with exactly one, the row names that store; with a store picked, it shows the product there.
  // One for other stores names those, and shows a price at one of them.
  const storeInfo = (x: Item) => {
    const { key, unit } = x,
      gone = away(x),
      mine = ix.options.get(key) ?? [];
    const only = mine.length === 1 ? stores.find(s => s.uid === mine[0].storeUid) : undefined;
    const option = (store && mine.find(o => o.storeUid === store.uid)) || (only ? mine[0] : undefined);
    // The offer to show: at the picked store, else across all stores; the lowest price or the best value, as chosen.
    const offers = (ix.offers.get(key) ?? []).filter(p =>
      gone ? mine.some(o => o.storeUid === p.storeUid) : !store || p.storeUid === store.uid,
    );
    const best = pickOffer(offers, mode, S.currencyAt, S.currencyAt());
    // A price of no known weight says little about 24 oz: what it was by the pound the last time does.
    const by =
      best &&
      lastMeasured(
        best.offer,
        (ix.offers.get(key) ?? []).filter(p => S.currencyAt(p.storeUid) === S.currencyAt(best.offer.storeUid)),
        unit,
      );
    const pick = by ? { offer: by, per: unitPrice(by.price, { qty: by.sizeQty, unit: by.sizeUnit }) } : best;
    // A product to name when no priced offer is chosen: one at the picked store, or at the item's only store.
    const at = gone ? only?.uid : (store?.uid ?? only?.uid);
    const named = at ? (ix.offers.get(key) ?? []).find(p => p.storeUid === at && p.product) : undefined;
    return {
      option,
      only,
      named,
      away: gone ? commas(...stores.filter(s => mine.some(o => o.storeUid === s.uid)).map(s => s.name)) : undefined,
      pick: pick && {
        ...pick,
        last: !!by,
        pound: (ix.offers.get(key) ?? []).some(p => p.sizeUnit === "lb"),
        store: store?.uid === pick.offer.storeUid ? "" : (stores.find(s => s.uid === pick.offer.storeUid)?.name ?? ""),
      },
    };
  };
  const mode = S.priceMode();
  const paid = useMemo(() => new Map((d.paid ?? []).map(p => [p.itemUid, p])), [d.paid]);
  /**
   * What a line comes to. For one checked off before its size was kept, the store's offer with that price says what it
   * is for.
   */
  const comesTo = (x: Item) => {
    const o = x.checked
      ? (ix.offers.get(x.key) ?? []).find(p => p.storeUid === x.boughtAt && p.price === x.price)
      : undefined;
    return estimate(x, o ?? storeInfo(x).pick?.offer, paid.get(x.uid));
  };
  // The dot by the list names: full when connected with everything saved, half while connecting or saving, a ring of
  // dots offline (SyncMark in icons.tsx). The status, on a tap of the dot: a short popup that goes by itself.
  const [scanId, setScanId] = useState(""); // the receipt whose sheet is open, "" for a new one
  const scanNotes = (
    <ScanNotes
      onOpen={id => {
        setScanId(id);
        setSheet("receipt");
      }}
    />
  );
  const waiting = d.waiting ? many(d.waiting, "{n} change waiting to sync", "{n} changes waiting to sync") : "";
  // Says what is confirmed, not just whether a socket is open (release roadmap 1): when the server last proved the list
  // current.
  const checked = t("Last synced {time}.", { time: S.ago(d.confirmedAt) });
  const stale = d.confirmedAt ? checked : "";
  const kept = waiting && `${waiting}.`;
  const conn: { cls: "ok" | "busy" | "off"; text: string } = DEMO
    ? { cls: "ok", text: t("This is a demo. Changes aren't saved.") }
    : d.state === "online" && !d.synced
      ? { cls: "busy", text: d.trouble || t("Syncing…") }
      : d.state === "online"
        ? d.waiting
          ? {
              cls: "busy",
              text: many(d.waiting, "Saving {n} change…", "Saving {n} changes…"),
            }
          : { cls: "ok", text: together(t("Up to date."), checked) }
        : // Offline only once an attempt has failed (attemptFailed in store.ts); until then the dot alone shows it.
          d.state === "connecting"
          ? { cls: "busy", text: together(t("Connecting…"), stale, kept) }
          : { cls: "off", text: together(t("Offline."), stale, kept) };
  const anyOffers = d.storePrices.some(p => p.price >= 0 && p.sizeQty > 0);
  const lastPrice = (key: string) => {
    if (!store) return -1;
    const p = ix.lastPaid.get(`${key}|${store.uid}`);
    return p ? p.price : -1;
  };
  // One notice at a time says what it has to say above the list (up to four of them pushed it off the screen). What is
  // wrong with the household or a change comes first, then who came in, then the rest. A recovery code that is missing
  // is told in one line. Once a few things are here, and there is something to lose, it is told in full, once.
  const wrong = !!d.home?.deleteAt || !!d.trouble || !!d.notice,
    came = d.arrivals.length > 0 && !shopping,
    noCode = d.sealed && !!d.account && !d.account.recoveryAt && !d.codeComing && !shopping && !d.trouble;
  const worth = d.items.length + (d.recipes?.length ?? 0) + (d.meals?.length ?? 0) >= 3,
    codeInFull = noCode && worth && !codeTold.current && !wrong && !came,
    since = d.people?.find(p => p.accountId === d.account?.accountId)?.joinedAt ?? 0,
    tellUnopened =
      !wrong &&
      !came &&
      !codeInFull &&
      !shopping &&
      !!d.home?.goesAfter &&
      !hint.seen("unopened") &&
      since > 0 &&
      Date.now() - since > DAY_MS,
    // To those who were here when it began, and for a while after
    totals = Date.parse(USAGE_FROM),
    tellTotals =
      !wrong &&
      !came &&
      !codeInFull &&
      !tellUnopened &&
      !shopping &&
      !DEMO &&
      since > 0 &&
      since < totals + DAY_MS &&
      Date.now() < totals + 90 * DAY_MS &&
      !hint.seen("totals"),
    mayAsk = !wrong && !came && !codeInFull && !tellUnopened && !tellTotals,
    askTesters = DEMO && offersBeta && !shopping && !hint.seen("beta");
  useEffect(() => {
    if (codeInFull) S.noteHint("code-told");
  }, [codeInFull]);
  // On the tabs, where a thumb reaches it and it pushes no row down
  const recovery = useRecoveryTitle();
  const noCodeBar = noCode && onList && !!current && !selecting && sheet !== "tour";
  useBars(`${tab}|${barOn}|${one}|${selecting}|${noCodeBar}`);
  // A tab's page comes in from the side its button lies on. What is fixed to the screen stays where it is.
  const page = useRef<HTMLElement>(null),
    tabWas = useRef(tab);
  useLayoutEffect(() => {
    const was = tabWas.current;
    tabWas.current = tab;
    if (was === tab || !page.current?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const order = ["list", "shop", "meals", "recipes"],
      from = (order.indexOf(tab) > order.indexOf(was) ? 24 : -24) * along;
    for (const el of page.current.children)
      if (getComputedStyle(el).position !== "fixed")
        el.animate([{ opacity: 0, transform: `translateX(${from}px)` }, {}], {
          duration: 200,
          easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
        });
  }, [tab]);
  return (
    <main className="list" ref={page}>
      {onList && (
        <>
          {current && (
            <ListTitle
              page={one ? t("Lists") : tab === "shop" ? t("Shop") : t("Plan")}
              name={current.name}
              onSheet={setSheet}
            />
          )}
          <header className="tab-row">
            {current && (
              <StoreTabs
                listUid={current.uid}
                stores={stores}
                at={store?.uid ?? ""}
                items={items}
                ix={ix}
                onSheet={setSheet}
              />
            )}
            <SyncDot {...conn} />
          </header>
          {/* A moment's "Saving…" while online stays on the dot: a line here would push every row down under the finger. */}
          {d.state === "offline" && (
            <p className={`state${shopping ? " shop " + conn.cls : ""}`} role="status">
              {conn.text}
            </p>
          )}
          {scanNotes}
          {incoming.length > 0 && onList && (
            <div className="incoming" role="status">
              <span>
                <b>{many(incoming.length, "{n} item added while shopping", "{n} items added while shopping")}</b>
                <span className="incoming-names">
                  <Dots
                    of={incoming.slice(0, 4).map(x => (
                      <Typed key={x.uid}>{x.name}</Typed>
                    ))}
                  />
                  {incoming.length > 4 ? " …" : ""}
                </span>
              </span>
              <button className="plain small" onClick={() => setSheet("incoming")}>
                {t("Review")}
              </button>
            </div>
          )}
          {!!d.home?.deleteAt && (
            <div className="notice" role="alert">
              <span>
                <Careful>
                  {together(
                    t("This household will be deleted on {date}.", { date: dayAndDate(d.home.deleteAt) }),
                    d.home.deleteBy && t("{person} asked for it.", { person: d.home.deleteBy }),
                  )}
                </Careful>
              </span>
              {d.iOwn && (
                <button className="plain small" onClick={() => void S.keepHousehold()} aria-label={t("Keep it")}>
                  {t("Keep")}
                </button>
              )}
            </div>
          )}
          <LeftBehind online={d.state === "online"} inside />
          {came && (
            <div className="hint arrivals" role="status">
              <span>
                {together(
                  ...d.arrivals.map(a => a.text),
                  (d.iOwn || d.arrivals.some(a => (original(a.text) || a.text).startsWith("New sign-in"))) &&
                    t("Don't recognize this? Remove it under More, Household."),
                )}
              </span>
              <button className="plain small" onClick={S.seeArrivals}>
                {t("OK")}
              </button>
            </div>
          )}
          {d.trouble && (
            <div className="notice" role="alert">
              <span>{d.trouble}</span>
            </div>
          )}
          {!d.sealed &&
            d.iOwn &&
            !d.account?.recoveryAt &&
            d.items.length > 0 &&
            !shopping &&
            !hint.seen("recovery") &&
            hint.seen("swipe") && (
              <div className="hint" role="note">
                <span>{t("Create a recovery code to sign in if you lose access to this device.")}</span>
                <button
                  className="plain small"
                  onClick={() => {
                    hint.see("recovery");
                    setSheet("recovery");
                  }}
                  aria-label={t("Create one")}
                >
                  {t("Create")}
                </button>
                <button className="plain small" onClick={() => hint.see("recovery")}>
                  {t("Not now")}
                </button>
              </div>
            )}
          {/* Said once to everyone, but not on their first day (deploy/privacy.html promises to say it in the app). */}
          {tellUnopened && (
            <div className="hint" role="note">
              <span>
                <Careful>
                  {t("If no one in this household opens the app for {time}, the household will be deleted.", {
                    time: inWords(d.home!.goesAfter!),
                  })}
                </Careful>
              </span>
              <button className="plain small" onClick={() => hint.see("unopened")}>
                {t("Got it")}
              </button>
            </div>
          )}
          {/* The privacy policy promises to say in the app when data gets a new use. */}
          {tellTotals && (
            <div className="hint" role="note">
              <span>
                {rich(
                  "Starting {date}, the server counts households, members and devices each day. The totals have no names or ID numbers. {link}",
                  { date: longDate(USAGE_FROM), link: <a href="/privacy#stored">{t("Privacy policy")}</a> },
                )}
              </span>
              <button className="plain small" onClick={() => hint.see("totals")}>
                {t("Got it")}
              </button>
            </div>
          )}
          {mayAsk &&
            !DEMO &&
            d.items.length > 0 &&
            !shopping &&
            mayReport() === "" &&
            !hint.seen("reports") &&
            hint.seen("swipe") &&
            (hint.seen("recovery") || !d.iOwn || !!d.account?.recoveryAt) && (
              <div className="hint" role="note">
                <span>{t("Send error reports? They exclude your account and household IDs.")}</span>
                <button
                  className="plain small"
                  onClick={() => {
                    setMayReport(true);
                    hint.see("reports");
                  }}
                >
                  {t("Allow")}
                </button>
                <button
                  className="plain small"
                  onClick={() => {
                    setMayReport(false);
                    hint.see("reports");
                  }}
                >
                  {t("No")}
                </button>
              </div>
            )}
          {/* The last of the questions, one at a time: after the recovery code and the reports. */}
          {askTesters && <AndroidTest onLater={() => hint.see("beta")} />}
          {mayAsk &&
            offersBeta &&
            !DEMO &&
            !noCode &&
            d.items.length > 0 &&
            !shopping &&
            !hint.seen("beta") &&
            hint.seen("swipe") &&
            mayReport() !== "" && (
              <div className="hint" role="note">
                <span>{t("Help test the Android app.")}</span>
                <a
                  className="plain small"
                  href={BETA_GROUP}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    S.noteHint("beta-group");
                    hint.see("beta");
                  }}
                >
                  {t("Join group")}
                </a>
                <button className="plain small" onClick={() => hint.see("beta")}>
                  {t("Not now")}
                </button>
              </div>
            )}
          {mayAsk && offersBeta && !shopping && hint.seen("beta-group") && !hint.seen("beta-app") && (
            <div className="hint" role="note">
              <span>{t("Joined the group? Get the Android app.")}</span>
              <a
                className="plain small"
                href={BETA_JOIN}
                target="_blank"
                rel="noreferrer"
                onClick={() => hint.see("beta-app")}
              >
                {t("Get app")}
              </a>
              <button className="plain small" onClick={() => hint.see("beta-app")}>
                {t("Not now")}
              </button>
            </div>
          )}
          {d.notice && (
            <div className="notice" role="alert">
              <span>{d.notice}</span>
              <button className="icon small-icon" aria-label={t("Dismiss")} onClick={S.clearNotice}>
                <CloseIcon size={18} />
              </button>
            </div>
          )}
          {current && planning && (
            <AddBox listUid={current.uid} onList={items.filter(x => !x.checked)} known={d.known} />
          )}
          {d.asking && !d.sheets.length && <AskPrice key={d.asking.at} ask={d.asking} />}
          {mayAsk && rows.length > 0 && !shopping && !askTesters && !hint.seen("swipe") && (
            <div className="hint swipe-hint" role="note">
              <span>
                {canBuy
                  ? t("Tap the circle when an item is bought. Tap its name to change it.")
                  : t("Tap an item to change it. Swipe left to remove it from the list.")}
              </span>
              <button className="plain small" onClick={() => hint.see("swipe")}>
                {t("Got it")}
              </button>
            </div>
          )}
          {current && planning && !selecting && (
            <div className="list-tools">
              <button className="plain small" onClick={() => setSheet("past")}>
                {t("History")}
              </button>
              {S.readsReceipts() && (
                <button
                  className="plain small"
                  onClick={() => {
                    setScanId("");
                    setSheet("receipt");
                  }}
                >
                  {t("Scan receipt")}
                </button>
              )}
              {rows.length + bought.length > 0 && (
                <button className="plain small" onClick={() => setSel(new Set())}>
                  {t("Select")}
                </button>
              )}
            </div>
          )}
          {selecting && (
            <div className="list-tools">
              {/* What's on screen: items the store filter hides are never picked unseen. */}
              {(() => {
                const onScreen = [...rows, ...cart, ...(planning ? bought : [])].map(x => x.uid),
                  all = onScreen.length > 0 && onScreen.every(u => sel!.has(u));
                return (
                  <button className="plain small" onClick={() => setSel(new Set(all ? [] : onScreen))}>
                    {all ? t("Select none") : t("Select all")}
                  </button>
                );
              })()}
            </div>
          )}
          {here.length === 0 && (
            <div className="empty">
              <p>{store ? t("Nothing to buy at {store}.", { store: store.name }) : t("Nothing to buy.")}</p>
              {!store && items.length === 0 && (
                <p className="muted">
                  {planning ? t("Type an item in the box above.") : t("Tap the + button to add an item.")}
                </p>
              )}
            </div>
          )}
          <Columns view={`${tab}|${current?.uid}|${store?.uid}`}>
            {shownGroups
              .filter(g => g.items.length)
              .map(g => (
                <section key={g.id} className="group" data-part={g.id} data-count={g.items.length}>
                  <h3 aria-level={2}>
                    {g.icon}
                    {g.name}
                  </h3>
                  <ul className="items">
                    {g.items.map(x => (
                      <Row
                        key={x.uid}
                        item={x}
                        store={store}
                        {...storeInfo(x)}
                        split={one}
                        plan={!canBuy}
                        roomy={roomy}
                        onChecked={uid => {
                          S.startTrip(!!trip);
                          lingerAdd(uid);
                        }}
                        fresh={fresh(x)}
                        selecting={selecting}
                        selected={!!sel?.has(x.uid)}
                        onSelect={() => pick(x.uid)}
                        onLongPress={planning ? () => setSel(new Set([x.uid])) : undefined}
                        lastPrice={away(x) ? -1 : lastPrice(x.key)}
                        total={comesTo(x)}
                        onEdit={() => setSheet({ item: x })}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            {hidden > 0 && current && (
              <button
                className="plain small hidden-note"
                aria-label={many(hidden, "{n} item not shown. Show all stores", "{n} items not shown. Show all stores")}
                onClick={() => S.pickStore(current.uid, "")}
              >
                {many(hidden, "{n} item not shown", "{n} items not shown")}
              </button>
            )}
            {cart.length > 0 && (
              <section className="bought cart" data-part="cart" data-rows="compact" data-count={cart.length}>
                <h2>{t("In the cart ({n})", { n: cart.length })}</h2>
                <ul className="items">
                  {cart.map(x => (
                    <Row
                      key={x.uid}
                      item={x}
                      store={store}
                      {...storeInfo(x)}
                      split={one}
                      lastPrice={-1}
                      total={comesTo(x)}
                      boughtAt={stores.find(s => s.uid === x.boughtAt)}
                      onEdit={() => setSheet({ item: x })}
                      selecting={selecting}
                      selected={!!sel?.has(x.uid)}
                      onSelect={() => pick(x.uid)}
                      onLongPress={planning ? () => setSel(new Set([x.uid])) : undefined}
                    />
                  ))}
                </ul>
              </section>
            )}
            {bought.length > 0 && planning && (
              <section className="bought" data-part="bought" data-count={bought.length}>
                <h2>
                  {t("Recently bought")}{" "}
                  <button className="plain small" onClick={() => current && S.clearChecked(current.uid)}>
                    {t("Clear")}
                  </button>
                </h2>
                <ul className="items">
                  {bought.map(x => (
                    <Row
                      key={x.uid}
                      item={x}
                      roomy={roomy}
                      store={store}
                      {...storeInfo(x)}
                      split={one}
                      lastPrice={-1}
                      total={comesTo(x)}
                      boughtAt={stores.find(s => s.uid === x.boughtAt)}
                      onEdit={() => setSheet({ item: x })}
                      selecting={selecting}
                      selected={!!sel?.has(x.uid)}
                      onSelect={() => pick(x.uid)}
                      onLongPress={() => setSel(new Set([x.uid]))}
                    />
                  ))}
                </ul>
              </section>
            )}
          </Columns>
          {selecting && <div className="select-space" aria-hidden />}
        </>
      )}
      {!onList && scanNotes}
      {tab === "recipes" && current && <RecipeBox onImport={() => setSheet("importrecipes")} />}
      {tab === "meals" && current && <MealPlan />}
      {sheet === "receipt" && current && (
        <ReceiptSheet listUid={current.uid} scanId={scanId} onScan={setScanId} onClose={() => setSheet(null)} />
      )}
      {sheet === "menu" && <MenuSheet onPick={setSheet} onClose={() => setSheet(null)} />}
      {sheet === "phone" && <PhoneSheet onClose={() => setSheet(null)} />}
      {sheet === "access" && <AccessSheet onClose={() => setSheet(null)} />}
      {sheet === "help" && <HelpSheet onTour={() => setSheet("tour")} onClose={() => setSheet(null)} />}
      {sheet === "tabsnews" && <TabsNews onClose={() => setSheet(null)} />}
      {sheet === "tour" && (
        <Tour
          onTab={setTourAt}
          onClose={() => {
            setTourAt(null);
            hint.see("tour");
            setSheet(null);
          }}
        />
      )}
      {sheet === "feedback" && <FeedbackSheet onClose={() => setSheet(null)} />}
      {sheet === "about" && <AboutSheet onClose={() => setSheet(null)} />}
      {sheet === "view" && <ViewSheet anyOffers={anyOffers} allStores={!store} onClose={() => setSheet(null)} />}
      {sheet === "picklist" && <PickListSheet at={current?.uid} onSheet={setSheet} onClose={() => setSheet(null)} />}
      {sheet === "editlists" && <EditListsSheet onSheet={setSheet} onClose={() => setSheet(null)} />}
      {sheet === "newlist" && <NewListSheet onClose={() => setSheet(null)} />}
      {sheet === "add" && current && (
        <AddSheet
          list={current}
          items={items.filter(x => !x.checked)}
          known={d.known}
          onClose={() => setSheet(null)}
          onAdded={name => {
            setSheet(null);
            setAdded(name);
          }}
          onPast={() => setSheet("past")}
        />
      )}
      <p className="visually-hidden" role="status">
        {added && t("Added {added}", { added })}
      </p>
      {sheet === "past" && current && <PastSheet list={current} onClose={() => setSheet(null)} />}
      {selecting && current && (
        <SelectBar
          items={picked}
          list={current}
          lists={d.lists}
          sections={walkingOrder(d.sections, undefined)}
          store={store}
          canBuy={canBuy}
          going={!!trip}
          onEdit={x => setSheet({ item: x })}
          onMerge={() => setSheet({ merge: picked })}
          onDone={() => setSel(null)}
        />
      )}
      {current && !sheet && onList && !selecting && (
        <AddButton
          listName={current.name}
          onTap={() => setSheet("add")}
          lift={!!d.undo}
          above={barOn ? ".tripbar" : ""}
          note={noCodeBar ? (codeInFull ? "full" : "line") : ""}
          inBar={barOn}
        />
      )}
      {barOn && current && !selecting && (
        <TripBar
          items={items}
          hereUids={new Set(here.map(x => x.uid))}
          grayUids={gray}
          storeName={store?.name ?? ""}
          trip={trip}
          estimate={x => {
            const o = storeInfo(x).pick?.offer,
              n = comesTo(x);
            return n === null ? null : { n, currency: S.currencyAt(x.price >= 0 ? x.boughtAt : o?.storeUid) };
          }}
          onDone={() => setSheet("checkout")}
        />
      )}
      {sheet === "incoming" && (
        <Sheet
          title={t("Added while shopping")}
          onClose={() => {
            S.seeIncoming();
            setSheet(null);
          }}
        >
          <ul className="plainlist checkout-left">
            {incoming.map(x => (
              <li key={x.uid}>
                <b>
                  <Typed>{x.name}</Typed>
                </b>
                {amount(x.qty, x.unit) && <span className="qty"> {amount(x.qty, x.unit)}</span>}
                <span className="muted">
                  {" "}
                  · {commas(x.askedBy || t("someone"), S.ago(x.askedAt))}
                  {d.sections.find(s => s.uid === x.sectionUid)
                    ? ` · ${sectionName(d.sections.find(s => s.uid === x.sectionUid)!.name)}`
                    : ""}
                  {!store || here.includes(x)
                    ? ""
                    : ix.notAt.has(`${x.key}|${store.uid}`)
                      ? ` · ${t("not sold at {store}", { store: store.name })}`
                      : ` · ${t("for another store")}`}
                </span>
              </li>
            ))}
          </ul>
          <button
            className="primary"
            onClick={() => {
              S.seeIncoming();
              setSheet(null);
            }}
          >
            {t("Got it")}
          </button>
        </Sheet>
      )}
      {sheet === "checkout" && trip && (
        <CheckoutSheet
          items={items}
          trip={trip}
          me={d.me?.name ?? ""}
          onBack={() => setSheet(null)}
          onEnd={() => {
            setSheet(null);
            S.endTrip();
          }}
        />
      )}
      <Timers
        onOpen={uid => {
          setSheet(null);
          S.showRecipe(uid);
        }}
      />
      {noCodeBar && (
        <div className="nocode" role="note">
          <span>
            {!codeInFull
              ? t("No recovery code")
              : (d.people?.length ?? 0) < 2 && d.account!.phones.length < 2
                ? t("No recovery code. Household can't be recovered if this device is lost.")
                : t("No recovery code. Without one, you could lose access to your household.")}
          </span>
          <button className="plain small" onClick={() => setSheet("recovery")} aria-label={t("Create a recovery code")}>
            {t("Create")}
          </button>
        </div>
      )}
      <BottomBar
        tab={tab}
        sheet={tourAt === "more" ? "menu" : typeof sheet === "string" ? sheet : null}
        onSheet={setSheet}
      />
      {(sheet === "import" || sheet === "importrecipes") && current && (
        <ImportAndSort
          key={sheet}
          start={sheet === "importrecipes" ? "recipes" : ""}
          listUid={current.uid}
          onClose={() => setSheet(null)}
          onRecipes={() => {
            setSheet(null);
            S.setTab("recipes");
          }}
        />
      )}
      {sheet === "recovery" && (
        <Sheet title={recovery} close={t("Later")} onClose={() => setSheet(null)}>
          <Recovery onDone={() => setSheet(null)} />
        </Sheet>
      )}
      {sheet === "household" && <HouseholdSheet onClose={() => setSheet(null)} />}
      {sheet === "settings" && <SettingsSheet onClose={() => setSheet(null)} />}
      {sheet === "lists" && <ListsSheet onClose={() => setSheet(null)} />}
      {sheet === "store" && <AddStoreSheet onClose={() => setSheet(null)} />}
      {sheet && typeof sheet === "object" && "item" in sheet && (
        <EditSheet item={sheet.item} store={store} onClose={() => setSheet(null)} />
      )}
      {sheet && typeof sheet === "object" && "merge" in sheet && (
        <MergeSheet
          items={sheet.merge}
          onDone={() => {
            setSheet(null);
            setSel(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {d.undo && (
        <div
          className={`undo${barOn && !selecting ? " above-trip" : selecting ? " above-select" : ""}${d.undoOver ? " over" : ""}`}
          role="status"
        >
          {d.undo}
          {d.canUndo && (
            <button className="plain small" onClick={S.undoRemove}>
              {t("Undo")}
            </button>
          )}
        </div>
      )}
    </main>
  );
}
