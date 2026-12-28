// Better wordings for the app's translation (shared/wording.ts): seen on this device at once, and sent to the server without
// a sign-in or anything that says whose they are. Somebody reads them there before they are in the app for everyone.
import { asWording, type Wording } from "../../../shared/wording.ts";
import { markFor } from "../../../shared/shared-names.ts";
import { DEMO } from "../demo-apart.ts";
import { language, setWording } from "../words.ts";
import { bump, load, save } from "./base.ts";
import { secretOf, sendApart } from "./daily-list.ts";

const WAITING = "list.wording.waiting",
  SECRET = "list.wording.secret",
  ADDRESS = "/api/wording";
/** False for one that can't stand for the text. */
export function suggestWording(key: string, text: string | string[]): boolean {
  const mark = markFor(secretOf(SECRET), { store: language, text: key, code: "" }),
    w = asWording({ language, key, text, mark });
  if (!w) return false;
  setWording(key, w.text);
  if (!DEMO) save(WAITING, [...load<Wording[]>(WAITING, []).filter(x => x.mark !== mark), w].slice(-300));
  bump();
  void sendWordings();
  return true;
}
/** Back to the app's own. What has been sent stays sent. */
export function dropWording(key: string) {
  setWording(key, null);
  save(
    WAITING,
    load<Wording[]>(WAITING, []).filter(x => x.key !== key || x.language !== language),
  );
  bump();
}
let sending = false;
/** Those that wait, also from when there was no connection. */
export async function sendWordings() {
  const all = load<Wording[]>(WAITING, []).slice(0, 50);
  if (DEMO || sending || !all.length) return;
  sending = true;
  try {
    if (await sendApart(ADDRESS, { wordings: all })) {
      const sent = new Set(all.map(w => JSON.stringify(w)));
      save(
        WAITING,
        load<Wording[]>(WAITING, []).filter(w => !sent.has(JSON.stringify(w))),
      );
    }
  } catch {
    /* no connection: next time */
  } finally {
    sending = false;
  }
}
