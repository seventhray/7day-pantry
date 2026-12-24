// When and where something was bought, in a line.
import { day, money } from "./format.ts";
import * as S from "./store.ts";

type Buy = { at: number; storeUid: string; price: number };

export const boughtLine = (d: ReturnType<typeof S.useList>, b: Buy) => {
  const at = d.stores.find(s => s.uid === b.storeUid)?.name;
  return `${day(b.at)}${at ? ` at ${at}` : ""}${b.price >= 0 ? `, ${money(b.price, b.storeUid)}` : ""}`;
};

/** The same without the day: "Aldi, $3.48". */
export const boughtAt = (d: ReturnType<typeof S.useList>, b: Buy) =>
  [d.stores.find(s => s.uid === b.storeUid)?.name, b.price >= 0 ? money(b.price, b.storeUid) : ""]
    .filter(Boolean)
    .join(", ");
