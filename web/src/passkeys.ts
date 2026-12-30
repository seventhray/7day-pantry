// A passkey in place of a recovery code. The password manager keeps it, and gives this site a secret of its own for it
// (WebAuthn's PRF extension). The recovery code is made from that secret, so the server and the household's rules know
// only of a recovery code, and nothing of a passkey (docs/ENCRYPTION.md, Recovery codes).
import { useEffect, useState } from "react";
import { passkeyCode, passkeyUser } from "../../shared/seal.ts";
import { DEMO } from "./demo-apart.ts";
import { inAndroidApp } from "./link-copy.ts";

/** Never to change: every passkey's code comes from it. */
const FOR = new TextEncoder().encode("7day Pantry recovery code 1");
type Prf = { prf?: { enabled?: boolean; results?: { first?: BufferSource } } };
const prf = { prf: { eval: { first: FOR } } } as AuthenticationExtensionsClientInputs;
const secretIn = (c: Credential | null): Uint8Array | null => {
  const s = ((c as PublicKeyCredential | null)?.getClientExtensionResults() as Prf | undefined)?.prf?.results?.first;
  return s
    ? s instanceof ArrayBuffer
      ? new Uint8Array(s)
      : new Uint8Array(s.buffer, s.byteOffset, s.byteLength)
    : null;
};
const random = () => crypto.getRandomValues(new Uint8Array(32));

export type Passkeys = { /** This device can keep one. */ make: boolean; /** One can be used here. */ use: boolean };
const NONE: Passkeys = { make: false, use: false };
let known = NONE;
/** Only where the browser itself says that it can: a passkey without the secret would sign nobody in. */
const asked = (async () => {
  const Key = globalThis.PublicKeyCredential as unknown as
    { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined;
  // The Android app lets the page use passkeys from 1.2.0 on, and says so (Site.java).
  const shut = inAndroidApp && !(globalThis as { pantryPasskeys?: boolean }).pantryPasskeys;
  if (DEMO || shut || !Key?.getClientCapabilities) return;
  if (/^[\d.]+$|:/.test(location.hostname)) return; // a passkey belongs to a name, never to a number
  const can = await Key.getClientCapabilities().catch(() => ({}) as Record<string, boolean>);
  if (can["extension:prf"])
    known = { make: !!(can.userVerifyingPlatformAuthenticator || can.passkeyPlatformAuthenticator), use: true };
})();
export function usePasskeys(): Passkeys {
  const [can, setCan] = useState(known);
  useEffect(() => {
    let on = true;
    void asked.then(() => on && setCan(known));
    return () => {
      on = false;
    };
  }, []);
  return can;
}

export type Made = { id: Uint8Array };
/** A new passkey. null: the person said no. "cannot": it was made, but gives no secret, so it is of no use here. */
export async function makePasskey(who: string, home: string, account: string): Promise<Made | "cannot" | null> {
  const id = passkeyUser(home, account); // the same for a person's next one, which then takes the place of the last
  try {
    const c = (await navigator.credentials.create({
      publicKey: {
        rp: { id: location.hostname, name: "7day Pantry" },
        user: { id: id as BufferSource, name: who, displayName: who },
        challenge: random(),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        extensions: prf,
      },
    })) as PublicKeyCredential | null;
    if (!c) return null;
    if (secretIn(c) || (c.getClientExtensionResults() as Prf).prf?.enabled) return { id: new Uint8Array(c.rawId) };
    forget(c.id);
    return "cannot";
  } catch {
    return null;
  }
}
/** The code from a passkey: from this one, or from whichever the person picks. "": none, or not now. */
export async function codeByPasskey(made?: Made): Promise<string> {
  try {
    const c = await navigator.credentials.get({
      publicKey: {
        rpId: location.hostname,
        challenge: random(),
        userVerification: "required",
        ...(made && { allowCredentials: [{ type: "public-key" as const, id: made.id as BufferSource }] }),
        extensions: prf,
      },
    });
    const s = secretIn(c);
    return s ? passkeyCode(s) : "";
  } catch {
    return "";
  }
}
/** Asks the password manager to drop one that is of no use. Not all do. */
function forget(credentialId: string) {
  const Key = globalThis.PublicKeyCredential as unknown as {
    signalUnknownCredential?: (of: { rpId: string; credentialId: string }) => Promise<void>;
  };
  void Key.signalUnknownCredential?.({ rpId: location.hostname, credentialId }).catch(() => {});
}
