// Small behaviors the screens share: rows that linger, a list that stays put, bars that move away, a screen that stays
// on.
import { useState, useRef, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { isWide } from "./theme.ts";

const onResize = (f: () => void) => {
  addEventListener("resize", f);
  return () => removeEventListener("resize", f);
};
/** Whether the screen has room for two columns, now and after it changes. */
export const useWide = () => useSyncExternalStore(onResize, () => isWide());

/**
 * Rows stay put under the finger. An item checked off here stays in its place, crossed out, until
 * no item has been checked for a few seconds; then those go to In the cart together. Changes from other phones keep the
 * row at the top of the screen where it was (the browser's own scroll anchoring picks a whole section and misses this).
 */
const LINGER_MS = 3000;

export function useLinger() {
  const [linger, setLinger] = useState<Set<string>>(new Set());
  const timer = useRef(0);
  const add = (uid: string) => {
    setLinger(prev => new Set(prev).add(uid));
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setLinger(new Set()), LINGER_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return { linger, add };
}

/**
 * Keeps the first row below the header at the same height across a render, by its item's uid. One that went to another
 * part of the list (into the cart, Recently bought or the other column) is not followed there: the next row that stayed is held instead.
 */
export function useRowAnchor() {
  const mark = useRef<{ uid: string; y: number; part: string }[]>([]);
  const partOf = (row: HTMLElement) =>
    `${row.closest<HTMLElement>("section")?.dataset.part} ${row.closest<HTMLElement>(".column")?.dataset.column}`;
  const measure = () => {
    if (window.scrollY <= 0) {
      mark.current = [];
      return;
    }
    const top = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    mark.current = [...document.querySelectorAll<HTMLElement>("li.row[data-uid]")].flatMap(r => {
      const y = r.getBoundingClientRect().top;
      return y >= top && y < window.innerHeight ? [{ uid: r.dataset.uid!, y, part: partOf(r) }] : [];
    });
  };
  useEffect(() => {
    window.addEventListener("scroll", measure, { passive: true });
    return () => window.removeEventListener("scroll", measure);
  }, []);
  useLayoutEffect(() => {
    for (const m of mark.current) {
      const row = document.querySelector<HTMLElement>(`li.row[data-uid="${CSS.escape(m.uid)}"]`);
      if (!row || partOf(row) !== m.part) continue;
      const dy = row.getBoundingClientRect().top - m.y;
      if (Math.abs(dy) > 1) window.scrollBy(0, dy);
      break;
    }
    measure();
  }); // after every render: a status line above the list moves rows as much as a new item does
}

/** Tells the stylesheet how tall the bars and the header are now, so what floats above them always clears them. */
const BAR_PARTS: [name: string, ...selectors: string[]][] = [
  ["--tabs", ".bottombar"],
  ["--low", ".bottombar", ".nocode"], // the line about the recovery code sits on the tabs
  ["--bar", ".bottombar", ".nocode", ".timers"], // cooking timers float over those, and everything else over them
  ["--trip", ".tripbar"],
  ["--select", ".selectbar"],
  ["--head", ".list > header"],
];

export const heightOf = (...selectors: string[]) =>
  selectors.reduce((n, s) => n + (document.querySelector<HTMLElement>(s)?.offsetHeight ?? 0), 0);

export function useBars(key: string) {
  useLayoutEffect(() => {
    const tell = () => {
      for (const [name, ...sel] of BAR_PARTS) {
        const h = heightOf(...sel);
        if (h) document.documentElement.style.setProperty(name, `${h}px`);
        else document.documentElement.style.removeProperty(name);
      }
    };
    tell();
    const watch = new ResizeObserver(tell);
    for (const sel of new Set(BAR_PARTS.flatMap(([, ...sel]) => sel))) {
      const e = document.querySelector(sel);
      if (e) watch.observe(e);
    }
    return () => watch.disconnect();
  }, [key]);
}

/** Tells a sheet how tall its bar at the bottom is now, so a field that gets the cursor clears it. */
export function useFoot(key: unknown) {
  useLayoutEffect(() => {
    const foot = [...document.querySelectorAll<HTMLElement>(".sheet .foot")].pop(),
      sheet = foot?.closest<HTMLElement>(".sheet");
    if (!foot || !sheet) return;
    const tell = () => sheet.style.setProperty("--foot", `${foot.offsetHeight}px`);
    tell(); // the watch tells only with the next picture, and a field may get the cursor before that
    const watch = new ResizeObserver(tell);
    watch.observe(foot);
    return () => watch.disconnect();
  }, [key]);
}

/** Keeps the screen awake while shopping or cooking, where the phone allows it; taken again when the app comes back. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null,
      live = true;
    const take = async () => {
      try {
        if (document.visibilityState !== "visible") return;
        const got = await (navigator as any).wakeLock.request("screen");
        if (live) lock = got;
        else await got.release(); // no longer wanted by the time the phone granted it
      } catch {
        /* refused: battery saver */
      }
    };
    const back = () => {
      if (live && document.visibilityState === "visible") take();
    };
    take();
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", back);
      lock?.release().catch(() => {});
    };
  }, [on]);
}
