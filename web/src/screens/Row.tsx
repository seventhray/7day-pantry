// One item in a list, and the bar for several picked at once.
import { Fragment, useState, useRef } from "react";
import { Typed, Careful } from "./fields.tsx";
import { unitPrice } from "../../../shared/sizes.ts";
import { weighed } from "../../../shared/totals.ts";
import { about, byTheLb, perUnit, money, sizeText } from "../format.ts";
import type { List, Section } from "../overlay.ts";
import { figures } from "../locale.ts";
import { amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item, Store } from "../store.ts";
import { CheckIcon, TrashIcon, BookIcon, OpenIcon, MoreIcon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";
import { along, apart, commas, t } from "../words.ts";
import { sectionName } from "../section-names.ts";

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
    <div className="selectbar" role="toolbar" aria-label={t("Selected items")}>
      {open === "move" && (
        <div className="select-pick" role="group" aria-label={t("Move to which list")}>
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
        <div className="select-pick" role="group" aria-label={t("Which section")}>
          {sections.map(sec => (
            <button
              key={sec.uid}
              className="chip small"
              onClick={() => {
                S.setSections(items, sec.uid);
                finish();
              }}
            >
              {sectionName(sec.name)}
            </button>
          ))}
        </div>
      )}
      <div className="select-row">
        <span className="select-count" role="status">
          {t("{n} selected", { n })}
        </span>
        <button className="plain small" onClick={onDone}>
          {t("Done")}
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
            {t("Edit")}
          </button>
        ) : (
          <button
            disabled={new Set(items.map(x => x.key)).size < 2} // one item can be on the list and among the bought
            onClick={onMerge}
          >
            {t("Merge")}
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
            {allBought ? t("Back on list") : t("Bought")}
          </button>
        )}
        {others.length > 0 && (
          <button
            disabled={none}
            aria-expanded={open === "move"}
            className={open === "move" ? "on" : ""}
            onClick={() => setOpen(open === "move" ? "" : "move")}
          >
            {t("Move")}
          </button>
        )}
        {sections.length > 0 && (
          <button
            disabled={none}
            aria-expanded={open === "section"}
            className={open === "section" ? "on" : ""}
            onClick={() => setOpen(open === "section" ? "" : "section")}
          >
            {t("Section")}
          </button>
        )}
        <button
          disabled={none}
          onClick={() => {
            S.removeItems(items);
            finish();
          }}
        >
          {t("Remove")}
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
    <Sheet title={t("Merge")} onClose={onClose} close={t("Cancel")}>
      <h3>{t("Keep")}</h3>
      <div className="chipwrap names" role="group" aria-label={t("Name to keep")}>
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
        <Careful>
          {apart.length === 2
            ? t(
                "{from} becomes an alternate name for {to}. Its products, prices and purchases move there. This can't be undone.",
                { from: apart.find(x => x !== keep)!.name, to: keep.name },
              )
            : t(
                "The others become alternate names for {to}. Their products, prices and purchases move there. This can't be undone.",
                { to: keep.name },
              )}
        </Careful>
      </p>
      <button
        className="primary"
        aria-label={t("Merge into {keep}", { keep: keep.name })}
        onClick={() => {
          for (const x of apart) if (x !== keep) S.setAlso(keep.name, x.name, true);
          onDone();
        }}
      >
        {t("Merge")}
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
  split,
  roomy,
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
  /** In Lists: the circle checks it off, and the rest of the row opens it. */ split?: boolean;
  /** Spacious: the amount has the line under the name, with the price of one and the store. */ roomy?: boolean;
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
  const inPlace = plan !== undefined, // not among what was bought
    told = !item.checked || (!!roomy && inPlace && item.price < 0); // a row keeps its lines, and so its height, when checked off
  const whole =
    told && typeof total === "number" && total !== (o ? o.price : item.price)
      ? money(total, o ? o.storeUid : item.boughtAt)
      : "";
  const priceNote = o
    ? was
      ? t("{price} last time", { price: byPound ? byTheLb(money(o.price, o.storeUid)) : money(o.price, o.storeUid) })
      : byPound
        ? byTheLb(money(o.price, o.storeUid))
        : money(o.price, o.storeUid)
    : item.price >= 0
      ? money(item.price, item.boughtAt)
      : lastPrice >= 0
        ? t("{price} last time", { price: money(lastPrice, store?.uid) })
        : "";
  // At the end of the line: what it comes to, or came to.
  const sum = !item.checked
    ? whole || priceNote
    : typeof total !== "number"
      ? ""
      : item.price < 0
        ? t("about {price}", { price: money(total, item.boughtAt) })
        : money(total, item.boughtAt);
  // Under the name: the price of one where that isn't the sum, and where it is from.
  const atStore = o ? pick!.store : "",
    one = whole && priceNote,
    much = amount(item.qty, item.unit),
    elsewhere = o ? "" : away || (only && only.uid !== store?.uid ? only.name : ""),
    details = roomy
      ? [
          told && one && !item.unit && item.qty > 1 ? (
            <>
              {figures(item.qty)} × <b>{one}</b>
            </>
          ) : (
            much && <span className="qty">{much}</span>
          ),
          told && one && (item.unit || item.qty <= 1) && <b>{one}</b>,
          (!item.checked || inPlace) && (atStore || elsewhere) && <Typed>{atStore || elsewhere}</Typed>,
          told && priceSize,
          told && per && <b>{per}</b>,
        ].filter(Boolean)
      : item.checked
        ? []
        : [
            one ? (
              <>
                <b>{one}</b>
                {atStore && ` ${t("at {store}", { store: atStore })}`}
              </>
            ) : (
              atStore && <Typed>{atStore}</Typed>
            ),
            priceSize,
            per && <b>{per}</b>,
          ].filter(Boolean);
  const shown = o?.product ? o : (named ?? undefined);
  const product = shown?.product || option?.product || "";
  const productUrl = shown?.product ? shown.url : (option?.url ?? "");
  const [dx, setDx] = useState(0); // toward the end of the line: right, or left in a language written from the right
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
  const open = !!plan && !item.checked, // in Plan and still to get: not checked off here
    opens = (open || !!split) && !selecting; // a tap on it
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
    const mx = (e.clientX - s.x) * along,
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
      const moved = (e.clientX - s.x) * along;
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
          <CheckIcon size={20} /> {item.checked ? t("Back on list") : t("Bought")}
        </span>
        <span>
          {t("Remove")} <TrashIcon size={20} />
        </span>
      </div>
      <div
        className={split && !selecting ? "row-inner split" : "row-inner"}
        style={{
          transform: dx ? `translateX(${dx * along}px)` : undefined,
          transition: dx && !gone ? "none" : undefined,
        }}
      >
        {split && !selecting && (
          <button
            className="circle"
            role="checkbox"
            aria-checked={item.checked}
            aria-label={item.name}
            onClick={toggle}
          >
            <span className="box" aria-hidden>
              {item.checked ? <CheckIcon size={16} /> : null}
            </span>
          </button>
        )}
        <button
          className={opens ? "check open" : "check"}
          title={opens ? t("Edit {item}", { item: item.name }) : undefined}
          onClick={selecting ? onSelect : opens ? onEdit : toggle}
          {...(opens ? {} : { role: "checkbox", "aria-checked": selecting ? !!selected : item.checked })}
        >
          {selecting ? (
            <span className="box pick" aria-hidden>
              {selected ? <CheckIcon size={16} /> : null}
            </span>
          ) : (
            !opens && (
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
              {!roomy && much && (
                <>
                  {" "}
                  <span className="qty">{much}</span>
                </>
              )}
              {item.recipes?.length ? (
                <span
                  className="for"
                  role="img"
                  aria-label={t("For {recipes}", { recipes: commas(...item.recipes.map(r => r.name)) })}
                  title={commas(...item.recipes.map(r => r.name))}
                >
                  <BookIcon size={14} />
                </span>
              ) : null}
              {fresh && <span className="new-tag">{t("New")}</span>}
            </span>
            {item.note && (
              <span className="note">
                <Typed>{item.note}</Typed>
              </span>
            )}
            {/* The store with the best price is by the price; the item's own one where there is none */}
            {!roomy && !item.checked && elsewhere && <span className="note store">{elsewhere}</span>}
            {details.length > 0 && (
              <span className="note price">
                {details.map((x, i) => (
                  <Fragment key={i}>
                    {i > 0 && " · "}
                    {x}
                  </Fragment>
                ))}
              </span>
            )}
            {item.checked && boughtAt && (
              <span className="note paid">
                <Typed>{boughtAt.name}</Typed>
              </span>
            )}
          </span>
          {sum && <span className="sum">{sum}</span>}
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
            aria-label={t("Open {product}", { product })}
            title={t("Open the product page")}
          >
            <OpenIcon size={18} />
          </a>
        )}
        {item.checked && boughtAt && item.price < 0 && !selecting && (
          <button className="plain small" onClick={onEdit}>
            {t("Add price")}
          </button>
        )}
        {/* Where a tap on the row does the same, Spacious leaves the button out. */}
        {!selecting && !(roomy && opens) && (
          <button
            className="edit"
            aria-label={t("Edit {item}", { item: item.name })}
            title={t("Edit")}
            onClick={onEdit}
          >
            <MoreIcon size={20} />
          </button>
        )}
      </div>
    </li>
  );
}
