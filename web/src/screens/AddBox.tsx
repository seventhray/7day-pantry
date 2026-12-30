// Adding items: the box, and the button that floats over the list.
import { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import { Typed } from "./fields.tsx";
import { setSpot, spots, useSpot, type Spot } from "../add-spot.ts";
import { heightOf } from "../hooks.ts";
import { useTimers } from "../timers.ts";
import { asSpelled, called, noting } from "../overlay.ts";
import { parseEntry, keyOf, amount, loose } from "../parse.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { unitPx } from "../theme.ts";
import { CloseIcon, PlusIcon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";
import { along, t } from "../words.ts";
import { rich } from "./rich.tsx";

/** onAdded: it is in the popup of the +, which closes once something was added. The name is to be said aloud. */
export function AddBox({
  listUid,
  onList,
  known,
  autoFocus,
  onAdded,
}: {
  listUid: string;
  onList: Item[];
  known: S.Known[];
  autoFocus?: boolean;
  onAdded?: (name: string) => void;
}) {
  const [text, setText] = useState("");
  const [last, setLast] = useState(""); // said aloud: the new row appears elsewhere on the screen
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setLast(""), 3000);
    return () => clearTimeout(t);
  }, [last]);
  const input = useRef<HTMLInputElement>(null);
  const d = S.useList();
  const entry = parseEntry(text);
  const typed = keyOf(entry.name),
    like = loose(entry.name);
  const suggestions = useMemo(() => {
    if (!typed) return [];
    const have = new Set(onList.map(x => x.key));
    // Other names suggest their item: "Oreos", for Cookies.
    const others = (d.also ?? []).flatMap(a => {
      const k = known.find(k => keyOf(k.name) === a.target);
      return k ? [{ ...k, name: a.name, of: k.name }] : [];
    });
    return [...known.map(k => ({ ...k, of: "" })), ...others]
      .filter(k => loose(k.name).includes(like) && keyOf(k.name) !== typed)
      .sort(
        (a, b) => Number(loose(b.name).startsWith(like)) - Number(loose(a.name).startsWith(like)) || b.count - a.count,
      )
      .slice(0, 5)
      .map(k => ({ ...k, onList: have.has(keyOf(k.of || k.name)) }));
  }, [typed, known, onList, d.also]);
  // Already on the list. A bare name changes nothing: it was likely added without looking. An amount or a note
  // was meant: it is added, and can be put back.
  // One more is asked for as an add, so someone shopping hears of it.
  const [dup, setDup] = useState<null | { uid: string; was?: { qty: number; unit: string; note: string } }>(null);
  const there = dup && onList.find(x => x.uid === dup.uid);
  const much = (qty: number, unit: string) => amount(qty, unit) || "×1";
  const more = (x: Item, name: string, qty: number, note: string, unit: string) => {
    if (onAdded) {
      S.addMore(x, name, qty, note, unit, now =>
        t("{name} is now {now}, and was {before}", {
          name: x.name,
          now: much(now.qty, now.unit),
          before: much(x.qty, x.unit),
        }),
      );
      onAdded(""); // the line with Undo is said aloud itself
      return;
    }
    setDup({ uid: x.uid, was: { qty: x.qty, unit: x.unit, note: x.note } });
    S.addItem(listUid, name, qty, note, unit);
  };
  const add = (said: string) => {
    if (!said) return;
    const name = asSpelled(d, said);
    const c = called(d.also, known, name),
      same = onList.find(x => x.key === c.key),
      bare = entry.qty === 1 && !entry.unit && !entry.note && !/^\s*\d/.test(text);
    setText("");
    input.current?.focus();
    setDup(same ? { uid: same.uid } : null);
    // By another of its names, it is noted as wanted too, and still not doubled.
    if (same && bare) {
      const note = noting(c.said, same.note);
      if (note !== same.note) S.editItem(same.uid, same.name, same.qty, note, 4);
      return;
    }
    if (same) return more(same, name, entry.qty, entry.note, entry.unit);
    S.addItem(listUid, name, entry.qty, entry.note, entry.unit);
    if (onAdded) onAdded(name);
    else setLast(name);
  };
  return (
    <div className="addbox">
      <p className="visually-hidden" role="status">
        {last && t("Added {last}", { last })}
      </p>
      <form
        onSubmit={e => {
          e.preventDefault();
          add(entry.name);
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={e => {
            setText(e.target.value);
            setDup(null);
          }}
          placeholder={t("Add an item")}
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="on"
          maxLength={120}
          aria-label={t("Add an item")}
          autoFocus={autoFocus}
        />
        {text && (
          <button type="submit" className="primary small">
            {t("Add")}
          </button>
        )}
      </form>
      <div role="status">
        {there && dup && (
          <div className="hint already">
            <span>
              {dup.was ? (
                <>
                  {rich("{item} was already on the list. It is now {now}, and was {before}.", {
                    item: (
                      <b>
                        <Typed>{there.name}</Typed>
                      </b>
                    ),
                    now: much(there.qty, there.unit),
                    before: much(dup.was.qty, dup.was.unit),
                  })}
                </>
              ) : (
                <>
                  {rich(
                    !there.askedBy
                      ? "{item} is already on the list, added {when}."
                      : there.askedBy === d.me?.name
                        ? "{item} is already on the list, added by you {when}."
                        : "{item} is already on the list, added by {person} {when}.",
                    {
                      item: (
                        <>
                          <b>
                            <Typed>{there.name}</Typed>
                          </b>
                          {amount(there.qty, there.unit) && ` ${amount(there.qty, there.unit)}`}
                        </>
                      ),
                      person: <Typed>{there.askedBy}</Typed>,
                      when: S.ago(there.askedAt),
                    },
                  )}
                </>
              )}
            </span>
            {dup.was ? (
              <button
                className="plain small"
                onClick={() => {
                  const w = dup.was!;
                  S.editItem(there.uid, there.name, w.qty, w.note, 2 | 4);
                  if (w.unit !== there.unit) S.setUnit(there.uid, w.unit);
                  setDup(null);
                }}
              >
                {t("Undo")}
              </button>
            ) : (
              !there.unit && (
                <button
                  className="plain small"
                  onClick={() => more(there, there.name, 1, "", "")}
                  aria-label={t("Add one more")}
                >
                  {t("Add")}
                </button>
              )
            )}
            <button className="icon small-icon" aria-label={t("Dismiss")} onClick={() => setDup(null)}>
              <CloseIcon size={16} />
            </button>
          </div>
        )}
      </div>
      {suggestions.length > 0 && (
        <ul className="suggest">
          {suggestions.map(s => (
            <li key={s.name}>
              <button onClick={() => add(s.name)}>
                <Typed>{s.name}</Typed>
                {s.of && (
                  <span className="muted">
                    {" "}
                    · <Typed>{s.of}</Typed>
                  </span>
                )}
                {s.onList && <span className="muted"> · {t("on list")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- the floating add button

const EDGE = 16;

const fabSize = () => Math.round(56 * unitPx());

/** A spot's center on the screen now, in pixels. */
function spotCenter(s: Spot, w: number, h: number, insetTop: number, insetBottom: number): [number, number] {
  const FAB = fabSize();
  // "l" is where a line starts: the right, where the page is mirrored.
  const side = s[1] === "c" ? 0 : (s[1] === "l" ? -1 : 1) * along,
    x = w / 2 + side * (w / 2 - EDGE - FAB / 2);
  const y = s[0] === "t" ? insetTop + 72 * unitPx() + FAB / 2 : s[0] === "b" ? h - insetBottom - EDGE - FAB / 2 : h / 2;
  return [x, y];
}

/**
 * The round + floating over the list: a tap adds an item to the list on screen. Dragged, it follows the finger and on
 * release snaps to the nearest corner or edge middle; this device keeps the spot. Arrow keys and Settings move it too. At the bottom
 * right in Shop it is in the shopping bar, which keeps room for it: over the list it covered an item's Edit, which is
 * the one way to change an item there. With large text the bar has no such room.
 */
export function AddButton({
  listName,
  onTap,
  lift,
  above,
  note,
  inBar,
}: {
  listName: string;
  onTap: () => void;
  lift: boolean;
  /** A bar over the bottom one, to stay above too. */ above: string;
  /** What the line on the tabs says, for its height. */ note: string;
  inBar: boolean;
}) {
  const FAB = fabSize();
  const spot = useSpot();
  const [drag, setDrag] = useState<{ x: number; y: number; moved: boolean } | null>(null);
  const startAt = useRef<[number, number]>([0, 0]);
  const dragged = useRef(false);
  const [, redraw] = useState(0);
  useEffect(() => {
    const r = () => redraw(n => n + 1);
    addEventListener("resize", r);
    return () => removeEventListener("resize", r);
  }, []);
  const timers = useTimers();
  useLayoutEffect(() => redraw(n => n + 1), [above, timers, note]); // the bars are measured once they are drawn
  // It comes with the line on the tabs, whose height is known only after that: put in its place then, not slid there.
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    const at = requestAnimationFrame(() => setPlaced(true));
    return () => cancelAnimationFrame(at);
  }, []);
  const insets = () => {
    const cs = getComputedStyle(document.body);
    const bars = heightOf(".bottombar", ".nocode", ".timers"); // the first has the phone's safe area in its height
    return [
      parseFloat(cs.paddingTop) || 0,
      (bars || (parseFloat(cs.paddingBottom) || 0) + 64 * unitPx()) + (above ? heightOf(above) || 60 * unitPx() : 0),
    ];
  };
  const nearest = (x: number, y: number) => {
    const [top, bottom] = insets();
    let best: Spot = "br",
      d = Infinity;
    for (const s of spots) {
      const [sx, sy] = spotCenter(s, innerWidth, innerHeight, top, bottom);
      const dd = (sx - x) ** 2 + (sy - y) ** 2;
      if (dd < d) {
        d = dd;
        best = s;
      }
    }
    return best;
  };
  const docked = inBar && spot === "br" && document.documentElement.dataset.fit !== "tight";
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-add-in-bar", docked);
    return () => root.removeAttribute("data-add-in-bar");
  }, [docked]);
  const [top, bottom] = insets();
  const [cx, cy] = drag ? [drag.x, drag.y] : spotCenter(spot, innerWidth, innerHeight, top, bottom);
  // Above the Undo bar while it shows, when resting at the bottom.
  // Also while a finger only rests on it: slipping away under the finger, it would not get the click.
  const up = !drag?.moved && lift && spot[0] === "b" ? 64 * unitPx() : 0;
  const move = (e: React.KeyboardEvent) => {
    const col = { l: 0, c: 1, r: 2 }[spot[1] as "l" | "c" | "r"],
      row = { t: 0, m: 1, b: 2 }[spot[0] as "t" | "m" | "b"];
    const dc = e.key === "ArrowLeft" ? -along : e.key === "ArrowRight" ? along : 0,
      dr = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!dc && !dr) return;
    e.preventDefault();
    let c = Math.max(0, Math.min(2, col + dc)),
      r = Math.max(0, Math.min(2, row + dr));
    if (r === 1 && c === 1) {
      if (dr) r += dr;
      else c += dc;
    } // the screen's middle is not a spot
    setSpot(`${"tmb"[r]}${"lcr"[c]}` as Spot);
  };
  return (
    <button
      className={docked && !drag?.moved ? "fab in-bar" : drag ? "fab dragging" : placed ? "fab" : "fab placing"}
      data-spot={spot}
      aria-label={t("Add an item to {listName}", { listName })}
      title={t("Add an item (drag to move)")}
      style={docked && !drag?.moved ? undefined : { left: cx - FAB / 2, top: cy - FAB / 2 - up }}
      onPointerDown={e => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        startAt.current = [e.clientX, e.clientY];
        dragged.current = false;
        setDrag({ x: cx, y: cy, moved: false });
      }}
      onPointerMove={e => {
        if (!drag) return;
        const moved = drag.moved || Math.hypot(e.clientX - startAt.current[0], e.clientY - startAt.current[1]) > 8;
        // It stays where it is until the finger has really moved: gone from under it, it would not get the click.
        if (moved)
          setDrag({
            x: Math.max(FAB / 2, Math.min(innerWidth - FAB / 2, e.clientX)),
            y: Math.max(FAB / 2, Math.min(innerHeight - FAB / 2, e.clientY)),
            moved,
          });
      }}
      // The finger's own release point decides: the last drawn position may lag a fast flick by a frame.
      onPointerUp={e => {
        if (!drag) return;
        const moved = drag.moved || Math.hypot(e.clientX - startAt.current[0], e.clientY - startAt.current[1]) > 8;
        if (moved) {
          dragged.current = true;
          setTimeout(() => {
            dragged.current = false;
          }, 0);
          setSpot(nearest(e.clientX, e.clientY));
        } // (a click that belongs to it comes at once, or not at all)
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
      // Opened by the click, never by the finger's release: the click comes after it, and would press what is there by
      // then (Done).
      onClick={e => {
        if (!dragged.current || e.detail === 0) onTap();
      }}
      onKeyDown={move}
    >
      <PlusIcon size={28} />
    </button>
  );
}

/** Adding from the floating button: the add box for the list on screen. It closes once an item was added. */
export function AddSheet({
  list,
  items,
  known,
  onClose,
  onAdded,
  onPast,
}: {
  list: S.List;
  items: Item[];
  known: S.Known[];
  onClose: () => void;
  onAdded: (name: string) => void;
  onPast: () => void;
}) {
  return (
    <Sheet title={t("Add to {list}", { list: list.name })} onClose={onClose}>
      <AddBox listUid={list.uid} onList={items} known={known} autoFocus onAdded={onAdded} />
      <button className="plain small" onClick={onPast}>
        {t("History")}
      </button>
    </Sheet>
  );
}
