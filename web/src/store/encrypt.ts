// Encrypting a household that is still in words (docs/ENCRYPTION.md, "Moving a household over"), and this device's
// keys for that day.
import { WORDS, hasPhoneKeys, phoneKeys, viewOf, type Rows } from "../sealed.ts";
import { Keeper } from "../../../shared/keeper.ts";
import { DB, app, serverChanged } from "./base.ts";
import { events, homeStore, wire } from "./household.ts";
import { reached } from "./connection.ts";
import { direct } from "./calls.ts";
import { arrived } from "./join.ts";
import { t } from "../words.ts";
import { heard } from "../heard.ts";

let registered = "";
let registeredAt = 0;

/** The public halves of this phone's keys, for the day its household moves over (docs, step 1). */
export function registerKeys() {
  if ((registered === app.identityHex && keysThere()) || !app.conn) return;
  if (registered === app.identityHex && Date.now() - registeredAt < 10_000) return;
  registeredAt = Date.now();
  if (keysThere()) {
    registered = app.identityHex;
    return;
  }
  const k = phoneKeys(`list:${DB}`),
    who = app.identityHex;
  registered = who;
  void direct("registerKeys", { box: k.box.pub, sign: k.sign.pub }).then(e => {
    if (e && registered === who) registered = "";
  }); // not taken: again at the next update
}

/** The server has this phone's keys, and the ones this phone has. */
function keysThere(): boolean {
  const k = hasPhoneKeys(`list:${DB}`),
    mine = app.conn && [...(app.conn.db as any).myPhoneKeys.iter()].find((p: any) => p.who === app.identityHex);
  return !!k && mine?.box === k.box.pub && mine?.sign === k.sign.pub;
}

/**
 * Encrypt a household that is still in words (docs, "Moving a household over"). Everything the screens show is compared
 * before the server lets go of a row. '' or what went wrong; then all is as it was.
 */
export async function encryptHousehold(progress: (share: number) => void): Promise<string> {
  if (!(await reached()) || !app.conn || !app.cache.household || app.keeper) return t("No connection.");
  const end = Date.now() + 8000;
  while (app.outbox.length && Date.now() < end) await new Promise(r => setTimeout(r, 200));
  if (app.outbox.length) return t("Some changes haven't synced yet. Try again in a moment.");
  for (let i = 0; i < 50 && !keysThere(); i++) {
    registeredAt = 0;
    registerKeys();
    await new Promise(r => setTimeout(r, 200));
  }
  if (!keysThere() || !app.conn) return t("This device isn't ready yet. Close and reopen the app, then try again.");
  const c = app.conn,
    db = c.db as any,
    before = c.db as unknown as Rows,
    loose = new Set(["householdId", "hk", "id"]),
    plain = (r: any) =>
      JSON.stringify(
        Object.keys(r)
          .filter(k => !loose.has(k))
          .sort()
          .map(k => [k, typeof r[k] === "bigint" ? String(r[k]) : r[k]]),
      ),
    all = (rows: Iterable<any>) => [...rows].map(plain).sort().join("\n");
  app.settling++;
  try {
    const k = await Keeper.move(wire(), homeStore, events, {
      keys: phoneKeys(`list:${DB}`),
      number: app.cache.household.id!,
      name: app.cache.household.name,
      calendar: app.cache.calendar ?? "",
      progress,
      people: (app.cache.people ?? []).map(p => ({ account: p.accountId, name: p.name })),
      phones: [...db.myPhoneKeys.iter()]
        .filter((p: any) => p.box)
        .map((p: any) => ({ who: p.who, account: String(p.accountId), box: p.box, sign: p.sign, label: p.label })),
      alike: home =>
        WORDS.filter(
          w =>
            w !== "Recipes" &&
            w !== "Meals" &&
            w !== "Prices" &&
            all(before[`my${w}`]!.iter()) !== all(home.view(viewOf(w), app.cache.account?.accountId)),
        ).join(", "),
    });
    return await arrived(k);
  } catch (e: any) {
    const m = String(e?.message ?? e);
    events.broke(e);
    return /connect|closed|socket/i.test(m) ? t("No connection.") : heard(m);
  } finally {
    app.settling--;
    serverChanged();
  }
}
