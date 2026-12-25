// Files a device needs once, brought into its storage. A download that breaks off is tried again, each time after a
// longer wait, and goes on with the files that are missing. Asked now and then, it says how far it is.

/** Here, on their way, not to be had after all tries, or no room for them. */
export type Brought = "here" | "fetching" | "absent" | "full";
/** How long it waits after each failure. After one more it gives up, until it is asked again. */
export const WAITS = [1000, 3000, 8000, 20_000, 45_000];

export function bring(
  files: string[],
  o: {
    store: () => Promise<Pick<Cache, "match" | "put">>;
    get: (file: string) => Promise<Response>;
    online: () => boolean;
    now: () => number;
    /** Each failure, and in the end that it gave up. */ failed: (why: string, gaveUp: boolean) => void;
  },
) {
  let coming = false,
    misses = 0,
    after = 0,
    full = false;
  const fetchAll = async (store: Pick<Cache, "match" | "put">) => {
    for (const f of files) {
      if (await store.match(f)) continue;
      let why = "no connection";
      try {
        const r = await o.get(f);
        // A page of somebody's on the way answers "all is well", too, with HTML.
        const page = /^text\/html/.test(r.headers.get("content-type") ?? "");
        if (!r.ok || page) {
          why = page ? "a page came in its place" : `HTTP ${r.status}`;
          throw new Error(why);
        }
        why = "the download broke off";
        await store.put(f, r);
      } catch (e) {
        full = (e as Error)?.name === "QuotaExceededError";
        if (o.online() || full) misses++;
        after = o.now() + WAITS[Math.max(0, Math.min(misses, WAITS.length) - 1)]!;
        o.failed(`${f}: ${full ? "no room on the device" : why}`, full || misses > WAITS.length);
        return;
      }
    }
    misses = 0;
  };
  return async (): Promise<Brought> => {
    if (coming) return "fetching";
    const store = await o.store();
    if ((await Promise.all(files.map(f => store.match(f)))).every(Boolean)) return "here";
    if (coming) return "fetching";
    if (full || misses > WAITS.length) {
      const said = full ? "full" : "absent";
      full = false;
      misses = after = 0;
      return said;
    }
    if (o.now() < after) return "fetching";
    coming = true;
    void fetchAll(store).finally(() => {
      coming = false;
    });
    return "fetching";
  };
}
