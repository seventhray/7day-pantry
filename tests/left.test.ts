// What a phone keeps after signing out, where its storage fails or the app is closed in the middle of it:
// nothing of the household is ever shown again. Needs npm run dev.
//   npm run test:left
import { fileURLToPath } from "node:url";
import { APP, add, begin, check, done, heldBy, menu, phone, sleep, tap, text, until, type Page } from "./household.ts";

/** No connection from the next page on. */
const noSignal = (p: Page) =>
  p.evaluateOnNewDocument(() => {
    (window as any).WebSocket = class extends EventTarget {
      readyState = 0;
      binaryType = "";
      send() {}
      close() {}
    };
  });
/** A phone with a household, and a second one of the same person's, so that this one can sign out. */
async function two(name: string, expected?: RegExp) {
  const first = await phone(name),
    p = await phone(`${name}'s other`, expected);
  await begin(first, name);
  await add(first, "Olives");
  await until(first, s => s.includes("Olives"));
  await menu(first, "Household");
  await tap(first, "Add a device");
  await until(first, s => /Can be used once/.test(s));
  const code = ((await text(first)).match(/(?:[A-Z2-9]{4}-){4}[A-Z2-9]{4}(?![-A-Z2-9])/)?.[0] ?? "").replace(/-/g, "");
  await p.goto(APP);
  await until(p, s => s.includes("New household"));
  await tap(p, "Have a code?");
  await p.type(".welcome input:not([autocomplete=given-name])", code);
  await until(p, s => s.includes(`Sign in as ${name}`));
  await tap(p, "Sign in");
  check(`${name}'s other device has the list`, await until(p, s => s.includes("Olives"), 12_000), await text(p));
  await sleep(700);
  return p;
}
const signOut = async (p: Page) => {
  await menu(p, "Household");
  await tap(p, "Sign out");
  await until(p, s => s.includes("Sign out on this device?"));
  await p.evaluate(() => (document.querySelector(".confirm .danger-fill, .confirm .primary") as HTMLElement).click());
};
const shown = async (p: Page, ms: number) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (/Olives/.test(await text(p).catch(() => ""))) return true;
    await sleep(15);
  }
  return false;
};

await Promise.all([
  // The storage of the lists does not answer while it is cleared
  (async () => {
    const p = await two("Ann", /no clearing today/);
    check("(the lists are on the device)", (await heldBy(p, /Olives/)).length > 0);
    await p.evaluate(() => {
      const clear = IDBObjectStore.prototype.clear;
      (window as any).__mend = () => {
        IDBObjectStore.prototype.clear = clear;
      };
      IDBObjectStore.prototype.clear = function () {
        if (this.transaction.db.name === "list:shopping-dev" || !/:home$/.test(this.transaction.db.name))
          throw new Error("no clearing today");
        return clear.call(this);
      };
    });
    await signOut(p);
    check(
      "when the storage could not be cleared, it says so",
      await until(
        p,
        s => s.includes("Your first name") && s.includes("Some of your household's data is still on this device."),
        12_000,
      ),
      await text(p),
    );
    check("(and it is there)", (await heldBy(p, /Olives/)).length > 0);
    await p.screenshot({ path: fileURLToPath(new URL("./screens/left-1.png", import.meta.url)) });
    await noSignal(p);
    await p.reload();
    check(
      "…opened again with no signal, it shows nothing of the household",
      !(await shown(p, 2500)) && (await text(p)).includes("Your first name"),
      await text(p),
    );
    check(
      "…and has cleared the rest",
      (await heldBy(p, /Olives/)).length === 0 && !/still on this device/.test(await text(p)),
      (await heldBy(p, /Olives/)).join(),
    );
  })(),
  // …and it does a little later, with the app still open
  (async () => {
    const p = await two("Bob", /no clearing today/);
    await p.evaluate(() => {
      const clear = IDBObjectStore.prototype.clear;
      setTimeout(() => {
        IDBObjectStore.prototype.clear = clear;
      }, 6000);
      IDBObjectStore.prototype.clear = function () {
        if (!/:home$/.test(this.transaction.db.name)) throw new Error("no clearing today");
        return clear.call(this);
      };
    });
    await signOut(p);
    await until(p, s => /still on this device/.test(s), 12_000);
    check(
      "it tries again by itself, and the word goes",
      (await until(p, s => !/still on this device/.test(s) && s.includes("Your first name"), 30_000)) &&
        (await heldBy(p, /Olives/)).length === 0,
      await text(p),
    );
  })(),
  // What the person had allowed, and what waited to be sent: the next one on this device decides again
  (async () => {
    const p = await two("Dee");
    const names = {
      "list.share": "yes",
      "list.names": "yes",
      "list.prices": "yes",
      "list.reports": "no",
      "list.mayName": true,
      "list.names.waiting": [{ text: "OLIVES" }],
      "list.prices.waiting": [{ at: Date.now() + 9e7, line: { text: "OLIVES" } }],
      "list.reports.waiting": [{ message: "gone" }],
      "list.reports.sent": { "0123456789abcdef0123456789abcdef": "2026-12-26" },
      "list.trip": { since: 1 },
      "list.theme": { mode: "dark" },
    };
    await p.evaluate(all => {
      for (const [k, v] of Object.entries(all)) localStorage.setItem(k, JSON.stringify(v));
      localStorage.setItem("list.store:shopping-dev:abc", "def");
    }, names);
    await signOut(p);
    await until(p, s => s.includes("Your first name"));
    await sleep(500);
    const left = (await p.evaluate(() => ({ ...localStorage }))) as Record<string, string>;
    const gone = [
      "list.share",
      "list.names",
      "list.prices",
      "list.names.waiting",
      "list.prices.waiting",
      "list.reports.waiting",
    ];
    check(
      "signed out, sharing is no longer allowed and what waited to be shared is gone",
      ![...gone, "list.trip", "list.store:shopping-dev:abc", "list.current:shopping-dev"].some(k => k in left) &&
        !/OLIVES/i.test(JSON.stringify(left)),
      JSON.stringify(left),
    );
    check(
      "…while a no and this device's own settings stay",
      left["list.reports"] === '"no"' && left["list.mayName"] === "true" && /dark/.test(left["list.theme"] ?? ""),
      JSON.stringify(left),
    );
  })(),
  // Closed after the keys had gone, before the lists did
  (async () => {
    const p = await two("Cat");
    const home = await p.evaluate(
      () => JSON.parse(localStorage.getItem("list.home:list:shopping-dev")!).home as string,
    );
    await p.goto(`${APP}/icon.svg`);
    await p.evaluate(async h => {
      localStorage.setItem("list.leaving", JSON.stringify(h));
      localStorage.setItem("list.home:list:shopping-dev", "null");
      await new Promise<void>(r => {
        const q = indexedDB.deleteDatabase("list:shopping-dev:home");
        q.onsuccess = q.onerror = () => r();
      });
    }, home);
    check("(closed in the middle of signing out)", (await heldBy(p, /Olives/)).length > 0);
    await noSignal(p);
    await p.goto(APP);
    check(
      "closed in the middle, it shows nothing of the household when it is opened",
      !(await shown(p, 2500)) &&
        (await text(p)).includes("Your first name") &&
        (await heldBy(p, /Olives/)).length === 0,
      await text(p),
    );
  })(),
  // A copy on its way to storage as the person signs out
  (async () => {
    const p = await two("Dan", /no writing today/);
    await p.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...a: any) {
        if (!/:home$/.test(this.transaction.db.name)) throw new Error("no writing today");
        return (put as any).apply(this, a);
      };
    });
    await add(p, "Dates");
    await sleep(150);
    await signOut(p);
    await until(p, s => s.includes("Your first name"), 12_000);
    await sleep(1500);
    check(
      "a copy that could not be written is not put elsewhere after signing out",
      (await heldBy(p, /Olives|Dates/)).length === 0,
      (await heldBy(p, /Olives|Dates/)).join(),
    );
  })(),
]);
await done();
