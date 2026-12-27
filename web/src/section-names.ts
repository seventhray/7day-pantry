// What the sections of a new household are called on the screen.
import { t, w } from "./words.ts";

// The names a household starts with are the app's own words. Renamed, a section has the one somebody gave it.
const SECTIONS: Record<string, string> = {
  Produce: w("section/Produce"),
  Bakery: w("section/Bakery"),
  "Meat & Seafood": w("section/Meat & Seafood"),
  Deli: w("section/Deli"),
  "Dairy & Eggs": w("section/Dairy & Eggs"),
  Frozen: w("section/Frozen"),
  Pantry: w("section/Pantry"),
  Snacks: w("section/Snacks"),
  Drinks: w("section/Drinks"),
  Household: w("section/Household"),
  "Personal Care": w("section/Personal Care"),
  Baby: w("section/Baby"),
  Pets: w("section/Pets"),
  Other: w("section/Other"),
};
export const sectionName = (name: string) => (Object.hasOwn(SECTIONS, name) ? t(SECTIONS[name]!) : name);
