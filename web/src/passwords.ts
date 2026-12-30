// The recovery code in the browser's password manager. Chrome, Edge and Samsung Internet let a page offer it; the others
// don't, and neither does the window of the Android app. The browser asks the person itself, and never says what they
// chose: so the last four characters are still asked for.
import { DEMO } from "./demo-apart.ts";
import { inAndroidApp } from "./link-copy.ts";

type Kept = Credential & { password?: string };
type Maker = new (of: { id: string; name: string; password: string }) => Kept;
const maker = () => (globalThis as { PasswordCredential?: Maker }).PasswordCredential;

export const keepsPasswords = () => !DEMO && !inAndroidApp && !!maker() && !!navigator.credentials;

/** The browser asks whether to save it, under the person's name here. */
export async function keepPassword(who: string, code: string): Promise<void> {
  const Password = maker();
  if (Password) await navigator.credentials.store(new Password({ id: who, name: who, password: code }));
}
/** One that was saved here, picked by the person. "": none, or not now. */
export async function keptPassword(): Promise<string> {
  try {
    const ask = { password: true, mediation: "required" } as CredentialRequestOptions;
    return ((await navigator.credentials.get(ask)) as Kept | null)?.password ?? "";
  } catch {
    return "";
  }
}
