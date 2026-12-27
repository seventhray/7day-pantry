// A shopping trip: the bar with its total, and Done shopping.
import { useState, useEffect } from "react";
import { Typed } from "./fields.tsx";
import { sums } from "../format.ts";
import { amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { Sheet } from "./Sheet.tsx";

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
  const t = {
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
      t.cartN++;
      if (e === null) t.cartUnpriced++;
      else count(t.cart, e);
    } else if (grayUids.has(x.uid)) t.others++;
    else if (!hereUids.has(x.uid)) t.hidden++;
    else {
      const e = estimate(x);
      t.leftN++;
      if (e === null) t.unpriced++;
      else count(t.left, e);
    }
  }
  const at = storeName ? ` at ${storeName}` : "",
    open = t.leftN ? `${t.leftN} ${t.leftN === 1 ? "item" : "items"}${at}` : `Nothing left${at}`;
  const more = [
      t.left.size ? `about ${sums(t.left)}` : "",
      t.unpriced ? `${t.unpriced} with no price` : "",
      t.others ? `${t.others} for other stores` : "",
      t.hidden ? `${t.hidden} not shown` : "",
    ]
      .filter(Boolean)
      .join(", "),
    rest = [open, more].filter(Boolean).join(", ");
  if (thin)
    return (
      <p className="tripbar thin" role="status" aria-label="Cart total">
        <span>
          {t.cart.size
            ? `${sums(t.cart)} in the cart (${t.cartN})${t.cartUnpriced ? ` · ${t.cartUnpriced} with no price` : ""}`
            : `${t.cartN} in the cart`}
        </span>
      </p>
    );
  if (!trip)
    return (
      <div className="tripbar" role="status" aria-label="List total">
        <div className="trip-sums">
          <span>
            <b>{open}</b>
          </span>
          {more && <span className="muted">{`${more[0]!.toUpperCase()}${more.slice(1)}`}</span>}
        </div>
      </div>
    );
  return (
    <div className="tripbar" role="status" aria-label="Trip total">
      <div className="trip-sums">
        <span>
          {t.cartN && !t.cart.size ? (
            <>
              <b>{t.cartN}</b> in the cart
            </>
          ) : (
            <>
              <b>{sums(t.cart)}</b> in the cart ({t.cartN}
              {t.cartUnpriced ? `, ${t.cartUnpriced} with no price` : ""})
            </>
          )}
        </span>
        <span className="muted">{rest}</span>
      </div>
      <button className="primary small" onClick={onDone}>
        Done shopping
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
    <Sheet title="Done shopping?" onClose={onBack} close="Back">
      {!check && (
        <p className="checkout-line busy" role="status">
          Checking…
        </p>
      )}
      {check && (
        <div role="status">
          <ul className="plainlist checkout-checks">
            <li className={check.reached ? "ok" : "warn"}>
              {check.reached
                ? "List is up to date."
                : state === "online"
                  ? trouble || "This device doesn't have the latest changes yet."
                  : "No connection."}
            </li>
            <li className={check.saved ? "ok" : "warn"}>
              {check.saved ? "All changes saved." : "Some changes haven't synced yet."}
            </li>
          </ul>
        </div>
      )}
      {check && !check.reached && (
        <button className="plain small" onClick={() => run(true)}>
          Retry
        </button>
      )}
      <p className="muted">{bought} bought on this trip.</p>
      <div className="inline">
        <button className="primary" disabled={!check} onClick={onEnd}>
          End trip
        </button>
        <button className="plain" onClick={onBack}>
          Keep shopping
        </button>
      </div>
      {left.length > 0 ? (
        <>
          <h3>Still on the list ({left.length})</h3>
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
                    · added {S.ago(x.addedAt)}
                    {x.addedBy && x.addedBy !== me ? ` by ${x.addedBy}` : ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>Everything on the list is checked off.</p>
      )}
    </Sheet>
  );
}
