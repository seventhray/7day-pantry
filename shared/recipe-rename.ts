// An item on the list was called something else, and the recipe it is for can say so too: "2 lb chicken breast, cubed"
// is then "2 lb chicken thighs, cubed". Only the name changes. The amount, the cut and the remarks stay the recipe's.
import { narrow } from "./digits.ts";
import { inPlainDigits } from "./signs.ts";
import { ingredientItem, linePatterns, nameFirst } from "./ingredients.ts";
import { forSpeech } from "./speech.ts";
import { FOODS, singular } from "./foods.ts";
import { itemFor, keyOf, matchName } from "./purchase.ts";

const plainly = (name: string) =>
  narrow(name)
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}%]+/u)
    .filter(Boolean)
    .map(singular)
    .join(" ");

/** "butter or margarine". */
const OR_AND = forSpeech(
  s => new RegExp(String.raw`(\s+(?:or|and${s ? `|${s.times.to}|${s.times.and}` : ""})\s+)`, "iu"),
);

/** The same name but for its capitals, or for one and many. */
export const sameName = (a: string, b: string) => plainly(a) === plainly(b);

/** A name typed with an amount before it, without the amount. */
const bare = (name: string) =>
  /^\d[\d.,/\s]*\s\p{L}/u.test(inPlainDigits(name)) || nameFirst(name) ? (ingredientItem(name)?.name ?? name) : name;

const FOOD_WORDS = new Set(FOODS.flatMap(x => x.names.flatMap(n => n.split(" ").map(singular))));
/**
 * A word people write without a capital: it is among the names of foods, says what one is like, or stands so in one of
 * these texts. Anything else may be a brand.
 */
export const plainWord = (word: string, texts: string[]) =>
  !!word &&
  (FOOD_WORDS.has(singular(word)) ||
    linePatterns().A_KIND.test(word) ||
    linePatterns().HOW.test(`${word} `) ||
    texts.some(t => new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, "u").test(t)));

/**
 * The line with its ingredient called something else. item: the name on the list until now. usual: a word people write
 * without a capital, so "Chicken thighs" goes into the line as "chicken thighs" and "Kerrygold butter" as it is.
 */
export function renameIn(line: string, item: string, to: string, usual: (word: string) => boolean): string {
  const { AFTER, ALL_HOW, A_KIND, AT_END, HOW, LEAD, LIKE } = linePatterns();
  let at = LEAD.exec(inPlainDigits(line))![0].length,
    like = -1; // where the words on what it is like begin
  for (let m; (m = HOW.exec(line.slice(at)) ?? LIKE.exec(line.slice(at))); at += m[0].length)
    if (like < 0 && LIKE.test(m[0])) like = at;
  to = bare(to.replace(/\s+/g, " ").trim());
  // "Boneless" is the recipe's own word and stays, unless either name has a word like that.
  if (like >= 0 && (A_KIND.test(to) || A_KIND.test(item))) at = like;
  const lead = line.slice(0, at).replace(/\bwhole\s+$/i, ""), // "whole milk" is another milk now
    rest = line.slice(at),
    open = narrow(rest).replace(/\([^)]*\)/g, b => "(".repeat(b.length)); // what is in brackets is not looked through
  let end = open.search(AFTER),
    aside = "";
  if (end < 0) end = rest.length;
  const from = open.slice(0, end).indexOf("("),
    till = open.slice(0, end).lastIndexOf("(") + 1;
  if (from > 0) {
    if (ALL_HOW.test(rest.slice(till, end)))
      end = from; // "butter (1 stick) softened"
    else aside = ` ${rest.slice(from, till).trim()}`; // "black (dry) beans"
  }
  const last = nameFirst(line),
    amount = AT_END.exec(inPlainDigits(rest.slice(0, end)));
  if (last && last.name.length > at) end = last.name.length - at;
  else if (amount) end = amount.index;
  const name = rest.slice(0, end).replace(/[\s.:]+$/, "");
  if (!name) return line;
  // More than one capital is a name: "Green Giant peas", "BBQ sauce".
  if (/^\P{L}*\p{Ll}/u.test(name) && !/.\p{Lu}/u.test(to) && usual(to.split(/[^\p{L}]/u)[0]!.toLowerCase()))
    to = to[0]!.toLowerCase() + to.slice(1);
  // "butter or margarine": only what the item is.
  const parts = aside ? [name] : name.split(OR_AND()),
    mine = parts.length > 1 ? parts.findIndex((p, i) => i % 2 === 0 && matchName(p, [item])) : -1;
  if (mine >= 0) parts[mine] = to;
  return lead + (mine >= 0 ? parts.join("") : to + aside) + rest.slice(aside ? end : name.length);
}

export type Renamed = { /** Each line that changes. */ lines: { was: string; now: string }[]; ingredients: string };

/**
 * What a recipe says once the item has its new name, or null when nothing in it changes. link: the ingredients the item
 * is on the list for, which say which lines they are. Else the lines are those that would be this item.
 */
export function renamedRecipe(
  ingredients: string,
  link: string,
  item: string,
  to: string,
  known: string[],
  main: (name: string) => string,
  usual: (word: string) => boolean,
): Renamed | null {
  const all = ingredients.split("\n"),
    nameOf = (l: string) => keyOf(ingredientItem(l)?.name ?? ""),
    linked = new Set(link.split("; ").map(nameOf).filter(Boolean));
  let mine = all.map(l => linked.has(nameOf(l)));
  if (!mine.includes(true)) mine = all.map(l => keyOf(itemFor(l, known, main)?.name ?? "") === keyOf(item));
  const lines: Renamed["lines"] = [];
  const next = all.map((was, i) => {
    if (!mine[i] || sameName(ingredientItem(was)?.name ?? "", to)) return was;
    const now = renameIn(was, item, to, usual);
    if (now !== was) lines.push({ was, now });
    return now;
  });
  return lines.length ? { lines, ingredients: next.join("\n") } : null;
}
