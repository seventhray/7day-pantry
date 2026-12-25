import { inWords } from "./unopened.ts";

/**
 * What the server tells a phone that is no longer in its household. The app knows these words (web/src/store.ts), and
 * shows them.
 */
export const TAKEN_OUT = "You were removed from the household.",
  DELETED = "The household was deleted.";
/** Nobody opened it for so many days. Its devices keep what they have, and offer to put it back. */
export const unopened = (days: number) =>
  `The server deleted your household because no one opened the app for ${inWords(days)}.`;
export const isUnopened = (status: string) => /^The server deleted your household because no one/.test(status);
