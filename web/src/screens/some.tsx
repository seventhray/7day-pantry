// A long list, drawn as far as it is looked at: with thousands of recipes each letter of a search took a second.
import { useEffect, useRef, useState } from "react";

const EACH = 60;

/** The first of these, and what stands at their end: near it, more are drawn. as: another one starts over. */
export function useSome<T>(all: T[], as: string): [T[], React.ReactNode] {
  const [now, setNow] = useState({ as, n: EACH }),
    n = now.as === as ? now.n : EACH,
    end = useRef<HTMLLIElement>(null),
    more = all.length > n;
  useEffect(() => {
    if (!more || !end.current) return;
    const near = new IntersectionObserver(
      seen => {
        if (seen.some(x => x.isIntersecting)) setNow({ as, n: n + EACH });
      },
      { rootMargin: "1200px" },
    );
    near.observe(end.current);
    return () => near.disconnect();
  }, [more, as, n]);
  return [more ? all.slice(0, n) : all, more ? <li ref={end} key="end" className="more-below" aria-hidden /> : null];
}
