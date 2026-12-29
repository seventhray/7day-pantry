// A shopping trip: the bar with its total, and Done shopping.
import { useState, useEffect } from "react";
import { DEMO } from "../demo-apart.ts";
import { Typed } from "./fields.tsx";
import { sums } from "../format.ts";
import { amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { Sheet } from "./Sheet.tsx";
import { figures } from "../locale.ts";
import { commas, many, t, titled } from "../words.ts";
import { rich } from "./rich.tsx";

/** The trip's running total, above the tabs: in the cart, about what is left, and how many have no price yet. */
export function TripBar({
  thin,
  items,
  hereUids,
  grayUids,
  storeName,
  trip,
  estimate,
  onDone,
}: {
  /** One small line and no button. */ thin: boolean;
  items: Item[];
  /** To get at the store picked. */ hereUids: Set<string>;
  /** For other stores, and on the list in gray. */ grayUids: Set<string>;
  storeName: string;
  /** None yet: what is to get, and nothing to be done with. */ trip: S.Trip | null;
  estimate: (x: Item) => { n: number; currency: string } | null;
  onDone: () => void;
}) {
  // One pass for every figure. With a store picked, the items are that store's; the rest
  // of the list is named apart, so an empty store never reads as items left.
  const sum = {
    cart: new Map<string, number>(),
    cartN: 0,
    left: new Map<string, number>(),
    leftN: 0,
    unpriced: 0,
    cartUnpriced: 0,
    others: 0,
    hidden: 0,
  };
  const count = (m: Map<string, number>, e: { n: number; currency: string }) =>
    m.set(e.currency, (m.get(e.currency) ?? 0) + e.n);
  for (const x of items) {
    if (x.checked) {
      if (!trip || x.checkAt < trip.since) continue;
      const e = estimate(x);
      sum.cartN++;
      if (e === null) sum.cartUnpriced++;
      else count(sum.cart, e);
    } else if (grayUids.has(x.uid)) sum.others++;
    else if (!hereUids.has(x.uid)) sum.hidden++;
    else {
      const e = estimate(x);
      sum.leftN++;
      if (e === null) sum.unpriced++;
      else count(sum.left, e);
    }
  }
  const open = sum.leftN
    ? storeName
      ? many(sum.leftN, "{n} item at {store}", "{n} items at {store}", { store: storeName })
      : many(sum.leftN, "{n} item", "{n} items")
    : storeName
      ? t("Nothing left at {store}", { store: storeName })
      : t("Nothing left");
  const more = commas(
      sum.left.size ? t("about {price}", { price: sums(sum.left) }) : "",
      sum.unpriced ? t("{n} with no price", { n: sum.unpriced }) : "",
      sum.others ? t("{n} for other stores", { n: sum.others }) : "",
      sum.hidden ? t("{n} not shown", { n: sum.hidden }) : "",
    ),
    rest = commas(open, more);
  if (thin)
    return (
      <p className="tripbar thin" role="status" aria-label={t("Cart total")}>
        <span>
          {sum.cart.size
            ? `${t("{price} in the cart ({n})", { price: sums(sum.cart), n: sum.cartN })}${sum.cartUnpriced ? ` · ${t("{n} with no price", { n: sum.cartUnpriced })}` : ""}`
            : t("{n} in the cart", { n: sum.cartN })}
        </span>
      </p>
    );
  if (!trip)
    return (
      <div className="tripbar" role="status" aria-label={t("List total")}>
        <div className="trip-sums">
          <span>
            <b>{open}</b>
          </span>
          {more && <span className="muted">{titled(more)}</span>}
        </div>
      </div>
    );
  const all = sum.cartN + sum.leftN;
  return (
    <div className="tripbar" role="status" aria-label={t("Trip total")}>
      {all > 0 && (
        <div
          className="trip-way"
          role="progressbar"
          aria-label={t("In the cart")}
          aria-valuemin={0}
          aria-valuemax={all}
          aria-valuenow={sum.cartN}
          aria-valuetext={t("{n} of {all}", { n: sum.cartN, all })}
        >
          <span style={{ width: `${(100 * sum.cartN) / all}%` }} />
        </div>
      )}
      <div className="trip-sums">
        <span>
          {sum.cartN && !sum.cart.size
            ? rich("{n} in the cart", { n: <b>{figures(sum.cartN)}</b> })
            : sum.cartUnpriced
              ? rich("{price} in the cart ({n}, {unpriced} with no price)", {
                  price: <b>{sums(sum.cart)}</b>,
                  n: sum.cartN,
                  unpriced: sum.cartUnpriced,
                })
              : rich("{price} in the cart ({n})", { price: <b>{sums(sum.cart)}</b>, n: sum.cartN })}
        </span>
        <span className="muted">{rest}</span>
      </div>
      <button className="primary outline small" onClick={onDone}>
        {t("Done shopping")}
      </button>
    </div>
  );
}

/**
 * Done shopping checks before it ends the trip (release roadmap 1): the server answers, every change from this phone is
 * saved, and what is still on the list shows, newest additions marked. Nothing here stops a change a second later; it
 * ends the doubt about whether the shopper was looking at an old list.
 */
export function CheckoutSheet({
  items,
  trip,
  me,
  onBack,
  onEnd,
}: {
  items: Item[];
  trip: S.Trip;
  me: string;
  onBack: () => void;
  onEnd: () => void;
}) {
  const [check, setCheck] = useState<null | { reached: boolean; saved: boolean }>(null);
  const run = (again = false) => {
    setCheck(null);
    void S.verify(again).then(setCheck);
  };
  useEffect(() => run(), []);
  const { state, trouble } = S.useList();
  useEffect(() => {
    if (state === "online" && check && !check.reached) run();
  }, [state]); // the connection came back
  const left = items.filter(x => !x.checked).sort((a, b) => b.addedAt - a.addedAt);
  const bought = items.filter(x => x.checked && x.checkAt >= trip.since).length;
  const recent = (x: Item) => Date.now() - x.addedAt < 15 * 60_000 || x.addedAt > trip.since;
  return (
    <Sheet title={t("Done shopping?")} onClose={onBack} close={t("Back")}>
      {!check && (
        <p className="checkout-line busy" role="status">
          {t("Checking…")}
        </p>
      )}
      {check && !DEMO && (
        <div role="status">
          <ul className="plainlist checkout-checks">
            <li className={check.reached ? "ok" : "warn"}>
              {check.reached
                ? t("List is up to date.")
                : state === "online"
                  ? trouble || t("This device doesn't have the latest changes yet.")
                  : t("No connection.")}
            </li>
            <li className={check.saved ? "ok" : "warn"}>
              {check.saved ? t("All changes saved.") : t("Some changes haven't synced yet.")}
            </li>
          </ul>
        </div>
      )}
      {check && !check.reached && (
        <button className="plain small" onClick={() => run(true)}>
          {t("Retry")}
        </button>
      )}
      <p className="muted">{t("{bought} bought on this trip.", { bought })}</p>
      <div className="inline">
        <button className="primary" disabled={!check} onClick={onEnd}>
          {t("End trip")}
        </button>
        <button className="plain" onClick={onBack}>
          {t("Keep shopping")}
        </button>
      </div>
      {left.length > 0 ? (
        <>
          <h3>{t("Still on the list ({n})", { n: left.length })}</h3>
          <ul className="plainlist checkout-left">
            {left.map(x => (
              <li key={x.uid}>
                <b>
                  <Typed>{x.name}</Typed>
                </b>
                {amount(x.qty, x.unit) && <span className="qty"> {amount(x.qty, x.unit)}</span>}
                {recent(x) && (
                  <span className="muted">
                    {" "}
                    ·{" "}
                    {x.addedBy && x.addedBy !== me
                      ? t("added {when} by {person}", { when: S.ago(x.addedAt), person: x.addedBy })
                      : t("added {when}", { when: S.ago(x.addedAt) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{t("Everything on the list is checked off.")}</p>
      )}
    </Sheet>
  );
}
