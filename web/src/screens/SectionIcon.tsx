// An icon beside each section's name on the list, drawn like the app's others (icons.tsx), and the sheet to pick one from.
import { guessSection } from "../../../shared/sections.ts";
import type { Section } from "../overlay.ts";
import { sectionName } from "../section-names.ts";
import * as S from "../store.ts";
import { t } from "../words.ts";
import { CheckIcon, Svg } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";

/** The household's choice is kept by these names. In the order of the sheet: food first, by where it is in a store. */
const DRAWN: Record<string, string> = {
  apple:
    "M12 8.5c-1.5-1.3-3-1.8-4.5-1.5-2.6.5-3.6 3-3.3 6 .4 4 2.8 8 5.1 8 1 0 1.7-.6 2.7-.6s1.7.6 2.7.6c2.3 0 4.7-4 5.1-8 .3-3-.7-5.5-3.3-6-1.5-.3-3 .2-4.5 1.5zM12 8.5c0-2.3.9-4.2 3-5.5",
  carrot: "M14.5 9.5C11 7 8 10 3 21c11-5 14-8 11.5-11.5zM14.5 9.5 20 4M14.5 9.5V4.5M14.5 9.5h5M9 12.5l2 2",
  leaf: "M20 4C10 4 5 8 5 14c0 3 2 5 5 5 6 0 10-5 10-15zM4 21c2-5 5-8 10-11",
  bread: "M6 11.5A3.9 3.9 0 0 1 7 4h10a3.9 3.9 0 0 1 1 7.5V20H6zM10 10v5M14 10v5",
  wheat:
    "M12 21V9M12 9c-2-1.5-2-4 0-6 2 2 2 4.5 0 6zM12 14.5c-3 0-4.5-1.7-4.5-4.5 3 0 4.5 1.7 4.5 4.5zM12 14.5c3 0 4.5-1.7 4.5-4.5-3 0-4.5 1.7-4.5 4.5zM12 20c-3 0-4.5-1.7-4.5-4.5 3 0 4.5 1.7 4.5 4.5zM12 20c3 0 4.5-1.7 4.5-4.5-3 0-4.5 1.7-4.5 4.5z",
  fish: "M2.5 12C5 8 8.5 6 12 6c3 0 5.2 1.8 6.8 4L22 7.5v9L18.8 14c-1.6 2.2-3.8 4-6.8 4-3.5 0-7-2-9.5-6zM8 11v.01M13 9.5c1 1.7 1 3.3 0 5",
  drumstick:
    "M20.5 9.5a6 6 0 0 0-11-3.5c-2 3-.8 5-2.5 7l4 4c2-1.7 4-.5 7-2.5a6 6 0 0 0 2.5-5zM9 15l-3 3M6 18a1.8 1.8 0 1 0-2.5 1 1.8 1.8 0 1 0 3.5.5c0-.8-.4-1.2-1-1.5",
  cheese: "M3 13 14.5 5C18 5 21 8.5 21 13v6H3zM3 13h18M8 16v.01M13.5 16.5v.01M17.5 9.5v.01",
  milk: "M9 3h6M9.5 3v4L7 11v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8l-2.5-4V3M7 14h10",
  egg: "M12 3c-3.5 0-6.5 5-6.5 10a6.5 6.5 0 0 0 13 0c0-5-3-10-6.5-10z",
  snowflake: "M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5",
  "ice-cream": "M7 11a5 5 0 1 1 10 0M5.5 11h13L12 21.5z",
  jar: "M8 3h8v4H8zM8 7c-1.5.8-2 1.8-2 3.2V19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-8.8c0-1.4-.5-2.4-2-3.2M6 12h12M6 17h12",
  can: "M5 6c0-1.7 3-3 7-3s7 1.3 7 3-3 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 14c1.5 1.3 4 2 7 2s5.5-.7 7-2",
  shaker: "M8 9h8l1.5 12h-11zM8 9c0-3.7 1.5-6 4-6s4 2.3 4 6M12 6v.01M10 15h4",
  pot: "M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM2.5 13H5M19 13h2.5M4 7h16M12 7V4",
  cookie: "M12 3a9 9 0 1 0 9 9 4 4 0 0 1-4.5-4.5A4 4 0 0 1 12 3zM8.5 10v.01M9 15v.01M14.5 15.5v.01M13 11v.01",
  candy: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM8.5 10 3.5 7v10l5-3M15.5 10l5-3v10l-5-3",
  glass: "M5 8h14M6.2 8l1.3 13h9l1.3-13M12 8l1.2-5H17M7 14h10",
  coffee: "M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3v2.5M12.5 3v2.5",
  wine: "M7 3h10l-.6 5a4.4 4.4 0 0 1-8.8 0zM12 12.5V21M8 21h8",
  spray: "M10 9V7H7V3h7.5C16.5 3 18 4.5 18 6.5M14 7v2M10 9h4c2 1.3 3 3 3 5v7H7v-7c0-2 1-3.7 3-5zM3.5 3v.01M3.5 7v.01",
  soap: "M7 12a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v9H7zM12 10V4M16 4H9.5A2.5 2.5 0 0 0 7 6.5M7 15h10",
  bulb: "M9 17.5c0-2-3-3.5-3-7.5a6 6 0 0 1 12 0c0 4-3 5.5-3 7.5zM10 21h4",
  "baby-bottle":
    "M9.5 8V5.5a2.5 2.5 0 0 1 5 0V8M7 8h10v3H7zM8 11v8a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-8M13 14.5h3M13 17.5h3",
  paw: "M12 12c-2.5 0-5 2.7-5 5.3C7 19 8 20 9.5 20c1 0 1.5-.5 2.5-.5s1.5.5 2.5.5c1.5 0 2.5-1 2.5-2.7 0-2.6-2.5-5.3-5-5.3zM4.5 10.5v1.5M9 5v2M15 5v2M19.5 10.5v1.5",
  pill: "M5 19a4.95 4.95 0 0 1 0-7l7-7a4.95 4.95 0 0 1 7 7l-7 7a4.95 4.95 0 0 1-7 0zM8.5 8.5l7 7",
  shirt: "M9 4 3.5 6.5 5 11l2.5-.7V20h9v-9.7L19 11l1.5-4.5L15 4c-.5 1.5-1.5 2.3-3 2.3S9.5 5.5 9 4z",
  pencil: "M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5",
  flower:
    "M12 13c-3 0-5-2-5-5V3.5l2.5 2L12 3l2.5 2.5 2.5-2V8c0 3-2 5-5 5zM12 13v8M12 21c-3.5 0-5.5-1.7-6-5 3.5 0 5.5 1.7 6 5z",
  box: "M4 8l8-4.5L20 8v8.5L12 21l-8-4.5zM4 8l8 4.5L20 8M12 12.5V21",
  basket: "M3.5 10h17L19 20H5zM7.5 10l3.5-6M16.5 10 13 4M9.5 13.5v3M14.5 13.5v3",
  heart: "M12 20S4 15 4 9.5A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.5C20 15 12 20 12 20z",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z",
};
const names = (): Record<string, string> => ({
  apple: t("icon/Apple"),
  carrot: t("icon/Carrot"),
  leaf: t("icon/Leaf"),
  bread: t("icon/Bread"),
  wheat: t("icon/Wheat"),
  fish: t("icon/Fish"),
  drumstick: t("icon/Drumstick"),
  cheese: t("icon/Cheese"),
  milk: t("icon/Milk"),
  egg: t("icon/Egg"),
  snowflake: t("icon/Snowflake"),
  "ice-cream": t("icon/Ice cream"),
  jar: t("icon/Jar"),
  can: t("icon/Can"),
  shaker: t("icon/Shaker"),
  pot: t("icon/Pot"),
  cookie: t("icon/Cookie"),
  candy: t("icon/Candy"),
  glass: t("icon/Glass"),
  coffee: t("icon/Coffee"),
  wine: t("icon/Wine"),
  spray: t("icon/Spray bottle"),
  soap: t("icon/Soap"),
  bulb: t("icon/Light bulb"),
  "baby-bottle": t("icon/Baby bottle"),
  paw: t("icon/Paw"),
  pill: t("icon/Pill"),
  shirt: t("icon/Shirt"),
  pencil: t("icon/Pencil"),
  flower: t("icon/Flower"),
  box: t("icon/Box"),
  basket: t("icon/Basket"),
  heart: t("icon/Heart"),
  star: t("icon/Star"),
});
/** By the sections a household starts with (DEFAULT_SECTIONS in shared/sections.ts). */
const USUAL: Record<string, string> = {
  Produce: "apple",
  Bakery: "bread",
  "Meat & Seafood": "fish",
  Deli: "cheese",
  "Dairy & Eggs": "milk",
  Frozen: "snowflake",
  Pantry: "jar",
  Snacks: "cookie",
  Drinks: "glass",
  Household: "spray",
  "Personal Care": "soap",
  Baby: "baby-bottle",
  Pets: "paw",
  Other: "basket",
};
const own = (of: Record<string, string>, k: string) => (Object.hasOwn(of, k) ? of[k] : undefined);

type Named = Pick<Section, "name" | "icon">;
/**
 * The one the household picked, if this version has it. A section it named gets the one its name fits, as an item would:
 * Cheese has Dairy & Eggs'.
 */
const iconOf = ({ name, icon = "" }: Named) =>
  own(DRAWN, icon) ? icon : (own(USUAL, name) ?? own(USUAL, guessSection(name)) ?? USUAL.Other!);

const Drawn = ({ icon, size }: { icon: string; size: number }) => (
  <Svg size={size}>
    <path d={DRAWN[icon]} />
  </Svg>
);
export const SectionIcon = ({ of }: { of: Named }) => (
  <span className="sec-icon">
    <Drawn icon={iconOf(of)} size={16} />
  </span>
);

/** Beside a section's name in the aisle order: a tap opens the sheet. */
export const SectionIconButton = ({ of, onClick }: { of: Named; onClick: () => void }) => (
  <button
    className="icon-choice"
    aria-label={t("Icon for {section}", { section: sectionName(of.name) })}
    onClick={onClick}
  >
    <Drawn icon={iconOf(of)} size={20} />
  </button>
);

export function IconSheet({ of, onClose }: { of: Section; onClose: () => void }) {
  const now = iconOf(of);
  return (
    <Sheet title={t("Icon for {section}", { section: sectionName(of.name) })} onClose={onClose}>
      <div className="icon-choices">
        {Object.entries(names()).map(([icon, name]) => (
          <button
            key={icon}
            className="icon-choice"
            aria-label={name}
            title={name}
            aria-pressed={icon === now}
            onClick={() => {
              if (icon !== now) S.setSectionIcon(of.uid, icon);
              onClose();
            }}
          >
            <Drawn icon={icon} size={24} />
            {icon === now && (
              <span className="icon-chosen">
                <CheckIcon size={12} />
              </span>
            )}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
