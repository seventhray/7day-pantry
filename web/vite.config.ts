import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { manifestFor } from "../shared/manifest.ts";
import { readerFiles } from "../shared/reader-files.ts";
import { scriptOf } from "../scripts/po.ts";
import { MADE_UP } from "./src/which-language.ts";
import { licensesPage } from "./licenses/page.ts";
import { execSync } from "node:child_process";

// The version (CHANGELOG.md), and where the code of this app is, for About and /licenses. The license asks a server to
// offer the code to the people using it, so whoever changes the app puts their own address under "repository".
const { version, repository = "" } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
    repository?: string;
  },
  source = /^https:\/\//.test(repository) ? repository : "";

// The commit it was built from, which About shows beside the version, and the day. The public copy has the commit of the
// original in the file COMMIT, so a container and a downloaded archive say the same as the server it was made for.
const commit =
  process.env.LIST_VERSION ||
  (() => {
    try {
      return readFileSync(new URL("../COMMIT", import.meta.url), "utf8").trim();
    } catch {
      /* not the public copy */
    }
    try {
      return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    } catch {
      return "dev";
    }
  })();
const built = new Date().toLocaleDateString("en-CA"); // the day here, not in Greenwich: an evening build said tomorrow

// The version of the program that runs the receipt models
const ort = JSON.parse(readFileSync(new URL("./node_modules/onnxruntime-web/package.json", import.meta.url), "utf8"))
  .version as string;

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
      const made = await build({
        configFile: false,
        logLevel: "silent",
        build: {
          write: false,
          minify: false,
          target: "es2022",
          rollupOptions: { input: src, output: { format: "iife" } },
        },
      });
      const code = "output" in made ? made.output[0].code : "";
      if (!code) this.error("no service worker was built");
      this.emitFile({ type: "asset", fileName: "sw.js", source: code });
    },
  };
}

// A language's texts (src/languages/*.po) as a script. In development there is one more language, made up from the
// English, which shows what was forgotten: a text that isn't translated, one that has no room, a side that isn't
// mirrored (scripts/made-up.ts).
function languages(): Plugin {
  let trying = false;
  return {
    name: "languages",
    configResolved(c) {
      trying = c.command === "serve";
    },
    resolveId: id => (trying && id.split("?")[0]!.endsWith(`/languages/${MADE_UP}.po`) ? `\0${MADE_UP}.po` : null),
    async load(id) {
      if (id !== `\0${MADE_UP}.po`) return null;
      const { madeUp } = (await import(new URL("../scripts/made-up.ts", import.meta.url).href)) as {
        madeUp: () => string;
      };
      return scriptOf(madeUp());
    },
    transform: (code, id) => (/^[^\0].*\.po$/.test(id) ? { code: scriptOf(code), map: null } : null),
  };
}

// The page names every file of its version, for the service worker (src/sw.ts): what the app loads later, workers too,
// is in no tag of it. The receipt reader's own files are named apart: they come from another folder (src/phone-ocr.ts),
// and a server without them doesn't offer the reader (gateway/extras.ts).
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
          `</title>\n  <meta name="app-files" content="${files.join(" ")}">\n  <meta name="reader-files" content="${readerFiles(ort).join(" ")}">`,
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
  plugins: [react(), languages(), manifest(), serviceWorker(), appFiles()],
  define: {
    __ORT_VERSION__: JSON.stringify(ort),
    __APP_VERSION__: JSON.stringify(version),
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
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: "hidden",
    // A language's texts (src/languages) say which they are: the service worker keeps the one in use.
    rollupOptions: {
      output: {
        chunkFileNames: c =>
          c.facadeModuleId?.includes("/src/languages/")
            ? "assets/language-[name].[hash].js"
            : "assets/[name]-[hash].js",
      },
    },
  },
});
