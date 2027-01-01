// Whether the names and prices on this person's receipts go to the shared lists (shared-names.ts, shared-prices.ts). One
// answer for both, asked for with the first receipt. It is forgotten when the person signs out, and asked for again.
import { bump, load, save } from "./base.ts";

const MAY = "list.share",
  // Two settings until 1.32.0. Their answer counts where both say the same; otherwise it is asked for.
  NAMES = "list.names",
  PRICES = "list.prices";

/** "": not answered yet, and nothing goes out. */
export const sharing = (): "" | "yes" | "no" => {
  const one = load<string>(MAY, ""),
    both = load<string>(NAMES, ""),
    v = one || (both === load<string>(PRICES, "") ? both : "");
  return v === "yes" || v === "no" ? v : "";
};
export function keepSharing(on: boolean) {
  save(MAY, on ? "yes" : "no");
  bump();
}
