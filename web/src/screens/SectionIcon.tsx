// An icon beside each section's name on the list, drawn like the app's others (icons.tsx).
import type { ReactNode } from "react";
import { guessSection } from "../../../shared/sections.ts";
import { Svg } from "./icons.tsx";

/** By the sections a household starts with (DEFAULT_SECTIONS in shared/sections.ts). */
const DRAWN: Record<string, ReactNode> = {
  Produce: (
    <path d="M12 8.5c-1.5-1.3-3-1.8-4.5-1.5-2.6.5-3.6 3-3.3 6 .4 4 2.8 8 5.1 8 1 0 1.7-.6 2.7-.6s1.7.6 2.7.6c2.3 0 4.7-4 5.1-8 .3-3-.7-5.5-3.3-6-1.5-.3-3 .2-4.5 1.5zM12 8.5c0-2.3.9-4.2 3-5.5" />
  ),
  Bakery: <path d="M6 11.5A3.9 3.9 0 0 1 7 4h10a3.9 3.9 0 0 1 1 7.5V20H6zM10 10v5M14 10v5" />,
  "Meat & Seafood": (
    <path d="M2.5 12C5 8 8.5 6 12 6c3 0 5.2 1.8 6.8 4L22 7.5v9L18.8 14c-1.6 2.2-3.8 4-6.8 4-3.5 0-7-2-9.5-6zM8 11v.01M13 9.5c1 1.7 1 3.3 0 5" />
  ),
  Deli: <path d="M3 13 14.5 5C18 5 21 8.5 21 13v6H3zM3 13h18M8 16v.01M13.5 16.5v.01M17.5 9.5v.01" />,
  "Dairy & Eggs": <path d="M9 3h6M9.5 3v4L7 11v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8l-2.5-4V3M7 14h10" />,
  Frozen: <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" />,
  Pantry: (
    <path d="M8 3h8v4H8zM8 7c-1.5.8-2 1.8-2 3.2V19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-8.8c0-1.4-.5-2.4-2-3.2M6 12h12M6 17h12" />
  ),
  Snacks: (
    <path d="M12 3a9 9 0 1 0 9 9 4 4 0 0 1-4.5-4.5A4 4 0 0 1 12 3zM8.5 10v.01M9 15v.01M14.5 15.5v.01M13 11v.01" />
  ),
  Drinks: <path d="M5 8h14M6.2 8l1.3 13h9l1.3-13M12 8l1.2-5H17M7 14h10" />,
  Household: (
    <path d="M10 9V7H7V3h7.5C16.5 3 18 4.5 18 6.5M14 7v2M10 9h4c2 1.3 3 3 3 5v7H7v-7c0-2 1-3.7 3-5zM3.5 3v.01M3.5 7v.01" />
  ),
  "Personal Care": <path d="M7 12a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v9H7zM12 10V4M16 4H9.5A2.5 2.5 0 0 0 7 6.5M7 15h10" />,
  Baby: (
    <path d="M9.5 8V5.5a2.5 2.5 0 0 1 5 0V8M7 8h10v3H7zM8 11v8a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-8M13 14.5h3M13 17.5h3" />
  ),
  Pets: (
    <path d="M12 12c-2.5 0-5 2.7-5 5.3C7 19 8 20 9.5 20c1 0 1.5-.5 2.5-.5s1.5.5 2.5.5c1.5 0 2.5-1 2.5-2.7 0-2.6-2.5-5.3-5-5.3zM4.5 10.5v1.5M9 5v2M15 5v2M19.5 10.5v1.5" />
  ),
  Other: <path d="M3.5 10h17L19 20H5zM7.5 10l3.5-6M16.5 10 13 4M9.5 13.5v3M14.5 13.5v3" />,
};
const drawn = (section: string) => (Object.hasOwn(DRAWN, section) ? DRAWN[section] : undefined);
/** A section the household named gets the one its name fits, as an item would: Cheese has Dairy & Eggs'. */
export function SectionIcon({ name }: { name: string }) {
  return (
    <span className="sec-icon">
      <Svg size={16}>{drawn(name) ?? drawn(guessSection(name)) ?? DRAWN.Other}</Svg>
    </span>
  );
}
