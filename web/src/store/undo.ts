// Undo, after a removal.
import { bump } from "./base.ts";

export let undo: { text: string; put: () => void; until: number } | null = null; // the last removal

/**
 * Show "Undo" after a removal; put is what puts it back. It is there for six seconds at least, and then until the next tap
 * on anything else. Time alone doesn't take it away: some people need longer to get to it.
 */
export function offerUndo(text: string, put: () => void) {
  undo = { text, put, until: Date.now() + 6000 };
  bump();
}
document.addEventListener(
  "click",
  e => {
    const was = undo;
    if (!was || was.until > Date.now() || (e.target as Element | null)?.closest?.(".undo")) return;
    // After the tap has done its work: nothing on the screen moves under it.
    setTimeout(() => {
      if (undo !== was) return;
      undo = null;
      bump();
    });
  },
  true,
);

export function undoRemove() {
  if (!undo) return;
  const put = undo.put;
  undo = null;
  put();
  bump();
}
