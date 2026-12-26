// The shared list of prices (shared/shared-prices.ts, gateway/prices.ts): what may go out, what is kept and handed out, and
// a gateway of its own (port 4289). The app's side is in phone-ocr.test.ts.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { composeReceipt } from "../shared/receipt-names.ts";
import type { RawReceipt } from "../shared/receipt-ocr.ts";
import { inOrderOfWords, markFor } from "../shared/shared-names.ts";
import {
  addPrice,
  asPriced,
  forgetPrices,
  pricesOut,
  sharedPricesOf,
  type PricedLine,
  type PriceLine,
} from "../shared/shared-prices.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${JSON.stringify(detail).slice(0, 700)}`}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const month = new Date().toISOString().slice(0, 7);
const paid = (d: string, text: string, name: string, cents: number, more: Partial<PricedLine> = {}): PricedLine => {
  const p = { store: "Costco", text, code: "", name, cents, currency: "USD", per: "" as const, month, ...more };
  return { ...p, mark: markFor(d, p) };
};

// What may go out
const ok = (o: object) => asPriced({ ...paid("a", "ORG GRN GRPS", "Green grapes", 849), ...o });
check("a line with its price goes out", ok({})?.cents === 849 && ok({ per: "lb" })?.per === "lb", ok({}));
check(
  "…with the chain alone, and not at all from a shop that is none",
  ok({ store: "COSTCO WHOLESALE 412" })?.store === "Costco" &&
    !ok({ store: "Rosa's corner shop" }) &&
    !ok({ store: "" }),
);
check(
  "a prescription, a card or a person doesn't",
  !["RX 1234567", "MEMBER 4412", "MRS ROSE CAKE"].some(text => ok({ text })) && !ok({ name: "me@example.com" }),
);
check(
  "only the month is taken, and none from a year ago or to come",
  !ok({ month: "2026-12-25" }) && !ok({ month: "2019-01" }) && !ok({ month: "2999-01" }) && !ok({ month: "2026-13" }),
);
check(
  "nor a price that is none",
  ![0, -5, 2.5, "849", 2_000_000].some(cents => ok({ cents })) && !ok({ currency: "XXX" }) && !ok({ per: "oz" }),
);
check(
  "nothing else of what was sent is kept",
  Object.keys(ok({ receipt: "x", household: "y", date: "2026-12-25" })!)
    .sort()
    .join() === "cents,code,currency,mark,month,name,per,store,text",
);

// What is kept, and handed out
const at = (m: string) => ({ month: m });
const lines = new Map<string, PriceLine>();
for (const p of [
  paid("a", "ORG GRN GRPS", "Green grapes", 849, at("2026-10")),
  paid("a", "ORG GRN GRPS", "Green grapes", 899, at("2026-12")),
  paid("b", "ORG GRN GRPS", "Green grapes", 899, at("2026-12")),
  paid("b", "ORG GRN GRPS", "Green grapes", 299, { ...at("2026-12"), per: "lb" }),
  paid("a", "ZWQ BTS", "Dannys zork", 500, at("2026-12")),
])
  addPrice(lines, p);
check(
  "a line has its prices, the last first, by weight apart; one with a name of its own waits for three devices",
  JSON.stringify(pricesOut(lines.values())) ===
    JSON.stringify([
      ["Costco", "ORG GRN GRPS", "", "Green grapes", "USD", "", [899, 849]],
      ["Costco", "ORG GRN GRPS", "", "Green grapes", "USD", "lb", [299]],
    ]),
  pricesOut(lines.values()),
);
check(
  "the list is in the order of the words, not in the order they came",
  inOrderOfWords([...lines.values()].reverse())
    .map(l => l.text)
    .join() === "ORG GRN GRPS,ZWQ BTS",
);
forgetPrices(lines, new Date("2027-10-31"));
const one = lines.get("Costco\nORG GRN GRPS\n")?.prices.length;
forgetPrices(lines, new Date("2027-12-01"));
check("a price goes within 12 months, and the line with the last of them", one === 2 && lines.size === 0, one);

// Looking up
const paidThere = sharedPricesOf([
    ["Costco", "ORG GRN GRPS", "", "Organic green grapes", "USD", "", [899, 849]],
    ["Costco", "GRN BNS", "", "Green beans", "USD", "lb", [249]],
    ["Costco", "XTRA VRGN OLV OIL", "", "Extra virgin olive oil", "CAD", "", [1599]],
  ]),
  name = (text: string, price: number, more = {}) =>
    composeReceipt(
      {
        store: "COSTCO WHOLESALE",
        lines: [
          {
            text,
            code: "",
            name: "",
            match: "",
            price,
            qty: 1,
            each: 0,
            discount: 0,
            size: "",
            weight: "",
            perWeight: 0,
            ...more,
          },
        ],
      } as unknown as RawReceipt,
      { known: [], paid: paidThere },
    ).lines[0]!.name;
check(
  "a line that costs just what others paid there for a product whose letters fit is that product",
  name("ORGNC GRN GRPES", 8.99) === "Organic green grapes" && !/grape/i.test(name("RSTD CHKN", 8.99)),
  [name("ORGNC GRN GRPES", 8.99), name("RSTD CHKN", 8.99)],
);
check(
  "…not at another price, by weight or in another currency",
  name("ORGNC GRN GRPES", 7.99) !== "Organic green grapes" &&
    name("GRN BNNS", 2.49) !== "Green beans" &&
    name("XTR VRGN OLV", 15.99) !== "Extra virgin olive oil",
);

// The gateway
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-prices-")),
  APP = "http://127.0.0.1:4289",
  env = {
    ...process.env,
    LIST_ERRORS: path.join(dir, "errors.json"),
    LIST_CACHE: path.join(dir, "cache.json"),
    LIST_PORT: "4289",
    LIST_STDB: "http://127.0.0.1:9",
    LIST_DIST: dir,
    LIST_IP_HEADER: "cf-connecting-ip",
  };
const gw = spawn("node", ["gateway/main.ts"], { env, stdio: ["ignore", "ignore", "inherit"] });
try {
  for (let i = 0; i < 60 && !(await fetch(`${APP}/api/prices`).catch(() => null)); i++) await sleep(100);
  const post = (price: unknown, ip: string) =>
      fetch(`${APP}/api/prices`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ price }),
      }).then(r => r.status),
    list = async () => ((await (await fetch(`${APP}/api/prices`)).json()) as { prices: unknown[][] }).prices,
    file = path.join(dir, "prices.json");
  check("an empty list at first", (await list()).length === 0);
  const all = await Promise.all([
    post(paid("a", "ORG GRN GRPS", "Green grapes", 849), "1.1.1.1"),
    post(paid("a", "BANANAS", "Bananas", 199), "1.1.1.1"),
    post(paid("a", "ZWQ BTS", "Zorble bites", 500), "1.1.1.1"),
    post(paid("b", "ZWQ BTS", "Zorble bites", 500), "1.1.1.1"),
    post(paid("c", "ZWQ BTS", "Zorble bites", 500), "1.1.1.1"),
  ]);
  for (let i = 0; i < 80 && !fs.existsSync(file); i++) await sleep(100);
  check(
    "lines are taken one by one, and one address counts once",
    all.every(s => s === 204) && (await list()).map(r => r[3]).join() === "Bananas,Green grapes",
    [all, await list()],
  );
  const text = fs.readFileSync(file, "utf8");
  check(
    "the file has no address, no day, and the lines in the order of their words",
    !/\d\.\d\.\d\.\d/.test(text) &&
      !/\d{4}-\d\d-\d\d/.test(text) &&
      !/receipt|household/i.test(text) &&
      (JSON.parse(text).lines as PriceLine[]).map(l => l.text).join() === "BANANAS,ORG GRN GRPS,ZWQ BTS" &&
      (fs.statSync(file).mode & 0o77) === 0,
    text,
  );
  check(
    "nonsense, several lines at once and too much are refused",
    (await post("x", "4.4.4.4")) === 400 &&
      (await post([paid("a", "MILK", "Milk", 300)], "4.4.4.4")) === 400 &&
      (await post({ ...paid("a", "MILK", "Milk", 300), more: "x".repeat(3000) }, "4.4.4.4")) === 400,
  );
  const script = async (name: string, ...args: string[]) =>
    (await promisify(execFile)("node", [`scripts/${name}.ts`, ...args], { env, encoding: "utf8" })).stdout;
  const before = await script("prices", "grps");
  await script("names", "--remove", "Green grapes");
  check(
    "a name taken out of the names is out of the prices",
    before.includes(`${month} 849 USD`) && !/GRPS/.test(await script("prices")) && (await list()).length === 1,
    [before, await script("prices")],
  );
  let last = 204;
  for (let i = 0; i < 13 && last === 204; i++)
    last = Math.max(
      ...(await Promise.all(
        Array.from({ length: 50 }, (_, j) => post(paid("e", `THING AB${i}${j}`, "Milk", 100 + j), "5.5.5.5")),
      )),
    );
  check("one address can't send without end", last === 429, last);
} finally {
  gw.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
