// Money in any currency. A price is a whole number of the currency's smallest unit: cents, pence, or yen, which has
// none smaller. Prices in different currencies are never added together or compared: nothing here knows a rate.

/** Where a currency is used, by region code. A store's website often tells: rewe.de is in Germany, which has euros. */
const BY_REGION: Record<string, string> = {
  US: "USD",
  CA: "CAD",
  MX: "MXN",
  BR: "BRL",
  AR: "ARS",
  CL: "CLP",
  PE: "PEN",
  GB: "GBP",
  IE: "EUR",
  FR: "EUR",
  DE: "EUR",
  ES: "EUR",
  IT: "EUR",
  PT: "EUR",
  NL: "EUR",
  BE: "EUR",
  LU: "EUR",
  AT: "EUR",
  FI: "EUR",
  GR: "EUR",
  SK: "EUR",
  SI: "EUR",
  EE: "EUR",
  LV: "EUR",
  LT: "EUR",
  HR: "EUR",
  MT: "EUR",
  CY: "EUR",
  CH: "CHF",
  LI: "CHF",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  IS: "ISK",
  PL: "PLN",
  CZ: "CZK",
  HU: "HUF",
  RO: "RON",
  BG: "EUR",
  RS: "RSD",
  UA: "UAH",
  TR: "TRY",
  RU: "RUB",
  IL: "ILS",
  AE: "AED",
  SA: "SAR",
  KW: "KWD",
  QA: "QAR",
  EG: "EGP",
  MA: "MAD",
  NG: "NGN",
  KE: "KES",
  GH: "GHS",
  ZA: "ZAR",
  IN: "INR",
  PK: "PKR",
  BD: "BDT",
  LK: "LKR",
  NP: "NPR",
  JP: "JPY",
  CN: "CNY",
  HK: "HKD",
  TW: "TWD",
  KR: "KRW",
  SG: "SGD",
  MY: "MYR",
  TH: "THB",
  VN: "VND",
  ID: "IDR",
  PH: "PHP",
  AU: "AUD",
  NZ: "NZD",
};
export const CURRENCIES = [...new Set(Object.values(BY_REGION))].sort();
export const currencyOfRegion = (region: string) => BY_REGION[region.toUpperCase()] ?? "";
/** The currency a website's address tells, or "": by its last part when that is a country's. */
// Stores whose website ends in .com and is not American.
const BY_SITE: Record<string, string> = { "tesco.com": "GBP", "asda.com": "GBP", "sobeys.com": "CAD" };
export const currencyOfSite = (site: string) => {
  if (BY_SITE[site]) return BY_SITE[site];
  const end = site.split(".").pop() ?? "";
  return site ? currencyOfRegion(end === "uk" ? "GB" : end) : "";
};
/** What a store's prices are in: what was picked for it, else what its website tells, else the household's. */
export const storeCurrency = (picked: string, site: string, household: string) =>
  picked || currencyOfSite(site) || household || "USD";

const NONE = new Set(["JPY", "KRW", "VND", "CLP", "ISK"]),
  THREE = new Set(["KWD"]);
/** How many digits follow the point: 2 for most, 0 for yen, 3 for Kuwaiti dinar. */
export const digitsOf = (currency: string) => (NONE.has(currency) ? 0 : THREE.has(currency) ? 3 : 2);
/**
 * How shops with this currency usually show tax: added at the till in the US and Canada, already in the price
 * elsewhere. A receipt that shows otherwise is believed over this (shared/receipt-ocr.ts, taxedBy).
 */
export const usualTax = (currency: string): "added" | "included" =>
  currency === "USD" || currency === "CAD" ? "added" : "included";
export const MAX_PRICE = 100_000_000; // in the smallest unit: a million dollars, or 100 million dong

/**
 * What someone typed or a page prints, as the smallest unit: "3.49", "$3.49", "3,49 €", "1.234,56", "1,234.56", "¥300".
 * The last point or comma is the decimal one when no more digits follow it than the currency has; otherwise it groups
 * thousands. null when it is no price.
 */
export function parseMoney(text: string, currency: string): number | null {
  const t = String(text ?? "")
    .normalize("NFKC")
    .replace(/[٫]/g, ".")
    .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[^\d.,-]/g, "")
    .replace(/^[.,]+(?=\d*[.,])|[.,-]+$/g, "");
  if (!/\d/.test(t) || t.startsWith("-")) return null;
  const digits = digitsOf(currency),
    at = Math.max(t.lastIndexOf("."), t.lastIndexOf(",")),
    after = at < 0 ? 0 : t.length - at - 1;
  const decimal = at >= 0 && digits > 0 && after > 0 && after <= digits && t.indexOf(t[at]) === at;
  const whole = (decimal ? t.slice(0, at) : t).replace(/[.,]/g, "") || "0",
    rest = decimal ? t.slice(at + 1) : "";
  const n = Number(whole + rest.padEnd(digits, "0"));
  return Number.isSafeInteger(n) && n <= MAX_PRICE ? n : null;
}
/** A number of whole units (a page's data, a model's answer) as the smallest unit; -1 when it is no price. */
export const minorOf = (n: unknown, currency: string) => {
  const x = typeof n === "number" ? n : typeof n === "string" && /^\s*\d+(\.\d+)?\s*$/.test(n) ? Number(n) : NaN;
  const m = Number.isFinite(x)
    ? Math.round(x * 10 ** digitsOf(currency))
    : (parseMoney(String(n ?? ""), currency) ?? -1);
  return m > 0 && m <= MAX_PRICE ? m : -1;
};

/**
 * "$3.49", "3,49 €", "¥300", as this phone's region writes it. other: not the household's currency, so its sign is
 * spelled out ("CA$").
 */
export function formatMoney(minor: number, currency: string, other = false, locale?: string): string {
  const d = digitsOf(currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: other ? "symbol" : "narrowSymbol",
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    }).format(minor / 10 ** d);
  } catch {
    return `${(minor / 10 ** d).toFixed(d)} ${currency}`;
  }
}
/** For a field to type in: "3.49", or "3,49" where that is how it is written. */
export function plainMoney(minor: number, currency: string, locale?: string): string {
  const d = digitsOf(currency);
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  }).format(minor / 10 ** d);
}

const SIGNS: Record<string, string> = {
  USD: "\\$|USD|US\\$",
  CAD: "\\$|CA\\$|C\\$|CAD",
  AUD: "\\$|A\\$|AU\\$|AUD",
  NZD: "\\$|NZ\\$|NZD",
  MXN: "\\$|MX\\$|MXN",
  SGD: "\\$|S\\$|SGD",
  HKD: "\\$|HK\\$|HKD",
  GBP: "£|GBP",
  EUR: "€|EUR",
  JPY: "¥|￥|円|JPY",
  CNY: "¥|￥|元|CNY|RMB",
  INR: "₹|Rs\\.?|INR",
  KRW: "₩|원|KRW",
  SEK: "kr\\.?|:-|SEK",
  NOK: "kr\\.?|NOK",
  DKK: "kr\\.?|DKK",
  CHF: "CHF|Fr\\.?",
  PLN: "zł|PLN",
  CZK: "Kč|CZK",
  BRL: "R\\$|BRL",
  TRY: "₺|TL|TRY",
  ZAR: "R|ZAR",
  UAH: "₴|грн",
  RUB: "₽|руб",
  ILS: "₪|ILS",
  PHP: "₱|PHP",
  VND: "₫|đ|VND",
  THB: "฿|THB",
};
const AMOUNT = "\\d{1,3}(?:[.,\\s\u00a0]\\d{3})+(?:[.,]\\d{1,3})?|\\d+(?:[.,]\\d{1,3})?";
/** The first price in a text (a search result's lines) written with this currency's sign, or -1. */
export function priceIn(text: string, currency: string): number {
  const sign = SIGNS[currency] ?? currency;
  const m = String(text ?? "").match(
    new RegExp(
      `(?<![\\p{L}\\p{Sc}])(?:${sign})\\s?(${AMOUNT})(?![\\d%])|(?<![\\d.,])(${AMOUNT})\\s?(?:${sign})(?![\\p{L}\\d])`,
      "u",
    ),
  );
  const got = m?.[1] ?? m?.[2];
  // A sum with no decimals where the currency has them is likelier "$5 off" than a price.
  if (!got || (digitsOf(currency) && !/[.,]\d{1,3}$/.test(got))) return -1;
  const n = parseMoney(got, currency);
  return n && n > 0 ? n : -1;
}
