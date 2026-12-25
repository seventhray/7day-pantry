// The extras a server may not have. Its page names the ones that are missing (gateway/extras.ts), so the app knows
// with no signal too, and doesn't show them. A page that names none has them all: the live server's, and the
// development server's.
export type Extra =
  | /** Find a product at a store. */ "search"
  | /** Import a picture of a list or a recipe. */ "pictures"
  | /** Read the lines of a receipt that the device can't. */ "names"
  | /** Products by the number on a receipt. */ "numbers"
  | /** Products by number that the server looked up itself. */ "looked"
  | /** Read a receipt's photo on the server. */ "receipts"
  | /** The models a device needs to read one itself. */ "reader"
  | /** The Android app's closed test. */ "android";
const missing = new Set(
  (typeof document === "undefined"
    ? ""
    : (document.querySelector<HTMLMetaElement>('meta[name="without"]')?.content ?? "")
  ).split(" "),
);
export const has = (what: Extra) => !missing.has(what);
