// What is crossed off while cooking: a recipe's ingredients and steps. It is this device's own, and stays for 12 hours
// after the last tap, so it is there after a look at another tab or a restart of the app.
import { bump, load, save } from "./store/base.ts";

export const COOKING_KEY = "list.cooking";
const FOR_MS = 12 * 3600_000;

type Marks = { at: number; /** Of the recipe's text: once that is edited, line 3 is another. */ sum: number } & Record<
  "ingredients" | "steps",
  number[]
>;
type Text = { uid: string; ingredients: string; steps: string };

export const sumOf = (r: Text) =>
  [...`${r.ingredients}\0${r.steps}`].reduce((n, c) => (n * 31 + c.codePointAt(0)!) | 0, 7);

const fresh = () =>
  Object.fromEntries(
    Object.entries(load<Record<string, Marks>>(COOKING_KEY, {})).filter(([, m]) => Date.now() - m.at < FOR_MS),
  );

export function crossedOff(r: Text): Marks {
  const sum = sumOf(r),
    m = fresh()[r.uid];
  return m?.sum === sum ? m : { at: 0, sum, ingredients: [], steps: [] };
}

export function setCrossed(r: Text, what: "ingredients" | "steps", line: number, on: boolean) {
  const m = crossedOff(r),
    others = m[what].filter(x => x !== line);
  save(COOKING_KEY, { ...fresh(), [r.uid]: { ...m, at: Date.now(), [what]: on ? [...others, line] : others } });
  bump();
}

/** Done with it: nothing is crossed off any more. */
export function finishCooking(r: Text) {
  const { [r.uid]: _, ...others } = fresh();
  save(COOKING_KEY, others);
  bump();
}

/** The recipe opened last on this device, and how much of it, for the widget on the home screen (store/widgets.ts). */
export const NOW_KEY = "list.cooks";
type Now = { uid: string; times: number; at: number };

export function nowCooking(): Now | null {
  const n = load<Now | null>(NOW_KEY, null);
  return n && Date.now() - n.at < FOR_MS ? n : null;
}

export function noteCooking(uid: string, times: number) {
  save(NOW_KEY, { uid, times, at: Date.now() } satisfies Now);
  bump();
}
