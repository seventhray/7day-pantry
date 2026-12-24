import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import { deny, dropOldest } from "./http.ts";
import { fetchBytes } from "./imports.ts";
import { THUMB_HTTP } from "./settings.ts";

// Product pictures. The phone never contacts the picture's host: it asks here, and only for a picture this gateway
// itself put in a search answer, proven by a signature made with a key that lives only in this process.
const THUMB_KEY = crypto.randomBytes(32);

const sign = (u: string) => crypto.createHmac("sha256", THUMB_KEY).update(u).digest("base64url");

export function thumbLink(u: string) {
  if (!(u.startsWith("https://") || (THUMB_HTTP && u.startsWith("http://"))) || u.length > 1000) return "";
  return `/api/thumb?u=${encodeURIComponent(u)}&s=${sign(u)}`;
}

const thumbs = new Map<string, { type: string; body: Buffer }>(); // url -> { type, body }, the last 300 pictures

export async function thumb(res: ServerResponse, query: URLSearchParams) {
  const u = query.get("u") ?? "",
    sig = query.get("s") ?? "";
  const want = Buffer.from(sign(u)),
    got = Buffer.from(sig);
  if (!u || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return deny(res);
  let hit = thumbs.get(u);
  if (!hit) {
    try {
      // Public addresses only, each redirect checked, stopped at 512 KB while reading.
      const { type, body } = await fetchBytes(u, {
        timeoutMs: 8000,
        max: 512 * 1024,
        accept: "image/*",
        plain: THUMB_HTTP,
      });
      if (!/^image\/(png|jpeg|webp|gif|avif)/.test(type)) return deny(res);
      hit = { type, body };
      thumbs.set(u, hit);
      dropOldest(thumbs, 300);
    } catch {
      return deny(res);
    }
  }
  res.writeHead(200, {
    "content-type": hit.type,
    "cache-control": "private, max-age=86400",
    "x-content-type-options": "nosniff",
  });
  res.end(hit.body);
}
