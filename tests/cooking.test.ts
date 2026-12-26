// Cooking from a recipe: ingredients and steps are crossed off, and a time starts a timer that floats over every tab.
//   npm run test:cooking      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { APP, begin, check, done, phone, sleep, text, until } from "./household.ts";

const p = await phone("Ann");
const press = (label: string, sel = "button") =>
  p.evaluate(
    (label, sel) => {
      const b = [...document.querySelectorAll<HTMLElement>(sel)].find(
        b => b.offsetParent && (b.textContent?.trim() === label || b.getAttribute("aria-label") === label),
      );
      b?.click();
      return !!b;
    },
    label,
    sel,
  );
/** With a finger, near the left end of its first line or in the middle of a short one. */
const touch = async (sel: string, n = 0) => {
  const e = (await p.$$(sel))[n]!;
  await e.evaluate(x => x.scrollIntoView({ block: "center" }));
  await sleep(100);
  const r = (await e.evaluate(x => {
    const { x: left, y, width, height } = x.getClientRects()[0]!;
    return { x: left + Math.min(width / 2, 40), y: y + Math.min(height / 2, 16) };
  })) as { x: number; y: number };
  await p.touchscreen.tap(r.x, r.y);
  await sleep(150);
};
const open = async (name: string) => {
  await p.evaluate(
    n =>
      (
        [...document.querySelectorAll(".recipe-row")].find(b => b.textContent?.startsWith(n)) as HTMLElement | undefined
      )?.click(),
    name,
  );
  await until(p, s => s.includes("Directions"));
};
const crossed = () =>
  p.evaluate(() =>
    [".ingredients.reading li", ".steps-list li"]
      .map(s => [...document.querySelectorAll(s)].map(l => (l.classList.contains("done") ? "x" : "-")).join(""))
      .join(" "),
  );
/** Each timer on the screen: what it says, its clock, and whether it is over. */
const shown = () =>
  p.evaluate(() =>
    [...document.querySelectorAll(".timer")].map(
      t =>
        `${t.querySelector(".timer-what")!.textContent} ${t.querySelector("b")!.textContent}${t.classList.contains("over") ? " over" : ""}`,
    ),
  );
const rung = () => p.evaluate(() => (window as any).notes as number);

await p.evaluateOnNewDocument(() => {
  (window as any).notes = 0;
  const make = AudioContext.prototype.createOscillator;
  AudioContext.prototype.createOscillator = function () {
    if (this.state === "running") (window as any).notes++;
    return make.call(this);
  };
});
await p.goto(APP);
await begin(p, "Ann");
await p.evaluate(() =>
  import("/src/store.ts" as string).then(S =>
    S.saveRecipes([
      {
        name: "Soup",
        source: "",
        servings: "4",
        tags: "",
        ingredients: "2 cups broth\nTo serve:\n1 onion\n1 onion",
        steps: "Simmer for 20 minutes, covered.\nTo serve:\nToast the bread for 2 seconds.\nRest 1 to 1 1/2 hours.",
        notes: "Chill it 30 minutes for a cold soup.",
      },
      {
        name: "Toast",
        source: "",
        servings: "",
        tags: "",
        ingredients: "1 slice bread",
        steps: "Toast it.",
        notes: "",
      },
    ]),
  ),
);
await press("Recipes", ".bottombar button");
await until(p, s => s.includes("Soup"));
await open("Soup");

// ---- crossing off
await touch(".ingredients.reading li button", 0);
await touch(".ingredients.reading li button", 2);
check(
  "a tap crosses off an ingredient, and only that one of two alike",
  (await crossed()) === "x--x ----",
  await crossed(),
);
await touch(".steps-list li", 0);
check("a tap on a step's words crosses off the step", (await crossed()) === "x--x x---", await crossed());
await press("More", ".stepper.scale button");
await press("Plan", ".bottombar button");
await sleep(200);
await press("Recipes", ".bottombar button");
await open("Soup");
check("both are there after another tab", (await crossed()) === "x--x x---", await crossed());
await p.reload();
await until(p, s => s.includes("Soup"));
await open("Soup");
check("…and after the app was closed", (await crossed()) === "x--x x---", await crossed());
await touch(".ingredients.reading li button", 0);
check("a second tap takes it back", (await crossed()) === "---x x---", await crossed());
await p.evaluate(() => {
  const c = JSON.parse(localStorage.getItem("list.cooking")!);
  for (const m of Object.values(c) as any[]) m.at -= 12 * 3600_000;
  localStorage.setItem("list.cooking", JSON.stringify(c));
});
await press("Plan", ".bottombar button");
await press("Recipes", ".bottombar button");
await sleep(200);
await open("Soup");
check("after 12 hours it is a recipe to cook again", (await crossed()) === "---- ----", await crossed());

// ---- timers
const times = await p.$$eval(".time", e => e.map(x => x.firstChild!.nextSibling!.textContent));
check(
  "each time in the directions and the notes can be tapped",
  times.join("|") === "20 minutes|2 seconds|1 to 1 1/2 hours|30 minutes",
  times.join("|"),
);
await touch(".time", 0);
await touch(".time", 2);
check(
  "a tap starts a timer that says what it is for, of a range the shorter time, and crosses nothing off",
  /^Simmer for 20 minutes (20:00|19:5\d)\|Rest 1 to 1 1\/2 hours (1:00:00|59:5\d)$/.test((await shown()).join("|")) &&
    (await crossed()) === "---- ----",
  (await shown()).join("|"),
);
await touch(".time", 0);
check("a second tap on the same time starts no second one", (await shown()).length === 2);
{
  const under = await p.evaluate(() => {
    const top = Math.min(...[...document.querySelectorAll(".timer")].map(t => t.getBoundingClientRect().top)),
      bar = document.querySelector(".bottombar")!.getBoundingClientRect().top;
    return [top, bar, parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar"))];
  });
  check("they lie above the tabs, and what floats there makes room", under[0]! < under[1]! && under[2]! > 100, under);
}
await press("Pause timer");
await sleep(100);
const held = (await shown())[0];
await sleep(1200);
check("Pause holds it", (await shown())[0] === held && (await shown())[1] !== undefined, (await shown()).join("|"));
await p.reload();
await until(p, s => s.includes("Soup"));
check(
  "after the app was closed one is still paused, and the other went on",
  (await shown())[0] === held && /hours 59:\d\d$/.test((await shown())[1] ?? ""),
  (await shown()).join("|"),
);
await press("Resume timer");
await sleep(1300);
check("Resume lets it go on", (await shown())[0] !== held, (await shown()).join("|"));
await press("Shop", ".bottombar button");
await sleep(300);
check("they are on every tab", (await shown()).length === 2);
await p.evaluate(() => (document.querySelectorAll(".timer-open")[1] as HTMLElement).click());
check(
  "a tap on one opens its recipe, also from another",
  await until(p, s => s.includes("Directions") && s.includes("Rest 1 to")),
  await text(p),
);
await press("Cancel timer");
await sleep(100);
await press("Cancel timer");
await sleep(200);
check("Cancel takes it away", (await shown()).length === 0 && !(await p.$(".time.on")), (await shown()).join("|"));

// ---- the end of one
await touch(".time", 1);
const before = await rung();
await press("More", ".bottombar button");
await until(p, s => s.includes("Settings"));
for (let i = 0; i < 50 && (await rung()) < 3; i++) await sleep(100);
check(
  "at its end it rings, says so aloud, and is over the sheet that is open",
  before === 0 &&
    (await rung()) >= 3 &&
    (await p.$eval(".timer.over [role=alert]", e => e.textContent)) === "Time is up: Toast the bread for 2 seconds" &&
    (await p.evaluate(() => {
      const b = [...document.querySelectorAll(".timer.over button")].pop()!,
        r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    })),
  `${before} ${await rung()} ${await shown()}`,
);
await p.screenshot({ path: fileURLToPath(new URL("./screens/cooking-over.png", import.meta.url)) });
await press("+1 min");
await sleep(200);
const quiet = await rung();
await sleep(2000);
check(
  "a minute more: it runs again, and is quiet",
  /seconds 0:5\d$/.test((await shown())[0] ?? "") && (await rung()) === quiet,
  `${await shown()} ${quiet} ${await rung()}`,
);
const later = (ago: number) =>
  p.evaluate(ago => {
    const t = JSON.parse(localStorage.getItem("list.timers")!);
    t[0].ends = Date.now() - ago;
    localStorage.setItem("list.timers", JSON.stringify(t));
  }, ago);
await later(10 * 60_000);
await p.reload();
await until(p, s => s.includes("Soup"));
await p.touchscreen.tap(200, 60);
await sleep(400);
check(
  "one that ended while the app was closed says how long ago, without a sound",
  /seconds \+10:0\d over$/.test((await shown())[0] ?? "") && (await rung()) === 0,
  `${await shown()} ${await rung()}`,
);
await later(13 * 3600_000);
await p.reload();
await until(p, s => s.includes("Soup"));
check("…and half a day later it is gone", (await shown()).length === 0, (await shown()).join("|"));

// ---- what it costs
await p.evaluate(() =>
  import("/src/store.ts" as string).then(S => {
    const at = S.addStore("Aldi"),
      list = S.addList("Bought before");
    for (const [name, cents, sizeQty, sizeUnit] of [
      ["Chicken breast", 299, 1, "lb"],
      ["Roma tomatoes", 128, 1, "lb"],
      ["Cilantro", 100, 0, ""],
      ["Flour", 299, 5, "lb"],
    ] as const) {
      S.addItem(list, name, 1, "");
      S.putOffer({ name, storeUid: at, product: "", url: "", cents, sizeQty, sizeUnit, source: "receipt" });
    }
    S.saveRecipes([
      {
        name: "Biriyani",
        source: "",
        servings: "4",
        tags: "",
        ingredients:
          "2 trays chicken breasts- about 8 chicken breasts\n5 medium roma tomatoes\n1.5 packets cilantro\ncurry leaves\nsalt",
        steps: "Cook.",
        notes: "",
      },
      {
        name: "Wraps",
        source: "",
        servings: "",
        tags: "",
        ingredients: "8 flour tortillas\n1 cup flour\nsalt",
        steps: "Bake.",
        notes: "",
      },
    ]);
  }),
);
await until(p, s => s.includes("Biriyani"));
/** The sum, and each ingredient's price. */
const costs = () =>
  p.evaluate(() =>
    [
      document.querySelector(".recipe-cost")?.textContent ?? "",
      ...[...document.querySelectorAll(".ingredients.reading li")].map(
        l => l.querySelector(".ing-price")?.textContent ?? "-",
      ),
    ].join(" | "),
  );
await open("Biriyani");
check(
  "each ingredient has the price of what it uses, and the recipe the sum",
  (await costs()) === "At least $16.71 · $4.18 a serving | $14.34 | $0.87 | $1.50 | - | -",
  await costs(),
);
await press("More", ".stepper button");
await sleep(150);
check(
  "more servings cost more, each as much",
  (await costs()) === "At least $20.90 · $4.18 a serving | $17.93 | $1.09 | $1.88 | - | -",
  await costs(),
);
check(
  "a name beside a line only where the line doesn't say it",
  (await p.$$eval(".ingredients.reading .item-tag", t => t.map(x => x.textContent).join())) === "Chicken breast",
);
await press("All recipes");
await until(p, s => s.includes("Wraps"));
await open("Wraps");
check(
  "flour tortillas don't cost what flour does",
  (await costs()) === "At least $0.16 | - | $0.16 | -",
  await costs(),
);
await press("All recipes");
await until(p, s => s.includes("Soup"));

// ---- nothing stays when the household leaves
await open("Soup");
await touch(".time", 0);
await touch(".ingredients.reading li button", 0);
const kept = () => p.evaluate(() => ["list.timers", "list.cooking"].filter(k => localStorage.getItem(k)).join());
const had = await kept();
await p.evaluate(() => import("/src/store/clear.ts" as string).then(C => C.clearHousehold()));
await sleep(300);
check(
  "leaving the household takes them off the device",
  had === "list.timers,list.cooking" && (await kept()) === "",
  `${had} / ${await kept()}`,
);
await done();
