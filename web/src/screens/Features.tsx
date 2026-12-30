// What the app does, in short, for a visitor to the first page. The store's description has it at length.
import { has } from "../extras.ts";
import * as S from "../store.ts";
import { t } from "../words.ts";
import { BookIcon, CalendarIcon, CameraIcon, CartIcon, LockIcon, PeopleIcon } from "./icons.tsx";

export function Features() {
  const all: [typeof BookIcon, string][] = [
    [CalendarIcon, t("Plan meals, and add their ingredients to a shopping list.")],
    [CartIcon, t("Compare prices between stores, and see the cart total while you shop.")],
    [
      BookIcon,
      has("pictures")
        ? t("Import recipes from links, pictures and most recipe apps.")
        : t("Import recipes from links and most recipe apps."),
    ],
    ...(S.readsReceipts()
      ? [[CameraIcon, t("Take a photo of a receipt to save the items and prices.")] as [typeof BookIcon, string]]
      : []),
    [PeopleIcon, t("Share shopping lists with your household. They work offline too.")],
    [LockIcon, t("Household data is end-to-end encrypted. There are no ads and no tracking.")],
  ];
  return (
    <section className="features" aria-labelledby="features">
      <h2 id="features">{t("Features")}</h2>
      <ul>
        {all.map(([Icon, text]) => (
          <li key={text}>
            <Icon size={22} />
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
