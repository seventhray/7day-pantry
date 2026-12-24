// Adding items: the box, and the button that floats over the list.
import { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import { heightOf } from "../hooks.ts";
import { called, noting } from "../overlay.ts";
import { parseEntry, keyOf, amount } from "../parse.ts";
import * as S from "../store.ts";
import type { Item } from "../store.ts";
import { unitPx } from "../theme.ts";
import { CloseIcon, PlusIcon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";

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
  const typed = keyOf(entry.name);
  const suggestions = useMemo(() => {
    if (!typed) return [];
    const have = new Set(onList.map(x => x.key));
    // Other names suggest their item: "Oreos", for Cookies.
    const others = (d.also ?? []).flatMap(a => {
      const k = known.find(k => keyOf(k.name) === a.target);
      return k ? [{ ...k, name: a.name, of: k.name }] : [];
    });
    return [...known.map(k => ({ ...k, of: "" })), ...others]
      .filter(k => keyOf(k.name).includes(typed) && keyOf(k.name) !== typed)
      .sort(
        (a, b) =>
          Number(keyOf(b.name).startsWith(typed)) - Number(keyOf(a.name).startsWith(typed)) || b.count - a.count,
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
  const add = (name: string) => {
    if (!name) return;
    const c = called(d.also, known, name),
      same = onList.find(x => x.key === c.key),
      bare = entry.qty === 1 && !entry.unit && !entry.note && !/^\s*\d/.test(text);
    setText("");
    input.current?.focus();
    setDup(
      same ? { uid: same.uid, was: bare ? undefined : { qty: same.qty, unit: same.unit, note: same.note } } : null,
    );
    // By another of its names, it is noted as wanted too, and still not doubled.
    if (same && bare) {
      const note = noting(c.said, same.note);
      if (note !== same.note) S.editItem(same.uid, same.name, same.qty, note, 4);
      return;
    }
    S.addItem(listUid, name, entry.qty, entry.note, entry.unit);
    onAdded?.(name);
    if (!same) setLast(name);
  };
  return (
    <div className="addbox">
      <p className="visually-hidden" role="status">
        {last && `Added ${last}`}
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
          placeholder="Add an item"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="on"
          maxLength={120}
          aria-label="Add an item"
          autoFocus={autoFocus}
        />
        {text && (
          <button type="submit" className="primary small">
            Add
          </button>
        )}
      </form>
      <div role="status">
        {there && dup && (
          <div className="hint already">
            <span>
              {dup.was ? (
                <>
                  <b>{there.name}</b> was already on the list. It is now {much(there.qty, there.unit)}, and was{" "}
                  {much(dup.was.qty, dup.was.unit)}.
                </>
              ) : (
                <>
                  <b>{there.name}</b>
                  {amount(there.qty, there.unit) && ` ${amount(there.qty, there.unit)}`} is already on the list, added{" "}
                  {there.askedBy ? `by ${there.askedBy === d.me?.name ? "you" : there.askedBy} ` : ""}
                  {S.ago(there.askedAt)}.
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
                Undo
              </button>
            ) : (
              !there.unit && (
                <button
                  className="plain small"
                  onClick={() => {
                    setDup({ uid: there.uid, was: { qty: there.qty, unit: there.unit, note: there.note } });
                    S.addItem(listUid, there.name, 1, "", "");
                  }}
                  aria-label="Add one more"
                >
                  Add
                </button>
              )
            )}
            <button className="icon small-icon" aria-label="Dismiss" onClick={() => setDup(null)}>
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
                {s.name}
                {s.of && <span className="muted"> · {s.of}</span>}
                {s.onList && <span className="muted"> · on the list</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- the floating add button

/** Where the add button can rest: the corners and the middle of each edge. */
const SPOTS = ["tl", "tc", "tr", "ml", "mr", "bl", "bc", "br"] as const;

type Spot = (typeof SPOTS)[number];

const SPOT_KEY = "list.addButton";

const EDGE = 16;

const fabSize = () => Math.round(56 * unitPx());

/** A spot's center on the screen now, in pixels. */
function spotCenter(s: Spot, w: number, h: number, insetTop: number, insetBottom: number): [number, number] {
  const FAB = fabSize();
  const x = s[1] === "l" ? EDGE + FAB / 2 : s[1] === "r" ? w - EDGE - FAB / 2 : w / 2;
  const y = s[0] === "t" ? insetTop + 72 * unitPx() + FAB / 2 : s[0] === "b" ? h - insetBottom - EDGE - FAB / 2 : h / 2;
  return [x, y];
}

/**
 * The round + floating over the list: a tap adds an item to the list on screen. Dragged, it follows the finger and on
 * release snaps to the nearest corner or edge middle; this phone keeps the spot. Arrow keys move it too. At the bottom
 * right in Shop it is in the shopping bar, which keeps room for it: over the list it covered an item's Edit, which is
 * the one way to change an item there. With large text the bar has no such room.
 */
export function AddButton({
  listName,
  onTap,
  lift,
  above,
  inBar,
}: {
  listName: string;
  onTap: () => void;
  lift: boolean;
  /** A bar over the bottom one, to stay above too. */ above: string;
  inBar: boolean;
}) {
  const FAB = fabSize();
  const [spot, setSpot] = useState<Spot>(() => {
    try {
      const v = localStorage.getItem(SPOT_KEY) as Spot;
      return SPOTS.includes(v) ? v : "br";
    } catch {
      return "br";
    }
  });
  const [drag, setDrag] = useState<{ x: number; y: number; moved: boolean } | null>(null);
  const startAt = useRef<[number, number]>([0, 0]);
  const dragged = useRef(false);
  const [, redraw] = useState(0);
  useEffect(() => {
    const r = () => redraw(n => n + 1);
    addEventListener("resize", r);
    return () => removeEventListener("resize", r);
  }, []);
  useLayoutEffect(() => redraw(n => n + 1), [above]); // the bars are measured once they are drawn
  const save = (s: Spot) => {
    setSpot(s);
    try {
      localStorage.setItem(SPOT_KEY, s);
    } catch {
      /* this visit only */
    }
  };
  const insets = () => {
    const cs = getComputedStyle(document.body);
    const bars = heightOf(".bottombar"); // its height has the phone's safe area in it
    return [
      parseFloat(cs.paddingTop) || 0,
      (bars || (parseFloat(cs.paddingBottom) || 0) + 64 * unitPx()) + (above ? heightOf(above) || 60 * unitPx() : 0),
    ];
  };
  const nearest = (x: number, y: number) => {
    const [t, b] = insets();
    let best: Spot = "br",
      d = Infinity;
    for (const s of SPOTS) {
      const [sx, sy] = spotCenter(s, innerWidth, innerHeight, t, b);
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
  const [t, b] = insets();
  const [cx, cy] = drag ? [drag.x, drag.y] : spotCenter(spot, innerWidth, innerHeight, t, b);
  // Above the Undo bar while it shows, when resting at the bottom.
  // Also while a finger only rests on it: slipping away under the finger, it would not get the click.
  const up = !drag?.moved && lift && spot[0] === "b" ? 64 * unitPx() : 0;
  const move = (e: React.KeyboardEvent) => {
    const col = { l: 0, c: 1, r: 2 }[spot[1] as "l" | "c" | "r"],
      row = { t: 0, m: 1, b: 2 }[spot[0] as "t" | "m" | "b"];
    const dc = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0,
      dr = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!dc && !dr) return;
    e.preventDefault();
    let c = Math.max(0, Math.min(2, col + dc)),
      r = Math.max(0, Math.min(2, row + dr));
    if (r === 1 && c === 1) {
      if (dr) r += dr;
      else c += dc;
    } // the screen's middle is not a spot
    save(`${"tmb"[r]}${"lcr"[c]}` as Spot);
  };
  return (
    <button
      className={docked && !drag?.moved ? "fab in-bar" : drag ? "fab dragging" : "fab"}
      data-spot={spot}
      aria-label={`Add an item to ${listName}`}
      title="Add an item (drag to move)"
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
          save(nearest(e.clientX, e.clientY));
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

/** Adding from the floating button: the add box for the list on screen, open for several items in a row. */
export function AddSheet({
  list,
  items,
  known,
  onClose,
  onPast,
}: {
  list: S.List;
  items: Item[];
  known: S.Known[];
  onClose: () => void;
  onPast: () => void;
}) {
  const [added, setAdded] = useState<string[]>([]);
  return (
    <Sheet title={`Add to ${list.name}`} onClose={onClose}>
      <AddBox listUid={list.uid} onList={items} known={known} autoFocus onAdded={n => setAdded(a => [...a, n])} />
      {added.length > 0 && (
        <p className="muted" role="status">
          Added {added.join(", ")}.
        </p>
      )}
      <button className="plain small" onClick={onPast}>
        History
      </button>
    </Sheet>
  );
}
