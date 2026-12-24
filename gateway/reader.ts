// A reader: the process that opens what people send (receipt photos, screenshots, files, pasted text, recipe pages),
// one job at a time, so a big or broken file never holds up the gateway, which carries every phone's connection
// (DESIGN.md, Receipts). Started by queue.ts with no database token, and with Node's permission mode: it can
// read this project's code and no other file, and write none. What a job needs from the household comes with it. It
// keeps nothing.
import { readNames, readPhotoRows, readReceiptPhoto, type HouseholdNames } from "./receipts.ts";
import { readFile, readLink, readScreenshot } from "./imports.ts";
import { IMPORT_BASE } from "./settings.ts";

export type Task =
  | { kind: "receipt"; image: Uint8Array; household: HouseholdNames }
  /** Only what is printed: the phone knows what its household calls things (docs/ENCRYPTION.md). */
  | { kind: "rows"; image: Uint8Array; household: HouseholdNames }
  | { kind: "names"; lines: { text: string; code: string }[]; household: HouseholdNames }
  | { kind: "picture"; image: Uint8Array }
  | { kind: "file"; body: Uint8Array; name: string }
  | { kind: "link"; url: string };
/**
 * The answer as JSON text, which the gateway passes on without reading it again; log says how it went, never what was
 * read.
 */
export type Answer =
  | { /** What is read so far, as JSON text: more is coming. */ part: string }
  | { ok: true; json: string; log?: string }
  | { ok: false; slow: boolean; log: string };

// Tests send recipe-link requests elsewhere.
const standIn = async (u: string) => {
  const r = await fetch(`${IMPORT_BASE}?u=${encodeURIComponent(u)}`);
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
};

async function work(t: Task, onPart: (json: string) => void): Promise<Answer> {
  if (t.kind === "receipt") {
    const { receipt, how } = await readReceiptPhoto(t.image, t.household, r => onPart(JSON.stringify(r)));
    return { ok: true, json: JSON.stringify(receipt), log: how };
  }
  if (t.kind === "rows") {
    const { read, how } = await readPhotoRows(t.image, t.household);
    if (!read) throw new Error(how);
    return { ok: true, json: JSON.stringify(read), log: how };
  }
  if (t.kind === "names") {
    const { names, how } = await readNames(t.lines, t.household, n => onPart(JSON.stringify({ names: n })));
    return { ok: true, json: JSON.stringify({ names }), log: how };
  }
  if (t.kind === "picture") return { ok: true, json: JSON.stringify(await readScreenshot(t.image)) };
  if (t.kind === "link")
    return { ok: true, json: JSON.stringify(await readLink(t.url, IMPORT_BASE ? standIn : undefined)) };
  return { ok: true, json: JSON.stringify(readFile(Buffer.from(t.body), t.name)) };
}

process.on("message", (t: Task) => {
  work(t, part => process.send!({ part } satisfies Answer))
    .catch((e: unknown): Answer => ({
      ok: false,
      slow: e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"),
      log: e instanceof Error ? e.message : String(e),
    }))
    .then(a => process.send!(a));
});
process.on("disconnect", () => process.exit(0)); // the gateway is gone
