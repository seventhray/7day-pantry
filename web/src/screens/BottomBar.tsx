// The tabs at the bottom.
import * as S from "../store.ts";
import { ListIcon, CartIcon, CalendarIcon, BookIcon, MenuIcon } from "./icons.tsx";
import { t } from "../words.ts";

export type SheetName =
  | "settings"
  | "incoming"
  | "past"
  | "feedback"
  | "recovery"
  | "checkout"
  | "menu"
  | "household"
  | "lists"
  | "store"
  | "receipt"
  | "phone"
  | "access"
  | "help"
  | "tour"
  | "tabsnews"
  | "about"
  | "picklist"
  | "editlists"
  | "newlist"
  | "view"
  | "recipes"
  | "import"
  | "importrecipes"
  | "add";

// ---- bottom bar, shopping trips

/**
 * The tabs at the bottom: List and Shop are views of the list on screen; Meals and Recipes are their own screens; More
 * opens the menu.
 */
export function BottomBar({
  tab,
  sheet,
  onSheet,
}: {
  tab: S.Tab;
  sheet: string | null;
  onSheet: (s: SheetName | null) => void;
}) {
  const more =
    !!sheet &&
    ["menu", "settings", "lists", "household", "phone", "access", "help", "feedback", "about"].includes(sheet);
  const go = (t: S.Tab) => () => {
    onSheet(null);
    S.setTab(t);
    scrollTo(0, 0);
  };
  const tabs: [string, string, React.ReactNode, () => void, boolean][] = [
    // the list to plan with ("List" renamed)
    ["list", S.oneTab() ? t("Lists") : t("Plan"), <ListIcon />, go("list"), !more && tab === "list"],
    ...(S.oneTab()
      ? []
      : [
          ["shop", t("Shop"), <CartIcon />, go("shop"), !more && tab === "shop"] as [
            string,
            string,
            React.ReactNode,
            () => void,
            boolean,
          ],
        ]),
    ["meals", t("Meals"), <CalendarIcon />, go("meals"), !more && tab === "meals"],
    ["recipes", t("Recipes"), <BookIcon />, go("recipes"), !more && tab === "recipes"],
    ["more", t("More"), <MenuIcon />, () => onSheet("menu"), more],
  ];
  return (
    <nav className="bottombar" aria-label={t("Sections")}>
      {tabs.map(([id, label, icon, go, on]) => (
        <button key={id} className={on ? "on" : ""} aria-current={on ? "page" : undefined} onClick={go}>
          {icon}
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
