// What a recipe's ingredients cost: the amount each line uses of what a store sells, at the lowest price on record. An
// amount in one measure and a price in another meet by what the food weighs (shared/foods.ts). A price with no
// size counts for one of what is sold one by one, and once for a package. What can't be told has no cost.
import { foodOf, singular, type Food } from "./foods.ts";
import { ingredientItem } from "./ingredients.ts";
import { amountOf } from "./purchase.ts";
import { baseOf, isWeight, type Pack } from "./sizes.ts";

/** A price at a store: for a package of a size, or of no known size (0). */
export type Priced = { price: number; sizeQty: number; sizeUnit: string; pack?: Pack | null };

const OZ = 28.3495,
  FL_OZ = 29.5735,
  CUP = 236.588;

// ---- how much a line asks for

/** Grams, millilitres, pieces (or parts, such as cloves), or packages. */
type Use = { g?: number; ml?: number; n?: number; part?: string; packs?: number; can?: boolean };

const useOf = (a: ReturnType<typeof amountOf>): Use | null =>
  a.family === "weight"
    ? { g: a.n * OZ }
    : a.family === "volume"
      ? { ml: a.n * FL_OZ }
      : a.family === "count"
        ? { n: a.n, ...(a.unit ? { part: a.unit } : {}) }
        : a.unit === "dozen"
          ? { n: a.n * 12 }
          : a.family === "package"
            ? { packs: a.n, part: a.unit, can: ["can", "jar", "bottle"].includes(a.unit) }
            : ["slice", "stalk", "piece"].includes(singular(a.unit))
              ? { n: a.n, part: singular(a.unit) }
              : null;
/** "Juice of 1 lemon" is one lemon, "an onion" one onion. A line with no amount says nothing of how much. */
const plainly = (line: string) =>
  line
    .trim()
    .replace(/^(?:the\s+)?(?:juice|zest|rind|peel)(?:\s+(?:and|&)\s+(?:juice|zest))?\s+(?:of|from)\s+/i, "")
    .replace(/^(?:an?|one)\s+(?!few\b|little\b|handful\b|pinch\b|dash\b|splash\b|drizzle\b|bit\b)/i, "1 ");
const NUMBER = /^[\s~]*(?:about|approx\.?|approximately|or)?[\s~]*[\d¼½¾⅓⅔⅛⅜⅝⅞]/i;
/**
 * The amounts a line gives, the first one first: "2 cans (15 oz) beans" is two cans and 30 oz, "2 trays chicken, about 8
 * breasts" two packages and eight breasts. null: too little to have a price, such as a pinch.
 */
function usesOf(line: string): Use[] | null {
  if (!NUMBER.test(line)) return null;
  const a = amountOf(line, true),
    first = useOf(a);
  if (!first) return null;
  const uses = [first],
    add = (text: string, each: boolean) => {
      if (!NUMBER.test(text)) return;
      const u = useOf(amountOf(text.trim().replace(/^or\s+/i, ""), true)),
        times = each ? a.n : 1;
      if (u?.g) uses.push({ g: u.g * times });
      else if (u?.ml) uses.push({ ml: u.ml * times });
      else if (u?.n && !/\d\s*(?:%|\/\s*\d\d)/.test(text)) uses.push({ ...u, n: u.n * times });
    };
  const counted = a.family === "package" || a.family === "count";
  if (a.inner) add(a.inner, counted);
  if (counted && /^\d/.test(a.rest) && useOf(amountOf(a.rest))?.n === undefined) add(a.rest, true); // "1 14-oz can"
  const beside = a.family === "package" ? a.rest.match(/^\(([^)]*)\)/) : null;
  if (beside) add(beside[1]!, true);
  for (const m of a.rest.slice(beside?.[0].length ?? 0).matchAll(/\(([^)]*)\)|\babout\s+([^,;()]*)/gi))
    add(m[1] ?? m[2]!, /\b(?:each|apiece)\b/i.test(m[1] ?? m[2]!));
  return uses;
}

// ---- what that much of a package costs

/** What is in a package. */
type Size = { g?: number; ml?: number; n?: number };
/** What one package is when nothing says, for foods that nearly always come so. */
const USUAL: Record<string, (metric: boolean) => Size> = {
  egg: () => ({ n: 12 }),
  garlic: () => ({ g: 30 }), // a head, of ten cloves
  butter: metric => ({ g: metric ? 250 : 454 }),
};
/** From here on an amount by weight is taken for a package's: half a pound. */
const PACKAGE_G = 225;

const gramsOf = (u: Use, food?: Food): number | undefined => {
  if (u.g) return u.g;
  if (!food) return undefined;
  if (u.ml) return food.cup ? (u.ml / CUP) * food.cup : undefined;
  const one = u.part ? (food.part?.[u.part] ?? (u.part === "piece" ? food.one : 0)) : food.one;
  return one ? (u.n ?? u.packs ?? 0) * one : undefined;
};
/** How much of a package of a known size that is, or undefined. */
function shareOf(u: Use, size: Size, food?: Food, usual?: Size): number | undefined {
  const g = gramsOf(u, food);
  if (size.g && g) return g / size.g;
  if (size.ml) {
    // What is sold by the litre weighs about what water does.
    const ml = u.ml ?? (g ? (food?.cup ? (g / food.cup) * CUP : g) : 0);
    if (ml) return ml / size.ml;
  }
  if (size.n) {
    if (g && usual?.g) return g / usual.g / size.n; // three of garlic are three heads
    if (u.n && (!u.part || u.part === "piece")) return u.n / size.n;
    if (g && food?.one) return g / food.one / size.n;
  }
  return undefined;
}

/**
 * What a line uses, in the smallest unit of the prices' currency, unrounded; null when nobody can say. sure: from a
 * known size, not from what a package usually is. last: what the item cost the last time, for a package of something
 * priced by the pound.
 */
export function costOf(
  line: string,
  item: string,
  prices: Priced[],
  { metric = false, last = -1 }: { metric?: boolean; last?: number } = {},
): number | null {
  const name = ingredientItem(line)?.name;
  let uses = name && usesOf(plainly(line));
  if (!name || !uses) return null;
  const sold = foodOf(item);
  let food = foodOf(name) ?? sold;
  // Juice of a fruit that is bought whole: as many fruits as give that much.
  if (food?.one && food !== sold && sold?.loose && /\bjuice$/i.test(food.names[0]!)) {
    const juice = food;
    uses = uses.map(u => ({ n: (gramsOf(u, juice) ?? 0) / juice.one })).filter(u => u.n > 0);
    food = sold;
    if (!uses.length) return null;
  }
  const first = uses[0]!,
    loose = !!(sold ?? food)?.loose,
    // "3 cups cooked rice" is a cup of dry rice.
    dry = food?.grows && /\bcooked\b/i.test(line) ? 1 / 3 : 1,
    usual = food && USUAL[food.names[0]!]?.(metric);
  const sure: number[] = [],
    likely: number[] = [],
    guess: number[] = [];
  for (const o of prices) {
    if (o.price < 0) continue;
    const base = baseOf({ qty: o.sizeQty, unit: o.sizeUnit }),
      // "1 each" says no more than a price alone, but for what is sold one by one.
      known = !!base && (base.family === "oz" || base.amount > 1 || loose),
      weighed = o.sizeQty === 1 && isWeight(o.sizeUnit);
    if (known) {
      const size =
        base.family === "each"
          ? { n: base.amount }
          : {
              ...(base.volume || (food?.liquid && o.sizeUnit === "oz")
                ? { ml: base.amount * FL_OZ }
                : { g: base.amount * OZ }),
              n: o.pack?.count,
            };
      const share = uses.map(u => shareOf(u, size, food, usual)).find(s => s !== undefined);
      if (share !== undefined) {
        sure.push(o.price * share * dry);
        continue;
      }
    } else if (usual) {
      const share = uses.map(u => shareOf(u, usual, food)).find(s => s !== undefined);
      if (share !== undefined) {
        likely.push(o.price * share);
        continue;
      }
    }
    if (first.packs) {
      const inside = o.pack?.count ?? (base?.family === "each" ? base.amount : 1),
        price = weighed ? Math.max(o.price, last) : o.price;
      likely.push((price * first.packs) / (first.can ? inside : 1));
    } else if (weighed) continue;
    else if (loose && !known) {
      const g = gramsOf(first, food),
        n = first.n && !first.part ? first.n : g && food?.one ? g / food.one : 0;
      if (n) guess.push(o.price * n);
    } else if (first.n && !(food && !food.one && /lea(?:f|ves)$/i.test(name)))
      guess.push(o.price * Math.min(1, first.n));
    else if (first.g && first.g >= PACKAGE_G) guess.push(o.price);
  }
  const best = [sure, likely, guess].find(x => x.length);
  return best ? Math.min(...best) : null;
}
