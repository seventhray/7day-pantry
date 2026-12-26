// A list's sections: one under the other, or in two columns on a wide screen.
import { Children, useRef, type ReactElement, type ReactNode } from "react";
import { split, type Split } from "../columns.ts";
import { useWide } from "../hooks.ts";

/** Each section has data-count, how many items are in it. What has none stays with the section before it. */
export function Columns({ view, children }: { view: string; children: ReactNode }) {
  const wide = useWide(),
    was = useRef<Split | null>(null);
  if (!wide) return <>{children}</>;
  const parts: { id: string; items: number; nodes: ReactElement[] }[] = [];
  for (const c of Children.toArray(children) as ReactElement<{ "data-count"?: number }>[]) {
    const items = c.props["data-count"];
    if (items === undefined && parts.length) parts.at(-1)!.nodes.push(c);
    else parts.push({ id: String(c.key), items: items ?? 0, nodes: [c] });
  }
  if (!parts.length) return null;
  const now = (was.current = split(parts, view, was.current)),
    column = (some: typeof parts, name: string) =>
      some.length > 0 && (
        <div className="column" data-column={name}>
          {some.flatMap(p => p.nodes)}
        </div>
      );
  return (
    <div className="columns">
      {column(parts.slice(0, now.at), "first")}
      {column(parts.slice(now.at), "second")}
    </div>
  );
}
