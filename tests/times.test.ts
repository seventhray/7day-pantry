// The times in a recipe's directions (shared/times.ts), each of which can start a timer.
import { aboutTime, timesIn } from "../shared/times.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${extra})`}`);
};
/** "20 minutes=1200" for each time found: its words and its seconds. */
const read = (s: string) => timesIn(s).map(t => `${s.slice(t.at, t.end)}=${t.ms / 1000}`);
const all = (name: string, of: [text: string, ...times: string[]][]) => {
  const wrong = of.filter(([s, ...want]) => read(s).join("|") !== want.join("|"));
  check(name, !wrong.length, wrong.map(([s, ...w]) => `${s}: ${read(s).join("|")}, not ${w.join("|")}`).join("; "));
};

all("a time, however it is written", [
  ["Simmer for 20 minutes.", "20 minutes=1200"],
  ["Bake 45 min. Cool.", "45 min=2700"],
  ["Bake 45 min. at 350", "45 min.=2700"],
  ["Microwave for 30 seconds", "30 seconds=30"],
  ["Rest 1 hour", "1 hour=3600"],
  ["Rest 2 hrs, covered", "2 hrs=7200"],
  ["Rest for an hour", "an hour=3600"],
  ["Boil ten minutes", "ten minutes=600"],
  ["Boil twenty-five minutes", "twenty-five minutes=1500"],
  ["Bake 25min", "25min=1500"],
  ["Take a 10-minute rest", "10-minute=600"],
  ["Cook 5 more minutes", "5 more minutes=300"],
  ["Cook a minute", "a minute=60"],
]);
all("parts of an hour", [
  ["Bake 1 1/2 hours", "1 1/2 hours=5400"],
  ["Bake 1½ hours", "1½ hours=5400"],
  ["Bake 1 ½ hours", "1 ½ hours=5400"],
  ["Bake 1/2 hour", "1/2 hour=1800"],
  ["Bake ¾ hour", "¾ hour=2700"],
  ["Bake 1.5 hours", "1.5 hours=5400"],
  ["Bake 1,5 hours", "1,5 hours=5400"],
  ["Rest half an hour", "half an hour=1800"],
  ["Rest a quarter of an hour", "quarter of an hour=900"],
  ["Rest an hour and a half", "an hour and a half=5400"],
  ["Rest one and a half hours", "one and a half hours=5400"],
]);
all("hours with minutes are one time", [
  ["Roast 1 hour 15 minutes", "1 hour 15 minutes=4500"],
  ["Roast 1 hour and 15 minutes", "1 hour and 15 minutes=4500"],
  ["Roast 1 hr, 15 min", "1 hr, 15 min=4500"],
  ["Roast 1h 30m", "1h 30m=5400"],
  ["Roast 1h30", "1h30=5400"],
  ["Cook 2 minutes 30 seconds", "2 minutes 30 seconds=150"],
]);
all("of a range it is the shorter one", [
  ["Fry 8 to 10 minutes", "8 to 10 minutes=480"],
  ["Fry 8-10 minutes", "8-10 minutes=480"],
  ["Fry 8 – 10 minutes", "8 – 10 minutes=480"],
  ["Bake 1 to 1 1/2 hours", "1 to 1 1/2 hours=3600"],
  ["A 10- to 15-minute rest", "10- to 15-minute=600"],
  ["Fry two or three minutes", "two or three minutes=120"],
  ["Bake 45 minutes to 1 hour", "45 minutes=2700", "1 hour=3600"],
]);
all("several in one step", [
  ["Fry 3 minutes, turn, and fry 2 minutes more.", "3 minutes=180", "2 minutes=120"],
  ["Cook 5 minutes and 10 minutes covered", "5 minutes=300", "10 minutes=600"],
]);
all("what is no time", [
  ["Bake at 350 degrees until golden"],
  ["Add a second layer, then 3 cups water"],
  ["Heat to 180C, add 2 minced cloves"],
  ["Chill overnight or 2 days"],
  ["Cut into 1/2 inch pieces"],
  ["Serves 4 hungry people"],
  ["Rest 0 minutes"],
  ["Ferment for 72 hours"],
]);

const about = (s: string, n = 0) => aboutTime(s, timesIn(s)[n]!);
const said: [string, string, number?][] = [
  ["Add the tomatoes and broth. Simmer for 20 minutes.", "Simmer for 20 minutes"],
  ["Reduce the heat to low, cover, and simmer for 20 minutes.", "Simmer for 20 minutes"],
  [
    "Cook the onion in the butter until soft, about 8 minutes.",
    "Cook the onion in the butter until soft, about 8 minutes",
  ],
  ["Fry 3 minutes, turn, and fry 2 minutes more.", "Fry 2 minutes", 1],
  ["30 minutes before serving, take it out.", "30 minutes"],
];
check(
  "a timer says what it is for, in the recipe's words",
  said.every(([s, want, n]) => about(s, n) === want),
  said.map(([s, , n]) => about(s, n)).join(" | "),
);
{
  const long = "1 ".repeat(20_000) + "minutes and ".repeat(5_000),
    t0 = performance.now();
  timesIn(long);
  check("a very long text takes no time", performance.now() - t0 < 500, performance.now() - t0);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
