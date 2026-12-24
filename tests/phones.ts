// For the browser tests: a phone in the browser whose household is encrypted, also driven from here.
import { mkdirSync } from "node:fs";
import type { Page } from "puppeteer-core";
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, wireOf, type Me } from "../shared/keeper.ts";
import { openDisk0 } from "./memory-disk.ts";

// Where the suites save pictures of what they see. A fresh copy doesn't have it.
mkdirSync(new URL("./screens/", import.meta.url), { recursive: true });

/** Start is gray until there is a name and a connection. A click before that does nothing. */
export const canStart = (p: Page) =>
  p.waitForFunction(
    () => [...document.querySelectorAll("button")].some(b => b.ariaLabel === "Start a new household" && !b.disabled),
    { timeout: 20_000 },
  );

/** After starting or joining: past the recovery code, to the list. */
export async function later(p: Page) {
  const end = Date.now() + 12_000;
  while (Date.now() < end) {
    const s = await p
      .evaluate(() => {
        const b = [...document.querySelectorAll("button")].find(b => b.textContent === "Later");
        if (b && /last four characters/.test(document.body.innerText)) {
          b.click();
          return "clicked";
        }
        return document.querySelector(".bottombar") ? "there" : "";
      })
      .catch(() => "");
    if (s === "there") return;
    await new Promise(r => setTimeout(r, 60));
  }
}
/** The same phone as the one on the page, with its sign-in and its keys: what it sends, the page's household gets. */
export async function asPhone(p: Page) {
  const [token, saved] = await p.evaluate(() => [
    localStorage.getItem("list.token:shopping-dev") ?? "",
    localStorage.getItem("list.home:list:shopping-dev") ?? "",
  ]);
  const { c, who } = await new Promise<any>((res, rej) =>
    DbConnection.builder()
      .withUri("ws://127.0.0.1:3011")
      .withDatabaseName("shopping-dev")
      .withToken(token)
      .onConnect((c, id) => res({ c, who: id.toHexString() }))
      .onConnectError((_c, e) => rej(e))
      .build(),
  );
  await new Promise<void>(r =>
    c
      .subscriptionBuilder()
      .onApplied(() => r())
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  const me = JSON.parse(saved) as Me,
    on = { changed() {}, settled() {}, tell() {}, broke: (e: unknown) => console.log("as a phone:", e) },
    disk = openDisk0();
  await disk.me({ ...me, log: "" });
  const k = (await Keeper.load(disk, on))!;
  k.attach(wireOf(c, who));
  for (const t of ["mySealed", "mySealedKey"])
    for (const w of ["onInsert", "onDelete", "onUpdate"]) c.db[t][w]?.(() => setTimeout(() => void k.sync(), 0));
  const plain = (v: any): any =>
    typeof v === "bigint"
      ? Number(v)
      : Array.isArray(v)
        ? v.map(plain)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, plain(b)]))
          : v;
  const id = () => `test${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 6)}`;
  /** As a connection's reducers are called, with or without a change ID and time. */
  const reducers: any = new Proxy(
    {},
    {
      get:
        (_t, r: string) =>
        async (args: any = {}) => {
          const a = { changeId: id(), clientAt: Date.now(), ...plain(args) },
            o = await k.send(a.changeId, r, a);
          if (o.refused || o.void) throw new Error(o.refused ?? o.void);
        },
    },
  );
  return {
    reducers,
    keeper: k,
    conn: c,
    disconnect() {
      k.end();
      c.disconnect();
    },
  };
}
/** With the Household screen open: an invite's code, made if there is none. */
export async function inviteOn(p: Page): Promise<string> {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const s = await p
      .evaluate(() => {
        const m = document.body.innerText.match(/Code\s*((?:[A-Z2-9]{4}-){4}[A-Z2-9]{4})/);
        if (!m)
          (
            [...document.querySelectorAll("button")].find(
              b => b.textContent === "Create invite code" && !b.disabled,
            ) as HTMLElement | undefined
          )?.click();
        return m?.[1] ?? "";
      })
      .catch(() => "");
    if (s) return s.replace(/-/g, "");
    await new Promise(r => setTimeout(r, 300));
  }
  return "";
}
