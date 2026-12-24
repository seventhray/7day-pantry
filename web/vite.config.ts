import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, transformWithEsbuild, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { manifestFor } from "../shared/manifest.ts";
import { licensesPage } from "./licenses/page.ts";
import { execSync } from "node:child_process";

// Where the code of this app is, for About and /licenses: "repository" in package.json. The license asks a server to offer
// it to the people using it, so whoever changes the app puts their own there.
const source = (() => {
  const p = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { repository?: string };
  return /^https:\/\//.test(p.repository ?? "") ? p.repository! : "";
})();

// The version shown in About: the commit the app was built from and the day it was built.
const commit =
  process.env.LIST_VERSION ||
  (() => {
    try {
      return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    } catch {
      return "dev";
    }
  })();
const built = new Date().toLocaleDateString("en-CA"); // the day here, not in Greenwich: an evening build said tomorrow

// The web app manifest is made per join code: an app installed from /join/<code> starts at /?join=<code>, so its first
// launch joins (DESIGN.md, Joining). In development this middleware serves it; on the server the gateway does.
function serve(req: { url?: string }, res: { setHeader(k: string, v: string): void; end(s: string): void }) {
  const q = new URL(req.url ?? "", "http://x").searchParams;
  res.setHeader("Content-Type", "application/manifest+json");
  res.end(
    JSON.stringify(manifestFor(q.get("join") ?? "", q.get("mode") === "dark" ? "dark" : "light", q.get("bg") ?? "")),
  );
}
function manifest(): Plugin {
  return {
    name: "manifest",
    configureServer(server) {
      server.middlewares.use("/manifest.webmanifest", serve);
    },
    configurePreviewServer(server) {
      server.middlewares.use("/manifest.webmanifest", serve);
    },
  };
}

// The service worker (src/sw.ts) is written to /sw.js: one plain script under a name that never changes, outside the
// bundle.
function serviceWorker(): Plugin {
  const src = fileURLToPath(new URL("./src/sw.ts", import.meta.url));
  return {
    name: "service-worker",
    apply: "build",
    async generateBundle() {
      const { code } = await transformWithEsbuild(readFileSync(src, "utf8"), src, {
        target: "es2022",
        format: "esm",
        sourcemap: false,
      });
      this.emitFile({ type: "asset", fileName: "sw.js", source: code.replace(/^export\s*\{\s*\};?\s*$/m, "") });
    },
  };
}

// The page names every file of its version, for the service worker (src/sw.ts): what the app loads later, workers too,
// is in no tag of it. The receipt reader's own program is not among them: it comes with its models (src/phone-ocr.ts).
function appFiles(): Plugin {
  return {
    name: "app-files",
    apply: "build",
    writeBundle(o) {
      const page = path.join(o.dir!, "index.html"),
        files = readdirSync(path.join(o.dir!, "assets"))
          .filter(f => !/\.(?:map|wasm)$/.test(f))
          .map(f => `/assets/${f}`);
      writeFileSync(
        page,
        readFileSync(page, "utf8").replace(
          "</title>",
          `</title>\n  <meta name="app-files" content="${files.join(" ")}">`,
        ),
      );
      writeFileSync(path.join(o.dir!, "licenses.html"), licensesPage(path.join(o.dir!, "assets"), source));
    },
  };
}

export default defineConfig({
  // The household's rules are the server module's own file, over a database in memory (docs/ENCRYPTION.md).
  resolve: { alias: { "spacetimedb/server": fileURLToPath(new URL("../shared/local-db.ts", import.meta.url)) } },
  worker: { format: "es" },
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  plugins: [react(), manifest(), serviceWorker(), appFiles()],
  define: {
    __ORT_VERSION__: JSON.stringify(
      JSON.parse(readFileSync(new URL("./node_modules/onnxruntime-web/package.json", import.meta.url), "utf8")).version,
    ),
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILT__: JSON.stringify(built),
    __APP_SOURCE__: JSON.stringify(source),
  },
  // In development /v1 goes to the development database and /api to its gateway (scripts/dev.ts). The app reads
  // ../shared.
  server: {
    fs: { allow: [".."] },
    proxy: { "/v1": { target: "http://127.0.0.1:3011", ws: true }, "/api": { target: "http://127.0.0.1:4291" } },
  },
  // The built app, with its service worker, for the offline test (port 4281).
  preview: {
    port: 4281,
    host: "127.0.0.1",
    strictPort: true,
    proxy: { "/v1": { target: "http://127.0.0.1:3011", ws: true } },
  },
  // Hidden source maps: deploy.sh keeps them off the site, for reading error reports (scripts/errors.ts).
  build: { outDir: "dist", target: "es2022", sourcemap: "hidden" },
});
