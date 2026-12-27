// When and where something was bought, in a line.
import { day, money } from "./format.ts";
import * as S from "./store.ts";
import { t } from "./words.ts";

type Buy = { at: number; storeUid: string; price: number };

export const boughtLine = (d: ReturnType<typeof S.useList>, b: Buy) => {
  const at = d.stores.find(s => s.uid === b.storeUid)?.name;
  return `${at ? t("{date} at {store}", { date: day(b.at), store: at }) : day(b.at)}${b.price >= 0 ? `, ${money(b.price, b.storeUid)}` : ""}`;
};
