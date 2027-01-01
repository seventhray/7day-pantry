// What the suites that scan a receipt share.
import type { Page } from "puppeteer-core";

/** The first receipt on a device asks whether its names and prices are shared. No, here. */
export const unshared = async (p: Page, answer = "Don't share") => {
  await p.waitForFunction(
    () =>
      !!document.querySelector("input[aria-label='Receipt photo']") || document.body.innerText.includes("Don't share"),
  );
  await p.evaluate(
    a => [...document.querySelectorAll<HTMLElement>(".sheet button")].find(b => b.textContent === a)?.click(),
    answer,
  );
};
