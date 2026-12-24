// Recipe export: every format reads back in through Import with the same recipe.
import { exportFile, toText } from "../web/src/exports.ts";
import { readFile } from "../gateway/imports.ts";
import type { Recipe } from "../web/src/overlay.ts";
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const r = (o: Partial<Recipe>): Recipe => ({
  uid: "a1b2",
  name: "Pancakes",
  source: "https://example.com/pancakes",
  servings: "4",
  ingredients: "For the batter:\n200 g flour\n2 eggs\n300 ml milk",
  steps: "Whisk everything.\nRest 10 minutes.\nFry in butter.",
  notes: "Good with lemon.",
  tags: "Breakfast, Sweet",
  at: 1,
  addedBy: "Ann",
  addedAt: 1700000000000,
  ...o,
});
const two = [
  r({}),
  r({
    uid: "c3",
    name: "Crêpes à la façon de Mémé",
    source: "Mémé",
    ingredients: "1 cup flour",
    steps: "Mix.",
    notes: "",
    tags: "",
  }),
];
const same = (a: any, b: Recipe) =>
  a && a.name === b.name && a.ingredients.trim() === b.ingredients.trim() && a.steps.trim() === b.steps.trim();

for (const kind of ["paprika", "json", "text"] as const) {
  const f = await exportFile(two, kind);
  const back = readFile(Buffer.from(f.data), f.name);
  check(`${kind}: both recipes read back in`, back.recipes?.length === 2, JSON.stringify(back).slice(0, 300));
  check(
    `${kind}: names, ingredients and directions survive`,
    same(back.recipes?.[0], two[0]) && same(back.recipes?.[1], two[1]),
    JSON.stringify(back.recipes?.[1]).slice(0, 300),
  );
  if (kind !== "text")
    check(`${kind}: the source link survives`, back.recipes?.[0]?.source === two[0].source, back.recipes?.[0]?.source);
  if (kind === "paprika")
    check(
      "paprika: servings, notes and tags survive",
      back.recipes[0].servings === "4" &&
        /lemon/.test(back.recipes[0].notes) &&
        /Breakfast/.test(back.recipes[0].tags ?? ""),
      JSON.stringify(back.recipes[0]),
    );
}
const one = await exportFile([two[1]], "paprika");
check("one recipe's file is named for it", one.name === "Crêpes à la façon de Mémé.paprikarecipes");
const t = toText(two[0]);
check(
  "text lists ingredients as bullets and numbers the steps",
  t.includes("- 200 g flour") && t.includes("2. Rest 10 minutes.") && t.includes("For the batter:"),
);
process.exit(failed ? 1 : 0);
