// Undo, for six seconds after a removal.
import { bump } from "./base.ts";

export let undo: { text: string; put: () => void; until: number } | null = null; // the last removal, for six seconds

/** Show "Undo" for six seconds after a removal; put is what puts it back. */
export function offerUndo(text: string, put: () => void) {
  undo = { text, put, until: Date.now() + 6000 };
  bump();
  setTimeout(() => {
    if (undo && undo.until <= Date.now()) {
      undo = null;
      bump();
    }
  }, 6100);
}

export function undoRemove() {
  if (!undo) return;
  const put = undo.put;
  undo = null;
  put();
  bump();
}
