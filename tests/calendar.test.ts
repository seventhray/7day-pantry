// The meal plan as a calendar file (shared/calendar.ts). npx tsx tests/calendar.test.ts
import { LINK_RE, mealsCalendar } from "../shared/calendar.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const at = Date.UTC(2026, 11, 22, 17, 5, 9);
const cal = mealsCalendar([
  { uid: "b", day: "2026-12-31", text: "Soup; bread, and butter \\ jam\nEVIL:x", at },
  { uid: "a", day: "2026-12-28", text: "Tacos", at },
  {
    uid: "c",
    day: "2027-02-28",
    text: "Käsespätzle mit Röstzwiebeln und einem großen grünen Salat für die ganze Familie 🥗 am Sonntag",
    at,
  },
  { uid: "x", day: "someday", text: "Never", at },
]);
const lines = cal.split("\r\n"),
  whole = cal.replace(/\r\n /g, "").split("\r\n");
check(
  "it is one calendar, every line ended as the standard says",
  lines[0] === "BEGIN:VCALENDAR" && cal.endsWith("END:VCALENDAR\r\n") && !/[^\r]\n/.test(cal),
);
check(
  "a meal is an all-day event, a day long, in day order",
  whole
    .join("|")
    .includes(
      "UID:a@7day-pantry|DTSTAMP:20261222T170509Z|LAST-MODIFIED:20261222T170509Z|DTSTART;VALUE=DATE:20261228|DTEND;VALUE=DATE:20261229|SUMMARY:Tacos|TRANSP:TRANSPARENT",
    ) && cal.indexOf("UID:a@") < cal.indexOf("UID:b@"),
);
check(
  "the last day of a year and of February end on the right day",
  cal.includes("DTEND;VALUE=DATE:20270101") && cal.includes("DTEND;VALUE=DATE:20270301"),
);
check(
  "a name can't add lines of its own",
  whole.includes("SUMMARY:Soup\\; bread\\, and butter \\\\ jam\\nEVIL:x") && !whole.some(l => l.startsWith("EVIL")),
  whole.find(l => l.includes("Soup")),
);
check(
  "long names are folded at 75 bytes, never inside a letter",
  lines.every(l => Buffer.byteLength(l) <= 75) &&
    whole.some(
      l =>
        l === "SUMMARY:Käsespätzle mit Röstzwiebeln und einem großen grünen Salat für die ganze Familie 🥗 am Sonntag",
    ),
);
check(
  "it is a plain calendar: METHOD is for invitations, and asks for an organizer",
  !whole.some(l => l.startsWith("METHOD")),
);
check("a meal without a day is left out", !cal.includes("Never") && (cal.match(/BEGIN:VEVENT/g) ?? []).length === 3);
check(
  "no meals is still a calendar",
  mealsCalendar([]).startsWith("BEGIN:VCALENDAR") && !mealsCalendar([]).includes("VEVENT"),
);
check(
  "a link's secret is 32 characters and nothing else",
  LINK_RE.test("A".repeat(32)) && !LINK_RE.test("A".repeat(31)) && !LINK_RE.test("' OR 1=1 --".padEnd(32, "A")),
);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
