// Reads pasted text and files for Import, away from the screen's own thread (shared/import-read.ts). Nothing of them
// leaves the phone.
import { readFile, readText } from "../../shared/import-read.ts";

onmessage = (e: MessageEvent<{ text: string } | { file: ArrayBuffer; name: string }>) => {
  try {
    postMessage({
      result: "text" in e.data ? readText(e.data.text) : readFile(new Uint8Array(e.data.file), e.data.name),
    });
  } catch {
    postMessage({ error: "Couldn't read that file." });
  }
};
