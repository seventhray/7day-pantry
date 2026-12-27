// The files with which a device reads receipts itself, by the names they have on the server: the program that runs the
// models, of the very version the app was built with, and the models. The app fetches these (web/src/phone-ocr.ts), its
// page names them (web/vite.config.ts), and a server offers the reader only if it has all of them (gateway/extras.ts).
// A device keeps them by name, so a file that changes gets another folder. "find" and the characters are PaddleOCR's
// own, and "read" is theirs trained further on receipt print (scripts/receipt-models.ts).
export const MODEL = { find: "v6s/find.onnx", read: "v6s-r1/read.onnx", chars: "v6s/chars.json" };
export const readerFiles = (ort: string) => [`ort-${ort}.wasm`, ...Object.values(MODEL)];

/**
 * "read" knows Latin letters, Chinese and Japanese. These know another script each, and Latin letters less well:
 * PaddleOCR's PP-OCRv5, as they are, by the script's name in ISO 15924. A device gets the one of its languages, and
 * each receipt is read by the one that suits it (web/src/ocr.worker.ts). There is none for the other scripts.
 */
export const SCRIPTS = {
  Arab: "arabic",
  Cyrl: "cyrillic",
  Deva: "devanagari",
  Grek: "el",
  Kore: "korean",
  Taml: "ta",
  Telu: "te",
  Thai: "th",
} as const;
export type Script = keyof typeof SCRIPTS;
export const scriptFiles = (s: Script) => ({ read: `v5/${SCRIPTS[s]}.onnx`, chars: `v5/${SCRIPTS[s]}.json` });
/** The first script of these languages that has a reader of its own. */
export function scriptFor(languages: readonly string[]): Script | null {
  for (const l of languages)
    try {
      const { script } = new Intl.Locale(l).maximize();
      if (script && Object.hasOwn(SCRIPTS, script)) return script as Script;
    } catch {
      /* no language */
    }
  return null;
}
