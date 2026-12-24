// The meal plan as a calendar: the link a calendar app follows (gateway/calendar.ts) and the file for adding meals at
// once (Meals.tsx) are written here, so a meal is the same event in both. All-day events, which do not mark the day as
// busy. Only a meal's day and name go in: no lists, prices, ingredients or people.
export type CalendarMeal = { uid: string; day: string; text: string; /** Its last change, in ms. */ at: number };

/** A link's secret part: 32 characters from the phone's secure random source (192 bits). */
export const LINK_RE = /^[A-Za-z0-9_-]{32}$/;
/** How far back the link goes. Everything planned ahead is in it. */
export const DAYS_BACK = 35;

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
/** Text as a calendar file has it: commas, semicolons, backslashes and new lines marked. */
const text = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/** Lines are at most 75 bytes, continued on the next after a space; a character is never split. */
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = "",
    len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > 75) {
      out += "\r\n ";
      len = 1;
    }
    out += ch;
    len += n;
  }
  return out;
}
const nextDay = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export function mealsCalendar(meals: CalendarMeal[], name = "Meals"): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//7day Pantry//Meals//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${text(name)}`,
    // How often to look again: a wish, which each calendar app follows or not.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const m of meals
    .filter(m => /^\d{4}-\d{2}-\d{2}$/.test(m.day))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.uid < b.uid ? -1 : 1))) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${m.uid}@7day-pantry`,
      `DTSTAMP:${stamp(m.at)}`,
      `LAST-MODIFIED:${stamp(m.at)}`,
      `DTSTART;VALUE=DATE:${m.day.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${nextDay(m.day).replace(/-/g, "")}`,
      `SUMMARY:${text(m.text)}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
