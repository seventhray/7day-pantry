// A passkey in place of a recovery code: made, used on another device, and what happens where there can be none. The
// browser's own stand-in for a fingerprint reader keeps the passkeys.
//   npm run test:passkey    (needs npm run dev)
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import type { CDPSession, Page } from "puppeteer-core";
import { isSecret, passkeyCode, passkeyUser } from "../shared/seal.ts";
import puppeteer from "./browser.ts";

const APP = "http://localhost:4280", // a passkey belongs to a name, not to a number
  SHOTS = fileURLToPath(new URL("./screens/", import.meta.url));
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const until = async (p: Page, f: (s: string) => boolean, ms = 12_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f(await text(p).catch(() => ""))) return true;
    await sleep(80);
  }
  return false;
};
const tap = async (p: Page, l: string, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (
      await p.evaluate(l => {
        const b = [...document.querySelectorAll<HTMLElement>("button:not(:disabled), a")]
          .filter(x => x.getAttribute("aria-label") === l || x.textContent?.trim() === l)
          .at(-1);
        b?.click();
        return !!b;
      }, l)
    )
      return true;
    await sleep(80);
  }
  return false;
};
type Reader = { cdp: CDPSession; id: string };
/** A device whose password manager keeps passkeys, with (prf) or without the secret they need here. */
async function device(prf = true, says = true, before?: (p: Page) => Promise<unknown>): Promise<[Page, Reader]> {
  const p = await (await browser.createBrowserContext()).newPage();
  await before?.(p);
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(`PublicKeyCredential.getClientCapabilities = async () =>
    ({ "extension:prf": ${says}, userVerifyingPlatformAuthenticator: true })`);
  const cdp = await p.createCDPSession();
  await cdp.send("WebAuthn.enable");
  const { authenticatorId: id } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: prf,
    },
  });
  await p.goto(APP);
  await until(p, s => s.includes("New household"));
  return [p, { cdp, id }];
}
const start = async (p: Page, name: string) => {
  await p.type("input[autocomplete=given-name]", name);
  await sleep(500);
  await tap(p, "Start a new household");
  await p.waitForSelector(".bottombar", { timeout: 20_000 });
};
const add = async (p: Page, name: string) => {
  await p.waitForSelector(".addbox input");
  await p.type(".addbox input", name);
  await p.keyboard.press("Enter");
  await until(p, s => s.includes(name));
};
const kept = async (r: Reader) => (await r.cdp.send("WebAuthn.getCredentials", { authenticatorId: r.id })).credentials;
/**
 * As if on another device with the same password manager: nothing of the app is left. (The stand-in hands passkeys on
 * without their secret, so it has to be the same one.)
 */
const lost = async (p: Page, r: Reader) => {
  await p.goto("about:blank");
  await r.cdp.send("Storage.clearDataForOrigin", { origin: APP, storageTypes: "all" });
  await p.goto(APP);
  await until(p, s => s.includes("New household"));
};
const household = async (p: Page) => {
  await tap(p, "More");
  await p.waitForSelector(".menu-item");
  await tap(p, "Household");
  await p.evaluate(() =>
    ([...document.querySelectorAll(".menu-item")].find(b => /^Household/.test(b.textContent!)) as HTMLElement)?.click(),
  );
  await until(p, s => s.includes("Invite household member"));
};

// Whoever has a passkey has no other copy of its code: if either of these moves, every passkey there is stops working.
const code = passkeyCode(new Uint8Array(32).fill(7));
check("a passkey's secret always gives the same code", code === "WPANK3GCUYQKUASY6EQQ3566", code);
check("…which is a recovery code like any other", isSecret(code, "recovery"));
check(
  "the password manager knows a person by the same mark always",
  Buffer.from(passkeyUser("ab", "1")).toString("hex").startsWith("8e38f62c37064361cb61fde5e6e19062"),
);

try {
  const [ann, annKeys] = await device();
  check("the first page has a way in by passkey", (await text(ann)).includes("Use a passkey"));
  await ann.screenshot({ path: SHOTS + "passkey-1-first.png" });
  await start(ann, "Ann");
  await add(ann, "Milk");
  await tap(ann, "Create a recovery code");
  check(
    "the line about recovery leads to a passkey, and says what it is for",
    await until(ann, s => s.includes("Use a passkey to sign in if you lose access to this device")),
    await text(ann),
  );
  await ann.screenshot({ path: SHOTS + "passkey-2-create.png" });
  await tap(ann, "Create passkey");
  check(
    "one tap makes it, and the line goes",
    await until(ann, s => !/No recovery code|Create passkey/.test(s) && s.includes("Milk")),
    await text(ann),
  );
  const [one] = await kept(annKeys);
  check("the password manager has it under the person's name", one?.userName === "Ann" && one.rpId === "localhost");
  await household(ann);
  check(
    "Household says that there is a passkey",
    /Recovery\s+Ann\s+Passkey\s+Created/.test(await text(ann)),
    await text(ann),
  );
  await ann.evaluate(() => document.querySelector(".recovery-row")?.scrollIntoView({ block: "center" }));
  await ann.screenshot({ path: SHOTS + "passkey-3-household.png" });

  // The device is lost
  await lost(ann, annKeys);
  await tap(ann, "Use a passkey");
  check(
    "a new device signs in with it, and has the list",
    await until(ann, s => s.includes("Milk"), 20_000),
    await text(ann),
  );
  check("…without being asked for a recovery code", await until(ann, s => !s.includes("No recovery code")));
  await household(ann);
  check("…and it knows that it is a passkey", await until(ann, s => /Passkey\s+Created/.test(s)), await text(ann));
  // It goes on working, as a code does
  await sleep(1500);
  await lost(ann, annKeys);
  await tap(ann, "Use a passkey");
  check("it works more than once", await until(ann, s => s.includes("Milk"), 20_000), await text(ann));

  // Deleted
  await until(ann, s => !s.includes("No recovery code"));
  await household(ann);
  await until(ann, s => /Passkey\s+Created/.test(s));
  await tap(ann, "Delete the passkey");
  check("deleting it is asked first", await until(ann, s => s.includes("Delete your passkey?")));
  await tap(ann, "Delete");
  check("…and then there is none", await until(ann, s => !/Passkey\s+Created/.test(s)));
  await sleep(1000);
  await lost(ann, annKeys);
  await tap(ann, "Use a passkey");
  check(
    "once deleted it lets nobody in, and says so",
    await until(ann, s => s.includes("This passkey no longer works.")),
    await text(ann),
  );
  check("…and the first page is still there", (await text(ann)).includes("New household"));

  // Nothing kept, or the person says no
  const [none] = await device();
  await tap(none, "Use a passkey");
  await sleep(700);
  check("with no passkey the first page stays", (await text(none)).includes("New household"));

  // The browser thinks that it can, and the password manager can't
  const [bea] = await device(false);
  await start(bea, "Bea");
  await tap(bea, "Create a recovery code");
  await tap(bea, "Create passkey");
  check(
    "a password manager without the secret: the app says so, and offers a code",
    await until(bea, s => s.includes("can't be used for recovery") && s.includes("last four characters")),
    await text(bea),
  );
  await bea.screenshot({ path: SHOTS + "passkey-4-cannot.png" });

  // A code instead, by choice
  const [cal] = await device();
  await start(cal, "Cal");
  await tap(cal, "Create a recovery code");
  await tap(cal, "Use a code");
  check("a code can be chosen instead", await until(cal, s => s.includes("last four characters")));
  // A browser that can't
  const [dan] = await device(true, false);
  check("a browser that can't do it shows nothing of passkeys", !/passkey/i.test(await text(dan)));
  await start(dan, "Dan");
  await tap(dan, "Create a recovery code");
  check(
    "…and goes straight to the code",
    (await until(dan, s => s.includes("last four characters"))) && !/passkey/i.test(await text(dan)),
  );

  // The Android app: from 1.2.0 on it says that the page may
  const WINDOW =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36";
  const [old] = await device(true, true, p => p.setUserAgent(WINDOW));
  check("an older Android app shows nothing of passkeys", !/passkey/i.test(await text(old)));
  const [app] = await device(true, true, async p => {
    await p.setUserAgent(WINDOW);
    await p.evaluateOnNewDocument("window.pantryPasskeys = true");
  });
  check("the newer one has the way in", (await text(app)).includes("Use a passkey"));
  await start(app, "Eve");
  await tap(app, "Create a recovery code");
  await tap(app, "Create passkey");
  check("…and makes one", await until(app, s => !/No recovery code|Create passkey/.test(s)), await text(app));
} catch (e) {
  check("the test ran to its end", false, String((e as Error).stack));
}
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
