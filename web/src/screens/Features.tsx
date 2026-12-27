// What the app does, in short, for a visitor to the first page. The store's description has it at length.
import { has } from "../extras.ts";
import * as S from "../store.ts";
import { t } from "../words.ts";

export function Features() {
  return (
    <section className="features" aria-labelledby="features">
      <h2 id="features">{t("Features")}</h2>
      <ul>
        <li>{t("Share shopping lists with your household. They work offline too.")}</li>
        <li>{t("Compare prices between stores, and see the cart total while you shop.")}</li>
        <li>
          {has("pictures")
            ? t("Import recipes from links, pictures and most recipe apps.")
            : t("Import recipes from links and most recipe apps.")}
        </li>
        <li>{t("Plan meals, and add their ingredients to a shopping list.")}</li>
        {S.readsReceipts() && <li>{t("Take a photo of a receipt to save the items and prices.")}</li>}
        <li>{t("Household data is end-to-end encrypted. There are no ads and no tracking.")}</li>
      </ul>
    </section>
  );
}
