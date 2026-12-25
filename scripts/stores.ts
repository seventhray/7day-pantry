// The chains of the English-speaking world, for shared/store-list.ts, from the Name Suggestion Index: the list the
// editors of OpenStreetMap use (BSD-3-Clause), with the websites Wikidata has for them (CC0).
//   npm pack name-suggestion-index, unpacked anywhere, then:  node scripts/stores.ts <its package folder>
import fs from "node:fs";
import path from "node:path";
import { KNOWN_STORES, plainStore as flat, siteOf } from "../shared/stores.ts";

const from = process.argv[2];
if (!from) throw new Error("Give the folder of the unpacked name-suggestion-index package.");
type Item = {
  displayName: string;
  locationSet: { include?: (string | number[])[]; exclude?: unknown[] };
  tags: Record<string, string>;
};
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(from, "dist", f), "utf8")),
  brands = read("json/nsi.min.json").nsi as Record<string, { items: Item[] }>,
  told = read("wikidata/wikidata.min.json").wikidata as Record<string, { officialWebsites?: string[] }>;

// Where a household shops for what it eats and uses up, and for the house itself. The first of two kinds wins.
const KINDS =
  "supermarket wholesale department_store variety_store convenience chemist frozen_food health_food greengrocer butcher seafood deli farm general country_store pet alcohol beverages bakery baby_goods doityourself hardware houseware";
// The ends of their websites' addresses, and a box around each for the ones given as a circle on the map
const COUNTRIES: Record<string, { ends: RegExp; box: [w: number, s: number, e: number, n: number] }> = {
  us: { ends: /\.(?:com|us|net|org)$/, box: [-125, 24, -66, 49] },
  ca: { ends: /\.ca$/, box: [-141, 43, -52, 62] },
  gb: { ends: /\.uk$/, box: [-8, 49.8, 2, 61] },
  ie: { ends: /\.ie$/, box: [-10.7, 51.3, -5.9, 55.4] },
  au: { ends: /\.au$/, box: [112, -44, 154, -10] },
  nz: { ends: /\.nz$/, box: [166, -48, 179, -34] },
  za: { ends: /\.za$/, box: [16, -35, 33, -22] },
};
// The index says "everywhere" for some that aren't.
const WHERE: Record<string, string> = {
  "7-Eleven": "us ca au",
  "Ace Hardware": "us",
  ampm: "us",
  "B&Q": "gb ie",
  "Circle K": "us ca ie",
  "Food Basics": "ca",
  Homebase: "gb ie",
  Lidl: "us gb ie",
  Makro: "za",
  "Market Basket": "us",
  QuikTrip: "us",
  Spar: "gb ie za au",
  "Super C": "ca",
  Tesco: "gb ie",
  "Toot'n Totum": "us",
};
/** A chain's shops of another size, which its own name covers. */
const SIZES =
  /(?: (?:express|extra!?|metro(?:go)?|local|daily|marketplace|market|supercenter|supercentre|central|cellars|mini|minimark|hyper|hypermarket|gourmet|foodhall|simply food|food|more|plus!?|outlet|xl|platinum|liquors?|business cent(?:er|re)|warehouse|superstore|on the move|2go|connect|shop|swedish food market|food and drug|select convenience|pour l'entreprise|neighborhood market|pharmacy|optical|food & pharmacy))+$/i;

/** Words that stand on receipts for other reasons. */
const WORDS = new Set(
  "Welcome Normal House Central Premier United Cook Birds Paul Holiday Certified TA XL 76".split(" "),
);
/** A chain's other website: for photos, for investors. */
const NOT_ITS_SHOP = /photo|plc\.|corp|careers|jobs|investor|group\./;

type Chain = { name: string; where: Set<string>; sites: string[]; local: boolean; rank: number };
const chains = new Map<string, Chain>();
for (const [rank, kind] of [...KINDS.split(" ").map(k => `shop/${k}`), "amenity/pharmacy"].entries())
  for (const { displayName, locationSet, tags } of brands[`brands/${kind}`]?.items ?? []) {
    // "Co-op (Canada)", and "大統華 T&T Supermarket"
    const name = (tags["name:en"] ?? tags["brand:en"] ?? displayName)
      .replace(/\s*\([^)]*\)/g, "")
      .replace(/^M&S .*/, "Marks & Spencer")
      .replace(/[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}]+/gu, "")
      .trim();
    const include = locationSet.include ?? [],
      where = new Set<string>(),
      sites = [
        ...new Set(
          (told[tags["brand:wikidata"] ?? ""]?.officialWebsites ?? [])
            .map(siteOf)
            .filter(s => s && !NOT_ITS_SHOP.test(s)),
        ),
      ];
    let local = true;
    for (const x of include) {
      if (typeof x === "string") {
        const [country, ...rest] = x
          .toLowerCase()
          .replace(/\.geojson$/, "")
          .split(/[-_.]/);
        if (x === "001") for (const c of (WHERE[name] ?? "").split(" ").filter(Boolean)) where.add(c);
        else if (country && Object.hasOwn(COUNTRIES, country)) where.add(country);
        else continue;
        if (x === "001" || !/\.geojson$/.test(x) || !rest.length) local = false;
      } else {
        const [lon, lat] = x as [number, number],
          here = Object.keys(COUNTRIES).filter(c => {
            const [w, s, e, n] = COUNTRIES[c]!.box;
            return lon >= w && lon <= e && lat >= s && lat <= n;
          }),
          one = here.length > 1 ? here.find(c => sites.some(s => COUNTRIES[c]!.ends.test(s))) : here[0];
        if (one) where.add(one);
      }
    }
    if (!where.size || !/\p{L}{2}|^\d/u.test(name) || flat(name).length < 2 || WORDS.has(name)) continue;
    const had = chains.get(flat(name));
    if (!had) chains.set(flat(name), { name, where, sites, local, rank });
    else {
      for (const c of where) had.where.add(c);
      for (const s of sites) if (!had.sites.includes(s)) had.sites.push(s);
      had.local &&= local;
    }
  }
for (const [k, c] of chains) {
  const short = flat(c.name.replace(SIZES, "")),
    main = chains.get(short);
  if (main === c || (!main && (short === k || !KNOWN_STORES.some(s => flat(s[0]) === short)))) continue;
  if (main) for (const w of c.where) main.where.add(w);
  chains.delete(k);
}
// What the app has by hand (KNOWN_STORES) keeps its name: "CVS", not "CVS Pharmacy".
const known = KNOWN_STORES.map(([name, site]) => ({ name, key: flat(name), site }));
for (const c of [...chains.values()]) {
  const key = flat(c.name),
    k = known.find(
      k => key === k.key || (c.sites.includes(k.site) && (key.startsWith(k.key) || k.key.startsWith(key))),
    );
  if (!k) continue;
  c.sites.unshift(k.site);
  const same = [...chains.values()].find(x => x !== c && x.name === k.name);
  if (same) {
    for (const w of c.where) same.where.add(w);
    chains.delete(flat(c.name));
  } else c.name = k.name;
}

const order = Object.keys(COUNTRIES),
  rows = [...chains.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(c => {
      const where = order.filter(o => c.where.has(o)),
        // tesco.ie isn't Britain's: a .com goes to the first country without one of its own.
        any = c.sites.find(s => COUNTRIES["us"]!.ends.test(s)),
        sites = where.map((w, i) => c.sites.find(s => COUNTRIES[w]!.ends.test(s)) ?? (i ? "" : any) ?? "");
      return [c.name, where.map((w, i) => (sites[i] ? `${w}:${sites[i]}` : w)).join(" "), ...(c.local ? [true] : [])];
    });
const to = path.join(import.meta.dirname, "../shared/store-list.ts");
fs.writeFileSync(
  to,
  `// Made by scripts/stores.ts from the Name Suggestion Index (${read("wikidata/wikidata.min.json")._meta.version}) and Wikidata. Not to be edited by hand.

/** A chain, the countries it is in, each with its website if it has one there, and whether it is in one area only. */
export type Chain = [name: string, where: string, local?: true];
export const STORE_LIST: Chain[] = ${JSON.stringify(rows)};
`,
);
console.log(rows.length, "chains,", rows.filter(r => r[2]).length, "in one area only");
