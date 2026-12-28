// A list the server makes for everyone, on this device: from its storage at once, and a new one when that is a day old. And
// what this device adds to one, sent without a sign-in or anything that says whose it is.
import { load, save } from "./base.ts";

const DAY = 86_400_000;
export function dailyList<T>(address: string, name: string, fetched: string, take: (body: T) => void) {
  let has = false;
  const read = async (r: Response) => {
    take((await r.json()) as T);
    has = true;
  };
  return async () => {
    const store = await globalThis.caches?.open(name).catch(() => null),
      here = await store?.match(address).catch(() => undefined);
    if (here && !has) await read(here.clone()).catch(() => {});
    if (here && Date.now() - load<number>(fetched, 0) < DAY) return;
    try {
      const tag = here?.headers.get("etag"),
        r = await fetch(address, { credentials: "omit", headers: tag ? { "if-none-match": tag } : {} });
      if (r.status !== 304) {
        if (!r.ok) return;
        await store?.put(address, r.clone()).catch(() => {});
        await read(r);
      }
      save(fetched, Date.now());
    } catch {
      /* no connection: the one from before does */
    }
  };
}
/** Whether that is done with: taken, or never to be taken by this server (400). */
export async function sendApart(address: string, body: unknown): Promise<boolean> {
  const r = await fetch(address, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    body: JSON.stringify(body),
  });
  return r.ok || r.status === 400;
}
/** A secret of this device, never sent: its marks are made from it. */
export function secretOf(key: string): string {
  let s = load<string>(key, "");
  if (!s) {
    s = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
    save(key, s);
  }
  return s;
}
