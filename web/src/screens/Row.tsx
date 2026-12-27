// One item in a list, and the bar for several picked at once.
import { useState, useRef } from "react";
import { Typed } from "./fields.tsx";
import { unitPrice } from "../../../shared/sizes.ts";
import { weighed } from "../../../shared/totals.ts";
import { about, perUnit, money, sizeText } from "../format.ts";
import type { List, Section } from "../overlay.ts";
import { amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item, Store } from "../store.ts";
import { CheckIcon, TrashIcon, BookIcon, OpenIcon, MoreIcon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";

/**
 * What Select does with the items picked: edit one or merge several, check off, move to another list, file in a section,
 * remove.
 */
export function SelectBar({
  items,
  list,
  lists,
  sections,
  store,
  canBuy,
  going,
  onEdit,
  onMerge,
  onDone,
}: {
  items: Item[];
  list: List;
  lists: List[];
  sections: Section[];
  store?: Store;
  canBuy: boolean;
  /** A trip is on. */ going: boolean;
  onEdit: (x: Item) => void;
  onMerge: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState<"" | "move" | "section">("");
  const n = items.length,
    none = n === 0;
  const allBought = n > 0 && items.every(x => x.checked);
  const others = lists.filter(l => l.uid !== list.uid);
  const finish = () => {
    setOpen("");
    onDone();
  };
  return (
    <div className="selectbar" role="toolbar" aria-label="Selected items">
      {open === "move" && (
        <div className="select-pick" role="group" aria-label="Move to which list">
          {others.map(l => (
            <button
              key={l.uid}
              className="chip small"
              onClick={() => {
                S.moveItems(items, l.uid, l.name);
                finish();
              }}
            >
              <Typed>{l.name}</Typed>
            </button>
          ))}
        </div>
      )}
      {open === "section" && (
        <div className="select-pick" role="group" aria-label="Which section">
          {sections.map(sec => (
            <button
              key={sec.uid}
              className="chip small"
              onClick={() => {
                S.setSections(items, sec.uid);
                finish();
              }}
            >
              {sec.name}
            </button>
          ))}
        </div>
      )}
      <div className="select-row">
        <span className="select-count" role="status">
          {n} selected
        </span>
        <button className="plain small" onClick={onDone}>
          Done
        </button>
      </div>
      <div className="select-actions">
        {n < 2 ? (
          <button
            disabled={none}
            onClick={() => {
              onEdit(items[0]);
              onDone();
            }}
          >
            Edit
          </button>
        ) : (
          <button
            disabled={new Set(items.map(x => x.key)).size < 2} // one item can be on the list and among the bought
            onClick={onMerge}
          >
            Merge
          </button>
        )}
        {(canBuy || allBought) && (
          <button
            disabled={none}
            onClick={() => {
              if (!allBought) S.startTrip(going);
              S.checkItems(items, !allBought, store?.uid ?? "");
              finish();
            }}
          >
            {allBought ? "Back on list" : "Bought"}
          </button>
        )}
        {others.length > 0 && (
          <button
            disabled={none}
            aria-expanded={open === "move"}
            className={open === "move" ? "on" : ""}
            onClick={() => setOpen(open === "move" ? "" : "move")}
          >
            Move
          </button>
        )}
        {sections.length > 0 && (
          <button
            disabled={none}
            aria-expanded={open === "section"}
            className={open === "section" ? "on" : ""}
            onClick={() => setOpen(open === "section" ? "" : "section")}
          >
            Section
          </button>
        )}
        <button
          disabled={none}
          onClick={() => {
            S.removeItems(items);
            finish();
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}

/** Several items picked on the list become one: which name stays, and what happens to the others. */
export function MergeSheet({ items, onDone, onClose }: { items: Item[]; onDone: () => void; onClose: () => void }) {
  const apart = [...new Map(items.map(x => [x.key, x])).values()],
    [key, setKey] = useState(apart[0]?.key),
    keep = apart.find(x => x.key === key);
  if (!keep) return null;
  return (
    <Sheet title="Merge" onClose={onClose} close="Cancel">
      <h3>Keep</h3>
      <div className="chipwrap names" role="group" aria-label="Name to keep">
        {apart.map(x => (
          <button
            key={x.key}
            className={x === keep ? "chip small on" : "chip small"}
            aria-pressed={x === keep}
            onClick={() => setKey(x.key)}
          >
            <Typed>{x.name}</Typed>
          </button>
        ))}
      </div>
      <p className="muted small-note">
        {apart.length === 2
          ? `${apart.find(x => x !== keep)!.name} becomes an alternate name for ${keep.name}. Its`
          : `The others become alternate names for ${keep.name}. Their`}{" "}
        products, prices and purchases move there. This can't be undone.
      </p>
      <button
        className="primary"
        aria-label={`Merge into ${keep.name}`}
        onClick={() => {
          for (const x of apart) if (x !== keep) S.setAlso(keep.name, x.name, true);
          onDone();
        }}
      >
        Merge
      </button>
    </Sheet>
  );
}

const SWIPE = 90; // pixels a row has to travel to count as a swipe

/**
 * A row of the list. Swipe right: bought (or back on the list, for a bought item). Swipe left: remove. Tap: bought. In
 * Plan an open item has no box: a tap opens it.
 */
type Pick = {
  offer: S.StorePrice;
  per: ReturnType<typeof unitPrice>;
  store: string;
  /** Reckoned by the last purchase, not by a price that store has now. */ last: boolean;
  /** The item has a price by the pound. */ pound: boolean;
};

export function Row({
  item,
  store,
  plan,
  total,
  option,
  only,
  away,
  named,
  pick,
  lastPrice,
  boughtAt,
  onEdit,
  onChecked,
  fresh,
  selecting,
  selected,
  onSelect,
  onLongPress,
}: {
  item: Item;
  store?: Store;
  plan?: boolean;
  /** What the line comes to, or came to. */ total?: number | null;
  option?: S.Option;
  only?: Store;
  /** With a store picked, an item for others: their names. */ away?: string;
  named?: S.StorePrice;
  pick?: Pick | null;
  lastPrice: number;
  boughtAt?: Store;
  onEdit: () => void;
  onChecked?: (uid: string) => void;
  fresh?: boolean;
  selecting?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onLongPress?: () => void;
}) {
  // An open item's price: the chosen offer ("$5.98 at Sam's Club · 96 fl oz · 6.2¢/oz", "$3.49/lb"), else its own, else
  // the last paid here.
  const o = pick?.offer,
    byPound = !!o && !o.pack && o.sizeQty === 1 && o.sizeUnit === "lb" && S.region().measures === "us";
  const priceSize = o && !byPound ? sizeText(o.sizeQty > 0 ? { qty: o.sizeQty, unit: o.sizeUnit } : null, o.pack) : "",
    per = o && !byPound ? about(o, perUnit(pick!.per, o.storeUid, pick!.pound)) : "";
  // A package of something weighed costs that only once: the next one weighs something else.
  const was =
    !!o && (pick!.last || (o.sizeQty === 0 && weighed(item.unit) && (o.source === "receipt" || o.source === "paid")));
  // What the line comes to, where that isn't the price beside it: a wrong amount or size shows here.
  const whole =
    !item.checked && typeof total === "number" && total !== (o ? o.price : item.price)
      ? money(total, o ? o.storeUid : item.boughtAt)
      : "";
  const priceAtStore = o && pick!.store ? ` at ${pick!.store}` : "";
  const priceNote = o
    ? `${money(o.price, o.storeUid)}${byPound ? "/lb" : ""}${was ? " last time" : ""}`
    : item.price >= 0
      ? money(item.price, item.boughtAt)
      : lastPrice >= 0
        ? `${money(lastPrice, store?.uid)} last time`
        : "";
  const shown = o?.product ? o : (named ?? undefined);
  const product = shown?.product || option?.product || "";
  const productUrl = shown?.product ? shown.url : (option?.url ?? "");
  const [dx, setDx] = useState(0);
  // Swiped off (as in AnyList): the row slides out the side it went, then its space closes, then it leaves the list.
  const [gone, setGone] = useState<"" | "out" | "closing">("");
  const li = useRef<HTMLLIElement>(null);
  const swipeAway = () => {
    setGone("out");
    setDx(-(li.current?.offsetWidth ?? 400));
    setTimeout(() => {
      const el = li.current;
      if (el) el.style.height = el.offsetHeight + "px";
      requestAnimationFrame(() => {
        setGone("closing");
        setTimeout(() => S.removeItem(item), 200);
      });
    }, 160);
  };
  const g = useRef({ x: 0, y: 0, on: false, horizontal: false, decided: false, swiped: false });
  const open = !!plan && !item.checked; // in Plan and still to get: not checked off here
  const toggle = () => {
    if (!item.checked) onChecked?.(item.uid);
    S.checkItem(item.uid, !item.checked, item.checked ? "" : (store?.uid ?? ""));
  };
  // A long press (half a second, finger still) starts Select with this row. Selecting, a tap picks the row and swipes
  // are off.
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unpress = () => {
    if (press.current) {
      clearTimeout(press.current);
      press.current = null;
    }
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || selecting) return;
    g.current = { x: e.clientX, y: e.clientY, on: true, horizontal: false, decided: false, swiped: false };
    if (onLongPress)
      press.current = setTimeout(() => {
        press.current = null;
        const s = g.current;
        s.on = false;
        s.swiped = true; // the click that follows the lift does nothing
        navigator.vibrate?.(12);
        onLongPress();
      }, 500);
  };
  const move = (e: React.PointerEvent) => {
    const s = g.current;
    if (!s.on) return;
    const mx = e.clientX - s.x,
      my = e.clientY - s.y;
    if (Math.abs(mx) > 10 || Math.abs(my) > 10) unpress();
    if (!s.decided && (Math.abs(mx) > 10 || Math.abs(my) > 10)) {
      s.decided = true;
      s.horizontal = Math.abs(mx) > Math.abs(my);
      if (s.horizontal) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (s.horizontal) setDx(open ? Math.min(0, mx) : mx);
  };
  // Only lifting the finger acts, measured where it lifted. A cancelled touch (the phone took it for a scroll) slides
  // back.
  const up = (e: React.PointerEvent) => {
    unpress();
    const s = g.current;
    if (s.swiped && !s.on) {
      setTimeout(() => {
        s.swiped = false;
      }, 0);
      return;
    }
    if (!s.on) return;
    s.on = false;
    if (s.horizontal) {
      s.swiped = true;
      const moved = e.clientX - s.x;
      // a short buzz where phones allow it (Android)
      if (Math.abs(moved) > SWIPE && !(open && moved > 0)) navigator.vibrate?.(12);
      setTimeout(() => {
        s.swiped = false;
      }, 0);
      if (moved < -SWIPE) {
        swipeAway();
        return;
      }
      if (moved > SWIPE && !open) toggle();
    }
    setDx(0);
  };
  const cancel = () => {
    unpress();
    const s = g.current;
    if (s.horizontal) {
      s.swiped = true;
      setTimeout(() => {
        s.swiped = false;
      }, 0);
    }
    s.on = false;
    setDx(0);
  };
  // Past the distance the color fills in: letting go there acts; sliding back first does nothing.
  const tint = `swipe-bg${dx > 0 ? " right" : dx < 0 ? " left" : ""}${Math.abs(dx) > SWIPE ? " armed" : ""}`;
  return (
    <li
      ref={li}
      className={
        (item.checked ? "row done" : "row") +
        (away === undefined ? "" : " away") +
        (fresh ? " fresh" : "") +
        (gone ? " gone " + gone : "") +
        (selecting ? " selecting" : "") +
        (selected ? " selected" : "")
      }
      onContextMenu={e => {
        if (onLongPress || selecting) e.preventDefault();
      }}
      data-uid={item.uid}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onClickCapture={e => {
        if (g.current.swiped) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      <div className={tint} aria-hidden>
        <span>
          <CheckIcon size={20} /> {item.checked ? "Back on list" : "Bought"}
        </span>
        <span>
          Remove <TrashIcon size={20} />
        </span>
      </div>
      <div
        className="row-inner"
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx && !gone ? "none" : undefined }}
      >
        <button
          className={open && !selecting ? "check open" : "check"}
          onClick={selecting ? onSelect : open ? onEdit : toggle}
          {...(open && !selecting ? {} : { role: "checkbox", "aria-checked": selecting ? !!selected : item.checked })}
        >
          {selecting ? (
            <span className="box pick" aria-hidden>
              {selected ? <CheckIcon size={16} /> : null}
            </span>
          ) : (
            !open && (
              <span className="box" aria-hidden>
                {item.checked ? <CheckIcon size={16} /> : null}
              </span>
            )
          )}
          <span className="name">
            <span>
              <span className="what">
                <Typed>{item.name}</Typed>
              </span>
              {amount(item.qty, item.unit) && (
                <>
                  {" "}
                  <span className="qty">{amount(item.qty, item.unit)}</span>
                </>
              )}
              {item.recipes?.length ? (
                <span
                  className="for"
                  role="img"
                  aria-label={`For ${item.recipes.map(r => r.name).join(", ")}`}
                  title={item.recipes.map(r => r.name).join(", ")}
                >
                  <BookIcon size={14} />
                </span>
              ) : null}
              {fresh && <span className="new-tag">New</span>}
            </span>
            {item.note && (
              <span className="note">
                <Typed>{item.note}</Typed>
              </span>
            )}
            {/* The store with the best price is by the price; the item's own one where there is none */}
            {!item.checked && !o && (away || (only && only.uid !== store?.uid)) && (
              <span className="note store">{away || only!.name}</span>
            )}
            {!item.checked && priceNote && (
              <span className="note price">
                <b className="one">{priceNote}</b>
                {(priceAtStore || priceSize || per) && (
                  <span className="more">
                    {priceAtStore}
                    {priceSize && ` · ${priceSize}`}
                    {per && (
                      <>
                        {" "}
                        · <b>{per}</b>
                      </>
                    )}
                  </span>
                )}
                {whole && (
                  <>
                    <span className="more"> · </span>
                    <b className="sum">
                      {whole}
                      <span className="more"> total</span>
                    </b>
                  </>
                )}
              </span>
            )}
            {item.checked && boughtAt && (
              <span className="note paid">
                <Typed>{boughtAt.name}</Typed>
                {typeof total === "number" ? `, ${item.price < 0 ? "about " : ""}${money(total, item.boughtAt)}` : ""}
              </span>
            )}
          </span>
        </button>
        {productUrl && !item.checked && !selecting && (
          <a
            className="edit"
            href={productUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              const at = shown?.storeUid ?? option?.storeUid ?? "";
              if (at) S.noteOpened(item.name, at, product ?? "", productUrl);
            }}
            aria-label={`Open ${product}`}
            title="Open the product page"
          >
            <OpenIcon size={18} />
          </a>
        )}
        {item.checked && boughtAt && item.price < 0 && !selecting && (
          <button className="plain small" onClick={onEdit}>
            Add price
          </button>
        )}
        {!selecting && (
          <button className="edit" aria-label={`Edit ${item.name}`} title="Edit" onClick={onEdit}>
            <MoreIcon size={20} />
          </button>
        )}
      </div>
    </li>
  );
}
