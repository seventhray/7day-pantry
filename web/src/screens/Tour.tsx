// A first look around: each tab in turn, opened behind a card that says what it is for.
import { useLayoutEffect, useState } from "react";
import { DEMO } from "../demo-apart.ts";
import { has } from "../extras.ts";
import * as S from "../store.ts";
import { figures } from "../locale.ts";
import { Sheet } from "./Sheet.tsx";
import { t, together } from "../words.ts";

/** A tab, or More, which is lit without its menu. */
export type Stop = S.Tab | "more";
type Step = { tab: Stop; title: string; says: string };

const receipt = () =>
  t(
    "After you're done shopping, scan your receipt to match what you paid to what you bought and help with future planning.",
  );
const steps = (): Step[] => [
  {
    tab: "list",
    title: t("Welcome to 7day Pantry"),
    says: t("Navigate with the tabs at the bottom. We'll explain what each one is for."),
  },
  {
    tab: "list",
    title: S.oneTab() ? t("Lists") : t("Plan"),
    says: together(
      t(
        "Type an item to add it to your shopping list. You can edit the details afterward by tapping it. Switch between multiple lists and stores to get specific.",
      ),
      S.oneTab() && t("Tap the circle next to an item to mark it as in your cart."),
      S.oneTab() && S.readsReceipts() && receipt(),
    ),
  },
  ...(S.oneTab()
    ? []
    : [
        {
          tab: "shop" as const,
          title: t("Shop"),
          says: together(
            t("Use this tab for distraction-free shopping in-store. Tap or swipe an item to mark it as in your cart."),
            S.readsReceipts() && receipt(),
          ),
        },
      ]),
  {
    tab: "meals",
    title: t("Meals"),
    says: t("Tap Add on a day to plan a meal. Add the ingredients for the week to a list in one step."),
  },
  {
    tab: "recipes",
    title: t("Recipes"),
    says: together(
      has("pictures")
        ? t("Import recipes from links, pictures and most recipe apps.")
        : t("Import recipes from links and most recipe apps."),
      t("Open a recipe to cook from it, plan it or add its ingredients to a list."),
    ),
  },
  {
    tab: "more",
    title: t("More"),
    says: t(
      "Invite people and add your other devices under Household. Choose your stores and their aisle order under Stores.",
    ),
  },
];

/** The demo starts anew with each visit. In another language it is the same visit (words.ts). */
export const tourSeen = () => S.hintSeen("tour") || (DEMO && new URLSearchParams(location.search).has("toured"));

/** onTab: the tab to show behind the card. It is only shown: the tab picked, and what Back leads to, stay as they were. */
export function Tour({ onTab, onClose }: { onTab: (tab: Stop) => void; onClose: () => void }) {
  const [at, setAt] = useState(0),
    all = steps(),
    { title, says } = all[at]!,
    last = at === all.length - 1;
  const go = (to: number) => {
    setAt(to);
    onTab(all[to]!.tab);
    scrollTo(0, 0);
  };
  // Also for a start on another tab
  useLayoutEffect(() => onTab(all[0]!.tab), []);
  return (
    <Sheet title={title} onClose={onClose} close={t("Skip")}>
      <p className="tour" aria-live="polite">
        {says}
      </p>
      <div className="tour-steps">
        {at > 0 ? (
          <>
            <button className="plain" onClick={() => go(at - 1)}>
              {t("Back")}
            </button>
            <span className="muted">{t("{n} of {all}", { n: figures(at), all: figures(all.length - 1) })}</span>
          </>
        ) : (
          <span />
        )}
        <button className="primary" onClick={() => (last ? onClose() : go(at + 1))}>
          {at === 0 ? t("Show me") : last ? t("Done") : t("Next")}
        </button>
      </div>
    </Sheet>
  );
}
