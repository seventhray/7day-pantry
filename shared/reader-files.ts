// The files with which a device reads receipts itself, by the names they have on the server: the program that runs the
// models, of the very version the app was built with, and the models. The app fetches these (web/src/phone-ocr.ts), its
// page names them (web/vite.config.ts), and a server offers the reader only if it has all of them (gateway/extras.ts).
export const READER = "v6s";
export const readerFiles = (ort: string) => [
  `ort-${ort}.wasm`,
  `${READER}/find.onnx`,
  `${READER}/read.onnx`,
  `${READER}/chars.json`,
];
