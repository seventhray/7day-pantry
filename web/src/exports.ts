/**
 * Recipe export: the recipe box as a file other apps read, made on the phone.
 *   Paprika: a .paprikarecipes file (a zip of gzipped JSON), which Paprika, Mealie and Tandoor import.
 *   JSON: schema.org Recipe objects, which most recipe apps and sites read.
 *   Text: plain text to read, print or paste anywhere.
 * Every format reads back in through Import (tests/exports.test.ts checks the round trip).
 */
import { linkOf } from "../../shared/links.ts";
import { upTo } from "../../shared/letters.ts";
import type { Recipe } from "./overlay.ts";
import { categoriesOf } from "../../shared/categories.ts";

export type ExportKind = "paprika" | "json" | "text";
const lines = (s: string) =>
  (s || "")
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean);
const tags = (r: Recipe) => categoriesOf(r.tags);
const isLink = (s: string) => !!linkOf(s || "", true);

export function toSchema(r: Recipe) {
  return {
    "@context": "https://schema.org",
    "@type": "Recipe",
    name: r.name,
    ...(isLink(r.source) ? { url: r.source } : r.source ? { author: r.source } : {}),
    ...(r.servings ? { recipeYield: r.servings } : {}),
    recipeIngredient: lines(r.ingredients),
    recipeInstructions: lines(r.steps).map(text => ({ "@type": "HowToStep", text })),
    ...(tags(r).length ? { keywords: tags(r).join(", ") } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
  };
}

export function toText(r: Recipe): string {
  const out = [r.name];
  if (r.source) out.push(`From: ${r.source}`);
  if (r.servings) out.push(`Serves: ${r.servings}`);
  if (r.ingredients) out.push("", "Ingredients", ...lines(r.ingredients).map(l => (/:$/.test(l) ? l : `- ${l}`)));
  if (r.steps) {
    let n = 0;
    out.push("", "Directions", ...lines(r.steps).map(l => (/:$/.test(l) ? l : `${++n}. ${l}`)));
  }
  if (r.notes) out.push("", "Notes", ...lines(r.notes));
  if (r.tags) out.push("", `Categories: ${tags(r).join(", ")}`);
  return out.join("\n");
}

const stamp = (ms: number) => new Date(ms || Date.now()).toISOString().slice(0, 19).replace("T", " ");
export function toPaprika(r: Recipe) {
  return {
    uid: r.uid.toUpperCase(),
    name: r.name,
    ingredients: r.ingredients,
    directions: r.steps,
    notes: r.notes,
    servings: r.servings,
    source: isLink(r.source) ? "" : r.source,
    source_url: isLink(r.source) ? r.source : "",
    categories: tags(r),
    rating: 0,
    created: stamp(r.addedAt),
    description: "",
    nutritional_info: "",
    prep_time: "",
    cook_time: "",
    total_time: "",
    difficulty: "",
    image_url: "",
    photo: "",
    photo_data: null,
    photos: [],
    hash: "",
  };
}

// ---- files

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip with its files stored as they are (they are gzipped already). */
export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder(),
    parts: Uint8Array[] = [],
    central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name),
      crc = crc32(f.data);
    const head = new Uint8Array(30 + name.length),
      h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0800, true); // UTF-8 names
    h.setUint32(14, crc, true);
    h.setUint32(18, f.data.length, true);
    h.setUint32(22, f.data.length, true);
    h.setUint16(26, name.length, true);
    head.set(name, 30);
    const cd = new Uint8Array(46 + name.length),
      c = new DataView(cd.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, f.data.length, true);
    c.setUint32(24, f.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    cd.set(name, 46);
    parts.push(head, f.data);
    central.push(cd);
    offset += head.length + f.data.length;
  }
  const size = central.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22),
    e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  const all = [...parts, ...central, end],
    out = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of all) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

const fileName = (s: string) =>
  upTo(
    s
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "Recipe",
    80,
  );

/** The export file: its name, type and bytes. One recipe is named for itself; several are "Recipes". */
export async function exportFile(
  recipes: Recipe[],
  kind: ExportKind,
): Promise<{ name: string; type: string; data: Uint8Array }> {
  const base = recipes.length === 1 ? fileName(recipes[0].name) : "Recipes";
  if (kind === "text") {
    return {
      name: `${base}.txt`,
      type: "text/plain",
      data: new TextEncoder().encode(recipes.map(toText).join("\n\n---\n\n") + "\n"),
    };
  }
  if (kind === "json") {
    const body = recipes.length === 1 ? toSchema(recipes[0]) : recipes.map(toSchema);
    return {
      name: `${base}.json`,
      type: "application/json",
      data: new TextEncoder().encode(JSON.stringify(body, null, 2)),
    };
  }
  const seen = new Map<string, number>();
  const files = [];
  for (const r of recipes) {
    let n = fileName(r.name);
    const k = n.toLowerCase();
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    if (c) n += ` ${c + 1}`;
    files.push({ name: `${n}.paprikarecipe`, data: await gzip(JSON.stringify(toPaprika(r))) });
  }
  return { name: `${base}.paprikarecipes`, type: "application/zip", data: zip(files) };
}
