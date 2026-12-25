// When the phone's receipt reader is left alone after going wrong (web/src/phone-ocr.ts), how its files get to the
// device (web/src/bring.ts), and when a server offers it (gateway/extras.ts)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasReader } from "../gateway/extras.ts";
import { readerFiles } from "../shared/reader-files.ts";
import { bring, WAITS } from "../web/src/bring.ts";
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

// A device with a made-up store and clock. bad: what the server does with each request, in order; then all is well.
{
  type Bad = "off" | "cut" | "page" | "full" | number;
  const device = (bad: Bad[], online = true) => {
    const kept = new Set<string>(),
      asked: string[] = [],
      said: [string, boolean][] = [];
    let time = 0,
      next: Bad | undefined;
    const ask = bring(["a.wasm", "b.onnx"], {
      store: async () =>
        ({
          match: async (f: string) => (kept.has(f) ? new Response("") : undefined),
          put: async (f: string) => {
            if (next === "cut") throw new TypeError("network error");
            if (next === "full") throw new DOMException("", "QuotaExceededError");
            kept.add(f);
          },
        }) as unknown as Cache,
      get: async f => {
        asked.push(f);
        next = bad.shift();
        if (next === "off") throw new TypeError("Failed to fetch");
        return new Response("", {
          status: typeof next === "number" ? next : 200,
          headers: { "content-type": next === "page" ? "text/html" : "application/wasm" },
        });
      },
      online: () => online,
      now: () => time,
      failed: (why, gaveUp) => void said.push([why, gaveUp]),
    });
    /** Asked every 2 seconds, as a receipt that waits does (web/src/scans.ts), until it is no longer fetching. */
    const wait = async (ms: number) => {
      for (const end = time + ms; time < end; time += 2000) {
        const got = await ask();
        await new Promise(r => setTimeout(r));
        if (got !== "fetching") return got;
      }
      return "fetching";
    };
    return { wait, asked, said, seconds: () => time / 1000 };
  };
  let d = device([]);
  check("both files come, each once", (await d.wait(60_000)) === "here" && d.asked.join() === "a.wasm,b.onnx");
  d = device(["off", "cut", 502, "page"]);
  check(
    "a download that fails four times is tried again, and goes on with what is missing",
    (await d.wait(300_000)) === "here" && d.asked.join() === "a.wasm,a.wasm,a.wasm,a.wasm,a.wasm,b.onnx",
  );
  check(
    "…with the reason each time",
    d.said.map(x => x[0]).join("|") ===
      "a.wasm: no connection|a.wasm: the download broke off|a.wasm: HTTP 502|a.wasm: a page came in its place" &&
      !d.said.some(x => x[1]),
  );
  d = device(Array(99).fill("off"));
  check(
    "one that fails every time is given up after more than a minute, once",
    (await d.wait(300_000)) === "absent" &&
      d.seconds() > 75 &&
      d.asked.length === WAITS.length + 1 &&
      d.said.filter(x => x[1]).length === 1,
  );
  check("…and asked again, it starts over", (await d.wait(10_000)) === "fetching" && d.asked.length > WAITS.length + 1);
  d = device(["full"]);
  check("with no room it says so at once", (await d.wait(300_000)) === "full" && d.asked.length === 1);
  d = device(Array(200).fill("off"), false);
  check(
    "with no connection it waits, and gives nothing up",
    (await d.wait(280_000)) === "fetching" && !d.said.some(x => x[1]),
  );
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-reader-")),
    files = readerFiles("9.9.9"),
    page = (head: string) => fs.writeFileSync(path.join(dir, "index.html"), `<head>${head}</head>`);
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), "");
  }
  page(`<meta name="reader-files" content="${files.join(" ")}">`);
  check("a server with the files the app names offers the reader", hasReader(dir, dir));
  fs.renameSync(path.join(dir, files[0]!), path.join(dir, "ort-9.9.8.wasm"));
  check("one with another version of its program doesn't", !hasReader(dir, dir));
  page("");
  check("nor one whose app names none", !hasReader(dir, dir));
  fs.rmSync(dir, { recursive: true });
}
process.exit(failed ? 1 : 0);
