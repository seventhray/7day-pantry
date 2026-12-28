// The files with which a device reads receipts itself, by the names they have on the server: the program that runs the
// models, of the very version the app was built with, and the models. The app fetches these (web/src/phone-ocr.ts), its
// page names them (web/vite.config.ts), and a server offers the reader only if it has all of them (gateway/extras.ts).
// A device keeps them by name, so a file that changes gets another folder. "find" and the characters are PaddleOCR's
// own, and "read" is theirs trained further on receipt print (scripts/receipt-models.ts).
export const MODEL = { find: "v6s/find.onnx", read: "v6s-r1/read.onnx", chars: "v6s/chars.json" };
export const readerFiles = (ort: string) => [`ort-${ort}.wasm`, ...Object.values(MODEL)];

/**
 * "read" knows Latin letters, Chinese and Japanese. These know another script each, and Latin letters less well:
 * PaddleOCR's PP-OCRv5, as they are, by the script's name in ISO 15924. The one for Malayalam is our own: "read" with
 * other letters, trained on made-up receipt lines. A device gets the one of its languages, and each receipt is read by
 * the one that suits it (web/src/ocr.worker.ts). There is none for the other scripts.
 */
export const SCRIPTS = {
  Arab: "arabic",
  Cyrl: "cyrillic",
  Deva: "devanagari",
  Grek: "el",
  Kore: "korean",
  Mlym: "ml",
  Taml: "ta",
  Telu: "te",
  Thai: "th",
} as const;
export type Script = keyof typeof SCRIPTS;
export const scriptFiles = (s: Script) => {
  const name = s === "Mlym" ? "ml-r1/read" : `v5/${SCRIPTS[s]}`;
  return { read: `${name}.onnx`, chars: `${name}.json` };
};
/** How many megabytes there are to download, with the reader of a script or without. */
export const megabytes = (s: Script | null) =>
  45 + (s ? (({ Kore: 14, Mlym: 12 } as Partial<Record<Script, number>>)[s] ?? 8) : 0);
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
/**
 * The script a photo sent to the server may be in, as the app says it, "" for none. An app from before it said so sends
 * only its languages: "uk-UA,uk;q=0.9".
 */
export function scriptAsked(said: unknown, languages = ""): Script | null {
  if (typeof said === "string") return Object.hasOwn(SCRIPTS, said) ? (said as Script) : null;
  return scriptFor(languages.split(",", 10).map(l => l.split(";")[0]!.trim()));
}
