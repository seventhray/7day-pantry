// The one door to the outside: serves the built app (web/dist) and passes exactly two SpacetimeDB routes through to the
// list's own server. A standalone SpacetimeDB lets any anonymous identity create databases, so nothing else of its HTTP
// API may be reachable.
//   POST /v1/identity/websocket-token         the SDK trades a saved token for a short one
//   GET  /v1/database/<LIST_DB>/subscribe     the websocket, with its query passed through (connections.ts)
//   GET  /manifest.webmanifest?join=<code>    the install file; an app installed from a join link joins on first launch
//   POST /api/receipt (a JPEG)                a paper receipt, read in another process; GET or DELETE
//                                             /api/receipt/<job> asks for it or cancels it (jobs.ts)
//   POST /api/import?type=text|link|file      lists and recipes to import, with GET or DELETE /api/import/<job>
//   GET  /calendar/<secret>.ics               the household's meal plan, for calendar apps (calendar.ts)
//   GET  /api/products?q=<name>               product pages at a store's website, found through SearXNG, for a
//                                             household's member only (products.ts)
//   GET  /api/page?u=<url>                    one product page's price, read when someone picks or pastes it
//   GET  /api/thumb?u=<url>&s=<signature>     a product picture from a search answer (thumbs.ts)
//   POST /api/error                           an error report (reports.ts)
// The settings: settings.ts, explained in .env.example.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { manifestFor } from "../shared/manifest.ts";
import { calendar } from "./calendar.ts";
import { allow, connect, forwardHeaders } from "./connections.ts";
import { TOKEN_PATH } from "./database.ts";
import { WITHOUT } from "./extras.ts";
import { TYPES, modelFile, productPack, staticFile } from "./files.ts";
import { why, deny, pathOf, sentTo, urlOf, json } from "./http.ts";
import { importStart, jobRequest, receiptStart } from "./jobs.ts";
import { namesRead, startReviews } from "./names-model.ts";
import { startLooking } from "./numbers.ts";
import { namesIn, namesOut } from "./names.ts";
import { wordingIn } from "./wording.ts";
import { priceIn, pricesList } from "./prices.ts";
import { productPage, products } from "./products.ts";
import { ownError, errorReport } from "./reports.ts";
import { STDB, SITE, IP_HEADER, PORT, HOST, DB, DIST } from "./settings.ts";
import { thumb } from "./thumbs.ts";
import { meter, saveWork } from "./work.ts";

process.on("uncaughtExceptionMonitor", ownError); // it still stops, and systemd starts it again

const server = http.createServer((req, res) => {
  // Whatever a request does wrong, it answers for itself; the gateway keeps serving everyone else.
  try {
    route(req, res);
  } catch (e) {
    console.error("request:", why(e));
    ownError(e);
    if (!res.headersSent) deny(res, 400);
    else res.destroy();
  }
});

function route(req: IncomingMessage, res: ServerResponse): unknown {
  const pathname = pathOf(req);
  if (pathname === null) return deny(res, 400);
  const to = sentTo(req);
  if (to) {
    if (req.method !== "GET" && req.method !== "HEAD") return deny(res);
    res.writeHead(308, { location: to, "cache-control": "no-store" });
    return res.end();
  }
  if (req.headers["x-forwarded-proto"] === "https") res.setHeader("strict-transport-security", "max-age=31536000");
  if (pathname === "/manifest.webmanifest") {
    res.writeHead(200, { "content-type": TYPES[".webmanifest"], "cache-control": "no-cache" });
    const mq = urlOf(req).searchParams;
    return res.end(
      JSON.stringify(
        manifestFor(mq.get("join") ?? "", mq.get("mode") === "dark" ? "dark" : "light", mq.get("bg") ?? ""),
      ),
    );
  }
  if (pathname.startsWith("/calendar/")) {
    if (req.method !== "GET" && req.method !== "HEAD") return deny(res, 405);
    return void calendar(req, res, pathname.slice("/calendar/".length).replace(/\.ics$/, "")).catch(e => {
      console.error("calendar:", why(e));
      if (!res.headersSent) deny(res, 502);
    });
  }
  if (pathname.startsWith("/ocr-models/")) return modelFile(req, res, pathname.slice("/ocr-models/".length));
  if (pathname.startsWith("/api/products/")) return productPack(req, res, pathname.slice("/api/products/".length));
  if (pathname === "/api/error" && req.method === "POST")
    return void errorReport(req, res).catch(e => {
      console.error("error report:", why(e));
      if (!res.headersSent) json(res, 502, { error: "later" });
    });
  if (pathname === "/api/names" && req.method === "GET") return namesOut(req, res);
  if (pathname === "/api/names/read" && req.method === "POST")
    return void namesRead(req, res).catch(e => {
      console.error("names:", why(e));
      if (!res.headersSent) json(res, 503, { error: "later" });
    });
  if (pathname === "/api/names" && req.method === "POST")
    return void namesIn(req, res).catch(e => {
      console.error("names:", why(e));
      if (!res.headersSent) json(res, 502, { error: "later" });
    });
  if (pathname === "/api/prices" && req.method === "GET") return pricesList(req, res);
  if (pathname === "/api/prices" && req.method === "POST")
    return void priceIn(req, res).catch(e => {
      console.error("prices:", why(e));
      if (!res.headersSent) json(res, 502, { error: "later" });
    });
  if (pathname === "/api/wording" && req.method === "POST")
    return void wordingIn(req, res).catch(e => {
      console.error("wording:", why(e));
      if (!res.headersSent) json(res, 502, { error: "later" });
    });
  if (pathname === "/api/import" && req.method === "POST")
    return void importStart(req, res).catch(e => {
      console.error("import:", why(e));
      if (!res.headersSent) json(res, 502, { error: "Couldn't read it." });
    });
  const job = pathname.match(/^\/api\/(receipt|import)\/([A-Za-z0-9_-]{16})$/);
  if (job && (req.method === "GET" || req.method === "DELETE"))
    return void jobRequest(req, res, job[1] as "receipt" | "import", job[2]).catch(() => {
      if (!res.headersSent) json(res, 502, { error: "try again" });
    });
  if (pathname === "/api/receipt" && req.method === "POST")
    return void receiptStart(req, res).catch(e => {
      console.error("receipt:", why(e));
      if (!res.headersSent) json(res, 502, { error: "Couldn't send the receipt." });
    });
  if (pathname === "/api/page" && req.method === "GET")
    return void productPage(req, res).catch(e => {
      console.error("page:", why(e));
      if (!res.headersSent) json(res, 200, { price: -1 });
    });
  if (pathname === "/api/thumb" && req.method === "GET")
    return void thumb(res, urlOf(req).searchParams).catch(() => {
      if (!res.headersSent) deny(res);
    });
  if (pathname === "/api/products" && req.method === "GET") {
    return void products(req, res).catch(e => {
      console.error("products:", why(e));
      if (!res.headersSent) json(res, 502, { error: "Search failed." });
    });
  }
  if (pathname.startsWith("/v1/")) {
    if (pathname !== TOKEN_PATH || req.method !== "POST") return deny(res);
    const left = allow(req);
    if (left === -1) {
      res.writeHead(429, { "content-type": "text/plain", "retry-after": "60" });
      return res.end("Too many connections. Try again in a minute.");
    }
    const up = http.request(
      { host: STDB.hostname, port: STDB.port, method: "POST", path: TOKEN_PATH, headers: forwardHeaders(req) },
      r => {
        res.writeHead(r.statusCode ?? 502, { "content-type": r.headers["content-type"] ?? "application/json" });
        r.pipe(res);
      },
    );
    up.on("error", () => deny(res, 502));
    return req.pipe(up);
  }
  staticFile(req, res, pathname);
}

server.on("upgrade", connect);
meter.watch(server);
setInterval(saveWork, 15_000).unref();
startReviews();
startLooking();

if (SITE && !IP_HEADER)
  console.warn("LIST_IP_HEADER isn't set, so visitors that come through a proxy have no limits (.env.example).");

// Said here because the live gateway is the first program in a space of its own (deploy/shopping-gateway.service), and
// Linux ends that one only if it ends itself.
for (const s of ["SIGTERM", "SIGINT"] as const)
  process.once(s, () => {
    saveWork();
    process.exit(0);
  });

server.listen(PORT, HOST, () =>
  console.log(
    `gateway on http://${HOST}:${PORT} (database ${DB}, server ${STDB.origin}, app ${DIST}${WITHOUT && `, without ${WITHOUT}`})`,
  ),
);
