// Imports that need the server: a recipe link, whose page a phone may not fetch itself, and a screenshot or photo,
// which the server's model reads. Pasted text and files are read on the phone, by the same reader
// (shared/import-read.ts); phones on a version from before 2026-12-23 still send those here. Handed back to the phone
// for review; nothing is saved.

import dns from "node:dns/promises";
import net from "node:net";
import https from "node:https";
import http from "node:http";

import { textOf } from "../shared/charset.ts";
import { fromModel, recipesInHtml, type Imported } from "../shared/import-read.ts";
import { LLM, LLM_MODEL } from "./settings.ts";
export * from "../shared/import-read.ts";

/** Parsed JSON from outside: any shape, so every reader below checks what it takes from it. */
type Json = any;

// ---- recipe links

const PRIVATE = new net.BlockList();
for (const [a, b] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(a, b, "ipv4");
for (const [a, b] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
] as const)
  PRIVATE.addSubnet(a, b, "ipv6");
/** True for an address on the home network, the server itself, or any range the internet doesn't route. */
export function isPrivate(ip: string): boolean {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (v4) return PRIVATE.check(v4, "ipv4");
  return net.isIPv4(ip) ? PRIVATE.check(ip, "ipv4") : net.isIPv6(ip) ? PRIVATE.check(ip, "ipv6") : true;
}
/**
 * The address lookup used for recipe links: only public addresses, checked at connection time so DNS can't switch them.
 */
const publicLookup: net.LookupFunction = (host, opts, cb) => {
  dns.lookup(host, { all: true }).then(
    addrs => {
      const ok = addrs.filter(a => !isPrivate(a.address));
      if (!ok.length || ok.length !== addrs.length)
        return cb(Object.assign(new Error("private address"), { code: "EPRIVATE" }), "");
      if (opts?.all) cb(null, ok);
      else cb(null, ok[0].address, ok[0].family);
    },
    e => cb(e, ""),
  );
};
const UA = "Mozilla/5.0 (compatible; 7dayPantry)"; // honest: a tool, never a browser
type GetOptions = { timeoutMs: number; max: number; accept?: string; plain?: boolean };
/** One answer: the page's bytes, or where it sends the reader on to. */
type Got = { bytes: Buffer; type: string } | { bytes?: undefined; redirect: string };
function getOnce(
  u: string,
  { timeoutMs, max, accept = "text/html,application/xhtml+xml", plain = false }: GetOptions,
): Promise<Got> {
  return new Promise<Got>((resolve, reject) => {
    // A link written as an address skips the lookup, so it is checked here.
    const host = new URL(u).hostname.replace(/^\[|\]$/g, "");
    if (!plain && net.isIP(host) && isPrivate(host))
      return reject(Object.assign(new Error("private address"), { code: "EPRIVATE" }));
    // plain: tests only, plain http to a local stand-in.
    const req = (plain ? http : https).get(
      u,
      {
        ...(plain ? {} : { lookup: publicLookup }),
        timeout: timeoutMs,
        headers: {
          // Said plainly: a site that turns away tools gets its way, and the person pastes the text or a screenshot
          // instead.
          "user-agent": UA,
          accept,
          "accept-language": "en-US",
          "accept-encoding": "identity",
        },
      },
      res => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: new URL(res.headers.location, u).href });
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`the page answered ${status}`));
        }
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > max) {
            req.destroy();
            reject(new Error("the page is too big"));
          } else parts.push(c);
        });
        res.on("end", () => resolve({ bytes: Buffer.concat(parts), type: String(res.headers["content-type"] ?? "") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("the page took too long")));
    req.on("error", reject);
  });
}
/** A recipe page's HTML: https only, public addresses only, up to four redirects, 6 MB, 15 s. */
export async function fetchPage(u: string, { timeoutMs = 15000, max = 6 * 1024 * 1024 } = {}): Promise<string> {
  let url = u;
  for (let hop = 0; hop < 5; hop++) {
    if (!/^https:\/\//i.test(url)) throw new Error("only https links");
    const r = await getOnce(url, { timeoutMs, max });
    if (r.bytes) return textOf(r.bytes, [], r.type);
    url = r.redirect;
  }
  throw new Error("too many redirects");
}
/**
 * Any outside fetch the gateway makes (pictures, product pages): the same rules as a recipe page, bytes and type back.
 */
export async function fetchBytes(
  u: string,
  { timeoutMs = 10000, max = 1024 * 1024, accept = "*/*", plain = false } = {},
): Promise<{ body: Buffer; type: string }> {
  let url = u;
  for (let hop = 0; hop < 5; hop++) {
    if (!(plain ? /^https?:\/\//i : /^https:\/\//i).test(url)) throw new Error("only https links");
    const r = await getOnce(url, { timeoutMs, max, accept, plain });
    if (r.bytes) return { body: r.bytes, type: r.type };
    url = r.redirect;
  }
  throw new Error("too many redirects");
}
/** A recipe link: the page's schema.org recipe. fetchHtml is fetchPage, or a stand-in for tests. */
export async function readLink(u: unknown, fetchHtml: (url: string) => Promise<string> = fetchPage): Promise<Imported> {
  let url: URL;
  try {
    url = new URL(String(u).trim());
  } catch {
    return { items: [], recipes: [], note: "That isn't a link." };
  }
  if (url.protocol !== "https:") return { items: [], recipes: [], note: "Recipe links must start with https://." };
  let html: string;
  try {
    html = await fetchHtml(url.href);
  } catch (err) {
    const e = err as { code?: string; message?: string } | null;
    return {
      items: [],
      recipes: [],
      note:
        e?.code === "EPRIVATE" || /private/.test(e?.message ?? "")
          ? "That link points inside a private network."
          : "That site doesn't let tools open its pages. Copy the recipe's text and paste it, or import a screenshot.",
    };
  }
  const recipes = recipesInHtml(html, url.href).map(r => ({
    ...r,
    source: r.source && /^https:\/\//.test(r.source) ? r.source : url.href,
  }));
  return recipes.length
    ? { items: [], recipes: recipes.slice(0, 1) }
    : {
        items: [],
        recipes: [],
        note: "That page has no recipe the list can read. Copy the recipe's text and paste it instead.",
      };
}

// ---- screenshots and photos

const SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["list", "recipe", "neither"] },
    items: { type: "array", items: { type: "string" } },
    recipe: {
      type: "object",
      properties: {
        name: { type: "string" },
        servings: { type: "string" },
        ingredients: { type: "array", items: { type: "string" } },
        steps: { type: "array", items: { type: "string" } },
        notes: { type: "string" },
      },
      required: ["name", "servings", "ingredients", "steps", "notes"],
    },
  },
  required: ["kind", "items", "recipe"],
};
const PROMPT = `This is a screenshot or photo of a shopping list or a recipe.

kind: "list" for a shopping or to-do list of things to buy, "recipe" for a recipe, "neither" otherwise.
For a list, copy each item into items exactly as written, one per entry, with its amount ("2 lb chicken thighs"). Leave out
headings, the list's title, and items shown as crossed off or checked.
For a recipe, fill recipe: name (its title), servings (as written, like "4 servings", or ""), ingredients (each ingredient
line exactly as written, with amounts, in order), steps (each direction step as written, in order, without its number),
notes (any notes, or ""). For a recipe leave items empty; for a list leave the recipe's fields empty.
Copy only what the picture shows. Do not add, guess or translate.`;

/** A screenshot or photo, read by the server's model (one at a time, like receipts). */
export async function readScreenshot(image: Uint8Array, { timeoutMs = 240000 } = {}): Promise<Imported> {
  const type = image[0] === 0xff ? "jpeg" : image[0] === 0x89 ? "png" : "webp";
  const r = await fetch(LLM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: LLM_MODEL,
      temperature: 0,
      max_tokens: 6000,
      response_format: { type: "json_schema", json_schema: { name: "import", schema: SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:image/${type};base64,${Buffer.from(image).toString("base64")}` },
            },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    }),
  });
  if (!r.ok) throw new Error(`the reader answered ${r.status}`);
  const body = (await r.json()) as Json;
  let out: Json;
  try {
    out = JSON.parse(body.choices?.[0]?.message?.content ?? "");
  } catch {
    throw new Error("the reader's answer was not readable");
  }
  return fromModel(out);
}
