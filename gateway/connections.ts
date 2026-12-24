// Devices' connections to the database: how many, and what may be said through them.
import http, { type IncomingMessage } from "node:http";
import { Transform, type Duplex } from "node:stream";
import { type Times, visitor, WINDOW_MS, pathOf, sentTo, urlOf, queryOf } from "./http.ts";
import { DB, STDB, LIMIT } from "./settings.ts";

const SUBSCRIBE_PATH = `/v1/database/${DB}/subscribe`;

// New connections per visitor per minute (LIST_LIMIT). A new connection without a saved token is a new identity, so
// this bounds how fast one address can make them and guess join codes.
const recent: Times = new Map();

/**
 * Of those, connections with no saved sign-in, an hour: each makes a new identity, and a device needs one. Many people
 * can share a mobile network's address.
 */
const NEW_AN_HOUR = 40,
  newcomers: Times = new Map();

/** Connections one address, and all together, may hold open. */
const OPEN_EACH = 80,
  OPEN_ALL = 3000,
  open = new Map<string, number>();

let openAll = 0;

export function forwardHeaders(req: IncomingMessage) {
  const h: http.OutgoingHttpHeaders = {};
  for (const k of [
    "authorization",
    "content-type",
    "content-length",
    "sec-websocket-key",
    "sec-websocket-version",
    "sec-websocket-protocol",
    "upgrade",
    "connection",
  ])
    if (req.headers[k]) h[k] = req.headers[k];
  h.host = STDB.host;
  return h;
}

/** How many more connections this visitor may make this minute; -1 for none, null when not through the tunnel. */
export function allow(req: IncomingMessage): number | null {
  const ip = visitor(req);
  if (!ip) return null;
  const now = Date.now(),
    times = (recent.get(ip) ?? []).filter(t => now - t < WINDOW_MS);
  if (times.length >= LIMIT) {
    recent.set(ip, times);
    return -1;
  }
  times.push(now);
  recent.set(ip, times);
  return LIMIT - times.length;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, times] of newcomers) if (!times.some(t => now - t < 3600_000)) newcomers.delete(ip);
  for (const [ip, times] of recent) if (!times.some(t => now - t < WINDOW_MS)) recent.delete(ip);
}, WINDOW_MS).unref();

/**
 * Lets a phone's words to the database through, but for the database's own tables: st_client lists every device that is
 * connected, of every household, to anyone who asks. What a phone sends comes in masked frames (RFC 6455); a name can
 * be cut in two by them, so the end of one is kept. A ping between two pieces is no part of what they say.
 */
const OWN_TABLES =
  /(?<![a-z0-9_])st_(?:client|connection_credentials|table|column|index|constraint|sequence|scheduled|module|var|view|row_level_security|event)/i;

function guard(): Transform {
  let head = Buffer.alloc(0),
    left = 0,
    at = 0,
    mask = Buffer.alloc(4),
    tail = "",
    control = false;
  const read = (chunk: Buffer): boolean => {
    let b = head.length ? Buffer.concat([head, chunk]) : chunk,
      i = 0;
    head = Buffer.alloc(0);
    while (i < b.length) {
      if (!left) {
        const rest = b.length - i,
          short = rest > 1 ? b[i + 1]! & 0x7f : 0,
          size = short === 127 ? 8 : short === 126 ? 2 : 0;
        if (rest < 2 || rest < 6 + size) {
          head = Buffer.from(b.subarray(i));
          return true;
        }
        // a browser masks all it sends, and nothing here is compressed
        if (!(b[i + 1]! & 0x80) || b[i]! & 0x70) return false;
        left = size === 8 ? Number(b.readBigUInt64BE(i + 2)) : size === 2 ? b.readUInt16BE(i + 2) : short;
        control = (b[i]! & 0x0f) >= 8;
        mask = Buffer.from(b.subarray(i + 2 + size, i + 6 + size));
        at = 0;
        i += 6 + size;
        continue;
      }
      const n = Math.min(left, b.length - i);
      if (control) {
        left -= n;
        i += n;
        continue;
      }
      const plain = Buffer.allocUnsafe(n);
      for (let k = 0; k < n; k++) plain[k] = b[i + k]! ^ mask[(at + k) & 3]!;
      const text = tail + plain.toString("latin1");
      if (OWN_TABLES.test(text)) return false;
      tail = text.slice(-40);
      at = (at + n) & 3;
      left -= n;
      i += n;
    }
    return true;
  };
  return new Transform({
    transform(chunk, _enc, done) {
      if (read(chunk)) done(null, chunk);
      else done(new Error("not for phones"));
    },
  });
}

/** A device's websocket: joined to the database's once it may be. */
export function connect(req: IncomingMessage, socket: Duplex, head: Buffer) {
  const refuse = () => {
    socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n");
  };
  if (req.method !== "GET" || pathOf(req) !== SUBSCRIBE_PATH || sentTo(req)) return refuse();
  if (allow(req) === -1) {
    socket.end("HTTP/1.1 429 Too Many Requests\r\nretry-after: 60\r\nconnection: close\r\n\r\n");
    return;
  }
  const who = visitor(req),
    tooMany = () => {
      socket.end("HTTP/1.1 429 Too Many Requests\r\nretry-after: 60\r\nconnection: close\r\n\r\n");
    };
  if (who) {
    if (openAll >= OPEN_ALL || (open.get(who) ?? 0) >= OPEN_EACH) return tooMany();
    if (!urlOf(req).searchParams.get("token") && !req.headers.authorization) {
      const now = Date.now(),
        times = (newcomers.get(who) ?? []).filter(t => now - t < 3600_000);
      if (times.length >= NEW_AN_HOUR) return tooMany();
      newcomers.set(who, [...times, now]);
    }
    openAll++;
    open.set(who, (open.get(who) ?? 0) + 1);
    socket.once("close", () => {
      openAll--;
      const n = (open.get(who) ?? 1) - 1;
      if (n > 0) open.set(who, n);
      else open.delete(who);
    });
  }
  const up = http.request({
    host: STDB.hostname,
    port: STDB.port,
    method: "GET",
    path: SUBSCRIBE_PATH + queryOf(req),
    headers: forwardHeaders(req),
  });
  up.on("upgrade", (r, upSocket, upHead) => {
    const lines = [`HTTP/1.1 101 Switching Protocols`];
    for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (upHead?.length) socket.write(upHead);
    const words = guard(),
      close = () => {
        socket.destroy();
        upSocket.destroy();
      };
    words.on("error", close);
    if (head?.length) words.write(head);
    upSocket.pipe(socket);
    socket.pipe(words).pipe(upSocket);
    socket.on("error", close);
    upSocket.on("error", close);
    socket.on("close", close);
    upSocket.on("close", close);
  });
  up.on("response", r => {
    socket.end(`HTTP/1.1 ${r.statusCode} ${r.statusMessage}\r\nconnection: close\r\n\r\n`);
  });
  up.on("error", () => socket.destroy());
  up.end();
}
