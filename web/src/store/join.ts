// Starting a household, joining one, and signing in: codes, links and recovery.
import { Keeper } from "../../../shared/keeper.ts";
import { INVITE, RECOVERY, cleanSecret, codeKeys, isSecret } from "../../../shared/seal.ts";
import { DEMO } from "../demo-apart.ts";
import { DEVICE_MS } from "../../../shared/home.ts";
import { INVITE_KEY, app, bump, load, newId, phoneKind, save, serverChanged } from "./base.ts";
import { events, homeStore, sealedOn, wire } from "./household.ts";
import { connect, reached } from "./connection.ts";
import { direct, sealedCall } from "./calls.ts";
import { demoRegion, phoneRegion, setRegion } from "./region.ts";
import { clearHousehold } from "./clear.ts";
import { t, original, language } from "../words.ts";
import { heard } from "../heard.ts";
import { renameList } from "./lists.ts";

/**
 * An invite's code comes after #, which no server sees. It leaves the address at once, as an installed app's address
 * goes to Google on Android. (The browser has written the link into its history by then; it works for a day at most.)
 * On an iPhone it stays until the app is installed, as the address is how it gets into that app, which has storage of
 * its own.
 */
export function takeInvite(keep: boolean) {
  const code = /^\/join\/?$/.test(location.pathname) ? codeFrom(`/join${location.hash}`) : "";
  if (!isSecret(code, "invite")) return;
  if (keep) return;
  if (code !== load("list.dead", ""))
    save(INVITE_KEY, { code, at: Date.now() }); // also where there is a household: it may turn out to be gone
  // Noted as ended, and opened again: an invite can work again after a new key (keeper.ts, offer). The server is asked
  // once the app is connected.
  else
    void inviteFrom(code).then(x => {
      if (x && !x.here && load("list.dead", "") === code) {
        save("list.dead", "");
        save(INVITE_KEY, { code, at: Date.now() });
        bump();
      }
    });
  history.replaceState(history.state, "", "/");
}

/** An invite that has ended is not offered again: an installed iPhone app has it in its address for good. */
export function deadInvite(code: string) {
  save("list.dead", code);
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* none */
  }
}

const keptInvite = () => {
  const i = load<{ code: string; at: number } | null>(INVITE_KEY, null);
  return i && Date.now() - i.at < 24 * 3600_000 && isSecret(i.code, "invite") ? i.code : "";
};

/** The household's join code, or the code from a join link. */
export const joinFromLink = () => {
  const code = /^\/join\/?$/.test(location.pathname) ? codeFrom(`/join${location.hash}`) : "";
  if (isSecret(code, "invite") && code !== load("list.dead", "")) return code;
  const kept = keptInvite();
  if (kept) return kept;
  const m = location.pathname.match(/^\/join\/([A-Za-z0-9]+)/) || location.search.match(/[?&]join=([A-Za-z0-9]+)/);
  return m ? m[1].toUpperCase() : "";
};

/** An invite to another household. The one this device is joining by right now is no such thing, though still noted. */
export const inviteElsewhere = () => (app.settling ? "" : joinFromLink());

/** An invite's link, without its code: it was lost on the way. */
export const codeLost = () => /^\/join\/?$/.test(location.pathname) && !joinFromLink();

/** Where an invite's code goes: in the link, after #. A household not encrypted yet has the older kind. */
export const joinLink = (code: string) =>
  isSecret(code, "invite") ? `${location.origin}/join#${cleanSecret(code)}` : `${location.origin}/join/${code}`;

/** Wait for the household to be here, after starting or joining one. '' or what went wrong. */
export async function arrived(k: Keeper): Promise<string> {
  app.keeper = k;
  app.trouble = "";
  app.plight = "";
  app.blocked = "";
  if (!k.attached) app.keeper.attach(wire());
  else void k.sync();
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (app.keeper !== k) return t("Something went wrong. Try again.");
    if (k.standing === "current" && app.cache.household) return "";
    if (k.standing === "clock") return t("Check this device's date and time, then try again.");
    if (k.standing === "stopped" || (k.standing === "out" && k.why)) return heard(k.why);
    await new Promise(r => setTimeout(r, 60));
  }
  return t("No connection.");
}

/** Starting or joining an encrypted household: '' once it is here. */
export async function settled(
  f: () => Promise<Keeper>,
  want?: { by: "start" | "invite" | "recovery" | "device"; code?: string },
): Promise<string> {
  if (!(await reached()) || !app.conn) return t("No connection.");
  app.settling++;
  try {
    // Whoever starts or joins comes to the list, which asks for a recovery code once there is something to lose. A
    // household put back has that already, and its old code is over: there the code comes first, set before the household
    // is here, so the list does not flash by. One that has begun, and was held up
    // (a wrong clock, a lost connection), goes on instead of beginning again. Another one is not that one: then it is
    // over, and the server forgets it first.
    const held = app.keeper?.me.hello,
      on = !!held && !!app.conn && sealedOn(app.conn),
      begun = on && held.by === want?.by && (held.code ?? "") === (want?.code ?? "");
    if (on && !begun)
      await wire().call("leaveSealed", {
        home: app.keeper!.me.home,
        id: newId(),
        rules: 0,
        epoch: 0,
        box: new Uint8Array(0),
      });
    if (!begun) app.keeper?.end();
    app.welcome = !want;
    const e = await arrived(begun ? app.keeper! : await f());
    if (e) app.welcome = false;
    else
      try {
        localStorage.removeItem(INVITE_KEY);
      } catch {
        /* none */
      }
    return e;
  } catch (e: any) {
    const m = String(e?.message ?? e);
    // The server may have taken it, and only the answer is lost. A new connection tells: then the household is there
    // (adopt).
    if (/^timeout/.test(m)) {
      console.info("[list] reconnect: no answer to a call");
      connect();
      return t("The server isn't responding. Try again.");
    }
    app.welcome = false;
    return heard(m);
  } finally {
    app.settling--;
    serverChanged();
  }
}

export function passWelcome() {
  app.welcome = false;
  bump();
}

/** For the tests of moving over: a household in words, as they all were before 2026-12-23. */
const readableStart =
  import.meta.env.VITE_READABLE === "1" ||
  (import.meta.env.DEV && new URLSearchParams(location.search).has("readable"));

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A 12-character join code from the phone's secure random source (32 characters, so each byte maps evenly). */
export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), b => CODE_ALPHABET[b % 32]).join("");

export const createHousehold = async (memberName: string) => {
  const e = await started(memberName),
    first = app.cache.lists[0];
  // Its first list is called Groceries by the household's rules, which know no language.
  if (!e && first && language !== "en") renameList(first.uid, t("Groceries"));
  return e;
};
const started = async (memberName: string) => {
  // A new household is encrypted from its first change on.
  if (!readableStart)
    return settled(
      async () => {
        const here = DEMO ? demoRegion() : phoneRegion();
        return Keeper.start(wire(), homeStore, events, {
          name: memberName,
          label: phoneKind(),
          home: t("Home"),
          listUid: newId(),
          currency: here.currency,
          measures: here.measures,
        });
      },
      { by: "start" },
    );
  const e = await direct("createHousehold", {
      householdName: t("Home"),
      memberName,
      listUid: newId(),
      code: newCode(),
    }),
    here = phoneRegion();
  if (!e && (here.currency !== "USD" || here.measures !== "us")) void setRegion(here);
  return e;
};

/**
 * All that leaves this phone of a code from before encryption. A code is never sent as it was typed: one short of a
 * group, or in the wrong box, may be a code that opens an encrypted household, and the server could try out what is
 * missing.
 */
const sha256 = async (code: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)))]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");

export const cleanCode = cleanSecret;

/** What someone typed or pasted into the code box: a code, a code with dashes, or the whole join link. */
export const codeFrom = (text: string) => {
  const link = text.match(/\/join\/([A-Za-z0-9-]+)/) || text.match(/[?&]join=([A-Za-z0-9-]+)/);
  const invite = text.match(/\/join#([A-Za-z0-9-]+)/);
  return cleanCode(invite ? invite[1] : link ? link[1] : text).slice(0, INVITE);
};

/** Is it all there? An invite has 20 characters; a household not encrypted yet has 12. */
export const wholeCode = (code: string) => [12, INVITE].includes(cleanCode(code).length);

/** A join code in groups of four, easier to read aloud and type: NAHT-P3KV-E668. */
export const showCode = (code: string) => cleanCode(code).replace(/(.{4})(?=.)/g, "$1-");

/**
 * Into a household in words, by the person's own doing: what this phone held of an encrypted one it is no longer in
 * goes first.
 */
async function fresh() {
  if (app.keeper && !app.cache.household) await clearHousehold();
}

/** With whatever code is in the box: also one from another device, where the screen has not found out yet. */
export async function joinHousehold(code: string, memberName: string): Promise<string> {
  if (isSecret(code, "invite")) {
    if (!(await reached())) return t("No connection.");
    try {
      if ((await Keeper.peek(wire(), cleanSecret(code)))?.use === "device") return signInWith(code);
    } catch {
      return t("No connection.");
    }
  }
  return joinAs(code, memberName);
}

const joinAs = (code: string, memberName: string) =>
  isSecret(code, "invite")
    ? settled(
        () => Keeper.join(wire(), homeStore, events, { code: cleanSecret(code), name: memberName, label: phoneKind() }),
        { by: "invite", code: cleanSecret(code) },
      ).then(e => {
        if (/ended|expired/.test(original(e) || e)) deadInvite(cleanSecret(code));
        return e;
      })
    : fresh().then(async () => direct("joinBy", { hash: await sha256(cleanCode(code)), memberName }));

/** Sign this device in with a code from another one of the person's. */
export const signInWith = (code: string) =>
  settled(() => Keeper.link(wire(), homeStore, events, { code: cleanSecret(code), label: phoneKind() }), {
    by: "device",
    code: cleanSecret(code),
  }).then(e => {
    if (/ended|expired/.test(original(e) || e)) deadInvite(cleanSecret(code));
    return e;
  });

// the one made last, for as long as it works: closing the sheet does not end it
let deviceMade: { code: string; sign: string; until: number; used?: boolean } | null = null;

/** A code for another device of this person's: ten minutes, once. Or what went wrong. */
export async function deviceCode(): Promise<string> {
  return sealedCall(async k => {
    deviceMade = { ...(await k.device()), until: Date.now() + DEVICE_MS }; // by this phone's clock, wrong or not
  });
}

/** The code made last, and what has become of it. Once used it stays so, also when a new key has cleared it away. */
export function deviceCodeNow() {
  if (!deviceMade || !app.keeper) return null;
  if (!deviceMade.used && app.keeper.deviceCode(deviceMade.sign) === "used") deviceMade.used = true;
  return {
    ...deviceMade,
    state: deviceMade.used
      ? ("used" as const)
      : deviceMade.until < Date.now()
        ? ("ended" as const)
        : app.keeper.deviceCode(deviceMade.sign),
  };
}

/** What became of it has been said. */
export const passDeviceCode = () => {
  if (deviceMade && deviceCodeNow()?.state !== "open") deviceMade = null;
};

export const endDeviceCode = async () => {
  const e = await sealedCall(k => k.noDevice());
  if (!e) {
    deviceMade = null;
    bump();
  }
  return e;
};

/** This phone was signing in with a code from another device, and did not get in. */
export const cameByDevice = () => app.keeper?.me.hello?.by === "device";

/** What a code is for and whose it is, before it is used: an invite, or a code from another device. null: neither. */
export async function inviteFrom(code: string) {
  if (!isSecret(code, "invite") || !(await reached())) return null;
  try {
    const x = await Keeper.peek(wire(), cleanSecret(code));
    return x && { ...x, here: !!app.keeper && x.pub === app.keeper.me.home };
  } catch {
    return null;
  }
}

/** Sign this phone in with a recovery code. It goes on working (Keeper.renew). */
export const recover = async (code: string, passkey = false) => {
  const e = isSecret(code, "recovery")
    ? await settled(
        () => {
          app.trouble = "";
          return Keeper.recover(wire(), homeStore, events, { code: cleanSecret(code), label: phoneKind() });
        },
        { by: "recovery", code: cleanSecret(code) },
      )
    : await fresh().then(async () => direct("recoverBy", { hash: await sha256(cleanCode(code)), label: phoneKind() }));
  if (!e)
    try {
      localStorage.removeItem("list.hint.recovery");
      if (passkey) notePasskey(code);
    } catch {
      /* none */
    }
  return e;
};

/** A recovery code has 24 characters; one from before the household was encrypted, 20. */
export const wholeRecovery = (code: string) => [20, RECOVERY].includes(cleanCode(code).length);

/** A code to show; it does nothing until saveRecovery. */
export const newRecovery = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(app.keeper ? RECOVERY : 20)), b => CODE_ALPHABET[b % 32]).join("");

/**
 * The person has the code: from here on it works, and the one before does not. The server gets nothing that opens
 * anything. '' or an error.
 */
export async function saveRecovery(code: string, passkey = false): Promise<string> {
  if (app.keeper) {
    const e = await sealedCall(k => k.recovery(code));
    if (!e && passkey) notePasskey(code);
    return e;
  }
  const hash = await sha256(code);
  return direct("setRecovery", { hash });
}

/** A join code for the next 24 hours: links and codes given out before stop working. */
export const changeCode = () =>
  app.keeper
    ? sealedCall(async k => {
        if (k.home.invite()) await k.rekey();
        await k.invite();
      })
    : direct("newCode", { newCode: newCode() });

// Nothing but this device knows that a code is a passkey's. It keeps the code's public half, which the household has too:
// so a code made since, here or on another device, is not taken for it.
const PASSKEY = "list.passkey";
const notePasskey = (code: string) => {
  try {
    localStorage.setItem(PASSKEY, codeKeys(code, "recovery").box.pub);
  } catch {
    /* then it is shown as a code */
  }
};
/** This person's recovery code is a passkey, as far as this device knows. */
export const byPasskey = () => {
  const pub = localStorage.getItem(PASSKEY);
  return !!pub && !!app.keeper?.home.recoveries().some(x => x.box === pub);
};
/** Whom a passkey is made for: the household's public ID, and the person's number in it. */
export const passkeyFor = () => (app.keeper ? { home: app.keeper.me.home, account: app.keeper.account } : null);
