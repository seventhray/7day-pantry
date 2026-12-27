// How this device's region writes things. Days and months are in the language of the app's texts, in the region's order:
// a German device whose app is in English gets "Saturday 26 Dec" and "3,49 €".
import { figuresIn, REGION, regionHere, said, writing, type Said } from "./writing.ts";
import { language } from "./words.ts";

export { regionHere };
const CLOCK = new Intl.DateTimeFormat(navigator.language, { hour: "numeric" }).resolvedOptions().hourCycle;
/** The calendar and the digits of the texts, for a date. */
const own = () => {
  const { calendar, digits } = writing(language);
  return { calendar, numberingSystem: digits };
};
const date = (o: Intl.DateTimeFormatOptions) => (at: Date | number) =>
  new Date(at).toLocaleDateString(writing(language).dates, { ...o, ...own() });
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
  new Date(at).toLocaleTimeString(writing(language).dates, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: CLOCK,
    ...own(),
  });

const midnight = (d: Date, by: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + by);
/** The days of the month a day is in, by the calendar of the texts: Persian months begin around the 21st. */
export function daysOfMonth(at: Date): Date[] {
  const { calendar } = writing(language),
    name = new Intl.DateTimeFormat("en", { calendar, era: "short", year: "numeric", month: "numeric" }),
    of = (d: Date) => name.format(d),
    day = midnight(at, 0),
    days = [day];
  while (of(midnight(days[0]!, -1)) === of(day)) days.unshift(midnight(days[0]!, -1));
  while (of(midnight(days.at(-1)!, 1)) === of(day)) days.push(midnight(days.at(-1)!, 1));
  return days;
}

/** The locale that money and sizes are written in. */
export const numbers = () => writing(language).numbers;
/** "1,500" */
export const number = (n: number) => n.toLocaleString(numbers());
/** "1.5", for a field to type in and beside a unit. */
export const plainNumber = (n: number, digits = 2) =>
  n.toLocaleString(numbers(), { maximumFractionDigits: digits, useGrouping: false });
/** "6.0" */
export const fixedNumber = (n: number, digits: number) =>
  n.toLocaleString(numbers(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** "40%" */
export const percent = (n: number) => n.toLocaleString(numbers(), { style: "percent" });
/** A number as it is, in the digits of the texts: what stands by itself, outside of t(). */
export const figures = (n: number | string) => figuresIn(language, n);

/** "name, source and notes" */
export const listOf = (parts: string[]) =>
  new Intl.ListFormat(language === "en" ? "en-GB" : language, { type: "conjunction" }).format(parts);

/** Names in the order the app's language has them, or in English the device's: people type them in their own. */
let order: Intl.Collator | undefined;
export const inOrder = (a: string, b: string) =>
  (order ??= new Intl.Collator(language === "en" ? navigator.language : language, { numeric: true })).compare(a, b);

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
