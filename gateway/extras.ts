// The extras: what a server has only when it is set up for it (settings.ts).
import fs from "node:fs";
import path from "node:path";
import { ANDROID_TEST, SEARXNG, LLM, OCR, MODELS } from "./settings.ts";

export const has = {
  search: !!SEARXNG,
  pictures: !!LLM,
  names: !!LLM,
  receipts: !!(OCR || LLM),
  android: ANDROID_TEST,
  reader:
    ["v6s/find.onnx", "v6s/read.onnx", "v6s/chars.json"].every(f => fs.existsSync(path.join(MODELS, f))) &&
    fs.readdirSync(MODELS).some(f => /^ort-.*\.wasm$/.test(f)),
};

/** Those this server doesn't have. The app's page names them, and the app doesn't show them (web/src/extras.ts). */
export const WITHOUT = Object.entries(has)
  .filter(([, there]) => !there)
  .map(([what]) => what)
  .join(" ");

export const NOT_HERE = { error: "Not available on this server." };
