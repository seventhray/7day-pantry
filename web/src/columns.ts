// Which of a list's sections go in the second column of a wide screen.

/** at: the first one in the second column. */
export type Split = { view: string; items: number; second: string[]; at: number };
/**
 * The sections stay in their order, and the columns come out as even as they can. Then the split stays: with items checked
 * off, a section that changed columns would move other rows under the pointer. It is made anew for another list, store or
 * tab, when items are added, and when a column has nothing left.
 */
export function split(parts: { id: string; items: number }[], view: string, was: Split | null): Split {
  const items = parts.reduce((n, p) => n + p.items, 0);
  if (was?.view === view && items <= was.items) {
    const at = parts.findIndex(p => was.second.includes(p.id));
    if (at > 0) return { ...was, at };
  }
  const rows = parts.map(p => p.items + 1), // its heading too
    all = rows.reduce((n, r) => n + r, 0);
  let at = parts.length,
    least = Infinity,
    first = 0;
  rows.forEach((r, i) => {
    const off = Math.abs(all - 2 * first);
    if (i > 0 && off <= least) {
      least = off;
      at = i;
    }
    first += r;
  });
  return { view, items, second: parts.slice(at).map(p => p.id), at };
}
