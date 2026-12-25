// What the words of a receipt stand for, by the products they may be (shared/product-match.ts), away from the screen's own
// thread. The list of products is on the device by now (store/library.ts); it takes some 60 MB of memory while it is used.
import { inflateSync } from "fflate";
import { matcher, productReader, unpackProducts } from "../../shared/product-match.ts";
import { reader, unpack, type Meant, type Reader } from "../../shared/product-words.ts";

export type Ask = { /** The words that come with the app. */ library: ArrayBuffer; products: ArrayBuffer };
const open = (file: ArrayBuffer) => inflateSync(new Uint8Array(file));
let ready: Reader | null = null;
self.onmessage = (e: MessageEvent<{ files?: Ask; lines: string[] }>) => {
  const { files, lines } = e.data;
  if (files) {
    const words = unpack(open(files.library));
    ready = productReader(matcher(unpackProducts(open(files.products)), words), reader(words));
  }
  const meant: Record<string, Meant[]> = Object.fromEntries(lines.map(l => [l, ready!.read(l)]));
  postMessage(meant);
};
