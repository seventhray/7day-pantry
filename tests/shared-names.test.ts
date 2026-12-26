// The shared list of receipt names (shared/shared-names.ts, gateway/names.ts): what may go out, how meanings are counted,
// and a gateway of its own (port 4284) that takes them in and hands them out. The app's side is in phone-ocr.test.ts.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { composeReceipt } from "../shared/receipt-names.ts";
import { parseOcr } from "../shared/receipt-ocr.ts";
import { readableName } from "../shared/receipt-words.ts";
import {
  add,
  asCorrection,
  forget,
  handedOut,
  markFor,
  meaningsOf,
  namesOf,
  type Correction,
  type Line,
} from "../shared/shared-names.ts";
import { chainOf } from "../shared/known-stores.ts";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${JSON.stringify(detail).slice(0, 700)}`}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** What device d says a line is. */
const says = (d: string, text: string, name: string, store = "Walmart", code = ""): Correction => ({
  store,
  text,
  code,
  name,
  mark: markFor(d, { store, text, code }),
});

// What may go out
const ok = (o: object) =>
  asCorrection({ ...says("a", "GV PNT BUTTR", "Peanut butter", "Walmart", "007874237003"), ...o });
check("a corrected line goes out", ok({})?.name === "Peanut butter" && ok({})?.store === "Walmart", ok({}));
check(
  "only the store's chain is named: a small shop could tell where someone lives",
  ok({ store: "Walmart Supercenter 2241" })?.store === "Walmart" &&
    ok({ store: "Rosa's corner shop" })?.store === "" &&
    chainOf("WALMART") === "Walmart",
  [ok({ store: "Walmart Supercenter 2241" }), ok({ store: "Rosa's corner shop" })],
);
const kept = [
  "RX 1234567",
  "PRESCRIPTION COPAY",
  "MEMBER 4412",
  "GIFT CARD 25",
  "CALL 555 123 4567",
  "ACCT 5512",
  "MRS ROSE CAKE",
].filter(text => ok({ text }));
check("a prescription, a card, a person or a long number doesn't", kept.length === 0, kept);
check("Dr Pepper is no doctor", !!ok({ text: "DR PEPPER 12PK", name: "Dr Pepper" }));
const bad = ["me@example.com", "www.example.com", "x", "a".repeat(41), "<b>Milk</b>", "555-123-4567", "12"].filter(
  name => ok({ name }),
);
check("nor does a name that is no name", bad.length === 0, bad);
check("nor anything in bad order", !asCorrection(null) && !ok({ mark: "" }) && !ok({ code: "x" }) && !ok({ text: 4 }));
check(
  "a device's marks are the same for one line, and tell nothing about two",
  says("a", "MILK", "Milk").mark === says("a", "MILK", "Oat milk").mark &&
    says("a", "MILK", "Milk").mark !== says("a", "MILKS", "Milk").mark &&
    says("a", "MILK", "Milk").mark !== says("b", "MILK", "Milk").mark,
);

// Counting
const lines = new Map<string, Line>(),
  put = (...all: Correction[]) => all.forEach(c => add(lines, c, "2026-12"));
put(says("a", "BC SDNLY SL", "Pasta salad"), says("b", "BC SDNLY SL", "Suddenly Salad"));
check(
  "a name in grocery words is good from the first one; another waits for three",
  namesOf(lines.get("Walmart\nBC SDNLY SL\n")!)
    .map(n => n[0])
    .join() === "Pasta salad",
  [...lines.values()],
);
check("printed words that aren't grocery words wait for three devices", handedOut(lines.values()).length === 0);
put(says("b", "BC SDNLY SL", "suddenly salad"), says("b", "BC SDNLY SL", "Suddenly Salad"));
check("the same device twice is one", handedOut(lines.values()).length === 0, handedOut(lines.values()));
put(says("c", "BC SDNLY SL", "Suddenly Salad"), says("d", "BC SDNLY SL", "Suddenly Salad"));
const rows = handedOut(lines.values());
check(
  "a line has several meanings, the likeliest first, with how many gave each",
  rows.map(r => `${r[3]} ${r[4]}`).join() === "Suddenly Salad 3,Pasta salad 1",
  rows,
);
check("nothing handed out has a device's mark", !/[0-9a-f]{16}/.test(JSON.stringify(rows)), rows);
put(says("a", "BC SDNLY SL", "Suddenly Salad"));
check("who changes their mind takes the first answer back", handedOut(lines.values()).length === 1, [
  ...lines.values(),
]);
put(says("d", "BC SDNLY SL", "Suddenly Salad"));

// A misread receipt, with somebody's words beside the product
const someone = (text: string, code = "", devices = 1) => {
  const m = new Map<string, Line>();
  for (let i = 0; i < devices; i++) {
    const c = asCorrection(says(`${i}`, text, "Milk", "Walmart", code));
    if (c) add(m, c, "2026-12");
  }
  return { kept: m.size, out: handedOut(m.values()) };
};
const refused = [
  "MILK jane@example.com",
  "MILK www.example.com",
  "MILK EXAMPLE.COM",
  "MILK (555) 123-4567",
  "MILK 555-123-4567",
  "MILK 123 MAIN ST",
  "MILK 9 N ELM GROVE ROAD",
  "MILK APT 4 12 LONG LANE",
  "MILK 123 PARK COURT",
  "MILK PO BOX 123",
  "MILK 1234 MAIN ST",
  "MILK 1234 PARK CT",
  "MILK CORN OH 45501",
].filter(t => someone(t).kept);
check("an address, a phone number or an email address on a line keeps all of it here", !refused.length, refused);
check(
  "a price beside an @, and St. Louis ribs, are no address",
  ["MILK 2@3.99", "2 LB ST LOUIS RIBS", "512345 DIET DR PEPPER", "78742 MILKY WAY"].every(t => someone(t).kept === 1),
);
check(
  "a person's name beside the product isn't handed out from one device or two",
  ["MILK JANE EXAMPLE", "MILK JAMES SMITH", "MILK LEE"].every(t => !someone(t, "", 2).out.length),
);
const streets = [
  "MILK 123 FOREST CT",
  "MILK 123 PARK CT",
  "MILK 123 PARK PL",
  "MILK 123 PARK CIR",
  "MILK 7 N APPLE HILL WAY",
].filter(t => someone(t, "", 2).out.length);
check("nor is what can be a street whose words are grocery words too", !streets.length, streets);
const counts = ["PAPER TOWEL 12 CT", "EGGS LARGE 18 CT", "EGGS 18CT LARGE", "2 LB PASTA SQ"].filter(
  t => !someone(t).out[0]?.[1],
);
check("…while a count still goes out from the first one", !counts.length, counts);
check(
  "…with a product number the line goes out by that, without the words",
  JSON.stringify(someone("MILK JANE EXAMPLE", "078742351865").out) === '[["Walmart","","078742351865","Milk",1]]',
  someone("MILK JANE EXAMPLE", "078742351865").out,
);
check("a number that can be a phone number isn't handed out either", !someone("MILK JANE", "5552234567").out.length);
check("what three devices have printed is the store's", someone("MILK ORZIGO", "", 3).out[0]?.[1] === "MILK ORZIGO");
check(
  "short forms, sizes and amounts go out from the first one",
  ["GV WHL MLK GAL", "MILK 2% 64OZ", "ORG MLK 1/2 GAL", "2 @ 3.99 MILK"].every(t => someone(t).out[0]?.[1]),
);
const mixed = ["YOGURT", "APPLES", "MILK"].map(t => says("a", t, t));
check(
  "the list is in the order of the words, not in the order they came",
  handedOut(
    new Map(mixed.map(c => [c.text, { ...c, names: [{ name: "Milk", month: "2026-12", marks: ["a"] }] }])).values(),
  )
    .map(r => r[1])
    .join() === "APPLES,MILK,YOGURT",
);
put(says("z", "LOCAL THING", "Dannys zork"));
forget(lines, new Date("2027-11-30"));
const after = lines.has("Walmart\nLOCAL THING\n");
forget(lines, new Date("2027-12-01"));
check(
  "a name nobody else gave goes within 12 months",
  after && !lines.has("Walmart\nLOCAL THING\n") && lines.size === 1,
);
const held = new Map<string, Line>(),
  jane = asCorrection(says("a", "MILK JANE EXAMPLE", "Milk", "Walmart", "078742351865"))!;
add(held, jane, "2026-12");
forget(held, new Date("2027-11-30"));
const kept11 = held.size;
forget(held, new Date("2027-12-01"));
check("…and so do printed words that nobody else got", kept11 === 1 && held.size === 0);

// Looking up
const call = meaningsOf([
  ["Target", "BC SDNLY SL", "212140031", "Suddenly Salad", 4],
  ["", "BC SDNLY SL", "", "Birthday candles", 9],
  ["Walmart", "GV MLK", "007874235186", "Whole milk", 2],
  ["Aldi", "HONEY", "410037", "Honey", 1],
]);
check(
  "the same words mean more at the same chain",
  call.names({ text: "BC SDNLY SL", code: "" }, "TARGET")[0] === "Suddenly Salad" &&
    call.names({ text: "BC SDNLY SL", code: "" }, "Kroger")[0] === "Birthday candles" &&
    call.names({ text: "BC SDNLY SL", code: "" }, "TARGET").length === 2,
);
check(
  "a barcode is known at every store, a store's own number at its own",
  call.names({ text: "MILK WHL GAL", code: "078742351865" }, "Aldi")[0] === "Whole milk" &&
    call.names({ text: "X", code: "410037" }, "ALDI")[0] === "Honey" &&
    !call.names({ text: "X", code: "410037" }, "Walmart").length,
);
const learned = meaningsOf([
  ["Target", "KETTL CHIP", "", "Kettle chips", 2],
  ["Target", "BC SDNLY SL", "", "Suddenly Salad", 1],
  ["Walmart", "CRN CHIP", "", "Corn chips", 1],
  ["Walmart", "CRN JUICE", "", "Cran juice", 1],
]);
check(
  "corrections teach the shortened words in them, for lines nobody has corrected",
  learned.word("KETTL", "Kroger") === "kettle" &&
    readableName("KETTL SDNLY SALT", w => learned.word(w, "Target")) === "Kettle suddenly salt",
  [learned.word("KETTL", "Kroger"), readableName("KETTL SDNLY SALT", w => learned.word(w, "Target"))],
);
check("a shortened word with two meanings teaches none", learned.word("CRN", "Walmart") === "");
const group = (names: [name: string, marks: number, fits?: boolean][]) =>
  handedOut([
    {
      store: "Target",
      text: "X",
      code: "",
      names: names.map(([name, marks, fits], i) => ({
        name,
        month: "2026-12",
        marks: Array.from({ length: marks }, (_, j) => `${i}-${j}`),
        ...(fits === undefined ? {} : { fits }),
      })),
    },
  ])
    .map(r => `${r[3]} ${r[4]}`)
    .join();
check(
  "names that say the same count together: plural, hyphen, capitals, and a short form",
  group([
    ["Zorbles", 1],
    ["zorble", 1],
    ["Zorble", 1],
  ]) === "Zorbles 3" &&
    group([
      ["PB", 1],
      ["Peanut butter", 2],
      ["peanut-butter", 1],
    ]) === "Peanut butter 4" &&
    group([
      ["Tomato", 1],
      ["Tomatoes", 1],
      ["Roma tomatoes", 1],
    ]) === "Tomatoes 2,Roma tomatoes 1",
  [
    group([
      ["Zorbles", 1],
      ["zorble", 1],
      ["Zorble", 1],
    ]),
    group([
      ["Tomato", 1],
      ["Tomatoes", 1],
      ["Roma tomatoes", 1],
    ]),
  ],
);
check(
  "the model's yes hands a name out from the first device, its no waits for three",
  group([["Kettlebrand", 1, true]]) === "Kettlebrand 1" &&
    group([["Milk", 2, false]]) === "" &&
    group([["Milk", 3, false]]) === "Milk 3",
);
const receipt = (known: string[], names = new Map<string, string>()) =>
  composeReceipt(
    parseOcr({
      width: 600,
      height: 200,
      lines: ["TARGET", "BC SDNLY SL 1.92", "TOTAL 1.92"].map((text, i) => ({
        text,
        box: [10, i * 40, 400, i * 40 + 30],
        conf: 1,
      })),
    }),
    { known, names, shared: call },
  );
const [plain, mine, taught] = [
  receipt([]),
  receipt(["suddenly salad"]),
  receipt(["Noodles"], new Map([["BC SDNLY SL", "Noodles"]])),
];
check("a line gets the shared name", plain.lines[0]?.name === "Suddenly Salad" && !plain.lines[0]?.match, plain);
check("an item of that name is the match", mine.lines[0]?.match === "suddenly salad", mine.lines);
check("what the household said itself comes first", taught.lines[0]?.match === "Noodles", taught.lines);

// The gateway
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-names-")),
  APP = "http://127.0.0.1:4284",
  env = {
    ...process.env,
    LIST_ERRORS: path.join(dir, "errors.json"),
    LIST_CACHE: path.join(dir, "cache.json"),
    LIST_PORT: "4284",
    LIST_STDB: "http://127.0.0.1:9",
    LIST_DIST: dir,
    LIST_IP_HEADER: "cf-connecting-ip",
    LIST_LLM: "http://127.0.0.1:8891/",
  };
// A stand-in for the server's language model
const asked: string[] = [];
let modelUp = true;
const llm = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const text = JSON.parse(body).messages[1].content as string,
    lines = [...text.matchAll(/^\d+\. (.*)$/gm)].map(m => m[1]!);
  asked.push(text);
  if (!modelUp) {
    res.statusCode = 503;
    return void res.end();
  }
  const said = text.includes("Printed:")
    ? { reads: "", names: lines.map(l => ({ fits: !/bread/i.test(l), personal: /sarah/i.test(l) })) }
    : lines.map(l =>
        /HOVEN/.test(l)
          ? "Hoven crackers"
          : /NAKED/.test(l)
            ? "Naked"
            : /JCE/.test(l)
              ? "Apple juice"
              : /ECHO/.test(l)
                ? "Echo farm milk"
                : "",
      );
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(said) } }] }));
});
await new Promise<void>(r => llm.listen(8891, "127.0.0.1", () => r()));
const gw = spawn("node", ["gateway/main.ts"], { env, stdio: ["ignore", "ignore", "inherit"] });
try {
  for (let i = 0; i < 60 && !(await fetch(`${APP}/api/names`).catch(() => null)); i++) await sleep(100);
  const post = (names: unknown, ip: string) =>
      fetch(`${APP}/api/names`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ names }),
      }).then(r => r.status),
    get = (tag = "") => fetch(`${APP}/api/names`, { headers: tag ? { "if-none-match": tag } : {} });
  const list = async () => ((await (await get()).json()) as { names: unknown[][] }).names;
  check("an empty list at first", (await list()).length === 0);
  await post([says("a", "KETTL CHIP", "Kettlebrand"), says("a", "OG BNNS", "Bananas")], "1.1.1.1");
  await post([says("b", "KETTL CHIP", "Kettlebrand")], "1.1.1.1");
  await post([says("c", "KETTL CHIP", "Kettlebrand")], "1.1.1.1");
  check(
    "from one address, three devices saying the same count once",
    (await list()).map(r => r[3]).join() === "Bananas",
    await list(),
  );
  await post([says("b", "KETTL CHIP", "Kettlebrand")], "2.2.2.2");
  const tag = (await get()).headers.get("etag")!;
  await post([says("c", "KETTL CHIP", "Kettlebrand")], "3.3.3.3");
  check(
    "from three they count three, and the list is a new one",
    (await list()).some(r => r[3] === "Kettlebrand" && r[4] === 3) && (await get(tag)).status === 200,
    await list(),
  );
  check("a list that is the same isn't sent again", (await get((await get()).headers.get("etag")!)).status === 304);
  check(
    "nonsense and too much are refused",
    (await post("x", "4.4.4.4")) === 400 &&
      (await post([{ text: "x".repeat(70_000) }], "4.4.4.4")) === 400 &&
      (await post([null, 3, { text: "MILK" }], "4.4.4.4")) === 204,
  );
  let last = 204;
  for (let i = 0; i < 4 && last === 204; i++)
    last = await post(
      Array.from({ length: 100 }, (_, j) =>
        says("e", `THING ${"ABCDEFGHIJ"[j % 10]}${"KLMNOPQRST"[Math.floor(j / 10)]}${"UVWX"[i]}`, "Milk"),
      ),
      "5.5.5.5",
    );
  check("one address can't send without end", last === 429, last);
  const file = fs.readFileSync(path.join(dir, "names.json"), "utf8");
  check(
    "no address is kept",
    !/\d\.\d\.\d\.\d/.test(file) && (fs.statSync(path.join(dir, "names.json")).mode & 0o77) === 0,
  );
  const script = async (...args: string[]) =>
    (await promisify(execFile)("node", ["scripts/names.ts", ...args], { env, encoding: "utf8" })).stdout;
  const before = await script("kettl");
  await script("--remove", "Kettlebrand");
  await post([says("f", "KETTL CHIP", "kettlebrand")], "6.6.6.6");
  check(
    "a name can be taken out, and doesn't come back",
    /Kettlebrand \(3\)/.test(before) &&
      !/kettl/i.test(await script("kettl")) &&
      !(await list()).some(r => r[3] === "Kettlebrand"),
    [before, await script("kettl")],
  );
  // The model looks at new names
  await post(
    [says("g", "GRN WHT", "Bread"), says("g", "WHT CRKR", "Wovenettes"), says("g", "ASPRN", "Sarah pills")],
    "7.7.7.7",
  );
  const named = async (n: string) => (await list()).some(r => r[3] === n);
  check(
    "before the model has looked, grocery words are handed out, others not",
    (await named("Bread")) && !(await named("Wovenettes")),
  );
  modelUp = false;
  const none = await script("--review");
  check(
    "a model that is down changes nothing, and is asked three times at most",
    /^0 lines/.test(none) && asked.length === 3 && (await named("Bread")),
    [none, asked.length],
  );
  modelUp = true;
  asked.length = 0;
  while (!/^0 lines/.test(await script("--review")));
  check(
    "a name that fits is handed out, one that doesn't no more, and a private one is deleted",
    !(await named("Bread")) &&
      (await named("Wovenettes")) &&
      !/sarah/i.test(fs.readFileSync(path.join(dir, "names.json"), "utf8")),
    (await list()).filter(r => !/^THING/.test(String(r[1]))),
  );
  check(
    "it was told the store, the printed words and the names, and no mark",
    asked.includes("Store: Walmart\nPrinted: GRN WHT\nNames:\n1. Bread") && !/[0-9a-f]{16}/.test(asked.join()),
    asked.slice(-3),
  );
  const times = asked.length;
  await post([says("h", "GRN WHT", "Crackers")], "8.8.8.8");
  await script("--review");
  await script("--review");
  check(
    "a line is looked at again only when it has a new name, and then with all of its names",
    asked.length === times + 1 && asked.at(-1)!.endsWith("Names:\n1. Bread\n2. Crackers"),
    asked.at(-1),
  );
  // Lines a device couldn't name
  const read = async (lines: { text: string; store?: string; code?: string }[], ip = "9.9.9.9") => {
    const r = await fetch(`${APP}/api/names/read`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ lines: lines.map(l => ({ store: "Aldi", code: "", ...l })) }),
    });
    return r.ok ? ((await r.json()) as { names: string[] }).names.join() : r.status;
  };
  asked.length = 0;
  const open = [
    { text: "APL JCE" },
    { text: "HOVEN WHT CRKR" },
    { text: "NAKED" },
    { text: "ECHO ZZ" },
    { text: "RX 7712" },
  ];
  const first = await read(open);
  check(
    "lines are read by the model; the printed words again, and words that nothing printed is short for, are no answer",
    first === "Apple juice,Hoven crackers,,," && asked.length === 1 && !/RX/.test(asked[0]!),
    [first, asked],
  );
  check(
    "each line is asked about once, for everyone",
    (await read(open, "9.9.9.8")) === first && asked.length === 1,
    asked,
  );
  check("what the model read isn't on the list others get", !(await list()).some(r => r[1] === "APL JCE"));
  await post([says("k", "HOVEN WHT CRKR", "Woven crackers", "Aldi")], "8.8.8.7");
  await script("--review");
  check(
    "a corrected guess is reviewed with the guess, and the person's name takes its place",
    asked.at(-1)!.endsWith("Printed: HOVEN WHT CRKR\nNames:\n1. Woven crackers\n2. Hoven crackers") &&
      (await read([{ text: "HOVEN WHT CRKR" }])) === "Woven crackers" &&
      !/Hoven crackers/.test(await script("hoven wht crkr")),
    [asked.at(-1), await script("hoven wht crkr")],
  );
  modelUp = false;
  check(
    "with the model down it says later, and what it read before is still there",
    (await read([{ text: "NEW THING" }])) === 503 && (await read([{ text: "APL JCE" }])) === "Apple juice",
  );
  modelUp = true;
  check(
    "too many lines at once are refused",
    (await read(Array.from({ length: 13 }, () => ({ text: "NAKED" })))) === 400,
  );
  // New lines are the model's work, and few from one address; what it read before is looked up, and costs next to nothing
  const letters = "BCDFGHJKLMNP",
    fresh = (n: number) => Array.from({ length: 12 }, (_, i) => ({ text: `QX${letters[n % 12]}${letters[Math.floor(n / 12)]} ZV${letters[i]}W` })); // prettier-ignore
  let n = 0;
  while (n < 30 && Array.isArray(((await read(fresh(n), "9.9.9.7")) as string).split?.(","))) n++;
  check("an address that has asked about 240 new lines in an hour is told to wait", n === 20, n);
  check("…and still gets the lines that are known", (await read([{ text: "APL JCE" }], "9.9.9.7")) === "Apple juice" && typeof (await read(fresh(0), "9.9.9.7")) === "string"); // prettier-ignore
  check("…as others do for new ones", typeof (await read(fresh(40), "9.9.9.6")) === "string");
  while (n < 200 && typeof (await read(fresh(0), "9.9.9.7")) === "string") n++;
  check("…up to 1,200 lines", n > 60 && n < 100, n);
  await script("--remove", "Apple juice");
  check("a guess can be taken out too", (await read([{ text: "APL JCE" }])) === "");
} finally {
  gw.kill();
  llm.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
