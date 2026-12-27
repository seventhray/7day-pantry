// A household that nobody opens is deleted, so that people who only had a look leave nothing behind. The server does it
// (server/src/upkeep.ts), and the app says when it would.
export const DAY_MS = 86_400_000;
export const YEAR = 365;
const MONTH = 30;

/**
 * After how many days without anyone opening the app a household is deleted. Sooner with one member who made at most 5
 * changes and at most 8 KB. Starting the household is its first change, and isn't one of the 5.
 */
export const daysFor = (members: number, changes: number, bytes: number) =>
  members === 1 && changes <= 1 + 5 && bytes <= 8192 ? MONTH : YEAR;
/** As people say it. */
export const inWords = (days: number) => (days === YEAR ? "12 months" : `${days} days`);
