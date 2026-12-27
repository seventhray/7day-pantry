// The app's files on the phone, so it opens with no signal (DESIGN.md, On the device). A launch tries the network for 3 seconds
// and falls back to the saved page. The app's script and style files never change under one name, so they are served
// from the phone once saved. The list itself comes from IndexedDB and the connection. Built to /sw.js by
// vite.config.ts; checked with the worker's own types (tsconfig.sw.json).
import { bestLanguage } from "./which-language.ts";
declare const self: ServiceWorkerGlobalScope;
const CACHE = "list-v1";
const PAGE = "/",
  BEFORE = "/version-before";
const WAIT_MS = 3000;

/**
 * The files a page names itself (its program and style), which it needs to open; with its workers (reading an import, a
 * receipt) and the words of products, which it needs with no signal; and all it may load later (vite.config.ts writes the list).
 */
function filesOf(html: string) {
  const first = [...new Set([...html.matchAll(/(?:src|href)="(\/(?:assets\/[^"]+|icon[^"]*))"/g)].map(m => m[1]!))],
    all = (/<meta name="app-files" content="([^"]*)"/.exec(html)?.[1] ?? "")
      .split(" ")
      .filter(f => f.startsWith("/assets/"));
  return {
    first,
    needed: [...new Set([...first, ...all.filter(f => /(?:\.worker-[\w-]+\.js|\.mjs|\.bin)$/.test(f))])],
    all: new Set([...first, ...all]),
  };
}
/**
 * "pt-BR" of a language's file (web/src/languages, named by vite.config.ts), "" of any other. Until 1.16.0 they were
 * called language-es-<hash>.js, and a device may still have one.
 */
const languageOf = (path: string) => {
  const m = /^\/assets\/language-(?:([A-Za-z-]+)\.[\w-]+\.js$|([a-z]{2})-)/.exec(path);
  return m?.[1] ?? m?.[2] ?? "";
};
/**
 * Is this what the page asked for? A server in the middle of an update, or a page somebody puts in between, answers
 * "all is well" with HTML for a script.
 */
const right = (f: string, r: Response) =>
  r.ok &&
  (/\.m?js$/.test(f) ? /javascript/ : /\.css$/.test(f) ? /^text\/css/ : /^(?!text\/html)/).test(
    r.headers.get("content-type") ?? "",
  );
/**
 * A file on the device, or fetched and right. Fails when it is not right; false when it could not be stored (storage
 * full, say).
 */
async function fetched(cache: Cache, f: string): Promise<boolean> {
  const here = await cache.match(f);
  if (here && right(f, here)) return true;
  const r = await fetch(f, { cache: "no-store" });
  if (!right(f, r)) throw new Error(`could not fetch ${f}`);
  try {
    await cache.put(f, r);
    return true;
  } catch {
    return false;
  }
}
/**
 * The page's own program and style are here, or came as they should: the new version can open. Fails when one did not.
 */
async function ready(html: string): Promise<void> {
  const cache = await caches.open(CACHE);
  await Promise.all(filesOf(html).first.map(f => fetched(cache, f)));
}
/**
 * Save the page once every file it needs is on the device, so the saved page never names a file the device does not
 * have. Each file is kept as it comes, so a download that broke off goes on where it was. Dropped are files that
 * neither this page nor the one before it may load: an app that is still open on the version before goes on.
 */
async function savePage(html: string, res: Response): Promise<void> {
  if (!html.includes('id="root"')) return; // not the app: a page of somebody's on the way, with a good answer
  const cache = await caches.open(CACHE),
    { needed, all } = filesOf(html),
    before = await cache.match(PAGE).then(p => p?.text());
  // The texts in the device's language, and in one that was picked, are needed too: with no signal the app would be in
  // English.
  const has = [...all].map(languageOf),
    speaks = new Set((await cache.keys()).map(q => languageOf(new URL(q.url).pathname)));
  speaks.add(bestLanguage(navigator.languages, ["en", ...has.filter(Boolean)]) ?? "");
  for (const f of all) if (languageOf(f) && speaks.has(languageOf(f))) needed.push(f);
  if (!(await Promise.all(needed.map(f => fetched(cache, f)))).every(Boolean)) return;
  // The version before is the last one that was another: every start saves the page, mostly the same one.
  if (before && before !== html)
    await cache.put(BEFORE, new Response(before, { headers: { "content-type": "text/plain" } }));
  const last = await cache.match(BEFORE).then(p => p?.text()),
    old = last ? filesOf(last).all : new Set<string>();
  await cache.put(PAGE, res);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/assets/") && !all.has(path) && !old.has(path)) await cache.delete(req);
  }
}

self.addEventListener("install", event => {
  event.waitUntil(
    fetch(PAGE, { cache: "no-store" })
      .then(async res => savePage(await res.clone().text(), res))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys.filter(k => k !== CACHE && k !== "ocr-models" && k !== "receipt-names").map(k => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/v1")) return;
  // A page of its own, not the app: kept as the app's page, it would be what opens with no signal.
  if (/^\/(?:privacy|licenses)/.test(url.pathname) || url.pathname.startsWith("/calendar/")) return;
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        // A new version is shown once all it needs is on the phone (a page whose script was not there yet was a blank
        // screen). Until then, and when that takes longer than a moment, the one that is here opens. The page is saved
        // by itself after: its workers and the rest need not hold up the start, nor storage that is full.
        const head = fetch(req);
        let saving: Promise<void> = Promise.resolve();
        const network = head.then(async res => {
          if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
          const html = await res.clone().text();
          if (html.includes('id="root"'))
            try {
              await ready(html);
            } catch {
              return null;
            }
          saving = savePage(html, res.clone());
          return res;
        });
        event.waitUntil(network.then(() => saving).catch(() => {}));
        const timeout = new Promise<null>(resolve => setTimeout(resolve, WAIT_MS, null));
        const res = await Promise.race([network.catch(() => null), timeout]);
        // A server that is down answers too, by way of the tunnel: "502 Bad Gateway". The app opens from the phone
        // then, as with no signal. Any other answer is one for the person, or sends the page elsewhere.
        if (res && res.status < 500 && res.status !== 429) return res;
        // With no page saved (a first visit, or storage the system emptied), the page as it came: waiting for its files
        // could be waiting for good.
        return (await caches.match(PAGE)) ?? res ?? (await head.catch(() => null)) ?? Response.error();
      })(),
    );
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icon")) {
    event.respondWith(
      caches.match(req).then(hit =>
        hit && right(url.pathname, hit)
          ? hit
          : fetch(req).then(res => {
              if (right(url.pathname, res)) {
                const copy = res.clone();
                caches.open(CACHE).then(c => c.put(req, copy));
              }
              return res;
            }),
      ),
    );
    return;
  }
  if (url.pathname === "/manifest.webmanifest") {
    event.respondWith(fetch(req).catch(async () => (await caches.match(req)) ?? Response.error()));
  }
});
