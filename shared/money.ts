// Money in any currency. A price is a whole number of the currency's smallest unit: cents, pence, or yen, which has
// none smaller. Prices in different currencies are never added together or compared: nothing here knows a rate.
import { plainDigits } from "./digits.ts";

/** Every currency, with the regions that use it. A store's website often tells: rewe.de is in Germany, which has euros. */
const USED_IN = `
  AED:AE AFN:AF ALL:AL AMD:AM AOA:AO ARS:AR AUD:AU,CX,KI,NR,TV AWG:AW AZN:AZ BAM:BA BBD:BB BDT:BD BHD:BH
  BIF:BI BMD:BM BND:BN BOB:BO BRL:BR BSD:BS BTN:BT BWP:BW BYN:BY BZD:BZ CAD:CA CDF:CD CHF:CH,LI CLP:CL CNY:CN
  COP:CO CRC:CR CUP:CU CVE:CV CZK:CZ DJF:DJ DKK:DK,FO,GL DOP:DO DZD:DZ EGP:EG ERN:ER ETB:ET
  EUR:AD,AT,AX,BE,BG,BL,CY,DE,EE,ES,FI,FR,GF,GP,GR,HR,IE,IT,LT,LU,LV,MC,ME,MF,MQ,MT,NL,PM,PT,RE,SI,SK,SM,VA,XK,YT
  FJD:FJ FKP:FK GBP:GB,GG,IM,JE GEL:GE GHS:GH GIP:GI GMD:GM GNF:GN GTQ:GT GYD:GY HKD:HK HNL:HN HTG:HT HUF:HU
  IDR:ID ILS:IL,PS INR:IN IQD:IQ IRR:IR ISK:IS JMD:JM JOD:JO JPY:JP KES:KE KGS:KG KHR:KH KMF:KM KPW:KP KRW:KR
  KWD:KW KYD:KY KZT:KZ LAK:LA LBP:LB LKR:LK LRD:LR LSL:LS LYD:LY MAD:EH,MA MDL:MD MGA:MG MKD:MK MMK:MM MNT:MN
  MOP:MO MRU:MR MUR:MU MVR:MV MWK:MW MXN:MX MYR:MY MZN:MZ NAD:NA NGN:NG NIO:NI NOK:NO,SJ NPR:NP NZD:CK,NU,NZ
  OMR:OM PAB:PA PEN:PE PGK:PG PHP:PH PKR:PK PLN:PL PYG:PY QAR:QA RON:RO RSD:RS RUB:RU RWF:RW SAR:SA SBD:SB
  SCR:SC SDG:SD SEK:SE SGD:SG SHP:SH SLE:SL SOS:SO SRD:SR SSP:SS STN:ST SYP:SY SZL:SZ THB:TH TJS:TJ TMT:TM
  TND:TN TOP:TO TRY:TR TTD:TT TWD:TW TZS:TZ UAH:UA UGX:UG USD:AS,BQ,EC,FM,GU,MH,MP,PR,PW,SV,TC,TL,US,VG,VI
  UYU:UY UZS:UZ VES:VE VND:VN VUV:VU WST:WS XAF:CF,CG,CM,GA,GQ,TD XCD:AG,AI,DM,GD,KN,LC,MS,VC XCG:CW,SX
  XOF:BF,BJ,CI,GW,ML,NE,SN,TG XPF:NC,PF,WF YER:YE ZAR:ZA ZMW:ZM ZWG:ZW`;
const BY_REGION = new Map(
  USED_IN.trim()
    .split(/\s+/)
    .flatMap(c =>
      c
        .slice(4)
        .split(",")
        .map(r => [r, c.slice(0, 3)] as const),
    ),
);
export const REGIONS = [...BY_REGION.keys()];
export const CURRENCIES = [...new Set(BY_REGION.values())].sort();
export const currencyOfRegion = (region: string) => BY_REGION.get(region.toUpperCase()) ?? "";
// Stores whose website ends in .com and is not American.
const BY_SITE: Record<string, string> = { "tesco.com": "GBP", "asda.com": "GBP", "sobeys.com": "CAD" };
/** Countries whose ending is used everywhere: a shop at .co or .me is seldom in Colombia or Montenegro. */
const ANYWHERE = new Set(
  "ac ag ai am as bz cc cf cg cm co dj fm ga gg gl gq gs im io la lc ly me ml ms mu nu pm pw re sc sh so st sx tk tl to tv vc vg ws".split(
    " ",
  ),
);
/** The currency a website's address tells, or "": by its last part when that is a country's. */
export const currencyOfSite = (site: string) => {
  if (BY_SITE[site]) return BY_SITE[site];
  const end = site.split(".").pop() ?? "";
  if (ANYWHERE.has(end)) return "";
  return site ? currencyOfRegion(end === "uk" ? "GB" : end) : "";
};
/** What a store's prices are in: what was picked for it, else what its website tells, else the household's. */
export const storeCurrency = (picked: string, site: string, household: string) =>
  picked || currencyOfSite(site) || household || "USD";

const NONE = new Set(
    "AFN ALL BIF CLP COP DJF GNF IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PYG RWF SOS SYP UGX VND VUV XAF XOF XPF YER".split(
      " ",
    ),
  ),
  THREE = new Set(["BHD", "JOD", "KWD", "LYD", "OMR", "TND"]);
/** How many digits follow the point: 2 for most, 0 for yen, 3 for Kuwaiti dinar. */
export const digitsOf = (currency: string) => (NONE.has(currency) ? 0 : THREE.has(currency) ? 3 : 2);
/**
 * How shops with this currency usually show tax: added at the till in the US and Canada, already in the price
 * elsewhere. A receipt that shows otherwise is believed over this (shared/receipt-ocr.ts, taxedBy).
 */
export const usualTax = (currency: string): "added" | "included" =>
  currency === "USD" || currency === "CAD" ? "added" : "included";
/** Whether a receipt in this currency writes 3/4 for March 4, as in the US. Most others mean the third of April. */
export const monthFirst = (currency: string) => currency === "USD" || currency === "CAD" || currency === "PHP";
export const MAX_PRICE = 100_000_000; // in the smallest unit: a million dollars, or 100 million dong

/**
 * What someone typed or a page prints, as the smallest unit: "3.49", "$3.49", "3,49 €", "1.234,56", "1,234.56", "¥300".
 * The last point or comma is the decimal one when no more digits follow it than the currency has; otherwise it groups
 * thousands. null when it is no price.
 */
export function parseMoney(text: string, currency: string): number | null {
  const t = plainDigits(String(text ?? "").normalize("NFKC"))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",")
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
