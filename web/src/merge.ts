// Two recipes made one: the one in the recipe box, and one being imported. What only one of them has is kept;
// where both have something and it is not the same, the person picks.
import { saying } from "../../shared/same-words.ts";
import { letters, mended } from "./repair.ts";
import { categoriesOf, categoryLine, sameCategory } from "../../shared/categories.ts";

type ImportedRecipe = {
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
}; // as store.ts has it, which only a browser can load
export type Part = "name" | "source" | "servings" | "ingredients" | "steps" | "notes";
export type Take = "box" | "file" | "both";
export type Takes = Partial<Record<Part, Take>>;
/** has: the lines only that one has. */
export type Differs = { part: Part; box: string; file: string; onlyBox: string[]; onlyFile: string[]; start: Take };
const PARTS: Part[] = ["name", "source", "servings", "ingredients", "steps", "notes"];
/** What a part says, for comparing: "4" and "4 servings" are one, and "Paprika" is no source to keep over a page. */
const says = (part: Part, s: string) =>
  part === "name"
    ? letters(s)
    : part === "source"
      ? letters(s.replace(/^(?:paprika|import)$/i, "").replace(/^https?:\/\/(?:www\.)?/i, ""))
      : saying(part === "servings" ? s.replace(/\b(?:servings?|serves|people|portions?)\b/gi, "") : s);
const only = (a: string, b: string) => {
  const has = new Set(b.split("\n").map(saying));
  return a.split("\n").filter(l => saying(l) && !has.has(saying(l)));
};
const whole = (box: ImportedRecipe, file: ImportedRecipe): ImportedRecipe => ({ ...box, ...mended(box, file) });

/**
 * Where the two disagree, for the person to pick; start is the pick at first, which leaves nothing out where it can.
 */
export function differing(box: ImportedRecipe, file: ImportedRecipe): Differs[] {
  const b = whole(box, file);
  return PARTS.flatMap((part): Differs[] => {
    const x = says(part, b[part]),
      y = says(part, file[part]);
    if (!x || !y || x === y) return [];
    const onlyBox = only(b[part], file[part]),
      onlyFile = only(file[part], b[part]);
    if (!onlyFile.length) return []; // nothing in it the box does not have
    return [
      {
        part,
        box: b[part],
        file: file[part],
        onlyBox,
        onlyFile,
        start: part === "notes" ? "both" : onlyBox.length ? "box" : "file",
      },
    ];
  });
}

/** The box's recipe with the other's worked in. */
export function merge(box: ImportedRecipe, file: ImportedRecipe, takes: Takes = {}): ImportedRecipe {
  const out = whole(box, file),
    asked = new Map(differing(box, file).map(d => [d.part, d]));
  for (const part of PARTS) {
    const d = asked.get(part),
      take = d ? (takes[part] ?? d.start) : says(part, out[part]) ? "box" : says(part, file[part]) ? "file" : "box";
    if (take === "file") out[part] = file[part];
    if (take === "both" && d)
      for (const l of d.onlyFile)
        if (out[part].length + l.length < 19000 && out[part].split("\n").length < 290) out[part] += `\n${l}`;
  }
  if (newCategories(out, file).length) out.tags = categoryLine([out.tags, file.tags]);
  return out;
}
/** The categories only the other one has. */
export const newCategories = (box: { tags: string }, file: { tags: string }) => {
  const had = categoriesOf(box.tags);
  return categoriesOf(file.tags).filter(c => !had.some(x => sameCategory(x, c)));
};
/** Whether a merge changed anything worth saving. */
export const changed = (a: ImportedRecipe, b: ImportedRecipe) => ([...PARTS, "tags"] as const).some(p => a[p] !== b[p]);
