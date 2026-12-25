// The words of real products, for reading receipts (shared/product-words.ts): web/src/library/en.bin, made from the US
// Department of Agriculture's FoodData Central, which is in the public domain. The branded foods have 440,000 products
// with their makers' names for them, many with the maker's short text beside it; the basic foods have fresh produce and
// meat. Run it for a newer version of the data; the app comes with the file.
//   node scripts/product-library.ts          downloads about 460 MB into .tools/usda, needs unzip
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { deflateSync } from "fflate";
import { ROOT } from "../gateway/settings.ts";
import { letters, levelOf, pack, pairKey, tokensOf, type Library } from "../shared/product-words.ts";

const FROM = "https://fdc.nal.usda.gov/fdc-datasets/",
  BRANDED = "FoodData_Central_branded_food_csv_2026-04-30.zip",
  BASIC = "FoodData_Central_sr_legacy_food_csv_2018-04.zip",
  TO = path.join(ROOT, "web/src/library/en.bin");
/** A product as its maker has it. short: the maker's own short text, or "". */
export type Product = { code: string; owner: string; brand: string; name: string; short: string };

async function download(name: string, dir: string) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    const r = await fetch(FROM + name);
    if (!r.ok || !r.body) throw new Error(`Couldn't download ${name}: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as WebStream), fs.createWriteStream(`${file}.half`));
    fs.renameSync(`${file}.half`, file);
  }
  return file;
}
/** The rows of a CSV file in a zip, each by the names in its first row. */
export async function* rows(zip: string, inside: string): AsyncGenerator<(column: string) => string> {
  const out = spawn("unzip", ["-p", zip, inside], { stdio: ["ignore", "pipe", "inherit"] });
  let head: Map<string, number> | null = null,
    row: string[] = [],
    field = "",
    quoted = false,
    left = "";
  for await (const chunk of out.stdout.setEncoding("utf8")) {
    const s = left + chunk;
    let from = 0,
      i = 0;
    // The last character is kept back: a quote there may be the first of two.
    for (; i < s.length - 1; i++) {
      const c = s[i];
      if (quoted) {
        if (c !== '"') continue;
        field += s.slice(from, i);
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
        from = i + 1;
      } else if (c === '"') {
        field += s.slice(from, i);
        quoted = true;
        from = i + 1;
      } else if (c === "," || c === "\n") {
        row.push((field + s.slice(from, i)).replace(/\r$/, ""));
        field = "";
        from = i + 1;
        if (c === ",") continue;
        if (!head) head = new Map(row.map((h, k) => [h, k]));
        else {
          const [here, names] = [row, head];
          yield column => here[names.get(column) ?? -1] ?? "";
        }
        row = [];
      }
    }
    field += s.slice(from, i);
    left = s.slice(i);
  }
}
/** Every product number once, as it was last given. */
export async function branded(dir = path.join(ROOT, ".tools/usda")): Promise<Product[]> {
  const zip = await download(BRANDED, dir),
    names = new Map<string, string>(),
    all = new Map<string, Product & { at: string }>();
  for await (const r of rows(zip, "*/food.csv")) names.set(r("fdc_id"), r("description"));
  for await (const r of rows(zip, "*/branded_food.csv")) {
    const code = r("gtin_upc").replace(/\D/g, "").replace(/^0+/, ""),
      had = all.get(code),
      at = r("modified_date"),
      short = r("short_description").trim() || (had?.short ?? "");
    if (had && had.at > at) had.short ||= short;
    else
      all.set(code, {
        code,
        owner: r("brand_owner").replace(/[[\]]/g, ""),
        brand: `${r("brand_name")} ${r("subbrand_name")}`.trim(),
        name: names.get(r("fdc_id")) ?? "",
        short,
        at,
      });
  }
  return [...all.values()].map(({ at: _, ...p }) => p);
}
export async function basic(dir = path.join(ROOT, ".tools/usda")): Promise<string[]> {
  const all: string[] = [];
  for await (const r of rows(await download(BASIC, dir), "*04/food.csv")) all.push(r("description"));
  return all;
}

const FEW = 12, // products a word needs
  TOGETHER = 4, // products a pair needs
  MAKERS = 5, // that a form of two letters needs
  BASICS = 5; // times a basic food counts, since there are few and everyone buys them
export function libraryOf(products: Product[], basics: string[], learnFrom = products): Library {
  const had = new Set<string>(),
    lines: { words: string[]; times: number }[] = [],
    counts = new Map<string, number>();
  const take = (text: string, times: number) => {
    const words = [...new Set(tokensOf(text))],
      key = words.join(" ");
    if (!words.length || had.has(key)) return;
    had.add(key);
    lines.push({ words, times });
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + times);
  };
  for (const p of products) take(`${p.brand} ${p.name}`, 1);
  for (const b of basics) take(b, BASICS);
  const words = [...counts]
      .filter(([, n]) => n >= FEW)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([w]) => w),
    at = new Map(words.map((w, i) => [w, i] as const)),
    n = words.length,
    all = lines.reduce((sum, l) => sum + l.times, 0),
    together = new Map<number, number>();
  for (const l of lines) {
    const is = l.words.flatMap(w => at.get(w) ?? []);
    for (let i = 0; i < is.length; i++)
      for (let j = i + 1; j < is.length; j++) {
        const k = pairKey(is[i]!, is[j]!, n);
        together.set(k, (together.get(k) ?? 0) + l.times);
      }
  }
  const pairs = [...together]
    .filter(([, times]) => times >= TOGETHER)
    .sort((a, b) => a[0] - b[0])
    .map(([k, times]) => {
      const by = counts.get(words[Math.floor(k / n)]!)! * counts.get(words[k % n]!)!;
      return [k, levelOf(Math.log(((times + 0.3) * all) / (by + 0.3 * all)))] as const;
    });
  // The makers' short texts, lined up with the names: a token stands for the word it fits best, if one does clearly.
  const learned = new Map<string, Map<number, number>>(),
    by = new Map<string, Set<string>>();
  for (const p of learnFrom) {
    if (!p.short) continue;
    const full = [...new Set(tokensOf(`${p.brand} ${p.name}`))];
    for (const t of tokensOf(p.short)) {
      if (full.includes(t)) continue;
      const fits = full
        .flatMap(w => {
          const fit = letters(t, w);
          return fit === null ? [] : [{ w, fit }];
        })
        .sort((a, b) => b.fit - a.fit);
      const word = fits[0] && at.get(fits[0].w);
      if (word === undefined || (fits[1] && fits[1].fit > fits[0]!.fit - 0.4)) continue;
      const had = learned.get(t) ?? learned.set(t, new Map()).get(t)!;
      had.set(word, (had.get(word) ?? 0) + 1);
      const who = `${t} ${word}`;
      (by.get(who) ?? by.set(who, new Set()).get(who)!).add(p.owner.toLowerCase().split(/[ ,]/)[0]!);
    }
  }
  // Two letters are mostly one maker's code for its brand.
  for (const [t, m] of learned)
    if (t.length === 2) for (const w of [...m.keys()]) if (by.get(`${t} ${w}`)!.size < MAKERS) m.delete(w);
  for (const [t, m] of learned) if (!m.size) learned.delete(t);
  return {
    products: all,
    words,
    counts: words.map(w => counts.get(w)!),
    pairs: { keys: Uint32Array.from(pairs, p => p[0]), levels: Uint8Array.from(pairs, p => p[1]) },
    short: new Map(
      [...learned].sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, m]) => [t, [...m].sort((a, b) => b[1] - a[1])]),
    ),
  };
}
export const file = (lib: Library) => deflateSync(pack(lib), { level: 9 });

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  const lib = libraryOf(await branded(), await basic()),
    bytes = file(lib);
  fs.mkdirSync(path.dirname(TO), { recursive: true });
  fs.writeFileSync(TO, bytes);
  console.log(
    `${lib.words.length} words, ${lib.pairs.keys.length} pairs, ${lib.short.size} short forms: ${Math.round(bytes.length / 1024)} KB`,
  );
}
