// What the app does, in short, for a visitor to the first page. The store's description has it at length.
import { has } from "../extras.ts";
import * as S from "../store.ts";

export function Features() {
  return (
    <section className="features" aria-labelledby="features">
      <h2 id="features">Features</h2>
      <ul>
        <li>Share shopping lists with your household. They work offline too.</li>
        <li>Compare prices between stores, and see the cart total while you shop.</li>
        <li>Import recipes from links{has("pictures") && ", pictures"} and most recipe apps.</li>
        <li>Plan meals, and add their ingredients to a shopping list.</li>
        {S.readsReceipts() && <li>Take a photo of a receipt to save the items and prices.</li>}
        <li>Household data is end-to-end encrypted. There are no ads and no tracking.</li>
      </ul>
    </section>
  );
}
