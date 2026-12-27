// What the device says of its region and language, and how each language writes numbers and dates there. words.ts and
// locale.ts show by it.
import { REGIONS } from "../../shared/money.ts";
import { MADE_UP } from "./which-language.ts";

export type Said = Intl.Locale & {
  getTimeZones?: () => string[] | undefined;
  timeZones?: string[];
  getWeekInfo?: () => { firstDay: number };
  weekInfo?: { firstDay: number };
};
export const said = (() => {
  try {
    return new Intl.Locale(navigator.language) as Said;
  } catch {
    return new Intl.Locale("en-US") as Said;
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
export const REGION = said.region ?? regionHere();

const known = (l: string) => new Intl.DateTimeFormat(l).resolvedOptions().locale === l;
/** English as that region writes it. Where there is none, 26 Dec, as in most of the world. */
const ENGLISH = known(`en-${REGION}`) ? `en-${REGION}` : "en-001";

export type Writing = {
  /** The language of the texts, as the region writes its dates. */ dates: string;
  /** How the region writes numbers, in the digits of the texts. */ numbers: string;
  /** Unicode's name of those digits: "latn", "arab", "deva". */ digits: string;
  /** Its calendar: "gregory", or in Persian "persian". */ calendar: string;
};
let made: Writing | undefined,
  of = "";
/** How a language of the app is written in this region. English has its own digits and calendar everywhere. */
export function writing(language: string): Writing {
  if (made && of === language) return made;
  const there = new Intl.Locale(language, { region: REGION }).toString(),
    dates = language === "en" ? ENGLISH : known(there) ? there : language,
    usual = new Intl.DateTimeFormat(dates).resolvedOptions(),
    same = said.language === new Intl.Locale(dates).language,
    // The device's own wish counts too: "ar-EG-u-nu-latn".
    wish = same ? said : undefined,
    digits =
      language === "en" ? "latn" : language === MADE_UP ? "arab" : (wish?.numberingSystem ?? usual.numberingSystem),
    calendar = language === "en" ? "gregory" : (wish?.calendar ?? usual.calendar);
  const alphabet = ["Latn", "Cyrl", "Grek"].includes(said.maximize().script ?? "") && digits === "latn",
    numbers =
      same || alphabet
        ? new Intl.Locale(said.baseName, { region: REGION, numberingSystem: digits }).toString()
        : language === "en"
          ? ENGLISH
          : new Intl.Locale(dates, { numberingSystem: digits }).toString();
  of = language;
  return (made = { dates, numbers, digits, calendar });
}
/** Whole numbers and amounts in the digits of the texts, as they are. */
export function figuresIn(language: string, n: number | string): string {
  const { digits, numbers } = writing(language);
  return digits === "latn"
    ? String(n)
    : String(n).replace(/\d+(?:\.\d+)?/g, x =>
        Number(x).toLocaleString(numbers, {
          useGrouping: false,
          minimumFractionDigits: x.split(".")[1]?.length ?? 0,
          minimumIntegerDigits: Math.min(21, x.split(".")[0]!.length),
        }),
      );
}
/** The same digits by the name CSS has for them, for numbered lists. */
const IN_CSS: Record<string, string> = {
  arab: "arabic-indic",
  arabext: "persian",
  beng: "bengali",
  deva: "devanagari",
  mymr: "myanmar",
  tibt: "tibetan",
};
export const numeralsOf = (language: string) => IN_CSS[writing(language).digits] ?? "decimal";
