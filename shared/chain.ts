/**
 * The household's log as one hash, worked out by the server and by every phone (docs/ENCRYPTION.md). Apart from
 * seal.ts, as the server has no use for the rest.
 */
import { sha256 } from "@noble/hashes/sha2.js";

export const V = "7day-pantry/1";
const enc = new TextEncoder();
export const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
/** Texts as one, each with its length before it, so no two lists of texts come out alike. */
export function bound(...texts: (string | number)[]): Uint8Array {
  const parts = texts.map(x => enc.encode(String(x))),
    out = new Uint8Array(parts.reduce((a, p) => a + 4 + p.length, 0));
  let at = 0;
  for (const p of parts) {
    new DataView(out.buffer).setUint32(at, p.length);
    out.set(p, at + 4);
    at += 4 + p.length;
  }
  return out;
}
export const hashOf = (...what: (string | number)[]) => hex(sha256(bound(V, ...what)));
export const FIRST_CHAIN = "";
/** The log so far: the hash before, and all the server says of this change. */
export const chainOf = (
  before: string,
  c: { seq: number; time: number; who: string; epoch: number; id: string; out: string; box: Uint8Array },
) => hashOf("chain", before, c.seq, c.time, c.who, c.epoch, c.id, c.out, hex(sha256(c.box)));
/**
 * What the server says of a change that makes a new key: that it came as one, and who it let go for it. '' for every
 * other change.
 */
export const outOf = (accounts: (string | bigint)[], phones: string[]) =>
  `new key|${accounts.map(String).sort().join()}|${[...phones].sort().join()}`;
/** Which plan a calendar link has, and at which address. */
export const planHash = (token: string, meals: string) => (token ? hashOf("plan", token, meals) : "");
/** What the server keeps of a code's lookup: a copy of the database signs nobody in. */
export const kept = (lookup: string) => hashOf("lookup", lookup);
