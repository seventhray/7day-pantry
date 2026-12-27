// The household's people and their devices, and word to whoever runs the app.
import { SEEN_KEY, app, bump, load, phoneKind, save } from "./base.ts";
import { disk } from "./storage.ts";
import { drafts, texts } from "./recipe-texts.ts";
import { direct, sealedCall } from "./calls.ts";
import { meIn, shown } from "./shown.ts";
import { newCode } from "./join.ts";
import { t } from "../words.ts";

let named = "";
let seededAccounts = "";
let clearing: ReturnType<typeof setTimeout> | undefined;

/** After each update: name this phone, give an older household its accounts, and notice who is new. */
export function settleAccount() {
  const home = app.cache.household?.id ?? "",
    me = app.cache.account;
  if (!home) {
    // Taken out of the household: its recipes leave this phone too. The wait is for a household only gone for a moment.
    app.arrivals = [];
    clearing ??= setTimeout(() => {
      clearing = undefined;
      if (app.cache.household || !app.serverRead) return;
      const gone = [...texts.keys()];
      texts.clear();
      drafts.clear();
      if (gone.length) void disk.saveTexts([], gone).catch(() => {});
      try {
        localStorage.removeItem(SEEN_KEY);
      } catch {
        /* none */
      }
    }, 5000);
    return;
  }
  if (!app.cache.people?.length || !me) {
    if (seededAccounts !== home && !app.keeper) {
      seededAccounts = home;
      void direct("seedAccounts", {});
    }
    return;
  }
  const mine = me.phones.find(p => p.identityHex === app.identityHex);
  if (!app.keeper && mine && !mine.label && named !== app.identityHex) {
    named = app.identityHex;
    void direct("nameDevice", { label: phoneKind() });
  }
  const now = [
    ...app.cache.people
      .filter(p => p.name)
      .map(p => ({
        id: `${home}:${p.accountId}`,
        text: p.accountId === me.accountId ? "" : t("{name} joined the household.", { name: p.name }),
      })),
    ...app.cache.people
      .filter(p => p.claimedAt && p.name)
      .map(p => ({
        id: `${home}:claim:${p.accountId}:${p.claimedAt}`,
        text:
          p.accountId === me.accountId
            ? ""
            : t("{name} became an admin because no admin had opened the app for 30 days.", { name: p.name }),
      })),
    ...me.phones.map(p => ({
      id: `${home}:${p.identityHex.slice(0, 24)}`,
      text:
        p.identityHex === app.identityHex
          ? ""
          : p.label
            ? t("New sign-in to your account: {device}.", { device: t(p.label) })
            : t("New sign-in to your account."),
    })),
  ];
  const seen = load<string[] | null>(SEEN_KEY, null);
  if (!seen || !seen.some(id => id.startsWith(`${home}:`)))
    save(
      SEEN_KEY,
      now.map(x => x.id),
    );
  else {
    app.arrivals = now.filter(x => x.text && !seen.includes(x.id));
    if (!app.arrivals.length && seen.length !== now.length)
      save(
        SEEN_KEY,
        now.map(x => x.id),
      );
  }
}

export function seeArrivals() {
  const home = app.cache.household?.id ?? "";
  save(SEEN_KEY, [
    ...(app.cache.people ?? []).flatMap(p => [
      `${home}:${p.accountId}`,
      ...(p.claimedAt ? [`${home}:claim:${p.accountId}:${p.claimedAt}`] : []),
    ]),
    ...(app.cache.account?.phones ?? []).map(p => `${home}:${p.identityHex.slice(0, 24)}`),
  ]);
  app.arrivals = [];
  bump();
}

export const renameMe = (memberName: string) =>
  app.keeper
    ? sealedCall(k => k.tell("namePerson", { name: memberName }), true)
    : direct("renameMember", { memberName });

/** Remove a phone; the household gets a new code in the same step, so the removed phone cannot join again. */
export const removePhone = (identityHex: string) =>
  app.keeper
    ? sealedCall(k => k.rekey([], [identityHex]))
    : direct("removeMemberNewCode", { identityHex, newCode: newCode() });

export const removePerson = (accountId: string) =>
  app.keeper
    ? sealedCall(k => k.rekey([accountId]))
    : direct("removePerson", { accountId: BigInt(accountId), newCode: newCode() });

/** Delete this person's recovery code. */
export const deleteRecovery = () => (app.keeper ? sealedCall(k => k.noRecovery()) : direct("deleteRecovery", {}));

export const setOwner = (accountId: string, owner: boolean) =>
  direct("setOwner", { accountId: BigInt(accountId), owner });

/** Off: with an encrypted household, a new key goes with it, or whoever kept the code could still read along. */
export const setJoining = (on: boolean) =>
  app.keeper && !on ? sealedCall(k => k.rekey()) : direct("setJoining", { on });

/** To whoever runs the app: the words, this person's name, the app's version and the kind of phone. */
const signedBy = () => (app.keeper ? `\n\nFrom ${meIn(shown())?.name ?? ""}` : "");

/** An address for a reply goes at the end of the words, so it is kept and deleted with them. */
const replyTo = (email: string) => (email ? `\n\nReply to ${email}` : "");

export const EMAIL_MAX = 200;

/** How long it may be: the server takes 2000 characters, the name and the address that go with it included. */
export const feedbackMax = () => 2000 - signedBy().length - replyTo("x".repeat(EMAIL_MAX)).length;

export const sendFeedback = (text: string, email = "") =>
  direct("sendFeedback", {
    text: text.trim() + signedBy() + replyTo(email),
    version: __APP_COMMIT__,
    phone: phoneKind(),
  });

/** When no admin has been here for 30 days, anyone can become one. */
export const claimAdmin = () => direct("claimAdmin", {});

export const deleteHousehold = () => direct("deleteHousehold", {});
export const keepHousehold = () => direct("keepHousehold", {});
