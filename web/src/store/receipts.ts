// Paper receipts, from the photo to the changes a person confirms.
import { newId } from "./base.ts";
import { scans } from "./scans.ts";
import { queue, together } from "./outbox.ts";
import { shrink } from "./imports.ts";
import { t } from "../words.ts";

/** Start one from a photo. Its id, or why the photo can't be used. */
export async function scanReceipt(file: Blob, listUid: string): Promise<{ id?: string; error?: string }> {
  try {
    const id = newId();
    const photo = await shrink(file);
    await scans.add(id, listUid, await photo.arrayBuffer());
    return { id };
  } catch {
    return { error: t("Couldn't open the photo.") };
  }
}

export const keepReview = scans.review;
export const dropScan = (id: string) => scans.drop(id);

/** Let the server read this photo: the phone couldn't. Asked each time. */
export const sendScan = (id: string) => scans.allow(id);

export const readScanAgain = (id: string) => scans.retry(id);

/** A receipt confirmed: apply makes its changes. It stays on the phone until the server has all of them. */
export const confirmScan = (id: string, print: string, apply: () => void) =>
  scans.confirm(
    id,
    together(() => {
      apply();
      if (print) queue("noteReceipt", { print });
    }),
  );

/** Send what the server refused of a receipt once more. */
export function retryScan(id: string) {
  const ops =
    scans
      .all()
      .find(s => s.id === id)
      ?.refused?.map(x => x.op) ?? [];
  if (ops.length)
    scans.confirm(
      id,
      together(() => {
        for (const {
          reducer,
          args: { changeId: _c, clientAt: _t, ...args },
        } of ops)
          queue(reducer, args);
      }),
    );
}
