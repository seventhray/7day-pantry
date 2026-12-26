// Dates and prices as the screens show them.
import { formatMoney, plainMoney, parseMoney } from "../../shared/money.ts";
import { unitPrice, formatUnitPrice } from "../../shared/sizes.ts";
import * as S from "./store.ts";

// ---- the list

/** "today", "yesterday", "Dec 12", or with its year when that is another one. */
export const daysAgo = (at: number) => {
  const a = new Date(at),
    now = new Date();
  return Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) /
      86_400_000,
  );
};

export const day = (at: number) => {
  const a = new Date(at),
    now = new Date(),
    days = daysAgo(at);
  return days <= 0
    ? "today"
    : days === 1
      ? "yesterday"
      : a.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          ...(a.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
        });
};

/** A day written as 2027-01-31, in full. */
export const longDate = (day: string) =>
  new Date(`${day}T00:00`).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
export const shortDay = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

/** A price as this phone writes it, in the currency of the store it is from; without a store, the household's. */
export const money = (minor: number, storeUid = "") => {
  const c = S.currencyAt(storeUid);
  return formatMoney(minor, c, c !== S.currencyAt());
};

/** Sums in several currencies stand side by side: nothing here knows a rate. */
export const sums = (m: Map<string, number>) =>
  m.size ? [...m].map(([c, n]) => formatMoney(n, c, c !== S.currencyAt())).join(" + ") : money(0);

export const plain = (minor: number, storeUid = "") => plainMoney(minor, S.currencyAt(storeUid));

export const readPrice = (text: string, storeUid = "") => parseMoney(text, S.currencyAt(storeUid));

const CENT = new Set(["USD", "CAD", "AUD", "NZD"]);

/** A price for the amount, marked while it rests on a guess of what a pack's measure means. */
export const about = (o: S.StorePrice, per: string) => (per && o.pack && !o.pack.sure ? `~${per}` : per);

export const perUnit = (
  u: ReturnType<typeof unitPrice>,
  storeUid: string,
  /** By the pound, as meat and produce are priced. */ pound = false,
) => formatUnitPrice(u, S.region().measures, n => money(n, storeUid), CENT.has(S.currencyAt(storeUid)), pound);

export const hint = { seen: S.hintSeen, see: S.seeHint };

/** "Euro (EUR)", in the phone's language. */
export const currencyName = (c: string) => {
  try {
    const n = new Intl.DisplayNames(undefined, { type: "currency" }).of(c);
    return n && n !== c ? `${n} (${c})` : c;
  } catch {
    return c;
  }
};
