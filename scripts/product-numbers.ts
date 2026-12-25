// Product numbers for reading receipts (shared/product-numbers.ts), an extra of a server: .tools/products has a folder for
// each library, with its packs. The USDA's branded foods are in the public domain. Open Food Facts, Open Products Facts,
// Open Beauty Facts and Open Pet Food Facts are under the Open Database License: the packs made of them are a database
// under that license too, which is why they are apart, with a note that says so. Beside them is one file with the words of
// all products, for telling what a line without a number may be (shared/product-match.ts), under that license as well.
//   node scripts/product-numbers.ts          downloads about 2 GB into .tools/usda and .tools/open, needs unzip
//   node scripts/product-numbers.ts words    only the file of words, from the packs that are here
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { PRODUCTS, ROOT } from "../gateway/settings.ts";
import { deflateSync } from "fflate";
import { listOf } from "../shared/product-match.ts";
import { tokensOf } from "../shared/product-words.ts";
import { realWords } from "./real-words.ts";
import { LIBRARIES, packOf, productRow as row, WORDS_FILE, type Numbered } from "../shared/product-numbers.ts";
import { branded } from "./product-library.ts";

const OPEN = ["openfoodfacts", "openproductsfacts", "openbeautyfacts", "openpetfoodfacts"],
  // Where receipts are read with English words
  WHERE = /United States|United Kingdom|Canada|Australia|New Zealand|Ireland/;

function write(to: string, rows: Iterable<Numbered>, note: string): number {
  const packs = new Map<string, Map<string, Numbered>>();
  let n = 0;
  for (const r of rows) {
    const p = packOf(r[0]);
    (packs.get(p) ?? packs.set(p, new Map()).get(p)!).set(r[0], r);
  }
  // Whole or not at all
  fs.rmSync(`${to}.half`, { recursive: true, force: true });
  fs.mkdirSync(`${to}.half`, { recursive: true });
  for (const [p, all] of packs) {
    n += all.size;
    fs.writeFileSync(path.join(`${to}.half`, `${p}.json`), JSON.stringify([...all.values()]));
  }
  fs.writeFileSync(path.join(`${to}.half`, "LICENSE.txt"), note);
  fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(`${to}.half`, to);
  return n;
}
async function* open(site: string, dir = path.join(ROOT, ".tools/open")): AsyncGenerator<Numbered> {
  const file = path.join(dir, `${site}.csv.gz`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    const r = await fetch(`https://static.${site}.org/data/en.${site}.org.products.csv.gz`);
    if (!r.ok || !r.body) throw new Error(`Couldn't download ${site}: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as WebStream), fs.createWriteStream(`${file}.half`));
    fs.renameSync(`${file}.half`, file);
  }
  let head: string[] | null = null,
    at: number[] = [];
  for await (const line of readline.createInterface({ input: fs.createReadStream(file).pipe(createGunzip()) })) {
    const f = line.split("\t");
    if (!head) {
      head = f;
      // The brands as written, which only the food has, or as sorted
      at = ["code", "product_name", f.includes("brands") ? "brands" : "brands_en", "countries_en"].map(c =>
        f.indexOf(c),
      );
      if (at.includes(-1)) throw new Error(`${site} has other columns now`);
      continue;
    }
    // Numbers of up to 12 digits are North American, wherever somebody scanned them.
    if (!WHERE.test(f[at[3]!] ?? "") && (f[at[0]!] ?? "").replace(/^0+/, "").length > 12) continue;
    const r = row(f[at[0]!] ?? "", f[at[1]!] ?? "", f[at[2]!] ?? "");
    if (r) yield r;
  }
}

const ODBL =
  "Made from Open Food Facts, Open Products Facts, Open Beauty Facts and Open Pet Food Facts (openfoodfacts.org), © their contributors. This database is made available under the Open Database License: https://opendatacommons.org/licenses/odbl/1-0/. Its contents are under the Database Contents License: https://opendatacommons.org/licenses/dbcl/1-0/.\n";
/** The words of all products, in one file. */
function writeWords(rows: () => Iterable<Numbered>): number {
  const to = path.join(PRODUCTS, WORDS_FILE),
    real = realWords(rows()),
    texts = function* () {
      for (const [, name, brand] of rows())
        yield tokensOf(`${brand} ${name}`)
          .map(real)
          .filter(w => w)
          .join(" ");
    },
    bytes = deflateSync(listOf(texts()), { level: 9 });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(`${to}.half`, bytes);
  fs.renameSync(`${to}.half`, to);
  fs.writeFileSync(
    path.join(path.dirname(to), "LICENSE.txt"),
    `${ODBL}With FoodData Central, U.S. Department of Agriculture, in the public domain.\n`,
  );
  return bytes.length;
}
/** The rows of packs that are here. */
function* packed(): Generator<Numbered> {
  for (const lib of LIBRARIES)
    for (const f of fs.readdirSync(path.join(PRODUCTS, lib)).filter(f => f.endsWith(".json")))
      yield* JSON.parse(fs.readFileSync(path.join(PRODUCTS, lib, f), "utf8")) as Numbered[];
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename && process.argv[2] === "words")
  console.log("words:", writeWords(packed), "bytes");
else if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  const usda = (await branded()).map(p => row(p.code, p.name, p.brand || p.owner)).filter(r => r !== null),
    free: Numbered[] = [];
  console.log(
    "usda:",
    write(
      path.join(PRODUCTS, "usda"),
      usda,
      "From FoodData Central, U.S. Department of Agriculture, Agricultural Research Service. fdc.nal.usda.gov. Public domain (CC0 1.0).\n",
    ),
  );
  await Promise.all(
    OPEN.map(async site => {
      for await (const r of open(site)) free.push(r);
    }),
  );
  console.log("open:", write(path.join(PRODUCTS, "open"), free, ODBL));
  console.log("words:", writeWords(packed), "bytes");
}
