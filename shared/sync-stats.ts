// How well changes get through, as counts (release roadmap 6): what a phone reports and the server adds up. Never a
// household, a name or anything from a list.
/** The slowest a time can be, in ms, to count in each step; the last step is anything slower. */
export const STEPS = [100, 250, 500, 1000, 2500, 8000] as const;
export const stepOf = (ms: number) => {
  const i = STEPS.findIndex(s => ms <= s);
  return i < 0 ? STEPS.length : i;
};
/**
 * One number each: changes that waited for signal, that the server refused, that it said it saved and did not show, and
 * reconnects.
 */
export const COUNTS = ["waited", "refused", "missing", "reconnects"] as const;
export type SyncStats = { saves: number[]; catchups: number[] } & Record<(typeof COUNTS)[number], number>;
export const noStats = (): SyncStats => ({
  saves: Array(STEPS.length + 1).fill(0),
  catchups: Array(STEPS.length + 1).fill(0),
  waited: 0,
  refused: 0,
  missing: 0,
  reconnects: 0,
});
/** The time in which that share of them was done, by the steps they were counted in: "250 ms" means at most that. */
export function within(counted: number[], share: number): string {
  const all = counted.reduce((a, b) => a + b, 0);
  let n = 0;
  for (let i = 0; all && i < counted.length; i++) {
    n += counted[i]!;
    if (n >= all * share) return i < STEPS.length ? `${STEPS[i]} ms` : `over ${STEPS[STEPS.length - 1]} ms`;
  }
  return "-";
}
