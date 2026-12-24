// What every part of the gateway uses: reading a request, answering it, who is asking.
import type { IncomingMessage, ServerResponse } from "node:http";
import { isPrivate } from "./imports.ts";
import { IP_HEADER, SITE, SITE_REDIRECT, SITE_ALSO } from "./settings.ts";

export type Times = Map<string, number[]>; // who -> when, for the limits

export const why = (e: unknown) => (e instanceof Error ? e.message : e);

/** The limits count by the minute. */
export const WINDOW_MS = 60_000;

/**
 * Who is asking, as far as limits go: an address, and for IPv6 the first 64 bits, as one home or phone has all that
 * begin with those. A proxy says it in a header of its own (LIST_IP_HEADER); without one it is the connection's. null:
 * no limits, for this computer, the home network, and what came past the proxy.
 */
export function visitor(req: IncomingMessage): string | null {
  // The nearest proxy adds its word last: what is before it may be the visitor's own invention.
  const from = IP_HEADER
    ? String(req.headers[IP_HEADER] ?? "")
        .split(",")
        .at(-1)!
        .trim()
    : (req.socket.remoteAddress ?? "").replace(/^::ffff:/i, "");
  if (!from || (!IP_HEADER && isPrivate(from))) return null;
  const ip = from;
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::"),
    a = head.split(":").filter(Boolean),
    b = (tail ?? "").split(":").filter(Boolean);
  return [...a, ...Array(Math.max(0, tail === undefined ? 0 : 8 - a.length - b.length)).fill("0"), ...b]
    .slice(0, 4)
    .map(x => x.replace(/^0+(?=.)/, ""))
    .join(":");
}

/** A map holds its keys in the order they came: the first ones go until max are left. */
export function dropOldest(m: Map<string, unknown>, max: number) {
  for (const k of m.keys()) {
    if (m.size <= max) break;
    m.delete(k);
  }
}

// The app's address, and the names that lead there (LIST_SITE, LIST_SITE_REDIRECT). A phone's household key belongs to
// the address it was made at, so the app runs at one: the others only point to it. An address from before serves the
// app until everyone has moved (LIST_SITE_ALSO).
/**
 * Where a request should go instead: from another of the names to the app's, and from plain http to https. '' if it is
 * right here.
 */
function elsewhere(host = "", proto = "", url = "/"): string {
  const h = host.toLowerCase().replace(/:\d+$/, ""),
    other = !!SITE && SITE_REDIRECT.includes(h);
  // on this computer, and in tests, it is none of them
  if (!other && (proto !== "http" || !h || ![SITE, ...SITE_ALSO].includes(h))) return "";
  return `https://${other ? SITE : h}${url.startsWith("/") && !url.startsWith("//") ? url : "/"}`;
}

export const sentTo = (req: IncomingMessage) =>
  elsewhere(req.headers.host, String(req.headers["x-forwarded-proto"] ?? ""), req.url);

export const urlOf = (req: IncomingMessage) => new URL(req.url ?? "/", "http://x");

export const pathOf = (req: IncomingMessage) => {
  try {
    return urlOf(req).pathname;
  } catch {
    return null;
  }
};

export const queryOf = (req: IncomingMessage) => urlOf(req).search;

export const deny = (res: ServerResponse, code = 404) => {
  res.writeHead(code, { "content-type": "text/plain" });
  res.end(code === 404 ? "Not found" : "No");
};

/** An answer that is JSON text already. */
export const raw = (res: ServerResponse, text: string) => {
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(text);
};

export const json = (res: ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

const UPLOAD_MS = 90_000;

export async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers["content-length"] ?? 0) > max) throw new Error("too big");
  // Someone else may be waiting for the place it holds.
  const parts: Buffer[] = [],
    late = setTimeout(() => req.destroy(new Error("too slow")), UPLOAD_MS);
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > max) throw new Error("too big");
      parts.push(chunk);
    }
  } finally {
    clearTimeout(late);
  }
  return Buffer.concat(parts);
}
