// Reading what people import, and pictures the server reads. Nothing is saved by reading.
import { signedIn } from "./base.ts";
import { spokenHere } from "../../../shared/letters.ts";
import { speech } from "../../../shared/speech.ts";
import type { ToRead } from "../import.worker.ts";
import { t } from "../words.ts";
import { heard } from "../heard.ts";

/**
 * A photo made small enough to send quickly and still sharp enough to read: at most 2000 pixels on its long side, JPEG.
 */
export async function shrink(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return await new Promise((resolve, reject) =>
    c.toBlob(b => (b ? resolve(b) : reject(new Error("no picture"))), "image/jpeg", 0.85),
  );
}

/** How long a picture or file has been read, and how many are read before it on the server. */
export type Wait = { seconds: number; ahead: number };

/**
 * Wait for a job on the server: asked about often at first, then every three seconds. Six minutes of reading at most;
 * waiting in line does not count toward it. Cancelled here is cancelled there.
 */
async function waitForJob(
  path: string,
  auth: Record<string, string>,
  onWait?: (w: Wait) => void,
  signal?: AbortSignal,
): Promise<{ done?: any; error?: string; cancelled?: boolean }> {
  const began = Date.now();
  let reading = began,
    missed = 0;
  while (Date.now() - reading < 6 * 60_000 && Date.now() - began < 30 * 60_000) {
    const waited = Date.now() - began;
    await new Promise<void>(res => {
      const late = setTimeout(res, waited < 2000 ? 400 : waited < 15_000 ? 1000 : 3000);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(late);
          res();
        },
        { once: true },
      );
    });
    if (signal?.aborted) {
      void fetch(path, { method: "DELETE", headers: auth, keepalive: true }).catch(() => {});
      return { cancelled: true };
    }
    const c = await fetch(path, { headers: auth })
      .then(x => x.json())
      .catch(() => null);
    if (!c) {
      if (++missed > 40) return { error: t("No connection.") };
      continue;
    } // signal comes and goes
    missed = 0;
    if (c.state === "done") return { done: c.result };
    if (c.error) return { error: heard(c.error) };
    if (c.state === "waiting") reading = Date.now();
    onWait?.({ seconds: Math.round((Date.now() - began) / 1000), ahead: c.ahead ?? 0 });
  }
  void fetch(path, { method: "DELETE", headers: auth }).catch(() => {});
  return { error: t("The request timed out. Try again.") };
}

/** A recipe as an import reads it, before it is saved. */
export type ImportedRecipe = {
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
};

export type Imported = {
  items: { text: string; done: boolean }[];
  recipes: ImportedRecipe[];
  note?: string;
  skipped?: number;
  left?: number;
  cut?: string[];
};

/** Pasted text or a file, read here (import.worker.ts). A minute at most: a broken file must not go on for ever. */
function readHere(
  what: ToRead,
  signal?: AbortSignal,
): Promise<{ result?: Imported; error?: string; cancelled?: boolean }> {
  const reader = new Worker(new URL("../import.worker.ts", import.meta.url), { type: "module" });
  return new Promise<{ result?: Imported; error?: string; cancelled?: boolean }>(done => {
    const late = setTimeout(() => done({ error: t("Reading the file took too long. Try again.") }), 60_000);
    reader.onmessage = e => {
      clearTimeout(late);
      done(e.data);
    };
    reader.onerror = () => done({ error: t("Couldn't read that file.") });
    signal?.addEventListener("abort", () => done({ cancelled: true }));
    reader.postMessage({ ...what, speech, language: spokenHere() }, "file" in what ? [what.file] : []);
  }).finally(() => reader.terminate());
}

/** A picture goes to the server's model; anything else is read on the phone. */
export const isPicture = (f: Blob) => /^image\//.test(f.type);

/**
 * Read an import: pasted text or a file on this phone, a recipe link through the server, which fetches its page. A
 * picture (a screenshot or photo) is shrunk here and read by the server's model, which takes a minute; onWait counts
 * the seconds. Nothing is saved by reading.
 */
export async function readImport(
  kind: "text" | "link" | "file",
  body: string | Blob,
  name = "",
  onWait?: (w: Wait) => void,
  signal?: AbortSignal,
): Promise<{ result?: Imported; error?: string; cancelled?: boolean }> {
  if (typeof body === "string" && kind === "text")
    return body.length > 5_000_000
      ? { error: t("Text too long. Import it as a file instead.") }
      : readHere({ text: body }, signal);
  if (body instanceof Blob && !isPicture(body))
    return body.size > 60 * 1024 * 1024
      ? { error: t("File too large. The maximum size is 60 MB.") }
      : readHere({ file: await body.arrayBuffer(), name }, signal);
  const auth = signedIn();
  try {
    const picture = body instanceof Blob;
    const send = picture ? await shrink(body as Blob) : body;
    const r = await fetch(`/api/import?type=${kind}`, { method: "POST", headers: auth, body: send, signal });
    const start = await r.json().catch(() => ({}));
    if (r.status === 200) return { result: start };
    if (r.status !== 202 || !start.job) return { error: start.error ? heard(start.error) : t("Couldn't send it.") };
    const { done, ...end } = await waitForJob(`/api/import/${start.job}`, auth, onWait, signal);
    return done ? { result: done } : end;
  } catch (e) {
    if (signal?.aborted) return { cancelled: true };
    return { error: t("Couldn't send the file.") };
  }
}
