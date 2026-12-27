// How this device's region writes things. Days and months are in the language of the app's texts, in the region's order:
// a German device whose app is in English gets "Saturday 26 Dec" and "3,49 €".
import { REGIONS } from "../../shared/money.ts";
import { language } from "./words.ts";

type Said = Intl.Locale & {
  getTimeZones?: () => string[] | undefined;
  timeZones?: string[];
  getWeekInfo?: () => { firstDay: number };
  weekInfo?: { firstDay: number };
};
const said = (() => {
  try {
    return new Intl.Locale(navigator.language);
  } catch {
    return new Intl.Locale("en-US");
  }
})();

const zonesOf = (region: string) => {
  const l = new Intl.Locale(`und-${region}`) as Said;
  return l.getTimeZones?.() ?? l.timeZones ?? [];
};
/**
 * Where the device is, by its clock, else by its language: plenty of phones in Berlin are set to English (US), and
 * their shops still take euros. Firefox doesn't say which clocks a region has.
 */
export function regionHere(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
    here = (r?: string) => !!r && zonesOf(r).includes(zone);
  return (here(said.region) ? said.region : REGIONS.find(here)) ?? said.maximize().region ?? "US";
}

/** The region whose way of writing is used: the one the device's language names. "en" alone names none. */
const REGION = said.region ?? regionHere();
const known = (l: string) => new Intl.DateTimeFormat(l).resolvedOptions().locale === l;
/** English as that region writes it. Where there is none, 26 Dec, as in most of the world. */
const ENGLISH = known(`en-${REGION}`) ? `en-${REGION}` : "en-001";
/** The language of the texts, as that region writes it. */
const here = () => {
  const there = new Intl.Locale(language, { region: REGION }).toString();
  return language === "en" ? ENGLISH : known(there) ? there : (language as string);
};
/** Numbers as the region writes them, in the digits the rest of the page has. */
const NUMBERS = ["Latn", "Cyrl", "Grek"].includes(said.maximize().script ?? "")
  ? new Intl.Locale(said.baseName, { region: REGION, numberingSystem: "latn" }).toString()
  : ENGLISH;
const CLOCK = new Intl.DateTimeFormat(navigator.language, { hour: "numeric" }).resolvedOptions().hourCycle;

/** The months and years are the ones the app's calendar shows, and the digits the ones its numbers have. */
const COMMON = { calendar: "gregory", numberingSystem: "latn" } as const;
const date = (o: Intl.DateTimeFormatOptions) => (at: Date | number) =>
  new Date(at).toLocaleDateString(here(), { ...o, ...COMMON });
/** "Saturday" */ export const weekday = date({ weekday: "long" });
/** "Sat" */ export const shortWeekday = date({ weekday: "short" });
/** "26 Dec" */ export const shortDate = date({ month: "short", day: "numeric" });
/** "26 Dec 2026" */ export const shortDateYear = date({ month: "short", day: "numeric", year: "numeric" });
/** "26 December 2026" */ export const fullDate = date({ month: "long", day: "numeric", year: "numeric" });
/** "Sat, 26 Dec" */ export const dayAndDate = date({ weekday: "short", month: "short", day: "numeric" });
/** "Saturday, 26 December" */ export const longDay = date({ weekday: "long", month: "long", day: "numeric" });
/** "December" */ export const month = date({ month: "long" });
/** "December 2026" */ export const monthYear = date({ month: "long", year: "numeric" });
/** "14:05" or "2:05 PM" */
export const clock = (at: Date | number) =>
  new Date(at).toLocaleTimeString(here(), { hour: "numeric", minute: "2-digit", hourCycle: CLOCK, ...COMMON });

/** "1,500" */
export const number = (n: number) => n.toLocaleString(NUMBERS);
/** "1.5", for a field to type in and beside a unit. */
export const plainNumber = (n: number, digits = 2) =>
  n.toLocaleString(NUMBERS, { maximumFractionDigits: digits, useGrouping: false });
/** "6.0" */
export const fixedNumber = (n: number, digits: number) =>
  n.toLocaleString(NUMBERS, { minimumFractionDigits: digits, maximumFractionDigits: digits });
export { NUMBERS };

/** "name, source and notes" */
export const listOf = (parts: string[]) =>
  new Intl.ListFormat(language === "en" ? "en-GB" : language, { type: "conjunction" }).format(parts);

/** Names in the order the device's language has them. */
export const IN_ORDER = new Intl.Collator(navigator.language, { numeric: true });

// Regions whose week doesn't start on Monday, for Firefox, which does not say.
const SUNDAY =
    "AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW",
  SATURDAY = "AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY";
/** The day the region starts its week on, as Date.getDay() counts: 0 is Sunday. */
export function weekStart(): number {
  const l = (said.region ? said : new Intl.Locale(`en-${REGION}`)) as Said,
    first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
  return first ? first % 7 : SUNDAY.includes(REGION) ? 0 : SATURDAY.includes(REGION) ? 6 : 1;
}
