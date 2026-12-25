// The shared list of prices (shared/shared-prices.ts), on this device. With the setting on, the lines of a confirmed
// receipt go out: each by itself, without a sign-in, at some time within two days, or when the app is next opened after
// that. The list everyone's make comes in once a day, whether or not the setting is on.
import { DEMO } from "../demo-apart.ts";
import {
  asPriced,
  sharedPricesOf,
  type PricedLine,
  type PriceRow,
  type SharedPrices,
} from "../../../shared/shared-prices.ts";
import { markFor } from "../../../shared/shared-names.ts";
import { bump, load, save } from "./base.ts";
import { dailyList, secretOf } from "./daily-list.ts";

const MAY = "list.prices",
  SECRET = "list.prices.secret",
  ADDRESS = "/api/prices",
  WITHIN = 2 * 86_400_000,
  MOST = 1000;
/** Goes with the household, too (clear.ts): it is what they bought. */
export const WAITING = "list.prices.waiting";
type Waiting = { at: number; line: PricedLine };

/** Off until somebody turns it on. */
export const sharesPrices = () => load<string>(MAY, "") === "yes";
export function setSharesPrices(on: boolean) {
  save(MAY, on ? "yes" : "no");
  if (!on) save(WAITING, []);
  bump();
}

export type Paid = Omit<PricedLine, "mark">;
export function sharePrices(all: Paid[]) {
  if (DEMO || !sharesPrices()) return;
  const secret = secretOf(SECRET),
    fresh = all.flatMap((p): Waiting[] => {
      const ok = asPriced({ ...p, mark: "0".repeat(32) });
      return ok ? [{ at: Date.now() + Math.random() * WITHIN, line: { ...ok, mark: markFor(secret, ok) } }] : [];
    });
  if (fresh.length)
    save(
      WAITING,
      // In the order they go out, which has nothing of the receipt's
      [...load<Waiting[]>(WAITING, []), ...fresh].sort((a, b) => a.at - b.at).slice(-MOST),
    );
}
let sending = false;
/** Those whose time has come, one after the other. */
export async function sendPrices() {
  if (DEMO || sending || !sharesPrices()) return;
  sending = true;
  try {
    for (;;) {
      const next = load<Waiting[]>(WAITING, []).find(w => w.at <= Date.now());
      if (!next || !sharesPrices()) return;
      const r = await fetch(ADDRESS, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        body: JSON.stringify({ price: next.line }),
      });
      // 400: this server won't take it, now or later
      if (!r.ok && r.status !== 400) return;
      const done = JSON.stringify(next);
      save(
        WAITING,
        load<Waiting[]>(WAITING, []).filter(w => JSON.stringify(w) !== done),
      );
    }
  } catch {
    /* no connection: next time */
  } finally {
    sending = false;
  }
}

let found: SharedPrices | null = null;
/** What products cost at a chain, from everyone's receipts. */
export const othersPaid: SharedPrices = (...asked) => found?.(...asked) ?? [];
const fetchPrices = dailyList<{ prices?: PriceRow[] }>(
  ADDRESS,
  "receipt-prices",
  "list.prices.fetched",
  ({ prices }) => {
    if (Array.isArray(prices)) found = sharedPricesOf(prices);
  },
);
export async function loadPrices() {
  if (DEMO) return;
  void sendPrices();
  await fetchPrices();
}
