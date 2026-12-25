// The extras: what a server has only when it is set up for it (settings.ts).
import fs from "node:fs";
import path from "node:path";
import { LIBRARIES } from "../shared/product-numbers.ts";
import { ANDROID_TEST, DIST, SEARXNG, LLM, OCR, MODELS, PRODUCTS, UPCITEMDB } from "./settings.ts";

/** The files the app reads receipts with, as its page names them (shared/reader-files.ts): these versions and no other. */
export function hasReader(dist = DIST, models = MODELS) {
  const page = path.join(dist, "index.html"),
    named =
      fs.existsSync(page) && /<meta name="reader-files" content="([^"]+)"/.exec(fs.readFileSync(page, "utf8"))?.[1];
  return !!named && named.split(" ").every(f => fs.existsSync(path.join(models, f)));
}

export const has = {
  search: !!SEARXNG,
  pictures: !!LLM,
  names: !!LLM,
  numbers: LIBRARIES.some(l => fs.existsSync(path.join(PRODUCTS, l))),
  looked: !!UPCITEMDB,
  receipts: !!(OCR || LLM),
  android: ANDROID_TEST,
  reader: hasReader(),
};

/** Those this server doesn't have. The app's page names them, and the app doesn't show them (web/src/extras.ts). */
export const WITHOUT = Object.entries(has)
  .filter(([, there]) => !there)
  .map(([what]) => what)
  .join(" ");

export const NOT_HERE = { error: "Not available on this server." };
