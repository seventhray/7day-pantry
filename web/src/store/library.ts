// The public product libraries on this device: the words of real products, which come with the app (shared/product-words.ts);
// the list of products those words are on, which a device gets once from the server (shared/product-match.ts); and
// products by their number, a pack at a time (shared/product-numbers.ts).
import { inflateSync } from "fflate";
import {
  keysOf,
  LIBRARIES,
  LOOKED,
  numbered,
  packOf,
  WORDS_FILE,
  type Numbered,
} from "../../../shared/product-numbers.ts";
import { reader, unpack, type Meant, type Reader } from "../../../shared/product-words.ts";
import { bring } from "../bring.ts";
import { has } from "../extras.ts";
import file from "../library/en.bin?url";

let words: Reader | null = null;
/** Reads what a printed line is short for, once the words are here. */
export const library = (): Reader | undefined => words ?? undefined;
/** The words, from the app's own files. Without them the rules alone read a line. */
export async function loadLibrary(): Promise<void> {
  if (words) return;
  try {
    const r = await fetch(file);
    if (r.ok) words ??= reader(unpack(inflateSync(new Uint8Array(await r.arrayBuffer()))));
  } catch {
    /* no connection, and not on the device yet: next time */
  }
}

const LIST = `/api/products/${WORDS_FILE}`,
  STORE = "ocr-models", // with the other files for reading receipts, which the service worker leaves alone
  WAIT_MS = 30_000, // for the list to come, the first time
  READ_MS = 15_000,
  OLD_MS = 90 * 86_400_000;
const plain: RequestInit = { credentials: "omit", referrerPolicy: "no-referrer" };
/** The list on its way to the device, once: about 5 MB. */
const listHere = bring([LIST], {
  store: () => caches.open(STORE),
  get: f => fetch(f, plain),
  online: () => navigator.onLine !== false,
  now: Date.now,
  failed: why => console.warn(`receipt: the list of products is not here yet. ${why}`),
});
/** A newer list, for the next receipt, when this one is old. */
async function renew(store: Cache, had: Response) {
  const at = Date.parse(had.headers.get("date") ?? "");
  if (!(Date.now() - at > OLD_MS)) return;
  const r = await fetch(LIST, { ...plain, cache: "no-cache" });
  if (r.ok) await store.put(LIST, r);
}
/**
 * What the words of these lines stand for, by the products they may be. Nothing of a receipt leaves the device for it.
 * undefined: the list isn't here, and the words that come with the app have to do.
 */
export async function productsSay(lines: string[], signal: AbortSignal): Promise<Record<string, Meant[]> | undefined> {
  if (!globalThis.caches || !globalThis.Worker || !lines.length) return;
  let worker: Worker | undefined;
  try {
    for (const end = Date.now() + WAIT_MS; ; await new Promise(r => setTimeout(r, 500))) {
      const is = await listHere();
      if (is === "here") break;
      if (is !== "fetching" || signal.aborted || Date.now() > end || navigator.onLine === false) return;
    }
    const store = await caches.open(STORE),
      had = (await store.match(LIST))!;
    void renew(store, had.clone()).catch(() => {}); // no connection: another time
    const files = { library: await (await fetch(file)).arrayBuffer(), products: await had.arrayBuffer() };
    if (signal.aborted) return;
    const w = (worker = new Worker(new URL("../products.worker.ts", import.meta.url), { type: "module" }));
    return await new Promise(done => {
      const none = () => done(undefined);
      setTimeout(none, READ_MS);
      signal.addEventListener("abort", none);
      w.onerror = none;
      w.onmessage = (e: MessageEvent<Record<string, Meant[]>>) => done(e.data);
      w.postMessage({ files, lines }, [files.library, files.products]);
    });
  } catch {
    return;
  } finally {
    worker?.terminate();
  }
}

/** The names the libraries have for these lines' numbers. "signal": the server couldn't be reached. */
export async function productsOf(
  lines: { text: string; code: string }[],
  signal: AbortSignal,
): Promise<Record<string, string> | "signal"> {
  const from = [...LIBRARIES, ...(has("looked") ? [LOOKED] : [])],
    packs = new Map<string, Promise<Numbered[]>>(),
    pack = (name: string) => {
      const had = packs.get(name);
      if (had) return had;
      const got = fetch(`/api/products/${name}.json`, { credentials: "omit", referrerPolicy: "no-referrer", signal })
        .then(async r => (r.ok ? ((await r.json()) as Numbered[]) : []))
        .then(all => (Array.isArray(all) ? all : []));
      packs.set(name, got);
      return got;
    };
  try {
    const names = await Promise.all(
      lines.map(async l => {
        const found = await Promise.all(
          keysOf(l.code).flatMap(key =>
            from.map(async lib => (await pack(`${lib}/${packOf(key)}`)).filter(p => p[0] === key)),
          ),
        );
        return [l.code, numbered(l.text, found.flat())] as const;
      }),
    );
    return Object.fromEntries(names.filter(([, name]) => name));
  } catch {
    return "signal";
  }
}
