// The files with which a device reads receipts itself, by the names they have on the server: the program that runs the
// models, of the very version the app was built with, and the models. The app fetches these (web/src/phone-ocr.ts), its
// page names them (web/vite.config.ts), and a server offers the reader only if it has all of them (gateway/extras.ts).
// A device keeps them by name, so a file that changes gets another folder. "find" and the characters are PaddleOCR's
// own, and "read" is theirs trained further on receipt print (scripts/receipt-models.ts).
export const MODEL = { find: "v6s/find.onnx", read: "v6s-r1/read.onnx", chars: "v6s/chars.json" };
export const readerFiles = (ort: string) => [`ort-${ort}.wasm`, ...Object.values(MODEL)];
