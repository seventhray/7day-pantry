// The letters this device reads receipts in, besides Latin ones, Chinese and Japanese: as picked in Settings, or those of
// its languages. An iPhone tells an app only the first of those, so someone may have to pick.
import { SCRIPTS, scriptFor, type Script } from "../../shared/reader-files.ts";
import { language } from "./words.ts";

const KEY = "list.receiptScript";
export function receiptScript(): Script | null {
  try {
    const picked = localStorage.getItem(KEY);
    if (picked !== null) return Object.hasOwn(SCRIPTS, picked) ? (picked as Script) : null;
  } catch {
    /* no storage: by the languages */
  }
  return scriptFor([language, ...navigator.languages]);
}
/** "": none */
export function pickReceiptScript(s: Script | "") {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    /* no storage to keep it in */
  }
}
/** Each by its name in the app's language: "Greek", "Malayalam". */
export function receiptScripts(): { script: Script; name: string }[] {
  const names = new Intl.DisplayNames(language, { type: "script" });
  return (Object.keys(SCRIPTS) as Script[])
    .map(script => ({ script, name: names.of(script) ?? script }))
    .sort((a, b) => a.name.localeCompare(b.name, language));
}
