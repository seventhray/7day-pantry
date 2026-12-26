// A short message at the bottom of the screen: what was removed, with Undo, or only what was done.
import { bump } from "./base.ts";

type Undo = {
  text: string;
  put: (() => void) | null;
  until: number;
  /** Done on an open sheet: shown over it. */ over: boolean;
};
export let undo: Undo | null = null; // the last one

/**
 * Show "Undo" after a removal; put is what puts it back, null when there is nothing to put back. It is there for six
 * seconds at least, and then until the next tap on anything else. Time alone doesn't take it away: some people need
 * longer to get to it.
 */
export function offerUndo(text: string, put: (() => void) | null) {
  undo = { text, put, until: Date.now() + 6000, over: !!document.querySelector(".sheet") };
  bump();
}
/** The last open sheet has closed: from then on the message is the list's. */
export function undoOnList() {
  if (!undo?.over) return;
  undo.over = false;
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
  put?.();
  bump();
}
