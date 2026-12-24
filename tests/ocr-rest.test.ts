// When the phone's receipt reader is left alone after going wrong (web/src/phone-ocr.ts)
const kept = new Map<string, string>();
Object.assign(globalThis, {
  __ORT_VERSION__: "0",
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
});
const { rest, resting } = (await import("../web/src/" + "phone-ocr.ts")) as {
    rest: (wrong: boolean, now: number) => void;
    resting: (now: number) => boolean;
  },
  { DAY_FULL, nextDay } = await import("../shared/keeper.ts");
let failed = 0;
const check = (name: string, ok: boolean) => {
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  },
  T = Date.UTC(2026, 11, 23, 12),
  H = 3600_000;
check("nothing went wrong yet", !resting(T));
rest(true, T);
check("one receipt that took too long changes nothing", !resting(T + 1000));
rest(true, T);
check("after two in a row it is left alone for an hour", resting(T + H - 1000) && !resting(T + H + 1000));
rest(true, T);
check("after three, for a day", resting(T + 23 * H) && !resting(T + 25 * H));
rest(true, T);
check("…and no longer than that", resting(T + 23 * H) && !resting(T + 25 * H));
rest(false, T);
rest(true, T);
check("one that is read starts it over", !resting(T + 1000));
kept.set("list.reader", JSON.stringify({ why: "slow", at: T - 86_400_000 }));
check("the 30 days of an older version are over", !resting(T));
kept.set("list.reader", JSON.stringify({ at: T + 9 * H, n: 3 }));
check("a clock set back does not make it longer", !resting(T));
check(
  "the server's word for a full day is known, and its day ends at midnight UTC",
  DAY_FULL.test("the household has reached today's limit. Its changes will sync tomorrow") &&
    nextDay(T) === Date.UTC(2026, 11, 24),
);
process.exit(failed ? 1 : 0);
export {};
