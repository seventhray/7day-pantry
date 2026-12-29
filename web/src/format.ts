// Dates and prices as the screens show them.
import { CURRENCIES, formatMoney, plainMoney, parseMoney } from "../../shared/money.ts";
import { formatSize, formatUnitPrice, type Pack, type Size, type unitPrice } from "../../shared/sizes.ts";
import { fullDate, fixedNumber, numbers, plainNumber, shortDate, shortDateYear } from "./locale.ts";
import { categoriesOf } from "../../shared/categories.ts";
import { plainDigits } from "../../shared/digits.ts";
import { unitSaid } from "../../shared/speech.ts";
import { YEAR } from "../../shared/unopened.ts";
import { apart, commas, language, many, t } from "./words.ts";
import * as S from "./store.ts";

/** A recipe's categories, with the comma of the language in use. */
export const categoriesSaid = (line: string) => commas(...categoriesOf(line));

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
    ? t("today")
    : days === 1
      ? t("yesterday")
      : a.getFullYear() === now.getFullYear()
        ? shortDate(a)
        : shortDateYear(a);
};

/** "30 days", "12 months": how long a household may stay unopened. */
export const inWords = (days: number) => (days === YEAR ? t("12 months") : many(days, "{n} day", "{n} days"));

/** A day written as 2027-01-31, in full. */
export const longDate = (day: string) => fullDate(new Date(`${day}T00:00`));

/** A price in a currency, as this device's region writes it. */
export const moneyIn = (minor: number, currency: string) =>
  apart(formatMoney(minor, currency, currency !== S.currencyAt(), numbers()));
/** In the currency of the store it is from; without a store, the household's. */
export const money = (minor: number, storeUid = "") => moneyIn(minor, S.currencyAt(storeUid));

/** Sums in several currencies stand side by side: nothing here knows a rate. */
export const sums = (m: Map<string, number>) => (m.size ? [...m].map(([c, n]) => moneyIn(n, c)).join(" + ") : money(0));

export const plain = (minor: number, storeUid = "") => plainMoney(minor, S.currencyAt(storeUid), numbers());

export const readPrice = (text: string, storeUid = "") => parseMoney(text, S.currencyAt(storeUid));

/** What was typed as an amount: 1.24 or 1,24. NaN when it is no number. */
export const typedNumber = (text: string) => Number(plainDigits(text).replace(/٬/g, "").replace(/[,٫]/, "."));

const CENT = new Set(["USD", "CAD", "AUD", "NZD"]);

/** A unit in the language of the app. The one by itself ("ea") is a piece there. */
export const unitWord = (u: string, n = 1) => unitSaid(u, n) ?? (u === "ea" ? unitSaid("ct", n) : undefined) ?? u;

/** A price for the amount, marked while it rests on a guess of what a pack's measure means. */
export const about = (o: S.StorePrice, per: string) => (per && o.pack && !o.pack.sure ? apart(`~${per}`) : per);

export const perUnit = (
  u: ReturnType<typeof unitPrice>,
  storeUid: string,
  /** By the pound, as meat and produce are priced. */ pound = false,
) =>
  apart(
    formatUnitPrice(
      u,
      S.region().measures,
      n => money(n, storeUid),
      CENT.has(S.currencyAt(storeUid)),
      pound,
      fixedNumber,
      unitWord,
    ),
  );

/** "$1.99/lb": what is priced as the scale says. */
export const byTheLb = (price: string) => apart(`${price}/${unitWord("lb")}`);
/** "1.5 lb", "4 × 6.5 oz" */
export const sizeText = (s: Size | null, pack?: Pack | null) =>
  apart(
    formatSize(s, pack, plainNumber, (n, unit) =>
      t("amount/{n} {unit}", { n: plainNumber(n), unit: unitWord(unit, n) }),
    ),
  );

export const hint = { seen: S.hintSeen, see: S.seeHint };

/** "Euro (EUR)" */
export const currencyName = (c: string) => {
  try {
    const n = new Intl.DisplayNames(language, { type: "currency" }).of(c);
    return n && n !== c ? `${n} (${c})` : c;
  } catch {
    return c;
  }
};
/** Every currency, by its name. */
export const currencies = () =>
  CURRENCIES.map(code => ({ code, name: currencyName(code) })).sort((a, b) => a.name.localeCompare(b.name, language));
