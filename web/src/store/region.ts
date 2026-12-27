// The household's currency and measures.
import type { Region } from "../overlay.ts";
import { currencyOfRegion, storeCurrency } from "../../../shared/money.ts";
import { domainOf } from "../../../shared/stores.ts";
import { regionHere } from "../locale.ts";
import { HOME_REGION, app } from "./base.ts";
import { direct, sealedCall } from "./calls.ts";

export const setRegion = (region: Region) =>
  app.keeper ? sealedCall(k => k.tell("setRegion", { ...region }), true) : direct("setRegion", region);

/** What a store's prices are in; without a store, the household's currency. */
export function currencyAt(storeUid = ""): string {
  const st = storeUid ? app.cache.stores.find(s => s.uid === storeUid) : undefined,
    home = (app.cache.region ?? HOME_REGION).currency;
  return st ? storeCurrency(st.currency ?? "", domainOf(st), home) : home;
}

export const region = (): Region => app.cache.region ?? HOME_REGION;

/** What people pay with and measure in where the device is, for a household it starts. */
export function phoneRegion(): Region {
  const code = regionHere();
  return { currency: currencyOfRegion(code) || "USD", measures: ["US", "LR", "MM"].includes(code) ? "us" : "metric" };
}

/** The demo's prices are those of a US store. They are believable in these currencies too, and in no others. */
const LIKE_DOLLARS = new Set(["EUR", "GBP", "CAD", "AUD", "NZD", "CHF"]);
export const demoRegion = (): Region => {
  const here = phoneRegion();
  return LIKE_DOLLARS.has(here.currency) ? here : HOME_REGION;
};
