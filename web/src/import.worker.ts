// Reads pasted text and files for Import, away from the screen's own thread (shared/import-read.ts). Nothing of them
// leaves the phone.
import { readFile, readText } from "../../shared/import-read.ts";
import { speak, type Speech } from "../../shared/speech.ts";

export type ToRead = { text: string } | { file: ArrayBuffer; name: string };
onmessage = (e: MessageEvent<ToRead & { speech: Speech | null; language: string }>) => {
  speak(e.data.speech, e.data.language);
  try {
    postMessage({
      result:
        "text" in e.data
          ? readText(e.data.text)
          : readFile(new Uint8Array(e.data.file), e.data.name, navigator.languages),
    });
  } catch {
    postMessage({ error: "Couldn't read that file." });
  }
};
