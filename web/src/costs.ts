// What a recipe costs from the household's own prices (shared/recipe-cost.ts), line by line.
import type { itemFor } from "../../shared/purchase.ts";
import { costOf, type Priced } from "../../shared/recipe-cost.ts";
import type { Snapshot } from "./overlay.ts";
import { keyOf } from "./parse.ts";
import * as S from "./store.ts";

export type RecipeCost = {
  /** Each line's cost, or null. */ lines: ({ minor: number; currency: string } | null)[];
  /** The sum in each currency. */ total: Map<string, number>;
  /** Everything there is to buy has a price. */ all: boolean;
};

/** items: what each line is, as itemFor says. factor: how many times the recipe. */
export function recipeCost(
  d: Pick<Snapshot, "storePrices" | "lastBought" | "notAt">,
  lines: string[],
  items: ReturnType<typeof itemFor>[],
  factor: number,
): RecipeCost {
  const total = new Map<string, number>(),
    home = S.currencyAt();
  let all = true;
  const each = lines.map((line, i) => {
    const it = items[i];
    if (!it || it.pantry) return null; // a heading, or salt and water
    const key = keyOf(it.name),
      last = d.lastBought?.find(b => b.key === key && b.price >= 0);
    let offers: (Priced & { storeUid: string })[] = d.storePrices.filter(
      p => p.key === key && p.price >= 0 && !d.notAt?.some(o => o.key === key && o.storeUid === p.storeUid),
    );
    if (!offers.length && last) offers = [{ price: last.price, storeUid: last.storeUid, sizeQty: 0, sizeUnit: "" }];
    // Prices in two currencies aren't compared: the household's own come first.
    const own = offers.some(o => S.currencyAt(o.storeUid) === home),
      currency = own || !offers.length ? home : S.currencyAt(offers[0]!.storeUid);
    const cost = costOf(
      line,
      it.name,
      offers.filter(o => S.currencyAt(o.storeUid) === currency),
      {
        metric: S.region().measures === "metric",
        last: last && S.currencyAt(last.storeUid) === currency ? last.price : -1,
      },
    );
    if (cost === null) {
      all = false;
      return null;
    }
    const minor = Math.max(1, Math.round(cost * factor));
    total.set(currency, (total.get(currency) ?? 0) + minor);
    return { minor, currency };
  });
  return { lines: each, total, all };
}
