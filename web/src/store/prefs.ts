// Choices of this device, and hints it has shown.
import { bump } from "./base.ts";

/** How this phone orders the store chips and pickers: the household's order, or most used first. */
export function storeSort(): "ours" | "used" {
  try {
    return localStorage.getItem("list.storeSort") === "used" ? "used" : "ours";
  } catch {
    return "ours";
  }
}

export function setStoreSort(v: "ours" | "used") {
  try {
    localStorage.setItem("list.storeSort", v);
  } catch {
    /* private mode */
  }
  bump();
}

/** How this phone groups All stores: by section, or by each item's store. */
export function groupBy(): "section" | "store" {
  try {
    return localStorage.getItem("list.groupBy") === "store" ? "store" : "section";
  } catch {
    return "section";
  }
}

export function setGroupBy(v: "section" | "store") {
  try {
    localStorage.setItem("list.groupBy", v);
  } catch {
    /* private mode */
  }
  bump();
}

/** How rows compare prices: the lowest price, or the best value per ounce or item. Kept on this phone. */
export function priceMode(): "lowest" | "value" {
  try {
    return localStorage.getItem("list.priceMode") === "value" ? "value" : "lowest";
  } catch {
    return "lowest";
  }
}

export function setPriceMode(mode: "lowest" | "value") {
  try {
    localStorage.setItem("list.priceMode", mode);
  } catch {
    /* private mode */
  }
  bump();
}

export function hintSeen(name: string) {
  try {
    return localStorage.getItem(`list.hint.${name}`) === "1";
  } catch {
    return true;
  }
}

/** For the next start: nothing on the screen changes now. */
export function noteHint(name: string) {
  try {
    localStorage.setItem(`list.hint.${name}`, "1");
  } catch {
    /* private mode */
  }
}

export function seeHint(name: string) {
  try {
    localStorage.setItem(`list.hint.${name}`, "1");
  } catch {
    /* private mode */
  }
  bump();
}
