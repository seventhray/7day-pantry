// A row of words that picks what is on screen: the stores of a list, the categories of the recipes.
import { useLayoutEffect, useRef } from "react";
import { number } from "../locale.ts";

/** The one picked is underlined. The row scrolls, and brings that one into view. on: changes with the pick. */
export function Tabs({ label, on, children }: { label: string; on: string; children: React.ReactNode }) {
  const row = useRef<HTMLDivElement>(null),
    drawn = useRef(false);
  useLayoutEffect(() => {
    const el = row.current,
      tab = el?.querySelector("[aria-pressed=true]")?.getBoundingClientRect();
    if (!el || !tab) return;
    const { left, right } = el.getBoundingClientRect(),
      by = tab.left < left + 8 ? tab.left - left - 60 : tab.right > right - 36 ? tab.right - right + 60 : 0;
    const slide = drawn.current && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (by) el.scrollBy({ left: by, behavior: slide ? "smooth" : "instant" });
    drawn.current = true;
  }, [on]);
  return (
    <div
      className="tabs"
      role="group"
      aria-label={label}
      ref={row}
      onScroll={e => e.currentTarget.toggleAttribute("data-past", Math.abs(e.currentTarget.scrollLeft) > 4)}
    >
      {children}
    </div>
  );
}

/** name: what it is called in full, where the row has a shorter word. count: what is there; read out as countSaid. */
export function Tab({
  on,
  name,
  count,
  countSaid,
  onPick,
  children,
}: {
  on: boolean;
  name: string;
  count?: number;
  countSaid?: string;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button className="tab" aria-label={name} title={countSaid} aria-pressed={on} onClick={onPick}>
      {/* The number is drawn by the stylesheet: it is no part of the name, which speech control goes by. */}
      <span className="tab-name" data-count={count ? number(count) : undefined}>
        {children}
      </span>
    </button>
  );
}
