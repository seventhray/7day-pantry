// Everything a fresh copy needs, in one go: npm run setup. Run it again after an update.
//   the packages of the three parts, the pinned SpacetimeDB and the models that read receipts (.tools, both checked against their
//   SHA-256), the database module and the app
import { fileURLToPath } from "node:url";
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url))),
  run = promisify(execFile);
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`Node.js 22.18 or newer is needed. This is ${process.versions.node}.`);
  process.exit(1);
}

const VERSION = "2.19.0",
  FROM = `https://github.com/clockworklabs/SpacetimeDB/releases/download/v${VERSION}`;
const BUILDS: Record<string, [file: string, sha256: string]> = {
  "linux-x64": [
    "spacetime-x86_64-unknown-linux-gnu.tar.gz",
    "11d3974a5c95ba54788fb905a82df3d3a210a55c9e5c7f6c6444c757007fcb77",
  ],
  "linux-arm64": [
    "spacetime-aarch64-unknown-linux-gnu.tar.gz",
    "b1d41c6cfb0f58f47d0f080615f0ebea76a082641e84806065413057e6785c67",
  ],
  "darwin-x64": [
    "spacetime-x86_64-apple-darwin.tar.gz",
    "00814985ac09171b7a976138a684e4b00e4f8988d8ecb792fe4c0b10fec0616c",
  ],
  "darwin-arm64": [
    "spacetime-aarch64-apple-darwin.tar.gz",
    "a63ec3e14e7671bf5b76450c0c714b85dd53e8389cb18846cbd85096508c411f",
  ],
};
async function database() {
  const root = path.join(ROOT, ".tools/spacetimedb"),
    dir = path.join(root, "bin", VERSION),
    current = path.join(root, "bin/current");
  if (!fs.existsSync(path.join(dir, "spacetimedb-standalone"))) {
    const build = BUILDS[`${process.platform}-${process.arch}`];
    if (!build)
      throw new Error(
        `There is no SpacetimeDB for ${process.platform} on ${process.arch}. Use the container instead (README.md).`,
      );
    console.log(`Downloading SpacetimeDB ${VERSION}…`);
    const r = await fetch(`${FROM}/${build[0]}`);
    if (!r.ok) throw new Error(`Couldn't download SpacetimeDB: ${r.status}`);
    const bytes = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== build[1])
      throw new Error("The SpacetimeDB download isn't the expected file. Try again.");
    const half = `${dir}.half`;
    fs.rmSync(half, { recursive: true, force: true });
    fs.mkdirSync(half, { recursive: true });
    fs.writeFileSync(path.join(half, "it.tar.gz"), bytes);
    execFileSync("tar", ["-xzf", "it.tar.gz"], { cwd: half });
    fs.rmSync(path.join(half, "it.tar.gz"));
    fs.renameSync(half, dir);
  }
  fs.rmSync(current, { force: true });
  fs.symlinkSync(VERSION, current);
}
const packages = (folder: string) => run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: path.join(ROOT, folder) });

try {
  console.log("Installing packages…");
  await Promise.all([packages("."), packages("server"), packages("web"), database()]);
  // The app hides what it lacks, so a server without them still starts. They are fetched again at the next setup.
  await run(process.execPath, ["scripts/receipt-models.ts"], { cwd: ROOT }).catch(e =>
    console.warn(`${e.stderr || e.message}Run npm run setup again for them.`),
  );
  console.log("Building…");
  await run(path.join(ROOT, "bin/stdb"), ["build", "--module-path", "server"], { cwd: ROOT });
  await run("npm", ["run", "build"], { cwd: path.join(ROOT, "web"), maxBuffer: 1 << 26 });
  console.log("Ready. npm start runs the app, npm run dev runs it for development.");
} catch (e) {
  console.error((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : e));
  process.exit(1);
}
