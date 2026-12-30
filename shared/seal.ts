/**
 * Locking what a household writes, so only its phones can read it (docs/ENCRYPTION.md, "Keys"). Every primitive comes
 * from the noble libraries; what is decided here is what goes in and what is bound to it.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { deflateSync, Inflate } from "fflate";
import { V, bound, hashOf, hex } from "./chain.ts";
import { codeLetters } from "./digits.ts";
export { FIRST_CHAIN, chainOf, hex } from "./chain.ts";

const enc = new TextEncoder(),
  dec = new TextDecoder("utf-8", { fatal: true });
export const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const unhex = (s: string) => {
  if (!/^(?:[0-9a-f]{2})*$/.test(s)) throw new Error("not hex");
  return Uint8Array.from(s.match(/../g) ?? [], x => parseInt(x, 16));
};
/** A key or a hash: 32 bytes in hex. */
export const isKey = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const joined = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const derive = (key: Uint8Array, ...what: (string | number)[]) => hkdf(sha256, key, enc.encode(V), bound(...what), 32);

/**
 * The size a box is made up to (Padmé): at most 12% more, and sizes that say little. Never under 512, so small changes
 * look alike.
 */
export function padded(n: number): number {
  if (n <= 512) return 512;
  const e = Math.floor(Math.log2(n)),
    s = Math.floor(Math.log2(e)) + 1,
    step = 2 ** (e - s);
  return Math.ceil(n / step) * step;
}

function lock(key: Uint8Array, plain: Uint8Array, ad: Uint8Array, nonce = random(24)): Uint8Array {
  const body = new Uint8Array(padded(plain.length + 4));
  new DataView(body.buffer).setUint32(0, plain.length);
  body.set(plain, 4);
  return joined(nonce, xchacha20poly1305(key, nonce, ad).encrypt(body));
}
function unlock(key: Uint8Array, box: Uint8Array, ad: Uint8Array): Uint8Array {
  if (box.length < 24 + 16 + 4) throw new Error("not a box");
  const body = xchacha20poly1305(key, box.subarray(0, 24), ad).decrypt(box.subarray(24)),
    n = new DataView(body.buffer, body.byteOffset).getUint32(0);
  if (n > body.length - 4) throw new Error("not a box");
  return body.subarray(4, 4 + n);
}
const pack = (v: unknown) => deflateSync(enc.encode(JSON.stringify(v)), { level: 6 });
const MOST = 48 * 1024 * 1024; // what one box may hold once unpacked
function unpack(b: Uint8Array): unknown {
  // In bites, so a box made to swell is given up on before it fills the phone's memory.
  const parts: Uint8Array[] = [];
  let size = 0;
  const inf = new Inflate(c => {
    if ((size += c.length) > MOST) throw new Error("too big");
    parts.push(c);
  });
  for (let i = 0; i < b.length; i += 16384) inf.push(b.subarray(i, i + 16384), i + 16384 >= b.length);
  return JSON.parse(dec.decode(joined(...parts)));
}

// ---- the household's keys

/**
 * One key vouching for the next: signed with a key made from the epoch before, which only those who were in the
 * household then have. So a phone that was away knows a new key for the household's own, whoever hands it over. pub:
 * what the next link is checked with. base: the snapshot that was there when the key changed (snapshotName), which was
 * locked with the old key and is good all the same.
 */
export type Link = { from: number; epoch: number; mark: string; pub: string; base: string; sig: string };
/** The keys a household still needs, by epoch. The newest locks; the others open what was locked before. */
export type Ring = { home: string; epoch: number; keys: Record<number, string>; links: Link[] };
export const newRing = (): Ring => ({ home: hex(random(16)), epoch: 1, keys: { 1: hex(random(32)) }, links: [] });
/** A phone away for more changes of the key than this joins again. */
const LINKS = 100;
/** With a new key, vouched for by the one before. */
export function nextRing(r: Ring, base = "", epoch = r.epoch + 1): Ring {
  const next: Ring = { home: r.home, epoch, keys: { ...r.keys, [epoch]: hex(random(32)) }, links: r.links },
    l = { from: r.epoch, epoch, mark: markOf(next), pub: linkPair(next).pub, base };
  return { ...next, links: [...r.links, { ...l, sig: sign(linkPair(r), ...linkWords(r.home, l)) }].slice(-LINKS) };
}
const linkWords = (home: string, l: Omit<Link, "sig">) => ["link", home, l.from, l.epoch, l.mark, l.pub, l.base];
export const since = (r: Ring, from: number): Ring => ({
  ...r,
  keys: Object.fromEntries(Object.entries(r.keys).filter(([e]) => Number(e) >= from || Number(e) === r.epoch)),
});
/** A ring as read from a box, checked for its form. Whether it is the household's own is for follow() to say. */
export function asRing(v: unknown): Ring {
  const r = v as Ring,
    epochs = Object.keys(r?.keys ?? {}).map(Number),
    whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 1;
  if (
    !r ||
    !/^[0-9a-f]{32}$/.test(r.home) ||
    !whole(r.epoch) ||
    Math.max(...epochs) !== r.epoch ||
    epochs.some(e => !whole(e) || !isKey(r.keys[e]))
  )
    throw new Error("not a key ring");
  const links = Array.isArray(r.links) ? r.links.slice(-LINKS) : [];
  if (
    links.some(
      l =>
        !whole(l?.from) ||
        !whole(l.epoch) ||
        !isKey(l.mark) ||
        !isKey(l.pub) ||
        typeof l.base !== "string" ||
        typeof l.sig !== "string",
    )
  )
    throw new Error("not a key ring");
  return { home: r.home, epoch: r.epoch, keys: { ...r.keys }, links };
}
/** What a phone or a code holds on to: the newest key it knows for the household's own. */
export type Anchor = { epoch: number; pub: string };
export const anchorOf = (r: Ring): Anchor => ({ epoch: r.epoch, pub: linkPair(r).pub });
/**
 * A ring from the server: only what the household's own keys vouch for, one after the other, from the anchor on. null:
 * it does not follow.
 */
export function follow(from: Anchor, held: Ring | null, box: Ring): Ring | null {
  if (held && held.home !== box.home) return null;
  let { epoch, pub } = from;
  const marks = new Map<number, string>();
  for (const l of box.links)
    if (l.from === epoch && l.epoch > epoch) {
      if (!signed(pub, l.sig, ...linkWords(box.home, l))) return null;
      ({ epoch, pub } = l);
      marks.set(epoch, l.mark);
    }
  if (epoch !== box.epoch || linkPair(box).pub !== pub) return null;
  const keys = { ...held?.keys };
  for (const e of Object.keys(box.keys).map(Number))
    if (marks.get(e) === markOf(box, e) || (e === from.epoch && anchorOf({ ...box, epoch: e }).pub === from.pub))
      keys[e] = box.keys[e]!;
  return { home: box.home, epoch, keys, links: box.links };
}
const keyFor = (r: Ring, epoch: number, use: string) => {
  const k = r.keys[epoch];
  if (!k) throw new Error(`no key for epoch ${epoch}`);
  return derive(unhex(k), use, r.home, epoch);
};
/** A signing pair only those with the epoch's key can make: it vouches for the next one (Link). */
function linkPair(r: Ring, epoch = r.epoch): Pair {
  const secret = keyFor(r, epoch, "link");
  return { priv: hex(secret), pub: hex(ed25519.getPublicKey(secret)) };
}
/** What the log says of an epoch's key, so a phone knows it when it gets it. It gives nothing of the key away. */
export const markOf = (r: Ring, epoch = r.epoch) => {
  const k = r.keys[epoch];
  if (!k) throw new Error(`no key for epoch ${epoch}`);
  return hex(derive(unhex(k), "mark", r.home, epoch));
};

/**
 * Lock something for the household. use and id say what it is and which one: a box moved to another place does not
 * open.
 */
export const sealFor = (r: Ring, use: "change" | "part", id: string, v: unknown): Uint8Array =>
  lock(keyFor(r, r.epoch, use), pack(v), bound(V, use, r.home, r.epoch, id));
/**
 * A piece of a snapshot. Its ID and nonce follow from the key and from all that is in it, so the same piece locked
 * twice is the same box: an upload that broke off goes on where it was. (Another text gives another nonce: they come
 * from a hash of the text under the key.)
 */
export function sealPiece(r: Ring, name: string, text: string): { id: string; box: Uint8Array } {
  const plain = pack(text),
    key = keyFor(r, r.epoch, "part"),
    of = hex(sha256(plain)),
    id = hex(derive(key, "id", name, of)).slice(0, 32);
  return {
    id,
    box: lock(key, plain, bound(V, "part", r.home, r.epoch, id), derive(key, "nonce", name, of).slice(0, 24)),
  };
}
export const openFrom = (r: Ring, use: "change" | "part", id: string, epoch: number, box: Uint8Array): unknown =>
  unpack(unlock(keyFor(r, epoch, use), box, bound(V, use, r.home, epoch, id)));

// ---- a phone's own keys

export type Pair = { pub: string; priv: string };
/** Two pairs: one to lock things to, one to sign with. */
export type Keys = { box: Pair; sign: Pair };
export const keysFrom = (box: Uint8Array, sign: Uint8Array): Keys => ({
  box: { priv: hex(box), pub: hex(x25519.getPublicKey(box)) },
  sign: { priv: hex(sign), pub: hex(ed25519.getPublicKey(sign)) },
});
export const newKeys = (): Keys => keysFrom(random(32), random(32));
export const sign = (by: Pair, ...what: (string | number)[]) => hex(ed25519.sign(bound(V, ...what), unhex(by.priv)));
export function signed(pub: string, sig: string, ...what: (string | number)[]): boolean {
  try {
    return isKey(pub) && /^[0-9a-f]{128}$/.test(sig) && ed25519.verify(unhex(sig), bound(V, ...what), unhex(pub));
  } catch {
    return false;
  }
}

const shared = (priv: Uint8Array, pub: Uint8Array, one: Uint8Array, to: Uint8Array, use: string) =>
  derive(joined(x25519.getSharedSecret(priv, pub), one, to), use);
/** The ring, for one phone or one recovery code. */
export function sealTo(pub: string, use: "phone" | "recovery", r: Ring): Uint8Array {
  const to = unhex(pub),
    one = random(32),
    onePub = x25519.getPublicKey(one);
  return joined(onePub, lock(shared(one, to, onePub, to, use), pack(r), bound(V, use, r.home, r.epoch, pub)));
}
export function openWith(pair: Pair, use: "phone" | "recovery", home: string, epoch: number, box: Uint8Array): Ring {
  const onePub = box.subarray(0, 32),
    r = asRing(
      unpack(
        unlock(
          shared(unhex(pair.priv), onePub, onePub, unhex(pair.pub), use),
          box.subarray(32),
          bound(V, use, home, epoch, pair.pub),
        ),
      ),
    );
  if (r.home !== home || r.epoch !== epoch) throw new Error("another household's keys");
  return r;
}

// ---- codes people carry: invites, recovery, and one of a person's devices letting in another

/** No 0, O, 1, I: 32 letters, 5 random bits each. */
export const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** An invite has 20, and so has the code for another device; a recovery code 24. (Before encryption: 12 and 20.) */
export const INVITE = 20,
  RECOVERY = 24;
type Use = "invite" | "recovery" | "device";
const lengthOf = (use: Use) => (use === "recovery" ? RECOVERY : INVITE);
export const newSecret = (use: Use) => Array.from(random(lengthOf(use)), b => LETTERS[b % 32]).join("");
export const cleanSecret = codeLetters;
export const showSecret = (s: string) => cleanSecret(s).replace(/(.{4})(?=.)/g, "$1-");
export const isSecret = (s: string, use: Use) => {
  const c = cleanSecret(s);
  return c.length === lengthOf(use) && [...c].every(x => LETTERS.includes(x));
};
const secretOf = (code: string, use: Use) => {
  if (!isSecret(code, use)) throw new Error("a bad code");
  return enc.encode(cleanSecret(code));
};
/**
 * The recovery code that a passkey stands for, from the secret it gives (web/src/passkeys.ts). Never to change: whoever
 * has a passkey has no other copy of the code.
 */
export function passkeyCode(secret: Uint8Array): string {
  if (secret.length < 32) throw new Error("a bad secret");
  return [...derive(secret, "passkey", "recovery").subarray(0, RECOVERY)].map(b => LETTERS[b % 32]).join("");
}
/** Whom a passkey is for, to the password manager. It keeps one for each. */
export const passkeyUser = (home: string, account: string): Uint8Array =>
  sha256(bound(V, "passkey", "user", home, account));
/** What the server finds a code by: it says nothing of the rest. */
export const lookupOf = (code: string, use: Use) => hex(derive(secretOf(code, use), use, "lookup"));
/** The keys in a code: one pair to lock to, one to vouch for a new phone with. */
export const codeKeys = (code: string, use: Use): Keys =>
  keysFrom(derive(secretOf(code, use), use, "box"), derive(secretOf(code, use), use, "sign"));
/**
 * What a recovery code holds on to, made with it and never changed: the key there was then. The ring's box is made anew
 * at every change of the key, by phones that have only the code's public half, so it proves nothing by itself.
 */
export const sealAnchor = (code: string, home: string, a: Anchor): Uint8Array =>
  lock(
    derive(secretOf(code, "recovery"), "recovery", "anchor"),
    pack(a),
    bound(V, "anchor", home, lookupOf(code, "recovery")),
  );
export function openAnchor(code: string, home: string, box: Uint8Array): Anchor {
  const a = unpack(
    unlock(
      derive(secretOf(code, "recovery"), "recovery", "anchor"),
      box,
      bound(V, "anchor", home, lookupOf(code, "recovery")),
    ),
  ) as Anchor;
  if (!Number.isInteger(a?.epoch) || !isKey(a.pub)) throw new Error("not an anchor");
  return { epoch: a.epoch, pub: a.pub };
}
/** Which snapshot is meant, down to its last byte: the log it is of, its number, and the box with its list. */
export const snapshotName = (log: string, seq: number, box: Uint8Array) => hashOf("snapshot", log, seq, hashBox(box));
export const hashBox = (box: Uint8Array) => hex(sha256(box));
/**
 * Which recovery code a box is for, to the server, which must not know the code's public half itself: it could make a
 * box for it.
 */
export const halfOf = (pub: string) => hashOf("half", pub);

/**
 * The ring for whoever has the invite, or the code for another device: how far the household was when it was made, and
 * the snapshot there was (snapshotName).
 */
export type Invite = { ring: Ring; seq: number; from: string; home: string; base: string };
export type Lets = "invite" | "device";
export const sealInvite = (code: string, v: Invite, use: Lets = "invite"): Uint8Array =>
  lock(derive(secretOf(code, use), use, "key"), pack(v), bound(V, use, lookupOf(code, use)));
export function openInvite(code: string, box: Uint8Array, use: Lets = "invite"): Invite {
  const v = unpack(unlock(derive(secretOf(code, use), use, "key"), box, bound(V, use, lookupOf(code, use)))) as Invite;
  return {
    ring: asRing(v.ring),
    seq: Number(v.seq) || 0,
    from: String(v.from ?? ""),
    home: String(v.home ?? ""),
    base: String(v.base ?? ""),
  };
}

/** Twelve letters from a hash, 60 bits of it, to compare (Home.check). */
export const checkLetters = (...what: (string | number)[]) => {
  const b = unhex(hashOf("check", ...what));
  return Array.from({ length: 12 }, (_, i) => LETTERS[b[i]! % 32]).join("");
};
