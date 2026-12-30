// Sheets and questions: how they open, close, hold the keyboard's focus and answer the Back button.
import { useRef, useLayoutEffect, useState, useEffect } from "react";
import * as S from "../store.ts";
import { BackIcon } from "./icons.tsx";
import { Logo } from "./Wordmark.tsx";
import { t } from "../words.ts";
import { Careful } from "./fields.tsx";

// ---- sheets

/** Back closes the layer (a sheet, a view, Select) while open is true. */
export function useBack(open: boolean, close: () => void) {
  const ref = useRef(close);
  ref.current = close;
  // a layout effect: it closes within the tap's render
  useLayoutEffect(() => (open ? S.backLayer(() => ref.current()) : undefined), [open]);
}

/**
 * A tap on the backdrop closes the sheet when the press also began there. The + button opens its sheet on finger-up and
 * then leaves; the tap's own click arrives after and fell on the new backdrop, closing it at once.
 */
function useBackdrop(onClose: () => void) {
  const down = useRef(false);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      down.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent) => {
      if (down.current && e.target === e.currentTarget) onClose();
      down.current = false;
    },
  };
}

/**
 * A dialog for the keyboard and the screen reader (release roadmap 7): focus moves into it, Tab stays inside, Escape
 * closes the top one, and closing puts focus back on what opened it. That may be a new copy of the button (the + is not
 * drawn while a sheet is open), found by its label; or, for a sheet opened from another it replaced, whatever opened
 * that one.
 */
type Opener = { el: Element | null; label: string; before: Opener | null };

type Dialog = { box: HTMLElement; close: () => void; opener: Opener };

const dialogs: Dialog[] = [];

const focusable = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex='0']")].filter(
    e => !e.hasAttribute("disabled") && e.offsetParent !== null,
  );

function refocus(o: Opener | null) {
  for (; o; o = o.before) {
    const el =
      o.el?.isConnected && o.el !== document.body
        ? o.el
        : o.label
          ? [...document.querySelectorAll("[aria-label]")].find(e => e.getAttribute("aria-label") === o!.label)
          : null;
    if (el) {
      (el as HTMLElement).focus({ preventScroll: true });
      return;
    }
  }
}

document.addEventListener("keydown", e => {
  const top = dialogs[dialogs.length - 1];
  if (!top) return;
  if (e.key === "Escape" && !e.defaultPrevented) {
    e.preventDefault();
    top.close();
    return;
  }
  if (e.key !== "Tab") return;
  // What was done here can be undone here: the message with Undo lies over the sheet (style/swipes.css), and comes after
  // the sheet's own.
  const undo = document.querySelector<HTMLElement>(".undo.over"),
    own = focusable(top.box),
    all = [...own, ...(undo ? focusable(undo) : [])],
    at = document.activeElement as HTMLElement,
    i = all.indexOf(at);
  if (!all.length) {
    e.preventDefault();
    return;
  }
  const inside = top.box.contains(at) || !!undo?.contains(at),
    // Where the browser's own next one would be outside: at the ends, and between the sheet and the message
    ends = e.shiftKey ? [0, own.length] : [own.length - 1, all.length - 1];
  if (!inside || (e.shiftKey && i < 0) || ends.includes(i)) {
    e.preventDefault();
    all[
      !inside || i < 0 ? (e.shiftKey ? all.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + all.length) % all.length
    ]!.focus();
  }
});

function useDialog(onClose: () => void) {
  const box = useRef<HTMLDivElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  // Taken while drawing, before a field in the sheet takes the focus.
  const [opener] = useState<Opener>(() => ({
    el: document.activeElement,
    label: document.activeElement?.getAttribute("aria-label") ?? "",
    before: dialogs[dialogs.length - 1]?.opener ?? null,
  }));
  useEffect(() => {
    const me: Dialog = { box: box.current!, close: () => close.current(), opener };
    dialogs.push(me);
    if (!me.box.contains(document.activeElement))
      (me.box.querySelector<HTMLElement>("[data-start]") ?? me.box).focus({ preventScroll: true });
    return () => {
      const had =
        me.box.contains(document.activeElement) || document.activeElement === document.body || !document.activeElement;
      dialogs.splice(dialogs.indexOf(me), 1);
      if (!dialogs.length) S.undoOnList();
      if (had)
        setTimeout(() => {
          if (!document.activeElement || document.activeElement === document.body) refocus(opener);
        }, 0); // once a sheet that replaces it is drawn
    };
  }, []);
  return box;
}

export function Sheet({
  title,
  logo,
  onClose,
  onBack,
  children,
  close = t("Done"),
}: {
  title: string;
  /** The logo stands in the title's place. */ logo?: boolean;
  onClose: () => void;
  /** Opened from another: Back, here or the device's own, leads there. */ onBack?: () => void;
  children: React.ReactNode;
  /** "Done", "Cancel", "Hide", "Back", "Skip" or "Later". */ close?: string;
}) {
  useEffect(() => S.sheetOpened().close, []);
  useBack(true, onBack ?? onClose);
  const backdrop = useBackdrop(onClose),
    box = useDialog(onClose),
    [after] = useState(S.anySheet); // in the place of another: the page behind is dark already
  return (
    <div className={after ? "backdrop after" : "backdrop"} {...backdrop}>
      <div
        className="sheet"
        ref={box}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h2>
          <span className={logo ? "wordmark" : undefined} tabIndex={-1} data-start>
            {logo ? <Logo /> : title}
          </span>{" "}
          <button className="plain small" onClick={onClose}>
            {close}
          </button>
        </h2>
        {onBack && (
          <button className="plain small with-icon back" onClick={onBack}>
            <BackIcon size={16} /> {t("Back")}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

/** Asks before something that can't be undone. */
export function ConfirmSheet({
  text,
  yes,
  onYes,
  onClose,
}: {
  text: string;
  yes: string;
  onYes: () => void;
  onClose: () => void;
}) {
  useBack(true, onClose);
  const backdrop = useBackdrop(onClose),
    box = useDialog(onClose);
  return (
    <div className="backdrop top" {...backdrop}>
      <div
        className="sheet confirm"
        ref={box}
        onClick={e => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-label={yes}
        aria-describedby="confirm-text"
      >
        <p id="confirm-text">
          <Careful>{text}</Careful>
        </p>
        <div className="confirm-buttons">
          <button className="plain" data-start onClick={onClose}>
            {t("Cancel")}
          </button>
          <button
            className="primary danger-fill"
            onClick={() => {
              onYes();
              onClose();
            }}
          >
            {yes}
          </button>
        </div>
      </div>
    </div>
  );
}

export type Ask = { text: string; yes: string; onYes: () => void } | null;
