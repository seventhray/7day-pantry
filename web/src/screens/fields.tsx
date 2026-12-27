// Small inputs that several screens use.
import { Fragment, useState, useEffect, useRef } from "react";
import * as S from "../store.ts";
import { GripIcon } from "./icons.tsx";
import { t, original } from "../words.ts";

/**
 * What somebody typed: a name or a note, in any language and direction. It keeps its own order beside English words and
 * numbers, and a browser that translates the page leaves it as it is.
 */
export const Typed = ({ children }: { children: React.ReactNode }) => (
  <bdi translate="no" className={typeof children === "string" ? looksOf(children) : undefined}>
    {children}
  </bdi>
);
const JOINED = /[\p{sc=Arabic}\p{sc=Syriac}\p{sc=Mongolian}\p{sc=Nko}\p{sc=Devanagari}\p{sc=Bengali}\p{sc=Gurmukhi}]/u,
  TALL =
    /[\p{sc=Arabic}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Tibetan}\p{sc=Devanagari}\p{sc=Bengali}\p{sc=Gurmukhi}\p{sc=Gujarati}\p{sc=Oriya}\p{sc=Tamil}\p{sc=Telugu}\p{sc=Kannada}\p{sc=Malayalam}\p{sc=Sinhala}]/u;
/** What its letters need, whatever the app's own language: no space between joined ones, and a higher line (theme.css). */
const looksOf = (s: string) =>
  /^[\0-\u052f]*$/.test(s)
    ? undefined
    : [JOINED.test(s) && "joined", TALL.test(s) && "tall"].filter(Boolean).join(" ") || undefined;
/** Enter, and not the one that takes the word a Japanese or Chinese keyboard offers (229 is Safari's way to say so). */
export const isEnter = (e: React.KeyboardEvent) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229;
/**
 * A box for a code. Codes have Latin letters and run from the left in every language. What a keyboard is still putting
 * together stays as it is until it is done: changing it would type it twice.
 */
export function CodeField({
  value,
  onChange,
  ...rest
}: { value: string; onChange: (code: string) => void } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange"
>) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <input
      {...rest}
      className="code-box"
      lang="en"
      dir={value || open ? "ltr" : undefined}
      value={open ?? value}
      onChange={e => {
        setOpen((e.nativeEvent as InputEvent).isComposing ? e.target.value : null);
        onChange(e.target.value);
      }}
      onCompositionEnd={() => setOpen(null)}
      autoCapitalize="characters"
      autoComplete="off"
      spellCheck={false}
    />
  );
}
/** What a recipe says, in its own direction too. A browser may translate it: it is there to be read. */
export const Written = ({ children }: { children: React.ReactNode }) => <bdi className="own">{children}</bdi>;
/** The parts of one line, with a dot between the ones there are. */
export const Dots = ({ of }: { of: React.ReactNode[] }) => (
  <>
    {of.filter(Boolean).map((part, i) => (
      <Fragment key={i}>
        {i > 0 && " · "}
        <bdi>{part}</bdi>
      </Fragment>
    ))}
  </>
);

/**
 * A list put in order by dragging each row's handle. The row follows the finger; letting go saves the new order.
 * Without dragging: a tap on the handle shows Move up and Move down, and the handle takes the arrow keys, one place a
 * press. Where the row went is said aloud.
 */
export function Reorder<T extends { uid: string; name: string }>({
  rows,
  onOrder,
  children,
}: {
  rows: T[];
  onOrder: (uids: string[]) => void;
  children: (row: T) => React.ReactNode;
}) {
  const [drag, setDrag] = useState<{ i: number; dy: number; h: number } | null>(null);
  const [open, setOpen] = useState(""); // the row whose Move buttons show
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 3000);
    return () => clearTimeout(t);
  }, [said]);
  const start = useRef(0),
    dragged = useRef(false);
  const to = (i: number, j: number) => {
    j = Math.max(0, Math.min(rows.length - 1, j));
    if (i === j) return;
    const uids = rows.map(r => r.uid);
    const [u] = uids.splice(i, 1);
    uids.splice(j, 0, u);
    setSaid(t("{name}, {place} of {n}", { name: rows[i].name, place: j + 1, n: rows.length }));
    onOrder(uids);
  };
  const target = drag ? Math.max(0, Math.min(rows.length - 1, drag.i + Math.round(drag.dy / drag.h))) : -1;
  return (
    <>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      <ul className="plainlist reorder">
        {rows.map((r, i) => {
          // While dragging, the dragged row follows the finger and the rows it passes step aside by one row.
          let y = 0;
          if (drag && i === drag.i) y = drag.dy;
          else if (drag && i > drag.i && i <= target) y = -drag.h;
          else if (drag && i < drag.i && i >= target) y = drag.h;
          return (
            <li
              key={r.uid}
              className={drag?.i === i ? "listrow dragging" : "listrow"}
              style={y ? { transform: `translateY(${y}px)` } : undefined}
            >
              <button
                className="handle"
                aria-label={t("Move {recipe}", { recipe: r.name })}
                title={t("Drag to reorder, or tap for Move up and Move down")}
                aria-expanded={open === r.uid}
                onClick={() => {
                  if (!dragged.current) setOpen(open === r.uid ? "" : r.uid);
                  dragged.current = false;
                }}
                onPointerDown={e => {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  start.current = e.clientY;
                  dragged.current = false;
                  setDrag({ i, dy: 0, h: (e.currentTarget.closest("li") as HTMLElement).offsetHeight || 48 });
                }}
                onPointerMove={e => {
                  if (drag?.i === i) {
                    if (Math.abs(e.clientY - start.current) > 6) dragged.current = true;
                    setDrag({ ...drag, dy: e.clientY - start.current });
                  }
                }}
                onPointerUp={() => {
                  if (drag?.i === i) {
                    to(i, target);
                    setDrag(null);
                  }
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={e => {
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    to(i, i - 1);
                  }
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    to(i, i + 1);
                  }
                }}
              >
                <GripIcon size={22} />
              </button>
              {children(r)}
              {open === r.uid && (
                <div className="inline move-buttons">
                  <button className="plain small" disabled={i === 0} onClick={() => to(i, i - 1)}>
                    {t("Move up")}
                  </button>
                  <button className="plain small" disabled={i === rows.length - 1} onClick={() => to(i, i + 1)}>
                    {t("Move down")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function RenameField({
  value,
  label,
  onSave,
  most = 40,
  own = false,
}: {
  value: string;
  /** When no label element is around it. */ label?: string;
  onSave: (v: string) => void;
  most?: number;
  /** The first name of who is typing: the device can fill it in. */ own?: boolean;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      value={v}
      aria-label={label}
      onChange={e => setV(e.target.value)}
      onBlur={() => {
        if (v.trim() && v.trim() !== value) onSave(v.trim());
      }}
      maxLength={most}
      autoComplete={own ? "given-name" : "off"}
    />
  );
}

/** Two or three choices of one kind, as a labeled row of chips. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  note,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  note?: string;
}) {
  return (
    <div className="choice">
      <h3>{label}</h3>
      <div className="chipwrap" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            className={value === v ? "chip small on" : "chip small"}
            aria-pressed={value === v}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
      {note && <p className="muted small-note">{note}</p>}
    </div>
  );
}

export const listName = (d: ReturnType<typeof S.useList>, uid: string) =>
  d.lists.find(l => l.uid === uid)?.name ?? t("the list");

/** One box for all of a list's: ticked when they all are, with a dash when some are. */
export function TickAll({ count, picked, onAll }: { count: number; picked: number; onAll: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null),
    all = count > 0 && picked === count;
  useEffect(() => {
    box.current!.indeterminate = picked > 0 && !all;
  });
  return (
    <div className="spread">
      <label className="tick all">
        <input ref={box} type="checkbox" checked={all} onChange={() => onAll(!all)} aria-label={t("Check all")} />
        {t("All")}
      </label>
      <span className="muted small-note">{t("{picked} of {count} checked", { picked, count })}</span>
    </div>
  );
}

/** A text on what is deleted, encrypted or shared: translated, it has its English below, since a wrong word would do harm. */
export function Careful({ children }: { children: string }) {
  const english = original(children);
  return (
    <>
      {children}
      {english && english !== children && (
        <span className="in-english" lang="en" dir="ltr">
          {english}
        </span>
      )}
    </>
  );
}
