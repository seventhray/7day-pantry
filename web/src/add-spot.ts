// Where the floating + rests on this device (list.addButton): dragged there, moved by arrow keys, or picked in Settings.
import { useSyncExternalStore } from "react";

/** The corners and the middle of each edge: first t, m or b for top, middle and bottom, then l, c or r. */
const SPOTS = ["tl", "tc", "tr", "ml", "mr", "bl", "bc", "br"] as const;

export type Spot = (typeof SPOTS)[number];

export const spots: readonly Spot[] = SPOTS;

export const SPOT_NAMES: Record<Spot, string> = {
  br: "Bottom right",
  bc: "Bottom middle",
  bl: "Bottom left",
  mr: "Right side",
  ml: "Left side",
  tr: "Top right",
  tc: "Top middle",
  tl: "Top left",
};

const KEY = "list.addButton";

const saved = (): Spot => {
  try {
    const v = localStorage.getItem(KEY) as Spot;
    return SPOTS.includes(v) ? v : "br";
  } catch {
    return "br";
  }
};

let spot: Spot | undefined; // read when first asked for
const watching = new Set<() => void>();

export function setSpot(s: Spot) {
  spot = s;
  try {
    localStorage.setItem(KEY, s);
  } catch {
    /* this visit only */
  }
  for (const f of watching) f();
}

export const useSpot = () =>
  useSyncExternalStore(
    f => {
      watching.add(f);
      return () => watching.delete(f);
    },
    () => (spot ??= saved()),
  );
