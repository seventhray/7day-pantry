// Product numbers the server looks up itself (gateway/numbers.ts), with a stand-in for UPCitemdb (port 4285): what is
// asked, what is kept, and when it waits.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { packOf } from "../shared/product-numbers.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "numbers-"));
process.env["LIST_ERRORS"] = path.join(dir, "errors.json");
process.env["LIST_PRODUCTS"] = path.join(dir, "products");
process.env["LIST_UPCITEMDB"] = "http://127.0.0.1:4285/lookup";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${JSON.stringify(detail).slice(0, 700)}`}`);
};
const DAY = 86_400_000,
  now = Date.parse("2026-12-25T12:00:00Z");

// Lines as they come for the shared list. Of these numbers the library has one, and two are a store's own.
const line = (text: string, code: string, name = "") => ({
  store: "Walmart",
  text,
  code,
  names: name ? [{ name, marks: ["a"], month: "2026-12" }] : [],
});
fs.writeFileSync(
  path.join(dir, "names.json"),
  JSON.stringify({
    lines: [
      line("GV WHL MLK", "007874235186", "Whole milk"),
      line("BANANAS", "4011"),
      line("BNLS THGH", "250452000008"),
      line("MILK GAL", "007874222682"),
      line("SHK BUNDLE", "062235661674"),
      line("ZZZ", "084726800589"),
    ],
  }),
);
const known = "7874222682";
fs.mkdirSync(path.join(dir, "products/usda"), { recursive: true });
fs.writeFileSync(
  path.join(dir, "products/usda", `${packOf(known)}.json`),
  JSON.stringify([[known, "Lemon lime soda", "GREAT VALUE"]]),
);

const asked: { url: string; headers: http.IncomingHttpHeaders }[] = [];
let answer: (upcs: string[]) => [number, object, Record<string, string>?] = () => [200, { items: [] }];
const stand = http
  .createServer((req, res) => {
    asked.push({ url: req.url!, headers: req.headers });
    const [status, body, headers] = answer(new URL(req.url!, "http://x").searchParams.get("upc")!.split(","));
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  })
  .listen(4285, "127.0.0.1");
await new Promise(r => stand.once("listening", r));

const { barcodeOf, lookedPack, lookUp, NUMBERS_FILE, toLookUp } = await import("../gateway/numbers.ts");
check(
  "a number as Walmart prints it is its barcode again, with the check digit",
  barcodeOf("62235661674") === "622356616744" && barcodeOf("7874235186") === "078742351865",
  [barcodeOf("62235661674"), barcodeOf("7874235186")],
);
check(
  "asked first are numbers of lines without a name, not in the order they came; never one the library has, a produce code or a store's own",
  toLookUp(9, now).join() === "84726800589,62235661674,7874235186",
  toLookUp(9, now),
);
answer = upcs => [
  200,
  {
    items: upcs.includes("622356616744")
      ? [{ upc: "622356616744", ean: "0622356616744", title: "Shark Carpet Cleaner  1 Gal  Lavender", brand: "Shark" }]
      : [],
  },
];
const first = await lookUp(now),
  url = asked[0]!.url;
check(
  "two go out in one question, and nothing but the numbers",
  first === 2 &&
    asked.length === 1 &&
    url === "/lookup?upc=847268005893,622356616744" &&
    !/walmart|cookie|authorization|referer/i.test(JSON.stringify(asked[0]!.headers) + url),
  asked,
);
check(
  "what is found is handed out in a pack like the libraries' own",
  JSON.stringify(lookedPack(packOf("62235661674"))) === JSON.stringify([["62235661674", "Carpet Cleaner", "Shark"]]),
  [lookedPack(packOf("62235661674")), fs.readFileSync(NUMBERS_FILE, "utf8")],
);
check(
  "what nobody knew is asked again after half a year, and what is known never",
  toLookUp(9, now + 30 * DAY).join() === "7874235186" &&
    toLookUp(9, now + 200 * DAY).join() === "84726800589,7874235186",
  [toLookUp(9, now + 30 * DAY), toLookUp(9, now + 200 * DAY)],
);
answer = () => [429, { code: "EXCEED_LIMIT" }, { "x-ratelimit-reset": String((now + 5 * 3600_000) / 1000) }];
const over = await lookUp(now),
  soon = await lookUp(now + 4 * 3600_000);
check(
  "over the limit it waits until the time it is told",
  over === 0 && soon === 0 && asked.length === 2,
  asked.length,
);
answer = () => [500, {}];
check(
  "an answer that is none changes nothing: the number is asked again",
  (await lookUp(now + 6 * 3600_000)) === 0 && asked.length === 3 && toLookUp(9, now).join() === "7874235186",
  [asked.length, toLookUp(9, now)],
);
answer = upcs => [200, { items: [{ upc: "012345678905", title: "Something else", brand: "" }], upcs }];
await lookUp(now + 7 * 3600_000);
check(
  "a product with another number is not taken for it",
  !lookedPack(packOf("7874235186")).length && toLookUp(9, now).length === 0,
  lookedPack(packOf("7874235186")),
);

answer = () => [403, { code: "FORBIDDEN" }];
const before = asked.length,
  later = now + 400 * DAY;
await lookUp(later);
await lookUp(later + 30 * DAY);
check("refused, it asks no more", asked.length === before + 1 && toLookUp(9, later).length > 0, asked.length - before);

stand.close();
fs.rmSync(dir, { recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
