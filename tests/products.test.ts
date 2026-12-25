// Product lookups through the gateway: only a household member gets them, only product pages come back.
//   npm run test:products     (needs npm run dev; starts its own gateway and stand-in SearXNG)
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { readProductPage } from "../gateway/pages.ts";
import { addFive } from "./five-stores.ts";
import http from "node:http";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { DbConnection } from "../web/src/module_bindings/index.ts";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => ALPHABET[b % 32]).join("");
const uid = () => crypto.randomBytes(12).toString("base64url");

let asked = "",
  searches = 0;
// A 1×1 PNG, served by the stand-in search server as the product picture.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const searx = http.createServer((req, res) => {
  if (req.url?.startsWith("/img.png")) {
    res.setHeader("content-type", "image/png");
    return void res.end(PNG);
  }
  if (req.url?.startsWith("/page.html")) {
    res.setHeader("content-type", "text/html");
    return void res.end("<p>not a picture</p>");
  }
  asked = new URL(req.url ?? "", "http://x").searchParams.get("q") ?? "";
  searches++;
  if (asked.startsWith("tea")) {
    res.statusCode = 500;
    return void res.end("down");
  }
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      results: [
        { url: "https://www.samsclub.com/browse/coffee/1494", title: "Ground Coffee - Sam's Club" },
        {
          url: "https://www.samsclub.com/ip/members-mark-coffee-40-oz/17374167991",
          title: "Member's Mark Coffee, 40 oz - Sam's Club",
          content: "Rich, smooth. Current price $12.98. Free shipping for Plus.",
          thumbnail: "http://127.0.0.1:8897/img.png",
        },
        { url: "http://www.samsclub.com/ip/insecure/1", title: "Plain http" },
        { url: "https://www.samsclub.com/ip/members-mark-coffee-40-oz/17374167991", title: "Same again" },
      ],
    }),
  );
});
await new Promise<void>(r => searx.listen(8897, "127.0.0.1", () => r()));
import fs from "node:fs";
import os from "node:os";
import { parseEnv } from "node:util";
/** Where searches were kept until 2026-12-23. Nothing may be written there now. */
const CACHE = `${os.tmpdir()}/list-products-${process.pid}.json`;
execFileSync("npx", ["vite", "build", "--outDir", "dist-test-products", "--emptyOutDir"], {
  cwd: fileURLToPath(new URL("../web/", import.meta.url)),
  env: { ...process.env, VITE_DB: "shopping-dev" },
  stdio: "ignore",
});
// With the live server's own settings, but for where things are
const gw = spawn("node", ["gateway/main.ts"], {
  env: {
    ...process.env,
    ...parseEnv(fs.readFileSync(new URL("../deploy/live.env", import.meta.url), "utf8")),
    LIST_CACHE: CACHE,
    LIST_PORT: "4292",
    LIST_DB: "shopping-dev",
    LIST_STDB: "http://127.0.0.1:3011",
    LIST_DIST: "web/dist-test-products",
    LIST_SEARXNG: "http://127.0.0.1:8897/search",
    LIST_THUMB_HTTP: "1",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
for (let i = 0; i < 50; i++) {
  try {
    await fetch("http://127.0.0.1:4292/");
    break;
  } catch {
    await sleep(100);
  }
}

{
  const page = await fetch("http://127.0.0.1:4292/").then(r => r.text()),
    without = /<meta name="without" content="([^"]*)">/.exec(page)?.[1] ?? "";
  // The models and the product lists are only on a computer where scripts put them.
  check(
    "with the live server's settings no extra is missing",
    !without.split(" ").some(w => w && w !== "reader" && w !== "numbers"),
    without,
  );
}
const phone = () =>
  new Promise<{ conn: DbConnection; token: string }>((resolve, reject) =>
    DbConnection.builder()
      .withUri("ws://127.0.0.1:3011")
      .withDatabaseName("shopping-dev")
      .onConnect((conn, _i, token) =>
        conn
          .subscriptionBuilder()
          .onApplied(() => resolve({ conn, token }))
          .subscribe(["SELECT * FROM my_stores"]),
      )
      .onConnectError((_c, e) => reject(e))
      .build(),
  );
const ann = await phone(),
  eve = await phone();
await ann.conn.reducers.createHousehold({ householdName: "Home", memberName: "Ann", listUid: uid(), code: code() });
await eve.conn.reducers.createHousehold({ householdName: "Other", memberName: "Eve", listUid: uid(), code: code() });
await addFive(ann.conn as any);
await addFive(eve.conn as any);
await sleep(400);
const sams = [...(ann.conn.db as any).myStores.iter()].find((s: any) => s.kind === "samsclub").uid;
const corner = uid();
await ann.conn.reducers.addStore({
  changeId: uid(),
  clientAt: BigInt(Date.now()),
  storeUid: corner,
  name: "Corner Market",
  kind: "other",
});
const look = (store: string, auth?: string) =>
  fetch(`http://127.0.0.1:4292/api/products?store=${store}&q=coffee`, {
    headers: auth ? { authorization: `Bearer ${auth}` } : {},
  });

const ok = await look(sams, ann.token),
  body = await ok.json();
check(
  "a member gets product pages for the household's store",
  ok.status === 200 && body.hits?.length === 1,
  JSON.stringify(body),
);
check("…searched at the store's site", asked === "coffee site:samsclub.com", asked);
check("…with the store's name trimmed from the title", body.hits?.[0]?.title === "Member's Mark Coffee, 40 oz");
check("…and the price from the snippet, in cents", body.hits?.[0]?.price === 1298, String(body.hits?.[0]?.price));
const image = String(body.hits?.[0]?.image ?? "");
check("a hit carries a signed picture link on this server", /^\/api\/thumb\?u=.+&s=[\w-]+$/.test(image), image);
const pic = await fetch(`http://127.0.0.1:4292${image}`);
check(
  "…which serves the picture",
  pic.status === 200 &&
    pic.headers.get("content-type") === "image/png" &&
    Buffer.from(await pic.arrayBuffer()).equals(PNG),
);
check(
  "a changed signature is refused",
  (await fetch(`http://127.0.0.1:4292${image.replace(/s=(.)/, (_, c) => `s=${c === "A" ? "B" : "A"}`)}`)).status ===
    404,
);
const other = encodeURIComponent("http://127.0.0.1:8897/page.html");
check(
  "a link the server did not sign is refused",
  (await fetch(`http://127.0.0.1:4292/api/thumb?u=${other}&s=${image.split("s=")[1]}`)).status === 404,
);
const before = searches;
const again = await (await look(sams, ann.token)).json();
check(
  "the same search again comes from the day's cache, without searching",
  searches === before && again.hits?.[0]?.title === "Member's Mark Coffee, 40 oz",
);
check(
  "…with a freshly signed picture link that works",
  (await fetch(`http://127.0.0.1:4292${again.hits?.[0]?.image}`)).status === 200,
);
const eveSams = [...(eve.conn.db as any).myStores.iter()].find((s: any) => s.kind === "samsclub")?.uid;
check(
  "another household's search for the same thing at the same store website shares it",
  eveSams && (await (await look(eveSams, eve.token)).json()).hits?.length === 1 && searches === before,
);
const tea = await fetch(`http://127.0.0.1:4292/api/products?store=${sams}&q=tea`, {
  headers: { authorization: `Bearer ${ann.token}` },
});
check("when the search fails, it says so", tea.status === 502);
await sleep(1500);
check("what was searched for is written nowhere", !fs.existsSync(CACHE));
// An encrypted household's stores are not in the database: the phone says what a lookup needs (docs/ENCRYPTION.md)
const said = (q: string, auth = ann.token) =>
  fetch(`http://127.0.0.1:4292/api/products?${q}`, { headers: { authorization: `Bearer ${auth}` } });
{
  const r = await said("kind=samsclub&site=&currency=USD&q=rice");
  check(
    "a store as the phone says it is searched the same",
    r.status === 200 && asked === "rice site:samsclub.com",
    asked,
  );
}
{
  await said(`kind=other&site=${encodeURIComponent("shop.example.com")}&currency=EUR&q=rice`);
  check("…any website", asked === "rice site:shop.example.com", asked);
}
{
  asked = "";
  const r = await said(`kind=__proto__&site=${encodeURIComponent("x' OR 1=1 --")}&currency=XXX&q=rice`);
  check(
    "…and a made-up one finds nothing",
    r.status === 200 && (await r.json()).hits.length === 0 && asked === "",
    asked,
  );
}
check(
  "…only for a phone in a household",
  (await said("kind=samsclub&q=rice", (await phone()).token)).status === 404 &&
    (await fetch("http://127.0.0.1:4292/api/products?kind=samsclub&q=rice")).status === 401,
);
check("no token is refused", (await look(sams)).status === 401);
check("someone in another household is refused", (await look(sams, eve.token)).status === 404);
const [h, , sig] = eve.token.split(".");
const annId = JSON.parse(Buffer.from(ann.token.split(".")[1], "base64url").toString()).hex_identity;
const forgedPayload = {
  ...JSON.parse(Buffer.from(eve.token.split(".")[1], "base64url").toString()),
  hex_identity: annId,
  sub: annId,
};
const forged = `${h}.${Buffer.from(JSON.stringify(forgedPayload)).toString("base64url")}.${sig}`;
check("a forged token claiming a member's identity is refused", (await look(sams, forged)).status === 401);
check("a store without a website gives no results", (await (await look(corner, ann.token)).json()).hits?.length === 0);
check("a malformed store is refused", (await look("x'; DROP TABLE member; --", ann.token)).status === 404);

// What strangers may do
{
  const t0 = performance.now();
  for (const piece of [
    "<script",
    '<meta property="og:price:amount" ',
    'id="apex_desktop"',
    'id="productTitle" >  ',
    "<script type=application/ld+json",
  ])
    readProductPage(piece.repeat(Math.ceil(3e6 / piece.length)), "amazon");
  const ms = performance.now() - t0;
  check("a page made to keep the gateway busy takes a moment", ms < 1500, `${Math.round(ms)} ms`);
}
{
  const token = ann.token,
    ask = async (query: string, ip = "", withToken = true) =>
      new Promise<string>(ok => {
        const W = (globalThis as any).WebSocket,
          key = randomBytes(16).toString("base64");
        void W;
        const r = http.request({
          host: "127.0.0.1",
          port: 4292,
          path: "/v1/database/shopping-dev/subscribe?compression=None",
          headers: {
            connection: "Upgrade",
            upgrade: "websocket",
            "sec-websocket-version": "13",
            "sec-websocket-key": key,
            "sec-websocket-protocol": "v1.json.spacetimedb",
            ...(withToken ? { authorization: `Bearer ${token}` } : {}),
            ...(ip ? { "cf-connecting-ip": ip } : {}),
          },
        });
        r.on("response", x => {
          x.resume();
          ok(`refused ${x.statusCode}`);
        });
        r.on("error", () => ok("error"));
        r.on("upgrade", (_res, socket) => {
          let got = "";
          socket.on("data", d => {
            got += d.toString("latin1");
            if (/SubscribeApplied|InitialSubscription|rows|error/i.test(got)) {
              ok("answered");
              socket.destroy();
            }
          });
          socket.on("close", () => ok("closed"));
          socket.on("error", () => ok("closed"));
          const say = (text: string, cut = 0) => {
            const body = Buffer.from(text),
              frame = (part: Buffer, first: boolean, last: boolean) => {
                const mask = randomBytes(4),
                  h =
                    part.length < 126
                      ? Buffer.from([(last ? 0x80 : 0) | (first ? 1 : 0), 0x80 | part.length])
                      : Buffer.from([
                          (last ? 0x80 : 0) | (first ? 1 : 0),
                          0x80 | 126,
                          part.length >> 8,
                          part.length & 255,
                        ]);
                return Buffer.concat([h, mask, Buffer.from(part.map((b, i) => b ^ mask[i & 3]!))]);
              };
            if (cut) {
              socket.write(frame(body.subarray(0, cut), true, false));
              setTimeout(() => {
                const ping = frame(Buffer.from("zz"), true, true);
                ping[0] = 0x89;
                socket.write(Buffer.concat([ping, frame(body.subarray(cut), false, true)]));
              }, 50);
            } else socket.write(frame(body, true, true));
          };
          const text = JSON.stringify({ Subscribe: { query_strings: [query], request_id: 1 } });
          if (!query) {
            ok("open");
            setTimeout(() => socket.destroy(), 1500);
            return;
          }
          const cut = text.indexOf("|");
          say(text.replace("|", ""), Math.max(0, cut));
          setTimeout(() => ok("no answer"), 4000);
        });
        r.end();
      });
  const own = await ask("SELECT * FROM my_lists");
  check("a phone's own views are answered through the gateway", own === "answered", own);
  const spy = [await ask("SELECT * FROM st_client"), await ask('select * from "ST_CLIENT"')];
  check(
    "who is connected is nobody's to ask",
    spy.every(x => x === "closed"),
    spy.join(),
  );
  const split = await ask("SELECT * FROM st_cl|ient");
  check("…nor in two pieces, with a ping between them", split === "closed", split);
  const like = await ask("SELECT * FROM my_list_view");
  check("a name that only ends like one goes through", like === "answered", like);
  const many = [];
  for (let i = 0; i < 45; i++) many.push(await ask("", `2001:db8:1:2:${i.toString(16)}::1`, false));
  check(
    "new sign-ins from one home are limited, whatever its many addresses",
    many.filter(x => x === "open").length === 40 && many.slice(-5).every(x => x === "refused 429"),
    many.join().slice(0, 300),
  );
  check("…and nobody else's", (await ask("", "2001:db8:1:3::1", false)) === "open");
}
// The app's address and the names that lead to it
const at = (host: string, path = "/", proto = "https", method = "GET") =>
  new Promise<{ code: number; to: string; hsts: string }>((ok, no) => {
    const r = http.request(
      { host: "127.0.0.1", port: 4292, path, method, headers: { host, "x-forwarded-proto": proto } },
      x => {
        x.resume();
        ok({
          code: x.statusCode!,
          to: x.headers.location ?? "",
          hsts: String(x.headers["strict-transport-security"] ?? ""),
        });
      },
    );
    r.on("error", no);
    r.end();
  });
check(
  "the app is served at its address, and at the first one",
  (await at("7daypantry.com")).code === 200 &&
    (await at("list.viiono.me")).code === 200 &&
    (await at("7daypantry.com")).hsts.includes("max-age"),
);
const led = await Promise.all(
  ["7daypantry.app", "www.7daypantry.com", "sevendaypantry.com", "WWW.SevenDayPantry.com"].map(h => at(h, "/join?x=1")),
);
check(
  "the other names lead to it, path and all",
  led.every(r => r.code === 308 && r.to === "https://7daypantry.com/join?x=1"),
  JSON.stringify(led),
);
const plain = [await at("7daypantry.com", "/a", "http"), await at("list.viiono.me", "/a", "http")];
check(
  "plain http goes to https, at the same address",
  plain[0]!.to === "https://7daypantry.com/a" && plain[1]!.to === "https://list.viiono.me/a",
  JSON.stringify(plain),
);
const odd = [
  await at("evil.example", "/", "http"),
  await at("7daypantry.app", "//evil.example/x"),
  await at("7daypantry.app", "/v1/identity", "https", "POST"),
];
check(
  "nobody is sent anywhere else, and nothing is posted through another name",
  odd[0]!.to === "" && odd[1]!.to === "https://7daypantry.com/" && odd[2]!.code === 404,
  JSON.stringify(odd),
);
// The privacy policy, at the address given to Google Play
{
  const got = (path: string) =>
    new Promise<{ code: number; type: string; cache: string; body: string }>((ok, no) => {
      http
        .get(
          { host: "127.0.0.1", port: 4292, path, headers: { host: "7daypantry.com", "x-forwarded-proto": "https" } },
          x => {
            let body = "";
            x.on("data", d => {
              body += d;
            });
            x.on("end", () =>
              ok({
                code: x.statusCode!,
                type: String(x.headers["content-type"]),
                cache: String(x.headers["cache-control"]),
                body,
              }),
            );
          },
        )
        .on("error", no);
    });
  const [page, slash, css, app] = [
    await got("/privacy"),
    await got("/privacy/"),
    await got("/privacy.css"),
    await got("/"),
  ];
  check(
    "the privacy policy is a page of its own, with its styles",
    page.code === 200 &&
      /text\/html/.test(page.type) &&
      /<title>Privacy policy/.test(page.body) &&
      page.body.includes("dev@viiono.me") &&
      page.body.includes('id="delete"') &&
      slash.body === page.body &&
      css.code === 200 &&
      /text\/css/.test(css.type),
    JSON.stringify([page.code, page.type, css.code, css.type]),
  );
  const lic = await got("/licenses");
  check(
    "the licenses page names SpacetimeDB and has the terms of all the app is made of",
    lic.code === 200 &&
      /<title>Licenses/.test(lic.body) &&
      [
        "Clockwork Laboratories, Inc.",
        "Copyright 2025 Clockwork Labs, Inc",
        "Business Source License 1.1",
        "Apache License",
        "react 18",
        "Facebook, Inc. and its affiliates",
        "Paul Miller",
        "ONNX Runtime",
        "Microsoft Corporation",
        "PP-OCR",
        "SIL OPEN FONT LICENSE",
      ].every(w => lic.body.includes(w)),
    [
      "Clockwork Laboratories, Inc.",
      "Copyright 2025 Clockwork Labs, Inc",
      "Business Source License 1.1",
      "Apache License",
      "react 18",
      "Facebook, Inc. and its affiliates",
      "Paul Miller",
      "ONNX Runtime",
      "Microsoft Corporation",
      "PP-OCR",
      "SIL OPEN FONT LICENSE",
    ]
      .filter(w => !lic.body.includes(w))
      .join(", ") || String(lic.code),
  );
  check(
    "nobody on the way may add a script to a page",
    [page, app].every(x => /no-transform/.test(x.cache)) && !/<script/.test(page.body),
    `${page.cache} ${app.cache}`,
  );
}
// A malformed path escape is a bad request, and the gateway keeps serving (it crashed).
check("a malformed path is a 400", (await fetch("http://127.0.0.1:4292/%E0%A4%A")).status === 400);
check("…and the gateway is still up", (await fetch("http://127.0.0.1:4292/")).status === 200 && gw.exitCode === null);
ann.conn.disconnect();
eve.conn.disconnect();
gw.kill();
searx.close();
fs.rmSync(CACHE, { force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
