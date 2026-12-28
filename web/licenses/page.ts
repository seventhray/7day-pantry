// The licenses page (/licenses): what the app is made of, and the terms it comes under. Written at each build from what
// is really in it: the source maps name every library of the app and its workers. A library without a license to show
// stops the build.
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url)),
  root = path.join(here, "../.."),
  file = (f: string) => readFileSync(path.join(here, f), "utf8").trim();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type Entry = { name: string; kind: string; note?: string; texts: [title: string, text: string][] };

/** Every package that has code in the build. */
export function shipped(assets: string): string[] {
  const out = new Set<string>();
  for (const f of readdirSync(assets).filter(f => f.endsWith(".map")))
    for (const s of (JSON.parse(readFileSync(path.join(assets, f), "utf8")) as { sources: string[] }).sources) {
      const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(s);
      if (m) out.add(m[1]!);
    }
  return [...out].sort();
}
const folder = (name: string) =>
  [path.join(root, "web/node_modules", name), path.join(root, "node_modules", name)].find(existsSync);
function own(name: string): Entry {
  const at = folder(name);
  if (!at) throw new Error(`licenses: ${name} is not installed`);
  const p = JSON.parse(readFileSync(path.join(at, "package.json"), "utf8")) as { version: string; license?: string },
    text = readdirSync(at).find(f => /^licen[sc]e/i.test(f));
  if (!text) throw new Error(`licenses: ${name} has no license file. Add it by hand in web/licenses/page.ts`);
  return {
    name: `${name} ${p.version}`,
    kind: p.license ?? "",
    texts: [["License", readFileSync(path.join(at, text), "utf8").trim()]],
  };
}
/** source: where the app's own code is, or "". */
export function licensesPage(assets: string, source: string): string {
  const apache = file("apache-2.0.txt"),
    version = (n: string) =>
      (JSON.parse(readFileSync(path.join(folder(n)!, "package.json"), "utf8")) as { version: string }).version;
  const byHand: Record<string, () => Entry> = {
    // Its npm package carries the text of the whole repository; the client library's own folder there is under
    // Apache-2.0.
    spacetimedb: () => ({
      name: `SpacetimeDB ${version("spacetimedb")}`,
      kind: "Apache-2.0 and Business Source License 1.1",
      note: "The app syncs through SpacetimeDB, made by Clockwork Laboratories, Inc. The client library in the app is under the Apache License 2.0. The database on our server is under the Business Source License 1.1.",
      texts: [
        ["Client library", `Copyright 2025 Clockwork Labs, Inc\n\n${apache}`],
        ["Database", readFileSync(path.join(folder("spacetimedb")!, "LICENSE.txt"), "utf8").trim()],
      ],
    }),
    "onnxruntime-web": () => ({
      name: `ONNX Runtime ${version("onnxruntime-web")}`,
      kind: "MIT",
      texts: [["License", `MIT License\n\nCopyright (c) Microsoft Corporation\n\n${file("mit.txt")}`]],
    }),
  };
  const names = shipped(assets);
  if (!names.includes("spacetimedb") || !names.includes("react"))
    throw new Error("licenses: the source maps do not name the libraries");
  const entries: Entry[] = [
    byHand.spacetimedb!(),
    ...names.filter(n => n !== "spacetimedb").map(n => byHand[n]?.() ?? own(n)),
    own("@fontsource-variable/inter"),
    own("@fontsource-variable/eb-garamond"),
    {
      name: "PP-OCR models, by way of RapidOCR",
      kind: "Apache-2.0",
      note: "They read receipts on your device. Copyright Baidu and the PaddlePaddle Authors, and the RapidOCR Authors. 7day Pantry trained the one that reads Latin letters further, on made-up receipt lines, and made the one for Malayalam from it. The ones for other letters are as they were.",
      texts: [["License", apache]],
    },
    {
      name: "FoodData Central, U.S. Department of Agriculture",
      kind: "Public domain",
      note: "Product names, for reading the short forms on receipts. fdc.nal.usda.gov",
      texts: [],
    },
    {
      name: "Name Suggestion Index",
      kind: "BSD-3-Clause",
      note: "The list of store chains, with their websites from Wikidata. nsi.guide",
      texts: [["License", file("bsd-3-nsi.txt")]],
    },
    {
      name: "Open Food Facts, Open Products Facts, Open Beauty Facts and Open Pet Food Facts",
      kind: "Open Database License 1.0",
      note: "Product names and barcodes, for receipts. The server hands out lists made from these databases, and the lists are under the same license: /api/products/all/LICENSE.txt. The app also learned from the receipts of Open Prices how stores shorten words. opendatacommons.org/licenses/odbl/1-0",
      texts: [],
    },
    {
      name: "AndroidX Core and WebKit",
      kind: "Apache-2.0",
      note: "In the app from Google Play. Copyright The Android Open Source Project.",
      texts: [["License", apache]],
    },
  ];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>Licenses - 7day Pantry</title>
  <link rel="icon" href="/icon.svg">
  <link rel="stylesheet" href="/privacy.css">
</head>
<body>
<main>
  <p class="top"><a href="/">Back to 7day Pantry</a></p>
  <h1>Licenses</h1>
  <p>7day Pantry is free software under the GNU Affero General Public License, version 3. You may use, change and share it on
    its terms.${source ? ` <a href="${esc(source)}">Source code</a>.` : ""} Its name and logo are not part of that.</p>
  <details><summary>License</summary><pre tabindex="0">${esc(readFileSync(path.join(root, "LICENSE"), "utf8").trim())}</pre></details>
  <p>It is built with SpacetimeDB by Clockwork Labs, and with the software, fonts and models below.</p>
${entries
  .map(
    e => `  <h2>${esc(e.name)}</h2>
  <p class="date">${esc(e.kind)}</p>
${e.note ? `  <p>${esc(e.note)}</p>\n` : ""}${e.texts.map(([t, x]) => `  <details><summary>${esc(t)}</summary><pre tabindex="0">${esc(x)}</pre></details>`).join("\n")}`,
  )
  .join("\n")}
</main>
</body>
</html>
`;
}
