// The built app's files, and the models a device reads receipts with.
import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { LOOKED, WORDS_FILE } from "../shared/product-numbers.ts";
import { lookedPack } from "./numbers.ts";
import { WITHOUT } from "./extras.ts";
import { deny } from "./http.ts";
import { DIST, SITE, PRIVACY, MODELS, PRODUCTS, USAGE_FROM } from "./settings.ts";

export const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
};

/**
 * The Content Security Policy: scripts, styles, pictures and connections come only from this site, so a script slipped
 * into an item name or a product title could neither run nor send the phone's token anywhere. The page's one inline
 * script (the join link) is allowed by its hash, read from the built page. 'unsafe-eval' is there because the
 * SpacetimeDB library builds its row decoders with Function(); without it the app cannot read the list. Injected inline
 * scripts stay blocked.
 */
let cspFor: ((host: string) => string) | null = null;

function csp(host: string) {
  if (!cspFor) {
    const html = fs.existsSync(path.join(DIST, "index.html"))
      ? fs.readFileSync(path.join(DIST, "index.html"), "utf8")
      : "";
    const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      m => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`,
    );
    cspFor = h =>
      [
        `default-src 'self'`,
        `script-src 'self' 'unsafe-eval' ${hashes.join(" ")}`,
        `style-src 'self'`,
        `img-src 'self' data: blob:`,
        `connect-src 'self' wss://${h} ws://${h}`,
        `manifest-src 'self'`,
        `worker-src 'self'`,
        `object-src 'none'`,
        `base-uri 'none'`,
        `form-action 'none'`,
        `frame-ancestors 'none'`,
      ].join("; ");
  }
  return cspFor(host);
}

/** The address in a request, when it looks like one. */
const hostIn = (req: IncomingMessage) => {
  const host = req.headers.host;
  return host && /^[a-z0-9.:-]{1,100}$/i.test(host) ? host : SITE || "localhost";
};

/** The app's page: a link's preview needs the picture's whole address, and the app what this server says of itself. */
function page(req: IncomingMessage, file: string) {
  const host = hostIn(req),
    safe = host === SITE || req.headers["x-forwarded-proto"] === "https";
  const html = fs
    .readFileSync(file, "utf8")
    .replace('content="/preview.png"', `content="http${safe ? "s" : ""}://${host}/preview.png"`);
  const told = [
    ["without", WITHOUT],
    ["usage-from", USAGE_FROM],
  ].map(([name, what]) => (what ? `\n  <meta name="${name}" content="${what}">` : ""));
  return html.replace("</title>", `</title>${told.join("")}`);
}

export function staticFile(req: IncomingMessage, res: ServerResponse, pathname: string) {
  if (req.method !== "GET" && req.method !== "HEAD") return deny(res, 405);
  // A malformed escape ("/%E0%A4%A") is a bad request, never an uncaught error.
  let name: string;
  try {
    name = decodeURIComponent(pathname);
  } catch {
    return deny(res, 400);
  }
  if (name.includes("\0")) return deny(res, 400);
  const own = /^\/(privacy|licenses)\/?$/.exec(name);
  if (own) name = `/${own[1]}.html`;
  let file = PRIVACY && name === "/privacy.html" ? PRIVACY : path.join(DIST, name);
  if ((file !== PRIVACY && !file.startsWith(DIST + path.sep) && file !== DIST) || file.endsWith(".map"))
    return deny(res);
  // of a version before: the page in its place would be run as a script
  if (name.startsWith("/assets/") && !fs.existsSync(file)) return deny(res);
  // one-page app: /join/<code> too
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
  const ext = path.extname(file);
  res.writeHead(200, {
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "cache-control": file.includes(`${path.sep}assets${path.sep}`)
      ? "public, max-age=31536000, immutable"
      : ext === ".html"
        ? "no-cache, no-transform"
        : "no-cache", // no-transform: Cloudflare adds its analytics script to pages without it
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // A page may use several cores only when walled off from other sites: for phones in an encrypted household
    // (web/src/store.ts), which read receipts themselves. The scripts such a page starts must say so too, which changes
    // nothing for the others.
    ...(ext === ".js" || ext === ".mjs" ? { "cross-origin-embedder-policy": "require-corp" } : {}),
    ...(ext === ".html"
      ? {
          "content-security-policy": csp(hostIn(req)),
          ...(/(?:^|;\s*)list-test=1(?:;|$)/.test(req.headers.cookie ?? "")
            ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }
            : {}),
        }
      : {}),
  });
  if (req.method === "HEAD") return res.end();
  if (file === path.join(DIST, "index.html")) return res.end(page(req, file));
  fs.createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}

export function modelFile(req: IncomingMessage, res: ServerResponse, name: string) {
  const file = path.join(MODELS, name);
  if (
    req.method !== "GET" ||
    !/^[\w-]+(?:\/[\w-]+|[\w.-]*)\.(?:onnx|json|wasm)$/.test(name) ||
    name.includes("..") ||
    !fs.existsSync(file)
  )
    return deny(res);
  res.writeHead(200, {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "content-length": fs.statSync(file).size,
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  fs.createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}

/**
 * Products by number, a pack at a time, the words of all of them, and their license (scripts/product-numbers.ts). A pack that isn't
 * there has no products.
 */
export function productPack(req: IncomingMessage, res: ServerResponse, name: string) {
  const whole =
    name === WORDS_FILE ? "application/octet-stream" : /^[a-z]+\/LICENSE\.txt$/.test(name) ? "text/plain" : "";
  if (req.method !== "GET" || (!whole && !/^[a-z]+\/[0-9a-f]{3}\.json$/.test(name))) return deny(res);
  if (!whole && name.startsWith(`${LOOKED}/`)) {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=86400" });
    return res.end(JSON.stringify(lookedPack(name.slice(LOOKED.length + 1, -5))));
  }
  const file = path.join(PRODUCTS, name),
    there = fs.existsSync(file);
  if (whole && !there) return deny(res);
  res.writeHead(200, {
    "content-type": whole || "application/json",
    "cache-control": "public, max-age=604800",
    "x-content-type-options": "nosniff",
  });
  if (!there) return res.end("[]");
  fs.createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}
